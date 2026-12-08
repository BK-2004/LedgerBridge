import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { CheckCircle2, X } from 'lucide-react';
import type {
  BridgeHealthStatus,
  ColumnarConfig,
  ExportFormat,
  ImportProgressState,
  LedgerAdjustmentState,
  LedgerViewMode,
  LocalServerSettings,
  TallyCompany,
  TallyLedgerMaster,
  TallyVoucher,
  VoucherType,
  XmlExchangeLog,
} from './types/tally';
import {
  computeColumnarLedger,
  computeLatestFullYearPeriod,
  computeNormalLedger,
  DEFAULT_ADJUSTMENT_STATE,
  DEFAULT_COLUMNAR_CONFIG,
  formatTallyDate,
} from './utils/ledgerEngine';
import {
  applyExcelExportHeading,
  buildColumnarLedgerSheet,
  buildDaybookWorkbookSheets,
  buildNormalLedgerSheet,
  generateColumnarLedgerCsv,
  generateGenericCsv,
  generateNormalLedgerCsv,
  generateTallyLedgerExportXml,
  generateXlsxWorkbookBlobAsync,
  triggerBlobDownload,
  triggerFileDownload,
  type WorksheetData,
} from './utils/exporters';
import { computeDaybookRows } from './utils/reportsEngine';
import {
  parseCompaniesXml,
  parseLedgersXml,
  parseTallyXmlBlobStreaming,
  parseVouchersXml,
} from './utils/tallyXml';
import {
  checkBridgeHealth,
  computeSpanMonths,
  computeVolumeAdjustedTimeoutMs,
  fetchTallyCompanies,
  fetchTallyDaybookVouchers,
  fetchTallyLedgers,
  fetchTallyVouchers,
  fetchTallyVouchersChunked,
  TallyRequestError,
} from './services/tallyClient';
import { Sidebar, type NavSection } from './components/Sidebar';
import { TopHeader } from './components/TopHeader';
import { LedgerExporterView, ALL_LEDGERS_VALUE } from './components/LedgerExporterView';
import { LocalServerView } from './components/LocalServerView';
import { ColumnarConfigView } from './components/ColumnarConfigView';
import { XmlInspectorView } from './components/XmlInspectorView';
import { BatchExportModal } from './components/BatchExportModal';
import { ReportsAndAuditView } from './components/ReportsAndAuditView';
import {
  AboutView,
  ExportHistoryView,
  SettingsView,
} from './components/FoundationViews';
import {
  clearAppCache,
  deleteEndpoint,
  discoverTallyServers,
  fetchAppBootstrap,
  fetchExportHistory,
  fetchRedactedDiagnostics,
  recordAuditLog,
  recordExportToHistory,
  saveAppSettings,
  saveEndpoint,
  testEndpointById,
  type AppBootstrapData,
  type DiscoveredTallyServer,
  type ExportHistoryRow,
} from './services/appBackendClient';

const INITIAL_SERVER_SETTINGS: LocalServerSettings = {
  enabled: true,
  host: '127.0.0.1',
  bridgePort: 9001,
  tallyPort: 2004,
  timeoutMs: 120000,
  autoAdjustTimeout: true,
};

interface ImportedCompanyDataset {
  ledgers: TallyLedgerMaster[];
  vouchers: TallyVoucher[];
}

function mergeVouchersById(existing: TallyVoucher[], incoming: TallyVoucher[]): TallyVoucher[] {
  const byId = new Map<string, TallyVoucher>();
  for (const v of existing) byId.set(v.id, v);
  for (const v of incoming) byId.set(v.id, v);
  return Array.from(byId.values());
}

