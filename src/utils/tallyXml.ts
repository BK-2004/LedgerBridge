import type {
  BillOutstandingRow,
  FinancialStatementRow,
  LedgerViewMode,
  RatioAnalysisRow,
  StatisticsRow,
  TallyBuiltInReportName,
  TallyCompany,
  TallyLedgerMaster,
  TallyVoucher,
  TrialBalanceRow,
  VoucherLedgerEntry,
  VoucherType,
} from '../types/tally';

export function sanitizeTallyXml(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/^\uFFFE/, '')
    .replace(/&#(?:[0-8]|1[12]|1[4-9]|2\d|3[01]);/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;');
}

export function unescapeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = parseInt(hex, 16);
      if (cp === 9 || cp === 10 || cp === 13 || cp >= 32) {
        return String.fromCodePoint(cp);
      }
      return '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = parseInt(dec, 10);
      if (cp === 9 || cp === 10 || cp === 13 || cp >= 32) {
        return String.fromCodePoint(cp);
      }
      return '';
    })
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

export function isoToTallyDate(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

export function tallyDateToIso(tallyDate: string): string {
  const clean = tallyDate.trim();
  if (/^\d{8}$/.test(clean)) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return clean;
  }
  // Support Tally DD-MMM-YYYY format (e.g. 06-Apr-2025)
  const monthMap: Record<string, string> = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
  };
  const m = clean.match(/^(\d{1,2})[-/]([A-Za-z]{3})[-/](\d{4})$/);
  if (m) {
    const day = m[1].padStart(2, '0');
    const month = monthMap[m[2].toLowerCase()] ?? '01';
    return `${m[3]}-${month}-${day}`;
  }
  return clean;
}

export type TallyRequestKind = 'companies' | 'ledgers' | 'vouchers';

export interface TallyRequestOptions {
  kind: TallyRequestKind;
  companyName?: string;
  ledgerName?: string;
  fromDate?: string;
  toDate?: string;
  viewMode?: LedgerViewMode;
  voucherFetchProfile?: 'full' | 'daybook';
}

/**
 * Generates unified Tally XML v1 request envelopes compatible with BOTH TallyPrime and Tally.ERP 9.
 * Always includes <SVCURRENTCOMPANY> for company-scoped ledger and voucher requests so multi-company
 * Tally instances route strictly to the explicitly selected company.
 */
