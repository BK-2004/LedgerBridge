import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { SAMPLE_COMPANIES, SAMPLE_LEDGERS, SAMPLE_VOUCHERS } from '../data/tallySampleData';
import {
  buildTallyReportXml,
  buildTallyRequestXml,
  escapeXml,
  parseBillsOutstandingXml,
  parseCompaniesXml,
  parseFinancialReportXml,
  parseLedgersXml,
  parseRatioAnalysisXml,
  parseStatisticsXml,
  parseTallyXmlBlobStreaming,
  parseTrialBalanceXml,
  parseVouchersXml,
  tallyDateToIso,
} from './tallyXml';
import {
  buildDeterministicEntryId,
  buildLineKey,
  computeColumnarLedger,
  computeLatestFullYearPeriod,
  computeLedgerPeriodActivityIndex,
  computeNormalLedger,
  computePeriodPresets,
  DEFAULT_ADJUSTMENT_STATE,
  DEFAULT_COLUMNAR_CONFIG,
  formatIndianCurrency,
  getColumnarCellValue,
  getColumnarTotalValue,
  getResolvedColumnarColumns,
  isLedgerActiveInYear,
  round2,
} from './ledgerEngine';
import {
  computeCashAudit,
  computeDaybookRows,
  computeGstVoucherSummary,
  computeLedgerTrialSummary,
  computeMsmeFifoAudit,
  computeVoucherNumberGaps,
  summarizeBalanceSheet,
  summarizeProfitAndLoss,
  summarizeTrialBalance,
} from './reportsEngine';
import {
  applyExcelExportHeading,
  buildColumnarLedgerSheet,
  buildDaybookWorkbookSheets,
  buildNormalLedgerSheet,
  buildReportSheet,
  generateColumnarLedgerCsv,
  generateColumnarXlsxBlobAsync,
  generateNormalLedgerCsv,
  generateTallyLedgerExportXml,
  generateXlsxWorkbook,
  generateXlsxWorkbookBlobAsync,
  NORMAL_LEDGER_FLAT_HEADERS,
} from './exporters';
import {
  checkBridgeHealth,
  computeSpanMonths,
  computeVolumeAdjustedTimeoutMs,
  fetchTallyCompanies,
  fetchTallyDaybookVouchers,
  fetchTallyLedgers,
  fetchTallyVouchers,
  resolveBridgeEndpoint,
  splitIsoRangeIntoMonthlyChunks,
} from '../services/tallyClient';
import { handleTallyXmlEnvelope } from '../../server/tallySimulator';
import type { LocalServerSettings, TallyLedgerMaster, TallyVoucher } from '../types/tally';

function getFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Failed to bind ephemeral loopback port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

function parseCsvRows(csvText: string): string[][] {
  const clean = csvText.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.length > 0);
  return lines.map((line) => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          current += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        cells.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current);
    return cells;
  });
}

test('all sample vouchers strictly balance (double-entry sum === 0)', () => {
  for (const v of SAMPLE_VOUCHERS) {
    const net = round2(v.entries.reduce((sum, e) => sum + e.amount, 0));
    assert.equal(net, 0, `Voucher ${v.voucherNumber} does not balance: net=${net}`);
  }
});

test('unified Tally XML v1 request envelopes include MASTERID, SVCURRENTCOMPANY, and XML escaping', () => {
  const companiesXml = buildTallyRequestXml({ kind: 'companies' });
  assert.match(companiesXml, /<VERSION>1<\/VERSION>/);
  assert.match(companiesXml, /<TALLYREQUEST>Export<\/TALLYREQUEST>/);
  assert.match(companiesXml, /<ID>LoadedCompanies<\/ID>/);
  assert.match(companiesXml, /COMPANYGSTIN, VATTINNUMBER/);

  const vouchersXml = buildTallyRequestXml({
    kind: 'vouchers',
    companyName: 'A & B <Industries>',
    ledgerName: 'Sales & Service',
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
    viewMode: 'columnar',
  });
  assert.match(vouchersXml, /<SVCURRENTCOMPANY>A &amp; B &lt;Industries&gt;<\/SVCURRENTCOMPANY>/);
  assert.match(vouchersXml, /<ISCOLUMNAR>Yes<\/ISCOLUMNAR>/);
  assert.match(vouchersXml, /MASTERID, VOUCHERKEY/);
  assert.match(vouchersXml, /REFERENCE, REFERENCEDATE/);
  assert.match(vouchersXml, /ALLLEDGERENTRIES\.LIST/);
  assert.match(vouchersXml, /ALLINVENTORYENTRIES\.LIST/);

  const daybookXml = buildTallyRequestXml({
    kind: 'vouchers',
    companyName: 'A & B <Industries>',
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
    voucherFetchProfile: 'daybook',
  });
  assert.match(daybookXml, /PARTYGSTIN, CONSIGNEEGSTIN, VATTINNUMBER, NARRATION/);
  assert.match(daybookXml, /ALLLEDGERENTRIES\.LIST, LEDGERENTRIES\.LIST/);
  assert.doesNotMatch(daybookXml, /ALLINVENTORYENTRIES\.LIST|BILLALLOCATIONS\.LIST/);
  assert.equal(escapeXml(`"A&B"`), '&quot;A&amp;B&quot;');
  assert.equal(tallyDateToIso('06-Apr-2025'), '2025-04-06');
});

