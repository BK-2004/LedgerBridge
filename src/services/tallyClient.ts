import type {
  BillOutstandingRow,
  BridgeHealthStatus,
  FinancialStatementRow,
  LedgerViewMode,
  LocalServerSettings,
  RatioAnalysisRow,
  StatisticsRow,
  TallyBuiltInReportName,
  TallyCompany,
  TallyLedgerMaster,
  TallyVoucher,
  TrialBalanceRow,
  XmlExchangeLog,
} from '../types/tally';
import {
  buildTallyReportXml,
  buildTallyRequestXml,
  extractTallyLineError,
  parseBillsOutstandingXml,
  parseCompaniesXml,
  parseFinancialReportXml,
  parseLedgersXml,
  parseRatioAnalysisXml,
  parseStatisticsXml,
  parseTrialBalanceXml,
  parseVouchersXml,
} from '../utils/tallyXml';

export interface TallyFetchResult<T> {
  data: T;
  log: XmlExchangeLog;
}

export class TallyRequestError extends Error {
  log?: XmlExchangeLog;
  constructor(message: string, log?: XmlExchangeLog) {
    super(message);
    this.name = 'TallyRequestError';
    this.log = log;
  }
}

const MAX_LOGGED_RESPONSE_XML_CHARS = 64 * 1024;

function getLoggedResponseXml(responseXml: string): Pick<
  XmlExchangeLog,
  'responseXml' | 'responseXmlTruncated' | 'responseXmlOriginalLength'
> {
  if (responseXml.length <= MAX_LOGGED_RESPONSE_XML_CHARS) {
    return { responseXml };
  }

  const headLength = 48 * 1024;
  const tailLength = 16 * 1024;
  const omittedLength = responseXml.length - headLength - tailLength;
  return {
    responseXml: `${responseXml.slice(0, headLength)}\n<!-- LedgerBridge omitted ${omittedLength.toLocaleString()} middle characters to limit memory use -->\n${responseXml.slice(-tailLength)}`,
    responseXmlTruncated: true,
    responseXmlOriginalLength: responseXml.length,
  };
}

const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);
const preferredSameOriginEndpoints = new Set<string>();

const MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toIsoDateUtc(year: number, monthIndex0: number, day: number): string {
  const mm = String(monthIndex0 + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

function formatIsoSimple(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

export function computeSpanMonths(fromDate: string, toDate: string): number {
  const f = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDate.trim());
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toDate.trim());
  if (!f || !t) return 1;
  const fy = Number(f[1]);
  const fm = Number(f[2]);
  const ty = Number(t[1]);
  const tm = Number(t[2]);
  const diff = (ty - fy) * 12 + (tm - fm) + 1;
  return Math.max(1, diff);
}

/**
 * Computes effective Tally wait timeout in milliseconds (clamped 10s–1800s / 30m).
 * When autoAdjust !== false, scales minimum timeout upward according to synced ledger count
 * and date span / full-company scope so large Tally companies do not fail with false 120s timeouts.
 */
export function computeVolumeAdjustedTimeoutMs(
  baseTimeoutMs: number,
  opts?: {
    ledgerCount?: number;
    isFullCompany?: boolean;
    spanMonths?: number;
    autoAdjust?: boolean;
  },
): number {
  const clampedBase = Math.min(1800000, Math.max(10000, Math.round(baseTimeoutMs || 120000)));
  if (opts?.autoAdjust === false) return clampedBase;

  const ledgerCount = Math.max(0, opts?.ledgerCount ?? 0);
  const spanMonths = Math.max(1, opts?.spanMonths ?? 1);
  let recommended = clampedBase;

  if (opts?.isFullCompany) {
    if (ledgerCount >= 10000) {
      recommended = Math.max(recommended, Math.max(420000, spanMonths * 40000));
    } else if (ledgerCount >= 5000) {
      recommended = Math.max(recommended, Math.max(300000, spanMonths * 35000));
    } else if (ledgerCount >= 1000) {
      recommended = Math.max(recommended, Math.max(240000, spanMonths * 25000));
    } else if (spanMonths >= 6) {
      recommended = Math.max(recommended, 180000);
    }
  } else {
    if (ledgerCount >= 10000) {
      recommended = Math.max(recommended, 240000);
    } else if (ledgerCount >= 2500) {
      recommended = Math.max(recommended, 180000);
    } else if (ledgerCount >= 800 && spanMonths >= 6) {
      recommended = Math.max(recommended, 180000);
    }
  }

  return Math.min(1800000, Math.max(clampedBase, recommended));
}

export function splitIsoRangeIntoMonthlyChunks(
  fromDate: string,
  toDate: string,
): Array<{ fromDate: string; toDate: string; label: string }> {
  const f = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fromDate.trim());
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(toDate.trim());
  if (!f || !t || fromDate > toDate) {
    return [{ fromDate, toDate, label: `${formatIsoSimple(fromDate)} to ${formatIsoSimple(toDate)}` }];
  }

  let year = Number(f[1]);
  let month = Number(f[2]) - 1;
  const endYear = Number(t[1]);
  const endMonth = Number(t[2]) - 1;
  const chunks: Array<{ fromDate: string; toDate: string; label: string }> = [];

  while (year < endYear || (year === endYear && month <= endMonth)) {
    const monthStart = toIsoDateUtc(year, month, 1);
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const monthEnd = toIsoDateUtc(year, month, lastDay);
    const chunkFrom = monthStart < fromDate ? fromDate : monthStart;
    const chunkTo = monthEnd > toDate ? toDate : monthEnd;
    if (chunkFrom <= chunkTo) {
      chunks.push({
        fromDate: chunkFrom,
        toDate: chunkTo,
        label: `${MONTH_ABBR[month] ?? ''} ${year}`.trim(),
      });
    }
    month += 1;
    if (month > 11) {
      month = 0;
      year += 1;
    }
  }

  return chunks.length > 0
    ? chunks
    : [{ fromDate, toDate, label: `${formatIsoSimple(fromDate)} to ${formatIsoSimple(toDate)}` }];
}