export function buildTallyRequestXml(opts: TallyRequestOptions): string {
  const {
    kind,
    companyName,
    ledgerName,
    fromDate,
    toDate,
    viewMode = 'normal',
    voucherFetchProfile = 'full',
  } = opts;
  const trimmedCompany = (companyName ?? '').trim();
  const safeCompany = trimmedCompany ? escapeXml(trimmedCompany) : '';
  const safeLedger = ledgerName?.trim() ? escapeXml(ledgerName.trim()) : '';
  const svFrom = fromDate ? isoToTallyDate(fromDate) : '20250401';
  const svTo = toDate ? isoToTallyDate(toDate) : '20260331';
  const numFrom = /^\d{8}$/.test(svFrom) ? svFrom : '20250401';
  const numTo = /^\d{8}$/.test(svTo) ? svTo : '20260331';

  if (kind === 'companies') {
    return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>LoadedCompanies</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="LoadedCompanies" ISMODIFY="No">
            <TYPE>Company</TYPE>
            <FETCH>GUID, COMPANYNUMBER, NAME, ADDRESS, EMAIL, PHONENUMBER, CORPORATEIDENTITYNO, STARTINGFROM, BOOKSFROM, ENDINGAT, LASTVOUCHERDATE, STATENAME, COMPANYGSTIN, VATTINNUMBER</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
  }

  if (kind === 'ledgers') {
    const companyVar = safeCompany
      ? `\n        <SVCURRENTCOMPANY>${safeCompany}</SVCURRENTCOMPANY>`
      : '';
    return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>LedgerMasterCollection</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${companyVar}
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="LedgerMasterCollection" ISMODIFY="No">
            <TYPE>Ledger</TYPE>
            <FETCH>NAME, PARENT, OPENINGBALANCE, CLOSINGBALANCE, PARTYGSTIN, VATTINNUMBER, SALESTAXNUMBER, SERVICETAXNUMBER, CSTNUMBER, EXCISEREGNUMBER, LBTREGNUMBER, INCOMETAXNUMBER, GSTREGISTRATIONTYPE, LEDSTATENAME, ADDRESS.LIST</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
  }

  // Unified Voucher Collection fetch for Normal & Columnar Ledger computation
  // Uses "Vouchers : Ledger" with <CHILDOF>##LEDGERNAME</CHILDOF> so Tally evaluates the ledger name
  // from <STATICVARIABLES><LEDGERNAME> strictly as a string (preventing "Bad formula!" errors in
  // Tally.ERP 9 / TallyPrime on names with %, operators, quotes, or leading digits).
  const companyVar = safeCompany
    ? `\n        <SVCURRENTCOMPANY>${safeCompany}</SVCURRENTCOMPANY>`
    : '';
  const ledgerVar = safeLedger
    ? `\n        <LEDGERNAME>${safeLedger}</LEDGERNAME>`
    : '';
  const isColumnar = viewMode === 'columnar' ? 'Yes' : 'No';
  const collectionType = safeLedger ? 'Vouchers : Ledger' : 'Voucher';
  const childOfTag = safeLedger ? `\n            <CHILDOF>##LEDGERNAME</CHILDOF>` : '';
  const voucherFetchFields =
    voucherFetchProfile === 'daybook'
      ? 'MASTERID, VOUCHERKEY, GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, REFERENCE, REFERENCEDATE, PARTYLEDGERNAME, PARTYGSTIN, CONSIGNEEGSTIN, VATTINNUMBER, NARRATION, STATENAME, PLACEOFSUPPLY, GSTREGISTRATIONTYPE, BASICBUYERNAME, CONSIGNEEMAILINGNAME, SALESTAXNUMBER, SERVICETAXNUMBER, CSTNUMBER, EXCISEREGNUMBER, LBTREGNUMBER, ENTEREDBY, CLASSNAME, INCOMETAXNUMBER, ALLLEDGERENTRIES.LIST, LEDGERENTRIES.LIST'
      : 'MASTERID, VOUCHERKEY, GUID, DATE, VOUCHERTYPENAME, VOUCHERNUMBER, REFERENCE, REFERENCEDATE, PARTYLEDGERNAME, BASICBUYERNAME, CONSIGNEEMAILINGNAME, BASICBUYERADDRESS.LIST, BASICBUYERADDRESS, CONSIGNEEADDRESS.LIST, CONSIGNEEADDRESS, ADDRESS.LIST, ADDRESS, PARTYGSTIN, CONSIGNEEGSTIN, VATTINNUMBER, SALESTAXNUMBER, SERVICETAXNUMBER, CSTNUMBER, EXCISEREGNUMBER, LBTREGNUMBER, GSTREGISTRATIONTYPE, STATENAME, PLACEOFSUPPLY, ENTEREDBY, CLASSNAME, INCOMETAXNUMBER, NARRATION, ALLLEDGERENTRIES.LIST, LEDGERENTRIES.LIST, ALLINVENTORYENTRIES.LIST, INVENTORYENTRIES.LIST, BILLALLOCATIONS.LIST, BANKALLOCATIONS.LIST, INVOICEORDERLIST.LIST';

  // Collection period variables alone do not constrain voucher membership.
  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>LedgerVoucherCollection</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${companyVar}${ledgerVar}
        <SVFROMDATE TYPE="Date">${svFrom}</SVFROMDATE>
        <SVTODATE TYPE="Date">${svTo}</SVTODATE>
        <ISCOLUMNAR>${isColumnar}</ISCOLUMNAR>
        <EXPLODEFLAG>Yes</EXPLODEFLAG>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="LedgerVoucherCollection" ISMODIFY="No">
            <TYPE>${collectionType}</TYPE>${childOfTag}
            <FILTER>LedgerBridgeVoucherDateFilter</FILTER>
            <FETCH>${voucherFetchFields}</FETCH>
          </COLLECTION>
          <SYSTEM TYPE="Formulae" NAME="LedgerBridgeVoucherDateFilter">(($$YearOfDate:$Date * 10000) + ($$MonthOfDate:$Date * 100) + $$DayOfDate:$Date) &gt;= ${numFrom} AND (($$YearOfDate:$Date * 10000) + ($$MonthOfDate:$Date * 100) + $$DayOfDate:$Date) &lt;= ${numTo}</SYSTEM>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

export function buildTallyReportXml(
  reportName: TallyBuiltInReportName,
  companyName: string,
  fromDate?: string,
  toDate?: string,
  explodeFlag: 'Yes' | 'No' = 'Yes',
): string {
  const safeCompany = companyName.trim() ? escapeXml(companyName.trim()) : '';
  const companyVar = safeCompany
    ? `\n          <SVCURRENTCOMPANY>${safeCompany}</SVCURRENTCOMPANY>`
    : '';
  const fromVar = fromDate
    ? `\n          <SVFROMDATE TYPE="Date">${isoToTallyDate(fromDate)}</SVFROMDATE>`
    : '';
  const toVar = toDate
    ? `\n          <SVTODATE TYPE="Date">${isoToTallyDate(toDate)}</SVTODATE>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>${escapeXml(reportName)}</REPORTNAME>
        <STATICVARIABLES>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${companyVar}${fromVar}${toVar}
          <EXPLODEFLAG>${explodeFlag}</EXPLODEFLAG>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;
}

function extractTagText(xmlBlock: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = xmlBlock.match(re);
  return match ? unescapeXml(match[1].trim()) : '';
}

function extractAllTagTexts(xmlBlock: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xmlBlock)) !== null) {
    const val = unescapeXml(match[1].trim());
    if (val) results.push(val);
  }
  return results;
}

/**
 * Linear O(N) block extractor using case-insensitive indexOf scanning so 20MB+ Tally XML files
 * parse in milliseconds without regex backtracking overhead.
 */
function extractAllBlocks(xml: string, tagName: string): string[] {
  const clean = xml;
  const lower = clean.toLowerCase();
  const openToken = `<${tagName.toLowerCase()}`;
  const closeToken = `</${tagName.toLowerCase()}>`;
  const results: string[] = [];
  let pos = 0;

  while (pos < lower.length) {
    const start = lower.indexOf(openToken, pos);
    if (start === -1) break;
    const afterName = lower.charCodeAt(start + openToken.length);
    // Ensure full tag name match ('>' = 62, ' ' = 32, '\t' = 9, '\n' = 10, '\r' = 13, '/' = 47)
    if (
      afterName !== 62 &&
      afterName !== 32 &&
      afterName !== 9 &&
      afterName !== 10 &&
      afterName !== 13 &&
      afterName !== 47
    ) {
      pos = start + openToken.length;
      continue;
    }

    const openTagEnd = lower.indexOf('>', start + openToken.length);
    if (openTagEnd === -1) break;
    // Skip self-closing tag <TAG .../>
    if (lower.charCodeAt(openTagEnd - 1) === 47) {
      pos = openTagEnd + 1;
      continue;
    }

    const closeIdx = lower.indexOf(closeToken, openTagEnd + 1);
    if (closeIdx === -1) break;
    const end = closeIdx + closeToken.length;
    results.push(clean.slice(start, end));
    pos = end;
  }

  return results;
}

function extractAttr(tagBlock: string, attrName: string): string {
  const openTagEnd = tagBlock.indexOf('>');
  if (openTagEnd === -1) return '';
  const openTag = tagBlock.slice(0, openTagEnd);
  const re = new RegExp(`${attrName}="([^"]*)"`, 'i');
  const m = openTag.match(re);
  return m ? unescapeXml(m[1]) : '';
}

export function extractTallyLineError(xml: string): string | null {
  const clean = sanitizeTallyXml(xml);
  const lineErr = extractTagText(clean, 'LINEERROR');
  if (lineErr) return lineErr;
  const errTag = extractTagText(clean, 'ERROR');
  if (errTag && /<STATUS>\s*0\s*<\/STATUS>/i.test(clean)) return errTag;
  return null;
}