test('XML parser extracts MASTERID, handles ALLLEDGERENTRIES.LIST / LEDGERENTRIES.LIST without double-counting', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <BODY>
    <DATA>
      <TALLYMESSAGE>
        <VOUCHER VCHTYPE="Sales">
          <MASTERID>90441</MASTERID>
          <GUID>v-f8-01</GUID>
          <DATE>20250410</DATE>
          <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
          <VOUCHERNUMBER>INV/25-26/101</VOUCHERNUMBER>
          <REFERENCE>PO-8891</REFERENCE>
          <REFERENCEDATE>20250408</REFERENCEDATE>
          <PARTYLEDGERNAME>Acme Corp</PARTYLEDGERNAME>
          <PARTYGSTIN>29ABCDE1234F1Z5</PARTYGSTIN>
          <GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>
          <PLACEOFSUPPLY>Karnataka</PLACEOFSUPPLY>
          <BASICBUYERADDRESS>Peenya Industrial Area, Bengaluru</BASICBUYERADDRESS>
          <BILLEDQTY>50 Nos</BILLEDQTY>
          <NARRATION>Dispatch per PO-8891</NARRATION>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Acme Corp</LEDGERNAME>
            <AMOUNT>-118000.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Sales @ 18% Local</LEDGERNAME>
            <AMOUNT>100000.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Output CGST @ 9%</LEDGERNAME>
            <AMOUNT>9000.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Output SGST @ 9%</LEDGERNAME>
            <AMOUNT>9000.00</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <LEDGERENTRIES.LIST>
            <LEDGERNAME>Acme Corp</LEDGERNAME>
            <AMOUNT>-118000.00</AMOUNT>
          </LEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>
    </DATA>
  </BODY>
</ENVELOPE>`;

  const vouchers = parseVouchersXml(xml, 'Test Co');
  assert.equal(vouchers.length, 1);
  assert.equal(vouchers[0].masterId, '90441');
  assert.equal(vouchers[0].referenceNumber, 'PO-8891');
  assert.equal(vouchers[0].referenceDate, '2025-04-08');
  assert.equal(vouchers[0].gstRegistrationType, 'Regular');
  assert.equal(vouchers[0].stateName, 'Karnataka');
  assert.equal(vouchers[0].buyerAddress, 'Peenya Industrial Area, Bengaluru');
  assert.equal(vouchers[0].quantity, 50);
  assert.equal(vouchers[0].unit, 'Nos');
  // Must not double-count LEDGERENTRIES.LIST when ALLLEDGERENTRIES.LIST is already present
  assert.equal(vouchers[0].entries.length, 4);
});

test('buildDeterministicEntryId derives stable IDs from company+masterId with deterministic fallback', () => {
  const base: TallyVoucher = {
    id: 'v-1',
    masterId: '77412',
    companyName: 'Kaveri Precision Pvt. Ltd.',
    date: '2025-05-14',
    voucherType: 'Payment',
    voucherNumber: 'PMT/25-26/088',
    partyLedgerName: 'Factory Rent',
    narration: 'Monthly utility settlement',
    entries: [],
  };

  const id1 = buildDeterministicEntryId(base);
  const copyWithDiffId: TallyVoucher = { ...base, id: 'different-ephemeral-id' };
  const id2 = buildDeterministicEntryId(copyWithDiffId);
  assert.match(id1, /^ENT-[0-9A-F]{12}$/);
  assert.equal(id1, id2, 'Same company + masterId must yield identical Entry ID');

  // Same masterId in a different company must yield a distinct Entry ID
  const otherCompanyVoucher: TallyVoucher = {
    ...base,
    companyName: 'Sahyadri Agro Traders',
  };
  const otherCompanyId = buildDeterministicEntryId(otherCompanyVoucher);
  assert.notEqual(id1, otherCompanyId);

  // Without masterId, falls back deterministically to company + date + voucherType + voucherNumber
  const noMasterVoucherA: TallyVoucher = {
    ...base,
    masterId: undefined,
    id: 'random-a',
  };
  const noMasterVoucherB: TallyVoucher = {
    ...base,
    masterId: '   ',
    id: 'random-b',
  };
  const noMasterA = buildDeterministicEntryId(noMasterVoucherA);
  const noMasterB = buildDeterministicEntryId(noMasterVoucherB);
  assert.match(noMasterA, /^ENT-[0-9A-F]{12}$/);
  assert.equal(noMasterA, noMasterB);
  assert.notEqual(noMasterA, id1);

  assert.equal(buildLineKey(id1, 1), `${id1}-L01`);
  assert.equal(buildLineKey(id1, 12), `${id1}-L12`);
});

test('computeNormalLedger flattens split payments into one row per ledger movement with repeated Entry ID and narration', () => {
  const hdfcLedger = SAMPLE_LEDGERS.find((l) => l.name === 'HDFC Bank - Current A/c 4892')!;
  const splitReport = computeNormalLedger(
    hdfcLedger,
    SAMPLE_VOUCHERS,
    {
      fromDate: '2025-12-01',
      toDate: '2025-12-31',
      voucherType: 'Payment',
    },
    SAMPLE_LEDGERS,
  );

  // VCH-KP-017 is a 4-line split payment: Factory Rent (45000) + Electricity (18500) + Internet (4200) / HDFC (-67700)
  const splitRows = splitReport.rows.filter((r) => r.voucherNumber === 'PAY/25-26/094');
  assert.equal(splitRows.length, 4, '4-line split payment must produce 4 separate rows');

  const expectedEntryId = buildDeterministicEntryId(splitRows[0].voucher);
  const lineNumbers = splitRows.map((r) => r.lineNumber);
  assert.deepEqual(lineNumbers, [1, 2, 3, 4]);

  const seenLineKeys = new Set<string>();
  let signedSum = 0;

  for (const row of splitRows) {
    assert.equal(row.entryId, expectedEntryId);
    assert.equal(row.lineKey, buildLineKey(expectedEntryId, row.lineNumber));
    assert.ok(!seenLineKeys.has(row.lineKey));
    seenLineKeys.add(row.lineKey);

    assert.equal(row.companyName, 'Kaveri Precision Components Pvt. Ltd.');
    assert.equal(row.date, '2025-12-05');
    assert.equal(row.voucherType, 'Payment');
    assert.equal(row.voucherNumber, 'PAY/25-26/094');
    assert.equal(row.referenceNumber, 'CHQ-409112');
    assert.match(row.narration, /Monthly facility utilities split payment/);
    assert.ok(row.ledgerGroup && row.ledgerGroup !== 'N/A');

    signedSum = round2(signedSum + row.signedAmount);
    if (row.signedAmount >= 0) {
      assert.equal(row.drCr, 'Dr');
      assert.equal(row.debit, row.signedAmount);
      assert.equal(row.credit, 0);
    } else {
      assert.equal(row.drCr, 'Cr');
      assert.equal(row.debit, 0);
      assert.equal(row.credit, Math.abs(row.signedAmount));
    }
  }

  assert.equal(signedSum, 0, 'Flattened signed amounts for a split voucher must balance to 0');

  const hdfcRow = splitRows.find((r) => r.ledgerName === 'HDFC Bank - Current A/c 4892')!;
  assert.equal(hdfcRow.ledgerGroup, 'Bank Accounts');
  assert.equal(hdfcRow.signedAmount, -67700);
  assert.equal(hdfcRow.credit, 67700);
  assert.equal(hdfcRow.debit, 0);
  assert.equal(hdfcRow.drCr, 'Cr');
  assert.equal(hdfcRow.isSelectedLedger, true);

  const rentRow = splitRows.find((r) => r.ledgerName === 'Factory Rent')!;
  assert.equal(rentRow.ledgerGroup, 'Indirect Expenses');
  assert.equal(rentRow.signedAmount, 45000);
  assert.equal(rentRow.debit, 45000);
  assert.equal(rentRow.credit, 0);
  assert.equal(rentRow.drCr, 'Dr');
  assert.equal(rentRow.isSelectedLedger, false);

  // Also test All Company Vouchers mode (ledger = null)
  const companyVouchers = SAMPLE_VOUCHERS.filter(
    (v) => v.companyName === 'Kaveri Precision Components Pvt. Ltd.',
  );
  const allCompanyReport = computeNormalLedger(
    null,
    companyVouchers,
    { fromDate: '2025-04-01', toDate: '2026-03-31' },
    SAMPLE_LEDGERS,
    'Kaveri Precision Components Pvt. Ltd.',
  );
  const totalExpectedLines = companyVouchers.reduce(
    (sum, v) => sum + v.entries.filter((e) => Math.abs(e.amount) > 0.0001).length,
    0,
  );
  assert.equal(allCompanyReport.voucherCount, companyVouchers.length);
  assert.equal(allCompanyReport.rows.length, totalExpectedLines);
  assert.equal(round2(allCompanyReport.totalDebit - allCompanyReport.totalCredit), 0);
});

test('computeNormalLedger preserves period opening and closing balances for a selected ledger', () => {
  const apexLedger = SAMPLE_LEDGERS.find((l) => l.name === 'Apex Auto Ancillaries Ltd.')!;
  const fullYear = computeNormalLedger(
    apexLedger,
    SAMPLE_VOUCHERS,
    { fromDate: '2025-04-01', toDate: '2026-03-31' },
    SAMPLE_LEDGERS,
  );

  assert.equal(fullYear.openingBalance, 184500);
  const expectedClosing = round2(
    fullYear.openingBalance + fullYear.ledgerTotalDebit - fullYear.ledgerTotalCredit,
  );
  assert.equal(fullYear.closingBalance, expectedClosing);

  const q1 = computeNormalLedger(
    apexLedger,
    SAMPLE_VOUCHERS,
    { fromDate: '2025-04-01', toDate: '2025-06-30' },
    SAMPLE_LEDGERS,
  );
  const q2 = computeNormalLedger(
    apexLedger,
    SAMPLE_VOUCHERS,
    { fromDate: '2025-07-01', toDate: '2025-09-30' },
    SAMPLE_LEDGERS,
  );
  assert.equal(q2.openingBalance, q1.closingBalance);
});

test('computeColumnarLedger defaults to grouped columns (avoiding sparse sheets) while supporting F8 auto mode', () => {
  assert.equal(DEFAULT_COLUMNAR_CONFIG.columnarMode, 'grouped');
  assert.equal(DEFAULT_COLUMNAR_CONFIG.visibleColumns.narration, true);
  assert.equal(DEFAULT_COLUMNAR_CONFIG.visibleColumns.itemRate, true);
  assert.equal(DEFAULT_COLUMNAR_CONFIG.visibleColumns.itemValue, true);
  assert.equal(DEFAULT_COLUMNAR_CONFIG.showAlternateUnits, true);
  assert.equal(DEFAULT_COLUMNAR_CONFIG.showDrCrWithAmounts, true);

  const apexLedger = SAMPLE_LEDGERS.find((l) => l.name === 'Apex Auto Ancillaries Ltd.')!;
  const columnar = computeColumnarLedger(apexLedger, SAMPLE_VOUCHERS, {
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
    voucherType: 'Sales',
  });

  assert.equal(columnar.rows.length, 4);
  assert.match(columnar.rows[0].entryId, /^ENT-[0-9A-F]{12}$/);
  assert.equal(columnar.rows[0].companyName, 'Kaveri Precision Components Pvt. Ltd.');
  assert.ok(columnar.totals.taxableValue > 0);
  assert.equal(columnar.totals.cgst, columnar.totals.sgst);
  assert.equal(columnar.totals.igst, 0);

  const groupedCols = getResolvedColumnarColumns(columnar, DEFAULT_COLUMNAR_CONFIG);
  assert.equal(groupedCols.some((c) => c.staticKey === 'igst'), false);
  assert.equal(groupedCols.some((c) => c.staticKey === 'cgst'), true);

  const autoCols = getResolvedColumnarColumns(columnar, {
    ...DEFAULT_COLUMNAR_CONFIG,
    columnarMode: 'auto',
  });
  const dynamicCols = autoCols.filter((c) => c.kind === 'dynamic');
  assert.ok(dynamicCols.some((c) => c.dynamicLedgerName === 'Sales - GST 18%'));
  const salesCol = dynamicCols.find((c) => c.dynamicLedgerName === 'Sales - GST 18%')!;
  assert.equal(getColumnarCellValue(columnar.rows[0], salesCol, true), 144000);
  assert.equal(
    getColumnarTotalValue(columnar.totals, salesCol),
    columnar.totals.dynamicLedgers['Sales - GST 18%'],
  );
});

test('flat Normal & Columnar CSV and XLSX exports are strictly lookup-ready with ISO dates, nonblank keys, and repeated narration', () => {
  assert.equal(formatIndianCurrency(1245800.5), '12,45,800.50');
  assert.equal(formatIndianCurrency(0), '—');
  assert.equal(formatIndianCurrency(0, true), '0.00');

  const company = SAMPLE_COMPANIES[0];
  const hdfcLedger = SAMPLE_LEDGERS.find((l) => l.name === 'HDFC Bank - Current A/c 4892')!;
  const normal = computeNormalLedger(
    hdfcLedger,
    SAMPLE_VOUCHERS,
    { fromDate: '2025-12-01', toDate: '2025-12-31', voucherType: 'Payment' },
    SAMPLE_LEDGERS,
  );

  const normalCsv = generateNormalLedgerCsv(company, normal);
  assert.ok(normalCsv.startsWith('\uFEFF'));
  const parsed = parseCsvRows(normalCsv);

  // Row 1 MUST be the exact flat header row — no title, subtitle, blank, or total rows
  assert.deepEqual(parsed[0], [...NORMAL_LEDGER_FLAT_HEADERS]);
  assert.equal(parsed.length, 1 + normal.rows.length);

  const dataRows = parsed.slice(1);
  assert.equal(dataRows.length, 4);

  for (let i = 0; i < dataRows.length; i += 1) {
    const row = dataRows[i];
    assert.equal(row.length, NORMAL_LEDGER_FLAT_HEADERS.length);
    // Entry ID, Line Key, Line Number (integer), Company, ISO Date, Vch Type, Vch No, Ref, Ledger, Group, Signed, Dr, Cr, Dr/Cr, Narration
    assert.match(row[0], /^ENT-[0-9A-F]{12}$/);
    assert.equal(row[1], `${row[0]}-L0${i + 1}`);
    assert.equal(row[2], String(i + 1)); // integer Line Number, never "1.00"
    assert.equal(row[3], company.name);
    assert.match(row[4], /^\d{2}-\d{2}-\d{4}$/); // dd-mm-yyyy Date
    assert.ok(row[5].trim().length > 0);
    assert.ok(row[6].trim().length > 0);
    assert.ok(row[7].trim().length > 0); // nonblank Reference
    assert.ok(row[8].trim().length > 0); // Ledger Name
    assert.ok(row[9].trim().length > 0); // Ledger Group
    assert.match(row[13], /^(Dr|Cr)$/);
    assert.match(row[14], /Monthly facility utilities split payment/); // Narration repeated on every line
  }

  // Verify XLSX sheet structure & integer style for Line Number
  const normalSheet = buildNormalLedgerSheet(company, normal);
  assert.deepEqual(normalSheet.rows[0].cells, [...NORMAL_LEDGER_FLAT_HEADERS]);
  assert.equal(normalSheet.rows.length, 1 + normal.rows.length);
  assert.deepEqual(normalSheet.integerColumns, [2]);

  const apexLedger = SAMPLE_LEDGERS[0];
  const columnar = computeColumnarLedger(apexLedger, SAMPLE_VOUCHERS, {
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
  });
  const colCsv = generateColumnarLedgerCsv(company, columnar, DEFAULT_COLUMNAR_CONFIG);
  const colParsed = parseCsvRows(colCsv);
  assert.equal(colParsed[0][0], 'Entry ID');
  assert.equal(colParsed[0][1], 'Company');
  assert.equal(colParsed.length, 1 + columnar.rows.length);
  assert.match(colParsed[1][2], /^\d{2}-\d{2}-\d{4}$/);

  const xlsxBytes = generateXlsxWorkbook([
    normalSheet,
    buildColumnarLedgerSheet(company, columnar, DEFAULT_COLUMNAR_CONFIG),
  ]);
  assert.equal(xlsxBytes[0], 0x50);
  assert.equal(xlsxBytes[1], 0x4b);
  assert.equal(xlsxBytes[2], 0x03);
  assert.equal(xlsxBytes[3], 0x04);
  const decoded = new TextDecoder().decode(xlsxBytes);
  assert.match(decoded, /xl\/workbook\.xml/);
  assert.match(decoded, /xl\/worksheets\/sheet1\.xml/);
  assert.match(decoded, /xl\/worksheets\/sheet2\.xml/);
  assert.match(decoded, /<c r="C2" s="7"><v>1<\/v><\/c>/);

  // XML export must deduplicate flattened rows back to 1 VOUCHER element
  const xmlExport = generateTallyLedgerExportXml(company, normal, 'normal');
  const voucherTags = xmlExport.match(/<VOUCHER\b/g) ?? [];
  assert.equal(voucherTags.length, 1);
  assert.match(xmlExport, /<MASTERID>1017<\/MASTERID>/);
});

test('local tally-bridge.mjs forwards CORS + Private Network Access headers, checks health, lists open companies, and routes explicitly to selected company', async () => {
  const mockTallyPort = await getFreeLoopbackPort();
  const bridgePort = await getFreeLoopbackPort();
  const unusedTallyPort = await getFreeLoopbackPort();

  // Start mock Tally XML server on loopback
  const receivedCompanyTags: string[] = [];
  let resolveSlowRequestStarted: () => void = () => {};
  let resolveSlowUpstreamClosed: () => void = () => {};
  let slowUpstreamClosed = false;
  const slowRequestStarted = new Promise<void>((resolve) => {
    resolveSlowRequestStarted = resolve;
  });
  const slowTallyConnectionClosed = new Promise<void>((resolve) => {
    resolveSlowUpstreamClosed = resolve;
  });
  const mockTallyServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      if (body.includes('<SLOW_TEST/>')) {
        resolveSlowRequestStarted();
        const timer = setTimeout(() => res.end('<RESPONSE/>'), 10000);
        res.on('close', () => {
          clearTimeout(timer);
          slowUpstreamClosed = true;
          resolveSlowUpstreamClosed();
        });
        return;
      }
      const companyMatch = body.match(/<SVCURRENTCOMPANY>([\s\S]*?)<\/SVCURRENTCOMPANY>/i);
      if (companyMatch) {
        receivedCompanyTags.push(companyMatch[1].trim());
      }
      const result = handleTallyXmlEnvelope(body);
      res.writeHead(result.status, { 'Content-Type': 'application/xml; charset=utf-8' });
      const responseXml = body.includes('<ID>LedgerVoucherCollection</ID>')
        ? result.xml.replace('</ENVELOPE>', `${' '.repeat(70 * 1024)}</ENVELOPE>`)
        : result.xml;
      res.end(responseXml);
    });
  });

  await new Promise<void>((resolve) => mockTallyServer.listen(mockTallyPort, '127.0.0.1', resolve));

  const bridgePath = path.resolve(process.cwd(), 'tally-bridge.mjs');
  const bridgeProc = spawn(
    process.execPath,
    [bridgePath, `--tally-port=${mockTallyPort}`, `--bridge-port=${bridgePort}`],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  // Wait for bridge startup banner
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tally-bridge.mjs startup timed out')), 5000);
    bridgeProc.stdout.on('data', (chunk: Buffer) => {
      if (chunk.toString('utf8').includes('local bridge active')) {
        clearTimeout(timer);
        resolve();
      }
    });
    bridgeProc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`tally-bridge.mjs exited prematurely with code ${code}`));
    });
  });

  try {
    // 1. Verify OPTIONS preflight emits CORS + Private Network Access headers
    const preflight = await fetch(`http://127.0.0.1:${bridgePort}/`, {
      method: 'OPTIONS',
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');

    const settings: LocalServerSettings = {
      enabled: true,
      host: '127.0.0.1',
      bridgePort,
      tallyPort: mockTallyPort,
      timeoutMs: 5000,
    };

    // 2. Verify live bridge health reports Tally reachable & counts open companies
    const health = await checkBridgeHealth(settings);
    assert.equal(health.bridgeReachable, true);
    assert.equal(health.tallyReachable, true);
    assert.equal(health.openCompaniesCount, SAMPLE_COMPANIES.length);

    // 3. Verify health reports tallyReachable: false when forwarding to an unused Tally port
    const unreachableHealth = await checkBridgeHealth({
      ...settings,
      tallyPort: unusedTallyPort,
    });
    assert.equal(unreachableHealth.bridgeReachable, true);
    assert.equal(unreachableHealth.tallyReachable, false);

    // 4. Verify non-local bridge host is rejected by client validation
    assert.throws(
      () =>
        resolveBridgeEndpoint({
          ...settings,
          host: '192.168.1.50',
        }),
      /127\.0\.0\.1 or localhost/,
    );

    // 5. Verify open companies listing + explicit routing to selected company
    const companiesRes = await fetchTallyCompanies(settings);
    assert.equal(companiesRes.data.length, SAMPLE_COMPANIES.length);

    const secondCompany = companiesRes.data[1].name;
    const ledgersRes = await fetchTallyLedgers(settings, secondCompany);
    assert.ok(ledgersRes.data.length >= 3);
    assert.ok(ledgersRes.data.every((l) => l.companyName === secondCompany));

    const vouchersRes = await fetchTallyVouchers(
      settings,
      secondCompany,
      'Western Engineering Works',
      '2025-04-01',
      '2026-03-31',
      'normal',
    );
    assert.equal(vouchersRes.data.length, 3);
    assert.equal(vouchersRes.log.responseXmlTruncated, true);
    assert.ok((vouchersRes.log.responseXmlOriginalLength ?? 0) > 70 * 1024);
    assert.ok(vouchersRes.log.responseXml.length < 65 * 1024);
    assert.match(vouchersRes.log.responseXml, /omitted .* middle characters/);
    assert.ok(receivedCompanyTags.includes(secondCompany));

    const daybookRes = await fetchTallyDaybookVouchers(
      settings,
      secondCompany,
      '2025-04-01',
      '2026-03-31',
    );
    assert.ok(daybookRes.data.length >= vouchersRes.data.length);
    assert.ok(daybookRes.data.every((voucher) => voucher.companyName === secondCompany));

    // Aborting a client request must also close the bridge's upstream Tally request.
    const abortController = new AbortController();
    const slowResponse = fetch(
      `http://127.0.0.1:${bridgePort}/?tallyPort=${mockTallyPort}&timeoutMs=20000`,
      {
        method: 'POST',
        body: '<SLOW_TEST/>',
        signal: abortController.signal,
      },
    );
    await Promise.race([
      slowRequestStarted,
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('Mock Tally did not receive the slow request')), 1000),
      ),
    ]);
    abortController.abort();
    await assert.rejects(slowResponse, (err: unknown) => err instanceof Error && err.name === 'AbortError');
    await Promise.race([
      slowTallyConnectionClosed,
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error('Bridge did not cancel its upstream Tally request')), 1000),
      ),
    ]);
    assert.equal(slowUpstreamClosed, true);

    // 6. Verify empty company name is rejected before sending
    await assert.rejects(
      () => fetchTallyLedgers(settings, '   '),
      /Select an open Tally company/,
    );
  } finally {
    bridgeProc.kill('SIGTERM');
    await new Promise<void>((resolve) => mockTallyServer.close(() => resolve()));
  }
});

