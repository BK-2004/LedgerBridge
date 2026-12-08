import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { ensureAppDataPaths, saveConfiguredDataDir } from './paths.ts';
import { AppDatabase } from './db.ts';
import { LocalLogger } from './logger.ts';
import { JobManager } from './jobManager.ts';
import { createServerApp } from '../server.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('portable paths default to <appDir>/data (even with spaces), fall back when read-only, and preserve data on relocation', () => {
  const tempRoot = makeTempDir('tdis-portable test (v1)-');
  const appDir = path.join(tempRoot, 'App With Spaces');
  fs.mkdirSync(appDir, { recursive: true });

  const prevAppDir = process.env.TDIS_APP_DIR;
  const prevDataDir = process.env.TDIS_DATA_DIR;
  const prevReadOnly = process.env.TDIS_FORCE_READONLY_APP;
  delete process.env.TDIS_DATA_DIR;
  delete process.env.TDIS_FORCE_READONLY_APP;
  process.env.TDIS_APP_DIR = appDir;

  try {
    const portable = ensureAppDataPaths();
    assert.equal(portable.isPortableMode, true);
    assert.equal(portable.dataDirMode, 'portable');
    assert.equal(portable.rootDir, path.join(appDir, 'data'));
    assert.equal(fs.existsSync(portable.dbDir), true);
    assert.equal(fs.existsSync(portable.exportsDir), true);

    // Simulate read-only app folder fallback
    process.env.TDIS_FORCE_READONLY_APP = '1';
    const fallback = ensureAppDataPaths();
    assert.equal(fallback.isPortableMode, false);
    assert.equal(fallback.dataDirMode, 'localappdata');
    assert.ok(fallback.fallbackReason);
    delete process.env.TDIS_FORCE_READONLY_APP;

    // Configure custom portable location and verify original data remains untouched
    const customDir = path.join(tempRoot, 'Moved Data Folder');
    const sentinel = path.join(portable.exportsDir, 'keep-me.txt');
    fs.writeFileSync(sentinel, 'user-export', 'utf8');

    const saved = saveConfiguredDataDir(customDir);
    assert.equal(saved.rootDir, customDir);
    assert.equal(fs.existsSync(sentinel), true);
    assert.equal(ensureAppDataPaths().rootDir, customDir);
  } finally {
    if (prevAppDir === undefined) delete process.env.TDIS_APP_DIR;
    else process.env.TDIS_APP_DIR = prevAppDir;
    if (prevDataDir === undefined) delete process.env.TDIS_DATA_DIR;
    else process.env.TDIS_DATA_DIR = prevDataDir;
    if (prevReadOnly === undefined) delete process.env.TDIS_FORCE_READONLY_APP;
    else process.env.TDIS_FORCE_READONLY_APP = prevReadOnly;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('SQLite migrations are idempotent, preserve settings/exports across restarts, and clearStagedCache keeps config', () => {
  const tempRoot = makeTempDir('tdis-db-test-');
  const dbFile = path.join(tempRoot, 'db', 'tdis.sqlite');

  try {
    const db1 = new AppDatabase(dbFile, tempRoot);
    assert.equal(db1.getSchemaVersion(), 1);
    assert.equal(db1.listEndpoints().length, 1);
    assert.equal(db1.listEndpoints()[0].port, 2004);

    db1.saveSettings({
      ...db1.getSettings(tempRoot),
      defaultTimeoutMs: 180000,
      concurrency: 2,
    });
    db1.recordExportHistory({
      companyName: 'Test Co',
      periodFrom: '2025-04-01',
      periodTo: '2026-03-31',
      format: 'xlsx',
      scopeLabel: 'Cash',
      rowCount: 42,
      status: 'completed',
    });
    // Insert a staged ledger row
    db1.db
      .prepare(
        `INSERT INTO ledgers (company_key, name, parent_group, opening_paise, updated_at)
         VALUES ('Test Co', 'Cash', 'Cash-in-Hand', 10000, ?)`,
      )
      .run(new Date().toISOString());
    db1.close();

    // Re-open (simulating restart/upgrade/relocation)
    const db2 = new AppDatabase(dbFile, tempRoot);
    assert.equal(db2.listEndpoints().length, 1);
    assert.equal(db2.getSettings(tempRoot).defaultTimeoutMs, 180000);
    assert.equal(db2.listExportHistory().length, 1);
    assert.equal(db2.getCacheCounts().ledgers, 1);

    const cleared = db2.clearStagedCache();
    assert.equal(cleared.clearedLedgers, 1);
    assert.equal(db2.getCacheCounts().ledgers, 0);
    assert.equal(db2.listExportHistory().length, 1);
    assert.equal(db2.listEndpoints().length, 1);
    db2.close();
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('LocalLogger redacts credentials, GSTINs, PANs, and XML financial payloads, and JobManager cancels via AbortSignal', () => {
  const tempRoot = makeTempDir('tdis-log-job-');
  const dbFile = path.join(tempRoot, 'db', 'tdis.sqlite');
  const logsDir = path.join(tempRoot, 'logs');

  try {
    const logger = new LocalLogger(logsDir);
    logger.info('test', 'Fetched <ENVELOPE><AMOUNT>-5000</AMOUNT></ENVELOPE> for 29AABCK4821M1Z5 / AABCK4821M', {
      password: 'super-secret-password',
      apiKey: 'secret-key-123',
      token: 'Bearer abcdef12345',
    });

    const diag = logger.buildDiagnosticReport({ appName: 'TDIS' });
    const text = JSON.stringify(diag);
    assert.equal(text.includes('super-secret-password'), false);
    assert.equal(text.includes('secret-key-123'), false);
    assert.equal(text.includes('29AABCK4821M1Z5'), false);
    assert.equal(text.includes('AABCK4821M'), false);
    assert.equal(text.includes('-5000'), false);
    assert.match(text, /REDACTED/);

    const db = new AppDatabase(dbFile, tempRoot);
    const jm = new JobManager(db, logger);
    const job = jm.createJob({
      companyName: 'Test Co',
      periodFrom: '2025-04-01',
      periodTo: '2026-03-31',
    });
    assert.equal(job.controller.signal.aborted, false);
    assert.equal(jm.listActive().length, 1);

    const cancelled = jm.cancelJob(job.id);
    assert.equal(cancelled, true);
    assert.equal(job.controller.signal.aborted, true);
    assert.equal(jm.listActive().length, 0);

    const row = db.db
      .prepare('SELECT status FROM extraction_jobs WHERE id = ?')
      .get(job.id) as { status: string };
    assert.equal(row.status, 'cancelled');
    db.close();
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Phase 1 Express API serves bootstrap, endpoints CRUD, settings, export history, and redacted diagnostics', async () => {
  const tempRoot = makeTempDir('tdis-api-test-');
  const ctx = await createServerApp({ dataDir: tempRoot, enableVite: false });
  const srv = ctx.app.listen(0, '127.0.0.1');

  try {
    await new Promise<void>((resolve) => srv.once('listening', resolve));
    const port = (srv.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const bootRes = await fetch(`${base}/api/app/bootstrap`);
    assert.equal(bootRes.status, 200);
    const boot = (await bootRes.json()) as {
      schemaVersion: number;
      endpoints: Array<{ id: string }>;
      paths: { rootDir: string };
    };
    assert.equal(boot.schemaVersion, 1);
    assert.equal(boot.endpoints.length, 1);
    assert.equal(boot.paths.rootDir, tempRoot);

    const epRes = await fetch(`${base}/api/endpoints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Second Tally', host: '127.0.0.1', port: 9000 }),
    });
    assert.equal(epRes.status, 200);
    const epData = (await epRes.json()) as { endpoints: Array<{ port: number }> };
    assert.equal(epData.endpoints.length, 2);

    const expRes = await fetch(`${base}/api/app/exports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyName: 'Test Co',
        periodFrom: '2025-04-01',
        periodTo: '2026-03-31',
        format: 'xlsx',
        scopeLabel: 'Cash',
        rowCount: 10,
      }),
    });
    assert.equal(expRes.status, 200);
    const expData = (await expRes.json()) as { exports: Array<{ scope_label: string }> };
    assert.equal(expData.exports[0].scope_label, 'Cash');

    const diagRes = await fetch(`${base}/api/app/diagnostics`);
    assert.equal(diagRes.status, 200);
    const diag = (await diagRes.json()) as { redactionPolicy: string };
    assert.match(diag.redactionPolicy, /redacted/i);

    const postAuditRes = await fetch(`${base}/api/app/audit-logs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        level: 'warn',
        category: 'xml_import',
        message: 'Skipped 1 malformed voucher for 29AABCK4821M1Z5',
      }),
    });
    assert.equal(postAuditRes.status, 200);

    const getAuditRes = await fetch(`${base}/api/app/audit-logs?level=warn`);
    assert.equal(getAuditRes.status, 200);
    const auditData = (await getAuditRes.json()) as {
      entries: Array<{ level: string; category: string; message: string }>;
    };
    assert.ok(auditData.entries.length >= 1);
    assert.equal(auditData.entries[0].level, 'warn');
    assert.equal(auditData.entries[0].message.includes('29AABCK4821M1Z5'), false);
    assert.match(auditData.entries[0].message, /REDACTED_GSTIN/);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    ctx.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