export function parseCompaniesXml(xml: string): TallyCompany[] {
  const clean = sanitizeTallyXml(xml);
  const blocks = extractAllBlocks(clean, 'COMPANY');
  const seen = new Set<string>();
  const results: TallyCompany[] = [];

  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    const name = (extractAttr(block, 'NAME') || extractTagText(block, 'NAME')).trim();
    if (!name) continue;
    const guid = extractTagText(block, 'GUID') || undefined;
    const companyNumber = extractTagText(block, 'COMPANYNUMBER') || undefined;
    const dedupeKey = guid ? `${name.toLowerCase()}|${guid.toLowerCase()}` : name.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const start = tallyDateToIso(extractTagText(block, 'STARTINGFROM') || '20250401');
    const booksFromRaw = extractTagText(block, 'BOOKSFROM');
    const booksFrom = booksFromRaw ? tallyDateToIso(booksFromRaw) : start;
    const end = tallyDateToIso(extractTagText(block, 'ENDINGAT') || '20260331');
    const lastVchRaw = extractTagText(block, 'LASTVOUCHERDATE');
    const lastVoucherDate = lastVchRaw ? tallyDateToIso(lastVchRaw) : undefined;
    const address = extractAllTagTexts(block, 'ADDRESS');
    results.push({
      id: guid || extractTagText(block, 'COMPANYID') || `company-${results.length + 1}`,
      name,
      guid,
      companyNumber,
      gstinOrTin: extractTagText(block, 'COMPANYGSTIN') || extractTagText(block, 'VATTINNUMBER') || '',
      state: extractTagText(block, 'STATENAME') || '',
      financialYearStart: start,
      financialYearEnd: end,
      booksFrom,
      lastVoucherDate,
      currencySymbol: '₹',
      email: extractTagText(block, 'EMAIL') || undefined,
      phone: extractTagText(block, 'PHONENUMBER') || undefined,
      cin: extractTagText(block, 'CORPORATEIDENTITYNO') || undefined,
      address: address.length > 0 ? address : undefined,
    });
  }

  return results;
}

function parseTallySignedAmount(rawText: string): number {
  const cleaned = rawText.replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const n = parseFloat(cleaned);
  if (!Number.isFinite(n) || n === 0) return 0;
  // Tally convention: negative in XML = Debit (+ in our app model), positive in XML = Credit (- in our app model)
  return -n;
}

export function parseLedgersXml(xml: string, companyName: string): TallyLedgerMaster[] {
  const clean = sanitizeTallyXml(xml);
  const blocks = extractAllBlocks(clean, 'LEDGER');
  const seen = new Set<string>();
  const ledgers: TallyLedgerMaster[] = [];

  for (const block of blocks) {
    const name = (extractAttr(block, 'NAME') || extractTagText(block, 'NAME')).trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const parentGroup = extractTagText(block, 'PARENT') || 'Unclassified';
    const openingBalance = parseTallySignedAmount(extractTagText(block, 'OPENINGBALANCE'));
    const closingRaw = extractTagText(block, 'CLOSINGBALANCE');
    const closingBalance = closingRaw ? parseTallySignedAmount(closingRaw) : undefined;
    const gstinOrTin =
      extractTagText(block, 'PARTYGSTIN') ||
      extractTagText(block, 'VATTINNUMBER') ||
      undefined;
    const gstRegistrationType = extractTagText(block, 'GSTREGISTRATIONTYPE') || undefined;
    const state = extractTagText(block, 'LEDSTATENAME') || undefined;
    const addrList = extractAllTagTexts(block, 'ADDRESS');
    const address = addrList.length > 0 ? addrList.join(', ') : undefined;
    const pan = extractTagText(block, 'INCOMETAXNUMBER') || undefined;
    const taxRegistrationNumber =
      extractTagText(block, 'SALESTAXNUMBER') || extractTagText(block, 'VATTINNUMBER') || undefined;
    const serviceTaxNumber = extractTagText(block, 'SERVICETAXNUMBER') || undefined;
    const cstNumber = extractTagText(block, 'CSTNUMBER') || undefined;
    const exciseNumber = extractTagText(block, 'EXCISEREGNUMBER') || undefined;
    const lbtNumber = extractTagText(block, 'LBTREGNUMBER') || undefined;
    ledgers.push({
      name,
      companyName,
      parentGroup,
      openingBalance,
      closingBalance,
      gstinOrTin,
      gstRegistrationType,
      state,
      address,
      pan,
      taxRegistrationNumber,
      serviceTaxNumber,
      cstNumber,
      exciseNumber,
      lbtNumber,
    });
  }

  return ledgers;
}

function normalizeVoucherType(raw: string): VoucherType {
  const clean = raw.trim();
  return clean || 'Journal';
}

