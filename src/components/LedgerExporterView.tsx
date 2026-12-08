import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Database,
  Download,
  EyeOff,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  Layers,
  Plug,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type {
  BridgeHealthStatus,
  ColumnarConfig,
  ColumnarMode,
  ExportFormat,
  ImportProgressState,
  LedgerAdjustmentState,
  LedgerViewMode,
  LocalServerSettings,
  ManualAdjustmentEntry,
  TallyCompany,
  TallyLedgerMaster,
  TallyVoucher,
  VoucherType,
} from '../types/tally';
import type { DiscoveredTallyServer } from '../services/appBackendClient';
import {
  computeColumnarLedger,
  computeLedgerPeriodActivityIndex,
  computeNormalLedger,
  computePeriodPresets,
  DEFAULT_ADJUSTMENT_STATE,
  formatBalanceWithDrCr,
  formatIndianCurrency,
  formatSignedIndianCurrency,
  formatTallyDate,
  getColumnarCellValue,
  getColumnarTotalValue,
  getResolvedColumnarColumns,
  isLedgerActiveInYear,
  round2,
} from '../utils/ledgerEngine';
import { triggerFileDownload } from '../utils/exporters';
import {
  computeSpanMonths,
  computeVolumeAdjustedTimeoutMs,
} from '../services/tallyClient';
import { SearchableSelect } from './SearchableSelect';
import { DdMmYyyyDateInput } from './DdMmYyyyDateInput';

export const ALL_LEDGERS_VALUE = '__ALL__';

interface LedgerExporterViewProps {
  serverSettings: LocalServerSettings;
  onUpdateServerSettings: (next: LocalServerSettings) => void;
  bridgeHealth: BridgeHealthStatus | null;
  discoveredServers: DiscoveredTallyServer[];
  isDiscovering: boolean;
  autoFetchEnabled: boolean;
  onToggleAutoFetch: (enabled: boolean) => void;
  onAutoDiscoverTally: (scanLan?: boolean) => void;
  onSelectDiscoveredServer: (server: DiscoveredTallyServer) => void;
  onConnectTally: (overrideSettings?: LocalServerSettings, preferredCompany?: string) => void;
  preferredCompanyInput: string;
  onChangePreferredCompanyInput: (val: string) => void;
  isSyncing: boolean;
  syncStatusMessage: string | null;
  importProgress?: ImportProgressState | null;
  importWarnings?: string[];
  onDismissImportWarnings?: () => void;
  connectionError: string | null;
  onClearConnectionError?: () => void;
  lastSyncSummary: string | null;
  onImportXmlFile: (xmlText: string, fileName: string) => void;
  onImportXmlBlob?: (file: File) => Promise<void>;
  companies: TallyCompany[];
  selectedCompanyName: string;
  onSelectCompany: (name: string) => void;
  ledgers: TallyLedgerMaster[];
  loadedLedgerNames: Set<string>;
  selectedLedgerName: string;
  onSelectLedger: (name: string, forceReload?: boolean) => void;
  onLoadAllCompanyVouchers: () => void;
  onReloadAllCompanyVouchers?: () => void;
  isFullFirmPreloaded?: boolean;
  isImportedDataset: boolean;
  vouchers: TallyVoucher[];
  fromDate: string;
  toDate: string;
  onChangeFromDate: (date: string) => void;
  onChangeToDate: (date: string) => void;
  searchQuery: string;
  onChangeSearchQuery: (q: string) => void;
  voucherTypeFilter: VoucherType | 'All';
  onChangeVoucherTypeFilter: (vt: VoucherType | 'All') => void;
  adjustments: LedgerAdjustmentState;
  onChangeAdjustments: (next: LedgerAdjustmentState) => void;
  viewMode: LedgerViewMode;
  onChangeViewMode: (mode: LedgerViewMode) => void;
  columnarConfig: ColumnarConfig;
  onUpdateColumnarConfig: (next: ColumnarConfig) => void;
  isLoading: boolean;
  onExportCurrent: (format: ExportFormat) => void;
  onExportDaybook: (format: 'xlsx' | 'csv') => void;
  onOpenColumnarConfig: () => void;
  onOpenSetupGuide: () => void;
  onOpenBatchExport: () => void;
}

const PAGE_SIZE = 100;

