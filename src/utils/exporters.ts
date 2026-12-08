import type {
  ColumnarConfig,
  ColumnarLedgerReport,
  DaybookVoucherRow,
  NormalLedgerReport,
  TallyCompany,
} from '../types/tally';
import {
  formatTallyDate,
  getColumnarCellValue,
  getResolvedColumnarColumns,
  nonBlankText,
  round2,
} from './ledgerEngine';
import { escapeXml, isoToTallyDate } from './tallyXml';

/**
 * Escapes CSV cell per RFC-4180 and neutralizes spreadsheet formula injection on text cells.
 */
function escapeCsvCell(value: string | number, integer = false): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '0';
    return integer ? String(Math.round(value)) : round2(value).toFixed(2);
  }
  let text = value;
  if (/^[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export const NORMAL_LEDGER_FLAT_HEADERS = [
  'Entry ID',
  'Line Key',
  'Line Number',
  'Company',
  'Date',
  'Voucher Type',
  'Voucher Number',
  'Reference',
  'Ledger Name',
  'Ledger Group',
  'Signed Amount',
  'Debit',
  'Credit',
  'Dr/Cr',
  'Narration',
] as const;

/**
 * Generates a strictly flat, lookup-ready (XLOOKUP/VLOOKUP/HLOOKUP) CSV for Normal Ledger exports:
 * - Row 1 is headers directly (no banner/title/blank/subtotal rows)
 * - One row per ledger movement (split payments/receipts remain separate rows)
 * - Deterministic Entry ID, Line Key, ISO Date (YYYY-MM-DD), and Narration repeated on every row
 * - Consistent nonblank text keys on every row
 */
export function generateNormalLedgerCsv(
  company: TallyCompany,
  report: NormalLedgerReport,
): string {
  const lines: string[] = [];
  lines.push(NORMAL_LEDGER_FLAT_HEADERS.map((h) => escapeCsvCell(h)).join(','));

  const fallbackCompany = nonBlankText(company.name, 'Company');

  for (const row of report.rows) {
    const cells = [
      escapeCsvCell(nonBlankText(row.entryId)),
      escapeCsvCell(nonBlankText(row.lineKey)),
      escapeCsvCell(row.lineNumber, true),
      escapeCsvCell(nonBlankText(row.companyName, fallbackCompany)),
      escapeCsvCell(nonBlankText(formatTallyDate(row.date))),
      escapeCsvCell(nonBlankText(row.voucherType)),
      escapeCsvCell(nonBlankText(row.voucherNumber)),
      escapeCsvCell(nonBlankText(row.referenceNumber)),
      escapeCsvCell(nonBlankText(row.ledgerName)),
      escapeCsvCell(nonBlankText(row.ledgerGroup, 'Unclassified')),
      escapeCsvCell(row.signedAmount),
      escapeCsvCell(row.debit),
      escapeCsvCell(row.credit),
      escapeCsvCell(row.drCr),
      escapeCsvCell(nonBlankText(row.narration)),
    ];
    lines.push(cells.join(','));
  }

  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Generates a strictly flat, lookup-ready CSV for Columnar Ledger exports with Entry ID,
 * Company, ISO dates (YYYY-MM-DD), nonblank text keys, and no interleaved title/footer rows.
 */
export function generateColumnarLedgerCsv(
  company: TallyCompany,
  report: ColumnarLedgerReport,
  config: ColumnarConfig,
): string {
  const columns = getResolvedColumnarColumns(report, config);
  const lines: string[] = [];
  const headers = ['Entry ID', 'Company', ...columns.map((c) => c.shortLabel)];
  lines.push(headers.map((h) => escapeCsvCell(h)).join(','));

  const fallbackCompany = nonBlankText(company.name, 'Company');
  const firstDynamicIdx = columns.findIndex((c) => c.kind === 'dynamic');
  const useSparseTemplate = firstDynamicIdx >= 0 && columns.length > 24;

  if (!useSparseTemplate) {
    for (const row of report.rows) {
      const cells = [
        escapeCsvCell(nonBlankText(row.entryId)),
        escapeCsvCell(nonBlankText(row.companyName, fallbackCompany)),
        ...columns.map((col) => {
          const val = getColumnarCellValue(row, col, false, config);
          if (typeof val === 'number') return escapeCsvCell(val);
          return escapeCsvCell(nonBlankText(String(val)));
        }),
      ];
      lines.push(cells.join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  const leadingStaticCols = columns.slice(0, firstDynamicIdx);
  const trailingTemplate = new Array<string>(columns.length - firstDynamicIdx).fill('0.00');
  const dynamicColumnMap = new Map<
    string,
    { offset: number; col: (typeof columns)[number] }
  >();
  const trailingStaticCols: Array<{ offset: number; col: (typeof columns)[number] }> = [];
  for (let i = firstDynamicIdx; i < columns.length; i++) {
    const col = columns[i];
    const offset = i - firstDynamicIdx;
    if (col.kind === 'dynamic' && col.dynamicLedgerName) {
      dynamicColumnMap.set(col.dynamicLedgerName, { offset, col });
    } else {
      trailingStaticCols.push({ offset, col });
      if (!col.numeric) trailingTemplate[offset] = '';
    }
  }

  const rowBuf = trailingTemplate.slice();
  const dirtyOffsets: number[] = [];

  for (const row of report.rows) {
    const prefix = [
      escapeCsvCell(nonBlankText(row.entryId)),
      escapeCsvCell(nonBlankText(row.companyName, fallbackCompany)),
    ];
    for (let i = 0; i < leadingStaticCols.length; i++) {
      const val = getColumnarCellValue(row, leadingStaticCols[i], false, config);
      prefix.push(
        typeof val === 'number'
          ? escapeCsvCell(val)
          : escapeCsvCell(nonBlankText(String(val))),
      );
    }

    for (const [dynName, dynVal] of Object.entries(row.dynamicLedgers)) {
      if (!dynVal) continue;
      const item = dynamicColumnMap.get(dynName);
      if (item) {
        const val = getColumnarCellValue(row, item.col, false, config);
        rowBuf[item.offset] =
          typeof val === 'number'
            ? escapeCsvCell(val)
            : escapeCsvCell(nonBlankText(String(val)));
        dirtyOffsets.push(item.offset);
      }
    }
    for (let i = 0; i < trailingStaticCols.length; i++) {
      const item = trailingStaticCols[i];
      const val = getColumnarCellValue(row, item.col, false, config);
      rowBuf[item.offset] =
        typeof val === 'number'
          ? escapeCsvCell(val)
          : escapeCsvCell(nonBlankText(String(val)));
      dirtyOffsets.push(item.offset);
    }

    lines.push(`${prefix.join(',')},${rowBuf.join(',')}`);
    for (let i = 0; i < dirtyOffsets.length; i++) {
      const off = dirtyOffsets[i];
      rowBuf[off] = trailingTemplate[off];
    }
    dirtyOffsets.length = 0;
  }

  return '\uFEFF' + lines.join('\r\n');
}

export function generateTallyLedgerExportXml(
  company: TallyCompany,
  report: NormalLedgerReport,
  mode: 'normal' | 'columnar',
): string {
  // Deduplicate vouchers by entryId since NormalLedgerReport rows are flattened one-per-line
  const seenVouchers = new Set<string>();
  const uniqueVouchers = [];
  for (const row of report.rows) {
    if (!seenVouchers.has(row.entryId)) {
      seenVouchers.add(row.entryId);
      uniqueVouchers.push(row.voucher);
    }
  }

  const voucherBlocks = uniqueVouchers
    .map((v) => {
      const entryBlocks = v.entries
        .map((e) => {
          const xmlAmt = round2(-e.amount).toFixed(2);
          const deemedPos = e.amount > 0 ? 'Yes' : 'No';
          return `          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${escapeXml(e.ledgerName)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>${deemedPos}</ISDEEMEDPOSITIVE>
            <AMOUNT>${xmlAmt}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`;
        })
        .join('\n');

      return `        <VOUCHER VCHTYPE="${escapeXml(v.voucherType)}" ACTION="Create">
          ${v.masterId ? `<MASTERID>${escapeXml(v.masterId)}</MASTERID>` : ''}
          <DATE>${isoToTallyDate(v.date)}</DATE>
          <VOUCHERTYPENAME>${escapeXml(v.voucherType)}</VOUCHERTYPENAME>
          <VOUCHERNUMBER>${escapeXml(v.voucherNumber)}</VOUCHERNUMBER>
          ${v.referenceNumber ? `<REFERENCE>${escapeXml(v.referenceNumber)}</REFERENCE>` : ''}
          <PARTYLEDGERNAME>${escapeXml(v.partyLedgerName)}</PARTYLEDGERNAME>
          ${v.partyGstinOrTin ? `<PARTYGSTIN>${escapeXml(v.partyGstinOrTin)}</PARTYGSTIN>` : ''}
          <NARRATION>${escapeXml(v.narration)}</NARRATION>
${entryBlocks}
        </VOUCHER>`;
    })
    .join('\n');

  const ledgerName = report.ledger?.name ?? 'All Ledgers';
  const parentGroup = report.ledger?.parentGroup ?? 'All Groups';

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Data</TYPE>
    <ID>${mode === 'columnar' ? 'Columnar Ledger' : 'Ledger Vouchers'}</ID>
  </HEADER>
  <BODY>
    <DATA>
      <TALLYMESSAGE>
        <COMPANY NAME="${escapeXml(company.name)}">
          <LEDGERNAME>${escapeXml(ledgerName)}</LEDGERNAME>
          <PARENT>${escapeXml(parentGroup)}</PARENT>
          <FROMDATE>${isoToTallyDate(report.fromDate)}</FROMDATE>
          <TODATE>${isoToTallyDate(report.toDate)}</TODATE>
          <EXPORTMODE>${mode === 'columnar' ? 'Columnar' : 'Normal'}</EXPORTMODE>
          <OPENINGBALANCE>${round2(-report.openingBalance).toFixed(2)}</OPENINGBALANCE>
          <CLOSINGBALANCE>${round2(-report.closingBalance).toFixed(2)}</CLOSINGBALANCE>
        </COMPANY>
${voucherBlocks}
      </TALLYMESSAGE>
    </DATA>
  </BODY>
</ENVELOPE>`;
}

// ============================================================================
// Pure TypeScript Standards-Compliant Multi-Sheet OOXML (.xlsx) Generator
// Zero third-party vulnerabilities, valid PKZIP + SpreadsheetML workbook
// ============================================================================

export interface WorksheetData {
  name: string;
  colWidths: number[];
  /** Zero-based column indexes whose numeric cells should format as integer "0" instead of "#,##0.00" */
  integerColumns?: number[];
  /** Optional 0-based column start from which 0 values are omitted (sparse F8 Auto dynamic matrix) */
  sparseDynamicColStart?: number;
  rows: Array<{
    style?: 'title' | 'subtitle' | 'header' | 'normal' | 'total';
    cells: Array<string | number>;
    /** Optional pre-filtered sparse trailing cells (e.g. non-zero F8 Auto ledger amounts) sorted by colIdx */
    sparseCells?: Array<{ colIdx: number; value: string | number }>;
  }>;
}

function sanitizeSheetName(name: string, usedNames: Set<string>): string {
  const clean = name.replace(/[\\/*?:[\]]/g, '').trim().slice(0, 28) || 'Sheet';
  let candidate = clean;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = ` ${counter}`;
    candidate = `${clean.slice(0, 31 - suffix.length)}${suffix}`;
    counter += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

const COL_LETTER_CACHE: string[] = [];

function columnIndexToLetter(index: number): string {
  const cached = COL_LETTER_CACHE[index];
  if (cached !== undefined) return cached;
  let col = index + 1;
  let result = '';
  while (col > 0) {
    const mod = (col - 1) % 26;
    result = String.fromCharCode(65 + mod) + result;
    col = Math.floor((col - 1) / 26);
  }
  COL_LETTER_CACHE[index] = result;
  return result;
}

const XML_SPECIAL_RE = /[&<>"'\r\n]/;

function escapeXmlFast(value: string): string {
  if (!XML_SPECIAL_RE.test(value)) return value;
  return escapeXml(value);
}

function appendWorksheetCellXml(
  parts: string[],
  colIdx: number,
  rNum: number,
  cell: string | number,
  rowStyle: WorksheetData['rows'][number]['style'],
  intCols: Set<number>,
): void {
  const ref = `${columnIndexToLetter(colIdx)}${rNum}`;
  // Style IDs in xl/styles.xml:
  // 0: default text, 1: bold title, 2: subtitle muted, 3: header fill bold,
  // 4: numeric currency (#,##0.00), 5: bold total text, 6: bold total numeric, 7: integer (0)
  if (typeof cell === 'number' && Number.isFinite(cell)) {
    if (intCols.has(colIdx)) {
      parts.push(`<c r="${ref}" s="7"><v>${Math.round(cell)}</v></c>`);
    } else {
      const styleId = rowStyle === 'total' ? 6 : 4;
      parts.push(`<c r="${ref}" s="${styleId}"><v>${round2(cell)}</v></c>`);
    }
  } else {
    const strVal = String(cell ?? '');
    const styleId =
      rowStyle === 'title'
        ? 1
        : rowStyle === 'subtitle'
          ? 2
          : rowStyle === 'header'
            ? 3
            : rowStyle === 'total'
              ? 5
              : 0;
    parts.push(`<c r="${ref}" t="inlineStr" s="${styleId}"><is><t>${escapeXmlFast(strVal)}</t></is></c>`);
  }
}

function buildWorksheetRowXml(
  row: WorksheetData['rows'][number],
  rNum: number,
  intCols: Set<number>,
  sparseStart: number | undefined,
): string {
  const cells = row.cells;
  const rowStyle = row.style;
  const parts: string[] = [`<row r="${rNum}">`];
  for (let colIdx = 0; colIdx < cells.length; colIdx++) {
    const cell = cells[colIdx];
    // In massive sparse matrices (F8 Auto with 2,400+ dynamic ledger columns), omit zero dynamic cells
    // so Excel keeps empty cells clean and export never exceeds memory or string limits.
    if (
      sparseStart !== undefined &&
      colIdx >= sparseStart &&
      rowStyle !== 'header' &&
      rowStyle !== 'total' &&
      typeof cell === 'number' &&
      cell === 0
    ) {
      continue;
    }
    appendWorksheetCellXml(parts, colIdx, rNum, cell, rowStyle, intCols);
  }
  const sparse = row.sparseCells;
  if (sparse && sparse.length > 0) {
    for (let i = 0; i < sparse.length; i++) {
      const entry = sparse[i];
      if (typeof entry.value === 'number' && entry.value === 0) continue;
      appendWorksheetCellXml(parts, entry.colIdx, rNum, entry.value, rowStyle, intCols);
    }
  }
  parts.push('</row>');
  return parts.join('');
}

function buildWorksheetHeaderFooter(sheet: WorksheetData): { header: string; footer: string; intCols: Set<number> } {
  const intCols = new Set(sheet.integerColumns ?? []);
  const colsXml = sheet.colWidths
    .map(
      (width, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`,
    )
    .join('');
  return {
    header: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">\n  <cols>${colsXml}</cols>\n  <sheetData>`,
    footer: `</sheetData>\n</worksheet>`,
    intCols,
  };
}

function buildWorksheetXml(sheet: WorksheetData): string {
  const { header, footer, intCols } = buildWorksheetHeaderFooter(sheet);
  const autoSparse =
    sheet.sparseDynamicColStart ??
    (sheet.rows.length * sheet.colWidths.length > 250000 ? 0 : undefined);
  const rowsXml = sheet.rows
    .map((row, rowIdx) => buildWorksheetRowXml(row, rowIdx + 1, intCols, autoSparse))
    .join('');
  return `${header}${rowsXml}${footer}`;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32Update(crc: number, bytes: Uint8Array): number {
  let c = crc >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return c >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  return (crc32Update(0xffffffff, bytes) ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

interface ChunkedZipEntry {
  name: string;
  chunks: Uint8Array[];
}

function buildZipStore(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const checksum = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5621, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5621, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + endRecord.length;
  const output = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    output.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    output.set(part, pos);
    pos += part.length;
  }
  output.set(endRecord, pos);
  return output;
}

function buildZipBlobFromEntries(entries: ChunkedZipEntry[]): Blob {
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    let dataLength = 0;
    let crc = 0xffffffff;
    for (const chunk of entry.chunks) {
      dataLength += chunk.length;
      crc = crc32Update(crc, chunk);
    }
    const checksum = (crc ^ 0xffffffff) >>> 0;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5621, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataLength, true);
    lv.setUint32(22, dataLength, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    parts.push(localHeader);
    for (const chunk of entry.chunks) {
      parts.push(chunk as unknown as BlobPart);
    }

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5621, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataLength, true);
    cv.setUint32(24, dataLength, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + dataLength;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  for (const c of centralParts) parts.push(c as unknown as BlobPart);
  parts.push(endRecord as unknown as BlobPart);
  return new Blob(parts, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function buildXlsxStaticMetaEntries(sanitizedSheets: WorksheetData[], encoder: TextEncoder) {
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sanitizedSheets
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('\n  ')}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sanitizedSheets
      .map(
        (s, idx) =>
          `<sheet name="${escapeXml(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`,
      )
      .join('\n    ')}
  </sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sanitizedSheets
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`,
    )
    .join('\n  ')}
  <Relationship Id="rId${sanitizedSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
  </numFmts>
  <fonts count="4">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="FF0E7490"/><name val="Calibri"/></font>
    <font><sz val="10"/><color rgb="FF475569"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE0F2FE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="double"><color rgb="FF0F172A"/></bottom></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="8">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="0" xfId="0"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyBorder="1"/>
    <xf numFmtId="164" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`;

  return [
    { name: '[Content_Types].xml', data: encoder.encode(contentTypes) },
    { name: '_rels/.rels', data: encoder.encode(rootRels) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRels) },
    { name: 'xl/styles.xml', data: encoder.encode(stylesXml) },
  ];
}

export function generateXlsxWorkbook(sheets: WorksheetData[]): Uint8Array {
  const encoder = new TextEncoder();
  const usedNames = new Set<string>();
  const sanitizedSheets = sheets.map((s) => ({
    ...s,
    name: sanitizeSheetName(s.name, usedNames),
  }));

  const entries: ZipEntry[] = [
    ...buildXlsxStaticMetaEntries(sanitizedSheets, encoder),
    ...sanitizedSheets.map((sheet, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: encoder.encode(buildWorksheetXml(sheet)),
    })),
  ];

  return buildZipStore(entries);
}

/**
 * Streaming/chunked async XLSX builder designed for 14k+ vouchers and multi-thousand column matrices
 * (e.g. F8 Auto across All Ledgers) without blocking the UI thread or hitting V8 string length caps.
 */
export async function generateXlsxWorkbookBlobAsync(
  sheets: WorksheetData[],
  onProgress?: (percent: number, detail: string) => void,
): Promise<Blob> {
  const encoder = new TextEncoder();
  const usedNames = new Set<string>();
  const sanitizedSheets = sheets.map((s) => ({
    ...s,
    name: sanitizeSheetName(s.name, usedNames),
  }));

  const metaEntries: ChunkedZipEntry[] = buildXlsxStaticMetaEntries(sanitizedSheets, encoder).map(
    (e) => ({ name: e.name, chunks: [e.data] }),
  );
  const sheetEntries: ChunkedZipEntry[] = [];
  const totalRowsAllSheets = Math.max(
    1,
    sanitizedSheets.reduce((s, sh) => s + sh.rows.length, 0),
  );
  let processedRows = 0;
  const BATCH_ROWS = 800;
  let lastProgressAt = 0;

  for (let sIdx = 0; sIdx < sanitizedSheets.length; sIdx++) {
    const sheet = sanitizedSheets[sIdx];
    const { header, footer, intCols } = buildWorksheetHeaderFooter(sheet);
    const autoSparse =
      sheet.sparseDynamicColStart ??
      (sheet.rows.length * sheet.colWidths.length > 250000 ? 0 : undefined);
    const chunks: Uint8Array[] = [encoder.encode(header)];

    for (let i = 0; i < sheet.rows.length; i += BATCH_ROWS) {
      const end = Math.min(sheet.rows.length, i + BATCH_ROWS);
      const batchStr: string[] = [];
      for (let r = i; r < end; r++) {
        batchStr.push(buildWorksheetRowXml(sheet.rows[r], r + 1, intCols, autoSparse));
      }
      chunks.push(encoder.encode(batchStr.join('')));
      processedRows += end - i;
      if (onProgress) {
        const now = performance.now();
        if (now - lastProgressAt >= 750 || processedRows === totalRowsAllSheets) {
          lastProgressAt = now;
          const pct = Math.min(95, Math.max(5, Math.round((processedRows / totalRowsAllSheets) * 95)));
          onProgress(
            pct,
            `Building Excel sheet "${sheet.name}" (${processedRows.toLocaleString()} / ${totalRowsAllSheets.toLocaleString()} rows)...`,
          );
        }
      }
      await new Promise((r) => setTimeout(r, 0));
    }

    chunks.push(encoder.encode(footer));
    sheetEntries.push({
      name: `xl/worksheets/sheet${sIdx + 1}.xml`,
      chunks,
    });
  }

  onProgress?.(98, 'Packaging Excel workbook (.xlsx)...');
  const blob = buildZipBlobFromEntries([...metaEntries, ...sheetEntries]);
  onProgress?.(100, 'Excel export ready.');
  return blob;
}

/**
 * Strictly flat OOXML sheet for Normal Ledger exports:
 * Row 1 = column headers directly; Rows 2..N = flattened ledger movements (no banner/subtotal rows).
 * Ready for Excel XLOOKUP / VLOOKUP / HLOOKUP, Tables, and PivotTables.
 */
export function buildNormalLedgerSheet(
  company: TallyCompany,
  report: NormalLedgerReport,
): WorksheetData {
  const colWidths = [18, 22, 12, 30, 12, 14, 18, 18, 32, 22, 16, 15, 15, 8, 44];
  const fallbackCompany = nonBlankText(company.name, 'Company');

  const rows: WorksheetData['rows'] = [
    {
      style: 'header',
      cells: [...NORMAL_LEDGER_FLAT_HEADERS],
    },
  ];

  for (const r of report.rows) {
    rows.push({
      style: 'normal',
      cells: [
        nonBlankText(r.entryId),
        nonBlankText(r.lineKey),
        r.lineNumber,
        nonBlankText(r.companyName, fallbackCompany),
        nonBlankText(formatTallyDate(r.date)),
        nonBlankText(r.voucherType),
        nonBlankText(r.voucherNumber),
        nonBlankText(r.referenceNumber),
        nonBlankText(r.ledgerName),
        nonBlankText(r.ledgerGroup, 'Unclassified'),
        round2(r.signedAmount),
        round2(r.debit),
        round2(r.credit),
        r.drCr,
        nonBlankText(r.narration),
      ],
    });
  }

  const sheetTitle = report.ledger ? `${report.ledger.name} (Flat)` : 'All Ledgers (Flat)';

  return {
    name: sheetTitle,
    colWidths,
    integerColumns: [2], // Line Number
    rows,
  };
}

/**
 * Strictly flat OOXML sheet for Columnar Ledger exports (Row 1 = headers directly, ISO dates,
 * Entry ID & Company keys on every row, suitable for XLOOKUP/VLOOKUP/HLOOKUP).
 */
export function buildColumnarLedgerSheet(
  company: TallyCompany,
  report: ColumnarLedgerReport,
  config: ColumnarConfig,
): WorksheetData {
  const columns = getResolvedColumnarColumns(report, config);
  const colWidths = [
    18,
    30,
    ...columns.map((c) => {
      if (c.staticKey === 'particulars' || c.staticKey === 'stockItems') return 30;
      if (c.staticKey === 'narration' || c.staticKey === 'buyerAddress' || c.staticKey === 'billDetails') return 38;
      if (c.staticKey === 'orderDetails' || c.staticKey === 'bankMode' || c.staticKey === 'buyerName') return 24;
      if (c.staticKey === 'partyGstin') return 20;
      if (c.staticKey === 'voucherNumber' || c.staticKey === 'referenceNumber') return 18;
      if (c.kind === 'dynamic') return Math.max(16, Math.min(28, c.shortLabel.length + 4));
      if (c.numeric) return 15;
      return 14;
    }),
  ];

  const fallbackCompany = nonBlankText(company.name, 'Company');

  const rows: WorksheetData['rows'] = [
    {
      style: 'header',
      cells: ['Entry ID', 'Company', ...columns.map((c) => c.shortLabel)],
    },
  ];

  const firstDynamicIdx = columns.findIndex((c) => c.kind === 'dynamic');
  const useSparseLayout = firstDynamicIdx >= 0 && columns.length > 24;

  if (!useSparseLayout) {
    for (const r of report.rows) {
      rows.push({
        style: 'normal',
        cells: [
          nonBlankText(r.entryId),
          nonBlankText(r.companyName, fallbackCompany),
          ...columns.map((col) => {
            const val = getColumnarCellValue(r, col, false, config);
            if (typeof val === 'number') return round2(val);
            return nonBlankText(String(val));
          }),
        ],
      });
    }
  } else {
    const leadingStaticCols = columns.slice(0, firstDynamicIdx);
    const dynamicColumnIndexMap = new Map<
      string,
      { colIdx: number; col: (typeof columns)[number] }
    >();
    const trailingStaticCols: Array<{ colIdx: number; col: (typeof columns)[number] }> = [];
    for (let i = firstDynamicIdx; i < columns.length; i++) {
      const col = columns[i];
      const sheetColIdx = 2 + i;
      if (col.kind === 'dynamic' && col.dynamicLedgerName) {
        dynamicColumnIndexMap.set(col.dynamicLedgerName, { colIdx: sheetColIdx, col });
      } else {
        trailingStaticCols.push({ colIdx: sheetColIdx, col });
      }
    }

    for (const r of report.rows) {
      const cells: Array<string | number> = [
        nonBlankText(r.entryId),
        nonBlankText(r.companyName, fallbackCompany),
      ];
      for (let i = 0; i < leadingStaticCols.length; i++) {
        const val = getColumnarCellValue(r, leadingStaticCols[i], false, config);
        cells.push(typeof val === 'number' ? round2(val) : nonBlankText(String(val)));
      }

      const sparseCells: Array<{ colIdx: number; value: string | number }> = [];
      for (const [dynName, dynVal] of Object.entries(r.dynamicLedgers)) {
        if (!dynVal) continue;
        const item = dynamicColumnIndexMap.get(dynName);
        if (item) {
          const val = getColumnarCellValue(r, item.col, false, config);
          const formatted = typeof val === 'number' ? round2(val) : nonBlankText(String(val));
          if (typeof formatted === 'number' ? formatted !== 0 : formatted !== '') {
            sparseCells.push({ colIdx: item.colIdx, value: formatted });
          }
        }
      }
      for (let i = 0; i < trailingStaticCols.length; i++) {
        const item = trailingStaticCols[i];
        const val = getColumnarCellValue(r, item.col, false, config);
        const formatted = typeof val === 'number' ? round2(val) : nonBlankText(String(val));
        if (typeof formatted === 'number' ? formatted !== 0 : formatted !== '') {
          sparseCells.push({ colIdx: item.colIdx, value: formatted });
        }
      }
      if (sparseCells.length > 1) {
        sparseCells.sort((a, b) => a.colIdx - b.colIdx);
      }

      rows.push({
        style: 'normal',
        cells,
        sparseCells,
      });
    }
  }

  const sparseDynamicColStart = firstDynamicIdx >= 0 ? 2 + firstDynamicIdx : undefined;

  return {
    name: `${report.ledger?.name || 'All Ledgers'} (Col)`,
    colWidths,
    sparseDynamicColStart,
    rows,
  };
}

export async function generateColumnarXlsxBlobAsync(
  company: TallyCompany,
  report: ColumnarLedgerReport,
  config: ColumnarConfig,
  headingMeta?: ExcelExportHeadingMeta,
  onProgress?: (percent: number, detail: string) => void,
): Promise<Blob> {
  onProgress?.(4, `Preparing ${report.rows.length.toLocaleString()} columnar rows...`);
  await new Promise((r) => setTimeout(r, 0));
  const baseSheet = buildColumnarLedgerSheet(company, report, config);
  const finalSheet = headingMeta ? applyExcelExportHeading(baseSheet, headingMeta) : baseSheet;
  return generateXlsxWorkbookBlobAsync([finalSheet], onProgress);
}

export function buildReportSheet(
  sheetName: string,
  headers: string[],
  dataRows: Array<Array<string | number>>,
  colWidths?: number[],
  integerColumns?: number[],
  totalRowIndices?: number[],
): WorksheetData {
  const widths =
    colWidths ??
    headers.map((h, colIdx) => {
      let maxLen = h.length;
      for (const row of dataRows) {
        const val = row[colIdx];
        if (val === undefined || val === null) continue;
        const len =
          typeof val === 'number'
            ? round2(val).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).length + 2
            : String(val).length;
        if (len > maxLen) maxLen = len;
      }
      return Math.max(12, Math.min(54, maxLen + 5));
    });

  const totalSet = new Set(totalRowIndices ?? []);
  const rows: WorksheetData['rows'] = [
    {
      style: 'header',
      cells: headers,
    },
    ...dataRows.map((cells, idx) => ({
      style: totalSet.has(idx) ? ('total' as const) : ('normal' as const),
      cells,
    })),
  ];

  return {
    name: sheetName,
    colWidths: widths,
    integerColumns,
    rows,
  };
}

/**
 * Builds a comprehensive 2-sheet Daybook Excel workbook:
 *  - Sheet 1: Daybook (Vouchers) — voucher-level register with Dr/Cr totals row
 *  - Sheet 2: Daybook (All Lines) — lookup-ready flattened double-entry rows
 */
export function buildDaybookWorkbookSheets(
  company: TallyCompany,
  daybookRows: DaybookVoucherRow[],
  flatReport: NormalLedgerReport,
): WorksheetData[] {
  const voucherHeaders = [
    'Date',
    'Voucher Type',
    'Voucher No.',
    'Reference',
    'Particulars / Party',
    'Party GSTIN',
    'Debit Ledgers',
    'Credit Ledgers',
    'Debit (₹)',
    'Credit (₹)',
    'Narration',
    'Entry ID',
  ];

  const totalDebit = round2(daybookRows.reduce((s, r) => s + r.debitAmount, 0));
  const totalCredit = round2(daybookRows.reduce((s, r) => s + r.creditAmount, 0));

  const voucherDataRows: Array<Array<string | number>> = [
    ...daybookRows.map((r) => [
      formatTallyDate(r.date),
      r.voucherType,
      r.voucherNumber,
      r.referenceNumber,
      r.partyName,
      r.partyGstin,
      r.debitLedgers,
      r.creditLedgers,
      r.debitAmount,
      r.creditAmount,
      r.narration,
      r.entryId,
    ]),
    [
      `TOTAL (${daybookRows.length} Vouchers)`,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      totalDebit,
      totalCredit,
      '',
      '',
    ],
  ];

  const voucherSheet = buildReportSheet(
    'Daybook (Vouchers)',
    voucherHeaders,
    voucherDataRows,
    undefined,
    [],
    [voucherDataRows.length - 1],
  );

  const flatSheet = buildNormalLedgerSheet(company, flatReport);
  flatSheet.name = 'Daybook (All Lines)';

  return [voucherSheet, flatSheet];
}

export function generateGenericCsv(
  headers: string[],
  dataRows: Array<Array<string | number>>,
  integerColumns: number[] = [],
): string {
  const intSet = new Set(integerColumns);
  const lines: string[] = [];
  lines.push(headers.map((h) => escapeCsvCell(h)).join(','));
  for (const row of dataRows) {
    lines.push(
      row
        .map((val, idx) =>
          typeof val === 'number'
            ? escapeCsvCell(val, intSet.has(idx))
            : escapeCsvCell(String(val ?? '')),
        )
        .join(','),
    );
  }
  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Generates the standalone zero-dependency Node.js local CORS + Private Network Access bridge
 * for connecting hosted/browser LedgerBridge to desktop TallyPrime or Tally.ERP 9.
 * Defaults: bridge listens on 127.0.0.1:9001 -> forwards to Tally on 127.0.0.1:2004.
 */
export function generateLocalBridgeScript(tallyPort = 2004, bridgePort = 9001): string {
  const safeTallyPort = Math.min(65535, Math.max(1024, Math.floor(tallyPort)));
  const safeBridgePort = Math.min(65535, Math.max(1024, Math.floor(bridgePort)));
  return `// LedgerBridge Local Tally Bridge (TallyPrime & Tally.ERP 9)
// Zero-dependency Node.js local CORS + Private Network Access bridge.
// Run on the Windows PC where Tally is open:
//   node tally-bridge.mjs --tally-port=${safeTallyPort} --bridge-port=${safeBridgePort}
import http from 'node:http';

function parsePort(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : fallback;
}

function readArg(flag) {
  const prefix = flag + '=';
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

const DEFAULT_TALLY_PORT = parsePort(
  readArg('--tally-port') ?? process.env.TALLY_PORT,
  ${safeTallyPort},
);
const BRIDGE_PORT = parsePort(
  readArg('--bridge-port') ?? process.env.BRIDGE_PORT,
  ${safeBridgePort},
);
const DEFAULT_TIMEOUT_MS = 120000;

function decodeTallyBufferToUtf8(buf) {
  if (!buf || buf.length === 0) return '';
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  return buf.toString('utf8');
}

function parseTimeoutMs(value, fallback = DEFAULT_TIMEOUT_MS) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 5000 && n <= 1800000 ? Math.round(n) : fallback;
}

const LIST_COMPANIES_XML = \`<?xml version="1.0" encoding="UTF-8"?>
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
          <COLLECTION NAME="LoadedCompanies">
            <TYPE>Company</TYPE>
            <FETCH>NAME, STARTINGFROM, ENDINGAT, STATENAME, COMPANYGSTIN, VATTINNUMBER</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>\`;

function forwardToTally(tallyPort, xmlBuffer, timeoutMs = DEFAULT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: tallyPort,
        path: '/',
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Length': xmlBuffer.length,
        },
      },
      (tallyRes) => {
        const chunks = [];
        tallyRes.on('data', (c) => chunks.push(c));
        tallyRes.on('end', () => {
          const rawBuf = Buffer.concat(chunks);
          const utf8Text = decodeTallyBufferToUtf8(rawBuf);
          resolve({
            statusCode: tallyRes.statusCode || 200,
            body: Buffer.from(utf8Text, 'utf8'),
          });
        });
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(\`Timed out after \${Math.round(timeoutMs / 1000)}s reaching Tally on 127.0.0.1:\${tallyPort}\`));
    });
    req.on('error', reject);
    req.write(xmlBuffer);
    req.end();
  });
}

function resolveTargetTallyPort(req, urlObj) {
  const headerPort = req.headers['x-tally-port'];
  const queryPort = urlObj.searchParams.get('tallyPort');
  return parsePort(Array.isArray(headerPort) ? headerPort[0] : (headerPort ?? queryPort), DEFAULT_TALLY_PORT);
}

function resolveTimeoutMs(req, urlObj) {
  const headerTimeout = req.headers['x-timeout-ms'];
  const queryTimeout = urlObj.searchParams.get('timeoutMs');
  return parseTimeoutMs(Array.isArray(headerTimeout) ? headerTimeout[0] : (headerTimeout ?? queryTimeout), DEFAULT_TIMEOUT_MS);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Tally-Port, X-Timeout-Ms');
  res.setHeader('Access-Control-Max-Age', '600');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const urlObj = new URL(req.url || '/', \`http://127.0.0.1:\${BRIDGE_PORT}\`);
  const targetTallyPort = resolveTargetTallyPort(req, urlObj);
  const targetTimeoutMs = resolveTimeoutMs(req, urlObj);

  if (req.method === 'GET' && urlObj.pathname === '/health') {
    try {
      const probe = await forwardToTally(
        targetTallyPort,
        Buffer.from(LIST_COMPANIES_XML, 'utf8'),
        6000,
      );
      const xmlText = probe.body.toString('utf8');
      const companyMatches = xmlText.match(/<COMPANY\\b[^>]*>/gi) ?? [];
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          status: 'ok',
          bridgePort: BRIDGE_PORT,
          tallyPort: targetTallyPort,
          tallyReachable: probe.statusCode >= 200 && probe.statusCode < 500,
          openCompaniesCount: companyMatches.length,
        }),
      );
    } catch (err) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          status: 'ok',
          bridgePort: BRIDGE_PORT,
          tallyPort: targetTallyPort,
          tallyReachable: false,
          openCompaniesCount: 0,
          tallyError: err instanceof Error ? err.message : String(err),
        }),
      );
    }
    return;
  }

  if (req.method === 'GET' && urlObj.pathname === '/companies') {
    try {
      const result = await forwardToTally(
        targetTallyPort,
        Buffer.from(LIST_COMPANIES_XML, 'utf8'),
      );
      res.writeHead(result.statusCode, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(result.body);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(502, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(\`<RESPONSE><STATUS>0</STATUS><ERROR>Cannot reach Tally on 127.0.0.1:\${targetTallyPort}: \${msg}</ERROR></RESPONSE>\`);
    }
    return;
  }

  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', async () => {
    const body = Buffer.concat(chunks);
    try {
      const result = await forwardToTally(targetTallyPort, body, targetTimeoutMs);
      res.writeHead(result.statusCode, {
        'Content-Type': 'application/xml; charset=utf-8',
      });
      res.end(result.body);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(502, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(\`<RESPONSE><STATUS>0</STATUS><ERROR>Cannot reach Tally on 127.0.0.1:\${targetTallyPort}: \${msg}</ERROR></RESPONSE>\`);
    }
  });
});

server.listen(BRIDGE_PORT, '127.0.0.1', () => {
  console.log(\`LedgerBridge local bridge active on http://127.0.0.1:\${BRIDGE_PORT} -> Tally http://127.0.0.1:\${DEFAULT_TALLY_PORT}\`);
});
`;
}

export interface ExcelExportHeadingMeta {
  company: TallyCompany;
  reportTitle: string;
  ledgerName?: string;
  masterType?: string;
  fromDate: string;
  toDate: string;
  exportedAt?: string;
}

function formatCompanyContactDetails(company: TallyCompany): string {
  const parts: string[] = [];
  const addrStr = Array.isArray(company.address)
    ? company.address.map((s) => s.trim()).filter(Boolean).join(', ')
    : typeof company.address === 'string'
      ? String(company.address).trim()
      : '';
  if (addrStr) parts.push(addrStr);
  if (company.state?.trim()) parts.push(company.state.trim());
  if (company.phone?.trim()) parts.push(`Ph: ${company.phone.trim()}`);
  if (company.email?.trim()) parts.push(`Email: ${company.email.trim()}`);
  if (company.gstinOrTin?.trim()) parts.push(`GSTIN: ${company.gstinOrTin.trim()}`);
  return parts.join(', ') || 'Not specified in Tally';
}

function formatExportTimestamp(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${dd}-${mm}-${yyyy} ${hh}:${min}:${ss}`;
}

/**
 * Prepends standardized Tally company & ledger metadata heading rows to an OOXML sheet
 * while keeping underlying flat/report builder helpers untouched for automated tests.
 */
export function applyExcelExportHeading(
  sheet: WorksheetData,
  meta: ExcelExportHeadingMeta,
): WorksheetData {
  const compName = nonBlankText(meta.company.name, 'Company');
  const companyCode = nonBlankText(meta.company.companyNumber || meta.company.guid, 'N/A');
  const contact = formatCompanyContactDetails(meta.company);
  const ledgerName = nonBlankText(meta.ledgerName, sheet.name);
  const masterType = nonBlankText(meta.masterType, 'Report');
  const exportedAt = meta.exportedAt ?? formatExportTimestamp();

  const headingRows: WorksheetData['rows'] = [
    {
      style: 'title',
      cells: [`${compName} — ${meta.reportTitle}`],
    },
    {
      style: 'subtitle',
      cells: [`Tally Company Code: ${companyCode}`],
    },
    {
      style: 'subtitle',
      cells: [`Contact: ${contact}`],
    },
    {
      style: 'subtitle',
      cells: [`Ledger Name: ${ledgerName}`],
    },
    {
      style: 'subtitle',
      cells: [`Master Type: ${masterType}`],
    },
    {
      style: 'subtitle',
      cells: [`Period: ${formatTallyDate(meta.fromDate)} to ${formatTallyDate(meta.toDate)}`],
    },
    {
      style: 'subtitle',
      cells: [`Exported On: ${exportedAt}`],
    },
    {
      style: 'subtitle',
      cells: ['Exported using LedgerBridge'],
    },
    {
      style: 'normal',
      cells: [],
    },
  ];

  return {
    ...sheet,
    rows: [...headingRows, ...sheet.rows],
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerFileDownload(
  content: string | Uint8Array,
  filename: string,
  mimeType: string,
): void {
  const blob =
    content instanceof Uint8Array
      ? new Blob([new Uint8Array(content)], { type: mimeType })
      : new Blob([content], { type: mimeType });
  triggerBlobDownload(blob, filename);
}