export function parseVouchersXml(xml: string, companyName: string): TallyVoucher[] {
  const clean = sanitizeTallyXml(xml);
  const blocks = extractAllBlocks(clean, 'VOUCHER');
  return blocks
    .map((block, index): TallyVoucher | null => {
      const dateRaw = extractTagText(block, 'DATE');
      if (!dateRaw) return null;
      const voucherType = normalizeVoucherType(
        extractTagText(block, 'VOUCHERTYPENAME') || extractAttr(block, 'VCHTYPE') || 'Journal',
      );
      const voucherNumber = extractTagText(block, 'VOUCHERNUMBER') || `VCH-${index + 1}`;
      const referenceNumber = extractTagText(block, 'REFERENCE') || undefined;
      const refDateRaw = extractTagText(block, 'REFERENCEDATE');
      const referenceDate = refDateRaw ? tallyDateToIso(refDateRaw) : undefined;
      const partyLedgerName = extractTagText(block, 'PARTYLEDGERNAME') || '';
      const buyerName = extractTagText(block, 'BASICBUYERNAME') || undefined;
      const consigneeName = extractTagText(block, 'CONSIGNEEMAILINGNAME') || undefined;
      const partyGstinOrTin =
        extractTagText(block, 'PARTYGSTIN') ||
        extractTagText(block, 'CONSIGNEEGSTIN') ||
        extractTagText(block, 'VATTINNUMBER') ||
        undefined;
      const gstRegistrationType = extractTagText(block, 'GSTREGISTRATIONTYPE') || undefined;
      const placeOfSupply = extractTagText(block, 'PLACEOFSUPPLY') || undefined;
      const stateName =
        extractTagText(block, 'STATENAME') ||
        placeOfSupply ||
        undefined;
      const buyerAddrList = extractAllTagTexts(block, 'BASICBUYERADDRESS');
      const buyerAddress =
        buyerAddrList.length > 0 ? buyerAddrList.join(', ') : undefined;
      const consigneeAddrList = extractAllTagTexts(block, 'CONSIGNEEADDRESS');
      const fallbackAddrList = extractAllTagTexts(block, 'ADDRESS');
      const consigneeAddress =
        (consigneeAddrList.length > 0 ? consigneeAddrList.join(', ') : '') ||
        (fallbackAddrList.length > 0 ? fallbackAddrList.join(', ') : '') ||
        undefined;
      const pan = extractTagText(block, 'INCOMETAXNUMBER') || extractTagText(block, 'PANNO') || undefined;
      const taxRegistrationNumber =
        extractTagText(block, 'SALESTAXNUMBER') ||
        extractTagText(block, 'VATTINNUMBER') ||
        extractTagText(block, 'PARTYSTREGNUMBER') ||
        undefined;
      const serviceTaxNumber =
        extractTagText(block, 'SERVICETAXNUMBER') ||
        extractTagText(block, 'STAXREGNUMBER') ||
        undefined;
      const cstNumber =
        extractTagText(block, 'CSTNUMBER') ||
        extractTagText(block, 'INTERSTATESTNUMBER') ||
        undefined;
      const exciseNumber =
        extractTagText(block, 'EXCISEREGNUMBER') ||
        extractTagText(block, 'ECCNUMBER') ||
        undefined;
      const lbtNumber =
        extractTagText(block, 'LBTREGNUMBER') ||
        extractTagText(block, 'LBTNUMBER') ||
        undefined;
      const narration = extractTagText(block, 'NARRATION');
      const enteredBy = extractTagText(block, 'ENTEREDBY') || extractTagText(block, 'CLASSNAME') || undefined;

      // Order details (Tally F8 Show Order Details)
      const orderBlocks = extractAllBlocks(block, 'INVOICEORDERLIST.LIST');
      const orderParts = orderBlocks
        .map((ob) => {
          const ordNo = extractTagText(ob, 'BASICPURCHASEORDERNO');
          const ordDateRaw = extractTagText(ob, 'BASICORDERDATE');
          if (!ordNo && !ordDateRaw) return '';
          return ordDateRaw ? `${ordNo || 'Order'} (${tallyDateToIso(ordDateRaw)})` : ordNo;
        })
        .filter(Boolean);
      const orderDetails = orderParts.length > 0 ? orderParts.join('; ') : undefined;

      // Inventory item names, HSN codes, rates, quantities (primary & alternate units), and total item value
      const allInvBlocks = extractAllBlocks(block, 'ALLINVENTORYENTRIES.LIST');
      const invBlocks =
        allInvBlocks.length > 0 ? allInvBlocks : extractAllBlocks(block, 'INVENTORYENTRIES.LIST');
      const itemNames = Array.from(
        new Set(invBlocks.map((ib) => extractTagText(ib, 'STOCKITEMNAME')).filter(Boolean)),
      );
      const hsnCodes = Array.from(
        new Set(
          invBlocks
            .map((ib) => extractTagText(ib, 'GSTHSNNAME') || extractTagText(ib, 'HSNCODE'))
            .filter(Boolean),
        ),
      );
      const rates = Array.from(
        new Set(
          invBlocks
            .map((ib) => extractTagText(ib, 'RATE') || extractTagText(ib, 'BATCHRATE'))
            .filter(Boolean),
        ),
      );

      let totalItemValue = 0;
      const primaryUnitTotals = new Map<string, number>();
      const altUnitTotals = new Map<string, number>();
      const rawAltSnippets: string[] = [];

      const addUnitQty = (bucket: Map<string, number>, qtyNum: number, unitLabel: string) => {
        if (!Number.isFinite(qtyNum) || qtyNum === 0) return;
        const cleanUnit = unitLabel.trim() || 'Units';
        bucket.set(cleanUnit, Math.round(((bucket.get(cleanUnit) ?? 0) + qtyNum) * 1000) / 1000);
      };

      const parseQtyPair = (rawText: string, explicitAltText?: string) => {
        const clean = rawText.trim();
        if (!clean) return;
        // Handles Tally formats like "10 Box = 120 Nos" or "10 Box (120 Nos)"
        const eqMatch = clean.match(/^([-\d.,]+)\s*([^=(]*?)\s*(?:=|\()\s*([-\d.,]+)\s*([^)]+)\)?$/);
        if (eqMatch) {
          addUnitQty(primaryUnitTotals, parseFloat(eqMatch[1].replace(/,/g, '')), eqMatch[2]);
          addUnitQty(altUnitTotals, parseFloat(eqMatch[3].replace(/,/g, '')), eqMatch[4]);
        } else {
          const singleMatch = clean.match(/([-\d.,]+)\s*(.+)?/);
          if (singleMatch) {
            addUnitQty(
              primaryUnitTotals,
              parseFloat(singleMatch[1].replace(/,/g, '')),
              singleMatch[2] || '',
            );
          }
        }
        if (explicitAltText && explicitAltText.trim()) {
          const altMatch = explicitAltText.trim().match(/([-\d.,]+)\s*(.+)?/);
          if (altMatch) {
            addUnitQty(altUnitTotals, parseFloat(altMatch[1].replace(/,/g, '')), altMatch[2] || '');
          } else {
            rawAltSnippets.push(explicitAltText.trim());
          }
        }
      };

      for (const ib of invBlocks) {
        const itemAmt = parseFloat((extractTagText(ib, 'AMOUNT') || '0').replace(/,/g, ''));
        if (Number.isFinite(itemAmt) && itemAmt !== 0) {
          totalItemValue += Math.abs(itemAmt);
        }
        const qtyRaw = extractTagText(ib, 'BILLEDQTY') || extractTagText(ib, 'ACTUALQTY');
        const altRaw =
          extractTagText(ib, 'BILLEDQTY_ALT') ||
          extractTagText(ib, 'ACTUALQTY_ALT') ||
          extractTagText(ib, 'ALTERNATEQTY') ||
          extractTagText(ib, 'ALTQTY');
        parseQtyPair(qtyRaw, altRaw);
      }

      const formatUnitMap = (m: Map<string, number>): string | undefined => {
        if (m.size === 0) return undefined;
        return Array.from(m.entries())
          .map(([u, q]) => `${Number.isInteger(q) ? q : q.toFixed(2).replace(/\.00$/, '')} ${u}`.trim())
          .join(', ');
      };

      const quantitySummary = formatUnitMap(primaryUnitTotals);
      const alternateQtySummary =
        formatUnitMap(altUnitTotals) ||
        (rawAltSnippets.length > 0 ? Array.from(new Set(rawAltSnippets)).join(', ') : undefined);
      const itemValue = invBlocks.length > 0 ? Math.round(totalItemValue * 100) / 100 : undefined;

      const stockItemsSummary = itemNames.length > 0 ? itemNames.join(', ') : undefined;
      const hsnSummary = hsnCodes.length > 0 ? hsnCodes.join(', ') : undefined;
      const itemRateSummary = rates.length > 0 ? rates.join(', ') : undefined;

      // Bill-wise allocations (BILLALLOCATIONS.LIST)
      const billBlocks = extractAllBlocks(block, 'BILLALLOCATIONS.LIST');
      const billParts = billBlocks
        .map((bb) => {
          const bName = extractTagText(bb, 'NAME');
          const bType = extractTagText(bb, 'BILLTYPE');
          if (!bName && !bType) return '';
          return bType ? `${bName} (${bType})` : bName;
        })
        .filter(Boolean);
      const billDetails = billParts.length > 0 ? billParts.join('; ') : undefined;

      // Bank allocations (BANKALLOCATIONS.LIST)
      const bankBlocks = extractAllBlocks(block, 'BANKALLOCATIONS.LIST');
      const bankParts = bankBlocks
        .map((bk) => {
          const tType = extractTagText(bk, 'TRANSACTIONTYPE') || extractTagText(bk, 'PAYMENTMODE');
          const instNo = extractTagText(bk, 'INSTRUMENTNUMBER');
          const instDate = extractTagText(bk, 'INSTRUMENTDATE');
          const segs = [tType, instNo ? `#${instNo}` : '', instDate ? tallyDateToIso(instDate) : ''].filter(Boolean);
          return segs.join(' ');
        })
        .filter(Boolean);
      const bankDetails = bankParts.length > 0 ? bankParts.join('; ') : undefined;

      // Cost centres
      const ccNames = Array.from(
        new Set([
          ...extractAllTagTexts(block, 'COSTCENTRENAME'),
          ...extractAllBlocks(block, 'COSTCENTREALLOCATIONS.LIST')
            .map((cb) => extractTagText(cb, 'NAME'))
            .filter(Boolean),
        ]),
      );
      const costCentres = ccNames.length > 0 ? ccNames.join(', ') : undefined;

      // Explicit Tally master ID (MASTERID preferred, then VOUCHERKEY, GUID, or REMOTEID)
      const masterId =
        extractTagText(block, 'MASTERID') ||
        extractTagText(block, 'VOUCHERKEY') ||
        extractTagText(block, 'GUID') ||
        extractAttr(block, 'VCHKEY') ||
        extractAttr(block, 'REMOTEID') ||
        undefined;
      const id = masterId || `${companyName}|${tallyDateToIso(dateRaw)}|${voucherType}|${voucherNumber}|${index + 1}`;

      // Fallback top-level quantity if not inside ALLINVENTORYENTRIES.LIST
      const billedQtyText = extractTagText(block, 'BILLEDQTY') || extractTagText(block, 'ACTUALQTY');
      if (invBlocks.length === 0 && billedQtyText) {
        parseQtyPair(
          billedQtyText,
          extractTagText(block, 'BILLEDQTY_ALT') || extractTagText(block, 'ALTERNATEQTY'),
        );
      }
      const computedQtySummary = formatUnitMap(primaryUnitTotals);
      const computedAltQtySummary =
        formatUnitMap(altUnitTotals) ||
        (rawAltSnippets.length > 0 ? Array.from(new Set(rawAltSnippets)).join(', ') : undefined);
      const firstPrimaryEntry = primaryUnitTotals.entries().next().value as [string, number] | undefined;
      const qtyMatch = billedQtyText.match(/([\d.]+)\s*([A-Za-z.]+)?/);
      const quantity = firstPrimaryEntry
        ? firstPrimaryEntry[1]
        : qtyMatch
          ? parseFloat(qtyMatch[1])
          : undefined;
      const unit =
        extractTagText(block, 'BASEUNITS') || firstPrimaryEntry?.[0] || qtyMatch?.[2] || undefined;

      // Prefer ALLLEDGERENTRIES.LIST when present so vouchers containing both tags aren't double-counted
      const allEntriesBlocks = extractAllBlocks(block, 'ALLLEDGERENTRIES.LIST');
      const entryBlocks =
        allEntriesBlocks.length > 0
          ? allEntriesBlocks
          : extractAllBlocks(block, 'LEDGERENTRIES.LIST');

      const entries: VoucherLedgerEntry[] = entryBlocks
        .map((eb): VoucherLedgerEntry | null => {
          const ledgerName = extractTagText(eb, 'LEDGERNAME');
          const rawAmt = parseFloat((extractTagText(eb, 'AMOUNT') || '0').replace(/,/g, ''));
          if (!ledgerName || !Number.isFinite(rawAmt)) return null;
          // Tally XML sign: negative = Debit, positive = Credit. Flip for our internal model (positive = Debit).
          const amount = rawAmt === 0 ? 0 : -rawAmt;
          const costCentre = extractTagText(eb, 'COSTCENTRENAME') || undefined;
          return { ledgerName, amount, costCentre };
        })
        .filter((e): e is VoucherLedgerEntry => e !== null);

      return {
        id,
        masterId,
        companyName,
        date: tallyDateToIso(dateRaw),
        voucherType,
        voucherNumber,
        referenceNumber,
        referenceDate,
        partyLedgerName: partyLedgerName || entries[0]?.ledgerName || 'Unnamed Party',
        buyerName,
        consigneeName,
        partyGstinOrTin,
        gstRegistrationType,
        stateName,
        placeOfSupply,
        buyerAddress,
        consigneeAddress,
        taxRegistrationNumber,
        serviceTaxNumber,
        cstNumber,
        exciseNumber,
        lbtNumber,
        orderDetails,
        stockItemsSummary,
        hsnSummary,
        itemRateSummary,
        itemValue,
        quantitySummary: computedQtySummary,
        alternateQtySummary: computedAltQtySummary,
        billDetails,
        costCentres,
        bankDetails,
        enteredBy,
        pan,
        narration,
        quantity: Number.isFinite(quantity) ? quantity : undefined,
        unit,
        entries,
      };
    })
    .filter((v): v is TallyVoucher => v !== null && v.entries.length > 0);
}

