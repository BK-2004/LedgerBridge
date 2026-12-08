import express from 'express';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { handleTallyXmlEnvelope } from './server/tallySimulator.ts';
import {
  ensureAppDataPaths,
  getStorageStats,
  saveConfiguredDataDir,
  type AppDataPaths,
} from './server/paths.ts';
import { LocalLogger } from './server/logger.ts';
import { AppDatabase, type AppSettingsRecord } from './server/db.ts';
import { JobManager } from './server/jobManager.ts';
import { parseCompaniesXml } from './src/utils/tallyXml.ts';
import {
  COMPATIBILITY_REGISTRY,
  COMPATIBILITY_REGISTRY_VERSION,
} from './src/shared/compatibilityRegistry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// In-memory runtime state for the built-in local Tally XML server
let localServerState = {
  enabled: true,
  edition: 'prime' as 'prime' | 'erp9',
  port: 2004,
  startedAt: new Date().toISOString(),
  requestsServed: 0,
};

const LIST_COMPANIES_PROBE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>LoadedCompanies</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="LoadedCompanies" ISMODIFY="No">
            <TYPE>Company</TYPE>
            <FETCH>GUID, COMPANYNUMBER, NAME, ADDRESS, EMAIL, PHONENUMBER, CORPORATEIDENTITYNO, STARTINGFROM, BOOKSFROM, ENDINGAT, LASTVOUCHERDATE, STATENAME, COMPANYGSTIN, VATTINNUMBER</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;

/**
 * Validates that a Tally endpoint host targets loopback or local/private network only
 * (preventing accidental requests to public internet hosts or malformed URLs).
 */
export function validateLocalNetworkHost(rawHost: string): { ok: boolean; host: string; error?: string } {
  const host = rawHost.trim();
  if (!host || /[\s/@:?#\\]/.test(host)) {
    return { ok: false, host, error: 'Host must be a plain hostname or IPv4 address without protocol, port, or path.' };
  }
  const lower = host.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1') {
    return { ok: true, host: lower };
  }
  // Private RFC-1918 IPv4 ranges
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) {
      return { ok: false, host, error: 'Invalid IPv4 address.' };
    }
    const [a, b] = octets;
    const isPrivate =
      a === 10 ||
      a === 127 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31);
    if (!isPrivate) {
      return {
        ok: false,
        host,
        error: 'Only loopback (127.0.0.1) or private LAN IPv4 addresses (10.x, 172.16-31.x, 192.168.x) are permitted.',
      };
    }
    return { ok: true, host };
  }
  // Single-label machine name or .local LAN hostname
  if (/^[a-z0-9-]+(\.local)?$/i.test(host)) {
    return { ok: true, host };
  }
  return {
    ok: false,
    host,
    error: 'Host must be localhost, 127.0.0.1, a private LAN IPv4, or a local machine name.',
  };
}

function parsePort(value: unknown, fallback = 2004): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : fallback;
}

function parseTimeoutMs(value: unknown, fallback = 120000): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 5000 && n <= 1800000 ? Math.round(n) : fallback;
}

function decodeTallyBufferToUtf8(buf: Buffer): string {
  if (!buf || buf.length === 0) return '';
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  return buf.toString('utf8');
}

