import type { TallyCompany } from '../types/tally';

export interface DiscoveredTallyServer {
  endpointId: string;
  label: string;
  host: string;
  port: number;
  latencyMs: number;
  companies: TallyCompany[];
}

export interface DiscoveredCompanyRecord {
  id: string;
  endpointId: string;
  endpointLabel: string;
  name: string;
  guid: string | null;
  companyNumber: string | null;
  gstin: string;
  state: string;
  fyStart: string;
  fyEnd: string;
  lastSyncedAt: string;
}

export interface EndpointTestResult {
  reachable: boolean;
  latencyMs: number;
  error?: string;
  endpoint?: SavedEndpoint;
  endpoints: SavedEndpoint[];
  discoveredCompanies: DiscoveredCompanyRecord[];
}

export interface AppBootstrapData {
  appName: string;
  appVersion: string;
  schemaVersion: number;
  paths: {
    appDir: string;
    rootDir: string;
    dataDirMode: 'portable' | 'localappdata' | 'custom' | 'env';
    isPortableMode: boolean;
    appDirWritable: boolean;
    fallbackReason?: string;
    dbFile: string;
    logsDir: string;
    exportsDir: string;
    backupsDir: string;
  };
  storage: {
    rootDir: string;
    dbSizeBytes: number;
    logsSizeBytes: number;
    exportsSizeBytes: number;
    exportsFileCount: number;
    freeDiskBytes: number | null;
  };
  cacheCounts: {
    companies: number;
    ledgers: number;
    vouchers: number;
    voucherEntries: number;
    jobs: number;
    exports: number;
    findings: number;
    quarantined: number;
  };
  settings: {
    dataDir: string;
    retainRawPayloads: boolean;
    rawRetentionDays: number;
    concurrency: number;
    defaultTimeoutMs: number;
    redactDiagnostics: boolean;
    enableSimulatorFallback: boolean;
  };
  endpoints: SavedEndpoint[];
  discoveredCompanies: DiscoveredCompanyRecord[];
  activeJobs: ActiveJobItem[];
}

export interface SavedEndpoint {
  id: string;
  name: string;
  host: string;
  port: number;
  bridgePort: number;
  enabled: boolean;
  isDefault: boolean;
  lastCheckedAt: string | null;
  lastStatus: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
}

export interface ActiveJobItem {
  id: string;
  companyName: string;
  stage: string;
  progressMessage: string;
  startedAt: string;
  status: string;
}

export interface ExportHistoryRow {
  id: string;
  job_id: string | null;
  company_name: string;
  period_from: string;
  period_to: string;
  format: string;
  scope_label: string;
  row_count: number;
  status: string;
  file_path: string | null;
  manifest_json: string | null;
  created_at: string;
}

export async function fetchAppBootstrap(): Promise<AppBootstrapData | null> {
  try {
    const res = await fetch('/api/app/bootstrap');
    if (!res.ok) return null;
    return (await res.json()) as AppBootstrapData;
  } catch {
    return null;
  }
}

export async function saveAppSettings(
  patch: Partial<AppBootstrapData['settings']>,
): Promise<{
  settings: AppBootstrapData['settings'];
  paths: AppBootstrapData['paths'];
  storage: AppBootstrapData['storage'];
}> {
  const res = await fetch('/api/app/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const body = (await res.json()) as {
    error?: string;
    settings: AppBootstrapData['settings'];
    paths: AppBootstrapData['paths'];
    storage: AppBootstrapData['storage'];
  };
  if (!res.ok) {
    throw new Error(body.error || `Failed to save settings (HTTP ${res.status})`);
  }
  return body;
}

export async function clearAppCache(): Promise<{
  clearedLedgers: number;
  clearedVouchers: number;
  cacheCounts: AppBootstrapData['cacheCounts'];
  storage: AppBootstrapData['storage'];
}> {
  const res = await fetch('/api/app/cache/clear', { method: 'POST' });
  if (!res.ok) throw new Error(`Failed to clear cache (HTTP ${res.status})`);
  return (await res.json()) as {
    clearedLedgers: number;
    clearedVouchers: number;
    cacheCounts: AppBootstrapData['cacheCounts'];
    storage: AppBootstrapData['storage'];
  };
}

export interface AuditLogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  category: string;
  message: string;
  meta?: Record<string, unknown>;
}