export function validatePort(port: number, label: string): number {
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) {
    throw new Error(`${label} must be an integer between 1024 and 65535.`);
  }
  return n;
}

export function resolveBridgeEndpoint(settings: LocalServerSettings): {
  bridgeBaseUrl: string;
  bridgePort: number;
  tallyPort: number;
} {
  const normalizedHost = settings.host.trim().toLowerCase();
  if (!ALLOWED_LOCAL_HOSTS.has(normalizedHost)) {
    throw new Error('Local bridge host must be 127.0.0.1 or localhost.');
  }
  const bridgePort = validatePort(settings.bridgePort, 'Bridge port');
  const tallyPort = validatePort(settings.tallyPort, 'Tally port');
  return {
    bridgeBaseUrl: `http://${normalizedHost}:${bridgePort}`,
    bridgePort,
    tallyPort,
  };
}

function canUseSameOriginLocalProxy(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === '127.0.0.1' || host === 'localhost';
}

async function checkSameOriginProxyHealth(
  tallyPort: number,
  checkedAt: string,
  tallyHost = '127.0.0.1',
): Promise<BridgeHealthStatus | null> {
  if (!canUseSameOriginLocalProxy()) return null;
  try {
    const proxyRes = await fetch(
      `/api/tally-proxy/health?host=${encodeURIComponent(tallyHost)}&tallyPort=${tallyPort}`,
      {
        method: 'GET',
        headers: {
          'X-Tally-Port': String(tallyPort),
          'X-Tally-Host': tallyHost,
        },
      },
    );
    if (!proxyRes.ok) return null;
    const proxyBody = (await proxyRes.json()) as {
      tallyReachable?: boolean;
      openCompaniesCount?: number;
      tallyError?: string;
    };
    if (proxyBody.tallyReachable) {
      const count = proxyBody.openCompaniesCount ?? 0;
      return {
        checkedAt,
        bridgeEndpoint: `${window.location.origin}/api/tally-proxy`,
        bridgeReachable: true,
        tallyPort,
        tallyReachable: true,
        openCompaniesCount: count,
        message:
          count > 0
            ? `Connected to Tally (${tallyHost}:${tallyPort}) — ${count} open ${count === 1 ? 'company' : 'companies'} found.`
            : `Connected to Tally (${tallyHost}:${tallyPort}). Open a company in Tally to list ledgers.`,
      };
    }
    return {
      checkedAt,
      bridgeEndpoint: `${window.location.origin}/api/tally-proxy`,
      bridgeReachable: true,
      tallyPort,
      tallyReachable: false,
      openCompaniesCount: 0,
      message: `Tally did not respond on ${tallyHost}:${tallyPort}${proxyBody.tallyError ? ` (${proxyBody.tallyError})` : ''}.`,
    };
  } catch {
    return null;
  }
}