test('preserves custom Tally voucher types, sanitizes invalid control chars, uses Vouchers : Ledger CHILDOF, and parses Tally report XMLs', () => {
  const dirtyXml = `\uFEFF<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE><BODY><DATA><TALLYMESSAGE>
  <VOUCHER VCHTYPE="Cash Receipt">
    <MASTERID>9901</MASTERID>
    <DATE>20250401</DATE>
    <VOUCHERTYPENAME>Cash Receipt</VOUCHERTYPENAME>
    <VOUCHERNUMBER>CR-101</VOUCHERNUMBER>
    <PARTYLEDGERNAME>POLY EC</PARTYLEDGERNAME>
    <NARRATION>Cash&#1; collection\x02 OK</NARRATION>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-15000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
    <ALLLEDGERENTRIES.LIST><LEDGERNAME>POLY EC</LEDGERNAME><AMOUNT>15000.00</AMOUNT></ALLLEDGERENTRIES.LIST>
  </VOUCHER>
</TALLYMESSAGE></DATA></BODY></ENVELOPE>`;

  const parsed = parseVouchersXml(dirtyXml, 'Curewell');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].voucherType, 'Cash Receipt');
  assert.equal(parsed[0].narration, 'Cash collection OK');

  const ledVchReq = buildTallyRequestXml({
    kind: 'vouchers',
    companyName: 'Curewell',
    ledgerName: 'Cash & Bank',
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
  });
  assert.match(ledVchReq, /<TYPE>Vouchers : Ledger<\/TYPE>/);
  assert.match(ledVchReq, /<LEDGERNAME>Cash &amp; Bank<\/LEDGERNAME>/);
  assert.match(ledVchReq, /<CHILDOF>##LEDGERNAME<\/CHILDOF>/);

  const reportReq = buildTallyReportXml('Trial Balance', 'Curewell', '2025-04-01', '2026-03-31');
  assert.match(reportReq, /<REPORTNAME>Trial Balance<\/REPORTNAME>/);

  const tbRows = parseTrialBalanceXml(
    `<ENVELOPE><DSPACCNAME><DSPDISPNAME>Cash-in-Hand</DSPDISPNAME></DSPACCNAME><DSPACCINFO><DSPCLDRAMT><DSPCLDRAMTA>-8037.00</DSPCLDRAMTA></DSPCLDRAMT><DSPCLCRAMT><DSPCLCRAMTA></DSPCLCRAMTA></DSPCLCRAMT></DSPACCINFO></ENVELOPE>`,
  );
  assert.equal(tbRows.length, 1);
  assert.equal(tbRows[0].closingDebit, 8037);

  const plRows = parseFinancialReportXml(
    `<ENVELOPE><DSPACCNAME><DSPDISPNAME>Sales Accounts</DSPDISPNAME></DSPACCNAME><PLAMT><PLSUBAMT></PLSUBAMT><BSMAINAMT>10015177.07</BSMAINAMT></PLAMT></ENVELOPE>`,
  );
  assert.equal(plRows[0].mainAmount, 10015177.07);

  const bills = parseBillsOutstandingXml(
    `<ENVELOPE><BILLFIXED><BILLDATE>1-Mar-23</BILLDATE><BILLREF>J-1658</BILLREF><BILLPARTY>Similia</BILLPARTY></BILLFIXED><BILLCL>245592.00</BILLCL><BILLDUE>1-Mar-23</BILLDUE><BILLOVERDUE>948</BILLOVERDUE><BILLVCHTYPE>Opening Balance</BILLVCHTYPE><BILLVCHNUMBER></BILLVCHNUMBER><BILLVCHAMOUNT>245592.00</BILLVCHAMOUNT></ENVELOPE>`,
  );
  assert.equal(bills[0].overdueDays, 948);
  assert.equal(bills[0].pendingAmount, 245592);

  const ratios = parseRatioAnalysisXml(`<ENVELOPE><RATIONAME>Current Ratio</RATIONAME><RATIOVALUE>39.8 : 1</RATIOVALUE></ENVELOPE>`);
  assert.equal(ratios[0].value, '39.8 : 1');

  const stats = parseStatisticsXml(`<ENVELOPE><STATNAME>ADS SALES</STATNAME><STATVALUE><STATDIRECT>1599</STATDIRECT><STATCANCELLED>(1cancelled )</STATCANCELLED></STATVALUE></ENVELOPE>`);
  assert.equal(stats[0].count, 1599);
});

