import type {
  ColumnarColumnKey,
  ColumnarConfig,
  ColumnarGroupedKey,
  ColumnarLedgerReport,
  ColumnarLedgerRow,
  ColumnarTotals,
  LedgerAdjustmentState,
  NormalLedgerReport,
  NormalLedgerRow,
  TallyCompany,
  TallyLedgerMaster,
  TallyVoucher,
  VoucherType,
} from '../types/tally';

export const DEFAULT_ADJUSTMENT_STATE: LedgerAdjustmentState = {
  excludedVoucherIds: [],
  openingBalanceOverride: null,
  narrationOverrides: {},
  manualAdjustments: [],
  drCrFilter: 'all',
  minAmount: null,
  sortOrder: 'asc',
};

export const DEFAULT_COLUMNAR_CONFIG: ColumnarConfig = {
  // Default to grouped columns to avoid sparse one-column-per-ledger sheets; 'auto' remains available for Tally F8 custom reports
  columnarMode: 'grouped',
  visibleColumns: {
    date: true,
    particulars: true,
    buyerName: true,
    buyerAddress: true,
    consigneeName: true,
    consigneeAddress: true,
    voucherType: true,
    voucherNumber: true,
    referenceNumber: true,
    referenceDate: true,
    partyGstin: true,
    taxRegistrationNumber: true,
    serviceTaxNumber: true,
    panNumber: true,
    cstNumber: true,
    exciseNumber: true,
    lbtNumber: true,
    gstRegistrationType: false,
    stateName: false,
    placeOfSupply: false,
    orderDetails: false,
    stockItems: false,
    hsnCode: false,
    itemRate: true,
    quantity: true,
    itemValue: true,
    billDetails: false,
    costCentre: false,
    bankMode: false,
    enteredBy: false,
    narration: true,
    grossTotal: true,
    // Used when columnarMode === 'grouped'
    taxableValue: true,
    cgst: true,
    sgst: true,
    igst: true,
    vatOrCst: true,
    freightCharges: true,
    discount: true,
    roundOff: true,
    otherContra: true,
  },
  showNarrationInNormal: true,
  showCostCentreInNormal: false,
  includeZeroTaxColumns: false,
  showAlternateUnits: true,
  showDrCrWithAmounts: true,
  includeInventoryInPreload: false,
};

export interface ColumnarColumnMeta {
  key: ColumnarColumnKey;
  label: string;
  shortLabel: string;
  align: 'left' | 'right';
  numeric: boolean;
  category: 'f8_meta' | 'totals' | 'tax' | 'charges';
}

/**
 * Tally F8: Columnar Register options (including F12 & XML inventory/order/bill/bank details) + grouped report columns.
 */
export const COLUMNAR_META_COLUMNS: ColumnarColumnMeta[] = [
  { key: 'date', label: 'Date', shortLabel: 'Date', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'particulars', label: 'Particulars / Party', shortLabel: 'Particulars', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'buyerName', label: 'Show Buyer / Supplier Name', shortLabel: 'Buyer/Supplier', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'buyerAddress', label: "Show Buyer / Supplier's Address", shortLabel: 'Buyer Address', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'consigneeName', label: 'Show Consignee / Party Name', shortLabel: 'Consignee', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'consigneeAddress', label: "Show Consignee / Party's Address", shortLabel: 'Consignee Addr', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'voucherType', label: 'Show Voucher Type', shortLabel: 'Vch Type', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'voucherNumber', label: 'Show Voucher Number', shortLabel: 'Vch No.', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'referenceNumber', label: 'Show Voucher Reference Number', shortLabel: 'Ref No.', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'referenceDate', label: 'Show Voucher Reference Date', shortLabel: 'Ref Date', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'partyGstin', label: "Show Party's GSTIN / UIN", shortLabel: 'GSTIN / UIN', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'taxRegistrationNumber', label: "Show Party's Tax Reg. No. (VAT/TIN)", shortLabel: 'Tax Reg. No.', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'serviceTaxNumber', label: 'Show Service Tax Reg. No.', shortLabel: 'Service Tax No.', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'panNumber', label: 'Show PAN', shortLabel: 'PAN', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'cstNumber', label: 'Show CST Number', shortLabel: 'CST No.', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'exciseNumber', label: 'Show Excise Registration No.', shortLabel: 'Excise No.', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'lbtNumber', label: 'Show LBT Registration No.', shortLabel: 'LBT No.', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'gstRegistrationType', label: 'Show GST Registration Type', shortLabel: 'Reg. Type', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'stateName', label: 'Show State', shortLabel: 'State', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'placeOfSupply', label: 'Show Place of Supply', shortLabel: 'Place of Supply', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'orderDetails', label: 'Show Order Details (No. & Date)', shortLabel: 'Order Details', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'stockItems', label: 'Show Inventory Stock Items', shortLabel: 'Stock Items', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'hsnCode', label: 'Show HSN / SAC Code', shortLabel: 'HSN / SAC', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'itemRate', label: 'Show Rate Details (Per-Unit Price)', shortLabel: 'Rate / Unit Price', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'quantity', label: 'Show Quantity Details', shortLabel: 'Quantity', align: 'right', numeric: false, category: 'f8_meta' },
  { key: 'itemValue', label: 'Show Item Value', shortLabel: 'Item Value', align: 'right', numeric: true, category: 'totals' },
  { key: 'billDetails', label: 'Show Bill-wise Details', shortLabel: 'Bill Ref', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'costCentre', label: 'Show Cost Centre Details', shortLabel: 'Cost Centre', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'bankMode', label: 'Show Bank / Payment Mode', shortLabel: 'Bank / Mode', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'enteredBy', label: 'Show Entered By / Vch Class', shortLabel: 'Entered By', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'narration', label: 'Show Voucher Narration', shortLabel: 'Narration', align: 'left', numeric: false, category: 'f8_meta' },
  { key: 'grossTotal', label: 'Show Gross Total', shortLabel: 'Gross Total', align: 'right', numeric: true, category: 'totals' },
];