function ensureAllVoucherLedgersInMaster(
  masters: TallyLedgerMaster[],
  vouchers: TallyVoucher[],
  companyName: string,
): TallyLedgerMaster[] {
  const existing = new Set(masters.map((l) => l.name.trim().toLowerCase()));
  const extra: TallyLedgerMaster[] = [];
  for (const v of vouchers) {
    for (const e of v.entries) {
      const clean = e.ledgerName.trim();
      const key = clean.toLowerCase();
      if (clean && !existing.has(key)) {
        existing.add(key);
        extra.push({
          name: clean,
          companyName,
          parentGroup: 'Imported / Voucher Ledgers',
          openingBalance: 0,
        });
      }
    }
  }
  return [...masters, ...extra].sort((a, b) => a.name.localeCompare(b.name));
}

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('exporter');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('ledgerbridge_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [serverSettings, setServerSettings] = useState<LocalServerSettings>(INITIAL_SERVER_SETTINGS);
  const [bridgeHealth, setBridgeHealth] = useState<BridgeHealthStatus | null>(null);
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);

  const [companies, setCompanies] = useState<TallyCompany[]>([]);
  const [selectedCompanyName, setSelectedCompanyName] = useState<string>('');
  const [preferredCompanyInput, setPreferredCompanyInput] = useState<string>('');
  const [ledgers, setLedgers] = useState<TallyLedgerMaster[]>([]);
  const [selectedLedgerName, setSelectedLedgerName] = useState<string>(ALL_LEDGERS_VALUE);
  const [vouchers, setVouchers] = useState<TallyVoucher[]>([]);

  const [fromDate, setFromDate] = useState('2025-04-01');
  const [toDate, setToDate] = useState('2026-03-31');
  const [searchQuery, setSearchQuery] = useState('');
  const [voucherTypeFilter, setVoucherTypeFilter] = useState<VoucherType | 'All'>('All');
  const [adjustments, setAdjustments] = useState<LedgerAdjustmentState>(DEFAULT_ADJUSTMENT_STATE);

  const [viewMode, setViewMode] = useState<LedgerViewMode>('normal');
  const [columnarConfig, setColumnarConfig] = useState<ColumnarConfig>(DEFAULT_COLUMNAR_CONFIG);

  const [isLoading, setIsLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatusMessage, setSyncStatusMessage] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<ImportProgressState | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [lastSyncSummary, setLastSyncSummary] = useState<string | null>(null);
  const [xmlLogs, setXmlLogs] = useState<XmlExchangeLog[]>([]);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [loadedLedgersVersion, setLoadedLedgersVersion] = useState(0);
  const [bootstrap, setBootstrap] = useState<AppBootstrapData | null>(null);
  const [exportHistory, setExportHistory] = useState<ExportHistoryRow[]>([]);
  const [discoveredServers, setDiscoveredServers] = useState<DiscoveredTallyServer[]>([]);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [autoFetchEnabled, setAutoFetchEnabled] = useState<boolean>(() => {
    try {
      const v = window.localStorage.getItem('tdis_auto_fetch');
      return v === null ? true : v === 'true';
    } catch {
      return true;
    }
  });

  const importedDatasetsRef = useRef<Map<string, ImportedCompanyDataset>>(new Map());
  const loadedLedgersCacheRef = useRef<Map<string, Set<string>>>(new Map());
  const allCompanyVouchersLoadedRef = useRef<Set<string>>(new Set());
  const noticeTimerRef = useRef<number | null>(null);
  const progressTimerRef = useRef<number | null>(null);
  const completeHideTimerRef = useRef<number | null>(null);
  const autoDiscoveredOnceRef = useRef(false);

  const startTimedProgress = useCallback(
    (stage: string, detail: string, percent: number | null = null) => {
      if (progressTimerRef.current) {
        window.clearInterval(progressTimerRef.current);
        progressTimerRef.current = null;
      }
      if (completeHideTimerRef.current) {
        window.clearTimeout(completeHideTimerRef.current);
        completeHideTimerRef.current = null;
      }
      const startedAt = Date.now();
      setSyncStatusMessage(detail);
      setImportProgress({
        active: true,
        percent,
        stage,
        detail,
        elapsedSec: 0,
      });
      progressTimerRef.current = window.setInterval(() => {
        const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        setImportProgress((prev) => (prev && prev.active ? { ...prev, elapsedSec } : prev));
      }, 1000);
    },
    [],
  );

  const completeProgress = useCallback((stage: string, detail: string) => {
    if (progressTimerRef.current) {
      window.clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    if (completeHideTimerRef.current) {
      window.clearTimeout(completeHideTimerRef.current);
    }
    setSyncStatusMessage(null);
    setImportProgress({
      active: true,
      percent: 100,
      stage,
      detail,
    });
    completeHideTimerRef.current = window.setTimeout(() => {
      setImportProgress(null);
      completeHideTimerRef.current = null;
    }, 4500);
  }, []);

  const stopProgress = useCallback(() => {
    if (progressTimerRef.current) {
      window.clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    if (completeHideTimerRef.current) {
      window.clearTimeout(completeHideTimerRef.current);
      completeHideTimerRef.current = null;
    }
    setImportProgress(null);
    setSyncStatusMessage(null);
  }, []);

  useEffect(() => {
    return () => {
      if (progressTimerRef.current) window.clearInterval(progressTimerRef.current);
      if (completeHideTimerRef.current) window.clearTimeout(completeHideTimerRef.current);
    };
  }, []);

  const applyLatestFullYearForCompany = useCallback(
    (company?: Partial<TallyCompany> | null, companyVouchers?: TallyVoucher[]) => {
      const period = computeLatestFullYearPeriod(company, companyVouchers);
      setFromDate(period.fromDate);
      setToDate(period.toDate);
      return period;
    },
    [],
  );

  const handleToggleAutoFetch = (next: boolean) => {
    setAutoFetchEnabled(next);
    try {
      window.localStorage.setItem('tdis_auto_fetch', String(next));
    } catch {
      // Ignore storage errors
    }
  };

  const refreshBackendState = useCallback(async () => {
    const [boot, hist] = await Promise.all([fetchAppBootstrap(), fetchExportHistory()]);
    if (boot) {
      setBootstrap(boot);
      setServerSettings((prev) => ({
        ...prev,
        timeoutMs: boot.settings.defaultTimeoutMs,
      }));
    }
    setExportHistory(hist);
  }, []);

  useEffect(() => {
    void refreshBackendState();
  }, [refreshBackendState]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      window.localStorage.setItem('ledgerbridge_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  const showNotice = useCallback((message: string) => {
    setExportNotice(message);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setExportNotice(null);
    }, 5000);
  }, []);

  const appendLog = useCallback((log: XmlExchangeLog) => {
    setXmlLogs((prev) => [log, ...prev].slice(0, 30));
  }, []);

  const handleCheckBridgeHealth = useCallback(
    async (overrideSettings?: LocalServerSettings) => {
      const activeSettings = overrideSettings ?? serverSettings;
      setIsCheckingHealth(true);
      setConnectionError(null);
      try {
        const status = await checkBridgeHealth(activeSettings);
        setBridgeHealth(status);
        return status;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Invalid bridge configuration.';
        setConnectionError(message);
        return null;
      } finally {
        setIsCheckingHealth(false);
      }
    },
    [serverSettings],
  );

  const syncCompanyLedgersOnly = useCallback(
    async (settings: LocalServerSettings, companyName: string) => {
      startTimedProgress(
        'Syncing Ledger Masters',
        `Downloading ledgers from "${companyName}" on port ${settings.tallyPort} — large companies with 15,000+ ledgers can take 15–30s...`,
        60,
      );
      const ledgerRes = await fetchTallyLedgers(settings, companyName);
      appendLog(ledgerRes.log);
      const sorted = [...ledgerRes.data].sort((a, b) => a.name.localeCompare(b.name));
      setLedgers(sorted);
      setVouchers([]);
      setSelectedLedgerName(ALL_LEDGERS_VALUE);
      setAdjustments(DEFAULT_ADJUSTMENT_STATE);
      loadedLedgersCacheRef.current.set(companyName, new Set());
      allCompanyVouchersLoadedRef.current.delete(companyName);
      setLoadedLedgersVersion((v) => v + 1);
      if (sorted.length === 0) {
        setImportWarnings([
          `Connected to "${companyName}" on port ${settings.tallyPort}, but Tally returned 0 ledgers.`,
        ]);
      }
      return sorted.length;
    },
    [appendLog, startTimedProgress],
  );

  const connectToTally = useCallback(
    async (overrideSettings?: LocalServerSettings, preferredCompany?: string) => {
      const activeSettings = overrideSettings ?? serverSettings;
      const targetPreferred = (preferredCompany ?? preferredCompanyInput).trim();
      setIsSyncing(true);
      setIsLoading(true);
      setConnectionError(null);
      setImportWarnings([]);
      startTimedProgress(
        'Connecting to Tally',
        `Checking Tally health on ${activeSettings.host}:${activeSettings.tallyPort}...`,
        15,
      );

      try {
        const health = await checkBridgeHealth(activeSettings);
        setBridgeHealth(health);
        if (!health.bridgeReachable || !health.tallyReachable) {
          setLastSyncSummary(null);
          setConnectionError(health.message);
          void recordAuditLog({
            level: 'warn',
            category: 'connection',
            message: `Tally unreachable on ${activeSettings.host}:${activeSettings.tallyPort}`,
            meta: { message: health.message },
          });
          return;
        }

        startTimedProgress(
          'Reading Open Companies',
          `Fetching loaded companies from Tally port ${activeSettings.tallyPort}...`,
          35,
        );
        const compRes = await fetchTallyCompanies(activeSettings);
        appendLog(compRes.log);

        let loadedCompanies = compRes.data;
        if (loadedCompanies.length === 0 && targetPreferred) {
          loadedCompanies = [
            {
              id: `manual-${targetPreferred.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
              name: targetPreferred,
              gstinOrTin: '',
              state: '',
              financialYearStart: fromDate,
              financialYearEnd: toDate,
              booksFrom: fromDate,
              currencySymbol: '₹',
            },
          ];
        }

        setCompanies(loadedCompanies);

        const matchedPreferred = targetPreferred
          ? loadedCompanies.find(
              (c) => c.name.toLowerCase() === targetPreferred.toLowerCase(),
            ) ??
            loadedCompanies.find((c) =>
              c.name.toLowerCase().includes(targetPreferred.toLowerCase()),
            )
          : undefined;

        const chosenCompanyObj = matchedPreferred ?? loadedCompanies[0];
        const chosenCompany = chosenCompanyObj?.name ?? '';
        setSelectedCompanyName(chosenCompany);
        const autoPeriod = applyLatestFullYearForCompany(chosenCompanyObj);

        if (chosenCompany) {
          const ledgerCount = await syncCompanyLedgersOnly(activeSettings, chosenCompany);
          const companyWord = loadedCompanies.length === 1 ? 'company' : 'open companies';
          setLastSyncSummary(
            `Connected to Tally port ${activeSettings.tallyPort} (${loadedCompanies.length} ${companyWord}). Synced ${ledgerCount.toLocaleString()} ledgers for "${chosenCompany}" (Period auto-set: ${formatTallyDate(autoPeriod.fromDate)} to ${formatTallyDate(autoPeriod.toDate)}).`,
          );
          void recordAuditLog({
            level: 'info',
            category: 'sync',
            message: `Synced ${ledgerCount.toLocaleString()} ledgers for "${chosenCompany}"`,
            meta: {
              host: activeSettings.host,
              port: activeSettings.tallyPort,
              period: `${autoPeriod.fromDate}..${autoPeriod.toDate}`,
            },
          });
        } else {
          setLastSyncSummary(
            `Connected to Tally port ${activeSettings.tallyPort}, but no open company was returned. Open a company in Tally or enter its exact name.`,
          );
        }
      } catch (err) {
        if (err instanceof TallyRequestError && err.log) {
          appendLog(err.log);
        }
        const errMsg = err instanceof Error ? err.message : 'Unable to reach local Tally bridge.';
        setLastSyncSummary(null);
        setConnectionError(errMsg);
        void recordAuditLog({
          level: 'error',
          category: 'connection',
          message: `Tally sync failed on port ${activeSettings.tallyPort}`,
          meta: { error: errMsg },
        });
      } finally {
        stopProgress();
        setIsSyncing(false);
        setIsLoading(false);
      }
    },
    [
      appendLog,
      applyLatestFullYearForCompany,
      completeProgress,
      fromDate,
      preferredCompanyInput,
      serverSettings,
      startTimedProgress,
      stopProgress,
      syncCompanyLedgersOnly,
      toDate,
    ],
  );

  const handleSelectCompany = async (companyName: string) => {
    setSelectedCompanyName(companyName);
    setAdjustments(DEFAULT_ADJUSTMENT_STATE);
    setImportWarnings([]);
    const companyObj = companies.find((c) => c.name === companyName);
    const cachedImport = importedDatasetsRef.current.get(companyName);
    if (cachedImport) {
      const period = applyLatestFullYearForCompany(companyObj, cachedImport.vouchers);
      setLedgers(cachedImport.ledgers);
      setSelectedLedgerName(cachedImport.vouchers.length > 0 ? ALL_LEDGERS_VALUE : cachedImport.ledgers[0]?.name ?? ALL_LEDGERS_VALUE);
      setVouchers(cachedImport.vouchers);
      setLastSyncSummary(
        `Switched to "${companyName}" (${cachedImport.ledgers.length.toLocaleString()} ledgers, ${cachedImport.vouchers.length.toLocaleString()} vouchers · Period: ${formatTallyDate(period.fromDate)} to ${formatTallyDate(period.toDate)}).`,
      );
      void recordAuditLog({
        level: 'info',
        category: 'company',
        message: `Switched to imported company "${companyName}"`,
        meta: { period: `${period.fromDate}..${period.toDate}` },
      });
      return;
    }

    const period = applyLatestFullYearForCompany(companyObj);
    setIsLoading(true);
    setConnectionError(null);
    try {
      const ledgerCount = await syncCompanyLedgersOnly(serverSettings, companyName);
      setLastSyncSummary(
        `Switched to "${companyName}" — ${ledgerCount.toLocaleString()} ledgers synced (Period: ${formatTallyDate(period.fromDate)} to ${formatTallyDate(period.toDate)}). Select a ledger to load its full transactions.`,
      );
      void recordAuditLog({
        level: 'info',
        category: 'company',
        message: `Switched to Tally company "${companyName}" (${ledgerCount.toLocaleString()} ledgers)`,
        meta: { port: serverSettings.tallyPort, period: `${period.fromDate}..${period.toDate}` },
      });
    } catch (err) {
      if (err instanceof TallyRequestError && err.log) {
        appendLog(err.log);
      }
      const errMsg = err instanceof Error ? err.message : 'Failed to sync company ledgers.';
      setConnectionError(errMsg);
      void recordAuditLog({
        level: 'error',
        category: 'company',
        message: `Failed switching to company "${companyName}"`,
        meta: { error: errMsg },
      });
    } finally {
      stopProgress();
      setIsLoading(false);
    }
  };

  const handleAutoDiscoverTally = useCallback(
    async (triggerAutoFetch?: boolean, scanLan = false) => {
      setIsDiscovering(true);
      setConnectionError(null);
      startTimedProgress(
        scanLan ? 'Scanning Local LAN & Tally Ports' : 'Finding Running Tally Servers',
        scanLan
          ? 'Probing localhost and local LAN subnet for TallyPrime / Tally.ERP 9...'
          : 'Checking standard Tally ports (2004, 8888, 9000, 9002, 9999)...',
        30,
      );
      try {
        const res = await discoverTallyServers({ scanLan });
        const seenSigs = new Set<string>();
        const uniqueServers = res.servers.filter((srv) => {
          const sig = srv.companies
            .map((c) => (c.guid || c.companyNumber || c.name || '').trim().toLowerCase())
            .filter(Boolean)
            .sort()
            .join('||');
          if (sig && seenSigs.has(sig)) return false;
          if (sig) seenSigs.add(sig);
          return true;
        });
        setDiscoveredServers(uniqueServers);
        await refreshBackendState();

        if (uniqueServers.length === 0) {
          stopProgress();
          setBridgeHealth({
            checkedAt: new Date().toLocaleTimeString(),
            bridgeEndpoint: window.location.origin,
            bridgeReachable: true,
            tallyPort: serverSettings.tallyPort,
            tallyReachable: false,
            message:
              'No running Tally servers found on standard ports (2004, 9000, 9002, 9999). Open Tally or enter a Custom IP/Port.',
          });
          return;
        }

        const primary =
          uniqueServers.find(
            (s) => s.host === serverSettings.host && s.port === serverSettings.tallyPort,
          ) ?? uniqueServers[0];

        const nextSettings: LocalServerSettings = {
          ...serverSettings,
          enabled: true,
          host: primary.host,
          tallyPort: primary.port,
        };
        setServerSettings(nextSettings);
        setCompanies(primary.companies);
        setBridgeHealth({
          checkedAt: new Date().toLocaleTimeString(),
          bridgeEndpoint: window.location.origin,
          bridgeReachable: true,
          tallyPort: primary.port,
          tallyReachable: true,
          openCompaniesCount: primary.companies.length,
          message:
            uniqueServers.length === 1
              ? `Found Tally on ${primary.host}:${primary.port} (${primary.companies.length} open ${primary.companies.length === 1 ? 'company' : 'companies'}).`
              : `Found ${uniqueServers.length} Tally servers (${uniqueServers.map((s) => `${s.host}:${s.port}`).join(', ')}). Select your server & company below.`,
        });

        const shouldFetch = triggerAutoFetch ?? autoFetchEnabled;
        if (shouldFetch && primary.companies.length > 0 && uniqueServers.length === 1) {
          const chosenObj = primary.companies[0];
          const chosen = chosenObj.name;
          setSelectedCompanyName(chosen);
          const period = applyLatestFullYearForCompany(chosenObj);
          setIsSyncing(true);
          setIsLoading(true);
          try {
            const count = await syncCompanyLedgersOnly(nextSettings, chosen);
            setLastSyncSummary(
              `Auto-connected to ${primary.host}:${primary.port} and synced ${count.toLocaleString()} ledgers for "${chosen}" (Period: ${formatTallyDate(period.fromDate)} to ${formatTallyDate(period.toDate)}). Search & click any ledger on the left.`,
            );
            completeProgress(
              'Tally Sync Complete',
              `Synced ${count.toLocaleString()} ledgers for "${chosen}".`,
            );
            void recordAuditLog({
              level: 'info',
              category: 'discovery',
              message: `Auto-connected to ${primary.host}:${primary.port} ("${chosen}", ${count.toLocaleString()} ledgers)`,
              meta: { period: `${period.fromDate}..${period.toDate}` },
            });
          } catch (syncErr) {
            stopProgress();
            throw syncErr;
          } finally {
            setIsSyncing(false);
            setIsLoading(false);
          }
        } else {
          if (primary.companies.length > 0 && !selectedCompanyName) {
            setSelectedCompanyName(primary.companies[0].name);
            applyLatestFullYearForCompany(primary.companies[0]);
          }
          completeProgress(
            'Servers Discovered',
            `Found ${uniqueServers.length} running Tally ${uniqueServers.length === 1 ? 'server' : 'servers'}.`,
          );
        }
      } catch (err) {
        stopProgress();
        setConnectionError(err instanceof Error ? err.message : 'Auto-detect failed.');
      } finally {
        setIsDiscovering(false);
      }
    },
    [
      applyLatestFullYearForCompany,
      autoFetchEnabled,
      completeProgress,
      refreshBackendState,
      selectedCompanyName,
      serverSettings,
      startTimedProgress,
      stopProgress,
      syncCompanyLedgersOnly,
    ],
  );

  const handleSelectDiscoveredServer = (srv: DiscoveredTallyServer) => {
    const nextSettings: LocalServerSettings = {
      ...serverSettings,
      enabled: true,
      host: srv.host,
      tallyPort: srv.port,
    };
    setServerSettings(nextSettings);
    setCompanies(srv.companies);
    setLedgers([]);
    setVouchers([]);
    setImportWarnings([]);
    const nextCompObj = srv.companies[0];
    const nextComp = nextCompObj?.name ?? '';
    setSelectedCompanyName(nextComp);
    if (nextCompObj) {
      applyLatestFullYearForCompany(nextCompObj);
    }
    setBridgeHealth({
      checkedAt: new Date().toLocaleTimeString(),
      bridgeEndpoint: window.location.origin,
      bridgeReachable: true,
      tallyPort: srv.port,
      tallyReachable: true,
      openCompaniesCount: srv.companies.length,
      message: `Selected Tally on ${srv.host}:${srv.port} (${srv.companies.length} open ${srv.companies.length === 1 ? 'company' : 'companies'}).`,
    });
    if (autoFetchEnabled && nextComp) {
      void connectToTally(nextSettings, nextComp);
    }
  };

  useEffect(() => {
    if (autoDiscoveredOnceRef.current) return;
    autoDiscoveredOnceRef.current = true;
    void handleAutoDiscoverTally(autoFetchEnabled);
  }, [autoFetchEnabled, handleAutoDiscoverTally]);

  const ensureLedgerVouchersLoaded = useCallback(
    async (ledgerName: string, forceReload = false) => {
      if (!selectedCompanyName || ledgerName === ALL_LEDGERS_VALUE) return;
      if (importedDatasetsRef.current.has(selectedCompanyName)) return;

      const lower = ledgerName.trim().toLowerCase();
      const cacheSet = loadedLedgersCacheRef.current.get(selectedCompanyName) ?? new Set<string>();
      loadedLedgersCacheRef.current.set(selectedCompanyName, cacheSet);

      if (!forceReload && (cacheSet.has(lower) || allCompanyVouchersLoadedRef.current.has(selectedCompanyName))) {
        return;
      }

      const activeComp = companies.find((c) => c.name === selectedCompanyName);
      // Cover both the company's detected full FY and any user-selected custom range so filtering works client-side
      const basePeriod = computeLatestFullYearPeriod(activeComp);
      const baseFrom =
        activeComp?.financialYearStart && activeComp.financialYearStart < basePeriod.fromDate
          ? activeComp.financialYearStart
          : basePeriod.fromDate;
      const fullFrom = baseFrom < fromDate ? baseFrom : fromDate;
      const fullTo = toDate > basePeriod.toDate ? toDate : basePeriod.toDate;

      const spanMonths = computeSpanMonths(fullFrom, fullTo);
      const effectiveWaitMs = computeVolumeAdjustedTimeoutMs(serverSettings.timeoutMs, {
        ledgerCount: ledgers.length,
        isFullCompany: false,
        spanMonths,
        autoAdjust: serverSettings.autoAdjustTimeout,
      });

      setIsLoading(true);
      setConnectionError(null);
      startTimedProgress(
        `Loading Ledger: ${ledgerName}`,
        `Querying vouchers from Tally port ${serverSettings.tallyPort} (${formatTallyDate(fullFrom)} to ${formatTallyDate(fullTo)}, wait limit ${Math.round(effectiveWaitMs / 1000)}s)...`,
        40,
      );

      try {
        let fetchedVouchers: TallyVoucher[];
        let durationMs = 0;

        try {
          const res = await fetchTallyVouchers(
            serverSettings,
            selectedCompanyName,
            ledgerName,
            fullFrom,
            fullTo,
            viewMode,
            effectiveWaitMs,
          );
          appendLog(res.log);
          fetchedVouchers = res.data;
          durationMs = res.log.durationMs;
        } catch (firstErr) {
          const isTimeout =
            firstErr instanceof Error && /timed out/i.test(firstErr.message);
          if (!isTimeout) throw firstErr;

          if (firstErr instanceof TallyRequestError && firstErr.log) {
            appendLog(firstErr.log);
          }
          const chunked = await fetchTallyVouchersChunked(
            serverSettings,
            selectedCompanyName,
            ledgerName,
            fullFrom,
            fullTo,
            viewMode,
            {
              ledgerCount: ledgers.length,
              onLog: appendLog,
              onProgress: (pct, detail) => {
                setSyncStatusMessage(detail);
                setImportProgress({
                  active: true,
                  percent: pct,
                  stage: `Retrying Ledger Month-by-Month: ${ledgerName}`,
                  detail,
                });
              },
            },
          );
          fetchedVouchers = chunked.data;
          durationMs = chunked.totalDurationMs;
        }

        setVouchers((prev) => mergeVouchersById(prev, fetchedVouchers));
        cacheSet.add(lower);
        setLoadedLedgersVersion((v) => v + 1);
        const loadedMsg = `Loaded ${fetchedVouchers.length.toLocaleString()} vouchers for "${ledgerName}" in ${(durationMs / 1000).toFixed(2)}s. Adjust dates/filters/entries below before exporting Excel.`;
        setLastSyncSummary(loadedMsg);
        completeProgress(`Loaded Ledger: ${ledgerName}`, loadedMsg);
        void recordAuditLog({
          level: 'info',
          category: 'ledger_fetch',
          message: `Fetched ${fetchedVouchers.length.toLocaleString()} vouchers for ledger "${ledgerName}"`,
          meta: { durationMs, port: serverSettings.tallyPort },
        });
      } catch (err) {
        stopProgress();
        if (err instanceof TallyRequestError && err.log) {
          appendLog(err.log);
        }
        const msg = err instanceof Error ? err.message : `Failed to load vouchers for ${ledgerName}.`;
        setConnectionError(msg);
        void recordAuditLog({
          level: 'error',
          category: 'ledger_fetch',
          message: `Failed loading ledger "${ledgerName}"`,
          meta: { error: msg, port: serverSettings.tallyPort },
        });
        throw err;
      } finally {
        setIsLoading(false);
      }
    },
    [
      appendLog,
      companies,
      completeProgress,
      fromDate,
      ledgers.length,
      serverSettings,
      selectedCompanyName,
      startTimedProgress,
      stopProgress,
      toDate,
      viewMode,
    ],
  );

  const handleSelectLedger = (ledgerName: string, forceReload = false) => {
    setSelectedLedgerName(ledgerName);
    setAdjustments(DEFAULT_ADJUSTMENT_STATE);
    if (ledgerName !== ALL_LEDGERS_VALUE) {
      void ensureLedgerVouchersLoaded(ledgerName, forceReload).catch(() => {
        // Error already recorded in connectionError
      });
    }
  };

  const handleLoadAllCompanyVouchers = async (
    forceReload = false,
    throwOnError = false,
  ): Promise<TallyVoucher[]> => {
    if (!selectedCompanyName || importedDatasetsRef.current.has(selectedCompanyName)) {
      return vouchers;
    }
    if (!forceReload && allCompanyVouchersLoadedRef.current.has(selectedCompanyName)) {
      return vouchers;
    }

    const activeComp = companies.find((c) => c.name === selectedCompanyName);
    const basePeriod = computeLatestFullYearPeriod(activeComp);
    const baseFrom =
      activeComp?.financialYearStart && activeComp.financialYearStart < basePeriod.fromDate
        ? activeComp.financialYearStart
        : basePeriod.fromDate;
    const fullFrom = baseFrom < fromDate ? baseFrom : fromDate;
    const fullTo = toDate > basePeriod.toDate ? toDate : basePeriod.toDate;

    const preloadStartedAt = performance.now();
    setIsLoading(true);
    setConnectionError(null);
    startTimedProgress(
      'Preloading Full Firm Data',
      `Preparing "${selectedCompanyName}" (${formatTallyDate(fullFrom)} to ${formatTallyDate(fullTo)}) month-by-month from port ${serverSettings.tallyPort}...`,
      2,
    );
    try {
      let masterLedgers = ledgers;
      if (masterLedgers.length === 0) {
        setImportProgress({
          active: true,
          percent: 3,
          stage: 'Preloading Full Firm Data · Syncing Ledgers',
          detail: `Fetching Ledger Masters for "${selectedCompanyName}" from port ${serverSettings.tallyPort}...`,
        });
        const ledgerRes = await fetchTallyLedgers(serverSettings, selectedCompanyName);
        appendLog(ledgerRes.log);
        masterLedgers = [...ledgerRes.data].sort((a, b) => a.name.localeCompare(b.name));
        setLedgers(masterLedgers);
      }

      const chunked = await fetchTallyVouchersChunked(
        serverSettings,
        selectedCompanyName,
        undefined,
        fullFrom,
        fullTo,
        'normal',
        {
          ledgerCount: masterLedgers.length,
          onLog: appendLog,
          onProgress: (pct, detail) => {
            setSyncStatusMessage(detail);
            setImportProgress({
              active: true,
              percent: pct,
              stage: `Preloading Full Firm Data (${selectedCompanyName})`,
              detail,
            });
          },
        },
      );
      const inRangeVouchers = chunked.data.filter(
        (voucher) => voucher.date >= fullFrom && voucher.date <= fullTo,
      );
      let mergedSnapshot: TallyVoucher[] = [];
      setVouchers((prev) => {
        mergedSnapshot = mergeVouchersById(prev, inRangeVouchers);
        return mergedSnapshot;
      });
      const finalVouchers = mergedSnapshot.length > 0 ? mergedSnapshot : inRangeVouchers;
      setLedgers((prev) =>
        ensureAllVoucherLedgersInMaster(
          prev.length > 0 ? prev : masterLedgers,
          finalVouchers,
          selectedCompanyName,
        ),
      );
      allCompanyVouchersLoadedRef.current.add(selectedCompanyName);
      setLoadedLedgersVersion((v) => v + 1);
      const elapsedMs = Math.max(1, Math.round(performance.now() - preloadStartedAt));
      const daybookMsg = `Preloaded Full Firm: ${inRangeVouchers.length.toLocaleString()} vouchers in ${(elapsedMs / 1000).toFixed(2)}s — date filters, reports & Excel exports now run instantly from local cache.`;
      setLastSyncSummary(daybookMsg);
      completeProgress('Full Firm Preloaded · Instant Mode Active', daybookMsg);
      showNotice(daybookMsg);
      void recordAuditLog({
        level: 'info',
        category: 'daybook_fetch',
        message: `Preloaded full firm XML (${inRangeVouchers.length.toLocaleString()} vouchers) for "${selectedCompanyName}"`,
        meta: {
          durationMs: elapsedMs,
          tallyRequestDurationMs: chunked.totalDurationMs,
          port: serverSettings.tallyPort,
        },
      });
      return finalVouchers;
    } catch (err) {
      stopProgress();
      if (err instanceof TallyRequestError && err.log) appendLog(err.log);
      const errMsg = err instanceof Error ? err.message : 'Failed to preload full company vouchers from Tally.';
      setConnectionError(errMsg);
      void recordAuditLog({
        level: 'error',
        category: 'daybook_fetch',
        message: `Failed preloading full firm for "${selectedCompanyName}"`,
        meta: { error: errMsg, port: serverSettings.tallyPort },
      });
      if (throwOnError) throw err;
      return vouchers;
    } finally {
      setIsLoading(false);
    }
  };

  const exportWorkbookWithProgress = useCallback(
    async (
      sheetsOrBuilder: WorksheetData[] | (() => WorksheetData[]),
      filename: string,
      noticeMsg: string,
    ) => {
      startTimedProgress(
        'Generating Excel Workbook',
        `Preparing ${filename}...`,
        4,
      );
      try {
        await new Promise((r) => setTimeout(r, 0));
        const sheets =
          typeof sheetsOrBuilder === 'function' ? sheetsOrBuilder() : sheetsOrBuilder;
        const blob = await generateXlsxWorkbookBlobAsync(sheets, (pct, detail) => {
          setSyncStatusMessage(detail);
          setImportProgress({
            active: true,
            percent: pct,
            stage: `Exporting Excel (${filename})`,
            detail,
          });
        });
        triggerBlobDownload(blob, filename);
        completeProgress(`Excel Export Complete (${filename})`, noticeMsg);
        showNotice(noticeMsg);
        void recordAuditLog({
          level: 'info',
          category: 'export',
          message: noticeMsg,
          meta: { filename },
        });
        return true;
      } catch (err) {
        stopProgress();
        const errMsg = err instanceof Error ? err.message : `Failed exporting ${filename}.`;
        setConnectionError(errMsg);
        void recordAuditLog({
          level: 'error',
          category: 'export',
          message: `Failed exporting ${filename}`,
          meta: { error: errMsg },
        });
        return false;
      }
    },
    [completeProgress, showNotice, startTimedProgress, stopProgress],
  );

  const handleExportDaybook = async (
    format: 'xlsx' | 'csv' = 'xlsx',
    customVoucherType = voucherTypeFilter,
    customSearch = searchQuery,
  ) => {
    const company = companies.find((c) => c.name === selectedCompanyName) ?? companies[0];
    if (!company) return;

    let activeVouchers = vouchers;
    if (
      !importedDatasetsRef.current.has(company.name) &&
      !allCompanyVouchersLoadedRef.current.has(company.name)
    ) {
      const activeComp = companies.find((c) => c.name === company.name);
      const basePeriod = computeLatestFullYearPeriod(activeComp);
      const baseFrom =
        activeComp?.financialYearStart && activeComp.financialYearStart < basePeriod.fromDate
          ? activeComp.financialYearStart
          : basePeriod.fromDate;
      const fullFrom = baseFrom < fromDate ? baseFrom : fromDate;
      const fullTo = toDate > basePeriod.toDate ? toDate : basePeriod.toDate;
      const effectiveWaitMs = computeVolumeAdjustedTimeoutMs(serverSettings.timeoutMs, {
        ledgerCount: ledgers.length,
        isFullCompany: true,
        spanMonths: computeSpanMonths(fullFrom, fullTo),
        autoAdjust: serverSettings.autoAdjustTimeout,
      });

      setIsLoading(true);
      setConnectionError(null);
      startTimedProgress(
        'Fetching Daybook for Export',
        `Fetching "${company.name}" (${formatTallyDate(fullFrom)} to ${formatTallyDate(fullTo)}) with a Daybook-only XML field set; filtering and XLSX/CSV conversion run in the application...`,
        4,
      );
      try {
        const result = await fetchTallyDaybookVouchers(
          serverSettings,
          company.name,
          fullFrom,
          fullTo,
          effectiveWaitMs,
        );
        appendLog(result.log);
        activeVouchers = result.data.filter(
          (voucher) => voucher.date >= fullFrom && voucher.date <= fullTo,
        );
        completeProgress(
          'Daybook Data Ready',
          `Loaded ${activeVouchers.length.toLocaleString()} Daybook vouchers from one full-range XML request.`,
        );
      } catch (err) {
        stopProgress();
        if (err instanceof TallyRequestError && err.log) appendLog(err.log);
        const errMsg = err instanceof Error ? err.message : 'Failed to fetch full Daybook vouchers from Tally.';
        setConnectionError(errMsg);
        showNotice('Daybook export cancelled because the full Tally fetch did not complete. No partial export was created.');
        return;
      } finally {
        setIsLoading(false);
      }
    }

    const daybookRows = computeDaybookRows(
      activeVouchers,
      company.name,
      fromDate,
      toDate,
      customVoucherType,
      customSearch,
    );
    const safeComp = company.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24);
    const baseName = `${safeComp}-daybook-${fromDate}_to_${toDate}`;

    if (format === 'csv') {
      const csv = generateGenericCsv(
        [
          'Date',
          'Voucher Type',
          'Voucher No.',
          'Reference',
          'Particulars / Party',
          'Party GSTIN',
          'Debit Ledgers',
          'Credit Ledgers',
          'Debit',
          'Credit',
          'Narration',
          'Entry ID',
        ],
        daybookRows.map((r) => [
          formatTallyDate(r.date),
          r.voucherType,
          r.voucherNumber,
          r.referenceNumber,
          r.partyName,
          r.partyGstin,
          r.debitLedgers,
          r.creditLedgers,
          r.debitAmount,
          r.creditAmount,
          r.narration,
          r.entryId,
        ]),
      );
      triggerFileDownload(csv, `${baseName}.csv`, 'text/csv;charset=utf-8');
    } else {
      const exported = await exportWorkbookWithProgress(
        () => {
          const flatReport = computeNormalLedger(
            null,
            activeVouchers,
            {
              fromDate,
              toDate,
              voucherType: customVoucherType,
              searchQuery: customSearch,
              adjustments,
            },
            ledgers,
            company.name,
          );
          return buildDaybookWorkbookSheets(company, daybookRows, flatReport).map((sheet) =>
            applyExcelExportHeading(sheet, {
              company,
              reportTitle: sheet.name,
              ledgerName: 'Daybook (All Ledgers)',
              masterType: 'Vouchers / Daybook',
              fromDate,
              toDate,
            }),
          );
        },
        `${baseName}.xlsx`,
        `Exported Daybook XLSX (${baseName}.xlsx — ${daybookRows.length.toLocaleString()} vouchers).`,
      );
      if (!exported) return;
    }

    void recordExportToHistory({
      companyName: company.name,
      periodFrom: fromDate,
      periodTo: toDate,
      format,
      scopeLabel: 'Daybook (All Vouchers)',
      rowCount: daybookRows.length,
      status: 'completed',
    }).then((rows) => {
      if (rows.length > 0) setExportHistory(rows);
    });
    if (format === 'csv') {
      showNotice(
        `Exported Daybook CSV (${baseName}.csv — ${daybookRows.length.toLocaleString()} vouchers).`,
      );
    }
  };

  const handleChangeViewMode = (mode: LedgerViewMode) => {
    setViewMode(mode);
  };

  const handleImportXmlFileBlob = async (file: File) => {
    setIsLoading(true);
    setConnectionError(null);
    setImportWarnings([]);
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    const initDetail = `Streaming "${file.name}" (${sizeMb} MB)...`;
    setSyncStatusMessage(initDetail);
    setImportProgress({
      active: true,
      percent: 0,
      stage: `Importing XML (${file.name})`,
      detail: initDetail,
    });

    try {
      const streamed = await parseTallyXmlBlobStreaming(file, file.name, (pct, detail) => {
        setSyncStatusMessage(detail);
        setImportProgress({
          active: true,
          percent: pct,
          stage: `Importing XML (${file.name})`,
          detail,
        });
      });

      const importedCompanies: TallyCompany[] = [];
      let totalLedgers = 0;
      let totalVouchers = 0;

      for (const comp of streamed.companies) {
        const ds = streamed.datasetsByCompany.get(comp.name) ?? { ledgers: [], vouchers: [] };
        const mergedLedgers = ensureAllVoucherLedgersInMaster(
          ds.ledgers,
          ds.vouchers,
          comp.name,
        );
        if (mergedLedgers.length > 0 || ds.vouchers.length > 0) {
          importedDatasetsRef.current.set(comp.name, {
            ledgers: mergedLedgers,
            vouchers: ds.vouchers,
          });
          importedCompanies.push(comp);
          totalLedgers += mergedLedgers.length;
          totalVouchers += ds.vouchers.length;
        }
      }

      if (streamed.warnings.length > 0) {
        setImportWarnings(streamed.warnings);
      }

      if (importedCompanies.length === 0) {
        const errText = `No Tally <LEDGER> or <VOUCHER> records found inside "${file.name}". Export using Tally XML format.`;
        setConnectionError(errText);
        void recordAuditLog({
          level: 'error',
          category: 'xml_import',
          message: `Failed importing XML "${file.name}" (0 valid records)`,
          meta: { sizeMb, warnings: streamed.warnings },
        });
        return;
      }

      const first = importedCompanies[0];
      const firstData = importedDatasetsRef.current.get(first.name)!;
      const period = applyLatestFullYearForCompany(first, firstData.vouchers);

      setConnectionError(null);
      setCompanies((prev) => {
        const existingNames = new Set(importedCompanies.map((c) => c.name));
        return [...importedCompanies, ...prev.filter((c) => !existingNames.has(c.name))];
      });
      setSelectedCompanyName(first.name);
      setLedgers(firstData.ledgers);
      setSelectedLedgerName(
        firstData.vouchers.length > 0 ? ALL_LEDGERS_VALUE : firstData.ledgers[0]?.name ?? ALL_LEDGERS_VALUE,
      );
      setVouchers(firstData.vouchers);
      setAdjustments(DEFAULT_ADJUSTMENT_STATE);

      const msg =
        importedCompanies.length > 1
          ? `Imported ${importedCompanies.length} companies (${totalLedgers.toLocaleString()} ledgers, ${totalVouchers.toLocaleString()} vouchers) from ${file.name} (Period: ${formatTallyDate(period.fromDate)} to ${formatTallyDate(period.toDate)}).`
          : `Imported ${totalLedgers.toLocaleString()} ledgers and ${totalVouchers.toLocaleString()} vouchers from "${file.name}" (${sizeMb} MB · Period: ${formatTallyDate(period.fromDate)} to ${formatTallyDate(period.toDate)}).`;
      setLastSyncSummary(msg);
      setActiveSection('exporter');
      showNotice(msg);
      completeProgress(`XML Import Complete (${file.name})`, msg);
      void recordAuditLog({
        level: streamed.warnings.length > 0 ? 'warn' : 'info',
        category: 'xml_import',
        message: msg,
        meta: {
          warningsCount: streamed.warnings.length,
          skippedLedgers: streamed.skippedLedgersCount,
          skippedVouchers: streamed.skippedVouchersCount,
        },
      });
    } catch (err) {
      stopProgress();
      const errMsg = err instanceof Error ? err.message : `Failed to parse XML file "${file.name}".`;
      setConnectionError(errMsg);
      void recordAuditLog({
        level: 'error',
        category: 'xml_import',
        message: `XML parse error on "${file.name}"`,
        meta: { error: errMsg },
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleImportXmlFile = (xmlText: string, fileName: string) => {
    setImportWarnings([]);
    const companyBlocks = Array.from(
      xmlText.matchAll(/<COMPANY\b([^>]*)>([\s\S]*?)<\/COMPANY>/gi),
    );
    const parsedCompanies = parseCompaniesXml(xmlText);

    if (companyBlocks.length > 1 && parsedCompanies.length > 1) {
      const newCompanies: TallyCompany[] = [];
      let totalLedgers = 0;
      let totalVouchers = 0;

      for (let i = 0; i < companyBlocks.length; i++) {
        const blockXml = companyBlocks[i][0];
        const compMeta = parsedCompanies[i];
        if (!compMeta) continue;

        const compVouchers = parseVouchersXml(blockXml, compMeta.name);
        const parsedMasters = parseLedgersXml(blockXml, compMeta.name);
        const compLedgers = ensureAllVoucherLedgersInMaster(
          parsedMasters,
          compVouchers,
          compMeta.name,
        );

        if (compLedgers.length > 0 || compVouchers.length > 0) {
          importedDatasetsRef.current.set(compMeta.name, {
            ledgers: compLedgers,
            vouchers: compVouchers,
          });
          newCompanies.push(compMeta);
          totalLedgers += compLedgers.length;
          totalVouchers += compVouchers.length;
        }
      }

      if (newCompanies.length > 0) {
        const first = newCompanies[0];
        const firstData = importedDatasetsRef.current.get(first.name)!;
        const period = applyLatestFullYearForCompany(first, firstData.vouchers);
        setConnectionError(null);
        setCompanies((prev) => {
          const existingNames = new Set(newCompanies.map((c) => c.name));
          return [...newCompanies, ...prev.filter((c) => !existingNames.has(c.name))];
        });
        setSelectedCompanyName(first.name);
        setLedgers(firstData.ledgers);
        setSelectedLedgerName(firstData.vouchers.length > 0 ? ALL_LEDGERS_VALUE : firstData.ledgers[0]?.name ?? ALL_LEDGERS_VALUE);
        setVouchers(firstData.vouchers);
        setAdjustments(DEFAULT_ADJUSTMENT_STATE);
        const msg = `Imported ${newCompanies.length} companies (${totalLedgers.toLocaleString()} ledgers, ${totalVouchers.toLocaleString()} vouchers) from ${fileName} (Period: ${formatTallyDate(period.fromDate)} to ${formatTallyDate(period.toDate)}).`;
        setLastSyncSummary(msg);
        setActiveSection('exporter');
        showNotice(msg);
        completeProgress(`XML Import Complete (${fileName})`, msg);
        void recordAuditLog({ level: 'info', category: 'xml_import', message: msg });
        return;
      }
    }

    const importedCompanyName =
      parsedCompanies[0]?.name || `Imported Tally XML (${fileName})`;
    const importedVouchers = parseVouchersXml(xmlText, importedCompanyName);
    const parsedMasters = parseLedgersXml(xmlText, importedCompanyName);
    const importedLedgers = ensureAllVoucherLedgersInMaster(
      parsedMasters,
      importedVouchers,
      importedCompanyName,
    );

    if (importedLedgers.length === 0 && importedVouchers.length === 0) {
      const errMsg = `No Tally <LEDGER> or <VOUCHER> records found inside ${fileName}. Export using Tally XML format.`;
      setConnectionError(errMsg);
      void recordAuditLog({ level: 'error', category: 'xml_import', message: errMsg });
      return;
    }

    const baseComp = parsedCompanies[0];
    const period = applyLatestFullYearForCompany(baseComp, importedVouchers);
    if (!baseComp) {
      setImportWarnings([
        `No <COMPANY> header metadata found inside "${fileName}"; assigned dataset to "${importedCompanyName}".`,
      ]);
    }

    const newCompany: TallyCompany = baseComp ?? {
      id: `imported-${Date.now()}`,
      name: importedCompanyName,
      gstinOrTin: 'Imported XML',
      state: '',
      financialYearStart: period.fromDate,
      financialYearEnd: period.toDate,
      booksFrom: period.fromDate,
      currencySymbol: '₹',
    };

    importedDatasetsRef.current.set(importedCompanyName, {
      ledgers: importedLedgers,
      vouchers: importedVouchers,
    });

    setConnectionError(null);
    setCompanies((prev) => [newCompany, ...prev.filter((c) => c.name !== newCompany.name)]);
    setSelectedCompanyName(importedCompanyName);
    setLedgers(importedLedgers);
    setSelectedLedgerName(
      importedVouchers.length > 0 ? ALL_LEDGERS_VALUE : importedLedgers[0]?.name ?? ALL_LEDGERS_VALUE,
    );
    setVouchers(importedVouchers);
    setAdjustments(DEFAULT_ADJUSTMENT_STATE);
    const msg = `Imported ${importedLedgers.length.toLocaleString()} ledgers and ${importedVouchers.length.toLocaleString()} transactions from "${fileName}" (Period: ${formatTallyDate(period.fromDate)} to ${formatTallyDate(period.toDate)}).`;
    setLastSyncSummary(msg);
    setActiveSection('exporter');
    showNotice(msg);
    completeProgress(`XML Import Complete (${fileName})`, msg);
    void recordAuditLog({
      level: !baseComp ? 'warn' : 'info',
      category: 'xml_import',
      message: msg,
    });
  };

  const handleExportCurrent = async (format: ExportFormat) => {
    const company = companies.find((c) => c.name === selectedCompanyName) ?? companies[0];
    if (!company) return;

    const isAllLedgers = selectedLedgerName === ALL_LEDGERS_VALUE;
    const ledger = isAllLedgers
      ? null
      : ledgers.find((l) => l.name === selectedLedgerName) ?? ledgers[0] ?? null;

    const filterOpts = {
      fromDate,
      toDate,
      voucherType: voucherTypeFilter,
      searchQuery,
      adjustments,
    };

    const slugSource = ledger ? ledger.name : `${company.name}-all-ledgers`;
    const safeSlug = slugSource.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
    const modeTag = viewMode === 'columnar' ? 'columnar' : 'normal-flat';
    const baseName = `${safeSlug}-${modeTag}-${fromDate}_to_${toDate}`;

    if (format === 'xlsx') {
      let exportedRowCount = 0;
      const exported = await exportWorkbookWithProgress(
        () => {
          const rawSheet =
            viewMode === 'columnar'
              ? buildColumnarLedgerSheet(
                  company,
                  computeColumnarLedger(ledger, vouchers, filterOpts, company.name),
                  columnarConfig,
                )
              : buildNormalLedgerSheet(
                  company,
                  computeNormalLedger(ledger, vouchers, filterOpts, ledgers, company.name),
                );
          exportedRowCount = Math.max(0, rawSheet.rows.length - 1);
          return [
            applyExcelExportHeading(rawSheet, {
              company,
              reportTitle:
                viewMode === 'columnar'
                  ? ledger
                    ? 'Columnar Ledger Register'
                    : 'Daybook (Columnar Register)'
                  : ledger
                    ? 'Ledger Statement'
                    : 'Daybook / All Loaded Entries',
              ledgerName: ledger ? ledger.name : 'All Loaded Ledgers (Daybook)',
              masterType: ledger ? ledger.parentGroup || 'Ledger' : 'All Ledgers / Vouchers',
              fromDate,
              toDate,
            }),
          ];
        },
        `${baseName}.xlsx`,
        `Exported ${viewMode === 'columnar' ? 'Columnar' : 'Normal'} Excel (${baseName}.xlsx).`,
      );
      if (!exported) return;
      void recordExportToHistory({
        companyName: company.name,
        periodFrom: fromDate,
        periodTo: toDate,
        format: 'xlsx',
        scopeLabel: `${ledger ? ledger.name : 'All Ledgers'} (${viewMode})`,
        rowCount: exportedRowCount,
        status: 'completed',
      }).then((rows) => {
        if (rows.length > 0) setExportHistory(rows);
      });
      return;
    }

    const needNormal = viewMode === 'normal' || format === 'xml' || format === 'json';
    const normalReport = needNormal
      ? computeNormalLedger(ledger, vouchers, filterOpts, ledgers, company.name)
      : null;
    const columnarReport =
      viewMode === 'columnar'
        ? computeColumnarLedger(ledger, vouchers, filterOpts, company.name)
        : null;

    if (format === 'csv') {
      const csv =
        viewMode === 'columnar' && columnarReport
          ? generateColumnarLedgerCsv(company, columnarReport, columnarConfig)
          : generateNormalLedgerCsv(company, normalReport!);
      const rowCount =
        viewMode === 'columnar' && columnarReport
          ? columnarReport.rows.length
          : normalReport?.rows.length ?? 0;
      triggerFileDownload(csv, `${baseName}.csv`, 'text/csv;charset=utf-8');
      void recordExportToHistory({
        companyName: company.name,
        periodFrom: fromDate,
        periodTo: toDate,
        format: 'csv',
        scopeLabel: `${ledger ? ledger.name : 'All Ledgers'} (${viewMode})`,
        rowCount,
        status: 'completed',
      }).then((rows) => {
        if (rows.length > 0) setExportHistory(rows);
      });
      showNotice(`Exported flat CSV ledger (${baseName}.csv).`);
      return;
    }

    if (format === 'xml') {
      const xml = generateTallyLedgerExportXml(company, normalReport!, viewMode);
      triggerFileDownload(xml, `${baseName}.xml`, 'application/xml;charset=utf-8');
      void recordExportToHistory({
        companyName: company.name,
        periodFrom: fromDate,
        periodTo: toDate,
        format: 'xml',
        scopeLabel: `${ledger ? ledger.name : 'All Ledgers'} (${viewMode})`,
        rowCount: normalReport?.voucherCount ?? 0,
        status: 'completed',
      }).then((rows) => {
        if (rows.length > 0) setExportHistory(rows);
      });
      showNotice(`Exported Tally XML (${baseName}.xml).`);
      return;
    }

    const payload =
      viewMode === 'columnar' && columnarReport
        ? { company, mode: 'columnar', columnarMode: columnarConfig.columnarMode, report: columnarReport }
        : { company, mode: 'normal-flat', report: normalReport };
    const rowCount =
      viewMode === 'columnar' && columnarReport
        ? columnarReport.rows.length
        : normalReport?.rows.length ?? 0;
    triggerFileDownload(
      JSON.stringify(payload, null, 2),
      `${baseName}.json`,
      'application/json;charset=utf-8',
    );
    void recordExportToHistory({
      companyName: company.name,
      periodFrom: fromDate,
      periodTo: toDate,
      format: 'json',
      scopeLabel: `${ledger ? ledger.name : 'All Ledgers'} (${viewMode})`,
      rowCount,
      status: 'completed',
    }).then((rows) => {
      if (rows.length > 0) setExportHistory(rows);
    });
    showNotice(`Exported JSON ledger (${baseName}.json).`);
  };

  const selectedCompany = companies.find((c) => c.name === selectedCompanyName) ?? companies[0];
  const canExport = Boolean(selectedCompany && (ledgers.length > 0 || vouchers.length > 0));
  const isImportedDataset = Boolean(
    selectedCompanyName && importedDatasetsRef.current.has(selectedCompanyName),
  );
  const loadedLedgerNames = useMemo(() => {
    void loadedLedgersVersion;
    const set = new Set<string>(
      loadedLedgersCacheRef.current.get(selectedCompanyName) ?? [],
    );
    if (allCompanyVouchersLoadedRef.current.has(selectedCompanyName) || isImportedDataset) {
      for (const l of ledgers) set.add(l.name.trim().toLowerCase());
    }
    return set;
  }, [loadedLedgersVersion, selectedCompanyName, isImportedDataset, ledgers]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="fixed inset-0 flex w-full max-w-full overflow-hidden bg-slate-50 text-slate-900 transition-colors duration-200 dark:bg-slate-950 dark:text-slate-100">
        <Sidebar
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          serverSettings={serverSettings}
          bridgeHealth={bridgeHealth}
          isConnected={canExport}
          activeCompanyName={selectedCompanyName}
          openCompanyCount={companies.length}
          sidebarOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <TopHeader
            activeSection={activeSection}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
          />

          <AnimatePresence>
            {importProgress?.active && (
              <motion.div
                key="global-progress-bar"
                role="status"
                aria-live="polite"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.15 }}
                className="shrink-0 border-b border-tiffany-200 bg-tiffany-50/90 px-4 py-2 text-xs dark:border-tiffany-800/80 dark:bg-tiffany-950/70 sm:px-6"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 font-medium text-slate-900 dark:text-tiffany-100">
                      <span className="truncate">{importProgress.stage}</span>
                      <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-tiffany-800 dark:text-tiffany-300">
                        {importProgress.percent !== null
                          ? `${importProgress.percent}%`
                          : `${importProgress.elapsedSec ?? 0}s elapsed`}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={importProgress.percent ?? undefined}
                      className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
                    >
                      <div
                        className={`h-full rounded-full bg-tiffany-500 transition-all duration-200 ${
                          importProgress.percent === null ? 'w-2/5 animate-pulse' : ''
                        }`}
                        style={
                          importProgress.percent !== null
                            ? { width: `${Math.max(4, Math.min(100, importProgress.percent))}%` }
                            : undefined
                        }
                      />
                    </div>
                    <div className="mt-1 truncate text-[11px] text-slate-600 dark:text-tiffany-200">
                      {importProgress.detail}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={stopProgress}
                    aria-label="Dismiss progress bar"
                    className="rounded p-1 text-slate-500 hover:bg-tiffany-100 hover:text-slate-900 dark:text-tiffany-300 dark:hover:bg-tiffany-900/60"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {exportNotice && (
              <motion.div
                key="export-notice"
                role="status"
                aria-live="polite"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-slate-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100 sm:px-6"
              >
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>{exportNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setExportNotice(null)}
                  aria-label="Dismiss notification"
                  className="rounded p-1 text-slate-700 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900/50"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <main className="min-w-0 max-w-full flex-1 overflow-y-auto overflow-x-hidden overscroll-x-none p-4 sm:p-6">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeSection}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                className="min-w-0 max-w-full overflow-x-clip"
              >
                {activeSection === 'exporter' && (
                  <LedgerExporterView
                    serverSettings={serverSettings}
                    onUpdateServerSettings={setServerSettings}
                    bridgeHealth={bridgeHealth}
                    discoveredServers={discoveredServers}
                    isDiscovering={isDiscovering}
                    autoFetchEnabled={autoFetchEnabled}
                    onToggleAutoFetch={handleToggleAutoFetch}
                    onAutoDiscoverTally={(scanLan?: boolean) =>
                      void handleAutoDiscoverTally(undefined, scanLan)
                    }
                    onSelectDiscoveredServer={handleSelectDiscoveredServer}
                    onConnectTally={(override, preferred) =>
                      void connectToTally(override, preferred)
                    }
                    preferredCompanyInput={preferredCompanyInput}
                    onChangePreferredCompanyInput={setPreferredCompanyInput}
                    isSyncing={isSyncing}
                    syncStatusMessage={syncStatusMessage}
                    importProgress={importProgress}
                    importWarnings={importWarnings}
                    onDismissImportWarnings={() => setImportWarnings([])}
                    connectionError={connectionError}
                    onClearConnectionError={() => setConnectionError(null)}
                    lastSyncSummary={lastSyncSummary}
                    onImportXmlFile={handleImportXmlFile}
                    onImportXmlBlob={handleImportXmlFileBlob}
                    companies={companies}
                    selectedCompanyName={selectedCompanyName}
                    onSelectCompany={(name) => void handleSelectCompany(name)}
                    ledgers={ledgers}
                    loadedLedgerNames={loadedLedgerNames}
                    selectedLedgerName={selectedLedgerName}
                    onSelectLedger={handleSelectLedger}
                    onLoadAllCompanyVouchers={() => void handleLoadAllCompanyVouchers(false)}
                    onReloadAllCompanyVouchers={() => void handleLoadAllCompanyVouchers(true)}
                    isFullFirmPreloaded={Boolean(
                      selectedCompanyName &&
                        (isImportedDataset || allCompanyVouchersLoadedRef.current.has(selectedCompanyName)),
                    )}
                    isImportedDataset={isImportedDataset}
                    vouchers={vouchers}
                    fromDate={fromDate}
                    toDate={toDate}
                    onChangeFromDate={setFromDate}
                    onChangeToDate={setToDate}
                    searchQuery={searchQuery}
                    onChangeSearchQuery={setSearchQuery}
                    voucherTypeFilter={voucherTypeFilter}
                    onChangeVoucherTypeFilter={setVoucherTypeFilter}
                    adjustments={adjustments}
                    onChangeAdjustments={setAdjustments}
                    viewMode={viewMode}
                    onChangeViewMode={handleChangeViewMode}
                    columnarConfig={columnarConfig}
                    onUpdateColumnarConfig={setColumnarConfig}
                    isLoading={isLoading}
                    onExportCurrent={(fmt) => void handleExportCurrent(fmt)}
                    onExportDaybook={(fmt) => void handleExportDaybook(fmt)}
                    onOpenColumnarConfig={() => setActiveSection('columnar')}
                    onOpenSetupGuide={() => setActiveSection('server')}
                    onOpenBatchExport={() => setBatchModalOpen(true)}
                  />
                )}

                {(activeSection === 'audit' || activeSection === 'analysis') && (
                  <ReportsAndAuditView
                    key={activeSection}
                    mode={activeSection}
                    serverSettings={serverSettings}
                    company={selectedCompany}
                    ledgers={ledgers}
                    vouchers={vouchers}
                    fromDate={fromDate}
                    toDate={toDate}
                    isImportedDataset={isImportedDataset}
                    hasFullDaybook={
                      isImportedDataset || allCompanyVouchersLoadedRef.current.has(selectedCompanyName)
                    }
                    onAppendLog={appendLog}
                    onEnsureLedgerVouchers={ensureLedgerVouchersLoaded}
                    onFetchFullDaybook={async () => {
                      await handleLoadAllCompanyVouchers(true, true);
                    }}
                    onExportDaybook={(fmt, vt, q) => void handleExportDaybook(fmt, vt, q)}
                    columnarConfig={columnarConfig}
                    onUpdateColumnarConfig={setColumnarConfig}
                    onOpenColumnarConfig={() => setActiveSection('columnar')}
                    onExportWorkbookAsync={exportWorkbookWithProgress}
                    onNotice={showNotice}
                  />
                )}

                {activeSection === 'history' && (
                  <ExportHistoryView
                    exportsList={exportHistory}
                    onRefresh={() => void refreshBackendState()}
                  />
                )}

                {activeSection === 'settings' && (
                  <SettingsView
                    bootstrap={bootstrap}
                    darkMode={darkMode}
                    onToggleDarkMode={() => setDarkMode((prev) => !prev)}
                    onSaveSettings={async (patch) => {
                      await saveAppSettings(patch);
                      await refreshBackendState();
                    }}
                    onClearCache={async () => {
                      await clearAppCache();
                      await refreshBackendState();
                    }}
                    onFetchDiagnostics={fetchRedactedDiagnostics}
                    onSyncTimeoutToUi={(ms) =>
                      setServerSettings((prev) => ({ ...prev, timeoutMs: ms }))
                    }
                  />
                )}

                {activeSection === 'server' && (
                  <LocalServerView
                    settings={serverSettings}
                    onUpdateSettings={setServerSettings}
                    bridgeHealth={bridgeHealth}
                    isCheckingHealth={isCheckingHealth}
                    onCheckBridgeHealth={(override) => void handleCheckBridgeHealth(override)}
                    onImportXmlFile={handleImportXmlFile}
                    onImportXmlBlob={handleImportXmlFileBlob}
                    importProgress={importProgress}
                    importWarnings={importWarnings}
                    endpoints={bootstrap?.endpoints ?? []}
                    discoveredCompanies={bootstrap?.discoveredCompanies ?? []}
                    onSaveEndpoint={async (ep) => {
                      await saveEndpoint(ep);
                      await refreshBackendState();
                    }}
                    onDeleteEndpoint={async (id) => {
                      await deleteEndpoint(id);
                      await refreshBackendState();
                    }}
                    onTestEndpoint={async (id) => {
                      const res = await testEndpointById(id);
                      await refreshBackendState();
                      return res;
                    }}
                  />
                )}

                {activeSection === 'columnar' && (
                  <ColumnarConfigView
                    config={columnarConfig}
                    ledgers={ledgers}
                    onChange={setColumnarConfig}
                  />
                )}

                {activeSection === 'xml' && <XmlInspectorView logs={xmlLogs} />}

                {activeSection === 'about' && <AboutView />}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>

        {selectedCompany && (
          <BatchExportModal
            open={batchModalOpen}
            onClose={() => setBatchModalOpen(false)}
            company={selectedCompany}
            ledgers={ledgers}
            vouchers={vouchers}
            fromDate={fromDate}
            toDate={toDate}
            columnarConfig={columnarConfig}
            onExportComplete={showNotice}
          />
        )}
      </div>
    </MotionConfig>
  );
}