function forwardToLocalTally(
  tallyPort: number,
  xmlBuffer: Buffer,
  timeoutMs = 120000,
  host = '127.0.0.1',
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: host,
        port: tallyPort,
        path: '/',
        method: 'POST',
        agent: false,
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Length': xmlBuffer.length,
          Connection: 'close',
        },
      },
      (tallyRes) => {
        const chunks: Buffer[] = [];
        tallyRes.on('data', (c: Buffer) => chunks.push(c));
        tallyRes.on('end', () => {
          resolve({
            statusCode: tallyRes.statusCode || 200,
            body: decodeTallyBufferToUtf8(Buffer.concat(chunks)),
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(
        new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s reaching Tally on ${host}:${tallyPort}`),
      );
    });
    req.on('error', reject);
    req.write(xmlBuffer);
    req.end();
  });
}

export interface ServerRuntimeContext {
  app: express.Express;
  paths: AppDataPaths;
  logger: LocalLogger;
  db: AppDatabase;
  jobManager: JobManager;
  close: () => void;
}

export async function createServerApp(options?: {
  dataDir?: string;
  enableVite?: boolean;
}): Promise<ServerRuntimeContext> {
  let paths = ensureAppDataPaths(options?.dataDir);
  const logger = new LocalLogger(paths.logsDir);
  let appDb = new AppDatabase(paths.dbFile, paths.rootDir);
  let jobManager = new JobManager(appDb, logger);

  logger.info('startup', 'Tally Data Intelligence Suite initialized', {
    rootDir: paths.rootDir,
    schemaVersion: appDb.getSchemaVersion(),
  });

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(
    express.text({
      type: ['application/xml', 'text/xml', 'text/plain'],
      limit: '25mb',
    }),
  );

  // Phase 1 Foundation Bootstrap & Settings APIs
  app.get('/api/app/bootstrap', (_req, res) => {
    const settings = appDb.getSettings(paths.rootDir);
    res.json({
      appName: 'Tally Data Intelligence Suite',
      appVersion: '0.2.0-phase1',
      schemaVersion: appDb.getSchemaVersion(),
      paths: {
        appDir: paths.appDir,
        rootDir: paths.rootDir,
        dataDirMode: paths.dataDirMode,
        isPortableMode: paths.isPortableMode,
        appDirWritable: paths.appDirWritable,
        fallbackReason: paths.fallbackReason,
        dbFile: paths.dbFile,
        logsDir: paths.logsDir,
        exportsDir: paths.exportsDir,
        backupsDir: paths.backupsDir,
      },
      storage: getStorageStats(paths),
      cacheCounts: appDb.getCacheCounts(),
      settings,
      endpoints: appDb.listEndpoints(),
      discoveredCompanies: appDb.listDiscoveredCompanies(),
      compatibility: {
        version: COMPATIBILITY_REGISTRY_VERSION,
        records: COMPATIBILITY_REGISTRY,
      },
      activeJobs: jobManager.listActive(),
    });
  });

  app.post('/api/app/settings', (req, res) => {
    const body = req.body as Partial<AppSettingsRecord> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid settings payload' });
      return;
    }

    const current = appDb.getSettings(paths.rootDir);
    let nextRootDir = current.dataDir;

    if (typeof body.dataDir === 'string' && body.dataDir.trim() && path.resolve(body.dataDir) !== path.resolve(paths.rootDir)) {
      try {
        const nextPaths = saveConfiguredDataDir(body.dataDir);
        appDb.close();
        paths = nextPaths;
        logger.setLogsDir(paths.logsDir);
        appDb = new AppDatabase(paths.dbFile, paths.rootDir);
        jobManager = new JobManager(appDb, logger);
        nextRootDir = paths.rootDir;
        logger.info('settings', 'Updated local data directory', { rootDir: paths.rootDir });
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Unable to switch data directory.',
        });
        return;
      }
    }

    const updated: AppSettingsRecord = {
      dataDir: nextRootDir,
      retainRawPayloads:
        typeof body.retainRawPayloads === 'boolean' ? body.retainRawPayloads : current.retainRawPayloads,
      rawRetentionDays:
        typeof body.rawRetentionDays === 'number' && body.rawRetentionDays >= 1 && body.rawRetentionDays <= 365
          ? Math.round(body.rawRetentionDays)
          : current.rawRetentionDays,
      concurrency:
        typeof body.concurrency === 'number'
          ? Math.min(4, Math.max(1, Math.round(body.concurrency)))
          : current.concurrency,
      defaultTimeoutMs:
        typeof body.defaultTimeoutMs === 'number'
          ? parseTimeoutMs(body.defaultTimeoutMs, current.defaultTimeoutMs)
          : current.defaultTimeoutMs,
      redactDiagnostics:
        typeof body.redactDiagnostics === 'boolean' ? body.redactDiagnostics : current.redactDiagnostics,
      enableSimulatorFallback:
        typeof body.enableSimulatorFallback === 'boolean'
          ? body.enableSimulatorFallback
          : current.enableSimulatorFallback,
    };

    appDb.saveSettings(updated);
    logger.info('settings', 'Saved application settings', {
      retainRawPayloads: updated.retainRawPayloads,
      concurrency: updated.concurrency,
      defaultTimeoutMs: updated.defaultTimeoutMs,
    });
    res.json({
      settings: updated,
      paths,
      storage: getStorageStats(paths),
    });
  });

  app.post('/api/app/cache/clear', (_req, res) => {
    const result = appDb.clearStagedCache();
    logger.info('cache', 'Cleared staged SQLite cache per user confirmation', result);
    res.json({
      ok: true,
      ...result,
      cacheCounts: appDb.getCacheCounts(),
      storage: getStorageStats(paths),
    });
  });

  app.get('/api/app/diagnostics', (_req, res) => {
    const settings = appDb.getSettings(paths.rootDir);
    const diag = logger.buildDiagnosticReport({
      appName: 'Tally Data Intelligence Suite',
      schemaVersion: appDb.getSchemaVersion(),
      dataDir: paths.rootDir,
      storage: getStorageStats(paths),
      cacheCounts: appDb.getCacheCounts(),
      endpointsCount: appDb.listEndpoints().length,
      settings: {
        concurrency: settings.concurrency,
        defaultTimeoutMs: settings.defaultTimeoutMs,
        retainRawPayloads: settings.retainRawPayloads,
        redactDiagnostics: settings.redactDiagnostics,
      },
    });
    res.json(diag);
  });

  app.get('/api/app/audit-logs', (req, res) => {
    const levelFilter = typeof req.query.level === 'string' ? req.query.level.toLowerCase() : 'all';
    const searchQ = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.round(rawLimit)) : 250;

    let entries = logger.readPersisted(500);
    if (levelFilter && levelFilter !== 'all') {
      entries = entries.filter((e) => e.level === levelFilter);
    }
    if (searchQ) {
      entries = entries.filter(
        (e) =>
          e.message.toLowerCase().includes(searchQ) ||
          e.category.toLowerCase().includes(searchQ) ||
          (e.meta ? JSON.stringify(e.meta).toLowerCase().includes(searchQ) : false),
      );
    }

    res.json({
      entries: entries.slice(0, limit),
      totalCount: entries.length,
      logFile: logger.getLogFilePath(),
    });
  });

  app.post('/api/app/audit-logs', (req, res) => {
    const body = req.body as {
      level?: 'info' | 'warn' | 'error' | 'debug';
      category?: string;
      message?: string;
      meta?: Record<string, unknown>;
    };
    const msg = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!msg) {
      res.status(400).json({ error: 'message is required' });
      return;
    }
    const level =
      body.level === 'warn' || body.level === 'error' || body.level === 'debug' ? body.level : 'info';
    const category =
      typeof body.category === 'string' && body.category.trim() ? body.category.trim().slice(0, 48) : 'ui';
    logger.log(level, category, msg, body.meta);
    res.json({ ok: true });
  });

  app.get('/api/app/jobs', (_req, res) => {
    res.json({
      active: jobManager.listActive(),
      recent: appDb.listRecentJobs(50),
    });
  });

  app.post('/api/app/jobs/:id/cancel', (req, res) => {
    const cancelled = jobManager.cancelJob(req.params.id);
    res.json({ ok: cancelled });
  });

  app.get('/api/app/exports', (_req, res) => {
    res.json({
      exports: appDb.listExportHistory(100),
    });
  });

  app.post('/api/app/exports', (req, res) => {
    const body = req.body as {
      companyName?: string;
      periodFrom?: string;
      periodTo?: string;
      format?: string;
      scopeLabel?: string;
      rowCount?: number;
      status?: 'completed' | 'partial' | 'failed';
      filePath?: string;
      manifest?: Record<string, unknown>;
    };
    if (!body?.companyName || !body?.format) {
      res.status(400).json({ error: 'companyName and format are required' });
      return;
    }
    const id = appDb.recordExportHistory({
      companyName: body.companyName,
      periodFrom: body.periodFrom || '',
      periodTo: body.periodTo || '',
      format: body.format,
      scopeLabel: body.scopeLabel || 'Ledger Export',
      rowCount: Number(body.rowCount) || 0,
      status: body.status || 'completed',
      filePath: body.filePath ?? null,
      manifest: body.manifest,
    });
    logger.info('export', `Recorded export ${id}`, { format: body.format, rowCount: body.rowCount });
    res.json({ id, exports: appDb.listExportHistory(100) });
  });

const execFileAsync = promisify(execFile);

function quickTcpProbe(host: string, port: number, timeoutMs = 220): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      try {
        socket.destroy();
      } catch {
        // Ignore cleanup errors
      }
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

function getLocalLanIpv4Addresses(): string[] {
  const ips: string[] = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal && info.address) {
        if (!ips.includes(info.address)) ips.push(info.address);
      }
    }
  }
  return ips;
}

/**
 * Inspects running Tally processes on Windows (`tasklist` + `netstat -ano -p tcp`)
 * to uncover any custom TCP port a local TallyPrime / Tally.ERP 9 instance is listening on.
 */
async function discoverLocalTallyProcessPorts(): Promise<Array<{ host: string; port: number; name: string }>> {
  if (process.platform !== 'win32') return [];
  try {
    const { stdout: taskOut } = await execFileAsync('tasklist', ['/NH', '/FO', 'CSV'], {
      timeout: 2500,
    });
    const tallyPids = new Map<string, string>();
    for (const line of taskOut.split(/\r?\n/)) {
      const m = line.match(/^"([^"]+)","(\d+)"/);
      if (!m) continue;
      if (/tally/i.test(m[1])) {
        tallyPids.set(m[2], m[1]);
      }
    }
    if (tallyPids.size === 0) return [];

    const { stdout: netOut } = await execFileAsync('netstat', ['-ano', '-p', 'tcp'], {
      timeout: 2500,
    });
    const found: Array<{ host: string; port: number; name: string }> = [];
    const seen = new Set<string>();
    for (const line of netOut.split(/\r?\n/)) {
      const parts = line.trim().split(/\s+/);
      // TCP 0.0.0.0:2004 0.0.0.0:0 LISTENING 1234
      if (parts.length < 5 || parts[3]?.toUpperCase() !== 'LISTENING') continue;
      const pid = parts[4];
      const procName = tallyPids.get(pid);
      if (!procName) continue;
      const addr = parts[1];
      const colonIdx = addr.lastIndexOf(':');
      if (colonIdx === -1) continue;
      const rawHost = addr.slice(0, colonIdx).replace(/^\[|\]$/g, '');
      const port = parsePort(addr.slice(colonIdx + 1), -1);
      if (port === -1) continue;
      const targetHost = rawHost === '0.0.0.0' || rawHost === '::' || rawHost === '127.0.0.1' ? '127.0.0.1' : rawHost;
      const key = `${targetHost}:${port}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ host: targetHost, port, name: `${procName} (${targetHost}:${port})` });
    }
    return found;
  } catch {
    return [];
  }
}

  app.post('/api/tally/discover', async (req, res) => {
    const body = (req.body as { hosts?: string[]; ports?: number[]; scanLan?: boolean } | undefined) ?? {};
    const commonPorts = [2004, 9000, 9001, 9002, 9003, 9005, 9999, 10000, 2005, 8000];
    const candidateMap = new Map<string, { host: string; port: number; endpointId?: string; name?: string }>();

    // 1. User-configured & saved endpoints
    for (const ep of appDb.listEndpoints()) {
      if (!ep.enabled) continue;
      const check = validateLocalNetworkHost(ep.host);
      if (!check.ok) continue;
      const key = `${check.host}:${ep.port}`;
      candidateMap.set(key, { host: check.host, port: ep.port, endpointId: ep.id, name: ep.name });
    }

    // 2. Exact running Tally process listening ports (discovers custom ports automatically)
    const liveProcessPorts = await discoverLocalTallyProcessPorts();
    for (const lp of liveProcessPorts) {
      const check = validateLocalNetworkHost(lp.host);
      if (!check.ok) continue;
      const key = `${check.host}:${lp.port}`;
      if (!candidateMap.has(key)) {
        candidateMap.set(key, { host: check.host, port: lp.port, name: lp.name });
      }
    }

    // 3. Loopback + local machine IPv4 interfaces across common Tally ports
    const localIps = getLocalLanIpv4Addresses();
    const extraHosts = Array.isArray(body.hosts) ? body.hosts : ['127.0.0.1', ...localIps];
    const extraPorts = Array.isArray(body.ports) ? body.ports : commonPorts;

    for (const rawHost of extraHosts) {
      const check = validateLocalNetworkHost(String(rawHost));
      if (!check.ok) continue;
      for (const rawPort of extraPorts) {
        const port = parsePort(rawPort, -1);
        if (port === -1) continue;
        const key = `${check.host}:${port}`;
        if (!candidateMap.has(key)) {
          candidateMap.set(key, { host: check.host, port });
        }
      }
    }

    // 4. Optional /24 LAN subnet scan (pre-filtered by fast TCP connect before HTTP XML probe)
    const lanPorts = [2004, 9000, 9001, 9002, 9999, 10000];
    let scannedCount = candidateMap.size;
    if (body.scanLan) {
      const subnetPrefixes = Array.from(
        new Set(localIps.map((ip) => ip.split('.').slice(0, 3).join('.'))),
      ).slice(0, 2);
      const lanTasks: Array<{ host: string; port: number }> = [];
      for (const prefix of subnetPrefixes) {
        for (let lastOctet = 1; lastOctet <= 254; lastOctet++) {
          const h = `${prefix}.${lastOctet}`;
          for (const p of lanPorts) {
            if (!candidateMap.has(`${h}:${p}`)) {
              lanTasks.push({ host: h, port: p });
            }
          }
        }
      }
      scannedCount += lanTasks.length;
      const BATCH_SIZE = 64;
      for (let i = 0; i < lanTasks.length; i += BATCH_SIZE) {
        const batch = lanTasks.slice(i, i + BATCH_SIZE);
        const batchHits = await Promise.all(
          batch.map(async (item) => ((await quickTcpProbe(item.host, item.port, 180)) ? item : null)),
        );
        for (const hit of batchHits) {
          if (hit) {
            candidateMap.set(`${hit.host}:${hit.port}`, {
              host: hit.host,
              port: hit.port,
              name: `LAN Tally (${hit.host}:${hit.port})`,
            });
          }
        }
      }
    }

    const candidates = Array.from(candidateMap.values());
    const localIpSet = new Set(['127.0.0.1', 'localhost', ...localIps]);
    const rawProbes = await Promise.all(
      candidates.map(async (cand) => {
        const started = Date.now();
        try {
          const probe = await forwardToLocalTally(
            cand.port,
            Buffer.from(LIST_COMPANIES_PROBE_XML, 'utf8'),
            1200,
            cand.host,
          );
          if (!/<ENVELOPE[\s>]/i.test(probe.body) || /<ERROR>/i.test(probe.body)) {
            return null;
          }
          const latencyMs = Math.max(1, Date.now() - started);
          const companies = parseCompaniesXml(probe.body);
          return { cand, latencyMs, companies };
        } catch {
          return null;
        }
      }),
    );

    const reachableProbes = rawProbes
      .filter((r): r is NonNullable<typeof r> => r !== null)
      .sort((a, b) => {
        const aLoop = a.cand.host === '127.0.0.1' ? 0 : 1;
        const bLoop = b.cand.host === '127.0.0.1' ? 0 : 1;
        if (aLoop !== bLoop) return aLoop - bLoop;
        return a.latencyMs - b.latencyMs;
      });

    // Deduplicate local IP aliases and servers exposing identical company data
    const seenDataSignatures = new Set<string>();
    const seenLocalPorts = new Set<number>();
    const servers = [];

    for (const item of reachableProbes) {
      const isLocalAlias = localIpSet.has(item.cand.host);
      if (isLocalAlias && seenLocalPorts.has(item.cand.port)) {
        continue;
      }
      const companySig = item.companies
        .map((c) => (c.guid || c.companyNumber || c.name || '').trim().toLowerCase())
        .filter(Boolean)
        .sort()
        .join('||');
      if (companySig && seenDataSignatures.has(companySig)) {
        continue;
      }
      if (isLocalAlias) seenLocalPorts.add(item.cand.port);
      if (companySig) seenDataSignatures.add(companySig);

      const ep = appDb.upsertEndpoint({
        id: item.cand.endpointId || `ep-${item.cand.host.replace(/[^a-z0-9]/gi, '-')}-${item.cand.port}`,
        name: item.cand.name || `Tally (${item.cand.host}:${item.cand.port})`,
        host: item.cand.host,
        port: item.cand.port,
        enabled: true,
      });
      appDb.recordEndpointCheck(ep.id, { status: 'online', latencyMs: item.latencyMs, error: null });
      appDb.upsertDiscoveredCompanies(ep.id, ep.name, item.companies);
      servers.push({
        endpointId: ep.id,
        label: ep.name,
        host: item.cand.host,
        port: item.cand.port,
        latencyMs: item.latencyMs,
        companies: item.companies.map((c) => ({
          ...c,
          endpointId: ep.id,
          endpointLabel: ep.name,
        })),
      });
    }

    // Prune stale local-IP alias endpoints that belong to the same deduplicated local server
    const canonicalHosts = new Set(servers.map((s) => `${s.host}:${s.port}`));
    for (const existingEp of appDb.listEndpoints()) {
      const k = `${existingEp.host}:${existingEp.port}`;
      if (
        !canonicalHosts.has(k) &&
        localIpSet.has(existingEp.host) &&
        existingEp.host !== '127.0.0.1' &&
        seenLocalPorts.has(existingEp.port)
      ) {
        appDb.deleteEndpoint(existingEp.id);
      }
    }

    logger.info('discovery', `Auto-discovered ${servers.length} Tally server(s)`, {
      scannedCount,
      foundPorts: servers.map((s) => `${s.host}:${s.port}`),
    });

    res.json({
      scannedCount,
      servers,
      endpoints: appDb.listEndpoints(),
      discoveredCompanies: appDb.listDiscoveredCompanies(),
    });
  });

  // Endpoints CRUD & Live Discovery / Drift Verification
  app.get('/api/endpoints', (_req, res) => {
    res.json({
      endpoints: appDb.listEndpoints(),
      discoveredCompanies: appDb.listDiscoveredCompanies(),
    });
  });

  app.post('/api/endpoints', (req, res) => {
    const body = req.body as {
      id?: string;
      name?: string;
      host?: string;
      port?: number;
      bridgePort?: number;
      enabled?: boolean;
      isDefault?: boolean;
    };
    if (!body?.name?.trim() || !body?.host?.trim()) {
      res.status(400).json({ error: 'Endpoint name and host are required' });
      return;
    }
    const hostCheck = validateLocalNetworkHost(body.host);
    if (!hostCheck.ok) {
      res.status(400).json({ error: hostCheck.error });
      return;
    }
    const port = parsePort(body.port, -1);
    if (port === -1) {
      res.status(400).json({ error: 'Port must be an integer between 1024 and 65535' });
      return;
    }
    const endpoint = appDb.upsertEndpoint({
      id: body.id,
      name: body.name,
      host: hostCheck.host,
      port,
      bridgePort: parsePort(body.bridgePort, 9001),
      enabled: body.enabled,
      isDefault: body.isDefault,
    });
    logger.info('endpoints', `Saved endpoint ${endpoint.name}`, {
      endpointId: endpoint.id,
      host: endpoint.host,
      port: endpoint.port,
    });
    res.json({ endpoint, endpoints: appDb.listEndpoints() });
  });

  app.post('/api/endpoints/:id/test', async (req, res) => {
    const endpoint = appDb.listEndpoints().find((e) => e.id === req.params.id);
    if (!endpoint) {
      res.status(404).json({ error: 'Endpoint not found' });
      return;
    }
    const hostCheck = validateLocalNetworkHost(endpoint.host);
    if (!hostCheck.ok) {
      res.status(400).json({ error: hostCheck.error });
      return;
    }

    const started = Date.now();
    try {
      const probe = await forwardToLocalTally(
        endpoint.port,
        Buffer.from(LIST_COMPANIES_PROBE_XML, 'utf8'),
        8000,
        hostCheck.host,
      );
      const latencyMs = Math.max(1, Date.now() - started);
      const parsedCompanies = parseCompaniesXml(probe.body).map((c) => ({
        ...c,
        endpointId: endpoint.id,
        endpointLabel: endpoint.name,
      }));
      const updatedEndpoint = appDb.recordEndpointCheck(endpoint.id, {
        status: 'online',
        latencyMs,
        error: null,
      });
      const discovered = appDb.upsertDiscoveredCompanies(
        endpoint.id,
        endpoint.name,
        parsedCompanies,
      );
      logger.info('endpoints', `Endpoint probe succeeded for ${endpoint.name}`, {
        endpointId: endpoint.id,
        latencyMs,
        companyCount: parsedCompanies.length,
      });
      res.json({
        reachable: true,
        latencyMs,
        endpoint: updatedEndpoint,
        endpoints: appDb.listEndpoints(),
        companies: parsedCompanies,
        discoveredCompanies: discovered,
      });
    } catch (err) {
      const latencyMs = Math.max(1, Date.now() - started);
      const msg = err instanceof Error ? err.message : String(err);
      const updatedEndpoint = appDb.recordEndpointCheck(endpoint.id, {
        status: 'unreachable',
        latencyMs,
        error: msg,
      });
      logger.warn('endpoints', `Endpoint probe failed for ${endpoint.name}`, {
        endpointId: endpoint.id,
        error: msg,
      });
      res.json({
        reachable: false,
        latencyMs,
        error: `Cannot reach Tally at ${endpoint.host}:${endpoint.port} (${msg}). Confirm Tally XML/ODBC server is running and port ${endpoint.port} is open.`,
        endpoint: updatedEndpoint,
        endpoints: appDb.listEndpoints(),
        companies: [],
        discoveredCompanies: appDb.listDiscoveredCompanies(endpoint.id),
      });
    }
  });

  app.post('/api/endpoints/:id/verify-company', async (req, res) => {
    const endpoint = appDb.listEndpoints().find((e) => e.id === req.params.id);
    const body = req.body as { companyName?: string; guid?: string } | undefined;
    if (!endpoint || !body?.companyName?.trim()) {
      res.status(400).json({ error: 'Valid endpoint and companyName are required' });
      return;
    }
    try {
      const probe = await forwardToLocalTally(
        endpoint.port,
        Buffer.from(LIST_COMPANIES_PROBE_XML, 'utf8'),
        8000,
        endpoint.host,
      );
      const openCompanies = parseCompaniesXml(probe.body);
      const matched = openCompanies.find((c) => {
        if (body.guid && c.guid) {
          return c.guid.toLowerCase() === body.guid.toLowerCase();
        }
        return c.name.toLowerCase() === body.companyName!.trim().toLowerCase();
      });
      res.json({
        reachable: true,
        companyOpen: Boolean(matched),
        activeCompanyDrift: !matched,
        openCompanies: openCompanies.map((c) => ({ name: c.name, guid: c.guid ?? null })),
      });
    } catch (err) {
      res.json({
        reachable: false,
        companyOpen: false,
        activeCompanyDrift: true,
        error: err instanceof Error ? err.message : String(err),
        openCompanies: [],
      });
    }
  });

  app.delete('/api/endpoints/:id', (req, res) => {
    const deleted = appDb.deleteEndpoint(req.params.id);
    res.json({ ok: deleted, endpoints: appDb.listEndpoints() });
  });

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      localServer: localServerState,
      schemaVersion: appDb.getSchemaVersion(),
      dataDir: paths.rootDir,
    });
  });

  // Get or toggle the built-in local Tally XML server state
  app.get('/api/tally/server-state', (_req, res) => {
    res.json(localServerState);
  });

  app.post('/api/tally/server-state', (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid JSON payload' });
      return;
    }

    if (typeof body.enabled === 'boolean') {
      localServerState.enabled = body.enabled;
      if (body.enabled) {
        localServerState.startedAt = new Date().toISOString();
      }
    }

    if (body.edition === 'prime' || body.edition === 'erp9') {
      localServerState.edition = body.edition;
    }

    if (typeof body.port === 'number' && Number.isInteger(body.port)) {
      if (body.port < 1024 || body.port > 65535) {
        res.status(400).json({ error: 'Port must be between 1024 and 65535' });
        return;
      }
      localServerState.port = body.port;
    }

    res.json(localServerState);
  });

  // Direct Express proxy to desktop Tally on configured host:<tallyPort> (default 127.0.0.1:2004)
  app.get('/api/tally-proxy/health', async (req, res) => {
    const targetPort = parsePort(req.headers['x-tally-port'] ?? req.query.tallyPort, localServerState.port);
    const rawHost =
      (typeof req.headers['x-tally-host'] === 'string' && req.headers['x-tally-host']) ||
      (typeof req.query.host === 'string' && req.query.host) ||
      '127.0.0.1';
    const hostCheck = validateLocalNetworkHost(rawHost);
    if (!hostCheck.ok) {
      res.status(400).json({ error: hostCheck.error });
      return;
    }
    const targetHost = hostCheck.host;
    const started = Date.now();
    try {
      const probe = await forwardToLocalTally(
        targetPort,
        Buffer.from(LIST_COMPANIES_PROBE_XML, 'utf8'),
        6000,
        targetHost,
      );
      const companyMatches = probe.body.match(/<COMPANY\b[^>]*>/gi) ?? [];
      res.json({
        status: 'ok',
        proxyMode: 'express-localserver',
        tallyHost: targetHost,
        tallyPort: targetPort,
        latencyMs: Date.now() - started,
        tallyReachable: probe.statusCode >= 200 && probe.statusCode < 500,
        openCompaniesCount: companyMatches.length,
      });
    } catch (err) {
      res.json({
        status: 'ok',
        proxyMode: 'express-localserver',
        tallyHost: targetHost,
        tallyPort: targetPort,
        latencyMs: Date.now() - started,
        tallyReachable: false,
        openCompaniesCount: 0,
        tallyError: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/tally-proxy', async (req, res) => {
    const targetPort = parsePort(req.headers['x-tally-port'] ?? req.query.tallyPort, localServerState.port);
    const rawHost =
      (typeof req.headers['x-tally-host'] === 'string' && req.headers['x-tally-host']) ||
      (typeof req.query.host === 'string' && req.query.host) ||
      '127.0.0.1';
    const hostCheck = validateLocalNetworkHost(rawHost);
    if (!hostCheck.ok) {
      res.status(400).type('application/xml; charset=utf-8').send(`<RESPONSE><STATUS>0</STATUS><ERROR>${hostCheck.error}</ERROR></RESPONSE>`);
      return;
    }
    const targetHost = hostCheck.host;
    const timeoutMs = parseTimeoutMs(req.headers['x-timeout-ms'] ?? req.query.timeoutMs, 120000);
    const rawXml = typeof req.body === 'string' ? req.body : '';
    try {
      const result = await forwardToLocalTally(targetPort, Buffer.from(rawXml, 'utf8'), timeoutMs, targetHost);
      localServerState.requestsServed += 1;
      res.status(result.statusCode).type('application/xml; charset=utf-8').send(result.body);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn('tally-proxy', 'Failed forwarding XML to Tally', { targetHost, targetPort, error: msg });
      res.status(502).type('application/xml; charset=utf-8').send(
        `<RESPONSE><STATUS>0</STATUS><ERROR>Cannot reach Tally on ${targetHost}:${targetPort}: ${msg}</ERROR></RESPONSE>`,
      );
    }
  });

  // Built-in Local Tally XML HTTP Server endpoint (simulator)
  app.post('/api/tally/xml', (req, res) => {
    if (!localServerState.enabled) {
      res.status(503).type('application/xml').send(
        `<?xml version="1.0" encoding="UTF-8"?>
<RESPONSE>
  <STATUS>0</STATUS>
  <ERROR>Local Tally XML Server is currently disabled. Enable Local Server to fetch ledgers.</ERROR>
</RESPONSE>`,
      );
      return;
    }

    const rawXml = typeof req.body === 'string' ? req.body : '';
    const result = handleTallyXmlEnvelope(rawXml);
    localServerState.requestsServed += 1;
    res.status(result.status).type('application/xml; charset=utf-8').send(result.xml);
  });

  if (options?.enableVite !== false) {
    if (IS_PROD) {
      const distDir = path.resolve(__dirname, 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);

      app.use('*', async (req, res, next) => {
        try {
          const templatePath = path.resolve(__dirname, 'index.html');
          let html = fs.readFileSync(templatePath, 'utf-8');
          html = await vite.transformIndexHtml(req.originalUrl, html);
          res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
        } catch (err) {
          next(err);
        }
      });
    }
  }

  return {
    app,
    paths,
    logger,
    db: appDb,
    jobManager,
    close: () => {
      jobManager.cancelAll();
      appDb.close();
    },
  };
}

const isEntrypoint =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  createServerApp()
    .then((ctx) => {
      const server = ctx.app.listen(PORT, '0.0.0.0', () => {
        console.log(`Tally Data Intelligence Suite running at http://localhost:${PORT}`);
      });
      server.requestTimeout = 1900000;
      server.headersTimeout = 1900000;
      const shutdown = () => {
        ctx.close();
        server.close(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start Tally Data Intelligence Suite server:', err);
      process.exit(1);
    });
}
