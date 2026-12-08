import type {
  CashAuditFlaggedTxn,
  CashAuditHighDay,
  CashAuditReport,
  DaybookVoucherRow,
  FinancialStatementRow,
  GstVoucherSummaryRow,
  LedgerTrialRow,
  MsmeAuditReport,
  MsmeDelayedSettlement,
  MsmeFifoWorkingRow,
  MsmeOverdueClosing,
  NegativeCashDay,
  TallyLedgerMaster,
  TallyVoucher,
  TrialBalanceRow,
  VoucherGapGroup,
} from '../types/tally';
import {
  buildDeterministicEntryId,
  classifyContraLedger,
  nonBlankText,
  round2,
} from './ledgerEngine';

function sameLedger(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function isBankLedgerMaster(ledger: Pick<TallyLedgerMaster, 'name' | 'parentGroup'>): boolean {
  const grp = (ledger.parentGroup || '').trim().toLowerCase();
  const nm = (ledger.name || '').trim().toLowerCase();
  if (grp.includes('expense') || grp.includes('charge') || grp.includes('interest')) {
    return false;
  }
  if (grp.includes('bank')) return true;
  if (!grp || grp === 'unclassified' || grp === 'imported / voucher ledgers') {
    return (
      !/\b(charge|interest|commission|fee)\b/i.test(nm) &&
      /\b(bank|hdfc|icici|sbi|axis|kotak|federal|canara|pnb|indusind|yes\s*bank|idfc|od\s*a\/c|occ)\b/i.test(
        nm,
      )
    );
  }
  return false;
}

function isBankContraLedger(
  ledgerName: string,
  voucherType: string,
  ledgersMap: Map<string, TallyLedgerMaster>,
): boolean {
  const master = ledgersMap.get(ledgerName.trim().toLowerCase());
  if (master) {
    return isBankLedgerMaster(master);
  }
  const nm = ledgerName.trim().toLowerCase();
  if (/\b(charge|interest|commission|fee)\b/i.test(nm)) return false;
  if (voucherType.trim().toLowerCase().includes('contra') && !nm.includes('cash')) {
    return true;
  }
  return /\b(bank|hdfc|icici|sbi|axis|kotak|federal|canara|pnb|indusind|yes\s*bank|idfc|od\s*a\/c|occ)\b/i.test(
    nm,
  );
}

function daysBetween(startIso: string, endIso: string): number {
  const s = Date.parse(`${startIso}T00:00:00Z`);
  const e = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return Math.round((e - s) / 86400000);
}

/**
 * Computes a trial-style summary across all synced or XML-imported ledgers.
 * When vouchers for a ledger are loaded in memory, calculates Period Debit, Period Credit,
 * and Closing Balance from vouchers; otherwise falls back to synced Tally Closing Balance.
 */
export function computeLedgerTrialSummary(
  ledgers: TallyLedgerMaster[],
  vouchers: TallyVoucher[],
  companyName: string,
  fromDate: string,
  toDate: string,
  fullVouchersLoaded = false,
): LedgerTrialRow[] {
  const statsMap = new Map<
    string,
    { preNet: number; debit: number; credit: number; count: number; totalCount: number }
  >();

  for (const v of vouchers) {
    if (v.companyName !== companyName) continue;
    const touchedInPeriod = new Set<string>();
    for (const e of v.entries) {
      const key = e.ledgerName.trim().toLowerCase();
      let st = statsMap.get(key);
      if (!st) {
        st = { preNet: 0, debit: 0, credit: 0, count: 0, totalCount: 0 };
        statsMap.set(key, st);
      }
      st.totalCount += 1;
      if (v.date < fromDate) {
        st.preNet = round2(st.preNet + e.amount);
      } else if (v.date <= toDate) {
        if (e.amount > 0) st.debit = round2(st.debit + e.amount);
        if (e.amount < 0) st.credit = round2(st.credit + Math.abs(e.amount));
        if (!touchedInPeriod.has(key)) {
          touchedInPeriod.add(key);
          st.count += 1;
        }
      }
    }
  }

  return ledgers
    .filter((l) => l.companyName === companyName)
    .map((l) => {
      const st = statsMap.get(l.name.trim().toLowerCase());
      const openingBalance = round2(l.openingBalance + (st?.preNet ?? 0));
      const periodDebit = st?.debit ?? 0;
      const periodCredit = st?.credit ?? 0;
      const voucherCount = st?.count ?? 0;
      const hasAnyVouchersForLedger =
        fullVouchersLoaded || (st?.totalCount ?? 0) > 0;
      const closingBalance =
        hasAnyVouchersForLedger || l.closingBalance === undefined
          ? round2(openingBalance + periodDebit - periodCredit)
          : round2(l.closingBalance);
      return {
        name: l.name,
        parentGroup: nonBlankText(l.parentGroup, 'Unclassified'),
        gstin: l.gstinOrTin ?? '',
        openingBalance,
        periodDebit,
        periodCredit,
        closingBalance,
        voucherCount,
      };
    });
}

/**
 * Cash Payment Audit — Section 36(4) (Income-tax Act, 2025) & Negative Running Cash Check.
 * Evaluates cash PAYMENTS (credit outflows), filtering out transfers/deposits to Bank ledgers
 * while keeping running Cash balance and negative cash checks exact.
 */
export function computeCashAudit(
  ledger: TallyLedgerMaster,
  vouchers: TallyVoucher[],
  fromDate: string,
  toDate: string,
  threshold = 10000,
  ledgers: TallyLedgerMaster[] = [],
): CashAuditReport {
  const ledgersMap = new Map<string, TallyLedgerMaster>();
  for (const l of ledgers) {
    if (l.companyName === ledger.companyName) {
      ledgersMap.set(l.name.trim().toLowerCase(), l);
    }
  }

  const relevant = vouchers
    .filter(
      (v) =>
        v.companyName === ledger.companyName &&
        v.entries.some((e) => sameLedger(e.ledgerName, ledger.name)),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.voucherNumber.localeCompare(b.voucherNumber));

  let openingBalance = ledger.openingBalance;
  let excludedBankTransfersCount = 0;
  const singleTxns: CashAuditFlaggedTxn[] = [];
  const dayBuckets = new Map<
    string,
    { totalAmount: number; totalPayments: number; totalReceipts: number; voucherCount: number }
  >();
  const sameLedgerDayBuckets = new Map<
    string,
    {
      date: string;
      partyLedger: string;
      totalPaid: number;
      voucherNumbers: Set<string>;
      entries: Array<{
        date: string;
        voucherType: string;
        voucherNumber: string;
        amount: number;
        narration: string;
      }>;
    }
  >();
  const negativeBalanceEvents: NegativeCashDay[] = [];

  for (const v of relevant) {
    const net = round2(
      v.entries
        .filter((e) => sameLedger(e.ledgerName, ledger.name))
        .reduce((s, e) => s + e.amount, 0),
    );
    if (v.date < fromDate) {
      openingBalance = round2(openingBalance + net);
    }
  }

  let runningBalance = openingBalance;

  for (const v of relevant) {
    if (v.date < fromDate || v.date > toDate) continue;
    const net = round2(
      v.entries
        .filter((e) => sameLedger(e.ledgerName, ledger.name))
        .reduce((s, e) => s + e.amount, 0),
    );
    if (net === 0) continue;

    // In our normalized model: positive = Debit (Receipt into Cash), negative = Credit (Payment from Cash)
    const debit = net > 0 ? net : 0;
    const credit = net < 0 ? round2(Math.abs(net)) : 0;

    runningBalance = round2(runningBalance + net);
    if (runningBalance < 0) {
      negativeBalanceEvents.push({
        date: v.date,
        voucherNumber: nonBlankText(v.voucherNumber, 'N/A'),
        runningBalance,
      });
    }

    // Section 36(4) (Income-tax Act, 2025) evaluates cash PAYMENTS only (credit outflows > 0)
    if (credit <= 0) continue;

    const contraEntries = v.entries.filter((e) => !sameLedger(e.ledgerName, ledger.name));
    const contraNames = contraEntries.map((e) => e.ledgerName);
    const party = contraNames.join(', ') || nonBlankText(v.partyLedgerName, 'Cash');
    const vchNo = nonBlankText(v.voucherNumber, 'N/A');

    // Attribute payment amount per contra ledger (splitting compound payment vouchers accurately)
    const positiveContras = contraEntries.filter((e) => e.amount > 0);
    const totalPosContra = round2(positiveContras.reduce((s, e) => s + e.amount, 0));
    const partySplits: Array<{ partyLedger: string; paid: number }> = [];

    if (positiveContras.length > 0 && totalPosContra > 0) {
      for (const ce of positiveContras) {
        const share =
          positiveContras.length === 1
            ? credit
            : round2((ce.amount / totalPosContra) * credit);
        partySplits.push({
          partyLedger: nonBlankText(ce.ledgerName, party),
          paid: share,
        });
      }
    } else {
      partySplits.push({ partyLedger: party, paid: credit });
    }

    // Filter out Bank ledger contra transfers (cash deposited into bank accounts is not Sec. 36(4) disallowance)
    const nonBankSplits = partySplits.filter(
      (s) => !isBankContraLedger(s.partyLedger, v.voucherType, ledgersMap),
    );
    if (nonBankSplits.length === 0) {
      excludedBankTransfersCount += 1;
      continue;
    }
    const nonBankTotal = round2(nonBankSplits.reduce((s, x) => s + x.paid, 0));
    const nonBankParty = nonBankSplits.map((s) => s.partyLedger).join(', ');

    if (nonBankTotal > threshold) {
      singleTxns.push({
        date: v.date,
        voucherType: v.voucherType,
        voucherNumber: vchNo,
        party: nonBankParty,
        debit,
        credit: nonBankTotal,
        amount: nonBankTotal,
        narration: nonBlankText(v.narration, '—'),
      });
    }

    for (const split of nonBankSplits) {
      const bucketKey = `${v.date}||${split.partyLedger.trim().toLowerCase()}`;
      const agg = sameLedgerDayBuckets.get(bucketKey) ?? {
        date: v.date,
        partyLedger: split.partyLedger,
        totalPaid: 0,
        voucherNumbers: new Set<string>(),
        entries: [],
      };
      agg.totalPaid = round2(agg.totalPaid + split.paid);
      agg.voucherNumbers.add(vchNo);
      agg.entries.push({
        date: v.date,
        voucherType: v.voucherType,
        voucherNumber: vchNo,
        amount: split.paid,
        narration: nonBlankText(v.narration, '—'),
      });
      sameLedgerDayBuckets.set(bucketKey, agg);
    }

    const bucket = dayBuckets.get(v.date) ?? {
      totalAmount: 0,
      totalPayments: 0,
      totalReceipts: 0,
      voucherCount: 0,
    };
    bucket.totalAmount = round2(bucket.totalAmount + nonBankTotal);
    bucket.totalPayments = round2(bucket.totalPayments + nonBankTotal);
    bucket.totalReceipts = round2(bucket.totalReceipts + debit);
    bucket.voucherCount += 1;
    dayBuckets.set(v.date, bucket);
  }

  const highDays: CashAuditHighDay[] = Array.from(dayBuckets.entries())
    .filter(([, b]) => b.totalPayments > threshold)
    .map(([date, b]) => ({
      date,
      totalAmount: b.totalAmount,
      totalPayments: b.totalPayments,
      totalReceipts: b.totalReceipts,
      voucherCount: b.voucherCount,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const sameLedgerDayPayments = Array.from(sameLedgerDayBuckets.values())
    .filter((b) => b.entries.length > 1 && b.totalPaid > threshold)
    .map((b) => ({
      date: b.date,
      partyLedger: b.partyLedger,
      totalPaid: b.totalPaid,
      voucherCount: b.voucherNumbers.size,
      voucherNumbers: Array.from(b.voucherNumbers),
      entries: b.entries,
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || b.totalPaid - a.totalPaid);

  return {
    ledgerName: ledger.name,
    threshold,
    openingBalance,
    closingBalance: runningBalance,
    excludedBankTransfersCount,
    singleTxns,
    highDays,
    sameLedgerDayPayments,
    negativeBalanceEvents,
  };
}

/**
 * MSME FIFO Settlement & Sec. 43B(h) Audit.
 * Normalized sign convention: openingBalance < 0 means Credit payable; > 0 means Debit advance.
 */
export function computeMsmeFifoAudit(
  ledger: TallyLedgerMaster,
  vouchers: TallyVoucher[],
  fyStart: string,
  fyEnd: string,
  prescribedDays = 45,
): MsmeAuditReport {
  const relevant = vouchers
    .filter(
      (v) =>
        v.companyName === ledger.companyName &&
        v.date >= fyStart &&
        v.date <= fyEnd &&
        v.entries.some((e) => sameLedger(e.ledgerName, ledger.name)),
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.voucherNumber.localeCompare(b.voucherNumber));

  const openCredits: Array<{ billDate: string; remaining: number; billVch: string }> = [];
  let advanceBal = 0;
  let openingPayable = 0;
  let totalCredits = 0;
  let totalDebits = 0;

  // Negative openingBalance = Credit (payable to supplier)
  if (ledger.openingBalance < 0) {
    openingPayable = round2(Math.abs(ledger.openingBalance));
    openCredits.push({
      billDate: fyStart,
      remaining: openingPayable,
      billVch: 'OPENING',
    });
  } else if (ledger.openingBalance > 0) {
    advanceBal = round2(ledger.openingBalance);
  }

  const delayedSettlements: MsmeDelayedSettlement[] = [];
  const allSettlementWorkings: MsmeFifoWorkingRow[] = [];

  for (const v of relevant) {
    const net = round2(
      v.entries
        .filter((e) => sameLedger(e.ledgerName, ledger.name))
        .reduce((s, e) => s + e.amount, 0),
    );
    if (net === 0) continue;

    // Negative net = Credit (new purchase / supplier obligation)
    if (net < 0) {
      let amt = round2(Math.abs(net));
      totalCredits = round2(totalCredits + amt);
      if (advanceBal > 0) {
        const used = Math.min(advanceBal, amt);
        advanceBal = round2(advanceBal - used);
        amt = round2(amt - used);
        allSettlementWorkings.push({
          billVch: nonBlankText(v.voucherNumber, 'N/A'),
          billDate: v.date,
          payVch: 'ADVANCE',
          payDate: v.date,
          amount: round2(used),
          daysTaken: 0,
          delayDays: 0,
          status: 'On Time',
        });
      }
      if (amt > 0) {
        openCredits.push({
          billDate: v.date,
          remaining: amt,
          billVch: nonBlankText(v.voucherNumber, 'N/A'),
        });
      }
    }

    // Positive net = Debit (payment / debit note settling supplier obligation)
    if (net > 0) {
      totalDebits = round2(totalDebits + net);
      let payAmt = net;
      const payVch = nonBlankText(v.voucherNumber, 'N/A');
      while (payAmt > 0 && openCredits.length > 0) {
        const head = openCredits[0];
        const settled = Math.min(payAmt, head.remaining);
        const daysTaken = daysBetween(head.billDate, v.date);
        const isDelayed = daysTaken > prescribedDays;
        if (isDelayed) {
          delayedSettlements.push({
            billVch: head.billVch,
            billDate: head.billDate,
            payVch,
            payDate: v.date,
            settledAmount: round2(settled),
            daysTaken,
            delayDays: daysTaken - prescribedDays,
          });
        }
        allSettlementWorkings.push({
          billVch: head.billVch,
          billDate: head.billDate,
          payVch,
          payDate: v.date,
          amount: round2(settled),
          daysTaken,
          delayDays: isDelayed ? daysTaken - prescribedDays : 0,
          status: isDelayed ? 'Delayed Settlement' : 'On Time',
        });
        payAmt = round2(payAmt - settled);
        if (settled >= head.remaining) {
          openCredits.shift();
        } else {
          head.remaining = round2(head.remaining - settled);
        }
      }
      if (payAmt > 0) {
        advanceBal = round2(advanceBal + payAmt);
      }
    }
  }

  const overdueClosing43bh: MsmeOverdueClosing[] = [];
  for (const item of openCredits) {
    const age = daysBetween(item.billDate, fyEnd);
    const isOverdue = age > prescribedDays;
    if (isOverdue) {
      overdueClosing43bh.push({
        billVch: item.billVch,
        billDate: item.billDate,
        unpaidAmount: round2(item.remaining),
        ageAsOnFyEnd: age,
      });
    }
    allSettlementWorkings.push({
      billVch: item.billVch,
      billDate: item.billDate,
      payVch: 'UNPAID',
      payDate: fyEnd,
      amount: round2(item.remaining),
      daysTaken: age,
      delayDays: isOverdue ? age - prescribedDays : 0,
      status: isOverdue ? 'Overdue Unpaid (43B(h))' : 'Within Limit Unpaid',
    });
  }

  return {
    ledgerName: ledger.name,
    prescribedDays,
    fyStart,
    fyEnd,
    openingPayable,
    totalCredits,
    totalDebits,
    delayedSettlements,
    overdueClosing43bh,
    unadjustedAdvance: advanceBal,
    allSettlementWorkings,
  };
}

/**
 * Voucher Numbering Gap & Duplicate Detector grouped by Voucher Type.
 */
export function computeVoucherNumberGaps(
  vouchers: TallyVoucher[],
  companyName: string,
  fromDate: string,
  toDate: string,
): VoucherGapGroup[] {
  const byType = new Map<string, TallyVoucher[]>();
  for (const v of vouchers) {
    if (v.companyName !== companyName) continue;
    if (v.date < fromDate || v.date > toDate) continue;
    const list = byType.get(v.voucherType) ?? [];
    list.push(v);
    byType.set(v.voucherType, list);
  }

  const groups: VoucherGapGroup[] = [];

  for (const [voucherType, list] of byType.entries()) {
    const seenVchNo = new Set<string>();
    const duplicates = new Set<string>();
    const nums: number[] = [];
    let prefixSample = '';

    for (const v of list) {
      const vno = v.voucherNumber.trim();
      if (!vno) continue;
      if (seenVchNo.has(vno)) duplicates.add(vno);
      seenVchNo.add(vno);

      const m = vno.match(/^(.*?)(\d+)$/);
      if (m) {
        if (!prefixSample) prefixSample = m[1] || voucherType;
        const n = parseInt(m[2], 10);
        if (Number.isFinite(n)) nums.push(n);
      }
    }

    if (nums.length === 0) {
      groups.push({
        voucherType,
        prefixSample: voucherType,
        totalVouchers: list.length,
        minNumber: 0,
        maxNumber: 0,
        missingNumbers: [],
        duplicateNumbers: Array.from(duplicates),
      });
      continue;
    }

    const numSet = new Set(nums);
    const minNumber = Math.min(...nums);
    const maxNumber = Math.max(...nums);
    const missingNumbers: number[] = [];
    // Guard against huge numbering jumps (> 20000 range) freezing UI
    if (maxNumber - minNumber <= 20000) {
      for (let n = minNumber; n <= maxNumber; n++) {
        if (!numSet.has(n)) {
          missingNumbers.push(n);
          if (missingNumbers.length >= 250) break;
        }
      }
    }

    groups.push({
      voucherType,
      prefixSample: prefixSample || voucherType,
      totalVouchers: list.length,
      minNumber,
      maxNumber,
      missingNumbers,
      duplicateNumbers: Array.from(duplicates),
    });
  }

  return groups.sort((a, b) => a.voucherType.localeCompare(b.voucherType));
}

/**
 * GST Register & Tax Working Paper generated from loaded vouchers.
 */
export function computeGstVoucherSummary(
  vouchers: TallyVoucher[],
  companyName: string,
  fromDate: string,
  toDate: string,
): GstVoucherSummaryRow[] {
  const rows: GstVoucherSummaryRow[] = [];

  for (const v of vouchers) {
    if (v.companyName !== companyName) continue;
    if (v.date < fromDate || v.date > toDate) continue;

    let taxableValue = 0;
    let cgst = 0;
    let sgst = 0;
    let igst = 0;
    let hasTaxLine = false;

    for (const e of v.entries) {
      const bucket = classifyContraLedger(e.ledgerName);
      const absAmt = round2(Math.abs(e.amount));
      if (bucket === 'taxableValue') taxableValue = round2(taxableValue + absAmt);
      if (bucket === 'cgst') {
        cgst = round2(cgst + absAmt);
        hasTaxLine = true;
      }
      if (bucket === 'sgst') {
        sgst = round2(sgst + absAmt);
        hasTaxLine = true;
      }
      if (bucket === 'igst') {
        igst = round2(igst + absAmt);
        hasTaxLine = true;
      }
    }

    const vtLower = v.voucherType.toLowerCase();
    const isTrading =
      vtLower.includes('sale') ||
      vtLower.includes('purchase') ||
      vtLower.includes('credit note') ||
      vtLower.includes('debit note') ||
      vtLower.includes('b2c') ||
      hasTaxLine;
    if (!isTrading) continue;

    const partyEntry = v.entries.find((e) => sameLedger(e.ledgerName, v.partyLedgerName));
    const grossTotal = partyEntry
      ? round2(Math.abs(partyEntry.amount))
      : round2(taxableValue + cgst + sgst + igst);
    const gstin = (v.partyGstinOrTin ?? '').trim();

    rows.push({
      date: v.date,
      voucherType: v.voucherType,
      voucherNumber: nonBlankText(v.voucherNumber, 'N/A'),
      partyName: nonBlankText(v.partyLedgerName, 'Unnamed Party'),
      gstin: gstin || 'Unregistered / Missing',
      stateName: nonBlankText(v.stateName, 'N/A'),
      taxableValue: taxableValue > 0 ? taxableValue : round2(Math.max(0, grossTotal - cgst - sgst - igst)),
      cgst,
      sgst,
      igst,
      grossTotal,
      gstinMissing: !gstin,
    });
  }

  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.voucherNumber.localeCompare(b.voucherNumber));
}

const KNOWN_TALLY_PRIMARY_GROUPS = new Set([
  'capital account',
  'loans (liability)',
  'current liabilities',
  'fixed assets',
  'investments',
  'current assets',
  'branch / divisions',
  'misc. expenses (asset)',
  'suspense a/c',
  'sales accounts',
  'purchase accounts',
  'direct incomes',
  'direct expenses',
  'indirect incomes',
  'indirect expenses',
  'profit & loss a/c',
]);

/**
 * Totals Closing Debit & Credit across primary groups in Tally's Trial Balance
 * without double-counting nested sub-groups or ledgers.
 */
export function summarizeTrialBalance(rows: TrialBalanceRow[]): {
  totalDebit: number;
  totalCredit: number;
  difference: number;
  matched: boolean;
  usedPrimaryGroups: boolean;
} {
  const explicitPrimary = rows.filter((r) => r.isPrimaryGroup === true);
  let targetRows = explicitPrimary;
  let usedPrimaryGroups = explicitPrimary.length > 0;

  if (!usedPrimaryGroups) {
    const matchedKnown = rows.filter((r) =>
      KNOWN_TALLY_PRIMARY_GROUPS.has(r.name.trim().toLowerCase()),
    );
    if (matchedKnown.length > 0) {
      targetRows = matchedKnown;
      usedPrimaryGroups = true;
    } else {
      targetRows = rows;
    }
  }

  const totalDebit = round2(targetRows.reduce((s, r) => s + r.closingDebit, 0));
  const totalCredit = round2(targetRows.reduce((s, r) => s + r.closingCredit, 0));
  const difference = round2(totalDebit - totalCredit);
  return {
    totalDebit,
    totalCredit,
    difference,
    matched: Math.abs(difference) < 0.01,
    usedPrimaryGroups,
  };
}

/**
 * Computes Total Income, Total Expenses, and Net Profit/(Loss) = Income - Expenses
 * from Tally Profit & Loss XML statement rows (primary groups).
 */
export function summarizeProfitAndLoss(rows: FinancialStatementRow[]): {
  totalIncome: number;
  totalExpenses: number;
  netProfitLoss: number;
} {
  const primaryRows = rows.filter((r) => r.isPrimaryGroup && r.mainAmount !== null);
  let totalIncome = 0;
  let totalExpenses = 0;
  for (const r of primaryRows) {
    const amt = r.mainAmount ?? 0;
    if (amt > 0) {
      totalIncome = round2(totalIncome + amt);
    } else if (amt < 0) {
      totalExpenses = round2(totalExpenses + Math.abs(amt));
    }
  }
  return {
    totalIncome,
    totalExpenses,
    netProfitLoss: round2(totalIncome - totalExpenses),
  };
}

/**
 * Computes Total Liabilities, Total Assets, and Difference = Assets - Liabilities
 * from Tally Balance Sheet XML statement rows (primary groups).
 */
export function summarizeBalanceSheet(rows: FinancialStatementRow[]): {
  totalLiabilities: number;
  totalAssets: number;
  difference: number;
  matched: boolean;
} {
  const primaryRows = rows.filter((r) => r.isPrimaryGroup && r.mainAmount !== null);
  let totalLiabilities = 0;
  let totalAssets = 0;
  for (const r of primaryRows) {
    const amt = r.mainAmount ?? 0;
    if (amt > 0) {
      totalLiabilities = round2(totalLiabilities + amt);
    } else if (amt < 0) {
      totalAssets = round2(totalAssets + Math.abs(amt));
    }
  }
  const difference = round2(totalAssets - totalLiabilities);
  return {
    totalLiabilities,
    totalAssets,
    difference,
    matched: Math.abs(difference) < 0.01,
  };
}

/**
 * Builds voucher-wise Daybook register rows for a company and date range.
 */
export function computeDaybookRows(
  vouchers: TallyVoucher[],
  companyName: string,
  fromDate: string,
  toDate: string,
  voucherType = 'All',
  searchQuery = '',
): DaybookVoucherRow[] {
  const q = searchQuery.trim().toLowerCase();
  const vtLower = voucherType.trim().toLowerCase();

  return vouchers
    .filter((v) => {
      if (v.companyName !== companyName) return false;
      if (v.date < fromDate || v.date > toDate) return false;
      if (vtLower && vtLower !== 'all' && v.voucherType.trim().toLowerCase() !== vtLower) {
        return false;
      }
      if (!q) return true;
      const party = (v.partyLedgerName || '').toLowerCase();
      const vno = (v.voucherNumber || '').toLowerCase();
      const ref = (v.referenceNumber || '').toLowerCase();
      const narr = (v.narration || '').toLowerCase();
      const ledMatch = v.entries.some((e) => e.ledgerName.toLowerCase().includes(q));
      return (
        party.includes(q) ||
        vno.includes(q) ||
        ref.includes(q) ||
        narr.includes(q) ||
        v.voucherType.toLowerCase().includes(q) ||
        ledMatch
      );
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.voucherType.localeCompare(b.voucherType) ||
        a.voucherNumber.localeCompare(b.voucherNumber),
    )
    .map((v) => {
      const drEntries = v.entries.filter((e) => e.amount > 0);
      const crEntries = v.entries.filter((e) => e.amount < 0);
      const debitAmount = round2(drEntries.reduce((s, e) => s + e.amount, 0));
      const creditAmount = round2(crEntries.reduce((s, e) => s + Math.abs(e.amount), 0));
      return {
        entryId: buildDeterministicEntryId(v),
        date: v.date,
        voucherType: v.voucherType,
        voucherNumber: nonBlankText(v.voucherNumber, 'N/A'),
        referenceNumber: nonBlankText(v.referenceNumber, '—'),
        partyName: nonBlankText(v.partyLedgerName, v.entries[0]?.ledgerName ?? 'N/A'),
        partyGstin: nonBlankText(v.partyGstinOrTin, '—'),
        debitLedgers: drEntries.map((e) => e.ledgerName).join(', ') || '—',
        creditLedgers: crEntries.map((e) => e.ledgerName).join(', ') || '—',
        debitAmount,
        creditAmount,
        narration: nonBlankText(v.narration, '—'),
      };
    });
}
