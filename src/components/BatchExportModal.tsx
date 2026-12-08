import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CheckSquare, Download, Search, Square, X } from 'lucide-react';
import type {
  ColumnarConfig,
  TallyCompany,
  TallyLedgerMaster,
  TallyVoucher,
} from '../types/tally';
import {
  computeColumnarLedger,
  computeLedgerPeriodActivityIndex,
  computeNormalLedger,
  formatBalanceWithDrCr,
  formatTallyDate,
  isLedgerActiveInYear,
  nonBlankText,
  round2,
} from '../utils/ledgerEngine';
import {
  applyExcelExportHeading,
  buildColumnarLedgerSheet,
  buildNormalLedgerSheet,
  generateXlsxWorkbookBlobAsync,
  triggerBlobDownload,
  type WorksheetData,
} from '../utils/exporters';

interface BatchExportModalProps {
  open: boolean;
  onClose: () => void;
  company: TallyCompany;
  ledgers: TallyLedgerMaster[];
  vouchers: TallyVoucher[];
  fromDate: string;
  toDate: string;
  columnarConfig: ColumnarConfig;
  onExportComplete: (message: string) => void;
}

type BatchMode = 'normal' | 'columnar' | 'both';

export function BatchExportModal({
  open,
  onClose,
  company,
  ledgers,
  vouchers,
  fromDate,
  toDate,
  columnarConfig,
  onExportComplete,
}: BatchExportModalProps) {
  const [selectedNames, setSelectedNames] = useState<string[]>(() =>
    ledgers.slice(0, 4).map((l) => l.name),
  );
  const [batchMode, setBatchMode] = useState<BatchMode>('normal');
  const [searchText, setSearchText] = useState('');
  const [hideEmpty, setHideEmpty] = useState(true);

  // Keep selection refreshed whenever active company changes
  useEffect(() => {
    setSelectedNames(ledgers.slice(0, 4).map((l) => l.name));
  }, [company.name, ledgers]);

  const periodActivityIndex = useMemo(() => {
    const compVouchers = vouchers.filter((v) => v.companyName === company.name);
    return computeLedgerPeriodActivityIndex(ledgers, compVouchers, fromDate, toDate);
  }, [ledgers, vouchers, company.name, fromDate, toDate]);

  const emptyFilteredCount = useMemo(() => {
    let cnt = 0;
    for (const l of ledgers) {
      const act = periodActivityIndex.get(l.name.trim().toLowerCase());
      if (!(act?.active ?? isLedgerActiveInYear(l, 0))) cnt += 1;
    }
    return cnt;
  }, [ledgers, periodActivityIndex]);

  const filteredLedgers = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return ledgers.filter((l) => {
      const act = periodActivityIndex.get(l.name.trim().toLowerCase());
      if (hideEmpty && !(act?.active ?? isLedgerActiveInYear(l, 0))) return false;
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        l.parentGroup.toLowerCase().includes(q) ||
        (l.gstinOrTin ?? '').toLowerCase().includes(q)
      );
    });
  }, [ledgers, searchText, hideEmpty, periodActivityIndex]);

  const visibleLedgers = filteredLedgers.slice(0, 150);

  const activeSet = new Set(selectedNames.filter((n) => ledgers.some((l) => l.name === n)));
  const allFilteredSelected =
    filteredLedgers.length > 0 && filteredLedgers.every((l) => activeSet.has(l.name));

  const toggleLedger = (name: string) => {
    setSelectedNames((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return Array.from(next);
    });
  };

  const toggleAll = () => {
    if (allFilteredSelected) {
      const toRemove = new Set(filteredLedgers.map((l) => l.name));
      setSelectedNames((prev) => prev.filter((n) => !toRemove.has(n)));
    } else {
      const next = new Set(selectedNames);
      for (const l of filteredLedgers) next.add(l.name);
      setSelectedNames(Array.from(next));
    }
  };

  const handleBatchDownload = async () => {
    const chosen = ledgers.filter((l) => activeSet.has(l.name));
    if (chosen.length === 0) return;

    const sheets: WorksheetData[] = [];

    // Flat lookup-ready Ledger Summary Index (Row 1 = headers directly, consistent nonblank text keys)
    const summaryRows: WorksheetData['rows'] = [
      {
        style: 'header',
        cells: [
          'Company',
          'Ledger Name',
          'Ledger Group',
          'From Date',
          'To Date',
          'Opening Balance',
          'Ledger Debit',
          'Ledger Credit',
          'Closing Balance',
          'Vouchers',
          'Flattened Lines',
        ],
      },
    ];

    for (const ledger of chosen) {
      const normalReport = computeNormalLedger(
        ledger,
        vouchers,
        { fromDate, toDate },
        ledgers,
        company.name,
      );
      const columnarReport = computeColumnarLedger(ledger, vouchers, { fromDate, toDate });

      summaryRows.push({
        style: 'normal',
        cells: [
          nonBlankText(company.name, 'Company'),
          nonBlankText(ledger.name),
          nonBlankText(ledger.parentGroup, 'Unclassified'),
          formatTallyDate(fromDate),
          formatTallyDate(toDate),
          round2(normalReport.openingBalance),
          round2(normalReport.ledgerTotalDebit),
          round2(normalReport.ledgerTotalCredit),
          round2(normalReport.closingBalance),
          normalReport.voucherCount,
          normalReport.rows.length,
        ],
      });

      if (batchMode === 'normal' || batchMode === 'both') {
        sheets.push(
          applyExcelExportHeading(buildNormalLedgerSheet(company, normalReport), {
            company,
            reportTitle: 'Ledger Statement (Standard)',
            ledgerName: ledger.name,
            masterType: ledger.parentGroup || 'Ledger',
            fromDate,
            toDate,
          }),
        );
      }
      if (batchMode === 'columnar' || batchMode === 'both') {
        sheets.push(
          applyExcelExportHeading(
            buildColumnarLedgerSheet(company, columnarReport, columnarConfig),
            {
              company,
              reportTitle: 'Ledger Statement (Columnar)',
              ledgerName: ledger.name,
              masterType: ledger.parentGroup || 'Ledger',
              fromDate,
              toDate,
            },
          ),
        );
      }
    }

    const indexSheet: WorksheetData = applyExcelExportHeading(
      {
        name: 'Summary Index',
        colWidths: [28, 30, 20, 12, 12, 16, 15, 15, 16, 12, 14],
        integerColumns: [9, 10],
        rows: summaryRows,
      },
      {
        company,
        reportTitle: `Batch Export Summary (${chosen.length} Ledgers)`,
        ledgerName: `Batch Selection (${chosen.length} Ledgers)`,
        masterType: 'Ledger Masters',
        fromDate,
        toDate,
      },
    );

    const workbookBlob = await generateXlsxWorkbookBlobAsync([indexSheet, ...sheets]);
    const slug = company.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 24);
    const filename = `${slug}-batch-${batchMode}-${fromDate}_to_${toDate}.xlsx`;
    triggerBlobDownload(workbookBlob, filename);
    onExportComplete(
      `Exported ${chosen.length} ledgers (${sheets.length + 1} flat sheets) to ${filename}`,
    );
    onClose();
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="batch-modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="batch-export-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-800">
              <div>
                <h2 id="batch-export-title" className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Batch Export Ledgers
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {company.name} · {fromDate} to {toDate}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close batch export dialog"
                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto px-6 py-5">
              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Worksheet Format (Flat Lookup-Ready Tables)
                </span>
                <div className="mt-2 inline-flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  {(
                    [
                      { id: 'normal', label: 'Normal (Flat)' },
                      { id: 'columnar', label: 'Columnar' },
                      { id: 'both', label: 'Both Flat & Columnar' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setBatchMode(opt.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        batchMode === opt.id
                          ? 'bg-tiffany-400 text-slate-950 font-semibold shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Select Ledgers ({activeSet.size} of {filteredLedgers.length})
                    {emptyFilteredCount > 0 && hideEmpty && (
                      <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                        ({emptyFilteredCount.toLocaleString()} filtered out)
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setHideEmpty((p) => !p)}
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                        hideEmpty
                          ? 'border-tiffany-500 bg-tiffany-50 text-tiffany-800 dark:bg-tiffany-950/60 dark:text-tiffany-300'
                          : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {hideEmpty ? 'Active Only' : 'All Ledgers'}
                    </button>
                    <button
                      type="button"
                      onClick={toggleAll}
                      className="text-xs font-medium text-tiffany-700 hover:text-tiffany-800 dark:text-tiffany-300 dark:hover:text-tiffany-200"
                    >
                      {allFilteredSelected ? 'Deselect matching' : `Select matching (${filteredLedgers.length})`}
                    </button>
                  </div>
                </div>

                <div className="relative mt-2">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Search ledger name, group, or GSTIN..."
                    className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-tiffany-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>

                <div className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                  {visibleLedgers.map((ledger) => {
                    const checked = activeSet.has(ledger.name);
                    return (
                      <button
                        key={ledger.name}
                        type="button"
                        onClick={() => toggleLedger(ledger.name)}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/70"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {checked ? (
                            <CheckSquare className="h-4 w-4 shrink-0 text-tiffany-600 dark:text-tiffany-400" />
                          ) : (
                            <Square className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                          )}
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                              {ledger.name}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {ledger.parentGroup}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                          {formatBalanceWithDrCr(ledger.openingBalance)}
                        </span>
                      </button>
                    );
                  })}
                  {filteredLedgers.length > visibleLedgers.length && (
                    <div className="px-3.5 py-2 text-center text-[11px] text-slate-500 dark:text-slate-400">
                      Showing first {visibleLedgers.length} of {filteredLedgers.length} matching ledgers. Refine search to narrow results.
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              <span className="text-xs text-slate-600 dark:text-slate-400">
                Creates 1 flat Summary Index + {batchMode === 'both' ? activeSet.size * 2 : activeSet.size}{' '}
                ledger sheets
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleBatchDownload()}
                  disabled={activeSet.size === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-tiffany-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-tiffany-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export Workbook (.xlsx)
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
