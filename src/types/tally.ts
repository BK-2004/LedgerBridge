export type TallyEdition = 'prime' | 'erp9';

export type LedgerViewMode = 'normal' | 'columnar';

export type ColumnarMode = 'auto' | 'grouped' | 'single_col' | 'ledger';

export type ExportFormat = 'xlsx' | 'csv' | 'xml' | 'json';

export type StandardVoucherType =
  | 'Sales'
  | 'Purchase'
  | 'Receipt'
  | 'Payment'
  | 'Journal'
  | 'Contra'
  | 'Credit Note'
  | 'Debit Note';

/** Preserves actual Tally voucher type names (including custom types like "Cash Receipt", "ADS SALES", etc.) */
export type VoucherType = string;

export interface TallyCompany {
  id: string;
  name: string;
  guid?: string;
  companyNumber?: string;
  endpointId?: string;
  endpointLabel?: string;
  edition?: TallyEdition;
  gstinOrTin: string;
  state: string;
  financialYearStart: string; // YYYY-MM-DD
  financialYearEnd: string;   // YYYY-MM-DD
  booksFrom: string;
  lastVoucherDate?: string;   // YYYY-MM-DD
  currencySymbol: string;
  email?: string;
  phone?: string;
  cin?: string;
  address?: string[];
}

export interface TallyLedgerMaster {
  name: string;
  companyName: string;
  parentGroup: string;
  openingBalance: number; // Positive = Dr, Negative = Cr
  closingBalance?: number; // Positive = Dr, Negative = Cr
  gstinOrTin?: string;
  gstRegistrationType?: string;
  state?: string;
  address?: string;
  email?: string;
  pan?: string;
  taxRegistrationNumber?: string;
  serviceTaxNumber?: string;
  cstNumber?: string;
  exciseNumber?: string;
  lbtNumber?: string;
}

export interface VoucherLedgerEntry {
  ledgerName: string;
  /** Positive means Debit, Negative means Credit in normalized app model */
  amount: number;
  costCentre?: string;
}

export interface TallyVoucher {
  id: string;
  /** Tally MASTERID / VOUCHERKEY / GUID when present in Tally XML */
  masterId?: string;
  companyName: string;
  date: string; // ISO YYYY-MM-DD
  voucherType: VoucherType;
  voucherNumber: string;
  referenceNumber?: string; // Tally Supplier Inv No. / Voucher Ref No.
  referenceDate?: string;   // Tally Voucher Ref Date (ISO YYYY-MM-DD)
  partyLedgerName: string;
  buyerName?: string;
  consigneeName?: string;
  partyGstinOrTin?: string;
  gstRegistrationType?: string; // Regular, Composition, Unregistered, etc.
  stateName?: string;       // State / Place of Supply
  placeOfSupply?: string;   // Explicit GST Place of Supply
  buyerAddress?: string;
  consigneeAddress?: string;
  taxRegistrationNumber?: string; // VAT / Sales Tax Reg No.
  serviceTaxNumber?: string;
  cstNumber?: string;
  exciseNumber?: string;
  lbtNumber?: string;
  orderDetails?: string;    // Order No. & Date
  stockItemsSummary?: string; // Inventory items summary
  hsnSummary?: string;      // HSN / SAC codes
  itemRateSummary?: string; // Item rate summary
  itemValue?: number;       // Sum of stock item amounts
  quantitySummary?: string; // Aggregated primary qty + unit across items
  alternateQtySummary?: string; // Aggregated alternate unit qty across items
  billDetails?: string;     // Bill-wise Ref / Type
  costCentres?: string;     // Cost Centre allocations
  bankDetails?: string;     // Bank instrument / payment mode
  enteredBy?: string;       // Tally Entered By / Class
  pan?: string;
  narration: string;
  quantity?: number;
  unit?: string;
  entries: VoucherLedgerEntry[];
}

export interface ManualAdjustmentEntry {
  id: string;
  date: string; // ISO YYYY-MM-DD
  voucherType: string;
  voucherNumber: string;
  particulars: string;
  /** Positive = Debit, Negative = Credit for the selected ledger */
  signedAmount: number;
  narration: string;
}