test('in-app ledger adjustments (exclude, opening override, narration override, manual entry) propagate to reports and Excel', () => {
  const company = SAMPLE_COMPANIES[0];
  const hdfcLedger = SAMPLE_LEDGERS.find((l) => l.name === 'HDFC Bank - Current A/c 4892')!;
  const baseReport = computeNormalLedger(
    hdfcLedger,
    SAMPLE_VOUCHERS,
    { fromDate: '2025-12-01', toDate: '2025-12-31' },
    SAMPLE_LEDGERS,
  );
  const firstVoucherId = baseReport.rows[0].voucherId;

  const adjusted = computeNormalLedger(
    hdfcLedger,
    SAMPLE_VOUCHERS,
    {
      fromDate: '2025-12-01',
      toDate: '2025-12-31',
      adjustments: {
        ...DEFAULT_ADJUSTMENT_STATE,
        excludedVoucherIds: [firstVoucherId],
        openingBalanceOverride: 500000,
        manualAdjustments: [
          {
            id: 'adj-1',
            date: '2025-12-28',
            voucherType: 'Journal',
            voucherNumber: 'ADJ-1',
            particulars: 'Bank Charges',
            signedAmount: -500,
            narration: 'Year-end bank charges adjustment',
          },
        ],
      },
    },
    SAMPLE_LEDGERS,
  );

  assert.equal(adjusted.openingBalance, 500000);
  assert.equal(adjusted.rows.some((r) => r.voucherId === firstVoucherId), false);
  assert.equal(adjusted.rows.some((r) => r.voucherNumber === 'ADJ-1'), true);

  const sheet = buildNormalLedgerSheet(company, adjusted);
  assert.equal(sheet.rows.length, 1 + adjusted.rows.length);
});

test('CA audit engines compute Cash Sec. 36(4) Payments, MSME FIFO 43B(h), Voucher Gaps, GST Summary, and Ledger Trial Summary', () => {
  const supplier = {
    name: 'Test Supplier',
    companyName: 'AuditCo',
    parentGroup: 'Sundry Creditors',
    openingBalance: -50000, // 50,000 Cr payable
  };
  const cashLedger = {
    name: 'Cash',
    companyName: 'AuditCo',
    parentGroup: 'Cash-in-Hand',
    openingBalance: 15000, // 15,000 Dr
  };

  const vouchers: TallyVoucher[] = [
    {
      id: 'v0',
      companyName: 'AuditCo',
      date: '2025-04-05',
      voucherType: 'Receipt',
      voucherNumber: 'REC-1',
      partyLedgerName: 'Customer A',
      narration: 'Cash receipt should NOT be flagged in Sec. 36(4) payments audit',
      entries: [
        { ledgerName: 'Cash', amount: 25000 },
        { ledgerName: 'Customer A', amount: -25000 },
      ],
    },
    {
      id: 'v1',
      companyName: 'AuditCo',
      date: '2025-04-10',
      voucherType: 'Purchase',
      voucherNumber: 'PUR-1',
      partyLedgerName: 'Test Supplier',
      partyGstinOrTin: '29ABCDE1234F1Z5',
      narration: 'Purchase goods',
      entries: [
        { ledgerName: 'Purchase A/c', amount: 10000 },
        { ledgerName: 'Input CGST', amount: 900 },
        { ledgerName: 'Input SGST', amount: 900 },
        { ledgerName: 'Test Supplier', amount: -11800 },
      ],
    },
    {
      id: 'v2',
      companyName: 'AuditCo',
      date: '2025-06-15',
      voucherType: 'Payment',
      voucherNumber: 'PAY-1',
      partyLedgerName: 'Test Supplier',
      narration: 'Delayed cash payment',
      entries: [
        { ledgerName: 'Test Supplier', amount: 50000 }, // settles OPENING (2025-04-01 -> 2025-06-15 = 75 days > 45)
        { ledgerName: 'Cash', amount: -50000 },
      ],
    },
    {
      id: 'v3',
      companyName: 'AuditCo',
      date: '2025-06-20',
      voucherType: 'Payment',
      voucherNumber: 'PAY-3', // PAY-2 missing!
      partyLedgerName: 'Expense',
      narration: 'Split cash',
      entries: [
        { ledgerName: 'Expense', amount: 6000 },
        { ledgerName: 'Cash', amount: -6000 },
      ],
    },
    {
      id: 'v4',
      companyName: 'AuditCo',
      date: '2025-06-20',
      voucherType: 'Payment',
      voucherNumber: 'PAY-4',
      partyLedgerName: 'Expense',
      narration: 'Split cash 2',
      entries: [
        { ledgerName: 'Expense', amount: 6000 },
        { ledgerName: 'Cash', amount: -6000 },
      ],
    },
    {
      id: 'v5',
      companyName: 'AuditCo',
      date: '2025-06-22',
      voucherType: 'Payment',
      voucherNumber: 'PAY-5',
      partyLedgerName: 'Rent',
      narration: 'Under threshold party 1',
      entries: [
        { ledgerName: 'Rent', amount: 6000 },
        { ledgerName: 'Cash', amount: -6000 },
      ],
    },
    {
      id: 'v6',
      companyName: 'AuditCo',
      date: '2025-06-22',
      voucherType: 'Payment',
      voucherNumber: 'PAY-6',
      partyLedgerName: 'Travel',
      narration: 'Under threshold party 2',
      entries: [
        { ledgerName: 'Travel', amount: 6000 },
        { ledgerName: 'Cash', amount: -6000 },
      ],
    },
    {
      id: 'v7-bank',
      companyName: 'AuditCo',
      date: '2025-07-15',
      voucherType: 'Contra',
      voucherNumber: 'CNT-1',
      partyLedgerName: 'Federal Bank Ltd - 6375',
      narration: 'Cash deposit into bank account should be filtered out of Sec. 36(4) exceptions',
      entries: [
        { ledgerName: 'Federal Bank Ltd - 6375', amount: 32500 },
        { ledgerName: 'Cash', amount: -32500 },
      ],
    },
  ];

  const bankLedger: TallyLedgerMaster = {
    name: 'Federal Bank Ltd - 6375',
    companyName: 'AuditCo',
    parentGroup: 'Bank Accounts',
    openingBalance: 0,
  };
  const cashAudit = computeCashAudit(cashLedger, vouchers, '2025-04-01', '2026-03-31', 10000, [
    cashLedger,
    supplier,
    bankLedger,
  ]);
  // Receipt REC-1 (25,000 Dr) AND Bank deposit CNT-1 (32,500 Cr to Bank Accounts) must NOT appear in singleTxns
  assert.equal(cashAudit.excludedBankTransfersCount, 1);
  assert.equal(cashAudit.singleTxns.length, 1);
  assert.equal(cashAudit.singleTxns[0].voucherNumber, 'PAY-1');
  // 2025-06-22 has 6000 Rent + 6000 Travel -> highDays = 3;
  // sameLedgerDayPayments flags ONLY multi-entry same-ledger days > 10k: 2025-06-20 Expense (12k, 2 entries: PAY-3 & PAY-4)!
  assert.equal(cashAudit.sameLedgerDayPayments.length, 1);
  assert.equal(cashAudit.sameLedgerDayPayments[0].partyLedger, 'Expense');
  assert.equal(cashAudit.sameLedgerDayPayments[0].totalPaid, 12000);
  assert.equal(cashAudit.sameLedgerDayPayments[0].voucherCount, 2);
  assert.equal(cashAudit.sameLedgerDayPayments[0].entries.length, 2);
  assert.ok(cashAudit.negativeBalanceEvents.length >= 1);

  const msmeAudit = computeMsmeFifoAudit(supplier, vouchers, '2025-04-01', '2026-03-31', 45);
  assert.equal(msmeAudit.delayedSettlements.length, 1);
  assert.equal(msmeAudit.delayedSettlements[0].daysTaken, 75);
  assert.equal(msmeAudit.overdueClosing43bh.length, 1); // PUR-1 unpaid > 45d as of 2026-03-31
  assert.ok((msmeAudit.allSettlementWorkings ?? []).length >= 2);

  const gaps = computeVoucherNumberGaps(vouchers, 'AuditCo', '2025-04-01', '2026-03-31');
  const payGap = gaps.find((g) => g.voucherType === 'Payment')!;
  assert.deepEqual(payGap.missingNumbers, [2]);

  const gst = computeGstVoucherSummary(vouchers, 'AuditCo', '2025-04-01', '2026-03-31');
  assert.equal(gst.length, 1);
  assert.equal(gst[0].cgst, 900);

  const trial = computeLedgerTrialSummary([supplier, cashLedger], vouchers, 'AuditCo', '2025-04-01', '2026-03-31');
  assert.equal(trial.length, 2);
});