export async function fetchAuditLogs(options?: {
  level?: string;
  q?: string;
  limit?: number;
}): Promise<{ entries: AuditLogEntry[]; totalCount: number; logFile?: string }> {
  try {
    const params = new URLSearchParams();
    if (options?.level) params.set('level', options.level);
    if (options?.q) params.set('q', options.q);
    if (options?.limit) params.set('limit', String(options.limit));
    const qs = params.toString();
    const res = await fetch(`/api/app/audit-logs${qs ? `?${qs}` : ''}`);
    if (!res.ok) return { entries: [], totalCount: 0 };
    const data = (await res.json()) as {
      entries?: AuditLogEntry[];
      totalCount?: number;
      logFile?: string;
    };
    return {
      entries: data.entries ?? [],
      totalCount: data.totalCount ?? (data.entries?.length ?? 0),
      logFile: data.logFile,
    };
  } catch {
    return { entries: [], totalCount: 0 };
  }
}

export async function recordAuditLog(payload: {
  level?: 'info' | 'warn' | 'error' | 'debug';
  category: string;
  message: string;
  meta?: Record<string, unknown>;
}): Promise<void> {
  try {
    await fetch('/api/app/audit-logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // Never disrupt UI workflow on offline logging errors
  }
}

export async function fetchRedactedDiagnostics(): Promise<Record<string, unknown>> {
  const res = await fetch('/api/app/diagnostics');
  if (!res.ok) throw new Error(`Failed to fetch diagnostics (HTTP ${res.status})`);
  return (await res.json()) as Record<string, unknown>;
}

export async function fetchExportHistory(): Promise<ExportHistoryRow[]> {
  try {
    const res = await fetch('/api/app/exports');
    if (!res.ok) return [];
    const data = (await res.json()) as { exports?: ExportHistoryRow[] };
    return data.exports ?? [];
  } catch {
    return [];
  }
}

export async function recordExportToHistory(payload: {
  companyName: string;
  periodFrom: string;
  periodTo: string;
  format: string;
  scopeLabel: string;
  rowCount: number;
  status?: 'completed' | 'partial' | 'failed';
  manifest?: Record<string, unknown>;
}): Promise<ExportHistoryRow[]> {
  try {
    const res = await fetch('/api/app/exports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { exports?: ExportHistoryRow[] };
    return data.exports ?? [];
  } catch {
    return [];
  }
}

export async function cancelBackendJob(jobId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/app/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return Boolean(data.ok);
  } catch {
    return false;
  }
}

export async function saveEndpoint(endpoint: {
  id?: string;
  name: string;
  host: string;
  port: number;
  bridgePort?: number;
  enabled?: boolean;
  isDefault?: boolean;
}): Promise<SavedEndpoint[]> {
  const res = await fetch('/api/endpoints', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(endpoint),
  });
  const body = (await res.json()) as { error?: string; endpoints?: SavedEndpoint[] };
  if (!res.ok) {
    throw new Error(body.error || `Failed to save endpoint (HTTP ${res.status})`);
  }
  return body.endpoints ?? [];
}

export async function deleteEndpoint(id: string): Promise<SavedEndpoint[]> {
  const res = await fetch(`/api/endpoints/${encodeURIComponent(id)}`, { method: 'DELETE' });
  const body = (await res.json()) as { endpoints?: SavedEndpoint[] };
  return body.endpoints ?? [];
}

export async function testEndpointById(id: string): Promise<EndpointTestResult> {
  const res = await fetch(`/api/endpoints/${encodeURIComponent(id)}/test`, { method: 'POST' });
  const body = (await res.json()) as EndpointTestResult & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `Failed to test endpoint (HTTP ${res.status})`);
  }
  return body;
}

export async function verifyCompanyOpenOnEndpoint(
  endpointId: string,
  companyName: string,
  guid?: string,
): Promise<{
  reachable: boolean;
  companyOpen: boolean;
  activeCompanyDrift: boolean;
  error?: string;
}> {
  const res = await fetch(`/api/endpoints/${encodeURIComponent(endpointId)}/verify-company`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ companyName, guid }),
  });
  return (await res.json()) as {
    reachable: boolean;
    companyOpen: boolean;
    activeCompanyDrift: boolean;
    error?: string;
  };
}

export async function discoverTallyServers(options?: {
  hosts?: string[];
  ports?: number[];
  scanLan?: boolean;
}): Promise<{
  scannedCount: number;
  servers: DiscoveredTallyServer[];
  endpoints: SavedEndpoint[];
  discoveredCompanies: DiscoveredCompanyRecord[];
}> {
  const res = await fetch('/api/tally/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options ?? {}),
  });
  if (!res.ok) {
    throw new Error(`Auto-discover failed (HTTP ${res.status})`);
  }
  return (await res.json()) as {
    scannedCount: number;
    servers: DiscoveredTallyServer[];
    endpoints: SavedEndpoint[];
    discoveredCompanies: DiscoveredCompanyRecord[];
  };
}