export function LedgerExporterView({
  serverSettings,
  onUpdateServerSettings,
  bridgeHealth,
  discoveredServers,
  isDiscovering,
  autoFetchEnabled,
  onToggleAutoFetch,
  onAutoDiscoverTally,
  onSelectDiscoveredServer,
  onConnectTally,
  preferredCompanyInput,
  onChangePreferredCompanyInput,
  isSyncing,
  syncStatusMessage,
  importProgress = null,
  importWarnings = [],
  onDismissImportWarnings,
  connectionError,
  onClearConnectionError,
  lastSyncSummary,
  onImportXmlFile,
  onImportXmlBlob,
  companies,
  selectedCompanyName,
  onSelectCompany,
  ledgers,
  loadedLedgerNames,
  selectedLedgerName,
  onSelectLedger,
  onLoadAllCompanyVouchers,
  onReloadAllCompanyVouchers,
  isFullFirmPreloaded = false,
  isImportedDataset,
  vouchers,
  fromDate,
  toDate,
  onChangeFromDate,
  onChangeToDate,
  searchQuery,
  onChangeSearchQuery,
  voucherTypeFilter,
  onChangeVoucherTypeFilter,
  adjustments,
  onChangeAdjustments,
  viewMode,
  onChangeViewMode,
  columnarConfig,
  onUpdateColumnarConfig,
  isLoading,
  onExportCurrent,
  onExportDaybook,
  onOpenColumnarConfig,
  onOpenBatchExport,
}: LedgerExporterViewProps) {
  const [showManualHostPort, setShowManualHostPort] = useState(false);
  const [tallyHostInput, setTallyHostInput] = useState(serverSettings.host);
  const [tallyPortInput, setTallyPortInput] = useState(String(serverSettings.tallyPort));
  const [portValidationError, setPortValidationError] = useState<string | null>(null);
  const PRESET_TIMEOUTS = useMemo(() => new Set([60000, 120000, 180000, 300000, 600000]), []);
  const [customWaitActive, setCustomWaitActive] = useState(
    () => !new Set([60000, 120000, 180000, 300000, 600000]).has(serverSettings.timeoutMs),
  );
  const effectiveWaitSec = Math.round(
    computeVolumeAdjustedTimeoutMs(serverSettings.timeoutMs, {
      ledgerCount: ledgers.length,
      isFullCompany: true,
      spanMonths: computeSpanMonths(fromDate, toDate),
      autoAdjust: serverSettings.autoAdjustTimeout,
    }) / 1000,
  );
  const formatWaitSeconds = (sec: number) => {
    if (sec < 60) return `${sec}s`;
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  };

  // Searchable Ledger Sync Directory state
  const [ledgerDirSearch, setLedgerDirSearch] = useState('');
  const [ledgerGroupFilter, setLedgerGroupFilter] = useState('All');
  const [showOnlyLoadedLedgers, setShowOnlyLoadedLedgers] = useState(false);
  const [hideEmptyLedgers, setHideEmptyLedgers] = useState(true);
  const [dirVisibleLimit, setDirVisibleLimit] = useState(80);

  // In-app Adjustment panel & pagination state
  const [adjustPanelOpen, setAdjustPanelOpen] = useState(false);
  const [newAdjDate, setNewAdjDate] = useState(toDate);
  const [newAdjParticulars, setNewAdjParticulars] = useState('');
  const [newAdjDrCr, setNewAdjDrCr] = useState<'Dr' | 'Cr'>('Dr');
  const [newAdjAmount, setNewAdjAmount] = useState('');
  const [newAdjNarration, setNewAdjNarration] = useState('');
  const [page, setPage] = useState(1);

  const [inspectedVoucher, setInspectedVoucher] = useState<TallyVoucher | null>(null);
  const [drawerNarrationDraft, setDrawerNarrationDraft] = useState('');
  const [showAuditIds, setShowAuditIds] = useState(false);
  const [previewColLimit, setPreviewColLimit] = useState(40);
  const xmlUploadRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTallyHostInput(serverSettings.host);
  }, [serverSettings.host]);

  useEffect(() => {
    setTallyPortInput(String(serverSettings.tallyPort));
  }, [serverSettings.tallyPort]);

  useEffect(() => {
    setPage(1);
    setPreviewColLimit(40);
  }, [selectedLedgerName, fromDate, toDate, voucherTypeFilter, searchQuery, viewMode, adjustments, columnarConfig.columnarMode]);

  useEffect(() => {
    if (inspectedVoucher) {
      setDrawerNarrationDraft(
        adjustments.narrationOverrides[inspectedVoucher.id] ?? inspectedVoucher.narration ?? '',
      );
    }
  }, [inspectedVoucher, adjustments.narrationOverrides]);

  const selectedCompany = companies.find((c) => c.name === selectedCompanyName) ?? companies[0];
  const periodPresets = useMemo(
    () => computePeriodPresets(selectedCompany, fromDate),
    [selectedCompany, fromDate],
  );
  const isAllLedgers = selectedLedgerName === ALL_LEDGERS_VALUE;
  const selectedLedger = isAllLedgers
    ? null
    : ledgers.find((l) => l.name === selectedLedgerName) ?? ledgers[0] ?? null;

  // Dynamic voucher types discovered in loaded vouchers
  const availableVoucherTypes = useMemo(() => {
    const types = new Set<string>([
      'Sales',
      'Purchase',
      'Receipt',
      'Payment',
      'Journal',
      'Contra',
      'Credit Note',
      'Debit Note',
    ]);
    for (const v of vouchers) {
      if (v.voucherType) types.add(v.voucherType);
    }
    return ['All', ...Array.from(types).sort((a, b) => a.localeCompare(b))];
  }, [vouchers]);

  // Ledger Sync Directory filtering
  const ledgerGroups = useMemo(() => {
    const set = new Set<string>();
    for (const l of ledgers) {
      if (l.parentGroup) set.add(l.parentGroup);
    }
    return ['All', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [ledgers]);

  const voucherCountsByLedger = useMemo(() => {
    const counts = new Map<string, number>();
    for (const v of vouchers) {
      const seen = new Set<string>();
      for (const e of v.entries) {
        const k = e.ledgerName.trim().toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
      }
    }
    return counts;
  }, [vouchers]);

  const periodActivityIndex = useMemo(() => {
    return computeLedgerPeriodActivityIndex(
      ledgers,
      vouchers,
      fromDate,
      toDate,
      isImportedDataset,
      loadedLedgerNames,
    );
  }, [ledgers, vouchers, fromDate, toDate, isImportedDataset, loadedLedgerNames]);

  const { activePeriodLedgerCount, emptyLedgersCount } = useMemo(() => {
    let activeCount = 0;
    for (const l of ledgers) {
      const lowerName = l.name.trim().toLowerCase();
      const act = periodActivityIndex.get(lowerName);
      if (act?.active ?? isLedgerActiveInYear(l, 0)) activeCount += 1;
    }
    return {
      activePeriodLedgerCount: activeCount,
      emptyLedgersCount: Math.max(0, ledgers.length - activeCount),
    };
  }, [ledgers, periodActivityIndex]);

  const filteredDirectoryLedgers = useMemo(() => {
    const q = ledgerDirSearch.trim().toLowerCase();
    return ledgers.filter((l) => {
      if (ledgerGroupFilter !== 'All' && l.parentGroup !== ledgerGroupFilter) return false;
      const lowerName = l.name.trim().toLowerCase();
      const totalVch = voucherCountsByLedger.get(lowerName) ?? 0;
      const periodAct = periodActivityIndex.get(lowerName);
      const isLoaded = loadedLedgerNames.has(lowerName) || totalVch > 0;
      if (showOnlyLoadedLedgers && !isLoaded) return false;
      if (hideEmptyLedgers && !(periodAct?.active ?? isLedgerActiveInYear(l, 0))) return false;
      if (!q) return true;
      return (
        lowerName.includes(q) ||
        l.parentGroup.toLowerCase().includes(q) ||
        (l.gstinOrTin ?? '').toLowerCase().includes(q)
      );
    });
  }, [
    ledgers,
    ledgerDirSearch,
    ledgerGroupFilter,
    showOnlyLoadedLedgers,
    hideEmptyLedgers,
    loadedLedgerNames,
    voucherCountsByLedger,
    periodActivityIndex,
  ]);

  const visibleDirectoryLedgers = filteredDirectoryLedgers.slice(0, dirVisibleLimit);

  const normalReport = useMemo(() => {
    if (!selectedCompany || viewMode !== 'normal') return null;
    return computeNormalLedger(
      selectedLedger,
      vouchers,
      {
        fromDate,
        toDate,
        voucherType: voucherTypeFilter,
        searchQuery,
        adjustments,
      },
      ledgers,
      selectedCompany.name,
    );
  }, [selectedCompany, viewMode, selectedLedger, vouchers, fromDate, toDate, voucherTypeFilter, searchQuery, adjustments, ledgers]);

  const columnarReport = useMemo(() => {
    if (!selectedCompany || viewMode !== 'columnar') return null;
    if (!selectedLedger && vouchers.length === 0) return null;
    return computeColumnarLedger(
      selectedLedger,
      vouchers,
      {
        fromDate,
        toDate,
        voucherType: voucherTypeFilter,
        searchQuery,
        adjustments,
      },
      selectedCompany.name,
    );
  }, [selectedCompany, viewMode, selectedLedger, vouchers, fromDate, toDate, voucherTypeFilter, searchQuery, adjustments]);

  const resolvedColumnarCols = useMemo(() => {
    if (!columnarReport) return [];
    return getResolvedColumnarColumns(columnarReport, columnarConfig);
  }, [columnarReport, columnarConfig]);

  const previewColumnarCols = useMemo(
    () => resolvedColumnarCols.slice(0, previewColLimit),
    [resolvedColumnarCols, previewColLimit],
  );

  const parseValidatedSettings = (): LocalServerSettings | null => {
    const cleanHost = tallyHostInput.trim() || '127.0.0.1';
    const parsedTally = Number(tallyPortInput.trim());
    if (!Number.isInteger(parsedTally) || parsedTally < 1024 || parsedTally > 65535) {
      setPortValidationError('Tally port must be an integer between 1024 and 65535 (e.g. 2004 or 9000).');
      return null;
    }
    setPortValidationError(null);
    return {
      ...serverSettings,
      enabled: true,
      host: cleanHost,
      tallyPort: parsedTally,
    };
  };

  const handleConnectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const updated = parseValidatedSettings();
    if (!updated) return;
    onUpdateServerSettings(updated);
    onConnectTally(updated, selectedCompanyName || preferredCompanyInput);
  };

  const activeServerKey = `${serverSettings.host}:${serverSettings.tallyPort}`;

  const handleXmlFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPortValidationError(null);
    if (onImportXmlBlob) {
      await onImportXmlBlob(file);
      return;
    }
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let text: string;
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
    } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
    } else {
      text = new TextDecoder('utf-8').decode(bytes);
    }
    onImportXmlFile(text, file.name);
  };

  const handleSetColumnarMode = (columnarMode: ColumnarMode) => {
    onUpdateColumnarConfig({
      ...columnarConfig,
      columnarMode,
    });
  };

  const toggleExcludeVoucher = (voucherId: string) => {
    const set = new Set(adjustments.excludedVoucherIds);
    if (set.has(voucherId)) set.delete(voucherId);
    else set.add(voucherId);
    onChangeAdjustments({
      ...adjustments,
      excludedVoucherIds: Array.from(set),
    });
  };

  const handleAddManualAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = parseFloat(newAdjAmount);
    if (!Number.isFinite(amt) || amt <= 0) return;
    const entry: ManualAdjustmentEntry = {
      id: `adj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date: newAdjDate || toDate,
      voucherType: 'Journal',
      voucherNumber: `ADJ-${adjustments.manualAdjustments.length + 1}`,
      particulars: newAdjParticulars.trim() || 'Reconciliation Adjustment',
      signedAmount: newAdjDrCr === 'Dr' ? round2(amt) : -round2(amt),
      narration: newAdjNarration.trim() || 'In-app adjustment entry',
    };
    onChangeAdjustments({
      ...adjustments,
      manualAdjustments: [...adjustments.manualAdjustments, entry],
    });
    setNewAdjParticulars('');
    setNewAdjAmount('');
    setNewAdjNarration('');
  };

  const removeManualAdjustment = (id: string) => {
    onChangeAdjustments({
      ...adjustments,
      manualAdjustments: adjustments.manualAdjustments.filter((m) => m.id !== id),
    });
  };

  const activeAdjustmentCount =
    adjustments.excludedVoucherIds.length +
    adjustments.manualAdjustments.length +
    Object.keys(adjustments.narrationOverrides).length +
    (adjustments.openingBalanceOverride !== null ? 1 : 0) +
    (adjustments.drCrFilter !== 'all' ? 1 : 0) +
    (adjustments.minAmount !== null ? 1 : 0) +
    (adjustments.sortOrder !== 'asc' ? 1 : 0);

  const totalTaxesColumnar = columnarReport
    ? round2(
        columnarReport.totals.cgst +
          columnarReport.totals.sgst +
          columnarReport.totals.igst +
          columnarReport.totals.vatOrCst,
      )
    : 0;

  const hasActiveFilters = searchQuery.trim() !== '' || voucherTypeFilter !== 'All';
  const hasLoadedData = companies.length > 0 && (ledgers.length > 0 || vouchers.length > 0);

  const normalRows = normalReport?.rows ?? [];
  const columnarRows = columnarReport?.rows ?? [];
  const totalRowCount = viewMode === 'normal' ? normalRows.length : columnarRows.length;
  const totalPages = Math.max(1, Math.ceil(totalRowCount / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pagedNormalRows = normalRows.slice(pageStart, pageStart + PAGE_SIZE);
  const pagedColumnarRows = columnarRows.slice(pageStart, pageStart + PAGE_SIZE);

  const step1Done = companies.length > 0;
  const step2Done = hasLoadedData && (vouchers.length > 0 || !isAllLedgers);

  return (
    <div className="min-w-0 max-w-full space-y-4 overflow-x-clip">
      {/* Clean Top-First Tally Connection, Auto-Detect & Offline XML Panel */}
      <section
        aria-label="Tally connection and auto-detect"
        className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white p-4 transition-colors dark:border-slate-800 dark:bg-slate-900 sm:p-5"
      >
        <div className="flex flex-col items-stretch gap-3 border-b border-slate-100 pb-3.5 dark:border-slate-800 xl:flex-row xl:items-center xl:justify-between">
          <div className="w-full min-w-0 space-y-0.5 xl:flex-1">
            <div className="flex w-full flex-wrap items-center gap-2 xl:w-auto xl:justify-end">
              <Server className="h-4 w-4 shrink-0 text-tiffany-600 dark:text-tiffany-400" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 sm:text-base">
                {hasLoadedData ? 'Tally Connection' : 'Ready to Connect or Open a Tally XML File'}
              </h2>
              {discoveredServers.length > 0 && (
                <span className="rounded-full bg-tiffany-100 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-tiffany-900 dark:bg-tiffany-950 dark:text-tiffany-200">
                  {discoveredServers.length} Tally {discoveredServers.length === 1 ? 'server' : 'servers'} active
                </span>
              )}
            </div>
            {!hasLoadedData && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Open TallyPrime or Tally.ERP 9 with a company loaded and click <strong>Find Running Servers</strong>, or click <strong>Open XML File</strong> to import offline Tally XML data.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              title="Automatically search for Tally and load its ledger list when the app opens"
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <input
                type="checkbox"
                checked={autoFetchEnabled}
                onChange={(e) => onToggleAutoFetch(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-tiffany-600"
              />
              Auto-Fetch
            </label>

            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              disabled={isDiscovering || isSyncing}
              onClick={() => onAutoDiscoverTally(false)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-tiffany-400 px-3 text-xs font-semibold text-slate-950 transition-colors hover:bg-tiffany-300 disabled:opacity-60 whitespace-nowrap"
            >
              <Radar className={`h-3.5 w-3.5 ${isDiscovering ? 'animate-spin' : ''}`} />
              {isDiscovering ? 'Scanning...' : 'Find Running Servers'}
            </motion.button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              disabled={isDiscovering || isSyncing}
              onClick={() => onAutoDiscoverTally(true)}
              title="Sweep local LAN subnet + all running Tally instances"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-600 transition-colors hover:border-tiffany-400 hover:text-tiffany-700 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-tiffany-300 whitespace-nowrap"
            >
              Scan LAN
            </motion.button>

            <input
              ref={xmlUploadRef}
              type="file"
              accept=".xml,text/xml,application/xml"
              onChange={handleXmlFilePick}
              className="hidden"
              aria-label="Import Tally XML file"
            />
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={() => xmlUploadRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:border-amber-400 hover:bg-amber-50/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              Open XML File
            </motion.button>

            {companies.length > 0 && !isImportedDataset && (
              isFullFirmPreloaded ? (
                <div className="inline-flex items-center gap-1.5">
                  <span
                    title="Full firm vouchers are preloaded in local memory — ledger switches, reports, and Excel exports run in 0ms without querying Tally again"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300 whitespace-nowrap"
                  >
                    <Zap className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Firm Preloaded · Instant ({vouchers.length.toLocaleString()})
                  </span>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    disabled={isLoading || isSyncing}
                    onClick={() => (onReloadAllCompanyVouchers ?? onLoadAllCompanyVouchers)()}
                    title="Re-fetch full firm XML month-by-month from Tally"
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-tiffany-400 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    <RefreshCw className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`} />
                    Refresh Firm
                  </motion.button>
                </div>
              ) : (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  disabled={isLoading || isSyncing}
                  onClick={onLoadAllCompanyVouchers}
                  title="Preload full company XML month-by-month so every ledger switch, audit check, and Excel export runs instantly locally"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-60 dark:border-amber-700/80 dark:bg-amber-950/50 dark:text-amber-200 whitespace-nowrap"
                >
                  <Zap className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                  Preload Full Firm Data
                </motion.button>
              )
            )}
          </div>
        </div>

        <form onSubmit={handleConnectSubmit} className="mt-3.5 grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
          {/* Discovered Tally Server Selector */}
          <div className="min-w-0 lg:col-span-4">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="discovered-server-select" className="truncate text-xs font-medium text-slate-700 dark:text-slate-300">
                Tally Server {discoveredServers.length > 1 ? `(${discoveredServers.length} running)` : ''}
              </label>
              <button
                type="button"
                onClick={() => setShowManualHostPort((v) => !v)}
                className="shrink-0 text-[11px] font-medium text-tiffany-700 hover:underline dark:text-tiffany-300"
              >
                {showManualHostPort ? 'Use Auto List' : 'Custom IP / Port'}
              </button>
            </div>
            {discoveredServers.length > 0 && !showManualHostPort ? (
              <SearchableSelect
                id="discovered-server-select"
                ariaLabel="Select Tally Server"
                value={activeServerKey}
                onChange={(val) => {
                  const chosen = discoveredServers.find((s) => `${s.host}:${s.port}` === val);
                  if (chosen) onSelectDiscoveredServer(chosen);
                }}
                searchPlaceholder="Search server or port..."
                className="mt-1"
                options={discoveredServers.map((srv) => ({
                  value: `${srv.host}:${srv.port}`,
                  label: `${srv.host}:${srv.port} (${srv.companies.length} ${srv.companies.length === 1 ? 'company' : 'companies'})`,
                  sublabel: srv.companies.map((c) => c.name).join(', '),
                }))}
              />
            ) : (
              <div className="mt-1 grid grid-cols-3 gap-1.5">
                <input
                  type="text"
                  aria-label="Tally Host"
                  value={tallyHostInput}
                  onChange={(e) => setTallyHostInput(e.target.value)}
                  placeholder="127.0.0.1"
                  className="col-span-2 h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <input
                  type="number"
                  aria-label="Tally Port"
                  min={1024}
                  max={65535}
                  value={tallyPortInput}
                  onChange={(e) => {
                    setTallyPortInput(e.target.value);
                    if (portValidationError) setPortValidationError(null);
                  }}
                  placeholder="2004"
                  className="col-span-1 h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          <div className="min-w-0 lg:col-span-4">
            <label
              htmlFor="first-page-company"
              className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              <span className="inline-flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Company
              </span>
              {companies.length > 0 && (
                <span className="text-[11px] font-medium tabular-nums text-tiffany-700 dark:text-tiffany-300">
                  {companies.length} open
                </span>
              )}
            </label>
            {companies.length > 0 ? (
              <SearchableSelect
                id="first-page-company"
                ariaLabel="Select Tally Company"
                value={selectedCompanyName}
                onChange={onSelectCompany}
                searchPlaceholder="Search company..."
                className="mt-1"
                options={companies.map((c) => ({
                  value: c.name,
                  label: c.name,
                  sublabel: c.gstinOrTin ? `GSTIN: ${c.gstinOrTin}` : undefined,
                }))}
              />
            ) : (
              <input
                id="first-page-company"
                type="text"
                value={preferredCompanyInput}
                onChange={(e) => onChangePreferredCompanyInput(e.target.value)}
                placeholder="Auto-detect open company"
                className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-tiffany-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            )}
          </div>

          <div className="min-w-0 lg:col-span-2">
            <label htmlFor="first-page-timeout" className="block truncate text-xs font-medium text-slate-700 dark:text-slate-300">
              Tally Wait Limit
            </label>
            <SearchableSelect
              id="first-page-timeout"
              ariaLabel="Select Tally Wait Limit"
              value={
                customWaitActive || !PRESET_TIMEOUTS.has(serverSettings.timeoutMs)
                  ? 'custom'
                  : String(serverSettings.timeoutMs)
              }
              onChange={(val) => {
                if (val === 'custom') {
                  setCustomWaitActive(true);
                  return;
                }
                setCustomWaitActive(false);
                onUpdateServerSettings({ ...serverSettings, timeoutMs: Number(val) });
              }}
              searchPlaceholder="Search wait time..."
              className="mt-1"
              options={[
                { value: '60000', label: '1 min (60s)' },
                { value: '120000', label: '2 min (120s)' },
                { value: '180000', label: '3 min (180s)' },
                { value: '300000', label: '5 min (300s)' },
                { value: '600000', label: '10 min (600s)' },
                { value: 'custom', label: 'Custom (sec)...' },
              ]}
            />
          </div>

          <div className="flex items-end lg:col-span-2">
            <motion.button
              type="submit"
              whileTap={{ scale: 0.98 }}
              disabled={isSyncing || isDiscovering}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-tiffany-400 px-3.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-tiffany-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tiffany-500 disabled:opacity-60 whitespace-nowrap"
            >
              {isSyncing ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plug className="h-3.5 w-3.5" />
              )}
              {isSyncing
                ? 'Syncing...'
                : companies.length > 0
                  ? 'Refresh Ledgers'
                  : 'Connect'}
            </motion.button>
          </div>

          {/* Custom Wait Time & Volume Auto-Adjust Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300 sm:col-span-2 lg:col-span-12">
            <div className="flex flex-wrap items-center gap-3">
              {(customWaitActive || !PRESET_TIMEOUTS.has(serverSettings.timeoutMs)) && (
                <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                  <span>Custom Wait (sec):</span>
                  <input
                    type="number"
                    aria-label="Custom Tally Wait Seconds"
                    min={10}
                    max={1800}
                    step={15}
                    value={Math.round(serverSettings.timeoutMs / 1000)}
                    onChange={(e) => {
                      const sec = Math.min(1800, Math.max(10, Number(e.target.value) || 120));
                      onUpdateServerSettings({
                        ...serverSettings,
                        timeoutMs: sec * 1000,
                      });
                    }}
                    className="h-7 w-20 rounded-md border border-slate-300 bg-white px-2 font-mono text-xs tabular-nums text-slate-900 focus:border-tiffany-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <span className="text-slate-500 dark:text-slate-400">
                    ({formatWaitSeconds(Math.round(serverSettings.timeoutMs / 1000))}, max 1800s)
                  </span>
                </label>
              )}

              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={serverSettings.autoAdjustTimeout !== false}
                  onChange={(e) =>
                    onUpdateServerSettings({
                      ...serverSettings,
                      autoAdjustTimeout: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded accent-tiffany-600"
                />
                <span>Auto-Adjust Wait Limit for Data Volume</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-tiffany-800 dark:text-tiffany-300">
              <span>
                Effective max wait: <strong>{formatWaitSeconds(effectiveWaitSec)}</strong>
                {ledgers.length > 0 && serverSettings.autoAdjustTimeout !== false
                  ? ` (scaled for ${ledgers.length.toLocaleString()} ledgers)`
                  : ' (manual)'}
              </span>
            </div>
          </div>
        </form>

        {portValidationError && (
          <p role="alert" className="mt-2.5 text-xs font-medium text-red-600 dark:text-red-400">
            {portValidationError}
          </p>
        )}

        <AnimatePresence>
          {(importProgress?.active || syncStatusMessage) && (
            <motion.div
              key="sync-patience-banner"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="mt-3.5 space-y-2 rounded-lg border border-tiffany-300 bg-tiffany-50/80 px-3.5 py-3 text-xs text-slate-900 dark:border-tiffany-800 dark:bg-tiffany-950/50 dark:text-tiffany-100"
            >
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex min-w-0 items-center gap-2 font-semibold">
                  <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-tiffany-700 dark:text-tiffany-300" />
                  <span className="truncate">
                    {importProgress?.stage || 'Importing / Syncing Tally Data...'}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-tiffany-800 dark:text-tiffany-300">
                  {importProgress?.percent !== null && importProgress?.percent !== undefined
                    ? `${importProgress.percent}%`
                    : `${importProgress?.elapsedSec ?? 0}s elapsed`}
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={
                  importProgress?.percent !== null && importProgress?.percent !== undefined
                    ? importProgress.percent
                    : undefined
                }
                aria-label="Import and sync progress"
                className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
              >
                <div
                  className={`h-full rounded-full bg-tiffany-500 transition-all duration-200 ${
                    importProgress?.percent === null || importProgress?.percent === undefined
                      ? 'w-2/5 animate-pulse'
                      : ''
                  }`}
                  style={
                    importProgress?.percent !== null && importProgress?.percent !== undefined
                      ? { width: `${Math.max(4, Math.min(100, importProgress.percent))}%` }
                      : undefined
                  }
                />
              </div>
              <p className="text-[11px] leading-relaxed text-slate-700 dark:text-tiffany-200">
                {importProgress?.detail || syncStatusMessage}
              </p>
            </motion.div>
          )}

          {importWarnings.length > 0 && (
            <motion.div
              key="import-warnings-banner"
              role="status"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="mt-3.5 flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-100"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="font-semibold">
                  Import / Sync Warning ({importWarnings.length})
                </div>
                <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed">
                  {importWarnings.map((warn, i) => (
                    <li key={i}>{warn}</li>
                  ))}
                </ul>
              </div>
              {onDismissImportWarnings && (
                <button
                  type="button"
                  onClick={onDismissImportWarnings}
                  aria-label="Dismiss warnings"
                  className="rounded p-0.5 text-amber-700 hover:bg-amber-200/60 dark:text-amber-300 dark:hover:bg-amber-900/50"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </motion.div>
          )}

          {bridgeHealth && !connectionError && !syncStatusMessage && !importProgress?.active && (
            <motion.div
              key="bridge-health-banner"
              role="status"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className={`mt-3.5 flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
                bridgeHealth.bridgeReachable && bridgeHealth.tallyReachable
                  ? 'border-tiffany-300 bg-tiffany-50/70 text-slate-900 dark:border-tiffany-800/70 dark:bg-tiffany-950/40 dark:text-tiffany-100'
                  : bridgeHealth.bridgeReachable
                    ? 'border-amber-200 bg-amber-50/70 text-slate-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100'
                    : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
              }`}
            >
              {bridgeHealth.bridgeReachable && bridgeHealth.tallyReachable ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-tiffany-700 dark:text-tiffany-300" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              )}
              <div className="min-w-0 flex-1">
                <span className="font-semibold">Status ({bridgeHealth.checkedAt}): </span>
                <span>{bridgeHealth.message}</span>
              </div>
            </motion.div>
          )}

          {connectionError && (
            <motion.div
              key="conn-error"
              role="alert"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="mt-3.5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="font-semibold">Tally / Import Error</div>
                <p className="leading-relaxed break-words">{connectionError}</p>
              </div>
              {onClearConnectionError && (
                <button
                  type="button"
                  onClick={onClearConnectionError}
                  aria-label="Dismiss error"
                  className="rounded p-0.5 text-red-600 hover:bg-red-200/60 dark:text-red-300 dark:hover:bg-red-900/50"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </motion.div>
          )}

          {!connectionError && lastSyncSummary && !syncStatusMessage && !importProgress?.active && (
            <motion.div
              key="sync-summary"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className="mt-3.5 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-slate-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{lastSyncSummary}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {/* Step Guide (shown once data is connected so the main connection box stays cleanly at the top) */}
      {hasLoadedData && (
        <div
          aria-label="Quick workflow guide"
          className="grid min-w-0 max-w-full gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-3"
        >
          {[
            {
              num: '1',
              title: 'Connect Tally or XML',
              desc: step1Done ? 'Company connected' : 'Find Tally or open XML',
              done: step1Done,
            },
            {
              num: '2',
              title: 'Pick a Ledger',
              desc: step2Done
                ? selectedLedger
                  ? selectedLedger.name
                  : 'All Loaded Entries'
                : 'Search account on left',
              done: step2Done,
            },
            {
              num: '3',
              title: 'Review & Export Excel',
              desc: 'Adjust filters & export .xlsx',
              done: step2Done && totalRowCount > 0,
            },
          ].map((step) => (
            <div
              key={step.num}
              className={`flex min-w-0 items-center justify-center gap-2.5 rounded-lg px-3 py-2 text-center sm:justify-start sm:text-left ${
                step.done
                  ? 'bg-tiffany-50/70 dark:bg-tiffany-950/35'
                  : 'bg-slate-50/80 dark:bg-slate-800/40'
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  step.done
                    ? 'bg-tiffany-400 text-slate-950'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                }`}
              >
                {step.num}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {step.title}
                </div>
                <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {step.desc}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      {hasLoadedData && (
        /* Side-by-Side Split on xl+ (1280px+); clean stack on mobile/tablet/1024px low-end laptop */
        <div className="grid min-w-0 max-w-full gap-5 xl:grid-cols-[310px_minmax(0,1fr)] 2xl:grid-cols-[330px_minmax(0,1fr)]">
          {/* LEFT: Fixed / Sticky Searchable Ledger Directory */}
          <aside
            aria-label="Synced Ledgers Directory"
            className="flex min-w-0 max-w-full flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 xl:sticky xl:top-0 xl:max-h-[calc(100vh-5.5rem)]"
          >
            <div className="border-b border-slate-200 p-3.5 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Database className="h-4 w-4 shrink-0 text-tiffany-600 dark:text-tiffany-400" />
                    <h3 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Select Ledger ({(hideEmptyLedgers ? activePeriodLedgerCount : ledgers.length).toLocaleString()})
                    </h3>
                  </div>
                  {emptyLedgersCount > 0 && (
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {hideEmptyLedgers
                        ? `${emptyLedgersCount.toLocaleString()} filtered out (no txns, 0 opn/cls bal)`
                        : `${emptyLedgersCount.toLocaleString()} have 0 txns & 0 opn/cls bal`}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onOpenBatchExport}
                  title="Batch export multiple ledgers"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-amber-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Layers className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                  Batch Export
                </button>
              </div>

              <div className="relative mt-2.5">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  aria-label="Search ledgers"
                  placeholder="Search ledger name, group, GSTIN..."
                  value={ledgerDirSearch}
                  onChange={(e) => {
                    setLedgerDirSearch(e.target.value);
                    setDirVisibleLimit(80);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-tiffany-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>

              <div className="mt-2 flex items-center gap-2">
                <SearchableSelect
                  ariaLabel="Filter ledgers by group"
                  value={ledgerGroupFilter}
                  onChange={(val) => {
                    setLedgerGroupFilter(val);
                    setDirVisibleLimit(80);
                  }}
                  searchPlaceholder="Search ledger group..."
                  className="min-w-0 flex-1"
                  buttonClassName="h-8 px-2.5 text-xs"
                  options={ledgerGroups.map((g) => ({
                    value: g,
                    label: g === 'All' ? 'All Groups' : g,
                  }))}
                />
                <button
                  type="button"
                  onClick={() => setHideEmptyLedgers((p) => !p)}
                  title="Hide ledgers with zero opening, zero closing balance, and no transactions in this period"
                  className={`h-8 shrink-0 rounded-lg border px-2 text-xs font-medium transition-colors ${
                    hideEmptyLedgers
                      ? 'border-tiffany-500 bg-tiffany-50 text-tiffany-900 dark:bg-tiffany-950/60 dark:text-tiffany-200'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  Active Only
                </button>
                <button
                  type="button"
                  onClick={() => setShowOnlyLoadedLedgers((p) => !p)}
                  className={`h-8 shrink-0 rounded-lg border px-2 text-xs font-medium transition-colors ${
                    showOnlyLoadedLedgers
                      ? 'border-tiffany-500 bg-tiffany-50 text-tiffany-900 dark:bg-tiffany-950/60 dark:text-tiffany-200'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  Loaded ({loadedLedgerNames.size})
                </button>
              </div>

              {/* All Ledgers / Full Day Book Action */}
              <div className="mt-2.5 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectLedger(ALL_LEDGERS_VALUE)}
                  className={`min-w-0 flex-1 truncate rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                    isAllLedgers
                      ? 'border-tiffany-500 bg-tiffany-400 font-semibold text-slate-950'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  All Loaded Entries ({vouchers.length.toLocaleString()})
                </button>
                {!isImportedDataset && (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() =>
                      isFullFirmPreloaded && onReloadAllCompanyVouchers
                        ? onReloadAllCompanyVouchers()
                        : onLoadAllCompanyVouchers()
                    }
                    title="Preload all company transactions month-by-month from Tally for instant local switching & Excel export"
                    className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-50 ${
                      isFullFirmPreloaded
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300'
                    }`}
                  >
                    {isFullFirmPreloaded ? 'Preloaded ✓' : 'Preload Firm'}
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Ledger Results */}
            <div className="max-h-[340px] flex-1 divide-y divide-slate-100 overflow-y-auto overflow-x-hidden dark:divide-slate-800 xl:max-h-none">
              {visibleDirectoryLedgers.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  No ledgers match &ldquo;{ledgerDirSearch}&rdquo;.
                </div>
              ) : (
                visibleDirectoryLedgers.map((l) => {
                  const isSelected = !isAllLedgers && l.name === selectedLedger?.name;
                  const lowerName = l.name.trim().toLowerCase();
                  const periodAct = periodActivityIndex.get(lowerName);
                  const txnCount = periodAct?.periodVoucherCount ?? 0;
                  const isCached = loadedLedgerNames.has(lowerName) || (voucherCountsByLedger.get(lowerName) ?? 0) > 0;
                  const displayBal =
                    periodAct !== undefined
                      ? periodAct.closingBalance
                      : l.closingBalance !== undefined
                        ? l.closingBalance
                        : l.openingBalance;
                  return (
                    <button
                      key={l.name}
                      type="button"
                      onClick={() => onSelectLedger(l.name)}
                      className={`flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'bg-tiffany-50/90 ring-1 ring-inset ring-tiffany-400 dark:bg-tiffany-950/50'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {l.name}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="truncate">{l.parentGroup}</span>
                          {l.gstinOrTin && (
                            <>
                              <span>·</span>
                              <span className="tabular-nums">{l.gstinOrTin}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="text-[11px] font-medium tabular-nums text-slate-700 dark:text-slate-300">
                          {formatBalanceWithDrCr(displayBal)}
                        </div>
                        {(txnCount > 0 || isCached) && (
                          <span className="mt-0.5 inline-block rounded bg-tiffany-100 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-tiffany-800 dark:bg-tiffany-900/60 dark:text-tiffany-200">
                            {txnCount > 0 ? `${txnCount} vch` : 'Loaded'}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}

              {filteredDirectoryLedgers.length > visibleDirectoryLedgers.length && (
                <div className="p-3 text-center">
                  <button
                    type="button"
                    onClick={() => setDirVisibleLimit((n) => n + 100)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Show more ({filteredDirectoryLedgers.length - visibleDirectoryLedgers.length} remaining)
                  </button>
                </div>
              )}
            </div>
          </aside>

          {/* RIGHT: Ledger Viewer, Period & Adjustments, and Excel Export */}
          <div className="min-w-0 max-w-full space-y-4 overflow-x-clip">
            {/* Ledger Header & Period Selector */}
            <section
              aria-label="Ledger selection and filters"
              className="min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div className="min-w-[220px] flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-medium text-tiffany-700 dark:text-tiffany-300">
                      {selectedCompany?.name}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {isImportedDataset ? 'Imported XML' : `Tally :${serverSettings.tallyPort}`}
                    </span>
                    {selectedCompany?.gstinOrTin && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums text-amber-700 dark:text-amber-400">
                          {selectedCompany.gstinOrTin}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 sm:text-lg">
                      {selectedLedger ? selectedLedger.name : 'All Loaded Entries'}
                    </h2>
                    {selectedLedger && !isImportedDataset && (
                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => onSelectLedger(selectedLedger.name, true)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <RefreshCw className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`} />
                        Refresh Ledger
                      </button>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>{selectedLedger ? selectedLedger.parentGroup : `${ledgers.length.toLocaleString()} synced ledgers`}</span>
                    {selectedLedger?.gstinOrTin && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{selectedLedger.gstinOrTin}</span>
                      </>
                    )}
                  </div>
                </div>

                {/* Standard vs Columnar Switch */}
                <div
                  role="tablist"
                  aria-label="Ledger format mode"
                  className="inline-flex max-w-full flex-wrap rounded-lg bg-slate-100 p-1 dark:bg-slate-800 shrink-0"
                >
                  {(
                    [
                      { id: 'normal', label: 'Standard Ledger', icon: FileText },
                      { id: 'columnar', label: 'Columnar Register', icon: Columns3 },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    const active = viewMode === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => onChangeViewMode(tab.id)}
                        className={`relative inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'text-slate-950'
                            : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="ledger-view-mode-bg"
                            transition={{ duration: 0.18, ease: 'easeOut' }}
                            className="absolute inset-0 rounded-md bg-tiffany-400 shadow-xs"
                          />
                        )}
                        <Icon className="relative z-10 h-3.5 w-3.5" />
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-12">
                <div className="min-w-0 xl:col-span-3">
                  <label htmlFor="from-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    From Date (dd-mm-yyyy)
                  </label>
                  <DdMmYyyyDateInput
                    id="from-date"
                    ariaLabel="From Date"
                    value={fromDate}
                    onChange={onChangeFromDate}
                    className="mt-1"
                  />
                </div>

                <div className="min-w-0 xl:col-span-3">
                  <label htmlFor="to-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    To Date (dd-mm-yyyy)
                  </label>
                  <DdMmYyyyDateInput
                    id="to-date"
                    ariaLabel="To Date"
                    value={toDate}
                    onChange={onChangeToDate}
                    className="mt-1"
                  />
                </div>

                <div className="min-w-0 sm:col-span-2 xl:col-span-6">
                  <div className="flex items-center justify-between gap-2">
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Quick Period
                    </span>
                    <span className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                      Auto-set to full year · Enter custom dates anytime
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5 sm:grid sm:grid-cols-5">
                    {periodPresets.map((preset) => {
                      const active = fromDate === preset.from && toDate === preset.to;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          title={preset.title}
                          onClick={() => {
                            onChangeFromDate(preset.from);
                            onChangeToDate(preset.to);
                          }}
                          className={`h-9 rounded-md border px-2 text-center text-xs font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'border-tiffany-500 bg-tiffany-50 text-tiffany-900 dark:border-amber-400 dark:bg-tiffany-950/60 dark:text-amber-300'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* KPI Summary Strip */}
            {viewMode === 'normal' && normalReport && (
              <section
                aria-label="Ledger summary"
                className="grid min-w-0 max-w-full grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 text-center dark:border-slate-800 dark:bg-slate-800 sm:grid-cols-4"
              >
                {normalReport.ledger ? (
                  <>
                    <div className="min-w-0 bg-white px-3 py-3 dark:bg-slate-900 sm:px-4 sm:py-3.5">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Opening Balance {adjustments.openingBalanceOverride !== null ? '(Adjusted)' : ''}
                      </div>
                      <div className="mt-1 whitespace-nowrap font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                        ₹ {formatBalanceWithDrCr(normalReport.openingBalance)}
                      </div>
                    </div>
                    <div className="min-w-0 bg-white px-3 py-3 dark:bg-slate-900 sm:px-4 sm:py-3.5">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Transactions</div>
                      <div className="mt-1 whitespace-nowrap font-display text-sm font-semibold tabular-nums text-tiffany-700 dark:text-tiffany-300 sm:text-base">
                        {normalReport.voucherCount.toLocaleString()} Vch ({normalReport.rows.length.toLocaleString()})
                      </div>
                    </div>
                    <div className="min-w-0 bg-white px-3 py-3 dark:bg-slate-900 sm:px-4 sm:py-3.5">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Total Dr / Cr</div>
                      <div className="mt-1 font-display text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-sm">
                        {formatIndianCurrency(normalReport.ledgerTotalDebit, true)} / {formatIndianCurrency(normalReport.ledgerTotalCredit, true)}
                      </div>
                    </div>
                    <div className="min-w-0 bg-white px-3 py-3 dark:bg-slate-900 sm:px-4 sm:py-3.5">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Closing Balance</div>
                      <div className="mt-1 whitespace-nowrap font-display text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400 sm:text-base">
                        ₹ {formatBalanceWithDrCr(normalReport.closingBalance)}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="min-w-0 bg-white px-4 py-3.5 dark:bg-slate-900">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Vouchers</div>
                      <div className="mt-1 font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                        {normalReport.voucherCount.toLocaleString()}
                      </div>
                    </div>
                    <div className="min-w-0 bg-white px-4 py-3.5 dark:bg-slate-900">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Transactions</div>
                      <div className="mt-1 font-display text-sm font-semibold tabular-nums text-tiffany-700 dark:text-tiffany-300 sm:text-base">
                        {normalReport.rows.length.toLocaleString()} Lines
                      </div>
                    </div>
                    <div className="min-w-0 bg-white px-4 py-3.5 dark:bg-slate-900">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Total Debits</div>
                      <div className="mt-1 font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                        ₹ {formatIndianCurrency(normalReport.totalDebit, true)}
                      </div>
                    </div>
                    <div className="min-w-0 bg-white px-4 py-3.5 dark:bg-slate-900">
                      <div className="text-xs text-slate-500 dark:text-slate-400">Total Credits</div>
                      <div className="mt-1 font-display text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400 sm:text-base">
                        ₹ {formatIndianCurrency(normalReport.totalCredit, true)}
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}

            {viewMode === 'columnar' && columnarReport && (
              <section
                aria-label="Columnar register totals summary"
                className="grid min-w-0 max-w-full grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 text-center dark:border-slate-800 dark:bg-slate-800 sm:grid-cols-4"
              >
                <div className="min-w-0 bg-white px-4 py-3.5 dark:bg-slate-900">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Gross Total</div>
                  <div className="mt-1 font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                    ₹ {formatIndianCurrency(columnarReport.totals.grossTotal, true)}
                  </div>
                </div>
                <div className="min-w-0 bg-white px-4 py-3.5 dark:bg-slate-900">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Contra Ledger Heads</div>
                  <div className="mt-1 font-display text-sm font-semibold tabular-nums text-tiffany-700 dark:text-tiffany-300 sm:text-base">
                    {columnarReport.dynamicLedgerNames.length} Ledgers
                  </div>
                </div>
                <div className="min-w-0 bg-white px-4 py-3.5 dark:bg-slate-900">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Total GST / VAT Taxes</div>
                  <div className="mt-1 font-display text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400 sm:text-base">
                    ₹ {formatIndianCurrency(totalTaxesColumnar, true)}
                  </div>
                </div>
                <div className="min-w-0 bg-white px-4 py-3.5 dark:bg-slate-900">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Register Rows</div>
                  <div className="mt-1 font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                    {columnarReport.rows.length} Vouchers
                  </div>
                </div>
              </section>
            )}

            {/* Search, Voucher Type Filter, Adjustments Drawer & Export Actions Toolbar */}
            <div className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <div className="relative w-full min-w-[180px] sm:w-52">
                    <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      aria-label="Search vouchers by party, voucher number, reference, or narration"
                      placeholder="Search vouchers..."
                      value={searchQuery}
                      onChange={(e) => onChangeSearchQuery(e.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-tiffany-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>

                  <SearchableSelect
                    ariaLabel="Filter by voucher type"
                    value={voucherTypeFilter}
                    onChange={onChangeVoucherTypeFilter}
                    searchPlaceholder="Search voucher type..."
                    className="w-40 max-w-full"
                    options={availableVoucherTypes.map((vt) => ({
                      value: vt,
                      label: vt === 'All' ? 'All Vouchers' : vt,
                    }))}
                  />

                  <button
                    type="button"
                    onClick={() => setAdjustPanelOpen((p) => !p)}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      adjustPanelOpen || activeAdjustmentCount > 0 || showAuditIds
                        ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    Adjust / Filter {activeAdjustmentCount > 0 ? `(${activeAdjustmentCount})` : ''}
                  </button>

                  {viewMode === 'columnar' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div
                        role="group"
                        aria-label="Columnar Report Mode"
                        className="inline-flex max-w-full flex-wrap rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800"
                      >
                        {(
                          [
                            { id: 'grouped', label: 'Grouped' },
                            { id: 'auto', label: 'F8 Auto' },
                            { id: 'single_col', label: 'One Col' },
                            { id: 'ledger', label: 'Focus Ledger' },
                          ] as const
                        ).map((m) => {
                          const active = columnarConfig.columnarMode === m.id;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => handleSetColumnarMode(m.id)}
                              className={`relative rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                                active
                                  ? 'text-slate-950 font-semibold'
                                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                              }`}
                            >
                              {active && (
                                <motion.span
                                  layoutId="columnar-mode-pill"
                                  transition={{ duration: 0.16, ease: 'easeOut' }}
                                  className="absolute inset-0 rounded-md bg-tiffany-300 dark:bg-tiffany-400"
                                />
                              )}
                              <span className="relative z-10">{m.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={onOpenColumnarConfig}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-tiffany-700 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-tiffany-300"
                      >
                        F8 Columns
                      </button>
                    </div>
                  )}

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        onChangeSearchQuery('');
                        onChangeVoucherTypeFilter('All');
                      }}
                      className="text-xs font-medium text-tiffany-700 hover:text-tiffany-800 dark:text-amber-400 whitespace-nowrap"
                    >
                      Clear filters
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {viewMode === 'columnar' && (
                    <button
                      type="button"
                      onClick={onOpenColumnarConfig}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 hover:border-amber-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                      Columns ({resolvedColumnarCols.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onExportCurrent('xlsx')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-tiffany-400 px-3 text-xs font-semibold text-slate-950 hover:bg-tiffany-300 whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Export Excel
                  </button>
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => onExportDaybook('xlsx')}
                    title="Export full company Daybook (all vouchers + flattened lines) to Excel"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-400/70 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-950/70 whitespace-nowrap"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Export Daybook (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={() => onExportCurrent('csv')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => onExportCurrent('xml')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
                  >
                    <FileCode2 className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    XML
                  </button>
                  <button
                    type="button"
                    onClick={() => onExportCurrent('json')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
                  >
                    <FileJson className="h-3.5 w-3.5" />
                    JSON
                  </button>
                </div>
              </div>

              {/* Collapsible In-App Adjustments & Display Options Panel */}
              <AnimatePresence>
                {adjustPanelOpen && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/40"
                  >
                    <div className="space-y-4 p-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            Adjustments, Filters &amp; Display Options
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Changes here update both the table preview below and your Excel/CSV export without altering Tally.
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            <input
                              type="checkbox"
                              checked={showAuditIds}
                              onChange={(e) => setShowAuditIds(e.target.checked)}
                              className="h-3.5 w-3.5 rounded border-slate-300 accent-tiffany-500"
                            />
                            Show Audit IDs (Entry ID / Line)
                          </label>
                          {activeAdjustmentCount > 0 && (
                            <button
                              type="button"
                              onClick={() => onChangeAdjustments(DEFAULT_ADJUSTMENT_STATE)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reset All
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <label className="block font-medium text-slate-700 dark:text-slate-300">
                            Debit / Credit Filter
                          </label>
                          <SearchableSelect
                            ariaLabel="Debit or Credit Filter"
                            value={adjustments.drCrFilter}
                            onChange={(val) =>
                              onChangeAdjustments({
                                ...adjustments,
                                drCrFilter: val as 'all' | 'Dr' | 'Cr',
                              })
                            }
                            searchPlaceholder="Search filter..."
                            className="mt-1"
                            options={[
                              { value: 'all', label: 'All Entries (Dr & Cr)' },
                              { value: 'Dr', label: 'Debit Entries Only' },
                              { value: 'Cr', label: 'Credit Entries Only' },
                            ]}
                          />
                        </div>

                        <div>
                          <label className="block font-medium text-slate-700 dark:text-slate-300">
                            Minimum Amount (₹)
                          </label>
                          <input
                            type="number"
                            min={0}
                            placeholder="No minimum"
                            value={adjustments.minAmount ?? ''}
                            onChange={(e) => {
                              const v = e.target.value.trim();
                              onChangeAdjustments({
                                ...adjustments,
                                minAmount: v === '' ? null : Math.max(0, Number(v) || 0),
                              });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 tabular-nums dark:border-slate-700 dark:bg-slate-800"
                          />
                        </div>

                        <div>
                          <label className="block font-medium text-slate-700 dark:text-slate-300">
                            Sort Order
                          </label>
                          <SearchableSelect
                            ariaLabel="Sort Order"
                            value={adjustments.sortOrder}
                            onChange={(val) =>
                              onChangeAdjustments({
                                ...adjustments,
                                sortOrder: val as 'asc' | 'desc',
                              })
                            }
                            searchPlaceholder="Search sort order..."
                            className="mt-1"
                            options={[
                              { value: 'asc', label: 'Date: Oldest First' },
                              { value: 'desc', label: 'Date: Newest First' },
                            ]}
                          />
                        </div>

                        <div>
                          <label className="block font-medium text-slate-700 dark:text-slate-300">
                            Opening Balance Override (+Dr / -Cr)
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            placeholder="Use Tally opening bal"
                            value={adjustments.openingBalanceOverride ?? ''}
                            onChange={(e) => {
                              const v = e.target.value.trim();
                              onChangeAdjustments({
                                ...adjustments,
                                openingBalanceOverride: v === '' ? null : Number(v),
                              });
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 tabular-nums dark:border-slate-700 dark:bg-slate-800"
                          />
                        </div>
                      </div>

                      {selectedLedger && (
                        <form
                          onSubmit={handleAddManualAdjustment}
                          className="grid gap-2 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-12"
                        >
                          <div className="sm:col-span-12 font-medium text-slate-700 dark:text-slate-300">
                            Add Manual Adjustment Entry for {selectedLedger.name}
                          </div>
                          <DdMmYyyyDateInput
                            ariaLabel="Manual adjustment date"
                            value={newAdjDate}
                            onChange={setNewAdjDate}
                            className="sm:col-span-2"
                          />
                          <input
                            type="text"
                            placeholder="Particulars / Contra Ledger"
                            value={newAdjParticulars}
                            onChange={(e) => setNewAdjParticulars(e.target.value)}
                            className="sm:col-span-3 h-8 rounded border border-slate-300 px-2 dark:border-slate-700 dark:bg-slate-800"
                          />
                          <SearchableSelect
                            ariaLabel="Manual Entry Dr or Cr"
                            value={newAdjDrCr}
                            onChange={(val) => setNewAdjDrCr(val as 'Dr' | 'Cr')}
                            searchPlaceholder="Dr / Cr..."
                            className="sm:col-span-2"
                            buttonClassName="h-8 px-2"
                            options={[
                              { value: 'Dr', label: 'Dr' },
                              { value: 'Cr', label: 'Cr' },
                            ]}
                          />
                          <input
                            type="number"
                            step="0.01"
                            min={0.01}
                            placeholder="Amount"
                            value={newAdjAmount}
                            onChange={(e) => setNewAdjAmount(e.target.value)}
                            className="sm:col-span-2 h-8 rounded border border-slate-300 px-2 tabular-nums dark:border-slate-700 dark:bg-slate-800"
                          />
                          <input
                            type="text"
                            placeholder="Narration / reason"
                            value={newAdjNarration}
                            onChange={(e) => setNewAdjNarration(e.target.value)}
                            className="sm:col-span-2 h-8 rounded border border-slate-300 px-2 dark:border-slate-700 dark:bg-slate-800"
                          />
                          <button
                            type="submit"
                            className="sm:col-span-1 inline-flex h-8 items-center justify-center gap-1 rounded bg-tiffany-400 px-2.5 font-semibold text-slate-950 hover:bg-tiffany-300"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add
                          </button>
                        </form>
                      )}

                      {(adjustments.manualAdjustments.length > 0 ||
                        adjustments.excludedVoucherIds.length > 0) && (
                        <div className="flex flex-wrap items-center gap-2">
                          {adjustments.manualAdjustments.map((m) => (
                            <span
                              key={m.id}
                              className="inline-flex items-center gap-1.5 rounded-full border border-tiffany-300 bg-tiffany-50 px-2.5 py-1 text-[11px] font-medium text-tiffany-900 dark:border-tiffany-700 dark:bg-tiffany-950/60 dark:text-tiffany-200"
                            >
                              {m.voucherNumber}: {m.particulars} ({formatBalanceWithDrCr(m.signedAmount)})
                              <button
                                type="button"
                                onClick={() => removeManualAdjustment(m.id)}
                                aria-label="Remove adjustment"
                              >
                                <Trash2 className="h-3 w-3 text-red-600" />
                              </button>
                            </span>
                          ))}
                          {adjustments.excludedVoucherIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                onChangeAdjustments({ ...adjustments, excludedVoucherIds: [] })
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
                            >
                              <EyeOff className="h-3 w-3" />
                              {adjustments.excludedVoucherIds.length} hidden voucher(s) — Click to restore
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Main Data Table (Only this wrapper scrolls sideways) */}
              {isLoading ? (
                <div className="divide-y divide-slate-100 p-4 dark:divide-slate-800" aria-busy="true" aria-label="Loading ledger rows">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className="flex items-center justify-between gap-4 py-3">
                      <div className="h-3.5 w-24 rounded bg-slate-100 dark:bg-slate-800" />
                      <div className="h-3.5 flex-1 rounded bg-slate-100 dark:bg-slate-800" />
                      <div className="h-3.5 w-24 rounded bg-slate-100 dark:bg-slate-800" />
                      <div className="h-3.5 w-24 rounded bg-slate-100 dark:bg-slate-800" />
                    </div>
                  ))}
                </div>
              ) : viewMode === 'normal' && normalReport ? (
                <div className="w-full max-w-full overflow-x-auto">
                  <table className="w-full min-w-[1180px] border-collapse text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                        <th className="w-12 px-2.5 py-3 text-center font-semibold" title="Hide row before Excel export">
                          Hide
                        </th>
                        {showAuditIds && (
                          <>
                            <th className="min-w-[140px] px-3.5 py-3 font-semibold whitespace-nowrap">Entry ID</th>
                            <th className="min-w-[65px] px-3 py-3 text-right font-semibold whitespace-nowrap">Line</th>
                          </>
                        )}
                        <th className="min-w-[110px] px-3.5 py-3 font-semibold whitespace-nowrap">Date</th>
                        <th className="min-w-[220px] px-3.5 py-3 font-semibold whitespace-nowrap">Particulars / Ledger</th>
                        <th className="min-w-[130px] px-3.5 py-3 font-semibold whitespace-nowrap">Vch Type</th>
                        <th className="min-w-[110px] px-3.5 py-3 font-semibold whitespace-nowrap">Vch No.</th>
                        <th className="min-w-[110px] px-3.5 py-3 font-semibold whitespace-nowrap">Ref No.</th>
                        {showAuditIds && (
                          <th className="min-w-[130px] px-3.5 py-3 text-right font-semibold whitespace-nowrap">Signed Amt</th>
                        )}
                        <th className="min-w-[130px] px-3.5 py-3 text-right font-semibold whitespace-nowrap">Debit</th>
                        <th className="min-w-[130px] px-3.5 py-3 text-right font-semibold whitespace-nowrap">Credit</th>
                        <th className="min-w-[75px] px-3 py-3 text-center font-semibold whitespace-nowrap">Dr/Cr</th>
                        <th className="min-w-[160px] px-3.5 py-3 font-semibold whitespace-nowrap">Group</th>
                        <th className="min-w-[280px] px-3.5 py-3 font-semibold whitespace-nowrap">Narration</th>
                        <th className="w-10 px-2.5 py-3">
                          <span className="sr-only">Inspect voucher</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pagedNormalRows.length === 0 ? (
                        <tr>
                          <td colSpan={showAuditIds ? 15 : 12} className="px-4 py-10 text-center">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              {vouchers.length === 0 && !isImportedDataset
                                ? 'Ledgers synced! Choose any ledger on the left to view its transactions.'
                                : 'No transactions match the selected dates or filters'}
                            </p>
                            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                              {vouchers.length === 0 && !isImportedDataset
                                ? 'Loading one ledger at a time keeps Tally responsive. Use "Fetch All" only when you need the whole company at once.'
                                : 'Adjust the From/To dates above or clear active filters.'}
                            </p>
                            {hasActiveFilters && (
                              <button
                                type="button"
                                onClick={() => {
                                  onChangeSearchQuery('');
                                  onChangeVoucherTypeFilter('All');
                                }}
                                className="mt-3 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                              >
                                Clear Filters
                              </button>
                            )}
                          </td>
                        </tr>
                      ) : (
                        pagedNormalRows.map((row) => (
                          <tr
                            key={row.lineKey}
                            className={`group transition-colors hover:bg-tiffany-50/40 dark:hover:bg-slate-800/60 ${
                              row.isSelectedLedger
                                ? 'bg-tiffany-50/35 dark:bg-tiffany-950/25'
                                : ''
                            }`}
                          >
                            <td className="px-2 py-2.5 text-center align-top">
                              <button
                                type="button"
                                onClick={() => toggleExcludeVoucher(row.voucherId)}
                                title="Hide this voucher from preview & Excel export"
                                className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                              >
                                <EyeOff className="h-3.5 w-3.5" />
                              </button>
                            </td>
                            {showAuditIds && (
                              <>
                                <td className="px-3 py-2.5 align-top text-xs tabular-nums text-tiffany-800 dark:text-tiffany-300 whitespace-nowrap">
                                  {row.entryId}
                                </td>
                                <td className="px-2.5 py-2.5 align-top text-right tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {row.lineNumber}
                                </td>
                              </>
                            )}
                            <td className="px-3.5 py-2.5 align-top tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {formatTallyDate(row.date)}
                            </td>
                            <td className="px-3.5 py-2.5 align-top font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {row.ledgerName}
                            </td>
                            <td className="px-3.5 py-2.5 align-top text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {row.voucherType}
                            </td>
                            <td className="px-3.5 py-2.5 align-top tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                              {row.voucherNumber}
                            </td>
                            <td className="px-3.5 py-2.5 align-top tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {row.referenceNumber}
                            </td>
                            {showAuditIds && (
                              <td className="px-3.5 py-2.5 align-top text-right tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {formatSignedIndianCurrency(row.signedAmount)}
                              </td>
                            )}
                            <td className="px-3.5 py-2.5 align-top text-right font-medium tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {formatIndianCurrency(row.debit, true)}
                            </td>
                            <td className="px-3.5 py-2.5 align-top text-right font-medium tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {formatIndianCurrency(row.credit, true)}
                            </td>
                            <td className="px-3 py-2.5 text-center align-top font-semibold whitespace-nowrap">
                              <span
                                className={
                                  row.drCr === 'Dr'
                                    ? 'text-tiffany-700 dark:text-tiffany-300'
                                    : 'text-amber-700 dark:text-amber-400'
                                }
                              >
                                {row.drCr}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 align-top text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {row.ledgerGroup}
                            </td>
                            <td className="min-w-[280px] max-w-[380px] px-3.5 py-2.5 align-top leading-relaxed text-slate-600 dark:text-slate-300" title={row.narration}>
                              {row.narration}
                            </td>
                            <td className="px-2 py-2 align-top text-right">
                              <button
                                type="button"
                                onClick={() => setInspectedVoucher(row.voucher)}
                                aria-label={`Inspect voucher ${row.voucherNumber}`}
                                className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-900 dark:hover:bg-slate-700 dark:hover:text-white"
                              >
                                <ChevronRight className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {normalReport.rows.length > 0 && (
                      <tfoot className="border-t-2 border-slate-200 bg-tiffany-50/70 font-semibold text-tiffany-950 dark:border-slate-700 dark:bg-tiffany-950/50 dark:text-amber-300">
                        <tr>
                          <td colSpan={showAuditIds ? 6 : 4} className="px-3 py-2.5 whitespace-nowrap">
                            Period Totals ({normalReport.voucherCount.toLocaleString()} vouchers · {normalReport.rows.length.toLocaleString()} lines)
                          </td>
                          <td colSpan={showAuditIds ? 3 : 2} className="px-3 py-2.5 text-right text-xs font-normal text-slate-600 dark:text-slate-300">
                            Excel/CSV exports all {normalReport.rows.length.toLocaleString()} adjusted entries
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                            {formatIndianCurrency(normalReport.totalDebit, true)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap">
                            {formatIndianCurrency(normalReport.totalCredit, true)}
                          </td>
                          <td colSpan={4} className="px-3 py-2.5" />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              ) : viewMode === 'columnar' && columnarReport ? (
                <div className="w-full max-w-full overflow-x-auto">
                  {resolvedColumnarCols.length > previewColumnarCols.length && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-tiffany-200 bg-tiffany-50/70 px-3.5 py-2 text-xs text-slate-800 dark:border-tiffany-900/60 dark:bg-tiffany-950/40 dark:text-tiffany-100">
                      <span>
                        Browser preview capped at <strong>{previewColumnarCols.length}</strong> of{' '}
                        <strong>{resolvedColumnarCols.length.toLocaleString()}</strong> columns for instant speed —{' '}
                        <strong>Export Excel / CSV includes all {resolvedColumnarCols.length.toLocaleString()} columns</strong>.
                      </span>
                      <button
                        type="button"
                        onClick={() => setPreviewColLimit((n) => n + 40)}
                        className="rounded border border-tiffany-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-tiffany-800 hover:bg-tiffany-100 dark:border-tiffany-700 dark:bg-slate-900 dark:text-tiffany-300"
                      >
                        Show +40 Columns
                      </button>
                    </div>
                  )}
                  <table className="w-full border-collapse text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                        <th className="w-9 px-2 py-2.5 text-center font-semibold">Hide</th>
                        {showAuditIds && (
                          <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Entry ID</th>
                        )}
                        {previewColumnarCols.map((col) => (
                          <th
                            key={col.id}
                            className={`min-w-[125px] px-4 py-3 font-semibold whitespace-nowrap ${
                              col.align === 'right' ? 'text-right' : 'text-left'
                            } ${
                              col.kind === 'dynamic'
                                ? 'text-tiffany-800 dark:text-tiffany-300'
                                : ''
                            }`}
                          >
                            {col.shortLabel}
                          </th>
                        ))}
                        <th className="w-8 px-2 py-2.5">
                          <span className="sr-only">Inspect voucher</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pagedColumnarRows.length === 0 ? (
                        <tr>
                          <td colSpan={previewColumnarCols.length + (showAuditIds ? 3 : 2)} className="px-4 py-10 text-center">
                            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                              No columnar entries match your filters
                            </p>
                            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                              Select a ledger on the left or broaden the date range.
                            </p>
                          </td>
                        </tr>
                      ) : (
                        pagedColumnarRows.map((row) => (
                          <tr
                            key={row.entryId}
                            className="transition-colors hover:bg-tiffany-50/40 dark:hover:bg-slate-800/60"
                          >
                            <td className="px-2 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => toggleExcludeVoucher(row.voucherId)}
                                title="Hide this voucher from preview & Excel export"
                                className="rounded p-0.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                              >
                                <EyeOff className="h-3.5 w-3.5" />
                              </button>
                            </td>
                            {showAuditIds && (
                              <td className="px-3 py-2.5 text-xs tabular-nums text-tiffany-800 dark:text-tiffany-300 whitespace-nowrap">
                                {row.entryId}
                              </td>
                            )}
                            {previewColumnarCols.map((col) => {
                              const rawVal = getColumnarCellValue(row, col, false, columnarConfig);
                              const rendered =
                                typeof rawVal === 'number'
                                  ? formatIndianCurrency(rawVal)
                                  : String(rawVal || 'N/A');
                              return (
                                <td
                                  key={col.id}
                                  className={`px-4 py-2.5 whitespace-nowrap ${
                                    col.align === 'right'
                                      ? 'text-right font-medium tabular-nums text-slate-900 dark:text-slate-100'
                                      : col.staticKey === 'date' ||
                                          col.staticKey === 'partyGstin' ||
                                          col.staticKey === 'voucherNumber' ||
                                          col.staticKey === 'referenceNumber' ||
                                          col.staticKey === 'referenceDate'
                                        ? 'tabular-nums text-slate-700 dark:text-slate-300'
                                        : col.staticKey === 'particulars'
                                          ? 'min-w-[210px] font-medium text-slate-900 dark:text-slate-100'
                                          : 'text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {rendered}
                                </td>
                              );
                            })}
                            <td className="px-2 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => setInspectedVoucher(row.voucher)}
                                aria-label={`Inspect columnar voucher ${row.voucherNumber}`}
                                className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-900 dark:hover:bg-slate-700 dark:hover:text-white"
                              >
                                <ChevronRight className="h-4 w-4" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {columnarReport.rows.length > 0 && (
                      <tfoot className="border-t-2 border-slate-200 bg-tiffany-50/70 font-semibold text-tiffany-950 dark:border-slate-700 dark:bg-tiffany-950/50 dark:text-amber-300">
                        <tr>
                          <td className="px-2 py-2.5" />
                          {showAuditIds && (
                            <td className="px-3 py-2.5 whitespace-nowrap">Column Totals</td>
                          )}
                          {previewColumnarCols.map((col, colIdx) => {
                            const totalVal = getColumnarTotalValue(columnarReport.totals, col);
                            if (totalVal !== null) {
                              return (
                                <td
                                  key={col.id}
                                  className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap"
                                >
                                  {formatIndianCurrency(totalVal, true)}
                                </td>
                              );
                            }
                            if (!showAuditIds && colIdx === 0) {
                              return (
                                <td key={col.id} className="px-3.5 py-2.5 whitespace-nowrap">
                                  Column Totals
                                </td>
                              );
                            }
                            return <td key={col.id} className="px-3.5 py-2.5" />;
                          })}
                          <td className="px-2 py-2.5" />
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              ) : null}

              {/* Table Pagination */}
              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
                  <span>
                    Showing {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, totalRowCount)} of{' '}
                    {totalRowCount.toLocaleString()} rows (Excel exports all {totalRowCount.toLocaleString()})
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Prev
                    </button>
                    <span className="px-2 tabular-nums">
                      Page {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Voucher Double-Entry Inspection & Narration Edit Drawer */}
      <AnimatePresence>
        {inspectedVoucher && (
          <motion.div
            key="voucher-drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex justify-end bg-slate-950/50"
            role="dialog"
            aria-modal="true"
            aria-labelledby="voucher-drawer-title"
          >
            <motion.div
              initial={{ x: 32, opacity: 0.9 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 32, opacity: 0 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div>
                  <h3 id="voucher-drawer-title" className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Voucher {inspectedVoucher.voucherNumber}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {inspectedVoucher.voucherType} · {formatTallyDate(inspectedVoucher.date)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedVoucher(null)}
                  aria-label="Close voucher details"
                  className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 text-xs">
                <div className="grid grid-cols-2 gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Company</div>
                    <div className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                      {inspectedVoucher.companyName}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Tally Master ID</div>
                    <div className="mt-0.5 tabular-nums text-slate-900 dark:text-slate-100">
                      {inspectedVoucher.masterId ?? 'Fallback Key'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Party Ledger</div>
                    <div className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                      {inspectedVoucher.partyLedgerName}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Reference</div>
                    <div className="mt-0.5 tabular-nums text-slate-900 dark:text-slate-100">
                      {inspectedVoucher.referenceNumber ?? 'N/A'}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Ledger Movements ({inspectedVoucher.entries.length} Lines)
                  </div>
                  <table className="mt-2.5 w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                        <th className="py-2 text-left font-medium">Ledger Head</th>
                        <th className="py-2 text-right font-medium">Debit</th>
                        <th className="py-2 text-right font-medium">Credit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {inspectedVoucher.entries.map((entry, idx) => (
                        <tr key={`${entry.ledgerName}-${idx}`}>
                          <td className="py-2 pr-2 font-medium text-slate-800 dark:text-slate-200">
                            {entry.ledgerName}
                          </td>
                          <td className="py-2 text-right font-medium tabular-nums text-slate-900 dark:text-slate-100">
                            {entry.amount > 0 ? formatIndianCurrency(entry.amount) : '—'}
                          </td>
                          <td className="py-2 text-right font-medium tabular-nums text-slate-900 dark:text-slate-100">
                            {entry.amount < 0 ? formatIndianCurrency(Math.abs(entry.amount)) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
                  <label className="block font-medium text-slate-700 dark:text-slate-300">
                    Narration (Edit In-App Before Excel Export)
                  </label>
                  <textarea
                    rows={3}
                    value={drawerNarrationDraft}
                    onChange={(e) => setDrawerNarrationDraft(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        toggleExcludeVoucher(inspectedVoucher.id);
                        setInspectedVoucher(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:text-red-300"
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                      Exclude Voucher
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onChangeAdjustments({
                          ...adjustments,
                          narrationOverrides: {
                            ...adjustments.narrationOverrides,
                            [inspectedVoucher.id]: drawerNarrationDraft,
                          },
                        });
                        setInspectedVoucher(null);
                      }}
                      className="rounded-md bg-tiffany-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-tiffany-300"
                    >
                      Save Narration Adjustment
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