export interface LedgerAdjustmentState {
  /** Excluded voucher IDs or lineKeys (not included in adjusted report & Excel export) */
  excludedVoucherIds: string[];
  /** Optional opening balance override (null = use synced Tally opening balance) */
  openingBalanceOverride: number | null;
  /** Optional edited narrations keyed by voucherId */
  narrationOverrides: Record<string, string>;
  /** Optional in-app reconciliation/adjustment entries */
  manualAdjustments: ManualAdjustmentEntry[];
  /** Filter by Dr/Cr side for the selected ledger */
  drCrFilter: 'all' | 'Dr' | 'Cr';
  /** Minimum absolute amount filter */
  minAmount: number | null;
  /** Sort direction by date */
  sortOrder: 'asc' | 'desc';
}

/**
 * Flattened Normal Ledger movement row: one row per ledger line inside a voucher,
 * preserving split payments/receipts with repeated deterministic Entry ID and voucher context.
 */
export interface NormalLedgerRow {
  entryId: string;
  lineKey: string;
  lineNumber: number;
  voucherId: string;
  companyName: string;
  date: string; // ISO YYYY-MM-DD
  voucherType: VoucherType;
  voucherNumber: string;
  referenceNumber: string;
  ledgerName: string;
  ledgerGroup: string;
  /** Positive = Debit, Negative = Credit */
  signedAmount: number;
  debit: number;
  credit: number;
  drCr: 'Dr' | 'Cr';
  narration: string;
  costCentre?: string;
  /** True when this line is the currently selected ledger account */
  isSelectedLedger: boolean;
  voucher: TallyVoucher;
}

export interface NormalLedgerReport {
  ledger: TallyLedgerMaster | null;
  companyName: string;
  fromDate: string;
  toDate: string;
  openingBalance: number; // Positive = Dr, Negative = Cr (for selected ledger; 0 for all ledgers)
  rows: NormalLedgerRow[];
  voucherCount: number;
  totalDebit: number;
  totalCredit: number;
  /** Selected ledger period debit/credit and closing balance */
  ledgerTotalDebit: number;
  ledgerTotalCredit: number;
  closingBalance: number; // Positive = Dr, Negative = Cr
}

/**
 * Tally F8: Columnar Register metadata & grouped columns.
 */
export type ColumnarMetaKey =
  | 'date'
  | 'particulars'
  | 'buyerName'
  | 'buyerAddress'
  | 'consigneeName'
  | 'consigneeAddress'
  | 'voucherType'
  | 'voucherNumber'
  | 'referenceNumber'
  | 'referenceDate'
  | 'partyGstin'
  | 'taxRegistrationNumber'
  | 'serviceTaxNumber'
  | 'panNumber'
  | 'cstNumber'
  | 'exciseNumber'
  | 'lbtNumber'
  | 'gstRegistrationType'
  | 'stateName'
  | 'placeOfSupply'
  | 'orderDetails'
  | 'stockItems'
  | 'hsnCode'
  | 'itemRate'
  | 'quantity'
  | 'itemValue'
  | 'billDetails'
  | 'costCentre'
  | 'bankMode'
  | 'enteredBy'
  | 'narration'
  | 'grossTotal';

export type ColumnarGroupedKey =
  | 'taxableValue'
  | 'cgst'
  | 'sgst'
  | 'igst'
  | 'vatOrCst'
  | 'freightCharges'
  | 'discount'
  | 'roundOff'
  | 'otherContra';

export type ColumnarColumnKey = ColumnarMetaKey | ColumnarGroupedKey;

export interface ColumnarConfig {
  /** 'grouped' = compact Tax/Charge; 'auto' = F8 All Items (auto cols); 'single_col' = All Items in one col; 'ledger' = Focus single ledger */
  columnarMode: ColumnarMode;
  targetLedgerName?: string;
  visibleColumns: Record<ColumnarColumnKey, boolean>;
  showNarrationInNormal: boolean;
  showCostCentreInNormal: boolean;
  includeZeroTaxColumns: boolean;
  /** Tally F8: Show using alternate units under Quantity details */
  showAlternateUnits?: boolean;
  /** Tally F8: Show ledger amounts with explicit Dr/Cr indicator */
  showDrCrWithAmounts?: boolean;
  /** Fetch full inventory/rate/alternate-unit/address tags during Full Firm Preload */
  includeInventoryInPreload?: boolean;
}