function parseNum(raw: string): number {
  const n = parseFloat(raw.replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

export function parseTrialBalanceXml(xml: string): TrialBalanceRow[] {
  const clean = sanitizeTallyXml(xml);
  const names = extractAllBlocks(clean, 'DSPACCNAME');
  const infos = extractAllBlocks(clean, 'DSPACCINFO');
  const len = Math.min(names.length, infos.length);
  const rows: TrialBalanceRow[] = [];

  for (let i = 0; i < len; i++) {
    const name = extractTagText(names[i], 'DSPDISPNAME');
    if (!name) continue;
    const rawDr = parseNum(extractTagText(infos[i], 'DSPCLDRAMTA'));
    const rawCr = parseNum(extractTagText(infos[i], 'DSPCLCRAMTA'));
    // Tally Trial Balance XML prints Debit as negative (-9500) and Credit as positive (1395229.29)
    const closingDebit = Math.abs(rawDr);
    const closingCredit = Math.abs(rawCr);
    rows.push({
      name,
      closingDebit,
      closingCredit,
      netBalance: Math.round((closingDebit - closingCredit) * 100) / 100,
    });
  }
  return rows;
}

export function parseFinancialReportXml(xml: string): FinancialStatementRow[] {
  const clean = sanitizeTallyXml(xml);
  const rows: FinancialStatementRow[] = [];
  // Balance Sheet & P&L pair <DSPACCNAME>/<BSNAME> with <BSAMT>/<PLAMT>
  const tokenRe = /<(?:BSNAME|DSPACCNAME)(?:\s[^>]*)?>[\s\S]*?<\/(?:BSNAME|DSPACCNAME)>|<(?:BSAMT|PLAMT)(?:\s[^>]*)?>[\s\S]*?<\/(?:BSAMT|PLAMT)>/gi;
  const tokens = clean.match(tokenRe) ?? [];
  let pendingName: string | null = null;

  for (const tok of tokens) {
    if (/^<(?:BSNAME|DSPACCNAME)/i.test(tok)) {
      pendingName = extractTagText(tok, 'DSPDISPNAME');
    } else if (pendingName) {
      const subText = extractTagText(tok, 'BSSUBAMT') || extractTagText(tok, 'PLSUBAMT');
      const mainText = extractTagText(tok, 'BSMAINAMT') || extractTagText(tok, 'PLMAINAMT');
      const subAmount = subText ? parseNum(subText) : null;
      const mainAmount = mainText ? parseNum(mainText) : null;
      rows.push({
        name: pendingName,
        subAmount,
        mainAmount,
        isPrimaryGroup: mainAmount !== null,
      });
      pendingName = null;
    }
  }
  return rows;
}

export function parseBillsOutstandingXml(xml: string): BillOutstandingRow[] {
  const clean = sanitizeTallyXml(xml);
  const fixedBlocks = extractAllBlocks(clean, 'BILLFIXED');
  if (fixedBlocks.length === 0) return [];

  const lower = clean.toLowerCase();
  const rows: BillOutstandingRow[] = [];
  let searchPos = 0;

  for (let i = 0; i < fixedBlocks.length; i++) {
    const startIdx = lower.indexOf('<billfixed', searchPos);
    if (startIdx === -1) break;
    const nextIdx = lower.indexOf('<billfixed', startIdx + 10);
    const segment = nextIdx === -1 ? clean.slice(startIdx) : clean.slice(startIdx, nextIdx);
    searchPos = nextIdx === -1 ? clean.length : nextIdx;

    const billDateRaw = extractTagText(segment, 'BILLDATE');
    const billRef = extractTagText(segment, 'BILLREF') || 'On Account';
    const partyName = extractTagText(segment, 'BILLPARTY') || 'Unknown Party';
    const pendingAmount = Math.abs(parseNum(extractTagText(segment, 'BILLCL')));
    const dueDateRaw = extractTagText(segment, 'BILLDUE');
    const overdueDays = Math.round(parseNum(extractTagText(segment, 'BILLOVERDUE')));
    const voucherType = extractTagText(segment, 'BILLVCHTYPE') || '';
    const voucherNumber = extractTagText(segment, 'BILLVCHNUMBER') || '';
    const billAmount = Math.abs(parseNum(extractTagText(segment, 'BILLVCHAMOUNT')));

    rows.push({
      billDate: tallyDateToIso(billDateRaw),
      billRef,
      partyName,
      pendingAmount,
      dueDate: tallyDateToIso(dueDateRaw),
      overdueDays,
      voucherType,
      voucherNumber,
      billAmount,
    });
  }

  return rows;
}

export function parseRatioAnalysisXml(xml: string): RatioAnalysisRow[] {
  const clean = sanitizeTallyXml(xml);
  const names = extractAllTagTexts(clean, 'RATIONAME');
  const valsRe = /<RATIOVALUE(?:\s[^>]*)?>([\s\S]*?)<\/RATIOVALUE>/gi;
  const values: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = valsRe.exec(clean)) !== null) {
    values.push(unescapeXml(m[1].trim()));
  }
  const len = Math.min(names.length, values.length);
  const rows: RatioAnalysisRow[] = [];
  for (let i = 0; i < len; i++) {
    rows.push({ name: names[i], value: values[i] || '—' });
  }
  return rows;
}

