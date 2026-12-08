import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Columns3,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  ColumnarConfig,
  ColumnarMode,
  LocalServerSettings,
  TallyBuiltInReportName,
  TallyCompany,
  TallyLedgerMaster,
  TallyVoucher,
  XmlExchangeLog,
} from '../types/tally';
import {
  fetchTallyBuiltInReport,
  TallyRequestError,
  type TallyBuiltInReportPayload,
} from '../services/tallyClient';
import {
  computeColumnarLedger,
  computeLedgerPeriodActivityIndex,
  computeNormalLedger,
  DEFAULT_COLUMNAR_CONFIG,
  formatBalanceWithDrCr,
  formatIndianCurrency,
  formatTallyDate,
  getColumnarCellValue,
  getResolvedColumnarColumns,
  round2,
} from '../utils/ledgerEngine';
import {
  computeCashAudit,
  computeDaybookRows,
  computeGstVoucherSummary,
  computeLedgerTrialSummary,
  computeMsmeFifoAudit,
  computeVoucherNumberGaps,
  isBankLedgerMaster,
  summarizeBalanceSheet,
  summarizeProfitAndLoss,
  summarizeTrialBalance,
} from '../utils/reportsEngine';
import {
  applyExcelExportHeading,
  buildColumnarLedgerSheet,
  buildReportSheet,
  generateColumnarLedgerCsv,
  generateGenericCsv,
  generateTallyLedgerExportXml,
  generateXlsxWorkbook,
  generateXlsxWorkbookBlobAsync,
  triggerBlobDownload,
  triggerFileDownload,
  type WorksheetData,
} from '../utils/exporters';
import { SearchableSelect } from './SearchableSelect';

interface ReportsAndAuditViewProps {
  mode?: 'audit' | 'analysis' | 'all';
  serverSettings: LocalServerSettings;
  company: TallyCompany | undefined;
  ledgers: TallyLedgerMaster[];
  vouchers: TallyVoucher[];
  fromDate: string;
  toDate: string;
  isImportedDataset: boolean;
  hasFullDaybook?: boolean;
  onAppendLog: (log: XmlExchangeLog) => void;
  onEnsureLedgerVouchers: (ledgerName: string) => Promise<void>;
  onFetchFullDaybook?: () => Promise<void>;
  onExportDaybook?: (format: 'xlsx' | 'csv', voucherType?: string, searchQuery?: string) => void;
  columnarConfig?: ColumnarConfig;
  onUpdateColumnarConfig?: (next: ColumnarConfig) => void;
  onOpenColumnarConfig?: () => void;
  onExportWorkbookAsync?: (
    sheetsOrBuilder: WorksheetData[] | (() => WorksheetData[]),
    filename: string,
    noticeMsg: string,
  ) => Promise<boolean | void>;
  onNotice: (message: string) => void;
}

type ReportTab =
  | 'ledger_summary'
  | 'daybook'
  | 'trial_balance'
  | 'profit_loss'
  | 'balance_sheet'
  | 'bills_payable'
  | 'bills_receivable'
  | 'ratios_stats'
  | 'cash_audit'
  | 'msme_audit'
  | 'voucher_gaps'
  | 'gst_register';

const TABS: Array<{ id: ReportTab; label: string; group: 'tally' | 'audit' }> = [
  { id: 'ledger_summary', label: 'All-Ledgers Summary', group: 'audit' },
  { id: 'daybook', label: 'Daybook', group: 'tally' },
  { id: 'trial_balance', label: 'Tally Trial Balance', group: 'tally' },
  { id: 'profit_loss', label: 'Profit & Loss', group: 'tally' },
  { id: 'balance_sheet', label: 'Balance Sheet', group: 'tally' },
  { id: 'bills_payable', label: 'Bills Payable', group: 'tally' },
  { id: 'bills_receivable', label: 'Bills Receivable', group: 'tally' },
  { id: 'ratios_stats', label: 'Ratios & Statistics', group: 'tally' },
  { id: 'cash_audit', label: 'Sec. 36(4) Cash Audit', group: 'audit' },
  { id: 'msme_audit', label: 'MSME FIFO 43B(h)', group: 'audit' },
  { id: 'voucher_gaps', label: 'Voucher Gaps', group: 'audit' },
  { id: 'gst_register', label: 'GST Register', group: 'audit' },
];