export const COLUMNAR_GROUPED_COLUMNS: ColumnarColumnMeta[] = [
  { key: 'taxableValue', label: 'Taxable / Trading Value', shortLabel: 'Taxable Val', align: 'right', numeric: true, category: 'totals' },
  { key: 'cgst', label: 'CGST', shortLabel: 'CGST', align: 'right', numeric: true, category: 'tax' },
  { key: 'sgst', label: 'SGST / UTGST', shortLabel: 'SGST', align: 'right', numeric: true, category: 'tax' },
  { key: 'igst', label: 'IGST', shortLabel: 'IGST', align: 'right', numeric: true, category: 'tax' },
  { key: 'vatOrCst', label: 'VAT / CST', shortLabel: 'VAT / CST', align: 'right', numeric: true, category: 'tax' },
  { key: 'freightCharges', label: 'Freight & Packing', shortLabel: 'Freight', align: 'right', numeric: true, category: 'charges' },
  { key: 'discount', label: 'Discount', shortLabel: 'Discount', align: 'right', numeric: true, category: 'charges' },
  { key: 'roundOff', label: 'Round Off', shortLabel: 'Round Off', align: 'right', numeric: true, category: 'charges' },
  { key: 'otherContra', label: 'Bank / Other Contra', shortLabel: 'Other Contra', align: 'right', numeric: true, category: 'totals' },
];

export const COLUMNAR_COLUMNS: ColumnarColumnMeta[] = [
  ...COLUMNAR_META_COLUMNS,
  ...COLUMNAR_GROUPED_COLUMNS,
];

export interface ResolvedColumnarColumn {
  id: string;
  label: string;
  shortLabel: string;
  align: 'left' | 'right';
  numeric: boolean;
  kind: 'static' | 'dynamic';
  staticKey?: ColumnarColumnKey;
  dynamicLedgerName?: string;
}

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

function normalizeKeyPart(value: string | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
}

/**
 * Dual-seed FNV-1a 64-bit hex hash (pure JS, deterministic across runtimes & browsers).
 */
function deterministicHash12(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  const part1 = h1.toString(16).toUpperCase().padStart(8, '0');
  const part2 = (h2 >>> 16).toString(16).toUpperCase().padStart(4, '0');
  return `${part1}${part2}`;
}

/**
 * Deterministic, collision-resistant nonblank text Entry ID suitable for XLOOKUP/VLOOKUP/HLOOKUP.
 * Primary basis: company + voucher masterId (MASTERID / VOUCHERKEY / GUID).
 * Fallback basis: company + ISO date + voucher type + voucher number.
 */
export function buildDeterministicEntryId(voucher: {
  companyName: string;
  masterId?: string;
  date: string;
  voucherType: string;
  voucherNumber: string;
}): string {
  const companyNorm = normalizeKeyPart(voucher.companyName) || 'COMPANY';
  const masterNorm = normalizeKeyPart(voucher.masterId);

  const basis = masterNorm
    ? `MASTER|${companyNorm}|${masterNorm}`
    : `FALLBACK|${companyNorm}|${normalizeKeyPart(voucher.date)}|${normalizeKeyPart(voucher.voucherType)}|${normalizeKeyPart(voucher.voucherNumber)}`;

  return `ENT-${deterministicHash12(basis)}`;
}

export function buildLineKey(entryId: string, lineNumber: number): string {
  return `${entryId}-L${String(lineNumber).padStart(2, '0')}`;
}

export function nonBlankText(value: string | undefined, fallback = 'N/A'): string {
  const clean = (value ?? '').trim();
  return clean.length > 0 ? clean : fallback;
}

/**
 * Formats a number in Indian currency style (e.g. 12,45,800.50).
 */
export function formatIndianCurrency(amount: number, showZero = false): string {
  const rounded = round2(Math.abs(amount));
  if (rounded === 0 && !showZero) {
    return '—';
  }
  const [intPart, decPart] = rounded.toFixed(2).split('.');
  let formattedInt = intPart;
  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3);
    const rest = intPart.slice(0, -3);
    formattedInt = `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${lastThree}`;
  }
  return `${formattedInt}.${decPart}`;
}

export function formatSignedIndianCurrency(amount: number): string {
  const rounded = round2(amount);
  if (rounded === 0) return '0.00';
  const prefix = rounded < 0 ? '-' : '';
  return `${prefix}${formatIndianCurrency(rounded, true)}`;
}

export function formatBalanceWithDrCr(balance: number): string {
  const rounded = round2(balance);
  if (rounded === 0) return '0.00';
  const suffix = rounded > 0 ? 'Dr' : 'Cr';
  return `${formatIndianCurrency(rounded, true)} ${suffix}`;
}

export function formatTallyDate(isoDate: string): string {
  if (!isoDate) return '—';
  const clean = isoDate.trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return `${m[3]}-${m[2]}-${m[1]}`;
  }
  if (/^\d{8}$/.test(clean)) {
    return `${clean.slice(6, 8)}-${clean.slice(4, 6)}-${clean.slice(0, 4)}`;
  }
  return clean;
}