export function parseStatisticsXml(xml: string): StatisticsRow[] {
  const clean = sanitizeTallyXml(xml);
  const names = extractAllTagTexts(clean, 'STATNAME');
  const valBlocks = extractAllBlocks(clean, 'STATVALUE');
  const len = Math.min(names.length, valBlocks.length);
  const rows: StatisticsRow[] = [];
  for (let i = 0; i < len; i++) {
    const count = Math.round(parseNum(extractTagText(valBlocks[i], 'STATDIRECT')));
    const cancelledNote = extractTagText(valBlocks[i], 'STATCANCELLED');
    rows.push({ name: names[i], count, cancelledNote });
  }
  return rows;
}

export interface TallyXmlStreamResult {
  companies: TallyCompany[];
  datasetsByCompany: Map<string, { ledgers: TallyLedgerMaster[]; vouchers: TallyVoucher[] }>;
  warnings: string[];
  skippedLedgersCount: number;
  skippedVouchersCount: number;
}

/**
 * Streams arbitrarily large Tally XML files (100 MB to multi-GB) in bounded slices so the
 * browser never hits V8 string length or ArrayBuffer allocation limits.
 */
export async function parseTallyXmlBlobStreaming(
  blob: Blob,
  fileName: string,
  onProgress?: (percent: number, detail: string) => void,
  chunkSizeBytes = 4 * 1024 * 1024,
): Promise<TallyXmlStreamResult> {
  const fallbackCompanyName = `Imported Tally XML (${fileName})`;
  const totalBytes = blob.size;
  const companiesByName = new Map<string, TallyCompany>();
  const datasetsByCompany = new Map<string, { ledgers: TallyLedgerMaster[]; vouchers: TallyVoucher[] }>();

  const ensureDataset = (companyName: string) => {
    let ds = datasetsByCompany.get(companyName);
    if (!ds) {
      ds = { ledgers: [], vouchers: [] };
      datasetsByCompany.set(companyName, ds);
    }
    return ds;
  };

  let encoding: 'utf-8' | 'utf-16le' | 'utf-16be' = 'utf-8';
  let offset = 0;

  if (totalBytes >= 2) {
    const bomBytes = new Uint8Array(await blob.slice(0, Math.min(4, totalBytes)).arrayBuffer());
    if (bomBytes[0] === 0xff && bomBytes[1] === 0xfe) {
      encoding = 'utf-16le';
      offset = 2;
    } else if (bomBytes[0] === 0xfe && bomBytes[1] === 0xff) {
      encoding = 'utf-16be';
      offset = 2;
    } else if (bomBytes.length >= 3 && bomBytes[0] === 0xef && bomBytes[1] === 0xbb && bomBytes[2] === 0xbf) {
      encoding = 'utf-8';
      offset = 3;
    }
  }

  const decoder = new TextDecoder(encoding);
  let buffer = '';
  let activeCompanyName = fallbackCompanyName;
  let ledgerCount = 0;
  let voucherCount = 0;
  let skippedLedgersCount = 0;
  let skippedVouchersCount = 0;
  let truncatedBlocksCount = 0;
  let chunkCounter = 0;

  const findEarliestOpen = (text: string, fromIdx = 0) => {
    const re = /<(COMPANY|LEDGER|VOUCHER|SVCURRENTCOMPANY)(?=[\s>])|<\/COMPANY>/gi;
    re.lastIndex = fromIdx;
    const m = re.exec(text);
    if (!m) return null;
    const full = m[0].toUpperCase();
    const kind = full.startsWith('</COMPANY')
      ? ('CLOSE_COMPANY' as const)
      : (m[1].toUpperCase() as 'COMPANY' | 'LEDGER' | 'VOUCHER' | 'SVCURRENTCOMPANY');
    return { index: m.index, length: m[0].length, kind };
  };

  const findNextChildStart = (text: string, fromIdx: number) => {
    const re = /<(LEDGER|VOUCHER)(?=[\s>])/i;
    const sub = text.slice(fromIdx);
    const m = re.exec(sub);
    return m ? fromIdx + m.index : -1;
  };

  const drainBuffer = (isEof: boolean) => {
    let cursor = 0;

    while (cursor < buffer.length) {
      const tok = findEarliestOpen(buffer, cursor);
      if (!tok) {
        if (!isEof && buffer.length - cursor > 64) {
          cursor = buffer.length - 64;
        } else if (isEof) {
          cursor = buffer.length;
        }
        break;
      }

      if (tok.index > cursor) {
        cursor = tok.index;
      }

      if (tok.kind === 'CLOSE_COMPANY') {
        cursor = tok.index + tok.length;
        continue;
      }

      if (tok.kind === 'SVCURRENTCOMPANY') {
        const closeIdx = buffer.toLowerCase().indexOf('</svcurrentcompany>', tok.index);
        if (closeIdx === -1) {
          if (isEof) {
            truncatedBlocksCount += 1;
            cursor = buffer.length;
          }
          break;
        }
        const rawBlock = buffer.slice(tok.index, closeIdx + '</svcurrentcompany>'.length);
        const extracted = extractTagText(rawBlock, 'SVCURRENTCOMPANY');
        if (extracted && activeCompanyName === fallbackCompanyName) {
          activeCompanyName = extracted;
        }
        cursor = closeIdx + '</svcurrentcompany>'.length;
        continue;
      }

      if (tok.kind === 'COMPANY') {
        const lowerBuf = buffer.toLowerCase();
        const closeCompIdx = lowerBuf.indexOf('</company>', tok.index);
        const firstChildIdx = findNextChildStart(buffer, tok.index + tok.length);

        if (closeCompIdx !== -1 && (firstChildIdx === -1 || closeCompIdx < firstChildIdx)) {
          const compBlock = buffer.slice(tok.index, closeCompIdx + '</company>'.length);
          const parsed = parseCompaniesXml(compBlock);
          if (parsed[0]) {
            companiesByName.set(parsed[0].name, parsed[0]);
            activeCompanyName = parsed[0].name;
            ensureDataset(activeCompanyName);
          }
          cursor = closeCompIdx + '</company>'.length;
          continue;
        }

        if (firstChildIdx !== -1) {
          const headerBlock = buffer.slice(tok.index, firstChildIdx) + '</COMPANY>';
          const parsed = parseCompaniesXml(headerBlock);
          if (parsed[0]) {
            companiesByName.set(parsed[0].name, parsed[0]);
            activeCompanyName = parsed[0].name;
            ensureDataset(activeCompanyName);
          }
          cursor = firstChildIdx;
          continue;
        }

        if (isEof) {
          const parsed = parseCompaniesXml(buffer.slice(tok.index) + '</COMPANY>');
          if (parsed[0]) {
            companiesByName.set(parsed[0].name, parsed[0]);
            activeCompanyName = parsed[0].name;
            ensureDataset(activeCompanyName);
          }
          cursor = buffer.length;
        }
        break;
      }

      if (tok.kind === 'LEDGER') {
        const closeIdx = buffer.toLowerCase().indexOf('</ledger>', tok.index);
        if (closeIdx === -1) {
          if (isEof) {
            truncatedBlocksCount += 1;
            cursor = buffer.length;
          }
          break;
        }
        const block = buffer.slice(tok.index, closeIdx + '</ledger>'.length);
        const parsed = parseLedgersXml(block, activeCompanyName);
        if (parsed.length > 0) {
          ensureDataset(activeCompanyName).ledgers.push(...parsed);
          ledgerCount += parsed.length;
        } else {
          skippedLedgersCount += 1;
        }
        cursor = closeIdx + '</ledger>'.length;
        continue;
      }

      if (tok.kind === 'VOUCHER') {
        const closeIdx = buffer.toLowerCase().indexOf('</voucher>', tok.index);
        if (closeIdx === -1) {
          if (isEof) {
            truncatedBlocksCount += 1;
            cursor = buffer.length;
          }
          break;
        }
        const block = buffer.slice(tok.index, closeIdx + '</voucher>'.length);
        const parsed = parseVouchersXml(block, activeCompanyName);
        if (parsed.length > 0) {
          ensureDataset(activeCompanyName).vouchers.push(...parsed);
          voucherCount += parsed.length;
        } else {
          skippedVouchersCount += 1;
        }
        cursor = closeIdx + '</voucher>'.length;
        continue;
      }
    }

    if (cursor > 0) {
      buffer = buffer.slice(cursor);
    }
  };

  while (offset < totalBytes) {
    const end = Math.min(totalBytes, offset + chunkSizeBytes);
    const sliceBuf = await blob.slice(offset, end).arrayBuffer();
    offset = end;
    const decoded = decoder.decode(sliceBuf, { stream: offset < totalBytes });
    if (decoded) {
      buffer += sanitizeTallyXml(decoded);
    }
    drainBuffer(false);

    chunkCounter += 1;
    if (onProgress) {
      const pct = totalBytes > 0 ? Math.min(99, Math.round((offset / totalBytes) * 100)) : 100;
      onProgress(
        pct,
        `Streaming XML (${pct}%) — ${ledgerCount.toLocaleString()} ledgers, ${voucherCount.toLocaleString()} vouchers...`,
      );
    }
    if (chunkCounter % 2 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const tail = decoder.decode();
  if (tail) {
    buffer += sanitizeTallyXml(tail);
  }
  drainBuffer(true);

  if (onProgress) {
    onProgress(
      100,
      `Parsed ${ledgerCount.toLocaleString()} ledgers and ${voucherCount.toLocaleString()} vouchers.`,
    );
  }

  const warnings: string[] = [];
  if (truncatedBlocksCount > 0) {
    warnings.push(
      `Ignored ${truncatedBlocksCount} incomplete/unclosed XML block(s) at end of file.`,
    );
  }
  if (skippedLedgersCount > 0) {
    warnings.push(
      `Skipped ${skippedLedgersCount.toLocaleString()} empty or invalid <LEDGER> block(s).`,
    );
  }
  if (skippedVouchersCount > 0) {
    warnings.push(
      `Skipped ${skippedVouchersCount.toLocaleString()} <VOUCHER> block(s) missing valid dates or ledger entries (e.g. cancelled/optional vouchers).`,
    );
  }

  const companies = Array.from(companiesByName.values());
  if (companies.length === 0 && (ledgerCount > 0 || voucherCount > 0)) {
    const soleName = Array.from(datasetsByCompany.keys())[0] ?? fallbackCompanyName;
    warnings.push(`No <COMPANY> header metadata found; assigned dataset to "${soleName}".`);
    companies.push({
      id: `imported-${Date.now()}`,
      name: soleName,
      gstinOrTin: 'Imported XML',
      state: '',
      financialYearStart: '2025-04-01',
      financialYearEnd: '2026-03-31',
      booksFrom: '2025-04-01',
      currencySymbol: '₹',
    });
  }

  if (companies.length === 1) {
    const company = companies[0];
    const populatedDatasets = Array.from(datasetsByCompany.entries()).filter(
      ([, dataset]) => dataset.ledgers.length > 0 || dataset.vouchers.length > 0,
    );
    if (populatedDatasets.length === 1 && populatedDatasets[0][0] !== company.name) {
      const [, dataset] = populatedDatasets[0];
      dataset.ledgers = dataset.ledgers.map((ledger) => ({
        ...ledger,
        companyName: company.name,
      }));
      dataset.vouchers = dataset.vouchers.map((voucher) => ({
        ...voucher,
        companyName: company.name,
      }));
      datasetsByCompany.clear();
      datasetsByCompany.set(company.name, dataset);
    }
  }

  return {
    companies,
    datasetsByCompany,
    warnings,
    skippedLedgersCount,
    skippedVouchersCount,
  };
}