export function ReportsAndAuditView({
  mode = 'all',
  serverSettings,
  company,
  ledgers,
  vouchers,
  fromDate,
  toDate,
  isImportedDataset,
  hasFullDaybook = false,
  onAppendLog,
  onEnsureLedgerVouchers,
  onFetchFullDaybook,
  onExportDaybook,
  columnarConfig: externalColumnarConfig,
  onUpdateColumnarConfig,
  onOpenColumnarConfig,
  onExportWorkbookAsync,
  onNotice,
}: ReportsAndAuditViewProps) {
  const [localColumnarConfig, setLocalColumnarConfig] = useState<ColumnarConfig>(DEFAULT_COLUMNAR_CONFIG);
  const effectiveColumnarConfig = externalColumnarConfig ?? localColumnarConfig;
  const updateColumnarConfig = onUpdateColumnarConfig ?? setLocalColumnarConfig;
  const visibleTabs = useMemo(() => {
    if (mode === 'audit') {
      return TABS.filter((t) =>
        ['cash_audit', 'msme_audit', 'voucher_gaps', 'ledger_summary'].includes(t.id),
      );
    }
    if (mode === 'analysis') {
      return TABS.filter((t) =>
        [
          'daybook',
          'trial_balance',
          'profit_loss',
          'balance_sheet',
          'bills_payable',
          'bills_receivable',
          'ratios_stats',
          'gst_register',
        ].includes(t.id),
      );
    }
    return TABS;
  }, [mode]);

  const [activeTab, setActiveTab] = useState<ReportTab>(() =>
    mode === 'analysis' ? 'trial_balance' : mode === 'audit' ? 'cash_audit' : 'ledger_summary',
  );
  const [searchText, setSearchText] = useState('');
  const [groupFilter, setGroupFilter] = useState('All');
  const [hideEmptyLedgers, setHideEmptyLedgers] = useState(true);
  const [daybookVoucherType, setDaybookVoucherType] = useState('All');
  const [daybookViewMode, setDaybookViewMode] = useState<'standard' | 'columnar'>('standard');
  const [gstViewMode, setGstViewMode] = useState<'standard' | 'columnar'>('standard');
  const [fetchingDaybook, setFetchingDaybook] = useState(false);

  // Cached Tally built-in report payloads keyed by company|reportName
  const [reportCache, setReportCache] = useState<Record<string, TallyBuiltInReportPayload>>({});
  const [statsExtra, setStatsExtra] = useState<TallyBuiltInReportPayload | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // Cash & MSME audit controls
  const [cashThreshold, setCashThreshold] = useState(10000);
  const [selectedCashLedger, setSelectedCashLedger] = useState('Cash');
  const [msmeDays, setMsmeDays] = useState<15 | 45>(45);
  const [msmeLedgerQuery, setMsmeLedgerQuery] = useState('');
  const [selectedMsmeNames, setSelectedMsmeNames] = useState<string[] | null>(null);
  const [loadingAuditLedger, setLoadingAuditLedger] = useState(false);
  const [msmeLoadingStatus, setMsmeLoadingStatus] = useState<string | null>(null);

  const companyName = company?.name ?? '';

  const parentGroups = useMemo(() => {
    const set = new Set<string>();
    for (const l of ledgers) {
      if (l.parentGroup) set.add(l.parentGroup);
    }
    return ['All', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [ledgers]);

  const ledgerSummaryRows = useMemo(() => {
    if (!companyName) return [];
    return computeLedgerTrialSummary(
      ledgers,
      vouchers,
      companyName,
      fromDate,
      toDate,
      isImportedDataset || hasFullDaybook,
    );
  }, [ledgers, vouchers, companyName, fromDate, toDate, isImportedDataset, hasFullDaybook]);

  const emptySummaryLedgerCount = useMemo(() => {
    let empty = 0;
    for (const r of ledgerSummaryRows) {
      if (
        Math.abs(r.openingBalance) < 0.005 &&
        Math.abs(r.closingBalance) < 0.005 &&
        r.periodDebit === 0 &&
        r.periodCredit === 0 &&
        r.voucherCount === 0
      ) {
        empty += 1;
      }
    }
    return empty;
  }, [ledgerSummaryRows]);

  const filteredLedgerSummary = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return ledgerSummaryRows.filter((r) => {
      if (
        hideEmptyLedgers &&
        Math.abs(r.openingBalance) < 0.005 &&
        Math.abs(r.closingBalance) < 0.005 &&
        r.periodDebit === 0 &&
        r.periodCredit === 0 &&
        r.voucherCount === 0
      ) {
        return false;
      }
      if (groupFilter !== 'All' && r.parentGroup !== groupFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.parentGroup.toLowerCase().includes(q) ||
        r.gstin.toLowerCase().includes(q)
      );
    });
  }, [ledgerSummaryRows, groupFilter, searchText, hideEmptyLedgers]);

  const periodActivityIndex = useMemo(() => {
    const compVouchers = vouchers.filter((v) => v.companyName === companyName);
    return computeLedgerPeriodActivityIndex(
      ledgers,
      compVouchers,
      fromDate,
      toDate,
      isImportedDataset || hasFullDaybook,
    );
  }, [ledgers, vouchers, companyName, fromDate, toDate, isImportedDataset, hasFullDaybook]);

  const activePeriodLedgers = useMemo(() => {
    const active = ledgers.filter((l) => periodActivityIndex.get(l.name.trim().toLowerCase())?.active ?? true);
    return active.length > 0 ? active : ledgers;
  }, [ledgers, periodActivityIndex]);

  const cashCandidates = useMemo(() => {
    const list = activePeriodLedgers.filter((l) => {
      if (isBankLedgerMaster(l)) return false;
      const grp = l.parentGroup.toLowerCase();
      const nm = l.name.toLowerCase();
      return grp.includes('cash') || nm.includes('cash');
    });
    if (list.length > 0) return list;
    const nonBank = activePeriodLedgers.filter((l) => !isBankLedgerMaster(l));
    return nonBank.length > 0 ? nonBank : activePeriodLedgers;
  }, [activePeriodLedgers]);

  const effectiveCashLedger = useMemo(() => {
    return (
      cashCandidates.find((l) => l.name.toLowerCase() === selectedCashLedger.toLowerCase()) ??
      cashCandidates[0] ??
      activePeriodLedgers[0] ??
      null
    );
  }, [activePeriodLedgers, selectedCashLedger, cashCandidates]);

  const cashAudit = useMemo(() => {
    if (!effectiveCashLedger) return null;
    return computeCashAudit(effectiveCashLedger, vouchers, fromDate, toDate, cashThreshold, ledgers);
  }, [effectiveCashLedger, vouchers, fromDate, toDate, cashThreshold, ledgers]);

  const allCreditorLedgers = useMemo(() => {
    const creditors = activePeriodLedgers.filter((l) => {
      const grp = l.parentGroup.toLowerCase();
      return grp.includes('creditor') || grp.includes('payable');
    });
    return creditors.length > 0 ? creditors : activePeriodLedgers;
  }, [activePeriodLedgers]);

  const msmeCandidates = useMemo(() => {
    const q = msmeLedgerQuery.trim().toLowerCase();
    if (!q) return allCreditorLedgers;
    return activePeriodLedgers.filter(
      (l) => l.name.toLowerCase().includes(q) || l.parentGroup.toLowerCase().includes(q),
    );
  }, [allCreditorLedgers, activePeriodLedgers, msmeLedgerQuery]);

  const effectiveSelectedMsmeNames = useMemo(() => {
    if (selectedMsmeNames !== null) return selectedMsmeNames;
    return allCreditorLedgers.length > 0 ? [allCreditorLedgers[0].name] : [];
  }, [selectedMsmeNames, allCreditorLedgers]);

  const selectedMsmeLedgers = useMemo(() => {
    const selectedSet = new Set(effectiveSelectedMsmeNames.map((n) => n.trim().toLowerCase()));
    return ledgers.filter((l) => selectedSet.has(l.name.trim().toLowerCase()));
  }, [ledgers, effectiveSelectedMsmeNames]);

  const loadedLedgerSet = useMemo(() => {
    const set = new Set<string>();
    for (const v of vouchers) {
      if (v.companyName !== companyName) continue;
      for (const e of v.entries) {
        set.add(e.ledgerName.trim().toLowerCase());
      }
    }
    return set;
  }, [vouchers, companyName]);

  const msmeMultiAudit = useMemo(() => {
    if (selectedMsmeLedgers.length === 0) return null;
    const perCreditor = selectedMsmeLedgers.map((ledger) => {
      const audit = computeMsmeFifoAudit(ledger, vouchers, fromDate, toDate, msmeDays);
      const delayedAmount = round2(
        audit.delayedSettlements.reduce((s, d) => s + d.settledAmount, 0),
      );
      const overdueAmount = round2(
        audit.overdueClosing43bh.reduce((s, o) => s + o.unpaidAmount, 0),
      );
      const voucherCount = vouchers.filter(
        (v) =>
          v.companyName === ledger.companyName &&
          v.date >= fromDate &&
          v.date <= toDate &&
          v.entries.some((e) => e.ledgerName.trim().toLowerCase() === ledger.name.trim().toLowerCase()),
      ).length;
      return { ledger, audit, delayedAmount, overdueAmount, voucherCount };
    });

    const allDelayed = perCreditor.flatMap((c) =>
      c.audit.delayedSettlements.map((d) => ({ creditor: c.ledger.name, ...d })),
    );
    const allOverdue = perCreditor.flatMap((c) =>
      c.audit.overdueClosing43bh.map((o) => ({ creditor: c.ledger.name, ...o })),
    );
    const allWorkings = perCreditor.flatMap((c) =>
      (c.audit.allSettlementWorkings ?? []).map((w) => ({ creditor: c.ledger.name, ...w })),
    );
    return {
      perCreditor,
      allDelayed,
      allOverdue,
      allWorkings,
      totalDelayedAmt: round2(perCreditor.reduce((s, c) => s + c.delayedAmount, 0)),
      totalOverdueAmt: round2(perCreditor.reduce((s, c) => s + c.overdueAmount, 0)),
      totalAdvance: round2(perCreditor.reduce((s, c) => s + c.audit.unadjustedAdvance, 0)),
    };
  }, [selectedMsmeLedgers, vouchers, fromDate, toDate, msmeDays]);

  const voucherGaps = useMemo(() => {
    if (!companyName) return [];
    return computeVoucherNumberGaps(vouchers, companyName, fromDate, toDate);
  }, [vouchers, companyName, fromDate, toDate]);

  const gstRows = useMemo(() => {
    if (!companyName) return [];
    const q = searchText.trim().toLowerCase();
    return computeGstVoucherSummary(vouchers, companyName, fromDate, toDate).filter((r) => {
      if (!q) return true;
      return (
        r.partyName.toLowerCase().includes(q) ||
        r.voucherNumber.toLowerCase().includes(q) ||
        r.gstin.toLowerCase().includes(q) ||
        r.voucherType.toLowerCase().includes(q)
      );
    });
  }, [vouchers, companyName, fromDate, toDate, searchText]);

  const daybookVoucherTypes = useMemo(() => {
    const set = new Set<string>();
    for (const v of vouchers) {
      if (v.companyName === companyName && v.voucherType) set.add(v.voucherType);
    }
    return ['All', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [vouchers, companyName]);

  const daybookRows = useMemo(() => {
    if (!companyName) return [];
    return computeDaybookRows(
      vouchers,
      companyName,
      fromDate,
      toDate,
      daybookVoucherType,
      searchText,
    );
  }, [vouchers, companyName, fromDate, toDate, daybookVoucherType, searchText]);

  const daybookSummary = useMemo(() => {
    const totalDebit = round2(daybookRows.reduce((s, r) => s + r.debitAmount, 0));
    const totalCredit = round2(daybookRows.reduce((s, r) => s + r.creditAmount, 0));
    const voucherTypes = new Set(daybookRows.map((r) => r.voucherType)).size;
    return { totalDebit, totalCredit, voucherTypes };
  }, [daybookRows]);

  const daybookColumnarReport = useMemo(() => {
    if (!companyName || daybookViewMode !== 'columnar') return null;
    return computeColumnarLedger(
      null,
      vouchers,
      {
        fromDate,
        toDate,
        voucherType: daybookVoucherType,
        searchQuery: searchText,
      },
      companyName,
    );
  }, [companyName, daybookViewMode, vouchers, fromDate, toDate, daybookVoucherType, searchText]);

  const daybookColumnarCols = useMemo(() => {
    if (!daybookColumnarReport) return [];
    return getResolvedColumnarColumns(daybookColumnarReport, effectiveColumnarConfig);
  }, [daybookColumnarReport, effectiveColumnarConfig]);

  const daybookPreviewCols = useMemo(
    () => daybookColumnarCols.slice(0, 40),
    [daybookColumnarCols],
  );

  const daybookNormalReport = useMemo(() => {
    if (!companyName || activeTab !== 'daybook') return null;
    return computeNormalLedger(
      null,
      vouchers,
      {
        fromDate,
        toDate,
        voucherType: daybookVoucherType,
        searchQuery: searchText,
      },
      ledgers,
      companyName,
    );
  }, [companyName, activeTab, vouchers, fromDate, toDate, daybookVoucherType, searchText, ledgers]);

  const gstColumnarReport = useMemo(() => {
    if (!companyName || gstViewMode !== 'columnar') return null;
    const gstIds = new Set(gstRows.map((g) => g.voucherNumber + '||' + g.date));
    const gstVouchers = vouchers.filter((v) =>
      gstIds.has(v.voucherNumber + '||' + v.date),
    );
    const rep = computeColumnarLedger(
      null,
      gstVouchers,
      { fromDate, toDate, searchQuery: searchText },
      companyName,
    );
    return {
      ...rep,
      ledger: { ...rep.ledger, name: 'GST Register' },
    };
  }, [companyName, gstViewMode, gstRows, vouchers, fromDate, toDate, searchText]);

  const gstColumnarCols = useMemo(() => {
    if (!gstColumnarReport) return [];
    return getResolvedColumnarColumns(gstColumnarReport, DEFAULT_COLUMNAR_CONFIG);
  }, [gstColumnarReport]);

  const fetchLiveReport = async (reportName: TallyBuiltInReportName, alsoFetchStats = false) => {
    if (!companyName) return;
    if (isImportedDataset) {
      setReportError(
        'Live Tally reports require a local Tally connection (port 2004). Use All-Ledgers Summary, Cash Audit, MSME Audit, Voucher Gaps, and GST Register on imported XML data.',
      );
      return;
    }

    setLoadingReport(true);
    setReportError(null);
    try {
      const res = await fetchTallyBuiltInReport(
        serverSettings,
        companyName,
        reportName,
        fromDate,
        toDate,
      );
      onAppendLog(res.log);
      setReportCache((prev) => ({ ...prev, [`${companyName}|${reportName}`]: res.data }));

      if (alsoFetchStats) {
        const statsRes = await fetchTallyBuiltInReport(
          serverSettings,
          companyName,
          'Statistics',
          fromDate,
          toDate,
        );
        onAppendLog(statsRes.log);
        setStatsExtra(statsRes.data);
      }
    } catch (err) {
      if (err instanceof TallyRequestError && err.log) onAppendLog(err.log);
      setReportError(err instanceof Error ? err.message : `Failed to fetch ${reportName} from Tally.`);
    } finally {
      setLoadingReport(false);
    }
  };

  const handleLoadLedgerForAudit = async (ledgerName: string) => {
    if (!ledgerName || isImportedDataset) return;
    setLoadingAuditLedger(true);
    setReportError(null);
    try {
      await onEnsureLedgerVouchers(ledgerName);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Failed to load ledger from Tally.');
    } finally {
      setLoadingAuditLedger(false);
    }
  };

  const toggleMsmeCreditor = (name: string) => {
    const base = effectiveSelectedMsmeNames;
    const exists = base.some((n) => n.toLowerCase() === name.toLowerCase());
    if (exists) {
      setSelectedMsmeNames(base.filter((n) => n.toLowerCase() !== name.toLowerCase()));
    } else {
      setSelectedMsmeNames([...base, name]);
    }
  };

  const handleLoadSelectedMsmeCreditors = async () => {
    if (isImportedDataset || selectedMsmeLedgers.length === 0) return;
    setLoadingAuditLedger(true);
    setReportError(null);
    try {
      const toFetch = selectedMsmeLedgers.filter(
        (l) => !loadedLedgerSet.has(l.name.trim().toLowerCase()),
      );
      const targets = toFetch.length > 0 ? toFetch : selectedMsmeLedgers;
      for (let i = 0; i < targets.length; i++) {
        setMsmeLoadingStatus(`Fetching ${i + 1} / ${targets.length}: ${targets[i].name}`);
        await onEnsureLedgerVouchers(targets[i].name);
      }
      onNotice(`Loaded MSME vouchers for ${targets.length} creditor(s).`);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Failed to load creditor ledgers from Tally.');
    } finally {
      setMsmeLoadingStatus(null);
      setLoadingAuditLedger(false);
    }
  };

  const resolveHeadingCompany = (): TallyCompany =>
    company ?? {
      id: companyName || 'company',
      name: companyName || 'Tally Company',
      gstinOrTin: '',
      state: '',
      financialYearStart: fromDate,
      financialYearEnd: toDate,
      booksFrom: fromDate,
      currencySymbol: '₹',
    };

  const exportTable = (
    fileSlug: string,
    sheetName: string,
    headers: string[],
    rows: Array<Array<string | number>>,
    format: 'xlsx' | 'csv',
    integerCols: number[] = [],
    totalRowIndices: number[] = [],
    metaOverrides?: { ledgerName?: string; masterType?: string },
  ) => {
    const safeComp = (companyName || 'tally').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
    const filename = `${safeComp}-${fileSlug}-${fromDate}_to_${toDate}.${format}`;
    if (format === 'xlsx') {
      const rawSheet = buildReportSheet(sheetName, headers, rows, undefined, integerCols, totalRowIndices);
      const sheet = applyExcelExportHeading(rawSheet, {
        company: resolveHeadingCompany(),
        reportTitle: sheetName,
        ledgerName: metaOverrides?.ledgerName ?? sheetName,
        masterType: metaOverrides?.masterType ?? 'Audit & Analytics Report',
        fromDate,
        toDate,
      });
      const bytes = generateXlsxWorkbook([sheet]);
      triggerFileDownload(
        bytes,
        filename,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
    } else {
      const csv = generateGenericCsv(headers, rows, integerCols);
      triggerFileDownload(csv, filename, 'text/csv;charset=utf-8');
    }
    onNotice(`Exported ${sheetName} (${filename}).`);
  };

  const exportMultiCreditorMsmeWorkbook = () => {
    if (!msmeMultiAudit || msmeMultiAudit.perCreditor.length === 0) return;
    const safeComp = (companyName || 'tally').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
    const filename = `${safeComp}-msme-43bh-multi-creditor-${fromDate}_to_${toDate}.xlsx`;

    // Sheet 1: Creditor-wise Summary
    const summaryHeaders = [
      'Creditor Name',
      'Parent Group',
      'GSTIN',
      'Opening Payable (₹)',
      'Total Credits / Bills (₹)',
      'Total Debits / Payments (₹)',
      'Delayed Settlements (Count)',
      'Delayed Settled Amt (₹)',
      'Overdue 43B(h) Bills (Count)',
      '43B(h) Disallowance Exposure (₹)',
      'Unadjusted Advance (₹)',
      'Closing Balance (₹)',
    ];
    const summaryRows: Array<Array<string | number>> = msmeMultiAudit.perCreditor.map((c) => {
      const bal = c.ledger.closingBalance ?? c.ledger.openingBalance;
      return [
        c.ledger.name,
        c.ledger.parentGroup,
        c.ledger.gstinOrTin || 'N/A',
        c.audit.openingPayable ?? 0,
        c.audit.totalCredits ?? 0,
        c.audit.totalDebits ?? 0,
        c.audit.delayedSettlements.length,
        c.delayedAmount,
        c.audit.overdueClosing43bh.length,
        c.overdueAmount,
        c.audit.unadjustedAdvance,
        round2(Math.abs(bal)),
      ];
    });
    summaryRows.push([
      `TOTAL (${msmeMultiAudit.perCreditor.length} Creditors · ${msmeDays}d limit)`,
      '',
      '',
      round2(msmeMultiAudit.perCreditor.reduce((s, c) => s + (c.audit.openingPayable ?? 0), 0)),
      round2(msmeMultiAudit.perCreditor.reduce((s, c) => s + (c.audit.totalCredits ?? 0), 0)),
      round2(msmeMultiAudit.perCreditor.reduce((s, c) => s + (c.audit.totalDebits ?? 0), 0)),
      msmeMultiAudit.allDelayed.length,
      msmeMultiAudit.totalDelayedAmt,
      msmeMultiAudit.allOverdue.length,
      msmeMultiAudit.totalOverdueAmt,
      msmeMultiAudit.totalAdvance,
      round2(
        msmeMultiAudit.perCreditor.reduce(
          (s, c) => s + Math.abs(c.ledger.closingBalance ?? c.ledger.openingBalance),
          0,
        ),
      ),
    ]);

    // Sheet 2: Period-End 43B(h) Disallowances & Delayed Settlements
    const excHeaders = [
      'Creditor Name',
      'Category',
      'Bill Vch No.',
      'Bill Date',
      'Payment Vch No.',
      'Payment / Cutoff Date',
      'Amount (₹)',
      'Days Taken / Age',
      'Prescribed Limit',
      'Delay Beyond Limit (Days)',
    ];
    const excRows: Array<Array<string | number>> = [
      ...msmeMultiAudit.allOverdue.map((o) => [
        o.creditor,
        'Unpaid Overdue > Limit (Sec. 43B(h))',
        o.billVch,
        formatTallyDate(o.billDate),
        'UNPAID AT PERIOD END',
        formatTallyDate(toDate),
        o.unpaidAmount,
        o.ageAsOnFyEnd,
        msmeDays,
        o.ageAsOnFyEnd - msmeDays,
      ]),
      ...msmeMultiAudit.allDelayed.map((d) => [
        d.creditor,
        'Delayed Settlement (Settled Late)',
        d.billVch,
        formatTallyDate(d.billDate),
        d.payVch,
        formatTallyDate(d.payDate),
        d.settledAmount,
        d.daysTaken,
        msmeDays,
        d.delayDays,
      ]),
    ];
    if (excRows.length > 0) {
      excRows.push([
        'TOTAL EXCEPTIONS',
        `${msmeMultiAudit.allOverdue.length} Overdue + ${msmeMultiAudit.allDelayed.length} Delayed`,
        '',
        '',
        '',
        '',
        round2(msmeMultiAudit.totalOverdueAmt + msmeMultiAudit.totalDelayedAmt),
        0,
        msmeDays,
        0,
      ]);
    }

    // Sheet 3: Complete Bill-by-Bill FIFO Working
    const workingHeaders = [
      'Creditor Name',
      'Bill Vch No.',
      'Bill Date',
      'Payment / Settlement Vch',
      'Payment / Cutoff Date',
      'Amount (₹)',
      'Days Taken / Age',
      'Delay Days',
      'FIFO Status',
    ];
    const workingRows: Array<Array<string | number>> = msmeMultiAudit.allWorkings.map((w) => [
      w.creditor,
      w.billVch,
      formatTallyDate(w.billDate),
      w.payVch,
      formatTallyDate(w.payDate),
      w.amount,
      w.daysTaken,
      w.delayDays,
      w.status,
    ]);
    if (workingRows.length > 0) {
      workingRows.push([
        `TOTAL FIFO WORKING (${msmeMultiAudit.allWorkings.length} allocations)`,
        '',
        '',
        '',
        '',
        round2(msmeMultiAudit.allWorkings.reduce((s, w) => s + w.amount, 0)),
        0,
        0,
        '',
      ]);
    }

    const headingCompany = resolveHeadingCompany();
    const sheets = [
      buildReportSheet('MSME Summary', summaryHeaders, summaryRows, undefined, [6, 8], [summaryRows.length - 1]),
      buildReportSheet(
        '43B(h) Exceptions',
        excHeaders,
        excRows.length > 0
          ? excRows
          : [['No delayed settlements or Sec. 43B(h) overdue bills found for selected creditors.', '', '', '', '', '', 0, 0, msmeDays, 0]],
        undefined,
        [7, 8, 9],
        excRows.length > 0 ? [excRows.length - 1] : [],
      ),
      buildReportSheet(
        'FIFO Bill Working',
        workingHeaders,
        workingRows.length > 0
          ? workingRows
          : [['No vouchers loaded for selected creditors. Click "Fetch Selected & Run Audit" first.', '', '', '', '', 0, 0, 0, '']],
        undefined,
        [6, 7],
        workingRows.length > 0 ? [workingRows.length - 1] : [],
      ),
    ].map((sheet) =>
      applyExcelExportHeading(sheet, {
        company: headingCompany,
        reportTitle: `MSME Sec. 43B(h) Audit — ${sheet.name}`,
        ledgerName: `${msmeMultiAudit.perCreditor.length} Sundry Creditors`,
        masterType: 'Sundry Creditors / MSME 43B(h)',
        fromDate,
        toDate,
      }),
    );

    const bytes = generateXlsxWorkbook(sheets);
    triggerFileDownload(
      bytes,
      filename,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    onNotice(
      `Exported MSME FIFO multi-creditor workbook (${msmeMultiAudit.perCreditor.length} creditors, 3 sheets: ${filename}).`,
    );
  };

  const tabToTallyReport: Partial<Record<ReportTab, TallyBuiltInReportName>> = {
    trial_balance: 'Trial Balance',
    profit_loss: 'Profit and Loss',
    balance_sheet: 'Balance Sheet',
    bills_payable: 'Bills Payable',
    bills_receivable: 'Bills Receivable',
    ratios_stats: 'Ratio Analysis',
  };

  const activeTallyReportName = tabToTallyReport[activeTab];
  const cachedTallyPayload =
    activeTallyReportName && companyName
      ? reportCache[`${companyName}|${activeTallyReportName}`]
      : undefined;

  if (!company) {
    return (
      <div className="mx-auto max-w-4xl rounded-xl border border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
        <BarChart3 className="mx-auto h-8 w-8 text-tiffany-600 dark:text-tiffany-400" />
        <h2 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
          Connect to Tally (Port 2004) or Import XML First
        </h2>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          Balance, P&amp;L, Balance Sheet, Bills Payable/Receivable, Sec. 36(4) Cash Audit, MSME FIFO
          43B(h), Voucher Gaps, and GST Register here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Report Selector Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Financial Reports &amp; CA Audit Suite
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {company.name} · Period {formatTallyDate(fromDate)} to {formatTallyDate(toDate)} ·{' '}
              {isImportedDataset ? 'Imported XML Dataset (Offline)' : `Live Tally Port ${serverSettings.tallyPort}`}
            </p>
          </div>
          {activeTab === 'daybook' && !isImportedDataset && onFetchFullDaybook && (
            <button
              type="button"
              disabled={fetchingDaybook}
              onClick={async () => {
                setFetchingDaybook(true);
                setReportError(null);
                try {
                  await onFetchFullDaybook();
                } catch (err) {
                  setReportError(err instanceof Error ? err.message : 'Failed to fetch Daybook from Tally.');
                } finally {
                  setFetchingDaybook(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-tiffany-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-tiffany-300 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${fetchingDaybook ? 'animate-spin' : ''}`} />
              {fetchingDaybook
                ? 'Fetching Daybook...'
                : hasFullDaybook
                  ? 'Refresh Full Daybook'
                  : 'Fetch Full Daybook from Tally'}
            </button>
          )}
          {activeTallyReportName && !isImportedDataset && (
            <button
              type="button"
              disabled={loadingReport}
              onClick={() =>
                void fetchLiveReport(activeTallyReportName, activeTab === 'ratios_stats')
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-tiffany-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-tiffany-300 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingReport ? 'animate-spin' : ''}`} />
              {loadingReport
                ? `Fetching ${activeTallyReportName}...`
                : cachedTallyPayload
                  ? `Refresh ${activeTallyReportName}`
                  : `Fetch ${activeTallyReportName} from Tally`}
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {visibleTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setReportError(null);
                }}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-tiffany-500 bg-tiffany-400 font-semibold text-slate-950'
                    : tab.group === 'tally'
                      ? 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-700'
                      : 'border-amber-200 bg-amber-50/50 text-slate-800 hover:bg-amber-50 dark:border-amber-800/60 dark:bg-amber-950/20 dark:text-amber-200 dark:hover:bg-amber-950/40'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {reportError && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
            <span>{reportError}</span>
          </div>
        )}
      </div>

      {/* 1. ALL-LEDGERS SUMMARY (TRIAL VIEW) */}
      {activeTab === 'ledger_summary' && (
        <div className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search ledgers..."
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-8 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <SearchableSelect
                ariaLabel="Filter by ledger group"
                value={groupFilter}
                onChange={setGroupFilter}
                searchPlaceholder="Search group..."
                className="w-56"
                options={parentGroups.map((g) => ({
                  value: g,
                  label: g === 'All' ? `All Groups (${parentGroups.length - 1})` : g,
                }))}
              />
              <button
                type="button"
                onClick={() => setHideEmptyLedgers((p) => !p)}
                title="Hide ledgers with zero opening/closing balance and no transactions in period"
                className={`h-9 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  hideEmptyLedgers
                    ? 'border-tiffany-500 bg-tiffany-50 text-tiffany-900 dark:bg-tiffany-950/60 dark:text-tiffany-200'
                    : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {hideEmptyLedgers ? 'Active Only' : 'Show Empty'}
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Showing {Math.min(200, filteredLedgerSummary.length)} of {filteredLedgerSummary.length} ledgers
                {emptySummaryLedgerCount > 0 && hideEmptyLedgers
                  ? ` · ${emptySummaryLedgerCount.toLocaleString()} filtered out (0 txns & 0 opn/cls bal)`
                  : ''}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportTable(
                    'all-ledgers-summary',
                    'All Ledgers Summary',
                    ['Ledger Name', 'Group', 'GSTIN', 'Opening Balance', 'Period Debit', 'Period Credit', 'Closing Balance', 'Vouchers'],
                    filteredLedgerSummary.map((r) => [
                      r.name,
                      r.parentGroup,
                      r.gstin || 'N/A',
                      r.openingBalance,
                      r.periodDebit,
                      r.periodCredit,
                      r.closingBalance,
                      r.voucherCount,
                    ]),
                    'xlsx',
                    [7],
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
                Export Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={() =>
                  exportTable(
                    'all-ledgers-summary',
                    'All Ledgers Summary',
                    ['Ledger Name', 'Group', 'GSTIN', 'Opening Balance', 'Period Debit', 'Period Credit', 'Closing Balance', 'Vouchers'],
                    filteredLedgerSummary.map((r) => [
                      r.name,
                      r.parentGroup,
                      r.gstin || 'N/A',
                      r.openingBalance,
                      r.periodDebit,
                      r.periodCredit,
                      r.closingBalance,
                      r.voucherCount,
                    ]),
                    'csv',
                    [7],
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
            </div>
          </div>
          <div className="w-full max-w-full overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                  <th className="min-w-[160px] px-3 py-2.5 font-semibold">Ledger Name</th>
                  <th className="min-w-[125px] px-3 py-2.5 font-semibold">Parent Group</th>
                  <th className="min-w-[115px] px-3 py-2.5 font-semibold">GSTIN / TIN</th>
                  <th className="min-w-[105px] px-3 py-2.5 text-right font-semibold">Opening</th>
                  <th className="min-w-[95px] px-3 py-2.5 text-right font-semibold">Period Dr</th>
                  <th className="min-w-[95px] px-3 py-2.5 text-right font-semibold">Period Cr</th>
                  <th className="min-w-[110px] px-3 py-2.5 text-right font-semibold">Closing</th>
                  <th className="min-w-[65px] px-3 py-2.5 text-right font-semibold">Vch</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredLedgerSummary.slice(0, 200).map((r) => (
                  <tr key={r.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{r.name}</td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-300">{r.parentGroup}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-500 dark:text-slate-400">{r.gstin || '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{formatBalanceWithDrCr(r.openingBalance)}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{formatIndianCurrency(r.periodDebit)}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{formatIndianCurrency(r.periodCredit)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums whitespace-nowrap text-tiffany-800 dark:text-tiffany-300">
                      {formatBalanceWithDrCr(r.closingBalance)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-500">{r.voucherCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2. LIVE TALLY BUILT-IN REPORTS */}
      {activeTallyReportName && (
        <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          {!cachedTallyPayload ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {activeTallyReportName} not fetched yet
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Click <strong>Fetch {activeTallyReportName} from Tally</strong> above to pull the live report from Tally port {serverSettings.tallyPort}.
              </p>
            </div>
          ) : activeTab === 'trial_balance' && cachedTallyPayload.trialBalance ? (
            (() => {
              const tbRows = cachedTallyPayload.trialBalance!;
              const tbSummary = summarizeTrialBalance(tbRows);
              const tbExportRows: Array<Array<string | number>> = [
                ...tbRows.map((r) => [
                  r.isPrimaryGroup ? `${r.name} (Primary Group)` : r.name,
                  r.closingDebit,
                  r.closingCredit,
                  r.netBalance,
                ]),
                ['TOTAL (Primary Groups)', tbSummary.totalDebit, tbSummary.totalCredit, tbSummary.difference],
              ];
              return (
                <>
                  <div className="grid grid-cols-1 gap-px border-b border-slate-200 bg-slate-200 text-center dark:border-slate-800 dark:bg-slate-800 sm:grid-cols-3">
                    <div className="bg-white px-4 py-3 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Closing Debit</div>
                      <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                        ₹ {formatIndianCurrency(tbSummary.totalDebit, true)}
                      </div>
                    </div>
                    <div className="bg-white px-4 py-3 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Closing Credit</div>
                      <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-tiffany-700 dark:text-tiffany-300 sm:text-base">
                        ₹ {formatIndianCurrency(tbSummary.totalCredit, true)}
                      </div>
                    </div>
                    <div className="bg-white px-4 py-3 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Difference (Dr − Cr)</div>
                      <div
                        className={`mt-0.5 font-display text-sm font-semibold tabular-nums sm:text-base ${
                          tbSummary.matched
                            ? 'text-tiffany-700 dark:text-tiffany-300'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {tbSummary.matched
                          ? '₹ 0.00 (Matched)'
                          : `₹ ${formatIndianCurrency(Math.abs(tbSummary.difference), true)} (${tbSummary.difference > 0 ? 'Dr > Cr' : 'Cr > Dr'})`}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {tbRows.length} Trial Balance groups &amp; ledgers
                      {tbSummary.usedPrimaryGroups ? ' (totals summed across primary groups to avoid double-counting)' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        exportTable(
                          'tally-trial-balance',
                          'Trial Balance',
                          ['Account / Group', 'Closing Debit', 'Closing Credit', 'Net Balance'],
                          tbExportRows,
                          'xlsx',
                          [],
                          [tbExportRows.length - 1],
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
                      Export Excel (.xlsx)
                    </button>
                  </div>
                  <div className="w-full max-w-full overflow-x-auto">
                    <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                          <th className="min-w-[260px] px-4 py-3 font-semibold">Group / Account Name</th>
                          <th className="min-w-[150px] px-4 py-3 text-right font-semibold">Closing Debit</th>
                          <th className="min-w-[150px] px-4 py-3 text-right font-semibold">Closing Credit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {tbRows.map((r, i) => (
                          <tr
                            key={`${r.name}-${i}`}
                            className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                              r.isPrimaryGroup ? 'bg-slate-50/80 font-semibold dark:bg-slate-800/40' : ''
                            }`}
                          >
                            <td className={`px-4 py-2.5 ${r.isPrimaryGroup ? 'text-slate-900 dark:text-slate-100' : 'pl-8 text-slate-700 dark:text-slate-300'}`}>
                              {r.name}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                              {r.closingDebit > 0 ? formatIndianCurrency(r.closingDebit) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                              {r.closingCredit > 0 ? formatIndianCurrency(r.closingCredit) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="border-t-2 border-slate-200 bg-tiffany-50/70 font-semibold text-tiffany-950 dark:border-slate-700 dark:bg-tiffany-950/50 dark:text-amber-300">
                        <tr>
                          <td className="px-4 py-3">Grand Total (Primary Groups)</td>
                          <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                            ₹ {formatIndianCurrency(tbSummary.totalDebit, true)}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                            ₹ {formatIndianCurrency(tbSummary.totalCredit, true)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              );
            })()
          ) : activeTab === 'profit_loss' && cachedTallyPayload.financialRows ? (
            (() => {
              const plRows = cachedTallyPayload.financialRows!;
              const plSummary = summarizeProfitAndLoss(plRows);
              const plExportRows: Array<Array<string | number>> = [
                ...plRows.map((r) => [
                  r.name,
                  r.isPrimaryGroup && r.mainAmount !== null
                    ? r.mainAmount >= 0
                      ? 'Income'
                      : 'Expense / Cost'
                    : 'Sub-Group',
                  r.subAmount !== null ? Math.abs(r.subAmount) : 0,
                  r.mainAmount !== null ? Math.abs(r.mainAmount) : 0,
                ]),
                ['Total Income', 'Summary', 0, plSummary.totalIncome],
                ['Total Expenses', 'Summary', 0, plSummary.totalExpenses],
                [
                  plSummary.netProfitLoss >= 0 ? 'Net Profit (Income - Expenses)' : 'Net Loss (Income - Expenses)',
                  'Summary',
                  0,
                  plSummary.netProfitLoss,
                ],
              ];
              return (
                <>
                  <div className="grid grid-cols-1 gap-px border-b border-slate-200 bg-slate-200 text-center dark:border-slate-800 dark:bg-slate-800 sm:grid-cols-3">
                    <div className="bg-white px-4 py-3 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Income</div>
                      <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-tiffany-700 dark:text-tiffany-300 sm:text-base">
                        ₹ {formatIndianCurrency(plSummary.totalIncome, true)}
                      </div>
                    </div>
                    <div className="bg-white px-4 py-3 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Expenses</div>
                      <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                        ₹ {formatIndianCurrency(plSummary.totalExpenses, true)}
                      </div>
                    </div>
                    <div className="bg-white px-4 py-3 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {plSummary.netProfitLoss >= 0 ? 'Net Profit (Income − Expenses)' : 'Net Loss (Income − Expenses)'}
                      </div>
                      <div
                        className={`mt-0.5 font-display text-sm font-semibold tabular-nums sm:text-base ${
                          plSummary.netProfitLoss >= 0
                            ? 'text-tiffany-700 dark:text-tiffany-300'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        ₹ {formatIndianCurrency(Math.abs(plSummary.netProfitLoss), true)}{' '}
                        {plSummary.netProfitLoss >= 0 ? '(Profit)' : '(Loss)'}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {plRows.length} Profit &amp; Loss statement lines
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        exportTable(
                          'profit-and-loss',
                          'Profit and Loss',
                          ['Particulars', 'Classification', 'Sub Amount', 'Primary Amount'],
                          plExportRows,
                          'xlsx',
                          [],
                          [plExportRows.length - 3, plExportRows.length - 2, plExportRows.length - 1],
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
                      Export Excel (.xlsx)
                    </button>
                  </div>
                  <div className="w-full max-w-full overflow-x-auto">
                    <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                          <th className="min-w-[260px] px-4 py-3 font-semibold">Particulars</th>
                          <th className="min-w-[120px] px-4 py-3 text-center font-semibold">Side</th>
                          <th className="min-w-[150px] px-4 py-3 text-right font-semibold">Sub-Group Amount</th>
                          <th className="min-w-[150px] px-4 py-3 text-right font-semibold">Primary Group Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {plRows.map((r, i) => (
                          <tr
                            key={`${r.name}-${i}`}
                            className={r.isPrimaryGroup ? 'bg-slate-50/80 font-semibold dark:bg-slate-800/40' : ''}
                          >
                            <td className={`px-4 py-2.5 ${r.isPrimaryGroup ? 'text-slate-900 dark:text-slate-100' : 'pl-8 text-slate-700 dark:text-slate-300'}`}>
                              {r.name}
                            </td>
                            <td className="px-4 py-2.5 text-center whitespace-nowrap">
                              {r.isPrimaryGroup && r.mainAmount !== null ? (
                                <span
                                  className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${
                                    r.mainAmount >= 0
                                      ? 'bg-tiffany-100 text-tiffany-900 dark:bg-tiffany-950 dark:text-tiffany-200'
                                      : 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                                  }`}
                                >
                                  {r.mainAmount >= 0 ? 'Income' : 'Expense'}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                              {r.subAmount !== null ? formatIndianCurrency(Math.abs(r.subAmount), true) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap text-tiffany-800 dark:text-tiffany-300">
                              {r.mainAmount !== null ? formatIndianCurrency(Math.abs(r.mainAmount), true) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="border-t-2 border-slate-200 bg-tiffany-50/70 font-semibold text-tiffany-950 dark:border-slate-700 dark:bg-tiffany-950/50 dark:text-amber-300">
                        <tr>
                          <td colSpan={3} className="px-4 py-2.5">Total Income</td>
                          <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                            ₹ {formatIndianCurrency(plSummary.totalIncome, true)}
                          </td>
                        </tr>
                        <tr>
                          <td colSpan={3} className="px-4 py-2.5">Total Expenses</td>
                          <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                            ₹ {formatIndianCurrency(plSummary.totalExpenses, true)}
                          </td>
                        </tr>
                        <tr className="border-t border-slate-300/70 dark:border-slate-700">
                          <td colSpan={3} className="px-4 py-3">
                            {plSummary.netProfitLoss >= 0 ? 'Net Profit (Income − Expenses)' : 'Net Loss (Income − Expenses)'}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                            ₹ {formatIndianCurrency(Math.abs(plSummary.netProfitLoss), true)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              );
            })()
          ) : activeTab === 'balance_sheet' && cachedTallyPayload.financialRows ? (
            (() => {
              const bsRows = cachedTallyPayload.financialRows!;
              const bsSummary = summarizeBalanceSheet(bsRows);
              const bsExportRows: Array<Array<string | number>> = [
                ...bsRows.map((r) => [
                  r.name,
                  r.isPrimaryGroup && r.mainAmount !== null
                    ? r.mainAmount >= 0
                      ? 'Liability / Capital'
                      : 'Asset'
                    : 'Sub-Group',
                  r.subAmount !== null ? Math.abs(r.subAmount) : 0,
                  r.mainAmount !== null ? Math.abs(r.mainAmount) : 0,
                ]),
                ['Total Liabilities & Capital', 'Summary', 0, bsSummary.totalLiabilities],
                ['Total Assets', 'Summary', 0, bsSummary.totalAssets],
                ['Difference (Assets - Liabilities)', 'Summary', 0, bsSummary.difference],
              ];
              return (
                <>
                  <div className="grid grid-cols-1 gap-px border-b border-slate-200 bg-slate-200 text-center dark:border-slate-800 dark:bg-slate-800 sm:grid-cols-3">
                    <div className="bg-white px-4 py-3 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Liabilities &amp; Capital</div>
                      <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                        ₹ {formatIndianCurrency(bsSummary.totalLiabilities, true)}
                      </div>
                    </div>
                    <div className="bg-white px-4 py-3 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Assets</div>
                      <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-tiffany-700 dark:text-tiffany-300 sm:text-base">
                        ₹ {formatIndianCurrency(bsSummary.totalAssets, true)}
                      </div>
                    </div>
                    <div className="bg-white px-4 py-3 dark:bg-slate-900">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Difference (Assets − Liabilities)</div>
                      <div
                        className={`mt-0.5 font-display text-sm font-semibold tabular-nums sm:text-base ${
                          bsSummary.matched
                            ? 'text-tiffany-700 dark:text-tiffany-300'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {bsSummary.matched
                          ? '₹ 0.00 (Matched)'
                          : `₹ ${formatIndianCurrency(Math.abs(bsSummary.difference), true)}`}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      {bsRows.length} Balance Sheet lines
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        exportTable(
                          'balance-sheet',
                          'Balance Sheet',
                          ['Particulars', 'Side', 'Sub Amount', 'Primary Amount'],
                          bsExportRows,
                          'xlsx',
                          [],
                          [bsExportRows.length - 3, bsExportRows.length - 2, bsExportRows.length - 1],
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
                      Export Excel (.xlsx)
                    </button>
                  </div>
                  <div className="w-full max-w-full overflow-x-auto">
                    <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                          <th className="min-w-[260px] px-4 py-3 font-semibold">Particulars</th>
                          <th className="min-w-[120px] px-4 py-3 text-center font-semibold">Side</th>
                          <th className="min-w-[150px] px-4 py-3 text-right font-semibold">Sub-Group Amount</th>
                          <th className="min-w-[150px] px-4 py-3 text-right font-semibold">Primary Group Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {bsRows.map((r, i) => (
                          <tr
                            key={`${r.name}-${i}`}
                            className={r.isPrimaryGroup ? 'bg-slate-50/80 font-semibold dark:bg-slate-800/40' : ''}
                          >
                            <td className={`px-4 py-2.5 ${r.isPrimaryGroup ? 'text-slate-900 dark:text-slate-100' : 'pl-8 text-slate-700 dark:text-slate-300'}`}>
                              {r.name}
                            </td>
                            <td className="px-4 py-2.5 text-center whitespace-nowrap">
                              {r.isPrimaryGroup && r.mainAmount !== null ? (
                                <span
                                  className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${
                                    r.mainAmount >= 0
                                      ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300'
                                      : 'bg-tiffany-100 text-tiffany-900 dark:bg-tiffany-950 dark:text-tiffany-200'
                                  }`}
                                >
                                  {r.mainAmount >= 0 ? 'Liability' : 'Asset'}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                              {r.subAmount !== null ? formatIndianCurrency(Math.abs(r.subAmount), true) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap text-tiffany-800 dark:text-tiffany-300">
                              {r.mainAmount !== null ? formatIndianCurrency(Math.abs(r.mainAmount), true) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="border-t-2 border-slate-200 bg-tiffany-50/70 font-semibold text-tiffany-950 dark:border-slate-700 dark:bg-tiffany-950/50 dark:text-amber-300">
                        <tr>
                          <td colSpan={3} className="px-4 py-2.5">Total Liabilities &amp; Capital</td>
                          <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                            ₹ {formatIndianCurrency(bsSummary.totalLiabilities, true)}
                          </td>
                        </tr>
                        <tr>
                          <td colSpan={3} className="px-4 py-2.5">Total Assets</td>
                          <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                            ₹ {formatIndianCurrency(bsSummary.totalAssets, true)}
                          </td>
                        </tr>
                        <tr className="border-t border-slate-300/70 dark:border-slate-700">
                          <td colSpan={3} className="px-4 py-3">Difference (Assets − Liabilities)</td>
                          <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                            ₹ {formatIndianCurrency(Math.abs(bsSummary.difference), true)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              );
            })()
          ) : (activeTab === 'bills_payable' || activeTab === 'bills_receivable') && cachedTallyPayload.bills ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  <strong>{cachedTallyPayload.bills.length}</strong> pending bills · Total Pending:{' '}
                  <strong className="tabular-nums">
                    ₹ {formatIndianCurrency(cachedTallyPayload.bills.reduce((s, b) => s + b.pendingAmount, 0), true)}
                  </strong>
                  {' '}· Over 45 days:{' '}
                  <strong className="text-amber-700 dark:text-amber-400">
                    {cachedTallyPayload.bills.filter((b) => b.overdueDays > 45).length} bills
                  </strong>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    exportTable(
                      activeTab,
                      activeTallyReportName,
                      ['Bill Date', 'Bill Ref', 'Party Name', 'Pending Amount', 'Due Date', 'Overdue Days', 'Voucher Type', 'Voucher No.', 'Bill Amount'],
                      cachedTallyPayload.bills!.map((b) => [
                        b.billDate,
                        b.billRef,
                        b.partyName,
                        b.pendingAmount,
                        b.dueDate,
                        b.overdueDays,
                        b.voucherType,
                        b.voucherNumber,
                        b.billAmount,
                      ]),
                      'xlsx',
                      [5],
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
                  Export Excel (.xlsx)
                </button>
              </div>
              <div className="w-full max-w-full overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                      <th className="px-3 py-2.5 font-semibold">Bill Date</th>
                      <th className="px-3 py-2.5 font-semibold">Bill Ref</th>
                      <th className="px-3 py-2.5 font-semibold">Party Name</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Pending Amt</th>
                      <th className="px-3 py-2.5 font-semibold">Due Date</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Overdue Days</th>
                      <th className="px-3 py-2.5 font-semibold">Vch Type</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {cachedTallyPayload.bills.slice(0, 250).map((b, i) => (
                      <tr key={`${b.billRef}-${i}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <td className="px-3 py-2 tabular-nums">{b.billDate}</td>
                        <td className="px-3 py-2 tabular-nums">{b.billRef}</td>
                        <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{b.partyName}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatIndianCurrency(b.pendingAmount, true)}</td>
                        <td className="px-3 py-2 tabular-nums">{b.dueDate}</td>
                        <td className={`px-3 py-2 text-right font-semibold tabular-nums ${b.overdueDays > 45 ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-300'}`}>
                          {b.overdueDays}
                        </td>
                        <td className="px-3 py-2 text-slate-500">{b.voucherType || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : activeTab === 'ratios_stats' && cachedTallyPayload.ratios ? (
            <div className="grid gap-6 p-5 lg:grid-cols-2">
              <div>
                <h3 className="mb-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Tally Ratio Analysis
                </h3>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                  {cachedTallyPayload.ratios.map((r, i) => (
                    <div key={`${r.name}-${i}`} className="flex items-center justify-between px-3.5 py-2 text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">{r.name}</span>
                      <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{r.value}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h3 className="mb-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Company Statistics (Voucher &amp; Master Counts)
                </h3>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                  {(statsExtra?.statistics ?? []).map((s, i) => (
                    <div key={`${s.name}-${i}`} className="flex items-center justify-between px-3.5 py-2 text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {s.name}{' '}
                        {s.cancelledNote && (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400">{s.cancelledNote}</span>
                        )}
                      </span>
                      <span className="font-semibold tabular-nums text-tiffany-800 dark:text-tiffany-300">
                        {s.count.toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* 3. CASH PAYMENT AUDIT — SECTION 36(4) (INCOME-TAX ACT, 2025) */}
      {activeTab === 'cash_audit' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="min-w-[260px] flex-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Cash Ledger (Sec. 36(4) — Bank ledgers filtered out)
              </label>
              <SearchableSelect
                ariaLabel="Select Cash Ledger"
                value={effectiveCashLedger?.name ?? ''}
                onChange={setSelectedCashLedger}
                searchPlaceholder="Search Cash ledger..."
                className="mt-1"
                options={cashCandidates.map((l) => ({
                  value: l.name,
                  label: l.name,
                  sublabel: l.parentGroup,
                  badge: formatBalanceWithDrCr(l.closingBalance ?? l.openingBalance),
                }))}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Per-Day / Single Limit (₹)
              </label>
              <input
                type="number"
                value={cashThreshold}
                onChange={(e) => setCashThreshold(Math.max(1, Number(e.target.value) || 10000))}
                className="mt-1 h-9 w-36 rounded-lg border border-slate-300 bg-white px-3 text-xs tabular-nums dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            {!isImportedDataset && effectiveCashLedger && (
              <button
                type="button"
                disabled={loadingAuditLedger}
                onClick={() => void handleLoadLedgerForAudit(effectiveCashLedger.name)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-tiffany-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-tiffany-300 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingAuditLedger ? 'animate-spin' : ''}`} />
                {loadingAuditLedger ? 'Loading...' : 'Load Ledger & Run'}
              </button>
            )}
            {cashAudit && (
              <button
                type="button"
                onClick={() => {
                  const headingComp = resolveHeadingCompany();
                  const singleSheet = applyExcelExportHeading(
                    buildReportSheet(
                      'Single Payments',
                      ['Date', 'Voucher Type', 'Voucher No.', 'Paid To (Ledger)', 'Payment (Credit)', 'Narration'],
                      cashAudit.singleTxns.map((t) => [
                        formatTallyDate(t.date),
                        t.voucherType,
                        t.voucherNumber,
                        t.party,
                        t.credit,
                        t.narration,
                      ]),
                    ),
                    {
                      company: headingComp,
                      reportTitle: 'Sec. 36(4) Cash Audit — Single Payments',
                      ledgerName: cashAudit.ledgerName,
                      masterType: 'Cash-in-Hand Ledger',
                      fromDate,
                      toDate,
                    },
                  );
                  const aggRows: Array<Array<string | number>> = [];
                  const totalRowIdxs: number[] = [];
                  for (const d of cashAudit.sameLedgerDayPayments) {
                    for (const entry of d.entries) {
                      aggRows.push([
                        formatTallyDate(entry.date),
                        entry.voucherType,
                        entry.voucherNumber,
                        d.partyLedger,
                        entry.amount,
                        entry.narration,
                      ]);
                    }
                    totalRowIdxs.push(aggRows.length);
                    aggRows.push([
                      formatTallyDate(d.date),
                      'DAY TOTAL',
                      `${d.voucherCount} entries`,
                      d.partyLedger,
                      d.totalPaid,
                      d.voucherNumbers.join(', '),
                    ]);
                  }
                  const aggSheet = applyExcelExportHeading(
                    buildReportSheet(
                      'Multiple Same-Ledger > Limit',
                      ['Date', 'Voucher Type', 'Voucher No.', 'Paid To (Ledger)', 'Paid Amount (₹)', 'Narration / Refs'],
                      aggRows,
                      undefined,
                      [],
                      totalRowIdxs,
                    ),
                    {
                      company: headingComp,
                      reportTitle: 'Sec. 36(4) Cash Audit — Multiple Same-Ledger Payments / Day',
                      ledgerName: cashAudit.ledgerName,
                      masterType: 'Cash-in-Hand Ledger',
                      fromDate,
                      toDate,
                    },
                  );
                  const bytes = generateXlsxWorkbook([singleSheet, aggSheet]);
                  const safeComp = (companyName || 'tally').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
                  const filename = `${safeComp}-sec-36-4-cash-audit-${fromDate}_to_${toDate}.xlsx`;
                  triggerFileDownload(
                    bytes,
                    filename,
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                  );
                  onNotice(`Exported Sec. 36(4) Cash Audit (${filename}).`);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
                Export Sec. 36(4) (.xlsx)
              </button>
            )}
          </div>

          {cashAudit && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Single Payments &gt; ₹{formatIndianCurrency(cashThreshold, true)}</div>
                  <div className="mt-1 font-display text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400">
                    {cashAudit.singleTxns.length}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Same-Day Multi-Entry &gt; ₹{formatIndianCurrency(cashThreshold, true)}</div>
                  <div className="mt-1 font-display text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {cashAudit.sameLedgerDayPayments.length}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Negative Cash Events</div>
                  <div className="mt-1 font-display text-lg font-bold tabular-nums text-red-600 dark:text-red-400">
                    {cashAudit.negativeBalanceEvents.length}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Closing Balance</div>
                  <div className="mt-1 font-display text-base font-bold tabular-nums text-tiffany-800 dark:text-tiffany-300">
                    ₹ {formatBalanceWithDrCr(cashAudit.closingBalance)}
                  </div>
                </div>
              </div>

              {/* Table 1: Single Transactions Above Threshold */}
              <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <span className="text-xs font-semibold text-tiffany-800 dark:text-tiffany-300">
                    1. Single Cash Payments Above ₹{formatIndianCurrency(cashThreshold, true)} ({cashAudit.singleTxns.length})
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Sec. 36(4) (IT Act 2025) · Bank ledgers excluded
                    {(cashAudit.excludedBankTransfersCount ?? 0) > 0
                      ? ` (${cashAudit.excludedBankTransfersCount} bank transfer(s) filtered out)`
                      : ''}
                  </span>
                </div>
                <div className="w-full max-w-full overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Date</th>
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Vch Type</th>
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Vch No.</th>
                        <th className="px-3 py-2.5 font-semibold">Paid To (Ledger)</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Payment (Credit ₹)</th>
                        <th className="px-3 py-2.5 font-semibold">Narration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {cashAudit.singleTxns.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                            No single cash payments above threshold (ensure ledger vouchers are loaded).
                          </td>
                        </tr>
                      ) : (
                        cashAudit.singleTxns.map((t, i) => (
                          <tr key={`${t.voucherNumber}-${i}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                            <td className="px-3 py-2 tabular-nums whitespace-nowrap">{formatTallyDate(t.date)}</td>
                            <td className="px-3 py-2 whitespace-nowrap">{t.voucherType}</td>
                            <td className="px-3 py-2 tabular-nums whitespace-nowrap">{t.voucherNumber}</td>
                            <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{t.party}</td>
                            <td className="px-3 py-2 text-right font-medium tabular-nums whitespace-nowrap text-amber-700 dark:text-amber-400">
                              {formatIndianCurrency(t.credit)}
                            </td>
                            <td className="max-w-[260px] truncate px-3 py-2 text-slate-600 dark:text-slate-300">{t.narration}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Table 2: Multiple Same-Ledger Payments Exceeding Threshold in a Single Day (with constituent entries) */}
              <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <span className="text-xs font-semibold text-tiffany-800 dark:text-tiffany-300">
                    2. Multiple Same-Ledger Payments Exceeding ₹{formatIndianCurrency(cashThreshold, true)} in a Single Day ({cashAudit.sameLedgerDayPayments.length})
                  </span>
                  <span className="text-[11px] text-slate-500">Shows constituent entries where day total for the same ledger exceeds limit</span>
                </div>
                <div className="w-full max-w-full overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Date</th>
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Vch Type</th>
                        <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Vch No.</th>
                        <th className="px-3 py-2.5 font-semibold">Paid To (Same Ledger)</th>
                        <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Paid Amount (₹)</th>
                        <th className="px-3 py-2.5 font-semibold">Narration</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {cashAudit.sameLedgerDayPayments.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                            No multiple same-ledger payments aggregating above ₹{formatIndianCurrency(cashThreshold, true)} in a single day.
                          </td>
                        </tr>
                      ) : (
                        cashAudit.sameLedgerDayPayments.flatMap((d, gIdx) => [
                          ...d.entries.map((entry, eIdx) => (
                            <tr key={`${d.date}-${d.partyLedger}-${gIdx}-e${eIdx}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                              <td className="px-3 py-2 tabular-nums whitespace-nowrap">{formatTallyDate(entry.date)}</td>
                              <td className="px-3 py-2 whitespace-nowrap">{entry.voucherType}</td>
                              <td className="px-3 py-2 tabular-nums whitespace-nowrap">{entry.voucherNumber}</td>
                              <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{d.partyLedger}</td>
                              <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                                {formatIndianCurrency(entry.amount)}
                              </td>
                              <td className="max-w-[260px] truncate px-3 py-2 text-slate-600 dark:text-slate-300">{entry.narration}</td>
                            </tr>
                          )),
                          <tr
                            key={`${d.date}-${d.partyLedger}-${gIdx}-total`}
                            className="border-b-2 border-slate-200 bg-amber-50/70 font-semibold text-slate-900 dark:border-slate-700 dark:bg-amber-950/25 dark:text-slate-100"
                          >
                            <td className="px-3 py-2 tabular-nums whitespace-nowrap">{formatTallyDate(d.date)}</td>
                            <td colSpan={2} className="px-3 py-2 text-amber-800 dark:text-amber-300">
                              Day Total ({d.voucherCount} entries)
                            </td>
                            <td className="px-3 py-2">{d.partyLedger}</td>
                            <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-amber-700 dark:text-amber-300">
                              ₹ {formatIndianCurrency(d.totalPaid)}
                            </td>
                            <td className="px-3 py-2 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                              Vouchers: {d.voucherNumbers.join(', ')}
                            </td>
                          </tr>,
                        ])
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. MSME FIFO & SEC 43B(h) MULTI-CREDITOR WORKBENCH */}
      {activeTab === 'msme_audit' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-100 pb-3.5 dark:border-slate-800">
              <div className="min-w-[240px] flex-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Search &amp; Select Multiple Creditors ({effectiveSelectedMsmeNames.length} selected)
                </label>
                <div className="relative mt-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={msmeLedgerQuery}
                    onChange={(e) => setMsmeLedgerQuery(e.target.value)}
                    placeholder="Search supplier / creditor name or group..."
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-8 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="w-60">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Prescribed Days
                </label>
                <SearchableSelect
                  ariaLabel="Prescribed MSME Days"
                  value={String(msmeDays)}
                  onChange={(v) => setMsmeDays(Number(v) as 15 | 45)}
                  searchPlaceholder="Search limit..."
                  className="mt-1"
                  options={[
                    { value: '45', label: '45 Days (Written Agreement)' },
                    { value: '15', label: '15 Days (No Written Agreement)' },
                  ]}
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!isImportedDataset && selectedMsmeLedgers.length > 0 && (
                  <button
                    type="button"
                    disabled={loadingAuditLedger}
                    onClick={() => void handleLoadSelectedMsmeCreditors()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-tiffany-400 px-3.5 text-xs font-semibold text-slate-950 hover:bg-tiffany-300 disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingAuditLedger ? 'animate-spin' : ''}`} />
                    {msmeLoadingStatus ?? `Fetch Selected & Run FIFO (${selectedMsmeLedgers.length})`}
                  </button>
                )}
                {msmeMultiAudit && msmeMultiAudit.perCreditor.length > 0 && (
                  <button
                    type="button"
                    onClick={exportMultiCreditorMsmeWorkbook}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
                    Export Single Excel Working (.xlsx)
                  </button>
                )}
              </div>
            </div>

            {/* Multi-Creditor Checkbox Picker */}
            <div className="mt-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedMsmeNames(allCreditorLedgers.map((c) => c.name))
                    }
                    className="rounded-md border border-tiffany-400 bg-tiffany-50 px-2.5 py-1 font-semibold text-tiffany-900 hover:bg-tiffany-100 dark:border-tiffany-700 dark:bg-tiffany-950/60 dark:text-tiffany-200"
                  >
                    Select All ({allCreditorLedgers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedMsmeNames(
                        Array.from(
                          new Set([
                            ...effectiveSelectedMsmeNames,
                            ...msmeCandidates.map((c) => c.name),
                          ]),
                        ),
                      )
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Filtered ({msmeCandidates.length})
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedMsmeNames(
                        allCreditorLedgers
                          .filter((c) => Math.abs(c.closingBalance ?? c.openingBalance) > 0.01)
                          .map((c) => c.name),
                      )
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    With Balance
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedMsmeNames(
                        allCreditorLedgers
                          .filter((c) => loadedLedgerSet.has(c.name.trim().toLowerCase()))
                          .map((c) => c.name),
                      )
                    }
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Loaded Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedMsmeNames([])}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-500 hover:text-red-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400"
                  >
                    Clear
                  </button>
                </div>
                <span className="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {msmeCandidates.length} creditor ledgers available
                </span>
              </div>

              <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                {msmeCandidates.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-500">
                    No matching creditor ledgers found.
                  </div>
                ) : (
                  msmeCandidates.slice(0, 120).map((c) => {
                    const checked = effectiveSelectedMsmeNames.some(
                      (n) => n.toLowerCase() === c.name.toLowerCase(),
                    );
                    const isLoaded = loadedLedgerSet.has(c.name.trim().toLowerCase());
                    const bal = c.closingBalance ?? c.openingBalance;
                    return (
                      <label
                        key={c.name}
                        className={`flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2 text-xs transition-colors ${
                          checked
                            ? 'bg-tiffany-50/70 dark:bg-tiffany-950/35'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMsmeCreditor(c.name)}
                            className="h-3.5 w-3.5 rounded accent-tiffany-500"
                          />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-slate-900 dark:text-slate-100">
                              {c.name}
                            </div>
                            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {c.parentGroup}
                              {c.gstinOrTin ? ` · ${c.gstinOrTin}` : ''}
                            </div>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="tabular-nums text-slate-700 dark:text-slate-300">
                            {formatBalanceWithDrCr(bal)}
                          </span>
                          {isLoaded && (
                            <span className="rounded bg-tiffany-100 px-1.5 py-0.5 text-[10px] font-medium text-tiffany-800 dark:bg-tiffany-900/60 dark:text-tiffany-200">
                              Loaded
                            </span>
                          )}
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {msmeMultiAudit && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-center lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Selected Creditors</div>
                  <div className="mt-1 font-display text-base font-bold tabular-nums text-slate-900 dark:text-slate-100 sm:text-lg">
                    {msmeMultiAudit.perCreditor.length}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Delayed (&gt; {msmeDays}d)</div>
                  <div className="mt-1 font-display text-base font-bold tabular-nums text-amber-700 dark:text-amber-400 sm:text-lg">
                    {msmeMultiAudit.allDelayed.length} ·{' '}
                    <span className="whitespace-nowrap">
                      ₹ {formatIndianCurrency(msmeMultiAudit.totalDelayedAmt, true)}
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Overdue 43B(h)</div>
                  <div className="mt-1 font-display text-base font-bold tabular-nums text-red-600 dark:text-red-400 sm:text-lg">
                    {msmeMultiAudit.allOverdue.length} bills ·{' '}
                    <span className="whitespace-nowrap">
                      ₹ {formatIndianCurrency(msmeMultiAudit.totalOverdueAmt, true)}
                    </span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="text-xs text-slate-500">Supplier Advance</div>
                  <div className="mt-1 whitespace-nowrap font-display text-base font-bold tabular-nums text-tiffany-800 dark:text-tiffany-300 sm:text-lg">
                    ₹ {formatIndianCurrency(msmeMultiAudit.totalAdvance, true)}
                  </div>
                </div>
              </div>

              {/* Per-Creditor Summary Table */}
              <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                  Creditor-wise MSME FIFO Summary ({msmeMultiAudit.perCreditor.length} selected)
                </div>
                <div className="w-full max-w-full overflow-x-auto">
                  <table className="w-full min-w-[860px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                        <th className="min-w-[200px] px-3.5 py-3 font-semibold">Creditor Name</th>
                        <th className="min-w-[110px] px-3.5 py-3 text-right font-semibold">Loaded Vch</th>
                        <th className="min-w-[130px] px-3.5 py-3 text-right font-semibold">Delayed Settlements</th>
                        <th className="min-w-[130px] px-3.5 py-3 text-right font-semibold">Overdue 43B(h)</th>
                        <th className="min-w-[140px] px-3.5 py-3 text-right font-semibold">43B(h) Exposure</th>
                        <th className="min-w-[130px] px-3.5 py-3 text-right font-semibold">Advance Bal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {msmeMultiAudit.perCreditor.map((c) => (
                        <tr key={c.ledger.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">{c.ledger.name}</td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums">{c.voucherCount}</td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums text-amber-700 dark:text-amber-400">
                            {c.audit.delayedSettlements.length} (₹ {formatIndianCurrency(c.delayedAmount, true)})
                          </td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums text-red-600 dark:text-red-400">
                            {c.audit.overdueClosing43bh.length} bills
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums text-red-600 dark:text-red-400">
                            ₹ {formatIndianCurrency(c.overdueAmount, true)}
                          </td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums">
                            ₹ {formatIndianCurrency(c.audit.unadjustedAdvance, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Combined FIFO Bill-by-Bill Exceptions */}
              <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-900 dark:border-slate-800 dark:text-slate-100">
                  Combined Bill-by-Bill FIFO Exceptions &amp; Overdue 43B(h) Working
                </div>
                <div className="w-full max-w-full overflow-x-auto">
                  <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                        <th className="min-w-[180px] px-3.5 py-3 font-semibold">Creditor</th>
                        <th className="min-w-[110px] px-3.5 py-3 font-semibold">Bill Vch</th>
                        <th className="min-w-[105px] px-3.5 py-3 font-semibold">Bill Date</th>
                        <th className="min-w-[120px] px-3.5 py-3 font-semibold">Payment Vch</th>
                        <th className="min-w-[105px] px-3.5 py-3 font-semibold">Payment Date</th>
                        <th className="min-w-[125px] px-3.5 py-3 text-right font-semibold">Amount</th>
                        <th className="min-w-[90px] px-3.5 py-3 text-right font-semibold">Days Taken</th>
                        <th className="min-w-[80px] px-3.5 py-3 text-right font-semibold">Delay</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {msmeMultiAudit.allDelayed.map((d, i) => (
                        <tr key={`del-${i}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">{d.creditor}</td>
                          <td className="px-3.5 py-2.5 tabular-nums">{d.billVch}</td>
                          <td className="px-3.5 py-2.5 tabular-nums">{formatTallyDate(d.billDate)}</td>
                          <td className="px-3.5 py-2.5 tabular-nums">{d.payVch}</td>
                          <td className="px-3.5 py-2.5 tabular-nums">{formatTallyDate(d.payDate)}</td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">{formatIndianCurrency(d.settledAmount, true)}</td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums">{d.daysTaken}d</td>
                          <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums text-amber-700 dark:text-amber-400">+{d.delayDays}d</td>
                        </tr>
                      ))}
                      {msmeMultiAudit.allOverdue.map((o, i) => (
                        <tr key={`ovd-${i}`} className="bg-red-50/40 dark:bg-red-950/20">
                          <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">{o.creditor}</td>
                          <td className="px-3.5 py-2.5 font-medium tabular-nums">{o.billVch}</td>
                          <td className="px-3.5 py-2.5 tabular-nums">{formatTallyDate(o.billDate)}</td>
                          <td className="px-3.5 py-2.5 text-red-700 dark:text-red-300" colSpan={2}>
                            UNPAID AT PERIOD END (Sec. 43B(h))
                          </td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">{formatIndianCurrency(o.unpaidAmount, true)}</td>
                          <td className="px-3.5 py-2.5 text-right tabular-nums">{o.ageAsOnFyEnd}d</td>
                          <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums text-red-600 dark:text-red-400">
                            +{o.ageAsOnFyEnd - msmeDays}d
                          </td>
                        </tr>
                      ))}
                      {msmeMultiAudit.allDelayed.length === 0 &&
                        msmeMultiAudit.allOverdue.length === 0 && (
                          <tr>
                            <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                              No MSME delays detected across the {msmeMultiAudit.perCreditor.length} selected creditor(s) (click &ldquo;Fetch Selected &amp; Run FIFO&rdquo; if vouchers are not yet loaded).
                            </td>
                          </tr>
                        )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. VOUCHER GAPS & DUPLICATES */}
      {activeTab === 'voucher_gaps' && (
        <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Analyzed {vouchers.length} loaded vouchers across {voucherGaps.length} voucher types
            </span>
            <button
              type="button"
              onClick={() =>
                exportTable(
                  'voucher-gaps',
                  'Voucher Gaps',
                  ['Voucher Type', 'Prefix Sample', 'Total Vouchers', 'Min No.', 'Max No.', 'Missing Count', 'Missing Numbers', 'Duplicate Numbers'],
                  voucherGaps.map((g) => [
                    g.voucherType,
                    g.prefixSample,
                    g.totalVouchers,
                    g.minNumber,
                    g.maxNumber,
                    g.missingNumbers.length,
                    g.missingNumbers.join(', ') || 'None',
                    g.duplicateNumbers.join(', ') || 'None',
                  ]),
                  'xlsx',
                  [2, 3, 4, 5],
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
              Export Excel (.xlsx)
            </button>
          </div>
          <div className="w-full max-w-full overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                  <th className="px-4 py-2.5 font-semibold">Voucher Type</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Loaded</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Range</th>
                  <th className="px-4 py-2.5 font-semibold">Missing Sequence Numbers</th>
                  <th className="px-4 py-2.5 font-semibold">Duplicate Voucher Nos.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {voucherGaps.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                      Load a ledger / Full Day Book or import an XML file to inspect voucher numbering gaps.
                    </td>
                  </tr>
                ) : (
                  voucherGaps.map((g) => (
                    <tr key={g.voucherType} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">{g.voucherType}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{g.totalVouchers}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {g.maxNumber > 0 ? `${g.minNumber} – ${g.maxNumber}` : '—'}
                      </td>
                      <td className="max-w-xs px-4 py-2.5 text-xs tabular-nums text-amber-700 dark:text-amber-400">
                        {g.missingNumbers.length > 0
                          ? `${g.missingNumbers.length} gaps (${g.missingNumbers.slice(0, 12).join(', ')}${g.missingNumbers.length > 12 ? '...' : ''})`
                          : 'No gaps'}
                      </td>
                      <td className="max-w-xs px-4 py-2.5 text-xs tabular-nums text-red-600 dark:text-red-400">
                        {g.duplicateNumbers.length > 0 ? g.duplicateNumbers.join(', ') : 'None'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. GST REGISTER */}
      {activeTab === 'gst_register' && (
        <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search party or GSTIN..."
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-8 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <span className="text-xs text-slate-600 dark:text-slate-300">
                {gstRows.length} GST/Trading vouchers · Total Tax:{' '}
                <strong className="tabular-nums">
                  ₹ {formatIndianCurrency(round2(gstRows.reduce((s, r) => s + r.cgst + r.sgst + r.igst, 0)), true)}
                </strong>
              </span>
              {gstRows.some((r) => r.gstinMissing) && (
                <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  <ShieldAlert className="h-3 w-3" />
                  {gstRows.filter((r) => r.gstinMissing).length} without GSTIN
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setGstViewMode('standard')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                    gstViewMode === 'standard'
                      ? 'bg-tiffany-400 font-semibold text-slate-950 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <FileText className="h-3 w-3" />
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => setGstViewMode('columnar')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                    gstViewMode === 'columnar'
                      ? 'bg-tiffany-400 font-semibold text-slate-950 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Columns3 className="h-3 w-3" />
                  Columnar
                </button>
              </div>
              <button
                type="button"
                onClick={async () => {
                  if (gstViewMode === 'columnar' && gstColumnarReport) {
                    const safeComp = (companyName || 'tally').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
                    const filename = `${safeComp}-gst-register-columnar-${fromDate}_to_${toDate}.xlsx`;
                    const msg = `Exported Columnar GST Register (${filename}).`;
                    const buildSheets = () => [
                      applyExcelExportHeading(
                        buildColumnarLedgerSheet(
                          resolveHeadingCompany(),
                          gstColumnarReport,
                          DEFAULT_COLUMNAR_CONFIG,
                        ),
                        {
                          company: resolveHeadingCompany(),
                          reportTitle: 'GST Register (Columnar)',
                          ledgerName: 'GST Vouchers',
                          masterType: 'GST / Tax Register',
                          fromDate,
                          toDate,
                        },
                      ),
                    ];
                    if (onExportWorkbookAsync) {
                      await onExportWorkbookAsync(buildSheets, filename, msg);
                    } else {
                      const blob = await generateXlsxWorkbookBlobAsync(buildSheets());
                      triggerBlobDownload(blob, filename);
                      onNotice(msg);
                    }
                    return;
                  }
                  exportTable(
                    'gst-register',
                    'GST Register',
                    ['Date', 'Voucher Type', 'Voucher No.', 'Party Name', 'GSTIN', 'State', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Gross Total'],
                    gstRows.map((r) => [
                      formatTallyDate(r.date),
                      r.voucherType,
                      r.voucherNumber,
                      r.partyName,
                      r.gstin,
                      r.stateName,
                      r.taxableValue,
                      r.cgst,
                      r.sgst,
                      r.igst,
                      r.grossTotal,
                    ]),
                    'xlsx',
                    undefined,
                    undefined,
                    { ledgerName: 'GST / Tax Vouchers', masterType: 'GST Register' },
                  );
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
                Export Excel (.xlsx)
              </button>
            </div>
          </div>
          <div className="w-full max-w-full overflow-x-auto">
            {gstViewMode === 'columnar' && gstColumnarReport ? (
              <table className="w-full min-w-[980px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                    {gstColumnarCols.map((col) => (
                      <th
                        key={col.id}
                        className={`px-3 py-2.5 font-semibold whitespace-nowrap ${col.numeric ? 'text-right' : ''}`}
                      >
                        {col.shortLabel}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {gstColumnarReport.rows.slice(0, 250).map((r) => (
                    <tr key={r.entryId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      {gstColumnarCols.map((col) => {
                        const val = getColumnarCellValue(r, col, false, effectiveColumnarConfig);
                        return (
                          <td
                            key={col.id}
                            className={`px-3 py-2 whitespace-nowrap ${
                              col.numeric ? 'text-right tabular-nums' : 'text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            {typeof val === 'number' ? (val === 0 ? '—' : formatIndianCurrency(val)) : val || '—'}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                  <th className="px-3 py-2.5 font-semibold">Date</th>
                  <th className="px-3 py-2.5 font-semibold">Vch Type</th>
                  <th className="px-3 py-2.5 font-semibold">Vch No.</th>
                  <th className="px-3 py-2.5 font-semibold">Party Name</th>
                  <th className="px-3 py-2.5 font-semibold">GSTIN</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Taxable</th>
                  <th className="px-3 py-2.5 text-right font-semibold">CGST</th>
                  <th className="px-3 py-2.5 text-right font-semibold">SGST</th>
                  <th className="px-3 py-2.5 text-right font-semibold">IGST</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Gross Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {gstRows.slice(0, 250).map((r, i) => (
                  <tr key={`${r.voucherNumber}-${i}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-3 py-2 tabular-nums">{formatTallyDate(r.date)}</td>
                    <td className="px-3 py-2">{r.voucherType}</td>
                    <td className="px-3 py-2 tabular-nums">{r.voucherNumber}</td>
                    <td className="px-3 py-2 font-medium text-slate-900 dark:text-slate-100">{r.partyName}</td>
                    <td className={`px-3 py-2 tabular-nums ${r.gstinMissing ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                      {r.gstin}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatIndianCurrency(r.taxableValue, true)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatIndianCurrency(r.cgst)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatIndianCurrency(r.sgst)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatIndianCurrency(r.igst)}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{formatIndianCurrency(r.grossTotal, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
          </div>
        </div>
      )}

      {/* 7. DAYBOOK REGISTER & EXPORT */}
      {activeTab === 'daybook' && (
        <div className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="grid grid-cols-2 gap-px border-b border-slate-200 bg-slate-200 text-center dark:border-slate-800 dark:bg-slate-800 sm:grid-cols-4">
            <div className="bg-white px-4 py-3 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Daybook Vouchers</div>
              <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                {daybookRows.length.toLocaleString()}
              </div>
            </div>
            <div className="bg-white px-4 py-3 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Voucher Types</div>
              <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-tiffany-700 dark:text-tiffany-300 sm:text-base">
                {daybookSummary.voucherTypes}
              </div>
            </div>
            <div className="bg-white px-4 py-3 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Debit Volume</div>
              <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100 sm:text-base">
                ₹ {formatIndianCurrency(daybookSummary.totalDebit, true)}
              </div>
            </div>
            <div className="bg-white px-4 py-3 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Credit Volume</div>
              <div className="mt-0.5 font-display text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400 sm:text-base">
                ₹ {formatIndianCurrency(daybookSummary.totalCredit, true)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search Daybook..."
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-8 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <SearchableSelect
                ariaLabel="Filter Daybook by voucher type"
                value={daybookVoucherType}
                onChange={setDaybookVoucherType}
                searchPlaceholder="Search voucher type..."
                className="w-48"
                options={daybookVoucherTypes.map((vt) => ({
                  value: vt,
                  label: vt === 'All' ? 'All Voucher Types' : vt,
                }))}
              />
              {!hasFullDaybook && !isImportedDataset && (
                <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                  Showing currently loaded vouchers — click &ldquo;Fetch Full Daybook&rdquo; or Export to pull all company vouchers.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setDaybookViewMode('standard')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                    daybookViewMode === 'standard'
                      ? 'bg-tiffany-400 font-semibold text-slate-950 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => setDaybookViewMode('columnar')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium ${
                    daybookViewMode === 'columnar'
                      ? 'bg-tiffany-400 font-semibold text-slate-950 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Columns3 className="h-3.5 w-3.5" />
                  Columnar
                </button>
              </div>

              {daybookViewMode === 'columnar' && (
                <>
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
                      const active = effectiveColumnarConfig.columnarMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            updateColumnarConfig({
                              ...effectiveColumnarConfig,
                              columnarMode: m.id as ColumnarMode,
                            })
                          }
                          className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-tiffany-300 font-semibold text-slate-950 dark:bg-tiffany-400'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                          }`}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                  {effectiveColumnarConfig.columnarMode === 'ledger' && (
                    <SearchableSelect
                      ariaLabel="Select Focus Ledger"
                      value={effectiveColumnarConfig.targetLedgerName ?? ''}
                      onChange={(targetLedgerName) =>
                        updateColumnarConfig({
                          ...effectiveColumnarConfig,
                          targetLedgerName,
                        })
                      }
                      searchPlaceholder="Focus ledger column..."
                      className="w-52"
                      options={activePeriodLedgers.map((l) => ({
                        value: l.name,
                        label: l.name,
                        sublabel: l.parentGroup,
                      }))}
                    />
                  )}
                  {onOpenColumnarConfig && (
                    <button
                      type="button"
                      onClick={onOpenColumnarConfig}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-tiffany-700 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-tiffany-300 whitespace-nowrap"
                    >
                      F8 Columns
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenColumnarConfig}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 hover:border-amber-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    Columns ({daybookColumnarCols.length})
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={async () => {
                  if (daybookViewMode === 'columnar' && daybookColumnarReport) {
                    const safeComp = (companyName || 'tally').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
                    const filename = `${safeComp}-daybook-columnar-${fromDate}_to_${toDate}.xlsx`;
                    const msg = `Exported Columnar Daybook (${filename} — ${daybookColumnarReport.rows.length.toLocaleString()} rows).`;
                    const buildSheets = () => [
                      applyExcelExportHeading(
                        buildColumnarLedgerSheet(
                          resolveHeadingCompany(),
                          daybookColumnarReport,
                          effectiveColumnarConfig,
                        ),
                        {
                          company: resolveHeadingCompany(),
                          reportTitle: 'Daybook (Columnar Register)',
                          ledgerName: 'Daybook (All Ledgers)',
                          masterType: 'Vouchers / Daybook',
                          fromDate,
                          toDate,
                        },
                      ),
                    ];
                    if (onExportWorkbookAsync) {
                      await onExportWorkbookAsync(buildSheets, filename, msg);
                    } else {
                      const blob = await generateXlsxWorkbookBlobAsync(buildSheets());
                      triggerBlobDownload(blob, filename);
                      onNotice(msg);
                    }
                    return;
                  }
                  if (onExportDaybook) {
                    onExportDaybook('xlsx', daybookVoucherType, searchText);
                  } else {
                    exportTable(
                      'daybook',
                      'Daybook',
                      ['Date', 'Voucher Type', 'Voucher No.', 'Reference', 'Party', 'Debit Ledgers', 'Credit Ledgers', 'Debit', 'Credit', 'Narration'],
                      daybookRows.map((r) => [
                        formatTallyDate(r.date),
                        r.voucherType,
                        r.voucherNumber,
                        r.referenceNumber,
                        r.partyName,
                        r.debitLedgers,
                        r.creditLedgers,
                        r.debitAmount,
                        r.creditAmount,
                        r.narration,
                      ]),
                      'xlsx',
                    );
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-tiffany-400 px-3.5 text-xs font-semibold text-slate-950 hover:bg-tiffany-300 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Export {daybookViewMode === 'columnar' ? 'Columnar Daybook' : 'Daybook'} (.xlsx)
              </button>
              <button
                type="button"
                onClick={() => {
                  if (daybookViewMode === 'columnar' && daybookColumnarReport) {
                    const safeComp = (companyName || 'tally').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
                    const filename = `${safeComp}-daybook-columnar-${fromDate}_to_${toDate}.csv`;
                    triggerFileDownload(
                      generateColumnarLedgerCsv(
                        resolveHeadingCompany(),
                        daybookColumnarReport,
                        effectiveColumnarConfig,
                      ),
                      filename,
                      'text/csv;charset=utf-8',
                    );
                    onNotice(`Exported Columnar Daybook (${filename}).`);
                    return;
                  }
                  if (onExportDaybook) {
                    onExportDaybook('csv', daybookVoucherType, searchText);
                  } else {
                    exportTable(
                      'daybook',
                      'Daybook',
                      ['Date', 'Voucher Type', 'Voucher No.', 'Reference', 'Party', 'Debit Ledgers', 'Credit Ledgers', 'Debit', 'Credit', 'Narration'],
                      daybookRows.map((r) => [
                        formatTallyDate(r.date),
                        r.voucherType,
                        r.voucherNumber,
                        r.referenceNumber,
                        r.partyName,
                        r.debitLedgers,
                        r.creditLedgers,
                        r.debitAmount,
                        r.creditAmount,
                        r.narration,
                      ]),
                      'csv',
                    );
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!daybookNormalReport) return;
                  const safeComp = (companyName || 'tally').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
                  const filename = `${safeComp}-daybook-${daybookViewMode}-${fromDate}_to_${toDate}.xml`;
                  const xml = generateTallyLedgerExportXml(
                    resolveHeadingCompany(),
                    daybookNormalReport,
                    daybookViewMode === 'columnar' ? 'columnar' : 'normal',
                  );
                  triggerFileDownload(xml, filename, 'application/xml;charset=utf-8');
                  onNotice(`Exported Tally XML (${filename}).`);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
              >
                <FileCode2 className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                XML
              </button>
              <button
                type="button"
                onClick={() => {
                  const safeComp = (companyName || 'tally').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20);
                  const filename = `${safeComp}-daybook-${daybookViewMode}-${fromDate}_to_${toDate}.json`;
                  const payload =
                    daybookViewMode === 'columnar' && daybookColumnarReport
                      ? {
                          company: resolveHeadingCompany(),
                          mode: 'columnar',
                          columnarMode: effectiveColumnarConfig.columnarMode,
                          report: daybookColumnarReport,
                        }
                      : {
                          company: resolveHeadingCompany(),
                          mode: 'daybook',
                          rows: daybookRows,
                        };
                  triggerFileDownload(
                    JSON.stringify(payload, null, 2),
                    filename,
                    'application/json;charset=utf-8',
                  );
                  onNotice(`Exported JSON (${filename}).`);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-800 hover:border-tiffany-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 whitespace-nowrap"
              >
                <FileJson className="h-3.5 w-3.5" />
                JSON
              </button>
            </div>
          </div>

          <div className="w-full max-w-full overflow-x-auto">
            {daybookViewMode === 'columnar' && daybookColumnarReport ? (
              <>
                {(daybookColumnarCols.length > daybookPreviewCols.length || daybookColumnarReport.rows.length > 100) && (
                  <div className="border-b border-tiffany-200 bg-tiffany-50/70 px-4 py-2 text-xs text-slate-800 dark:border-tiffany-900/60 dark:bg-tiffany-950/40 dark:text-tiffany-100">
                    Showing first <strong>{Math.min(100, daybookColumnarReport.rows.length)}</strong> of{' '}
                    <strong>{daybookColumnarReport.rows.length.toLocaleString()}</strong> rows &amp;{' '}
                    <strong>{daybookPreviewCols.length}</strong> of{' '}
                    <strong>{daybookColumnarCols.length.toLocaleString()}</strong> columns in browser preview —{' '}
                    <strong>Export Excel / CSV includes all {daybookColumnarReport.rows.length.toLocaleString()} rows &amp; {daybookColumnarCols.length.toLocaleString()} columns</strong>.
                  </div>
                )}
              <table className="w-full min-w-[1060px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                    {daybookPreviewCols.map((col) => (
                      <th
                        key={col.id}
                        className={`px-3.5 py-3 font-semibold whitespace-nowrap ${col.numeric ? 'text-right' : ''}`}
                      >
                        {col.shortLabel}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {daybookColumnarReport.rows.length === 0 ? (
                    <tr>
                      <td colSpan={Math.max(1, daybookPreviewCols.length)} className="px-4 py-10 text-center text-slate-500">
                        No vouchers loaded for this period yet. Click &ldquo;Fetch Full Daybook&rdquo; above.
                      </td>
                    </tr>
                  ) : (
                    daybookColumnarReport.rows.slice(0, 100).map((r) => (
                      <tr key={r.entryId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        {daybookPreviewCols.map((col) => {
                          const val = getColumnarCellValue(r, col, false, effectiveColumnarConfig);
                          return (
                            <td
                              key={col.id}
                              className={`px-3.5 py-2.5 whitespace-nowrap ${
                                col.numeric ? 'text-right tabular-nums' : 'text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {typeof val === 'number' ? (val === 0 ? '—' : formatIndianCurrency(val)) : val || '—'}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              </>
            ) : (
            <table className="w-full min-w-[1060px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-300">
                  <th className="min-w-[105px] px-3.5 py-3 font-semibold">Date</th>
                  <th className="min-w-[125px] px-3.5 py-3 font-semibold">Vch Type</th>
                  <th className="min-w-[100px] px-3.5 py-3 font-semibold">Vch No.</th>
                  <th className="min-w-[200px] px-3.5 py-3 font-semibold">Particulars / Party</th>
                  <th className="min-w-[180px] px-3.5 py-3 font-semibold">Debit Ledgers</th>
                  <th className="min-w-[180px] px-3.5 py-3 font-semibold">Credit Ledgers</th>
                  <th className="min-w-[120px] px-3.5 py-3 text-right font-semibold">Debit (₹)</th>
                  <th className="min-w-[120px] px-3.5 py-3 text-right font-semibold">Credit (₹)</th>
                  <th className="min-w-[220px] px-3.5 py-3 font-semibold">Narration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {daybookRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                      No vouchers loaded for this period yet. Click &ldquo;Fetch Full Daybook from Tally&rdquo; or &ldquo;Export Daybook (.xlsx)&rdquo; above.
                    </td>
                  </tr>
                ) : (
                  daybookRows.slice(0, 250).map((r) => (
                    <tr key={r.entryId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-3.5 py-2.5 tabular-nums whitespace-nowrap">{formatTallyDate(r.date)}</td>
                      <td className="px-3.5 py-2.5 whitespace-nowrap">{r.voucherType}</td>
                      <td className="px-3.5 py-2.5 tabular-nums whitespace-nowrap">{r.voucherNumber}</td>
                      <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">{r.partyName}</td>
                      <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300">{r.debitLedgers}</td>
                      <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300">{r.creditLedgers}</td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">{formatIndianCurrency(r.debitAmount, true)}</td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">{formatIndianCurrency(r.creditAmount, true)}</td>
                      <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300">{r.narration}</td>
                    </tr>
                  ))
                )}
              </tbody>
              {daybookRows.length > 0 && (
                <tfoot className="border-t-2 border-slate-200 bg-tiffany-50/70 font-semibold text-tiffany-950 dark:border-slate-700 dark:bg-tiffany-950/50 dark:text-amber-300">
                  <tr>
                    <td colSpan={6} className="px-3.5 py-3">
                      Daybook Totals ({daybookRows.length.toLocaleString()} vouchers)
                    </td>
                    <td className="px-3.5 py-3 text-right tabular-nums whitespace-nowrap">
                      ₹ {formatIndianCurrency(daybookSummary.totalDebit, true)}
                    </td>
                    <td className="px-3.5 py-3 text-right tabular-nums whitespace-nowrap">
                      ₹ {formatIndianCurrency(daybookSummary.totalCredit, true)}
                    </td>
                    <td className="px-3.5 py-3 text-xs font-normal text-slate-600 dark:text-slate-300">
                      Showing up to 250 rows · Excel exports all {daybookRows.length.toLocaleString()} vouchers
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