export interface ColumnarLedgerRow {
  entryId: string;
  voucherId: string;
  companyName: string;
  date: string; // ISO YYYY-MM-DD
  particulars: string;
  buyerName: string;
  buyerAddress: string;
  consigneeName: string;
  consigneeAddress: string;
  voucherType: VoucherType;
  voucherNumber: string;
  referenceNumber: string;
  referenceDate: string;
  partyGstin: string;
  taxRegistrationNumber: string;
  serviceTaxNumber: string;
  panNumber: string;
  cstNumber: string;
  exciseNumber: string;
  lbtNumber: string;
  gstRegistrationType: string;
  stateName: string;
  placeOfSupply: string;
  orderDetails: string;
  stockItems: string;
  hsnCode: string;
  itemRate: string;
  quantity: string;
  alternateQuantity: string;
  itemValue: number;
  billDetails: string;
  costCentre: string;
  bankMode: string;
  enteredBy: string;
  narration: string;
  grossTotal: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  vatOrCst: number;
  freightCharges: number;
  discount: number;
  roundOff: number;
  otherContra: number;
  /** Exact per-contra-ledger amounts when columnarMode === 'auto' or 'ledger' */
  dynamicLedgers: Record<string, number>;
  /** Exact Dr/Cr direction per grouped column (when positive vs negative in signed model) */
  groupedDrCr?: Partial<Record<ColumnarGroupedKey, 'Dr' | 'Cr'>>;
  /** Exact Dr/Cr direction per contra ledger column */
  dynamicLedgerDrCr?: Record<string, 'Dr' | 'Cr'>;
  drCr: 'Dr' | 'Cr';
  voucher: TallyVoucher;
}

export interface ColumnarTotals {
  grossTotal: number;
  itemValue: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  vatOrCst: number;
  freightCharges: number;
  discount: number;
  roundOff: number;
  otherContra: number;
  dynamicLedgers: Record<string, number>;
  groupedDrCr?: Partial<Record<ColumnarGroupedKey, 'Dr' | 'Cr'>>;
  dynamicLedgerDrCr?: Record<string, 'Dr' | 'Cr'>;
}

export interface ColumnarLedgerReport {
  ledger: TallyLedgerMaster;
  fromDate: string;
  toDate: string;
  rows: ColumnarLedgerRow[];
  /** Ordered list of actual contra ledger heads discovered in these vouchers */
  dynamicLedgerNames: string[];
  totals: ColumnarTotals;
}

export interface LocalServerSettings {
  enabled: boolean;
  /** Bridge host: strictly 127.0.0.1 or localhost */
  host: string;
  /** Local CORS bridge listening port (default 9001) */
  bridgePort: number;
  /** Desktop TallyPrime / Tally.ERP 9 ODBC/XML server port forwarded by the bridge (default 2004) */
  tallyPort: number;
  timeoutMs: number;
  /** Automatically scale wait timeout up based on company/ledger data volume (default true) */
  autoAdjustTimeout?: boolean;
}

export interface BridgeHealthStatus {
  checkedAt: string;
  bridgeEndpoint: string;
  bridgeReachable: boolean;
  tallyPort: number;
  tallyReachable: boolean;
  openCompaniesCount?: number;
  message: string;
}

export interface XmlExchangeLog {
  id: string;
  timestamp: string;
  operation: string;
  endpoint: string;
  tallyPort: number;
  companyName?: string;
  requestXml: string;
  responseXml: string;
  responseXmlTruncated?: boolean;
  responseXmlOriginalLength?: number;
  durationMs: number;
  status: 'ok' | 'error';
}

export type TallyBuiltInReportName =
  | 'Trial Balance'
  | 'Profit and Loss'
  | 'Balance Sheet'
  | 'Bills Payable'
  | 'Bills Receivable'
  | 'Ratio Analysis'
  | 'Statistics';

export interface TrialBalanceRow {
  name: string;
  closingDebit: number;
  closingCredit: number;
  netBalance: number;
  isPrimaryGroup?: boolean;
}

