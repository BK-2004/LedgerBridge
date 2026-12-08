import {
  SAMPLE_COMPANIES,
  SAMPLE_LEDGERS,
  SAMPLE_VOUCHERS,
} from '../src/data/tallySampleData';
import type { TallyEdition } from '../src/types/tally';
import { escapeXml, isoToTallyDate, tallyDateToIso, unescapeXml } from '../src/utils/tallyXml';

function readTag(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = xml.match(re);
  return m ? unescapeXml(m[1].trim()) : '';
}

function detectEdition(xml: string): TallyEdition {
  const explicit = readTag(xml, 'TALLYEDITION').toLowerCase();
  if (explicit.includes('erp9') || explicit.includes('erp 9')) return 'erp9';
  if (explicit.includes('prime')) return 'prime';
  if (/<REPORTNAME>/i.test(xml)) return 'erp9';
  return 'prime';
}

function buildCompaniesResponseXml(edition: TallyEdition): string {
  const sorted = [...SAMPLE_COMPANIES].sort((a, b) => {
    if (a.edition === edition && b.edition !== edition) return -1;
    if (b.edition === edition && a.edition !== edition) return 1;
    return 0;
  });

  const blocks = sorted
    .map((c) => {
      const taxTag =
        c.edition === 'erp9'
          ? `<VATTINNUMBER>${escapeXml(c.gstinOrTin)}</VATTINNUMBER>`
          : `<COMPANYGSTIN>${escapeXml(c.gstinOrTin)}</COMPANYGSTIN>`;
      return `      <COMPANY NAME="${escapeXml(c.name)}">
        <COMPANYID>${escapeXml(c.id)}</COMPANYID>
        <NAME>${escapeXml(c.name)}</NAME>
        <EDITION>${c.edition}</EDITION>
        <STARTINGFROM>${isoToTallyDate(c.financialYearStart)}</STARTINGFROM>
        <BOOKSFROM>${isoToTallyDate(c.booksFrom || c.financialYearStart)}</BOOKSFROM>
        <ENDINGAT>${isoToTallyDate(c.financialYearEnd)}</ENDINGAT>
        <LASTVOUCHERDATE>${isoToTallyDate(c.lastVoucherDate || c.financialYearEnd)}</LASTVOUCHERDATE>
        <STATENAME>${escapeXml(c.state)}</STATENAME>
        ${taxTag}
      </COMPANY>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <STATUS>1</STATUS>
    <EDITION>${edition === 'prime' ? 'TallyPrime 4.1' : 'Tally.ERP 9 Release 6.6'}</EDITION>
  </HEADER>
  <BODY>
    <DATA>
      <COLLECTION>
${blocks}
      </COLLECTION>
    </DATA>
  </BODY>
</ENVELOPE>`;
}

function buildLedgersResponseXml(companyName: string, edition: TallyEdition): string {
  const ledgers = SAMPLE_LEDGERS.filter(
    (l) => !companyName || l.companyName.toLowerCase() === companyName.toLowerCase(),
  );

  const blocks = ledgers
    .map((l) => {
      const xmlOpening = (l.openingBalance === 0 ? 0 : -l.openingBalance).toFixed(2);
      const taxTag = l.gstinOrTin
        ? edition === 'erp9'
          ? `\n        <VATTINNUMBER>${escapeXml(l.gstinOrTin)}</VATTINNUMBER>`
          : `\n        <PARTYGSTIN>${escapeXml(l.gstinOrTin)}</PARTYGSTIN>`
        : '';
      const stateTag = l.state ? `\n        <LEDSTATENAME>${escapeXml(l.state)}</LEDSTATENAME>` : '';
      return `      <LEDGER NAME="${escapeXml(l.name)}">
        <NAME>${escapeXml(l.name)}</NAME>
        <PARENT>${escapeXml(l.parentGroup)}</PARENT>
        <OPENINGBALANCE>${xmlOpening}</OPENINGBALANCE>${taxTag}${stateTag}
      </LEDGER>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <STATUS>1</STATUS>
    <EDITION>${edition === 'prime' ? 'TallyPrime 4.1' : 'Tally.ERP 9 Release 6.6'}</EDITION>
  </HEADER>
  <BODY>
    <DATA>
      <COLLECTION>
${blocks}
      </COLLECTION>
    </DATA>
  </BODY>
</ENVELOPE>`;
}

function buildVouchersResponseXml(
  companyName: string,
  ledgerName: string,
  fromDateRaw: string,
  toDateRaw: string,
  edition: TallyEdition,
  isColumnar: boolean,
): string {
  const toIso = toDateRaw ? tallyDateToIso(toDateRaw) : '2099-12-31';

  const vouchers = SAMPLE_VOUCHERS.filter((v) => {
    if (companyName && v.companyName.toLowerCase() !== companyName.toLowerCase()) return false;
    if (ledgerName && !v.entries.some((e) => e.ledgerName.toLowerCase() === ledgerName.toLowerCase())) {
      return false;
    }
    if (v.date > toIso) return false;
    return true;
  });

  const entryTag = edition === 'erp9' ? 'LEDGERENTRIES.LIST' : 'ALLLEDGERENTRIES.LIST';

  const blocks = vouchers
    .map((v) => {
      const entriesXml = v.entries
        .map((e) => {
          const xmlAmt = (e.amount === 0 ? 0 : -e.amount).toFixed(2);
          const deemedPos = e.amount > 0 ? 'Yes' : 'No';
          return `        <${entryTag}>
          <LEDGERNAME>${escapeXml(e.ledgerName)}</LEDGERNAME>
          <ISDEEMEDPOSITIVE>${deemedPos}</ISDEEMEDPOSITIVE>
          <AMOUNT>${xmlAmt}</AMOUNT>
        </${entryTag}>`;
        })
        .join('\n');

      const taxTag = v.partyGstinOrTin
        ? edition === 'erp9'
          ? `\n        <VATTINNUMBER>${escapeXml(v.partyGstinOrTin)}</VATTINNUMBER>`
          : `\n        <PARTYGSTIN>${escapeXml(v.partyGstinOrTin)}</PARTYGSTIN>`
        : '';
      const qtyTags = v.quantity
        ? `\n        <BILLEDQTY>${v.quantity}</BILLEDQTY>\n        <BASEUNITS>${escapeXml(v.unit ?? 'Nos')}</BASEUNITS>`
        : '';

      const masterIdTag = v.masterId
        ? `\n        <MASTERID>${escapeXml(v.masterId)}</MASTERID>`
        : '';
      const refTag = v.referenceNumber
        ? `\n        <REFERENCE>${escapeXml(v.referenceNumber)}</REFERENCE>`
        : '';

      return `      <VOUCHER REMOTEID="${escapeXml(v.id)}" VCHTYPE="${escapeXml(v.voucherType)}">
        <GUID>${escapeXml(v.id)}</GUID>${masterIdTag}
        <DATE>${isoToTallyDate(v.date)}</DATE>
        <VOUCHERTYPENAME>${escapeXml(v.voucherType)}</VOUCHERTYPENAME>
        <VOUCHERNUMBER>${escapeXml(v.voucherNumber)}</VOUCHERNUMBER>${refTag}
        <PARTYLEDGERNAME>${escapeXml(v.partyLedgerName)}</PARTYLEDGERNAME>${taxTag}${qtyTags}
        <NARRATION>${escapeXml(v.narration)}</NARRATION>
${entriesXml}
      </VOUCHER>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <STATUS>1</STATUS>
    <EDITION>${edition === 'prime' ? 'TallyPrime 4.1' : 'Tally.ERP 9 Release 6.6'}</EDITION>
    <REPORTMODE>${isColumnar ? 'Columnar' : 'Normal'}</REPORTMODE>
  </HEADER>
  <BODY>
    <DATA>
      <TALLYMESSAGE>
${blocks}
      </TALLYMESSAGE>
    </DATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Handles an incoming Tally XML <ENVELOPE> payload and returns a genuine Tally XML response.
 * Supports both TallyPrime (XML v1) and Tally ERP 8 (Classic Export Data) dialects.
 */
export function handleTallyXmlEnvelope(requestXml: string): { status: number; xml: string } {
  const trimmed = requestXml.trim();
  if (!trimmed || !/<ENVELOPE[\s>]/i.test(trimmed)) {
    return {
      status: 400,
      xml: `<?xml version="1.0" encoding="UTF-8"?>
<RESPONSE>
  <STATUS>0</STATUS>
  <ERROR>Invalid Tally XML payload: missing ENVELOPE root element.</ERROR>
</RESPONSE>`,
    };
  }

  const edition = detectEdition(trimmed);
  const idTag = readTag(trimmed, 'ID').toLowerCase();
  const reportTag = readTag(trimmed, 'REPORTNAME').toLowerCase();
  const target = idTag || reportTag;

  const companyName = readTag(trimmed, 'SVCURRENTCOMPANY');
  const ledgerName = readTag(trimmed, 'LEDGERNAME');
  const fromDate = readTag(trimmed, 'SVFROMDATE');
  const toDate = readTag(trimmed, 'SVTODATE');
  const isColumnar =
    readTag(trimmed, 'ISCOLUMNAR').toLowerCase() === 'yes' ||
    readTag(trimmed, 'COLUMNARREPORT').toLowerCase() === 'yes' ||
    target.includes('columnar');

  if (target.includes('compan')) {
    return { status: 200, xml: buildCompaniesResponseXml(edition) };
  }

  if (target.includes('ledger') && (target.includes('master') || target.includes('list'))) {
    return { status: 200, xml: buildLedgersResponseXml(companyName, edition) };
  }

  if (target.includes('list of accounts')) {
    return { status: 200, xml: buildLedgersResponseXml(companyName, edition) };
  }

  return {
    status: 200,
    xml: buildVouchersResponseXml(companyName, ledgerName, fromDate, toDate, edition, isColumnar),
  };
}
