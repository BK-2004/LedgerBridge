import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Database,
  Download,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  History,
  Info,
  LayoutDashboard,
  Moon,
  Plug,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Sliders,
  Sun,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { BridgeHealthStatus, LocalServerSettings, TallyCompany } from '../types/tally';
import {
  fetchAuditLogs,
  type AppBootstrapData,
  type AuditLogEntry,
  type ExportHistoryRow,
} from '../services/appBackendClient';
import type { NavSection } from './Sidebar';
import { SearchableSelect } from './SearchableSelect';
import { formatTallyDate, formatTimestampDdMmYyyy } from '../utils/ledgerEngine';

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/* ============================================================================
 * 1. DASHBOARD VIEW
 * ========================================================================== */
interface DashboardViewProps {
  bootstrap: AppBootstrapData | null;
  serverSettings: LocalServerSettings;
  bridgeHealth: BridgeHealthStatus | null;
  selectedCompany: TallyCompany | undefined;
  syncedLedgerCount: number;
  loadedVoucherCount: number;
  exportHistory: ExportHistoryRow[];
  onNavigate: (section: NavSection) => void;
  onCancelJob: (jobId: string) => void;
}

export function DashboardView({
  bootstrap,
  serverSettings,
  bridgeHealth,
  selectedCompany,
  syncedLedgerCount,
  loadedVoucherCount,
  exportHistory,
  onNavigate,
  onCancelJob,
}: DashboardViewProps) {
  const tallyOnline = Boolean(bridgeHealth?.bridgeReachable && bridgeHealth?.tallyReachable);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            LedgerBridge — Workspace Overview
          </h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Offline-first portable Tally extraction, staging, audit analytics, and workbook export workbench.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('server')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Plug className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
            Connections
          </button>
          <button
            type="button"
            onClick={() => onNavigate('exporter')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-tiffany-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-tiffany-300"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Open Data Exports
          </button>
        </div>
      </div>

      {/* Top KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Tally Endpoint</span>
            <Activity className={`h-4 w-4 ${tallyOnline ? 'text-tiffany-600 dark:text-tiffany-400' : 'text-amber-500'}`} />
          </div>
          <div className="mt-2 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
            {serverSettings.host}:{serverSettings.tallyPort}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {tallyOnline ? 'Reachable' : 'Standby — test in Connections or Data Exports'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Active Company &amp; Session</span>
            <LayoutDashboard className="h-4 w-4 text-tiffany-600 dark:text-tiffany-400" />
          </div>
          <div className="mt-2 truncate text-sm font-semibold text-slate-900 dark:text-slate-100" title={selectedCompany?.name}>
            {selectedCompany?.name || 'No company loaded'}
          </div>
          <div className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {syncedLedgerCount.toLocaleString()} ledgers · {loadedVoucherCount.toLocaleString()} vouchers
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Portable Data &amp; SQLite</span>
            <Database className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
            {bootstrap ? `Schema v${bootstrap.schemaVersion}` : 'Offline Browser Mode'}
          </div>
          <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400" title={bootstrap?.paths.rootDir}>
            {bootstrap
              ? `${bootstrap.paths.isPortableMode ? 'Portable' : 'LocalAppData'} · ${formatBytes(bootstrap.storage.dbSizeBytes)}`
              : 'Connect via local server for SQLite staging'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Recorded Exports</span>
            <History className="h-4 w-4 text-tiffany-600 dark:text-tiffany-400" />
          </div>
          <div className="mt-2 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
            {exportHistory.length.toLocaleString()} Exports
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Stored locally in SQLite export_history
          </div>
        </div>
      </div>

      {/* Active Jobs */}
      {bootstrap && bootstrap.activeJobs.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-800/60 dark:bg-amber-950/30">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-amber-100">
            Active Extraction Jobs ({bootstrap.activeJobs.length})
          </h3>
          <div className="mt-2 space-y-2">
            {bootstrap.activeJobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2 text-xs dark:border-amber-800/50 dark:bg-slate-900"
              >
                <div>
                  <span className="font-semibold">{job.companyName}</span> · {job.progressMessage}
                </div>
                <button
                  type="button"
                  onClick={() => onCancelJob(job.id)}
                  className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Cancel Job
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Quick Shortcuts & Recent Exports */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Workflow Shortcuts
          </h3>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {(
              [
                { id: 'exporter', title: 'Data Exports', desc: 'Sync 15k+ ledgers, adjust & export Excel', icon: FileSpreadsheet },
                { id: 'audit', title: 'Audit Analytics', desc: 'Sec. 36(4) Cash, MSME 43B(h), Gaps', icon: ShieldAlert },
                { id: 'analysis', title: 'Tally Analysis', desc: 'Trial Bal, P&L, Bills Payable & GST Register', icon: BarChart3 },
                { id: 'settings', title: 'Portable Settings', desc: 'Data location, cache, logs & diagnostics', icon: Settings },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className="flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left transition-colors hover:border-tiffany-400 hover:bg-tiffany-50/40 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:bg-slate-800"
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-tiffany-600 dark:text-tiffany-400" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{item.title}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Exports
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-medium text-tiffany-700 hover:underline dark:text-tiffany-300"
            >
              View all &rarr;
            </button>
          </div>
          {exportHistory.length === 0 ? (
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              No exports recorded yet in this data directory. Export any ledger or report to populate history.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {exportHistory.slice(0, 5).map((ex) => (
                <div key={ex.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                      {ex.scope_label}
                    </div>
                    <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {ex.company_name} · {formatTallyDate(ex.period_from)} to {formatTallyDate(ex.period_to)}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono">
                    <span className="rounded bg-tiffany-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-tiffany-900 dark:bg-tiffany-950 dark:text-tiffany-200">
                      {ex.format}
                    </span>
                    <div className="mt-0.5 text-[11px] text-slate-500">{ex.row_count} rows</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. CUSTOM REPORTS VIEW (PHASE 1 FOUNDATION)
 * ========================================================================== */
export function CustomReportsView({
  onNavigateExporter,
}: {
  onNavigateExporter: () => void;
}) {
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
          Custom Reports (Constrained Builder Foundation)
        </h2>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
          Safe, schema-validated report definitions over normalized Tally tables (no arbitrary SQL execution).
        </p>
      </div>

      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-5 text-xs text-slate-800 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100">
        <div className="flex items-start gap-2.5">
          <Sliders className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1.5">
            <div className="font-semibold">
              Phase 1 Foundation Ready — Full Interactive Builder Scheduled in Phase 8
            </div>
            <p className="leading-relaxed">
              The SQLite <code className="font-mono">custom_reports</code> table is initialized and
              migrated. The constrained field-whitelisted report builder (dataset selection, column
              picker, grouping, aggregations, and schema-version validation) will be delivered in Phase 8
              once SQLite master/voucher staging (Phases 3–4) is complete.
            </p>
            <p className="leading-relaxed">
              In the meantime, you can configure F8 dynamic/grouped columns in <strong>Columnar Config</strong> or export filtered ledgers from <strong>Data Exports</strong>.
            </p>
          </div>
        </div>
        <div className="mt-4">
          <button
            type="button"
            onClick={onNavigateExporter}
            className="rounded-lg bg-tiffany-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-tiffany-300"
          >
            Go to Data Exports
          </button>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. EXPORT HISTORY VIEW
 * ========================================================================== */
interface ExportHistoryViewProps {
  exportsList: ExportHistoryRow[];
  onRefresh: () => void;
}

export function ExportHistoryView({ exportsList, onRefresh }: ExportHistoryViewProps) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return exportsList;
    return exportsList.filter(
      (r) =>
        r.company_name.toLowerCase().includes(q) ||
        r.scope_label.toLowerCase().includes(q) ||
        r.format.toLowerCase().includes(q),
    );
  }, [exportsList, query]);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Export History &amp; Output Manifests
          </h2>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Persisted in SQLite <code className="font-mono">export_history</code> inside your local data directory.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="relative max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search company, scope, format..."
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                <th className="px-4 py-2.5 font-semibold">Timestamp (Local)</th>
                <th className="px-4 py-2.5 font-semibold">Company</th>
                <th className="px-4 py-2.5 font-semibold">Scope</th>
                <th className="px-4 py-2.5 font-semibold">Period</th>
                <th className="px-4 py-2.5 font-semibold">Format</th>
                <th className="px-4 py-2.5 text-right font-semibold">Rows</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No export records found.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {formatTimestampDdMmYyyy(row.created_at)}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      {row.company_name}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">{row.scope_label}</td>
                    <td className="px-4 py-2.5 font-mono whitespace-nowrap">
                      {formatTallyDate(row.period_from)} to {formatTallyDate(row.period_to)}
                    </td>
                    <td className="px-4 py-2.5 font-mono uppercase">{row.format}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {row.row_count.toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          row.status === 'completed'
                            ? 'bg-tiffany-100 text-tiffany-900 dark:bg-tiffany-950 dark:text-tiffany-200'
                            : 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 4. SETTINGS & PORTABLE DATA / DIAGNOSTICS VIEW
 * ========================================================================== */
interface SettingsViewProps {
  bootstrap: AppBootstrapData | null;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onSaveSettings: (patch: Partial<AppBootstrapData['settings']>) => Promise<void>;
  onClearCache: () => Promise<void>;
  onFetchDiagnostics: () => Promise<Record<string, unknown>>;
  onSyncTimeoutToUi: (timeoutMs: number) => void;
}

export function SettingsView({
  bootstrap,
  darkMode,
  onToggleDarkMode,
  onSaveSettings,
  onClearCache,
  onFetchDiagnostics,
  onSyncTimeoutToUi,
}: SettingsViewProps) {
  const [dataDirInput, setDataDirInput] = useState(bootstrap?.paths.rootDir ?? '');
  const [concurrency, setConcurrency] = useState(bootstrap?.settings.concurrency ?? 1);
  const [defaultTimeoutMs, setDefaultTimeoutMs] = useState(
    bootstrap?.settings.defaultTimeoutMs ?? 120000,
  );
  const [retainRaw, setRetainRaw] = useState(bootstrap?.settings.retainRawPayloads ?? false);
  const [rawRetentionDays, setRawRetentionDays] = useState(
    bootstrap?.settings.rawRetentionDays ?? 7,
  );
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [diagPreview, setDiagPreview] = useState<string | null>(null);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [auditTotalCount, setAuditTotalCount] = useState(0);
  const [auditLogFile, setAuditLogFile] = useState<string | undefined>(undefined);
  const [auditLevelFilter, setAuditLevelFilter] = useState<'all' | 'info' | 'warn' | 'error'>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);

  const loadAuditLogs = async (lvl = auditLevelFilter, q = auditSearch) => {
    setAuditLoading(true);
    try {
      const res = await fetchAuditLogs({ level: lvl, q: q.trim() || undefined, limit: 200 });
      setAuditEntries(res.entries);
      setAuditTotalCount(res.totalCount);
      setAuditLogFile(res.logFile);
    } finally {
      setAuditLoading(false);
    }
  };

  useEffect(() => {
    void loadAuditLogs(auditLevelFilter, auditSearch);
  }, [auditLevelFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (bootstrap) {
      setDataDirInput(bootstrap.paths.rootDir);
      setConcurrency(bootstrap.settings.concurrency);
      setDefaultTimeoutMs(bootstrap.settings.defaultTimeoutMs);
      setRetainRaw(bootstrap.settings.retainRawPayloads);
      setRawRetentionDays(bootstrap.settings.rawRetentionDays);
    }
  }, [bootstrap]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      await onSaveSettings({
        dataDir: dataDirInput.trim(),
        concurrency,
        defaultTimeoutMs,
        retainRawPayloads: retainRaw,
        rawRetentionDays,
      });
      onSyncTimeoutToUi(defaultTimeoutMs);
      setStatusMsg('Settings saved locally to SQLite.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmClearCache = async () => {
    setConfirmClearOpen(false);
    setErrorMsg(null);
    try {
      await onClearCache();
      setStatusMsg('Staged SQLite cache cleared. Endpoints, settings, and export history preserved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to clear cache.');
    }
  };

  const handleCopyDiagnostics = async () => {
    setErrorMsg(null);
    try {
      const diag = await onFetchDiagnostics();
      const text = JSON.stringify(diag, null, 2);
      setDiagPreview(text);
      try {
        await navigator.clipboard.writeText(text);
        setCopiedDiag(true);
        setTimeout(() => setCopiedDiag(false), 2000);
      } catch {
        // Preview still shown below if clipboard API is restricted
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to build diagnostics.');
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
          Portable Storage, Performance &amp; Privacy Settings
        </h2>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
          Zero cloud telemetry or automatic uploads. All SQLite data, logs, and exports remain in your configured local data folder.
        </p>
      </div>

      {/* Portable Data Location Summary */}
      {bootstrap && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-tiffany-600 dark:text-tiffany-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Data Storage Folder
              </h3>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                bootstrap.paths.isPortableMode
                  ? 'bg-tiffany-100 text-tiffany-900 dark:bg-tiffany-950 dark:text-tiffany-200'
                  : 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200'
              }`}
            >
              {bootstrap.paths.isPortableMode ? 'Portable Folder' : 'Local AppData'}
            </span>
          </div>

          {bootstrap.paths.fallbackReason && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{bootstrap.paths.fallbackReason}</span>
            </div>
          )}

          <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
            <div>
              <div className="text-slate-500">Data Root Directory</div>
              <div className="mt-0.5 break-all font-mono text-slate-900 dark:text-slate-100">
                {bootstrap.paths.rootDir}
              </div>
            </div>
            <div>
              <div className="text-slate-500">SQLite Database</div>
              <div className="mt-0.5 break-all font-mono text-slate-900 dark:text-slate-100">
                {bootstrap.paths.dbFile} ({formatBytes(bootstrap.storage.dbSizeBytes)})
              </div>
            </div>
            <div>
              <div className="text-slate-500">Logs Directory</div>
              <div className="mt-0.5 break-all font-mono text-slate-700 dark:text-slate-300">
                {bootstrap.paths.logsDir} ({formatBytes(bootstrap.storage.logsSizeBytes)})
              </div>
            </div>
            <div>
              <div className="text-slate-500">Free Disk Space</div>
              <div className="mt-0.5 font-mono text-slate-900 dark:text-slate-100">
                {formatBytes(bootstrap.storage.freeDiskBytes)}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Configurable Preferences Form */}
      <form
        onSubmit={(e) => void handleSave(e)}
        className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
          Data Directory, Retention &amp; Concurrency
        </h3>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="settings-datadir" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Portable / Data Directory Path
            </label>
            <div className="mt-1 flex items-center gap-2">
              <FolderOpen className="h-4 w-4 shrink-0 text-slate-400" />
              <input
                id="settings-datadir"
                type="text"
                value={dataDirInput}
                onChange={(e) => setDataDirInput(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Defaults to <code className="font-mono">&lt;appDir&gt;\data</code> when writable, or{' '}
              <code className="font-mono">%LOCALAPPDATA%\TallyDataIntelligenceSuite</code> otherwise. Existing data at previous locations is never overwritten.
            </p>
          </div>

          <div>
            <label htmlFor="settings-concurrency" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Worker Concurrency (Low-End PC Friendly)
            </label>
            <SearchableSelect
              id="settings-concurrency"
              ariaLabel="Worker Concurrency"
              value={String(concurrency)}
              onChange={(v) => setConcurrency(Number(v))}
              searchPlaceholder="Search concurrency..."
              className="mt-1"
              options={[
                { value: '1', label: '1 (Sequential — Recommended for Tally)' },
                { value: '2', label: '2 (Moderate)' },
              ]}
            />
          </div>

          <div>
            <label htmlFor="settings-timeout" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Default Tally Request Timeout
            </label>
            <SearchableSelect
              id="settings-timeout"
              ariaLabel="Default Tally Request Timeout"
              value={
                [60000, 120000, 180000, 300000, 600000].includes(defaultTimeoutMs)
                  ? String(defaultTimeoutMs)
                  : 'custom'
              }
              onChange={(v) => {
                if (v === 'custom') {
                  if ([60000, 120000, 180000, 300000, 600000].includes(defaultTimeoutMs)) {
                    setDefaultTimeoutMs(450000);
                  }
                  return;
                }
                setDefaultTimeoutMs(Number(v));
              }}
              searchPlaceholder="Search timeout..."
              className="mt-1"
              options={[
                { value: '60000', label: '60 seconds' },
                { value: '120000', label: '120 seconds (Default)' },
                { value: '180000', label: '180 seconds' },
                { value: '300000', label: '300 seconds' },
                { value: '600000', label: '600 seconds (10 min)' },
                { value: 'custom', label: 'Custom (seconds)...' },
              ]}
            />
            {![60000, 120000, 180000, 300000, 600000].includes(defaultTimeoutMs) && (
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="number"
                  aria-label="Custom Default Tally Timeout Seconds"
                  min={10}
                  max={1800}
                  step={15}
                  value={Math.round(defaultTimeoutMs / 1000)}
                  onChange={(e) => {
                    const sec = Math.min(1800, Math.max(10, Number(e.target.value) || 120));
                    setDefaultTimeoutMs(sec * 1000);
                  }}
                  className="h-8 w-28 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">seconds (10–1800s)</span>
              </div>
            )}
          </div>

          <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-700 dark:bg-slate-800/60">
            <div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Color Theme
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Switch between Dark Mode and Light Mode
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5 text-tiffany-700" />}
              {darkMode ? 'Dark Mode (Switch to Light)' : 'Light Mode (Switch to Dark)'}
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <input
              id="settings-retain-raw"
              type="checkbox"
              checked={retainRaw}
              onChange={(e) => setRetainRaw(e.target.checked)}
              className="h-4 w-4 rounded accent-tiffany-600"
            />
            <label htmlFor="settings-retain-raw" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Retain raw troubleshooting XML batches locally (off by default)
            </label>
          </div>

          <div>
            <label htmlFor="settings-retention-days" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Raw Payload Retention (Days)
            </label>
            <input
              id="settings-retention-days"
              type="number"
              min={1}
              max={365}
              value={rawRetentionDays}
              disabled={!retainRaw}
              onChange={(e) => setRawRetentionDays(Math.max(1, Number(e.target.value) || 7))}
              className="mt-1 w-32 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Staged Cache
            </button>
            <button
              type="button"
              onClick={() => void handleCopyDiagnostics()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {copiedDiag ? (
                <Check className="h-3.5 w-3.5 text-tiffany-600" />
              ) : (
                <ClipboardCopy className="h-3.5 w-3.5" />
              )}
              {copiedDiag ? 'Copied Redacted Diagnostics' : 'Copy Diagnostic Details'}
            </button>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-tiffany-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-tiffany-300 disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>

        {statusMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-tiffany-300 bg-tiffany-50/70 px-3 py-2 text-xs text-slate-900 dark:border-tiffany-800 dark:bg-tiffany-950/40 dark:text-tiffany-100">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-tiffany-700 dark:text-tiffany-300" />
            <span>{statusMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}
      </form>

      {/* Confirm Clear Cache Modal */}
      {confirmClearOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Confirm Clear Staged SQLite Cache?
            </h4>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              This removes cached ledgers, vouchers, and control totals from SQLite. Your saved endpoints,
              settings, custom reports, reviewer decisions, and export history will NOT be deleted.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmClearCache()}
                className="rounded-lg bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-500"
              >
                Clear Cache
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Redacted Diagnostic Bundle Preview */}
      {diagPreview && (
        <section className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
            Redacted Diagnostic Bundle (Safe to Share)
          </div>
          <pre className="max-h-72 overflow-auto bg-slate-950 p-4 font-mono text-[11px] text-tiffany-100">
            {diagPreview}
          </pre>
        </section>
      )}

      {/* Persistent Redacted Audit Log */}
      <section
        aria-label="Audit Log"
        className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-tiffany-600 dark:text-tiffany-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Application Audit Log ({auditTotalCount})
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Chronological record of Tally connections, XML imports, exports, warnings, and errors
              {auditLogFile ? ` · Saved at ${auditLogFile}` : ''}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAuditLogs(auditLevelFilter, auditSearch)}
              disabled={auditLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={auditEntries.length === 0}
              onClick={() => {
                const json = JSON.stringify(auditEntries, null, 2);
                const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `ledgerbridge-audit-log-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter audit log level">
            {(['all', 'info', 'warn', 'error'] as const).map((lvl) => {
              const active = auditLevelFilter === lvl;
              const label =
                lvl === 'all' ? 'All' : lvl === 'info' ? 'Info' : lvl === 'warn' ? 'Warnings' : 'Errors';
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setAuditLevelFilter(lvl)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'border-tiffany-500 bg-tiffany-50 text-tiffany-900 dark:border-amber-400 dark:bg-tiffany-950/60 dark:text-amber-300'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadAuditLogs(auditLevelFilter, auditSearch);
            }}
            className="flex min-w-[200px] flex-1 max-w-xs items-center gap-1.5"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter audit entries..."
                aria-label="Filter audit entries"
                className="h-8 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-tiffany-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              Find
            </button>
          </form>
        </div>

        <div className="mt-3 max-h-96 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
          {auditEntries.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {auditLoading ? 'Loading audit log entries...' : 'No audit log entries match the current filter.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditEntries.map((entry, idx) => {
                const badgeCls =
                  entry.level === 'error'
                    ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                    : entry.level === 'warn'
                      ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                      : 'bg-tiffany-100 text-tiffany-900 dark:bg-tiffany-950/70 dark:text-tiffany-300';
                const Icon =
                  entry.level === 'error'
                    ? XCircle
                    : entry.level === 'warn'
                      ? AlertTriangle
                      : Info;
                return (
                  <div
                    key={`${entry.timestamp}-${idx}`}
                    className="flex flex-col gap-1 px-3.5 py-2.5 text-xs hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${badgeCls}`}>
                          <Icon className="h-3 w-3" />
                          {entry.level}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {entry.category}
                        </span>
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {entry.message}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-slate-400">
                        {formatTimestampDdMmYyyy(entry.timestamp)}
                      </span>
                    </div>
                    {entry.meta && Object.keys(entry.meta).length > 0 && (
                      <div className="pl-1 font-mono text-[11px] text-slate-500 break-all dark:text-slate-400">
                        {JSON.stringify(entry.meta)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/* ============================================================================
 * 5. ABOUT VIEW (DEVELOPER DETAILS & ARCHITECTURE)
 * ========================================================================== */
export function AboutView() {
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 text-center dark:border-slate-800 dark:bg-slate-900 sm:p-8">
        <img
          src="/logo.jpg"
          alt="LedgerBridge logo"
          className="mx-auto h-16 w-16 rounded-2xl bg-black object-contain ring-1 ring-tiffany-500/40 shadow-sm"
        />
        <h2 className="mt-4 font-display text-xl font-semibold tracking-tight text-tiffany-700 dark:text-tiffany-300">
          LedgerBridge
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Offline Tally Extraction, Audit Analytics &amp; Workbook Exporter
        </p>

        <div className="mt-4 inline-flex flex-col items-center rounded-xl border border-tiffany-200/80 bg-tiffany-50/50 px-5 py-2.5 dark:border-tiffany-900/60 dark:bg-tiffany-950/30">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Developed by Bharath Krishna MV
          </div>
          <div className="mt-0.5 text-xs font-medium text-tiffany-700 dark:text-tiffany-300">
            CA Finalist
          </div>
        </div>

        <div className="mt-6 grid gap-3 text-left sm:grid-cols-2">
          <a
            href="https://www.linkedin.com/in/bk-2004-"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs transition-colors hover:border-tiffany-400 hover:bg-tiffany-50/40 dark:border-slate-800 dark:bg-slate-800/50 dark:hover:border-tiffany-500/50"
          >
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">LinkedIn</div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                bk-2004-
              </div>
            </div>
            <span className="rounded-md bg-tiffany-100 px-2 py-0.5 text-[11px] font-medium text-tiffany-800 dark:bg-tiffany-950 dark:text-tiffany-300">
              Profile
            </span>
          </a>

          <a
            href="https://github.com/BK-2004"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs transition-colors hover:border-tiffany-400 hover:bg-tiffany-50/40 dark:border-slate-800 dark:bg-slate-800/50 dark:hover:border-tiffany-500/50"
          >
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">GitHub</div>
              <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
                BK-2004
              </div>
            </div>
            <span className="rounded-md bg-tiffany-100 px-2 py-0.5 text-[11px] font-medium text-tiffany-800 dark:bg-tiffany-950 dark:text-tiffany-300">
              Repos
            </span>
          </a>
        </div>

        <div className="mt-6 grid gap-2 border-t border-slate-100 pt-5 text-left text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400 sm:grid-cols-3">
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/40">
            <div className="font-semibold text-slate-800 dark:text-slate-200">Local-First</div>
            <div className="mt-0.5 text-[11px]">Connects directly to Tally HTTP/XML without cloud uploads.</div>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/40">
            <div className="font-semibold text-slate-800 dark:text-slate-200">Audit Suite</div>
            <div className="mt-0.5 text-[11px]">Sec. 36(4) Cash, MSME Sec. 43B(h) FIFO, GST &amp; Statements.</div>
          </div>
          <div className="rounded-lg bg-slate-50 p-3 dark:bg-slate-800/40">
            <div className="font-semibold text-slate-800 dark:text-slate-200">Multi-GB XML</div>
            <div className="mt-0.5 text-[11px]">Streaming chunk parser for large offline Tally XML exports.</div>
          </div>
        </div>
      </section>
    </div>
  );
}