test('financial report totaling helpers compute Balance Sheet Assets/Liabilities, Trial Balance totals, and P&L Income - Expenses accurately', () => {
  const tbSummary = summarizeTrialBalance([
    { name: 'Capital Account', closingDebit: 9500, closingCredit: 1395229.29, netBalance: -1385729.29, isPrimaryGroup: true },
    { name: 'Reserves & Surplus', closingDebit: 0, closingCredit: 1300729.29, netBalance: -1300729.29, isPrimaryGroup: false },
    { name: 'Fixed Assets', closingDebit: 5459776.77, closingCredit: 0, netBalance: 5459776.77, isPrimaryGroup: true },
    { name: 'Computer', closingDebit: 5459776.77, closingCredit: 0, netBalance: 5459776.77, isPrimaryGroup: false },
  ]);
  assert.equal(tbSummary.usedPrimaryGroups, true);
  assert.equal(tbSummary.totalDebit, 5469276.77);
  assert.equal(tbSummary.totalCredit, 1395229.29);
  assert.equal(tbSummary.difference, 4074047.48);

  const plSummary = summarizeProfitAndLoss([
    { name: 'Sales Accounts', subAmount: null, mainAmount: 10015177.07, isPrimaryGroup: true },
    { name: 'Kerala State Sales', subAmount: 8296993.93, mainAmount: null, isPrimaryGroup: false },
    { name: 'Indirect Incomes', subAmount: null, mainAmount: 26397, isPrimaryGroup: true },
    { name: 'Cost of Sales :', subAmount: null, mainAmount: -1821483.42, isPrimaryGroup: true },
    { name: 'Indirect Expenses', subAmount: null, mainAmount: -6796758.77, isPrimaryGroup: true },
  ]);
  assert.equal(plSummary.totalIncome, 10041574.07);
  assert.equal(plSummary.totalExpenses, 8618242.19);
  assert.equal(plSummary.netProfitLoss, 1423331.88);

  const bsSummary = summarizeBalanceSheet([
    { name: 'Capital Account', subAmount: null, mainAmount: 1385729.29, isPrimaryGroup: true },
    { name: 'Current Liabilities', subAmount: null, mainAmount: 115856, isPrimaryGroup: true },
    { name: 'Fixed Assets', subAmount: null, mainAmount: -1000000, isPrimaryGroup: true },
    { name: 'Current Assets', subAmount: null, mainAmount: -501585.29, isPrimaryGroup: true },
  ]);
  assert.equal(bsSummary.totalLiabilities, 1501585.29);
  assert.equal(bsSummary.totalAssets, 1501585.29);
  assert.equal(bsSummary.difference, 0);
  assert.equal(bsSummary.matched, true);

  const sheet = buildReportSheet(
    'Balance Sheet',
    ['Particulars', 'Side', 'Amount'],
    [
      ['Capital Account', 'Liability', 1385729.29],
      ['Total Liabilities', 'Summary', 1385729.29],
    ],
    undefined,
    [],
    [1],
  );
  assert.equal(sheet.rows[2].style, 'total');
  assert.ok(sheet.colWidths[0] >= 'Total Liabilities'.length + 5);
});

test('Daybook engine and 2-sheet workbook builder aggregate voucher register and flattened lines cleanly', () => {
  const company = SAMPLE_COMPANIES[0];
  const daybook = computeDaybookRows(
    SAMPLE_VOUCHERS,
    company.name,
    '2025-04-01',
    '2026-03-31',
    'All',
    '',
  );
  const expectedCompanyCount = SAMPLE_VOUCHERS.filter(
    (v) => v.companyName === company.name && v.date >= '2025-04-01' && v.date <= '2026-03-31',
  ).length;
  assert.equal(daybook.length, expectedCompanyCount);
  for (const r of daybook) {
    assert.equal(round2(r.debitAmount), round2(r.creditAmount));
    assert.ok(r.debitLedgers.length > 0 && r.creditLedgers.length > 0);
  }

  const flatAll = computeNormalLedger(
    null,
    SAMPLE_VOUCHERS,
    { fromDate: '2025-04-01', toDate: '2026-03-31' },
    SAMPLE_LEDGERS,
    company.name,
  );
  const sheets = buildDaybookWorkbookSheets(company, daybook, flatAll);
  assert.equal(sheets.length, 2);
  assert.equal(sheets[0].name, 'Daybook (Vouchers)');
  assert.equal(sheets[1].name, 'Daybook (All Lines)');
  assert.equal(sheets[0].rows[sheets[0].rows.length - 1].style, 'total');

  const bytes = generateXlsxWorkbook(sheets);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
});