export function formatTimestampDdMmYyyy(input: string | number | Date): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return String(input);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}-${mm}-${yyyy} ${hh}:${min}:${ss}`;
}

export interface LedgerFilterOptions {
  fromDate: string;
  toDate: string;
  voucherType?: VoucherType | 'All';
  searchQuery?: string;
  adjustments?: LedgerAdjustmentState;
}

function sameLedgerName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function matchesSearch(voucher: TallyVoucher, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (voucher.voucherNumber.toLowerCase().includes(q)) return true;
  if ((voucher.referenceNumber ?? '').toLowerCase().includes(q)) return true;
  if (voucher.voucherType.toLowerCase().includes(q)) return true;
  if (voucher.partyLedgerName.toLowerCase().includes(q)) return true;
  if ((voucher.partyGstinOrTin ?? '').toLowerCase().includes(q)) return true;
  if (voucher.narration.toLowerCase().includes(q)) return true;
  if (buildDeterministicEntryId(voucher).toLowerCase().includes(q)) return true;
  return voucher.entries.some((e) => e.ledgerName.toLowerCase().includes(q));
}

/**
 * Infers a parent/group label when a ledger referenced in a voucher is absent from the ledger master map.
 */
function inferLedgerGroup(ledgerName: string): string {
  const lower = ledgerName.toLowerCase();
  if (lower.includes('bank')) return 'Bank Accounts';
  if (lower === 'cash' || lower.includes('petty cash')) return 'Cash-in-Hand';
  if (lower.includes('cgst') || lower.includes('sgst') || lower.includes('igst') || lower.includes('vat') || lower.includes('cst') || lower.includes('tds')) {
    return 'Duties & Taxes';
  }
  if (lower.includes('sales')) return 'Sales Accounts';
  if (lower.includes('purchase')) return 'Purchase Accounts';
  if (lower.includes('freight') || lower.includes('packing') || lower.includes('discount') || lower.includes('rent') || lower.includes('round off')) {
    return 'Indirect Expenses';
  }
  return 'Unclassified';
}

/**
 * Flattens every matching voucher into one row per ledger movement so split payments/receipts
 * with multiple ledgers remain separate rows, repeating the deterministic Entry ID and full
 * voucher context (Company, ISO Date, Voucher Type, Voucher Number, Reference, Narration) on every line.
 *
 * Passing `ledger = null` flattens all vouchers for `companyName` in the date range.
 */
export function computeNormalLedger(
  ledger: TallyLedgerMaster | null,
  vouchers: TallyVoucher[],
  filters: LedgerFilterOptions,
  allLedgers: TallyLedgerMaster[] = [],
  companyNameOverride?: string,
): NormalLedgerReport {
  const companyName = ledger?.companyName ?? companyNameOverride ?? vouchers[0]?.companyName ?? 'Company';

  const groupLookup = new Map<string, string>();
  for (const master of allLedgers) {
    if (master.companyName === companyName) {
      groupLookup.set(master.name.toLowerCase(), nonBlankText(master.parentGroup, 'Unclassified'));
    }
  }
  if (ledger) {
    groupLookup.set(ledger.name.toLowerCase(), nonBlankText(ledger.parentGroup, 'Unclassified'));
  }

  const companyVouchers = vouchers
    .filter((v) => {
      if (v.companyName !== companyName) return false;
      if (!ledger) return true;
      return v.entries.some((e) => sameLedgerName(e.ledgerName, ledger.name));
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.voucherNumber.localeCompare(b.voucherNumber) ||
        (a.masterId ?? a.id).localeCompare(b.masterId ?? b.id),
    );

  const adj = filters.adjustments;
  const excludedSet = new Set(adj?.excludedVoucherIds ?? []);

  // Opening balance for the selected ledger (includes pre-period vouchers unless overridden)
  let openingBalance = ledger ? ledger.openingBalance : 0;
  if (ledger) {
    if (adj && adj.openingBalanceOverride !== null && Number.isFinite(adj.openingBalanceOverride)) {
      openingBalance = round2(adj.openingBalanceOverride);
    } else {
      for (const v of companyVouchers) {
        if (excludedSet.has(v.id)) continue;
        if (v.date < filters.fromDate) {
          for (const entry of v.entries) {
            if (sameLedgerName(entry.ledgerName, ledger.name)) {
              openingBalance = round2(openingBalance + entry.amount);
            }
          }
        }
      }
    }
  }

  let totalDebit = 0;
  let totalCredit = 0;
  let ledgerTotalDebit = 0;
  let ledgerTotalCredit = 0;
  let closingBalance = openingBalance;
  let voucherCount = 0;
  const rows: NormalLedgerRow[] = [];

  for (const v of companyVouchers) {
    if (excludedSet.has(v.id)) continue;
    if (v.date < filters.fromDate || v.date > filters.toDate) continue;
    if (filters.voucherType && filters.voucherType !== 'All' && v.voucherType !== filters.voucherType) {
      continue;
    }
    if (filters.searchQuery && !matchesSearch(v, filters.searchQuery)) {
      continue;
    }

    const nonZeroEntries = v.entries.filter((e) => round2(e.amount) !== 0);
    if (nonZeroEntries.length === 0) continue;

    if (adj && ledger) {
      const targetNet = round2(
        nonZeroEntries
          .filter((e) => sameLedgerName(e.ledgerName, ledger.name))
          .reduce((s, e) => s + e.amount, 0),
      );
      if (adj.drCrFilter === 'Dr' && targetNet <= 0) continue;
      if (adj.drCrFilter === 'Cr' && targetNet >= 0) continue;
      if (adj.minAmount !== null && Math.abs(targetNet) < adj.minAmount) continue;
    } else if (adj && !ledger && adj.minAmount !== null) {
      const maxAmt = Math.max(...nonZeroEntries.map((e) => Math.abs(e.amount)));
      if (maxAmt < adj.minAmount) continue;
    }

    voucherCount += 1;
    const entryId = buildDeterministicEntryId(v);
    const voucherCompany = nonBlankText(v.companyName, companyName);
    const voucherDate = nonBlankText(v.date, filters.fromDate);
    const voucherNumber = nonBlankText(v.voucherNumber, 'N/A');
    const referenceNumber = nonBlankText(v.referenceNumber, 'N/A');
    const overriddenNarration = adj?.narrationOverrides[v.id];
    const narration = nonBlankText(
      overriddenNarration !== undefined ? overriddenNarration : v.narration,
      'N/A',
    );

    nonZeroEntries.forEach((entry, idx) => {
      const lineNumber = idx + 1;
      const signedAmount = round2(entry.amount);
      if (adj && !ledger) {
        if (adj.drCrFilter === 'Dr' && signedAmount <= 0) return;
        if (adj.drCrFilter === 'Cr' && signedAmount >= 0) return;
      }
      const debit = signedAmount > 0 ? signedAmount : 0;
      const credit = signedAmount < 0 ? round2(Math.abs(signedAmount)) : 0;
      const drCr: 'Dr' | 'Cr' = signedAmount >= 0 ? 'Dr' : 'Cr';
      const ledgerGroup =
        groupLookup.get(entry.ledgerName.toLowerCase()) ?? inferLedgerGroup(entry.ledgerName);
      const isSelectedLedger = Boolean(ledger && sameLedgerName(entry.ledgerName, ledger.name));

      totalDebit = round2(totalDebit + debit);
      totalCredit = round2(totalCredit + credit);

      if (isSelectedLedger) {
        ledgerTotalDebit = round2(ledgerTotalDebit + debit);
        ledgerTotalCredit = round2(ledgerTotalCredit + credit);
        closingBalance = round2(closingBalance + signedAmount);
      }

      rows.push({
        entryId,
        lineKey: buildLineKey(entryId, lineNumber),
        lineNumber,
        voucherId: v.id,
        companyName: voucherCompany,
        date: voucherDate,
        voucherType: v.voucherType,
        voucherNumber,
        referenceNumber,
        ledgerName: nonBlankText(entry.ledgerName, 'Unnamed Ledger'),
        ledgerGroup,
        signedAmount,
        debit,
        credit,
        drCr,
        narration,
        costCentre: entry.costCentre,
        isSelectedLedger,
        voucher: v,
      });
    });
  }

  // Append manual adjustment entries when adjusting a specific ledger
  if (adj && adj.manualAdjustments.length > 0 && ledger) {
    for (const m of adj.manualAdjustments) {
      if (m.date < filters.fromDate || m.date > filters.toDate) continue;
      if (filters.voucherType && filters.voucherType !== 'All' && m.voucherType !== filters.voucherType) {
        continue;
      }
      const signedAmount = round2(m.signedAmount);
      if (signedAmount === 0) continue;
      if (adj.drCrFilter === 'Dr' && signedAmount <= 0) continue;
      if (adj.drCrFilter === 'Cr' && signedAmount >= 0) continue;
      if (adj.minAmount !== null && Math.abs(signedAmount) < adj.minAmount) continue;

      const syntheticVoucher: TallyVoucher = {
        id: m.id,
        companyName,
        date: m.date,
        voucherType: m.voucherType || 'Journal',
        voucherNumber: m.voucherNumber || 'ADJ-1',
        partyLedgerName: m.particulars || 'Adjustment',
        narration: m.narration || 'In-app reconciliation adjustment',
        entries: [
          { ledgerName: ledger.name, amount: signedAmount },
          { ledgerName: m.particulars || 'Suspense / Adjustment', amount: -signedAmount },
        ],
      };

      voucherCount += 1;
      const entryId = buildDeterministicEntryId(syntheticVoucher);
      const debit = signedAmount > 0 ? signedAmount : 0;
      const credit = signedAmount < 0 ? round2(Math.abs(signedAmount)) : 0;
      const drCr: 'Dr' | 'Cr' = signedAmount >= 0 ? 'Dr' : 'Cr';

      totalDebit = round2(totalDebit + debit);
      totalCredit = round2(totalCredit + credit);
      ledgerTotalDebit = round2(ledgerTotalDebit + debit);
      ledgerTotalCredit = round2(ledgerTotalCredit + credit);
      closingBalance = round2(closingBalance + signedAmount);

      rows.push({
        entryId,
        lineKey: buildLineKey(entryId, 1),
        lineNumber: 1,
        voucherId: m.id,
        companyName,
        date: m.date,
        voucherType: syntheticVoucher.voucherType,
        voucherNumber: syntheticVoucher.voucherNumber,
        referenceNumber: 'ADJ',
        ledgerName: ledger.name,
        ledgerGroup: nonBlankText(ledger.parentGroup, 'Unclassified'),
        signedAmount,
        debit,
        credit,
        drCr,
        narration: syntheticVoucher.narration,
        isSelectedLedger: true,
        voucher: syntheticVoucher,
      });
    }
  }

  if (adj?.sortOrder === 'desc') {
    rows.sort((a, b) => b.date.localeCompare(a.date) || b.voucherNumber.localeCompare(a.voucherNumber));
  }

  return {
    ledger,
    companyName,
    fromDate: filters.fromDate,
    toDate: filters.toDate,
    openingBalance,
    rows,
    voucherCount,
    totalDebit,
    totalCredit,
    ledgerTotalDebit,
    ledgerTotalCredit,
    closingBalance,
  };
}

export function classifyContraLedger(ledgerName: string): ColumnarGroupedKey {
  const lower = ledgerName.toLowerCase();
  const isTaxPrefix =
    lower.startsWith('output ') ||
    lower.startsWith('input ') ||
    lower.startsWith('cgst') ||
    lower.startsWith('sgst') ||
    lower.startsWith('utgst') ||
    lower.startsWith('igst') ||
    lower.startsWith('vat') ||
    lower.startsWith('cst');

  if (!isTaxPrefix && (lower.includes('sales') || lower.includes('purchase') || lower.includes('service'))) {
    return 'taxableValue';
  }
  if (lower.includes('cgst')) return 'cgst';
  if (lower.includes('sgst') || lower.includes('utgst')) return 'sgst';
  if (lower.includes('igst')) return 'igst';
  if (lower.includes('vat') || lower.includes('cst')) return 'vatOrCst';
  if (lower.includes('freight') || lower.includes('packing') || lower.includes('transport') || lower.includes('shipping')) {
    return 'freightCharges';
  }
  if (lower.includes('discount') || lower.includes('rebate')) return 'discount';
  if (lower.includes('round off') || lower.includes('rounding')) return 'roundOff';
  return 'otherContra';
}

export function isLedgerActiveInYear(
  ledger: TallyLedgerMaster,
  voucherCountInPeriod = 0,
): boolean {
  const hasOpening = Math.abs(ledger.openingBalance) >= 0.01;
  const hasClosing =
    ledger.closingBalance !== undefined && Math.abs(ledger.closingBalance) >= 0.01;
  return hasOpening || hasClosing || voucherCountInPeriod > 0;
}

export interface LedgerPeriodActivity {
  openingBalance: number;
  closingBalance: number;
  periodVoucherCount: number;
  active: boolean;
}

/**
 * Computes opening balance, closing balance, and voucher count strictly for [fromDate, toDate],
 * marking a ledger inactive (filtered out) when it has zero transactions and zero opening & closing
 * balance in the selected period.
 */
export function computeLedgerPeriodActivityIndex(
  ledgers: TallyLedgerMaster[],
  vouchers: TallyVoucher[],
  fromDate: string,
  toDate: string,
  fullVouchersLoaded = false,
  loadedLedgerNames?: Set<string>,
): Map<string, LedgerPeriodActivity> {
  const stats = new Map<string, { preNet: number; periodNet: number; periodCount: number; totalCount: number }>();

  for (const v of vouchers) {
    const touchedPeriod = new Set<string>();
    for (const e of v.entries) {
      const k = e.ledgerName.trim().toLowerCase();
      let st = stats.get(k);
      if (!st) {
        st = { preNet: 0, periodNet: 0, periodCount: 0, totalCount: 0 };
        stats.set(k, st);
      }
      st.totalCount += 1;
      if (v.date < fromDate) {
        st.preNet = round2(st.preNet + e.amount);
      } else if (v.date <= toDate) {
        st.periodNet = round2(st.periodNet + e.amount);
        if (!touchedPeriod.has(k)) {
          touchedPeriod.add(k);
          st.periodCount += 1;
        }
      }
    }
  }

  const index = new Map<string, LedgerPeriodActivity>();
  for (const l of ledgers) {
    const k = l.name.trim().toLowerCase();
    const st = stats.get(k);
    const periodOpening = round2(l.openingBalance + (st?.preNet ?? 0));
    const hasLedgerVouchers =
      fullVouchersLoaded ||
      (loadedLedgerNames?.has(k) ?? false) ||
      (st?.totalCount ?? 0) > 0;
    const periodClosing =
      hasLedgerVouchers || l.closingBalance === undefined
        ? round2(periodOpening + (st?.periodNet ?? 0))
        : round2(l.closingBalance);
    const periodVoucherCount = st?.periodCount ?? 0;
    const active =
      periodVoucherCount > 0 ||
      Math.abs(periodOpening) >= 0.01 ||
      Math.abs(periodClosing) >= 0.01;
    index.set(k, {
      openingBalance: periodOpening,
      closingBalance: periodClosing,
      periodVoucherCount,
      active,
    });
  }
  return index;
}

export function computeColumnarLedger(
  ledger: TallyLedgerMaster | null,
  vouchers: TallyVoucher[],
  filters: LedgerFilterOptions,
  companyNameOverride?: string,
): ColumnarLedgerReport {
  const companyName =
    ledger?.companyName ?? companyNameOverride ?? vouchers[0]?.companyName ?? 'Company';
  const adj = filters.adjustments;
  const excludedSet = new Set(adj?.excludedVoucherIds ?? []);

  const relevantVouchers = vouchers
    .filter(
      (v) =>
        !excludedSet.has(v.id) &&
        v.companyName === companyName &&
        v.date >= filters.fromDate &&
        v.date <= filters.toDate &&
        (!ledger || v.entries.some((e) => sameLedgerName(e.ledgerName, ledger.name))),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.voucherNumber.localeCompare(b.voucherNumber));

  const totals: ColumnarTotals = {
    grossTotal: 0,
    itemValue: 0,
    taxableValue: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    vatOrCst: 0,
    freightCharges: 0,
    discount: 0,
    roundOff: 0,
    otherContra: 0,
    dynamicLedgers: {},
    groupedDrCr: {},
    dynamicLedgerDrCr: {},
  };
  const totalsSignedBuckets: Record<ColumnarGroupedKey, number> = {
    taxableValue: 0,
    cgst: 0,
    sgst: 0,
    igst: 0,
    vatOrCst: 0,
    freightCharges: 0,
    discount: 0,
    roundOff: 0,
    otherContra: 0,
  };
  const totalsSignedDynamic: Record<string, number> = {};

  const rows: ColumnarLedgerRow[] = [];
  const dynamicLedgerOrder: string[] = [];
  const dynamicLedgerSet = new Set<string>();

  for (const v of relevantVouchers) {
    if (filters.voucherType && filters.voucherType !== 'All' && v.voucherType !== filters.voucherType) {
      continue;
    }
    if (filters.searchQuery && !matchesSearch(v, filters.searchQuery)) {
      continue;
    }

    const partyEntry = v.entries.find((e) => sameLedgerName(e.ledgerName, v.partyLedgerName));
    const voucherDebitTotal = round2(
      v.entries.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0),
    );
    const targetNet = ledger
      ? round2(
          v.entries
            .filter((e) => sameLedgerName(e.ledgerName, ledger.name))
            .reduce((sum, e) => sum + e.amount, 0),
        )
      : round2(partyEntry ? partyEntry.amount : voucherDebitTotal);
    if (targetNet === 0 && voucherDebitTotal === 0) continue;
    if (adj?.drCrFilter === 'Dr' && targetNet <= 0) continue;
    if (adj?.drCrFilter === 'Cr' && targetNet >= 0) continue;
    if (
      adj?.minAmount !== null &&
      adj?.minAmount !== undefined &&
      Math.abs(targetNet || voucherDebitTotal) < adj.minAmount
    ) {
      continue;
    }

    const isTradingLedger =
      !ledger || ledger.parentGroup === 'Sales Accounts' || ledger.parentGroup === 'Purchase Accounts';
    const grossTotal = round2(
      isTradingLedger && partyEntry
        ? Math.abs(partyEntry.amount)
        : Math.abs(targetNet || voucherDebitTotal),
    );

    const overriddenNarration = adj?.narrationOverrides[v.id];
    const row: ColumnarLedgerRow = {
      entryId: buildDeterministicEntryId(v),
      voucherId: v.id,
      companyName: nonBlankText(v.companyName, companyName),
      date: v.date,
      particulars: nonBlankText(
        isTradingLedger
          ? v.partyLedgerName || v.entries[0]?.ledgerName
          : v.entries
              .filter((e) => !ledger || !sameLedgerName(e.ledgerName, ledger.name))
              .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0]?.ledgerName ?? v.partyLedgerName,
        'Unnamed Party',
      ),
      buyerName: nonBlankText(v.buyerName || v.partyLedgerName, 'N/A'),
      buyerAddress: nonBlankText(v.buyerAddress ?? ledger?.address, 'N/A'),
      consigneeName: nonBlankText(v.consigneeName || v.partyLedgerName, 'N/A'),
      consigneeAddress: nonBlankText(v.consigneeAddress ?? v.buyerAddress ?? ledger?.address, 'N/A'),
      voucherType: v.voucherType,
      voucherNumber: nonBlankText(v.voucherNumber, 'N/A'),
      referenceNumber: nonBlankText(v.referenceNumber, 'N/A'),
      referenceDate: nonBlankText(v.referenceDate, 'N/A'),
      partyGstin: nonBlankText(v.partyGstinOrTin ?? ledger?.gstinOrTin, 'N/A'),
      taxRegistrationNumber: nonBlankText(
        v.taxRegistrationNumber ?? ledger?.taxRegistrationNumber,
        'N/A',
      ),
      serviceTaxNumber: nonBlankText(v.serviceTaxNumber ?? ledger?.serviceTaxNumber, 'N/A'),
      panNumber: nonBlankText(v.pan ?? ledger?.pan, 'N/A'),
      cstNumber: nonBlankText(v.cstNumber ?? ledger?.cstNumber, 'N/A'),
      exciseNumber: nonBlankText(v.exciseNumber ?? ledger?.exciseNumber, 'N/A'),
      lbtNumber: nonBlankText(v.lbtNumber ?? ledger?.lbtNumber, 'N/A'),
      gstRegistrationType: nonBlankText(v.gstRegistrationType ?? ledger?.gstRegistrationType, 'N/A'),
      stateName: nonBlankText(v.stateName ?? ledger?.state, 'N/A'),
      placeOfSupply: nonBlankText(v.placeOfSupply ?? v.stateName ?? ledger?.state, 'N/A'),
      orderDetails: nonBlankText(v.orderDetails, 'N/A'),
      stockItems: nonBlankText(v.stockItemsSummary, 'N/A'),
      hsnCode: nonBlankText(v.hsnSummary, 'N/A'),
      itemRate: nonBlankText(v.itemRateSummary, 'N/A'),
      quantity: nonBlankText(
        v.quantitySummary || (v.quantity ? `${v.quantity} ${v.unit ?? ''}`.trim() : ''),
        'N/A',
      ),
      alternateQuantity: nonBlankText(v.alternateQtySummary, ''),
      itemValue: round2(v.itemValue ?? 0),
      billDetails: nonBlankText(v.billDetails, 'N/A'),
      costCentre: nonBlankText(
        v.costCentres || v.entries.map((e) => e.costCentre).filter(Boolean).join(', '),
        'N/A',
      ),
      bankMode: nonBlankText(v.bankDetails, 'N/A'),
      enteredBy: nonBlankText(v.enteredBy, 'N/A'),
      narration: nonBlankText(overriddenNarration !== undefined ? overriddenNarration : v.narration, 'N/A'),
      grossTotal,
      taxableValue: 0,
      cgst: 0,
      sgst: 0,
      igst: 0,
      vatOrCst: 0,
      freightCharges: 0,
      discount: 0,
      roundOff: 0,
      otherContra: 0,
      dynamicLedgers: {},
      groupedDrCr: {},
      dynamicLedgerDrCr: {},
      drCr: targetNet >= 0 ? 'Dr' : 'Cr',
      voucher: v,
    };

    const signedDynamic: Record<string, number> = {};
    const signedBucket: Partial<Record<ColumnarGroupedKey, number>> = {};

    const entriesToBucket =
      !ledger
        ? partyEntry
          ? v.entries.filter((e) => !sameLedgerName(e.ledgerName, partyEntry.ledgerName))
          : v.entries
        : isTradingLedger
          ? v.entries.filter((e) => !sameLedgerName(e.ledgerName, v.partyLedgerName))
          : v.entries.filter((e) => !sameLedgerName(e.ledgerName, ledger.name));

    for (const entry of entriesToBucket) {
      const val = round2(Math.abs(entry.amount));
      if (val === 0) continue;

      if (!dynamicLedgerSet.has(entry.ledgerName)) {
        dynamicLedgerSet.add(entry.ledgerName);
        dynamicLedgerOrder.push(entry.ledgerName);
      }
      row.dynamicLedgers[entry.ledgerName] = round2((row.dynamicLedgers[entry.ledgerName] ?? 0) + val);
      signedDynamic[entry.ledgerName] = round2((signedDynamic[entry.ledgerName] ?? 0) + entry.amount);
      totals.dynamicLedgers[entry.ledgerName] = round2(
        (totals.dynamicLedgers[entry.ledgerName] ?? 0) + val,
      );
      totalsSignedDynamic[entry.ledgerName] = round2(
        (totalsSignedDynamic[entry.ledgerName] ?? 0) + entry.amount,
      );

      const bucket = classifyContraLedger(entry.ledgerName);
      row[bucket] = round2(row[bucket] + val);
      signedBucket[bucket] = round2((signedBucket[bucket] ?? 0) + entry.amount);
      totalsSignedBuckets[bucket] = round2(totalsSignedBuckets[bucket] + entry.amount);
    }

    for (const [k, sVal] of Object.entries(signedDynamic)) {
      row.dynamicLedgerDrCr![k] = sVal >= 0 ? 'Dr' : 'Cr';
    }
    for (const [bKey, bVal] of Object.entries(signedBucket) as Array<[ColumnarGroupedKey, number]>) {
      row.groupedDrCr![bKey] = bVal >= 0 ? 'Dr' : 'Cr';
    }

    totals.itemValue = round2(totals.itemValue + row.itemValue);
    totals.grossTotal = round2(totals.grossTotal + row.grossTotal);
    totals.taxableValue = round2(totals.taxableValue + row.taxableValue);
    totals.cgst = round2(totals.cgst + row.cgst);
    totals.sgst = round2(totals.sgst + row.sgst);
    totals.igst = round2(totals.igst + row.igst);
    totals.vatOrCst = round2(totals.vatOrCst + row.vatOrCst);
    totals.freightCharges = round2(totals.freightCharges + row.freightCharges);
    totals.discount = round2(totals.discount + row.discount);
    totals.roundOff = round2(totals.roundOff + row.roundOff);
    totals.otherContra = round2(totals.otherContra + row.otherContra);

    rows.push(row);
  }

  for (const [k, sVal] of Object.entries(totalsSignedDynamic)) {
    totals.dynamicLedgerDrCr![k] = sVal >= 0 ? 'Dr' : 'Cr';
  }
  for (const [bKey, bVal] of Object.entries(totalsSignedBuckets) as Array<[ColumnarGroupedKey, number]>) {
    totals.groupedDrCr![bKey] = bVal >= 0 ? 'Dr' : 'Cr';
  }

  if (adj?.sortOrder === 'desc') {
    rows.sort((a, b) => b.date.localeCompare(a.date) || b.voucherNumber.localeCompare(a.voucherNumber));
  }

  return {
    ledger: ledger ?? {
      name: 'Daybook (All Ledgers)',
      companyName,
      parentGroup: 'Company Daybook',
      openingBalance: 0,
    },
    fromDate: filters.fromDate,
    toDate: filters.toDate,
    rows,
    dynamicLedgerNames: dynamicLedgerOrder,
    totals,
  };
}

export function getResolvedColumnarColumns(
  report: ColumnarLedgerReport,
  config: ColumnarConfig,
): ResolvedColumnarColumn[] {
  const result: ResolvedColumnarColumn[] = [];

  for (const col of COLUMNAR_META_COLUMNS) {
    if (!config.visibleColumns[col.key]) continue;
    result.push({
      id: col.key,
      label: col.label,
      shortLabel: col.shortLabel,
      align: col.align,
      numeric: col.numeric,
      kind: 'static',
      staticKey: col.key,
    });
  }

  if (config.columnarMode === 'auto') {
    for (const ledgerName of report.dynamicLedgerNames) {
      result.push({
        id: `dyn:${ledgerName}`,
        label: ledgerName,
        shortLabel: ledgerName,
        align: 'right',
        numeric: true,
        kind: 'dynamic',
        dynamicLedgerName: ledgerName,
      });
    }
  } else if (config.columnarMode === 'single_col') {
    if (!config.visibleColumns.grossTotal) {
      result.push({
        id: 'single_col_value',
        label: 'All Items (Combined Contra)',
        shortLabel: 'Combined Value',
        align: 'right',
        numeric: true,
        kind: 'static',
        staticKey: 'grossTotal',
      });
    }
  } else if (config.columnarMode === 'ledger') {
    const chosenName =
      (config.targetLedgerName ?? '').trim() || report.dynamicLedgerNames[0] || '';
    if (chosenName) {
      result.push({
        id: `dyn:${chosenName}`,
        label: chosenName,
        shortLabel: chosenName,
        align: 'right',
        numeric: true,
        kind: 'dynamic',
        dynamicLedgerName: chosenName,
      });
    }
    result.push({
      id: 'otherContra',
      label: 'All Other Ledgers',
      shortLabel: 'Other Ledgers',
      align: 'right',
      numeric: true,
      kind: 'static',
      staticKey: 'otherContra',
    });
  } else {
    for (const col of COLUMNAR_GROUPED_COLUMNS) {
      if (!config.visibleColumns[col.key]) continue;
      if (!config.includeZeroTaxColumns && (col.category === 'tax' || col.category === 'charges')) {
        const totalVal = report.totals[col.key as ColumnarGroupedKey];
        if (typeof totalVal === 'number' && totalVal === 0 && report.rows.length > 0) {
          continue;
        }
      }
      result.push({
        id: col.key,
        label: col.label,
        shortLabel: col.shortLabel,
        align: col.align,
        numeric: col.numeric,
        kind: 'static',
        staticKey: col.key,
      });
    }
  }

  return result;
}

export function formatColumnarDrCrValue(amount: number, drCr?: 'Dr' | 'Cr'): string {
  const rounded = round2(amount);
  if (rounded === 0) return '0.00';
  return `${formatIndianCurrency(Math.abs(rounded), true)} ${drCr ?? 'Dr'}`;
}

export function getColumnarCellValue(
  row: ColumnarLedgerRow,
  col: ResolvedColumnarColumn,
  isoDates = false,
  options?: Pick<ColumnarConfig, 'showAlternateUnits' | 'showDrCrWithAmounts'>,
): string | number {
  const withDrCr = Boolean(options?.showDrCrWithAmounts);
  if (col.kind === 'dynamic' && col.dynamicLedgerName) {
    const val = row.dynamicLedgers[col.dynamicLedgerName] ?? 0;
    if (withDrCr && val !== 0) {
      return formatColumnarDrCrValue(val, row.dynamicLedgerDrCr?.[col.dynamicLedgerName]);
    }
    return val;
  }
  if (col.staticKey === 'date') {
    return isoDates ? row.date : formatTallyDate(row.date);
  }
  if (col.staticKey === 'referenceDate') {
    return isoDates || row.referenceDate === 'N/A'
      ? row.referenceDate
      : formatTallyDate(row.referenceDate);
  }
  if (col.staticKey === 'quantity') {
    if (options?.showAlternateUnits && row.alternateQuantity) {
      return row.quantity !== 'N/A'
        ? `${row.quantity} (Alt: ${row.alternateQuantity})`
        : row.alternateQuantity;
    }
    return row.quantity;
  }
  if (col.staticKey) {
    const raw = row[col.staticKey];
    if (withDrCr && typeof raw === 'number' && raw !== 0 && col.staticKey !== 'itemValue') {
      const drCr =
        col.staticKey === 'grossTotal'
          ? row.drCr
          : row.groupedDrCr?.[col.staticKey as ColumnarGroupedKey];
      return formatColumnarDrCrValue(raw, drCr);
    }
    return raw;
  }
  return 'N/A';
}

export function getColumnarTotalValue(
  totals: ColumnarTotals,
  col: ResolvedColumnarColumn,
): number | null {
  if (!col.numeric) return null;
  if (col.kind === 'dynamic' && col.dynamicLedgerName) {
    return totals.dynamicLedgers[col.dynamicLedgerName] ?? 0;
  }
  if (col.staticKey && col.staticKey in totals) {
    const v = totals[col.staticKey as keyof Omit<ColumnarTotals, 'dynamicLedgers'>];
    return typeof v === 'number' ? v : null;
  }
  return null;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoDate(val?: string | null): val is string {
  return Boolean(val && ISO_DATE_RE.test(val.trim()));
}

function daysInMonthUtc(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

function addIsoMonthsMinusOneDay(year: number, month: number, day: number, addMonths: number): string {
  const totalMonths = year * 12 + (month - 1) + addMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const clampedDay = Math.min(day, daysInMonthUtc(targetYear, targetMonth));
  const d = new Date(Date.UTC(targetYear, targetMonth - 1, clampedDay));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Computes a full 1-year financial period aligned to the company's fiscal start month/day
 * (defaulting to April 1 – March 31) and anchored to the latest available voucher/company date.
 */
export function computeLatestFullYearPeriod(
  company?: Partial<TallyCompany> | null,
  vouchers?: Array<Pick<TallyVoucher, 'date'>>,
): { fromDate: string; toDate: string } {
  const candidates: string[] = [];
  if (vouchers && vouchers.length > 0) {
    let maxVch = '';
    for (const v of vouchers) {
      if (isValidIsoDate(v.date) && v.date > maxVch) {
        maxVch = v.date;
      }
    }
    if (maxVch) candidates.push(maxVch);
  }
  if (isValidIsoDate(company?.lastVoucherDate)) candidates.push(company.lastVoucherDate);
  if (isValidIsoDate(company?.financialYearEnd)) candidates.push(company.financialYearEnd);
  if (isValidIsoDate(company?.financialYearStart)) candidates.push(company.financialYearStart);
  if (isValidIsoDate(company?.booksFrom)) candidates.push(company.booksFrom);

  const todayIso = new Date().toISOString().slice(0, 10);
  const anchorIso =
    candidates.length > 0 ? candidates.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))[0] : todayIso;

  const [ay, am, ad] = anchorIso.split('-').map(Number);
  const fyStartRef = isValidIsoDate(company?.financialYearStart)
    ? company.financialYearStart
    : isValidIsoDate(company?.booksFrom)
      ? company.booksFrom
      : null;

  let startMonth = 4;
  let startDay = 1;
  if (fyStartRef) {
    const [, sm, sd] = fyStartRef.split('-').map(Number);
    startMonth = sm;
    startDay = sd;
  }

  const startYear = am > startMonth || (am === startMonth && ad >= startDay) ? ay : ay - 1;
  const clampedStartDay = Math.min(startDay, daysInMonthUtc(startYear, startMonth));
  const fromDate = `${String(startYear).padStart(4, '0')}-${String(startMonth).padStart(2, '0')}-${String(clampedStartDay).padStart(2, '0')}`;
  const toDate = addIsoMonthsMinusOneDay(startYear, startMonth, clampedStartDay, 12);
  return { fromDate, toDate };
}

export interface PeriodPreset {
  label: string;
  title: string;
  from: string;
  to: string;
}

/**
 * Generates dynamic FY and Q1–Q4 presets anchored to the selected company or active period start.
 */
export function computePeriodPresets(
  company?: Partial<TallyCompany> | null,
  activeFromDate?: string,
): PeriodPreset[] {
  const full = company
    ? computeLatestFullYearPeriod(company)
    : isValidIsoDate(activeFromDate)
      ? computeLatestFullYearPeriod({ financialYearStart: activeFromDate, financialYearEnd: activeFromDate })
      : computeLatestFullYearPeriod(null);

  const [fyStartYear, fyStartMonth, fyStartDay] = full.fromDate.split('-').map(Number);
  const quarters = [0, 3, 6, 9].map((offset, idx) => {
    const totalM = fyStartYear * 12 + (fyStartMonth - 1) + offset;
    const y = Math.floor(totalM / 12);
    const m = (totalM % 12) + 1;
    const d = Math.min(fyStartDay, daysInMonthUtc(y, m));
    const qFrom = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const qTo = addIsoMonthsMinusOneDay(y, m, d, 3);
    return {
      label: `Q${idx + 1}`,
      title: `Quarter ${idx + 1} (${formatTallyDate(qFrom)} to ${formatTallyDate(qTo)})`,
      from: qFrom,
      to: qTo,
    };
  });

  return [
    {
      label: 'FY',
      title: `Full Year (${formatTallyDate(full.fromDate)} to ${formatTallyDate(full.toDate)})`,
      from: full.fromDate,
      to: full.toDate,
    },
    ...quarters,
  ];
}