export interface FinancialStatementRow {
  name: string;
  subAmount: number | null;
  mainAmount: number | null;
  isPrimaryGroup: boolean;
}

export interface BillOutstandingRow {
  billDate: string;
  billRef: string;
  partyName: string;
  pendingAmount: number;
  dueDate: string;
  overdueDays: number;
  voucherType: string;
  voucherNumber: string;
  billAmount: number;
}

export interface RatioAnalysisRow {
  name: string;
  value: string;
}

export interface StatisticsRow {
  name: string;
  count: number;
  cancelledNote: string;
}

export interface CashAuditFlaggedTxn {
  date: string;
  voucherType: string;
  voucherNumber: string;
  party: string;
  debit: number;
  credit: number;
  amount: number;
  narration: string;
}

export interface CashAuditHighDay {
  date: string;
  totalAmount: number;
  totalPayments: number;
  totalReceipts: number;
  voucherCount: number;
}

export interface CashAuditDayEntryDetail {
  date: string;
  voucherType: string;
  voucherNumber: string;
  amount: number;
  narration: string;
}

export interface CashAuditSameLedgerDayPayment {
  date: string;
  partyLedger: string;
  totalPaid: number;
  voucherCount: number;
  voucherNumbers: string[];
  entries: CashAuditDayEntryDetail[];
}

export interface NegativeCashDay {
  date: string;
  voucherNumber: string;
  runningBalance: number;
}

export interface CashAuditReport {
  ledgerName: string;
  threshold: number;
  openingBalance: number;
  closingBalance: number;
  excludedBankTransfersCount?: number;
  singleTxns: CashAuditFlaggedTxn[];
  highDays: CashAuditHighDay[];
  sameLedgerDayPayments: CashAuditSameLedgerDayPayment[];
  negativeBalanceEvents: NegativeCashDay[];
}

export interface MsmeDelayedSettlement {
  billVch: string;
  billDate: string;
  payVch: string;
  payDate: string;
  settledAmount: number;
  daysTaken: number;
  delayDays: number;
}

export interface MsmeOverdueClosing {
  billVch: string;
  billDate: string;
  unpaidAmount: number;
  ageAsOnFyEnd: number;
}

export interface MsmeFifoWorkingRow {
  billVch: string;
  billDate: string;
  payVch: string;
  payDate: string;
  amount: number;
  daysTaken: number;
  delayDays: number;
  status: 'On Time' | 'Delayed Settlement' | 'Overdue Unpaid (43B(h))' | 'Within Limit Unpaid';
}

export interface MsmeAuditReport {
  ledgerName: string;
  prescribedDays: number;
  fyStart: string;
  fyEnd: string;
  openingPayable?: number;
  totalCredits?: number;
  totalDebits?: number;
  delayedSettlements: MsmeDelayedSettlement[];
  overdueClosing43bh: MsmeOverdueClosing[];
  unadjustedAdvance: number;
  allSettlementWorkings?: MsmeFifoWorkingRow[];
}

export interface VoucherGapGroup {
  voucherType: string;
  prefixSample: string;
  totalVouchers: number;
  minNumber: number;
  maxNumber: number;
  missingNumbers: number[];
  duplicateNumbers: string[];
}

export interface GstVoucherSummaryRow {
  date: string;
  voucherType: string;
  voucherNumber: string;
  partyName: string;
  gstin: string;
  stateName: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  grossTotal: number;
  gstinMissing: boolean;
}

export interface LedgerTrialRow {
  name: string;
  parentGroup: string;
  gstin: string;
  openingBalance: number;
  periodDebit: number;
  periodCredit: number;
  closingBalance: number;
  voucherCount: number;
}

export interface DaybookVoucherRow {
  entryId: string;
  date: string;
  voucherType: string;
  voucherNumber: string;
  referenceNumber: string;
  partyName: string;
  partyGstin: string;
  debitLedgers: string;
  creditLedgers: string;
  debitAmount: number;
  creditAmount: number;
  narration: string;
}

export interface ImportProgressState {
  active: boolean;
  percent: number | null;
  stage: string;
  detail: string;
  elapsedSec?: number;
}