/**
 * Checks whether the local Tally CORS bridge (default 127.0.0.1:9001) or built-in Express local proxy
 * is running and whether it can reach desktop TallyPrime / Tally.ERP 9 on the configured Tally port (default 2004).
 */
export async function checkBridgeHealth(
  settings: LocalServerSettings,
): Promise<BridgeHealthStatus> {
  const checkedAt = new Date().toLocaleTimeString();
  const normalizedHost = settings.host.trim().toLowerCase();
  const tallyPort = validatePort(settings.tallyPort, 'Tally port');

  // For private LAN hosts (non-loopback) in browser, route directly via local Express proxy
  if (!ALLOWED_LOCAL_HOSTS.has(normalizedHost) && canUseSameOriginLocalProxy()) {
    const lanStatus = await checkSameOriginProxyHealth(tallyPort, checkedAt, settings.host.trim());
    if (lanStatus) return lanStatus;
  }

  const { bridgeBaseUrl, bridgePort } = resolveBridgeEndpoint(settings);
  const endpointKey = `${bridgeBaseUrl}|${tallyPort}`;

  if (preferredSameOriginEndpoints.has(endpointKey)) {
    const cachedProxyStatus = await checkSameOriginProxyHealth(tallyPort, checkedAt, normalizedHost);
    if (cachedProxyStatus) return cachedProxyStatus;
    preferredSameOriginEndpoints.delete(endpointKey);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.min(settings.timeoutMs || 120000, 8000));

  try {
    const res = await fetch(`${bridgeBaseUrl}/health?tallyPort=${tallyPort}`, {
      method: 'GET',
      headers: {
        'X-Tally-Port': String(tallyPort),
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        checkedAt,
        bridgeEndpoint: bridgeBaseUrl,
        bridgeReachable: false,
        tallyPort,
        tallyReachable: false,
        message: `Local bridge at ${bridgeBaseUrl} returned HTTP ${res.status}. Restart it with: node tally-bridge.mjs --tally-port=${tallyPort} --bridge-port=${bridgePort}`,
      };
    }

    const body = (await res.json()) as {
      status?: string;
      tallyReachable?: boolean;
      openCompaniesCount?: number;
      tallyError?: string;
    };

    if (body.tallyReachable) {
      preferredSameOriginEndpoints.delete(endpointKey);
      const count = body.openCompaniesCount ?? 0;
      return {
        checkedAt,
        bridgeEndpoint: bridgeBaseUrl,
        bridgeReachable: true,
        tallyPort,
        tallyReachable: true,
        openCompaniesCount: count,
        message:
          count > 0
            ? `Bridge online at ${bridgeBaseUrl} -> Tally port ${tallyPort} reachable (${count} open ${count === 1 ? 'company' : 'companies'}).`
            : `Bridge online at ${bridgeBaseUrl} -> Tally port ${tallyPort} reachable. Open a company in Tally to list ledgers.`,
      };
    }

    return {
      checkedAt,
      bridgeEndpoint: bridgeBaseUrl,
      bridgeReachable: true,
      tallyPort,
      tallyReachable: false,
      openCompaniesCount: 0,
      message: `Bridge is running at ${bridgeBaseUrl}, but Tally did not respond on 127.0.0.1:${tallyPort}${body.tallyError ? ` (${body.tallyError})` : ''}. Verify Tally ODBC/XML Server is enabled on port ${tallyPort}.`,
    };
  } catch (err) {
    // Fallback to built-in Express localserver proxy when running locally (e.g. npm run dev on localhost:3000)
    const proxyStatus = await checkSameOriginProxyHealth(tallyPort, checkedAt);
    if (proxyStatus) {
      if (proxyStatus.tallyReachable) {
        preferredSameOriginEndpoints.add(endpointKey);
      }
      return proxyStatus;
    }

    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      checkedAt,
      bridgeEndpoint: bridgeBaseUrl,
      bridgeReachable: false,
      tallyPort,
      tallyReachable: false,
      message: isTimeout
        ? `Health check timed out at ${bridgeBaseUrl}. Start the local bridge on your Tally PC: node tally-bridge.mjs --tally-port=${tallyPort} --bridge-port=${bridgePort}`
        : `Local bridge is not reachable at ${bridgeBaseUrl}. Start tally-bridge.mjs (--tally-port=${tallyPort} --bridge-port=${bridgePort}) or use Import XML as fallback.`,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function postXmlToEndpoint(
  endpointUrl: string,
  tallyPort: number,
  timeoutMs: number,
  requestXml: string,
  signal: AbortSignal,
  tallyHost = '127.0.0.1',
): Promise<Response> {
  return fetch(endpointUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'X-Tally-Port': String(tallyPort),
      'X-Tally-Host': tallyHost,
      'X-Timeout-Ms': String(timeoutMs),
    },
    body: requestXml,
    signal,
  });
}

async function sendTallyXmlViaBridge(
  settings: LocalServerSettings,
  operation: string,
  requestXml: string,
  companyName?: string,
  overrideTimeoutMs?: number,
): Promise<{ responseXml: string; log: XmlExchangeLog }> {
  if (!settings.enabled) {
    throw new Error('Tally connection is disabled.');
  }

  const normalizedHost = settings.host.trim();
  const tallyPort = validatePort(settings.tallyPort, 'Tally port');
  const effectiveTimeoutMs = Math.min(
    1800000,
    Math.max(10000, overrideTimeoutMs || settings.timeoutMs || 120000),
  );
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  let usedEndpoint = `${normalizedHost}:${tallyPort}`;
  let bridgeBaseUrl = '';
  let bridgePort = settings.bridgePort;

  const isLoopback = ALLOWED_LOCAL_HOSTS.has(normalizedHost.toLowerCase());
  if (isLoopback) {
    const resolved = resolveBridgeEndpoint(settings);
    bridgeBaseUrl = resolved.bridgeBaseUrl;
    bridgePort = resolved.bridgePort;
  }

  const endpointKey = `${bridgeBaseUrl || normalizedHost}|${tallyPort}`;

  try {
    let res: Response;
    if (!isLoopback && canUseSameOriginLocalProxy()) {
      usedEndpoint = `${window.location.origin}/api/tally-proxy`;
      res = await postXmlToEndpoint(
        `/api/tally-proxy?host=${encodeURIComponent(normalizedHost)}&tallyPort=${tallyPort}&timeoutMs=${effectiveTimeoutMs}`,
        tallyPort,
        effectiveTimeoutMs,
        requestXml,
        controller.signal,
        normalizedHost,
      );
    } else if (preferredSameOriginEndpoints.has(endpointKey) && canUseSameOriginLocalProxy()) {
      usedEndpoint = `${window.location.origin}/api/tally-proxy`;
      res = await postXmlToEndpoint(
        `/api/tally-proxy?host=${encodeURIComponent(normalizedHost)}&tallyPort=${tallyPort}&timeoutMs=${effectiveTimeoutMs}`,
        tallyPort,
        effectiveTimeoutMs,
        requestXml,
        controller.signal,
        normalizedHost,
      );
    } else {
      try {
        res = await postXmlToEndpoint(
          `${bridgeBaseUrl}/?tallyPort=${tallyPort}&timeoutMs=${effectiveTimeoutMs}`,
          tallyPort,
          effectiveTimeoutMs,
          requestXml,
          controller.signal,
          normalizedHost,
        );
      } catch (primaryErr) {
        // If standalone bridge 9001 is not running on localhost, seamlessly use built-in Express proxy
        if (canUseSameOriginLocalProxy() && !(primaryErr instanceof Error && primaryErr.name === 'AbortError')) {
          usedEndpoint = `${window.location.origin}/api/tally-proxy`;
          preferredSameOriginEndpoints.add(endpointKey);
          res = await postXmlToEndpoint(
            `/api/tally-proxy?host=${encodeURIComponent(normalizedHost)}&tallyPort=${tallyPort}&timeoutMs=${effectiveTimeoutMs}`,
            tallyPort,
            effectiveTimeoutMs,
            requestXml,
            controller.signal,
            normalizedHost,
          );
        } else {
          throw primaryErr;
        }
      }
    }

    const responseXml = await res.text();
    const durationMs = Math.max(1, Math.round(performance.now() - start));

    const log: XmlExchangeLog = {
      id: `xml-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString(),
      operation,
      endpoint: usedEndpoint,
      tallyPort,
      companyName,
      requestXml,
      ...getLoggedResponseXml(responseXml),
      durationMs,
      status: res.ok ? 'ok' : 'error',
    };

    if (!res.ok) {
      const errMatch = responseXml.match(/<ERROR>([\s\S]*?)<\/ERROR>/i);
      throw new TallyRequestError(
        errMatch
          ? errMatch[1].trim()
          : `Bridge at ${usedEndpoint} returned HTTP ${res.status} while forwarding to Tally port ${tallyPort}.`,
        log,
      );
    }

    const lineErr = extractTallyLineError(responseXml);
    if (lineErr) {
      throw new TallyRequestError(
        `Unsupported or unavailable in this Tally configuration: ${lineErr}`,
        { ...log, status: 'error' },
      );
    }

    return { responseXml, log };
  } catch (err) {
    if (err instanceof TallyRequestError) {
      throw err;
    }

    const durationMs = Math.max(1, Math.round(performance.now() - start));
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    const message = isTimeout
      ? `Request to Tally port ${tallyPort} timed out after ${Math.round(effectiveTimeoutMs / 1000)}s. Large companies/ledgers can lag in Tally — increase Tally Wait Limit (up to 30m custom) or enable Auto-Adjust for Volume and retry.`
      : `Could not reach the local bridge at ${bridgeBaseUrl}. Run "node tally-bridge.mjs --tally-port=${tallyPort} --bridge-port=${bridgePort}" on your Tally PC, or use Import XML as fallback.`;

    const errorLog: XmlExchangeLog = {
      id: `xml-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleTimeString(),
      operation,
      endpoint: usedEndpoint,
      tallyPort,
      companyName,
      requestXml,
      responseXml: `<!-- Bridge connection error -->\n${message}`,
      durationMs,
      status: 'error',
    };

    throw new TallyRequestError(message, errorLog);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchTallyCompanies(
  settings: LocalServerSettings,
): Promise<TallyFetchResult<TallyCompany[]>> {
  const requestXml = buildTallyRequestXml({
    kind: 'companies',
  });
  const { responseXml, log } = await sendTallyXmlViaBridge(
    settings,
    'List Open Companies',
    requestXml,
  );
  return {
    data: parseCompaniesXml(responseXml),
    log,
  };
}

export async function fetchTallyLedgers(
  settings: LocalServerSettings,
  companyName: string,
): Promise<TallyFetchResult<TallyLedgerMaster[]>> {
  const explicitCompany = companyName.trim();
  if (!explicitCompany) {
    throw new Error('Select an open Tally company before fetching ledgers.');
  }
  const requestXml = buildTallyRequestXml({
    kind: 'ledgers',
    companyName: explicitCompany,
  });
  const { responseXml, log } = await sendTallyXmlViaBridge(
    settings,
    `Fetch Ledgers (${explicitCompany})`,
    requestXml,
    explicitCompany,
  );
  return {
    data: parseLedgersXml(responseXml, explicitCompany),
    log,
  };
}

export async function fetchTallyVouchers(
  settings: LocalServerSettings,
  companyName: string,
  ledgerName: string | undefined,
  fromDate: string,
  toDate: string,
  viewMode: LedgerViewMode,
  overrideTimeoutMs?: number,
  voucherFetchProfile?: 'full' | 'daybook',
): Promise<TallyFetchResult<TallyVoucher[]>> {
  const explicitCompany = companyName.trim();
  if (!explicitCompany) {
    throw new Error('Select an open Tally company before fetching vouchers.');
  }
  const resolvedProfile: 'full' | 'daybook' =
    voucherFetchProfile ?? (ledgerName ? 'full' : 'daybook');
  const resolvedXmlViewMode: LedgerViewMode = ledgerName ? viewMode : 'normal';
  const requestXml = buildTallyRequestXml({
    kind: 'vouchers',
    companyName: explicitCompany,
    ledgerName,
    fromDate,
    toDate,
    viewMode: resolvedXmlViewMode,
    voucherFetchProfile: resolvedProfile,
  });
  const label = ledgerName
    ? `${viewMode === 'columnar' ? 'Columnar' : 'Normal'} Ledger (${ledgerName})`
    : `${voucherFetchProfile === 'daybook' ? 'Daybook Vouchers' : 'Company Vouchers'} (${explicitCompany})`;
  const { responseXml, log } = await sendTallyXmlViaBridge(
    settings,
    label,
    requestXml,
    explicitCompany,
    overrideTimeoutMs,
  );
  return {
    data: parseVouchersXml(responseXml, explicitCompany),
    log,
  };
}

export function fetchTallyDaybookVouchers(
  settings: LocalServerSettings,
  companyName: string,
  fromDate: string,
  toDate: string,
  overrideTimeoutMs?: number,
): Promise<TallyFetchResult<TallyVoucher[]>> {
  return fetchTallyVouchers(
    settings,
    companyName,
    undefined,
    fromDate,
    toDate,
    'normal',
    overrideTimeoutMs,
    'daybook',
  );
}

function splitIsoMidpoint(fromDate: string, toDate: string): [string, string] | null {
  const fMs = Date.parse(`${fromDate}T00:00:00Z`);
  const tMs = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(fMs) || !Number.isFinite(tMs) || tMs - fMs < 86400000) return null;
  const midMs = fMs + Math.floor((tMs - fMs) / 2 / 86400000) * 86400000;
  const midIso = new Date(midMs).toISOString().slice(0, 10);
  const nextIso = new Date(midMs + 86400000).toISOString().slice(0, 10);
  if (midIso < fromDate || nextIso > toDate) return null;
  return [midIso, nextIso];
}

export async function fetchTallyVouchersChunked(
  settings: LocalServerSettings,
  companyName: string,
  ledgerName: string | undefined,
  fromDate: string,
  toDate: string,
  viewMode: LedgerViewMode,
  opts?: {
    ledgerCount?: number;
    includeInventory?: boolean;
    onProgress?: (percent: number, detail: string, loadedCount: number) => void;
    onLog?: (log: XmlExchangeLog) => void;
  },
): Promise<{ data: TallyVoucher[]; logs: XmlExchangeLog[]; totalDurationMs: number }> {
  const chunks = splitIsoRangeIntoMonthlyChunks(fromDate, toDate);
  const perChunkTimeoutMs = computeVolumeAdjustedTimeoutMs(settings.timeoutMs, {
    ledgerCount: opts?.ledgerCount,
    isFullCompany: !ledgerName,
    spanMonths: 1,
    autoAdjust: settings.autoAdjustTimeout,
  });

  const voucherMap = new Map<string, TallyVoucher>();
  const logs: XmlExchangeLog[] = [];
  let totalDurationMs = 0;

  const fetchChunkWithHalfFallback = async (
    cFrom: string,
    cTo: string,
    depth = 0,
  ): Promise<TallyVoucher[]> => {
    try {
      const res = await fetchTallyVouchers(
        settings,
        companyName,
        ledgerName,
        cFrom,
        cTo,
        ledgerName ? viewMode : 'normal',
        perChunkTimeoutMs,
        ledgerName || opts?.includeInventory ? 'full' : 'daybook',
      );
      logs.push(res.log);
      totalDurationMs += res.log.durationMs;
      opts?.onLog?.(res.log);
      return res.data;
    } catch (err) {
      if (err instanceof TallyRequestError && err.log) {
        logs.push(err.log);
        opts?.onLog?.(err.log);
      }
      const isTimeout = err instanceof Error && /timed out/i.test(err.message);
      const mid = isTimeout && depth < 3 ? splitIsoMidpoint(cFrom, cTo) : null;
      if (!mid) throw err;
      const left = await fetchChunkWithHalfFallback(cFrom, mid[0], depth + 1);
      const right = await fetchChunkWithHalfFallback(mid[1], cTo, depth + 1);
      return [...left, ...right];
    }
  };

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const startPct = Math.max(5, Math.round((i / chunks.length) * 90));
    opts?.onProgress?.(
      startPct,
      `Fetching ${chunk.label} (${formatIsoSimple(chunk.fromDate)} to ${formatIsoSimple(chunk.toDate)}) — ${i + 1}/${chunks.length} (${voucherMap.size.toLocaleString()} vouchers loaded)...`,
      voucherMap.size,
    );
    const items = await fetchChunkWithHalfFallback(chunk.fromDate, chunk.toDate);
    for (const v of items) {
      voucherMap.set(v.id, v);
    }
    const donePct = Math.min(96, Math.round(((i + 1) / chunks.length) * 95));
    opts?.onProgress?.(
      donePct,
      `Loaded ${chunk.label} (${i + 1}/${chunks.length}) — ${voucherMap.size.toLocaleString()} vouchers cached in memory`,
      voucherMap.size,
    );
  }

  return {
    data: Array.from(voucherMap.values()),
    logs,
    totalDurationMs,
  };
}

export interface TallyBuiltInReportPayload {
  reportName: TallyBuiltInReportName;
  trialBalance?: TrialBalanceRow[];
  financialRows?: FinancialStatementRow[];
  bills?: BillOutstandingRow[];
  ratios?: RatioAnalysisRow[];
  statistics?: StatisticsRow[];
  rawXml: string;
}

export async function fetchTallyBuiltInReport(
  settings: LocalServerSettings,
  companyName: string,
  reportName: TallyBuiltInReportName,
  fromDate?: string,
  toDate?: string,
): Promise<TallyFetchResult<TallyBuiltInReportPayload>> {
  const explicitCompany = companyName.trim();
  if (!explicitCompany) {
    throw new Error('Select an open Tally company before fetching reports.');
  }
  const requestXml = buildTallyReportXml(reportName, explicitCompany, fromDate, toDate);
  const { responseXml, log } = await sendTallyXmlViaBridge(
    settings,
    `Report: ${reportName} (${explicitCompany})`,
    requestXml,
    explicitCompany,
  );

  const payload: TallyBuiltInReportPayload = {
    reportName,
    rawXml: responseXml,
  };

  if (reportName === 'Trial Balance') {
    const parsedRows = parseTrialBalanceXml(responseXml);
    try {
      const topXml = buildTallyReportXml('Trial Balance', explicitCompany, fromDate, toDate, 'No');
      const topRes = await sendTallyXmlViaBridge(
        settings,
        `Report: Trial Balance Top Groups (${explicitCompany})`,
        topXml,
        explicitCompany,
      );
      const topRows = parseTrialBalanceXml(topRes.responseXml);
      let topIdx = 0;
      for (const row of parsedRows) {
        if (
          topIdx < topRows.length &&
          row.name === topRows[topIdx].name &&
          Math.abs(row.closingDebit - topRows[topIdx].closingDebit) < 0.01 &&
          Math.abs(row.closingCredit - topRows[topIdx].closingCredit) < 0.01
        ) {
          row.isPrimaryGroup = true;
          topIdx += 1;
        } else {
          row.isPrimaryGroup = false;
        }
      }
    } catch {
      // Fallback safely without failing the main Trial Balance response
    }
    payload.trialBalance = parsedRows;
  } else if (reportName === 'Profit and Loss' || reportName === 'Balance Sheet') {
    payload.financialRows = parseFinancialReportXml(responseXml);
  } else if (reportName === 'Bills Payable' || reportName === 'Bills Receivable') {
    payload.bills = parseBillsOutstandingXml(responseXml);
  } else if (reportName === 'Ratio Analysis') {
    payload.ratios = parseRatioAnalysisXml(responseXml);
  } else if (reportName === 'Statistics') {
    payload.statistics = parseStatisticsXml(responseXml);
  }

  return { data: payload, log };
}