test('full-year Tally XML import exports every voucher and ledger line to a complete two-sheet XLSX', async () => {
  const companyName = 'Full Year Test Co';
  const fromDate = '2025-04-01';
  const toDate = '2026-03-31';
  const voucherCount = 5000;
  const amountTotal = 252500;
  const toTallyDate = (date: Date) =>
    `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;

  const xmlParts = [
    '<?xml version="1.0" encoding="UTF-8"?><ENVELOPE><BODY><DATA><TALLYMESSAGE>',
    `<COMPANY NAME="${companyName}"><NAME>${companyName}</NAME><GUID>full-year-guid</GUID><STARTINGFROM>20250401</STARTINGFROM><ENDINGAT>20260331</ENDINGAT>`,
    '<LEDGER NAME="Customer"><NAME>Customer</NAME><PARENT>Sundry Debtors</PARENT><OPENINGBALANCE>0</OPENINGBALANCE></LEDGER>',
    '<LEDGER NAME="Sales"><NAME>Sales</NAME><PARENT>Sales Accounts</PARENT><OPENINGBALANCE>0</OPENINGBALANCE></LEDGER>',
  ];
  for (let i = 0; i < voucherCount; i += 1) {
    const date = new Date(Date.UTC(2025, 3, 1 + (i % 365)));
    const voucherNumber = `FY-${String(i + 1).padStart(5, '0')}`;
    const amount = (i % 100) + 1;
    xmlParts.push(
      `<VOUCHER REMOTEID="full-year-${i + 1}" VCHTYPE="Sales"><DATE>${toTallyDate(date)}</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>${voucherNumber}</VOUCHERNUMBER><PARTYLEDGERNAME>Customer</PARTYLEDGERNAME><NARRATION>Full-year import test ${i + 1}</NARRATION>`,
      `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Customer</LEDGERNAME><AMOUNT>-${amount}.00</AMOUNT></ALLLEDGERENTRIES.LIST>`,
      `<ALLLEDGERENTRIES.LIST><LEDGERNAME>Sales</LEDGERNAME><AMOUNT>${amount}.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>`,
    );
  }
  xmlParts.push('</COMPANY></TALLYMESSAGE></DATA></BODY></ENVELOPE>');

  const imported = await parseTallyXmlBlobStreaming(
    new Blob([xmlParts.join('')], { type: 'application/xml' }),
    'full-year.xml',
    undefined,
    64 * 1024,
  );
  assert.deepEqual(imported.warnings, []);
  assert.equal(imported.companies.length, 1);
  const company = imported.companies[0];
  const dataset = imported.datasetsByCompany.get(companyName);
  assert.ok(dataset);
  assert.equal(dataset.vouchers.length, voucherCount);
  assert.equal(dataset.ledgers.length, 2);

  const daybookRows = computeDaybookRows(dataset.vouchers, companyName, fromDate, toDate);
  assert.equal(daybookRows.length, voucherCount);
  assert.equal(daybookRows[0].date, fromDate);
  assert.equal(daybookRows[daybookRows.length - 1].date, toDate);
  assert.equal(new Set(daybookRows.map((row) => row.date.slice(0, 7))).size, 12);
  assert.equal(daybookRows.reduce((sum, row) => sum + row.debitAmount, 0), amountTotal);
  assert.equal(daybookRows.reduce((sum, row) => sum + row.creditAmount, 0), amountTotal);

  const flatReport = computeNormalLedger(
    null,
    dataset.vouchers,
    { fromDate, toDate },
    dataset.ledgers,
    companyName,
  );
  assert.equal(flatReport.rows.length, voucherCount * 2);
  const sheets = buildDaybookWorkbookSheets(company, daybookRows, flatReport).map((sheet) =>
    applyExcelExportHeading(sheet, {
      company,
      reportTitle: sheet.name,
      ledgerName: 'Daybook (All Ledgers)',
      masterType: 'Vouchers / Daybook',
      fromDate,
      toDate,
      exportedAt: '2026-12-07 00:00:00',
    }),
  );

  let finalProgress = 0;
  const workbook = await generateXlsxWorkbookBlobAsync(sheets, (percent) => {
    finalProgress = percent;
  });
  assert.equal(finalProgress, 100);
  assert.ok(workbook.size > 10000);

  const bytes = new Uint8Array(await workbook.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const zipEntries = new Map<string, string>();
  let offset = 0;
  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const compressionMethod = view.getUint16(offset + 8, true);
    assert.equal(compressionMethod, 0);
    const dataSize = view.getUint32(offset + 18, true);
    const fileNameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const fileNameStart = offset + 30;
    const dataStart = fileNameStart + fileNameLength + extraLength;
    const fileName = decoder.decode(bytes.subarray(fileNameStart, fileNameStart + fileNameLength));
    zipEntries.set(fileName, decoder.decode(bytes.subarray(dataStart, dataStart + dataSize)));
    offset = dataStart + dataSize;
  }

  const workbookXml = zipEntries.get('xl/workbook.xml');
  const voucherSheetXml = zipEntries.get('xl/worksheets/sheet1.xml');
  const lineSheetXml = zipEntries.get('xl/worksheets/sheet2.xml');
  assert.ok(workbookXml);
  assert.ok(voucherSheetXml);
  assert.ok(lineSheetXml);
  assert.match(workbookXml, /Daybook \(Vouchers\)/);
  assert.match(workbookXml, /Daybook \(All Lines\)/);
  assert.equal((voucherSheetXml.match(/<row r="/g) ?? []).length, voucherRowsWithHeading(daybookRows.length));
  assert.equal((lineSheetXml.match(/<row r="/g) ?? []).length, 9 + 1 + voucherCount * 2);
  assert.match(voucherSheetXml, /FY-00001/);
  assert.match(voucherSheetXml, /FY-05000/);
  assert.match(voucherSheetXml, /<v>252500<\/v>/);
  assert.match(voucherSheetXml, /01-04-2025/);
  assert.match(voucherSheetXml, /31-03-2026/);

  function voucherRowsWithHeading(count: number): number {
    return 9 + 1 + count + 1;
  }
});

test('streamed import reconciles company metadata names with SVCURRENTCOMPANY aliases', async () => {
  const companyName = 'Streaming Import Test Co';
  const currentCompanyName = `${companyName} 2025-26`;
  const importXml = `<ENVELOPE>
    <BODY><IMPORTDATA>
      <REQUESTDESC><STATICVARIABLES><SVCURRENTCOMPANY>${currentCompanyName}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE><VOUCHER VCHTYPE="Receipt">
          <DATE>20250401</DATE><VOUCHERNUMBER>R-1</VOUCHERNUMBER>
          <ALLLEDGERENTRIES.LIST><LEDGERNAME>Customer</LEDGERNAME><AMOUNT>-100</AMOUNT></ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>100</AMOUNT></ALLLEDGERENTRIES.LIST>
        </VOUCHER></TALLYMESSAGE>
        <TALLYMESSAGE><COMPANY NAME="${companyName}"><NAME>${companyName}</NAME></COMPANY></TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA></BODY>
  </ENVELOPE>`;

  const imported = await parseTallyXmlBlobStreaming(
    new Blob([importXml], { type: 'application/xml' }),
    'transactions.xml',
    undefined,
    64,
  );
  const dataset = imported.datasetsByCompany.get(companyName);

  assert.equal(imported.companies.length, 1);
  assert.equal(imported.companies[0].name, companyName);
  assert.ok(dataset);
  assert.equal(dataset.vouchers.length, 1);
  assert.equal(dataset.vouchers[0].companyName, companyName);
  assert.deepEqual(
    dataset.vouchers[0].entries.map((entry) => entry.ledgerName),
    ['Customer', 'Cash'],
  );
});

test('Excel heading wrapper, empty ledger filter, Columnar Daybook, and streaming XML parser work reliably', async () => {
  const company = {
    ...SAMPLE_COMPANIES[0],
    companyNumber: '10042',
    phone: '+91-9876543210',
    email: 'accounts@example.com',
  };
  const normal = computeNormalLedger(
    SAMPLE_LEDGERS[0],
    SAMPLE_VOUCHERS,
    { fromDate: '2025-04-01', toDate: '2026-03-31' },
    SAMPLE_LEDGERS,
    company.name,
  );
  const rawSheet = buildNormalLedgerSheet(company, normal);
  const headed = applyExcelExportHeading(rawSheet, {
    company,
    reportTitle: 'Ledger Statement',
    ledgerName: SAMPLE_LEDGERS[0].name,
    masterType: SAMPLE_LEDGERS[0].parentGroup,
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
    exportedAt: '07-12-2026 11:30:00',
  });
  assert.equal(headed.rows[0].style, 'title');
  assert.ok(String(headed.rows[0].cells[0]).includes(company.name));
  assert.ok(String(headed.rows[1].cells[0]).includes('10042'));
  assert.ok(String(headed.rows[2].cells[0]).includes('+91-9876543210'));
  assert.ok(String(headed.rows[3].cells[0]).includes(SAMPLE_LEDGERS[0].name));
  assert.ok(String(headed.rows[4].cells[0]).includes(SAMPLE_LEDGERS[0].parentGroup));
  assert.ok(String(headed.rows[5].cells[0]).includes('01-04-2025 to 31-03-2026'));
  assert.ok(String(headed.rows[6].cells[0]).includes('07-12-2026 11:30:00'));
  assert.ok(String(headed.rows[7].cells[0]).includes('Exported using LedgerBridge'));
  for (let i = 0; i < 8; i++) {
    assert.ok(!String(headed.rows[i].cells[0]).includes('|'));
  }

  // Empty ledger filtering
  assert.equal(
    isLedgerActiveInYear({ name: 'Dead Ledger', companyName: company.name, parentGroup: 'Indirect Expenses', openingBalance: 0, closingBalance: 0 }, 0),
    false,
  );
  assert.equal(
    isLedgerActiveInYear({ name: 'Opening Only', companyName: company.name, parentGroup: 'Capital Account', openingBalance: 5000, closingBalance: 5000 }, 0),
    true,
  );
  assert.equal(
    isLedgerActiveInYear({ name: 'Square Off Active', companyName: company.name, parentGroup: 'Indirect Expenses', openingBalance: 0, closingBalance: 0 }, 2),
    true,
  );

  // Selected-period activity filtering (settled in Q1 -> inactive in Q3)
  const qLedgers = [
    { name: 'Cash', companyName: company.name, parentGroup: 'Cash-in-Hand', openingBalance: 10000, closingBalance: 10000 },
    { name: 'Temp Vendor', companyName: company.name, parentGroup: 'Sundry Creditors', openingBalance: 0, closingBalance: 0 },
  ];
  const qVouchers: TallyVoucher[] = [
    {
      id: 'qv1',
      companyName: company.name,
      date: '2025-04-15',
      voucherType: 'Purchase',
      voucherNumber: 'P-1',
      partyLedgerName: 'Temp Vendor',
      narration: 'Purchase Q1',
      entries: [
        { ledgerName: 'Purchase', amount: 5000 },
        { ledgerName: 'Temp Vendor', amount: -5000 },
      ],
    },
    {
      id: 'qv2',
      companyName: company.name,
      date: '2025-05-10',
      voucherType: 'Payment',
      voucherNumber: 'PY-1',
      partyLedgerName: 'Temp Vendor',
      narration: 'Paid Q1',
      entries: [
        { ledgerName: 'Temp Vendor', amount: 5000 },
        { ledgerName: 'Cash', amount: -5000 },
      ],
    },
  ];
  const q1Idx = computeLedgerPeriodActivityIndex(qLedgers, qVouchers, '2025-04-01', '2025-06-30', true);
  assert.equal(q1Idx.get('temp vendor')?.active, true);
  assert.equal(q1Idx.get('temp vendor')?.periodVoucherCount, 2);
  const q3Idx = computeLedgerPeriodActivityIndex(qLedgers, qVouchers, '2025-10-01', '2025-12-31', true);
  assert.equal(q3Idx.get('temp vendor')?.active, false);
  assert.equal(q3Idx.get('cash')?.active, true); // openingBalance = 10000 - 5000 = 5000 != 0

  // Columnar Daybook across all ledgers (ledger = null)
  const colDaybook = computeColumnarLedger(
    null,
    SAMPLE_VOUCHERS,
    { fromDate: '2025-04-01', toDate: '2026-03-31' },
    company.name,
  );
  assert.equal(colDaybook.ledger.name, 'Daybook (All Ledgers)');
  assert.ok(colDaybook.rows.length > 0);
  assert.ok(colDaybook.dynamicLedgerNames.length > 0);

  // Streaming multi-chunk XML parser across small 64-byte boundaries
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <BODY>
    <DATA>
      <TALLYMESSAGE>
        <COMPANY NAME="Stream Test Co">
          <NAME>Stream Test Co</NAME>
          <COMPANYNUMBER>99101</COMPANYNUMBER>
          <STARTINGFROM>20250401</STARTINGFROM>
        </COMPANY>
        <LEDGER NAME="Cash">
          <PARENT>Cash-in-Hand</PARENT>
          <OPENINGBALANCE>-1000</OPENINGBALANCE>
        </LEDGER>
        <VOUCHER VCHTYPE="Payment" ACTION="Create">
          <DATE>20250501</DATE>
          <VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>
          <VOUCHERNUMBER>PMT-77</VOUCHERNUMBER>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Office Rent</LEDGERNAME>
            <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
            <AMOUNT>-5000</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Cash</LEDGERNAME>
            <ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE>
            <AMOUNT>5000</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>
    </DATA>
  </BODY>
</ENVELOPE>`;
  const blob = new Blob([sampleXml], { type: 'application/xml' });
  const streamed = await parseTallyXmlBlobStreaming(blob, 'big-export.xml', undefined, 64);
  assert.equal(streamed.companies.length, 1);
  assert.equal(streamed.companies[0].name, 'Stream Test Co');
  assert.equal(streamed.companies[0].companyNumber, '99101');
  const ds = streamed.datasetsByCompany.get('Stream Test Co');
  assert.ok(ds);
  assert.equal(ds.ledgers.length, 1);
  assert.equal(ds.ledgers[0].name, 'Cash');
  assert.equal(ds.vouchers.length, 1);
  assert.equal(ds.vouchers[0].voucherNumber, 'PMT-77');

  // Expanded Tally F8 / Transactions.xml fields & Columnar Type modes
  const enrichedXml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <BODY>
    <DATA>
      <TALLYMESSAGE>
        <VOUCHER VCHTYPE="Office Sales" ACTION="Create">
          <DATE>20250401</DATE>
          <VOUCHERTYPENAME>Office Sales</VOUCHERTYPENAME>
          <VOUCHERNUMBER>CWO/1/25-26</VOUCHERNUMBER>
          <PARTYLEDGERNAME>POLY EC</PARTYLEDGERNAME>
          <BASICBUYERNAME>POLY EC Buyer</BASICBUYERNAME>
          <PLACEOFSUPPLY>Kerala</PLACEOFSUPPLY>
          <STATENAME>Kerala</STATENAME>
          <ENTEREDBY>admin</ENTEREDBY>
          <INVOICEORDERLIST.LIST>
            <BASICORDERDATE>20250401</BASICORDERDATE>
            <BASICPURCHASEORDERNO>1559</BASICPURCHASEORDERNO>
          </INVOICEORDERLIST.LIST>
          <ALLINVENTORYENTRIES.LIST>
            <STOCKITEMNAME>Curevet 1 250g</STOCKITEMNAME>
            <GSTHSNNAME>3004</GSTHSNNAME>
            <RATE>937.50/Nos</RATE>
            <BILLEDQTY>1 Nos</BILLEDQTY>
            <BILLEDQTY_ALT>12 Boxes</BILLEDQTY_ALT>
            <AMOUNT>-937.50</AMOUNT>
          </ALLINVENTORYENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>POLY EC</LEDGERNAME>
            <AMOUNT>-1050.00</AMOUNT>
            <BILLALLOCATIONS.LIST>
              <NAME>CWO/1/25-26</NAME>
              <BILLTYPE>New Ref</BILLTYPE>
            </BILLALLOCATIONS.LIST>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>Sales Bills @12%</LEDGERNAME>
            <AMOUNT>937.50</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>CGST</LEDGERNAME>
            <AMOUNT>56.25</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>SGST</LEDGERNAME>
            <AMOUNT>56.25</AMOUNT>
          </ALLLEDGERENTRIES.LIST>
        </VOUCHER>
      </TALLYMESSAGE>
    </DATA>
  </BODY>
</ENVELOPE>`;
  const enrichedVch = parseVouchersXml(enrichedXml, 'Curewell');
  assert.equal(enrichedVch.length, 1);
  assert.equal(enrichedVch[0].placeOfSupply, 'Kerala');
  assert.equal(enrichedVch[0].orderDetails, '1559 (2025-04-01)');
  assert.equal(enrichedVch[0].stockItemsSummary, 'Curevet 1 250g');
  assert.equal(enrichedVch[0].hsnSummary, '3004');
  assert.equal(enrichedVch[0].itemRateSummary, '937.50/Nos');
  assert.equal(enrichedVch[0].alternateQtySummary, '12 Boxes');
  assert.equal(enrichedVch[0].billDetails, 'CWO/1/25-26 (New Ref)');
  assert.equal(enrichedVch[0].enteredBy, 'admin');

  const colEnriched = computeColumnarLedger(null, enrichedVch, { fromDate: '2025-04-01', toDate: '2026-03-31' }, 'Curewell');
  assert.equal(colEnriched.rows[0].stockItems, 'Curevet 1 250g');
  assert.equal(colEnriched.rows[0].hsnCode, '3004');
  assert.equal(colEnriched.rows[0].orderDetails, '1559 (2025-04-01)');

  const f8Config = { ...DEFAULT_COLUMNAR_CONFIG, columnarMode: 'auto' as const };
  const f8Columns = getResolvedColumnarColumns(colEnriched, f8Config);
  const columnValue = (key: string) => {
    const column = f8Columns.find((candidate) => candidate.id === key);
    assert.ok(column, `Expected column ${key} to be enabled`);
    return getColumnarCellValue(colEnriched.rows[0], column, false, f8Config);
  };
  assert.equal(columnValue('quantity'), '1 Nos (Alt: 12 Boxes)');
  assert.equal(columnValue('itemRate'), '937.50/Nos');
  assert.equal(columnValue('itemValue'), 937.5);
  const salesAmountColumn = f8Columns.find((column) => column.dynamicLedgerName === 'Sales Bills @12%');
  assert.ok(salesAmountColumn);
  assert.equal(
    getColumnarCellValue(colEnriched.rows[0], salesAmountColumn, false, f8Config),
    '937.50 Cr',
  );
  const f8CsvRows = parseCsvRows(
    generateColumnarLedgerCsv(SAMPLE_COMPANIES[0], colEnriched, f8Config),
  );
  assert.ok(f8CsvRows[0].includes('Rate / Unit Price'));
  assert.ok(f8CsvRows[1].includes('1 Nos (Alt: 12 Boxes)'));
  assert.ok(f8CsvRows[1].includes('937.50/Nos'));
  assert.ok(f8CsvRows[1].includes('937.50 Cr'));
  const f8Sheet = buildColumnarLedgerSheet(SAMPLE_COMPANIES[0], colEnriched, f8Config);
  const f8SheetValues = [
    ...f8Sheet.rows[1].cells,
    ...(f8Sheet.rows[1].sparseCells ?? []).map((cell) => cell.value),
  ];
  assert.ok(f8SheetValues.includes('1 Nos (Alt: 12 Boxes)'));
  assert.ok(f8SheetValues.includes('937.50/Nos'));
  assert.ok(f8SheetValues.includes('937.50 Cr'));

  const singleCols = getResolvedColumnarColumns(colEnriched, {
    ...DEFAULT_COLUMNAR_CONFIG,
    columnarMode: 'single_col',
    visibleColumns: { ...DEFAULT_COLUMNAR_CONFIG.visibleColumns, grossTotal: false },
  });
  assert.ok(singleCols.some((c) => c.id === 'single_col_value'));

  const ledgerCols = getResolvedColumnarColumns(colEnriched, {
    ...DEFAULT_COLUMNAR_CONFIG,
    columnarMode: 'ledger',
    targetLedgerName: 'Sales Bills @12%',
  });
  assert.ok(ledgerCols.some((c) => c.dynamicLedgerName === 'Sales Bills @12%'));
});

test('ERP9/Prime TDL variable safety (##LEDGERNAME), numeric entities, full-year period selection, and stream warnings', async () => {
  // 1. Verify <CHILDOF> never embeds raw special-char ledger text like "12% Accommodation in Hotels"
  const erpReq = buildTallyRequestXml({
    kind: 'vouchers',
    companyName: 'Spice Grove Hotel & Resorts Pvt Ltd 2022-23',
    ledgerName: '12% Accommodation in Hotels',
    fromDate: '2022-04-01',
    toDate: '2023-03-31',
    viewMode: 'normal',
  });
  assert.match(erpReq, /<CHILDOF>##LEDGERNAME<\/CHILDOF>/);
  assert.match(erpReq, /<LEDGERNAME>12% Accommodation in Hotels<\/LEDGERNAME>/);
  assert.match(erpReq, /<FILTER>LedgerBridgeVoucherDateFilter<\/FILTER>/);
  assert.ok(
    erpReq.includes(
      '<SYSTEM TYPE="Formulae" NAME="LedgerBridgeVoucherDateFilter">(($$YearOfDate:$Date * 10000) + ($$MonthOfDate:$Date * 100) + $$DayOfDate:$Date) &gt;= 20220401 AND (($$YearOfDate:$Date * 10000) + ($$MonthOfDate:$Date * 100) + $$DayOfDate:$Date) &lt;= 20230331</SYSTEM>',
    ),
  );
  assert.match(erpReq, /<SVFROMDATE TYPE="Date">20220401<\/SVFROMDATE>/);
  assert.match(erpReq, /<SVTODATE TYPE="Date">20230331<\/SVTODATE>/);
  assert.equal(erpReq.includes('<CHILDOF>12% Accommodation in Hotels</CHILDOF>'), false);

  const fullCompanyReq = buildTallyRequestXml({
    kind: 'vouchers',
    companyName: 'Spice Grove Hotel & Resorts Pvt Ltd 2022-23',
    fromDate: '2022-04-01',
    toDate: '2022-04-30',
  });
  assert.match(fullCompanyReq, /<TYPE>Voucher<\/TYPE>/);
  assert.match(fullCompanyReq, /<FILTER>LedgerBridgeVoucherDateFilter<\/FILTER>/);
  assert.ok(fullCompanyReq.includes('$$YearOfDate:$Date * 10000'));
  assert.ok(fullCompanyReq.includes('&lt;= 20220430'));

  // 2. Numeric newline entities in ledger names round-trip cleanly without double escaping
  const nlLedgerXml = `<ENVELOPE><BODY><DATA><COLLECTION><LEDGER NAME="Abdul Haris&#10;Pevunga"><NAME>Abdul Haris&#10;Pevunga</NAME><PARENT>Sundry Debtors</PARENT></LEDGER></COLLECTION></DATA></BODY></ENVELOPE>`;
  const parsedNl = parseLedgersXml(nlLedgerXml, 'Test Co');
  assert.equal(parsedNl[0].name, 'Abdul Haris\nPevunga');
  const nlReq = buildTallyRequestXml({
    kind: 'vouchers',
    companyName: 'Test Co',
    ledgerName: parsedNl[0].name,
    fromDate: '2025-04-01',
    toDate: '2026-03-31',
  });
  assert.match(nlReq, /<LEDGERNAME>Abdul Haris&#10;Pevunga<\/LEDGERNAME>/);

  // 3. Company metadata LASTVOUCHERDATE + BOOKSFROM and full-year date selection
  const erpCompXml = `<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Spice Grove 2022-23"><STARTINGFROM TYPE="Date">20220401</STARTINGFROM><BOOKSFROM TYPE="Date">20220401</BOOKSFROM><ENDINGAT TYPE="Date">20230331</ENDINGAT><LASTVOUCHERDATE TYPE="Date">20230331</LASTVOUCHERDATE></COMPANY></COLLECTION></DATA></BODY></ENVELOPE>`;
  const [erpComp] = parseCompaniesXml(erpCompXml);
  assert.equal(erpComp.lastVoucherDate, '2023-03-31');
  assert.deepEqual(computeLatestFullYearPeriod(erpComp), {
    fromDate: '2022-04-01',
    toDate: '2023-03-31',
  });

  // Partial open year (ending 2025-10-04) expands to full 1-year FY (2025-04-01..2026-03-31)
  assert.deepEqual(
    computeLatestFullYearPeriod({
      financialYearStart: '2025-04-01',
      financialYearEnd: '2025-10-04',
      lastVoucherDate: '2025-10-04',
    }),
    { fromDate: '2025-04-01', toDate: '2026-03-31' },
  );

  // Dynamic Q1..Q4 & FY presets follow selected company year
  const presets22 = computePeriodPresets(erpComp);
  assert.equal(presets22[0].from, '2022-04-01');
  assert.equal(presets22[0].to, '2023-03-31');
  assert.equal(presets22[1].from, '2022-04-01');
  assert.equal(presets22[4].to, '2023-03-31');

  // 4. Stream parser surfaces warnings for skipped vouchers & missing COMPANY tags
  const warnXml = `<ENVELOPE><BODY><DATA><TALLYMESSAGE><VOUCHER><DATE>20240501</DATE></VOUCHER><VOUCHER><DATE>20240502</DATE><ALLLEDGERENTRIES.LIST><LEDGERNAME>Cash</LEDGERNAME><AMOUNT>-100</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE></DATA></BODY></ENVELOPE>`;
  const streamedWarn = await parseTallyXmlBlobStreaming(new Blob([warnXml]), 'warn.xml', undefined, 64);
  assert.equal(streamedWarn.skippedVouchersCount, 1);
  assert.ok(streamedWarn.warnings.length >= 2);
});

test('large F8 Auto Columnar (All Ledgers / 5,000+ vouchers x 1,200+ dynamic columns) exports valid .xlsx quickly via sparse async builder', async () => {
  const company = SAMPLE_COMPANIES[0];
  const syntheticVouchers: TallyVoucher[] = [];
  const totalVouchers = 5000;
  const distinctDynamicLedgers = 1200;
  for (let i = 0; i < totalVouchers; i++) {
    const party = `Customer ${i % distinctDynamicLedgers}`;
    const salesLedger = `Sales Head ${i % distinctDynamicLedgers}`;
    syntheticVouchers.push({
      id: `sv-${i}`,
      companyName: company.name,
      date: '2025-04-15',
      voucherType: 'Sales',
      voucherNumber: `INV-${i + 1}`,
      partyLedgerName: party,
      narration: 'Large dataset test',
      entries: [
        { ledgerName: party, amount: 1180 },
        { ledgerName: salesLedger, amount: -1000 },
        { ledgerName: 'CGST', amount: -90 },
        { ledgerName: 'SGST', amount: -90 },
      ],
    });
  }

  const colReport = computeColumnarLedger(
    null,
    syntheticVouchers,
    { fromDate: '2025-04-01', toDate: '2026-03-31' },
    company.name,
  );
  assert.equal(colReport.rows.length, totalVouchers);
  assert.ok(colReport.dynamicLedgerNames.length >= distinctDynamicLedgers);

  const sheet = applyExcelExportHeading(
    buildColumnarLedgerSheet(company, colReport, {
      ...DEFAULT_COLUMNAR_CONFIG,
      columnarMode: 'auto',
    }),
    {
      company,
      reportTitle: 'Daybook (Columnar Register)',
      ledgerName: 'All Loaded Ledgers (Daybook)',
      masterType: 'Vouchers / Daybook',
      fromDate: '2025-04-01',
      toDate: '2026-03-31',
    },
  );
  assert.ok(sheet.sparseDynamicColStart !== undefined && sheet.sparseDynamicColStart >= 2);

  let lastPct = 0;
  const blob = await generateXlsxWorkbookBlobAsync([sheet], (pct) => {
    lastPct = pct;
  });
  assert.equal(lastPct, 100);
  const buf = new Uint8Array(await blob.arrayBuffer());
  assert.equal(buf[0], 0x50); // P
  assert.equal(buf[1], 0x4b); // K
});

test('generateColumnarXlsxBlobAsync exports sparse sorted OOXML columns rapidly for 5k+ x 1200+ matrix', async () => {
  const company = SAMPLE_COMPANIES[0];
  const distinctDynamicLedgers = 1200;
  const totalVouchers = 5000;
  const vouchers: TallyVoucher[] = [];
  for (let i = 0; i < totalVouchers; i++) {
    const contraA = `Sparse Ledger ${String(i % distinctDynamicLedgers).padStart(4, '0')}`;
    const contraB = `Sparse Ledger ${String((i * 7 + 3) % distinctDynamicLedgers).padStart(4, '0')}`;
    vouchers.push({
      id: `sp-${i + 1}`,
      masterId: String(200000 + i),
      companyName: company.name,
      date: `2025-04-${String((i % 28) + 1).padStart(2, '0')}`,
      voucherType: 'Journal',
      voucherNumber: `JV-${i + 1}`,
      partyLedgerName: contraA,
      narration: 'Sparse benchmark voucher',
      entries: [
        { ledgerName: contraA, amount: 1500 },
        { ledgerName: contraB, amount: -1500 },
      ],
    });
  }

  const colReport = computeColumnarLedger(
    null,
    vouchers,
    {
      fromDate: '2025-04-01',
      toDate: '2026-03-31',
      voucherType: 'All',
      searchQuery: '',
      adjustments: DEFAULT_ADJUSTMENT_STATE,
    },
    company.name,
  );
  assert.equal(colReport.rows.length, totalVouchers);

  const built = buildColumnarLedgerSheet(company, colReport, {
    ...DEFAULT_COLUMNAR_CONFIG,
    columnarMode: 'auto',
  });
  const firstDataRow = built.rows[1];
  // Sparse matrix keeps dense prefix small (~16-20 cols) + sparse trailing non-zero cells (<10)
  assert.ok(firstDataRow.cells.length < 30);
  assert.ok(Array.isArray(firstDataRow.sparseCells) && firstDataRow.sparseCells.length > 0 && firstDataRow.sparseCells.length <= 5);
  for (let k = 1; k < firstDataRow.sparseCells.length; k++) {
    assert.ok(firstDataRow.sparseCells[k].colIdx > firstDataRow.sparseCells[k - 1].colIdx);
  }

  const t0 = performance.now();
  const blob = await generateColumnarXlsxBlobAsync(
    company,
    colReport,
    { ...DEFAULT_COLUMNAR_CONFIG, columnarMode: 'auto' },
    {
      company,
      reportTitle: 'Daybook (Columnar Register)',
      ledgerName: 'All Loaded Ledgers (Daybook)',
      masterType: 'Vouchers / Daybook',
      fromDate: '2025-04-01',
      toDate: '2026-03-31',
    },
  );
  const elapsedMs = performance.now() - t0;
  assert.ok(blob.size > 10000);
  assert.ok(elapsedMs < 8000, `Expected sparse columnar export in <8s, took ${elapsedMs.toFixed(0)}ms`);

  const tCsv0 = performance.now();
  const colCsv = generateColumnarLedgerCsv(company, colReport, {
    ...DEFAULT_COLUMNAR_CONFIG,
    columnarMode: 'auto',
  });
  const csvElapsedMs = performance.now() - tCsv0;
  assert.ok(colCsv.length > 100000);
  assert.match(colCsv, /1,500\.00 (?:Dr|Cr)/);
  assert.ok(csvElapsedMs < 5000, `Expected sparse columnar CSV in <5s, took ${csvElapsedMs.toFixed(0)}ms`);
});

test('splitIsoRangeIntoMonthlyChunks and computeVolumeAdjustedTimeoutMs scale properly for large ERP 9 / Prime datasets', () => {
  const chunks = splitIsoRangeIntoMonthlyChunks('2022-04-01', '2023-03-31');
  assert.equal(chunks.length, 12);
  assert.equal(chunks[0].fromDate, '2022-04-01');
  assert.equal(chunks[0].toDate, '2022-04-30');
  assert.equal(chunks[0].label, 'Apr 2022');
  assert.equal(chunks[1].toDate, '2022-05-31');
  assert.equal(chunks[11].fromDate, '2023-03-01');
  assert.equal(chunks[11].toDate, '2023-03-31');

  const partialChunks = splitIsoRangeIntoMonthlyChunks('2022-04-15', '2022-06-10');
  assert.equal(partialChunks.length, 3);
  assert.equal(partialChunks[0].fromDate, '2022-04-15');
  assert.equal(partialChunks[2].toDate, '2022-06-10');

  // Long selections must cover the complete range; truncating after 120 months silently loses data.
  const longRangeChunks = splitIsoRangeIntoMonthlyChunks('2010-01-01', '2020-02-29');
  assert.equal(longRangeChunks.length, 122);
  assert.equal(longRangeChunks[121].fromDate, '2020-02-01');
  assert.equal(longRangeChunks[121].toDate, '2020-02-29');

  assert.equal(computeSpanMonths('2022-04-01', '2023-03-31'), 12);
  // Scales up from 120s base for large firm datasets
  const erp9Scaled = computeVolumeAdjustedTimeoutMs(120000, {
    ledgerCount: 1209,
    isFullCompany: true,
    spanMonths: 12,
    autoAdjust: true,
  });
  assert.ok(erp9Scaled >= 300000, `Expected >=300s for 1209 ledgers full FY, got ${erp9Scaled}`);

  const primeScaled = computeVolumeAdjustedTimeoutMs(120000, {
    ledgerCount: 15449,
    isFullCompany: true,
    spanMonths: 12,
    autoAdjust: true,
  });
  assert.ok(primeScaled >= 420000, `Expected >=420s for 15449 ledgers full FY, got ${primeScaled}`);

  // Respects manual override / disabled auto-adjust up to 30 min (1,800,000 ms)
  assert.equal(
    computeVolumeAdjustedTimeoutMs(900000, {
      ledgerCount: 15449,
      isFullCompany: true,
      spanMonths: 12,
      autoAdjust: false,
    }),
    900000,
  );
  assert.equal(computeVolumeAdjustedTimeoutMs(2500000, { autoAdjust: false }), 1800000);
});
