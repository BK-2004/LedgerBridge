import { motion } from 'motion/react';
import { RotateCcw } from 'lucide-react';
import type {
  ColumnarColumnKey,
  ColumnarConfig,
  ColumnarMode,
  TallyLedgerMaster,
} from '../types/tally';
import {
  COLUMNAR_GROUPED_COLUMNS,
  COLUMNAR_META_COLUMNS,
  DEFAULT_COLUMNAR_CONFIG,
} from '../utils/ledgerEngine';
import { SearchableSelect } from './SearchableSelect';

interface ColumnarConfigViewProps {
  config: ColumnarConfig;
  ledgers?: TallyLedgerMaster[];
  onChange: (next: ColumnarConfig) => void;
}

export function ColumnarConfigView({
  config,
  ledgers = [],
  onChange,
}: ColumnarConfigViewProps) {
  const toggleColumn = (key: ColumnarColumnKey) => {
    onChange({
      ...config,
      visibleColumns: {
        ...config.visibleColumns,
        [key]: !config.visibleColumns[key],
      },
    });
  };

  const setMode = (columnarMode: ColumnarMode) => {
    onChange({ ...config, columnarMode });
  };

  const f8EnabledCount = COLUMNAR_META_COLUMNS.filter(
    (c) => config.visibleColumns[c.key],
  ).length;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            Tally F8: Columnar Custom Report Configuration
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Configure TallyPrime &amp; Tally.ERP 9 F8 columnar report columns — Voucher Ref. No./Date,
            GSTIN/TIN, Registration Type, State, Quantity, Narration, and Gross Total. Normal Ledger
            exports always use the flat one-row-per-ledger-movement schema.
          </p>
        </div>
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          onClick={() => onChange(DEFAULT_COLUMNAR_CONFIG)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-amber-400 hover:bg-amber-50/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          Reset Defaults
        </motion.button>
      </div>

      {/* Type of Column */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Tally F8: Type of Column
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Matches TallyPrime &amp; Tally.ERP 9 Columnar Register Alteration options.
          </p>
        </div>

        <div className="mt-4 grid items-start gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setMode('grouped')}
            aria-pressed={config.columnarMode === 'grouped'}
            className={`rounded-lg border p-4 text-left transition-colors ${
              config.columnarMode === 'grouped'
                ? 'border-tiffany-500 bg-tiffany-50/70 dark:border-tiffany-400 dark:bg-tiffany-950/50'
                : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Grouped Tax &amp; Charge Columns
              </span>
              {config.columnarMode === 'grouped' && (
                <span className="font-mono text-xs font-semibold text-tiffany-700 dark:text-tiffany-300">
                  Active
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Taxable Value, CGST, SGST, IGST, VAT/CST, Freight, Discount, Round Off &amp; Other Contra.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMode('auto')}
            aria-pressed={config.columnarMode === 'auto'}
            className={`rounded-lg border p-4 text-left transition-colors ${
              config.columnarMode === 'auto'
                ? 'border-amber-500 bg-amber-50/60 dark:border-amber-400 dark:bg-amber-950/30'
                : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                All Items (Automatic Columns)
              </span>
              {config.columnarMode === 'auto' && (
                <span className="font-mono text-xs font-semibold text-amber-700 dark:text-amber-400">
                  Active
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Creates a dedicated column for every individual contra ledger found in the vouchers.
            </p>
          </button>

          <button
            type="button"
            onClick={() => setMode('single_col')}
            aria-pressed={config.columnarMode === 'single_col'}
            className={`rounded-lg border p-4 text-left transition-colors ${
              config.columnarMode === 'single_col'
                ? 'border-tiffany-500 bg-tiffany-50/70 dark:border-tiffany-400 dark:bg-tiffany-950/50'
                : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                All Items (In One Column)
              </span>
              {config.columnarMode === 'single_col' && (
                <span className="font-mono text-xs font-semibold text-tiffany-700 dark:text-tiffany-300">
                  Active
                </span>
              )}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Combines all contra accounts into a single compact Total Value column.
            </p>
          </button>

          <div
            className={`rounded-lg border p-4 text-left transition-colors ${
              config.columnarMode === 'ledger'
                ? 'border-tiffany-500 bg-tiffany-50/70 dark:border-tiffany-400 dark:bg-tiffany-950/50'
                : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
            }`}
          >
            <button
              type="button"
              onClick={() => setMode('ledger')}
              aria-pressed={config.columnarMode === 'ledger'}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Specific Ledger Column
              </span>
              {config.columnarMode === 'ledger' && (
                <span className="font-mono text-xs font-semibold text-tiffany-700 dark:text-tiffany-300">
                  Active
                </span>
              )}
            </button>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Isolates one selected ledger in its own column alongside All Other Ledgers.
            </p>
            {ledgers.length > 0 && (
              <div className="mt-2.5">
                <SearchableSelect
                  ariaLabel="Target Specific Ledger for Columnar"
                  value={config.targetLedgerName ?? ''}
                  onChange={(val) =>
                    onChange({ ...config, columnarMode: 'ledger', targetLedgerName: val })
                  }
                  placeholder="Pick ledger to isolate..."
                  searchPlaceholder="Search ledger..."
                  options={ledgers.slice(0, 400).map((l) => ({
                    value: l.name,
                    label: l.name,
                    sublabel: l.parentGroup,
                  }))}
                />
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Quantity &amp; Amount Options
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Include alternate units with quantities and show debit/credit direction beside ledger amounts.
            Rate details and item value can be enabled in the voucher columns above.
          </p>
        </div>
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 px-3.5 py-3 text-sm hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/70">
            <input
              type="checkbox"
              checked={Boolean(config.showAlternateUnits)}
              onChange={(e) => onChange({ ...config, showAlternateUnits: e.target.checked })}
              className="mt-0.5 h-4 w-4 rounded accent-tiffany-600 dark:accent-tiffany-400"
            />
            <span>
              <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">
                Show using alternate units
              </span>
              <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">
                Appends alternate quantity and unit to the quantity column when Tally provides them.
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 px-3.5 py-3 text-sm hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/70">
            <input
              type="checkbox"
              checked={Boolean(config.showDrCrWithAmounts)}
              onChange={(e) => onChange({ ...config, showDrCrWithAmounts: e.target.checked })}
              className="mt-0.5 h-4 w-4 rounded accent-tiffany-600 dark:accent-tiffany-400"
            />
            <span>
              <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">
                Show ledger amounts with Dr/Cr
              </span>
              <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">
                Adds the debit/credit side to grouped and individual ledger amount cells.
              </span>
            </span>
          </label>
        </div>
      </section>

      {/* Authentic Tally F8 Voucher & Party Columns */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Tally F8 Voucher &amp; Party Detail Columns
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Controls which Tally voucher fields appear in Columnar Report exports.
            </p>
          </div>
          <span className="text-xs font-medium text-amber-700 tabular-nums dark:text-amber-400">
            {f8EnabledCount} of {COLUMNAR_META_COLUMNS.length} enabled
          </span>
        </div>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {COLUMNAR_META_COLUMNS.map((col) => {
            const checked = config.visibleColumns[col.key];
            const isLocked = col.key === 'date' || col.key === 'particulars';
            return (
              <label
                key={col.key}
                className={`flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-sm transition-colors ${
                  checked
                    ? 'border-tiffany-300 bg-tiffany-50/50 text-slate-900 dark:border-tiffany-700/70 dark:bg-tiffany-950/40 dark:text-slate-100'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                } ${isLocked ? 'cursor-not-allowed opacity-75' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/70'}`}
              >
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={isLocked}
                    onChange={() => toggleColumn(col.key)}
                    className="h-4 w-4 rounded border-slate-300 accent-tiffany-600 dark:border-slate-600 dark:accent-tiffany-400"
                  />
                  <span className="text-xs font-medium sm:text-sm">{col.label}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                  {col.numeric ? 'Num' : 'Text'}
                </span>
              </label>
            );
          })}
        </div>
      </section>

      {/* Grouped Mode Buckets */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Grouped Tax &amp; Charge Columns
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Applies when <strong>Grouped Tax &amp; Charge Columns</strong> mode is active.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={config.includeZeroTaxColumns}
              onChange={(e) =>
                onChange({ ...config, includeZeroTaxColumns: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 accent-tiffany-600 dark:border-slate-600 dark:accent-tiffany-400"
            />
            Keep zero-value columns
          </label>
        </div>

        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {COLUMNAR_GROUPED_COLUMNS.map((col) => {
            const checked = config.visibleColumns[col.key];
            return (
              <label
                key={col.key}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-sm transition-colors ${
                  checked
                    ? 'border-amber-200 bg-amber-50/40 text-slate-900 dark:border-amber-800/60 dark:bg-amber-950/20 dark:text-slate-100'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400'
                } hover:bg-slate-50 dark:hover:bg-slate-800/70`}
              >
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleColumn(col.key)}
                    className="h-4 w-4 rounded border-slate-300 accent-amber-600 dark:border-slate-600 dark:accent-amber-400"
                  />
                  <span className="text-xs font-medium sm:text-sm">{col.label}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                  Num
                </span>
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}
