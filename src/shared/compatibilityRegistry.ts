export type SupportStatus =
  | 'verified_live'
  | 'fixture_only'
  | 'partially_supported'
  | 'untested'
  | 'unsupported';

export interface CompatibilityRecord {
  moduleId: string;
  moduleName: string;
  requestType: 'Collection' | 'Data';
  requestIdOrReport: string;
  tdlType?: string;
  supportStatus: SupportStatus;
  testedEnvironments: string[];
  untestedEnvironments: string[];
  confirmedRoot: string;
  confirmedFields: string[];
  optionalOrAbsentFields: string[];
  caveats: string;
  fixturePath?: string;
  lastVerified: string;
}

export const COMPATIBILITY_REGISTRY_VERSION = '2026-12-07.4';

export const COMPATIBILITY_REGISTRY: CompatibilityRecord[] = [
  {
    moduleId: 'company_info',
    moduleName: 'Company Discovery & Metadata',
    requestType: 'Collection',
    requestIdOrReport: 'LoadedCompanies',
    tdlType: 'Company',
    supportStatus: 'verified_live',
    testedEnvironments: ['TallyPrime HTTP/XML Server (port 2004, Educational Mode)'],
    untestedEnvironments: ['Tally.ERP 9 live desktop (fixture-only)', 'TallyPrime Server multi-user'],
    confirmedRoot: 'ENVELOPE > BODY > DATA > COLLECTION > COMPANY',
    confirmedFields: [
      'COMPANY@NAME',
      'NAME',
      'GUID',
      'COMPANYNUMBER',
      'STARTINGFROM',
      'ENDINGAT',
      'STATENAME',
      'EMAIL',
      'PHONENUMBER',
      'CORPORATEIDENTITYNO',
    ],
    optionalOrAbsentFields: ['COMPANYGSTIN', 'VATTINNUMBER', 'ADDRESS.LIST/ADDRESS'],
    caveats:
      'In TallyPrime Educational Mode, ENDINGAT may report an evaluation boundary (e.g. 20251004) even when vouchers exist across the full FY. Only currently open companies are returned.',
    fixturePath: 'fixtures/tallyprime/companies.sanitized.xml',
    lastVerified: '2026-12-07',
  },
  {
    moduleId: 'ledger_masters',
    moduleName: 'Ledger Masters',
    requestType: 'Collection',
    requestIdOrReport: 'LedgerMasterCollection',
    tdlType: 'Ledger',
    supportStatus: 'verified_live',
    testedEnvironments: ['TallyPrime HTTP/XML Server (port 2004, 15,450+ ledgers)'],
    untestedEnvironments: ['Tally.ERP 9 live desktop (fixture-only)'],
    confirmedRoot: 'ENVELOPE > BODY > DATA > COLLECTION > LEDGER',
    confirmedFields: [
      'LEDGER@NAME',
      'PARENT',
      'OPENINGBALANCE',
      'CLOSINGBALANCE',
      'LEDSTATENAME',
      'LANGUAGENAME.LIST/NAME.LIST/NAME',
    ],
    optionalOrAbsentFields: ['PARTYGSTIN', 'VATTINNUMBER', 'GSTREGISTRATIONTYPE', 'INCOMETAXNUMBER'],
    caveats:
      'Tally sign convention: negative OPENINGBALANCE/CLOSINGBALANCE = Debit, positive = Credit. Lean fetch (~13–17s for 15,451 ledgers) omits ADDRESS to avoid ~28s XML bloat.',
    fixturePath: 'fixtures/tallyprime/ledgers.sanitized.xml',
    lastVerified: '2026-12-07',
  },
  {
    moduleId: 'ledger_vouchers',
    moduleName: 'Ledger Vouchers (Vouchers : Ledger)',
    requestType: 'Collection',
    requestIdOrReport: 'LedgerVoucherCollection',
    tdlType: 'Vouchers : Ledger (<CHILDOF>)',
    supportStatus: 'verified_live',
    testedEnvironments: ['TallyPrime HTTP/XML Server (port 2004, Cash 599 vouchers)'],
    untestedEnvironments: ['Tally.ERP 9 live desktop (fixture-only)'],
    confirmedRoot: 'ENVELOPE > BODY > DATA > COLLECTION > VOUCHER',
    confirmedFields: [
      'VOUCHER@REMOTEID',
      'VOUCHER@VCHKEY',
      'VOUCHER@VCHTYPE',
      'GUID',
      'DATE',
      'VOUCHERTYPENAME',
      'VOUCHERNUMBER',
      'PARTYLEDGERNAME',
      'NARRATION',
      'ALLLEDGERENTRIES.LIST/LEDGERNAME',
      'ALLLEDGERENTRIES.LIST/AMOUNT',
    ],
    optionalOrAbsentFields: [
      'MASTERID',
      'REFERENCE',
      'REFERENCEDATE',
      'PARTYGSTIN',
      'GSTREGISTRATIONTYPE',
      'STATENAME',
      'PLACEOFSUPPLY',
      'BASICBUYERNAME',
      'BASICBUYERADDRESS.LIST',
      'INCOMETAXNUMBER',
    ],
    caveats:
      'Uses TDL Collection "Vouchers : Ledger" with <CHILDOF> instead of built-in "Ledger Vouchers" report because the built-in report is restricted to 1–3 day windows in Educational Mode. Preserves custom voucher types (e.g., "Cash Receipt", "ADS SALES").',
    fixturePath: 'fixtures/tallyprime/ledger_vouchers_cash.sanitized.xml',
    lastVerified: '2026-12-07',
  },
  {
    moduleId: 'daybook_vouchers',
    moduleName: 'Company Day Book (All Vouchers)',
    requestType: 'Collection',
    requestIdOrReport: 'LedgerVoucherCollection',
    tdlType: 'Voucher',
    supportStatus: 'partially_supported',
    testedEnvironments: ['TallyPrime HTTP/XML Server (port 2004, one-call 14,133-voucher full-year benchmark; 7 months present)'],
    untestedEnvironments: ['Tally.ERP 9 live desktop'],
    confirmedRoot: 'ENVELOPE > BODY > DATA > COLLECTION > VOUCHER',
    confirmedFields: ['Same schema as Ledger Vouchers'],
    optionalOrAbsentFields: ['Same optional fields as Ledger Vouchers'],
    caveats:
      'On Prime, one full-range TDL collection returned 14,133 vouchers across 7 months and produced a 64 MB XLSX in 113.7s end-to-end, versus 180.8s for the historical pre-filter monthly method. A Daybook-only 15-field profile reduced XML from 109.7 MB to 100.3 MB and the request/parse/XLSX pipeline from 105.0s to 93.1s (-11.4%) with matching vouchers, lines, and balanced totals; workbook size stayed about 64 MB. Direct Daybook export uses this lean profile; full-firm preload retains the complete profile. Filtered monthly requests returned only 7,302 vouchers in 39.6s, omitting April, June, and September. The built-in Day Book report returned only 79 October vouchers. ODBC was not benchmarkable locally: no Tally ODBC driver was registered and the default port 9000 was not listening; ODBC on the XML ports was not tested. ERP 9 health and metadata probes succeeded, but a seven-day voucher query timed out after 60s and a follow-up health probe failed; no full-year request was attempted.',
    lastVerified: '2026-12-07',
  },
  {
    moduleId: 'trial_balance',
    moduleName: 'Trial Balance Report',
    requestType: 'Data',
    requestIdOrReport: 'Trial Balance',
    supportStatus: 'verified_live',
    testedEnvironments: ['TallyPrime HTTP/XML Server (port 2004)'],
    untestedEnvironments: ['Tally.ERP 9 live desktop'],
    confirmedRoot: 'ENVELOPE > DSPACCNAME / DSPACCINFO',
    confirmedFields: ['DSPACCNAME/DSPDISPNAME', 'DSPACCINFO/DSPCLDRAMT/DSPCLDRAMTA', 'DSPACCINFO/DSPCLCRAMT/DSPCLCRAMTA'],
    optionalOrAbsentFields: ['Empty string when zero on Dr or Cr side'],
    caveats: 'Tally prints closing Debit amounts as negative numbers in DSPCLDRAMTA and Credit amounts as positive in DSPCLCRAMTA.',
    fixturePath: 'fixtures/tallyprime/trial_balance.sanitized.xml',
    lastVerified: '2026-12-07',
  },
  {
    moduleId: 'financial_statements',
    moduleName: 'Profit & Loss and Balance Sheet',
    requestType: 'Data',
    requestIdOrReport: 'Profit and Loss / Balance Sheet',
    supportStatus: 'verified_live',
    testedEnvironments: ['TallyPrime HTTP/XML Server (port 2004)'],
    untestedEnvironments: ['Tally.ERP 9 live desktop'],
    confirmedRoot: 'ENVELOPE > BSNAME|DSPACCNAME / BSAMT|PLAMT',
    confirmedFields: ['DSPDISPNAME', 'BSSUBAMT', 'PLSUBAMT', 'BSMAINAMT', 'PLMAINAMT'],
    optionalOrAbsentFields: ['Opening/closing stock lines depend on company inventory integration'],
    caveats: 'Uses EXPLODEFLAG=Yes to return sub-groups under primary groups.',
    lastVerified: '2026-12-07',
  },
  {
    moduleId: 'bills_outstanding',
    moduleName: 'Bills Payable & Bills Receivable',
    requestType: 'Data',
    requestIdOrReport: 'Bills Payable / Bills Receivable',
    supportStatus: 'verified_live',
    testedEnvironments: ['TallyPrime HTTP/XML Server (port 2004)'],
    untestedEnvironments: ['Tally.ERP 9 live desktop'],
    confirmedRoot: 'ENVELOPE > BILLFIXED + sibling tags',
    confirmedFields: [
      'BILLFIXED/BILLDATE',
      'BILLFIXED/BILLREF',
      'BILLFIXED/BILLPARTY',
      'BILLCL',
      'BILLDUE',
      'BILLOVERDUE',
      'BILLVCHTYPE',
      'BILLVCHNUMBER',
      'BILLVCHAMOUNT',
    ],
    optionalOrAbsentFields: ['BILLVCHNUMBER (blank on Opening Balance bills)'],
    caveats: 'Only populated when bill-wise details are maintained in Tally. Bills Receivable can exceed 1 MB and take >12s on large companies.',
    fixturePath: 'fixtures/tallyprime/bills_payable.sanitized.xml',
    lastVerified: '2026-12-07',
  },
  {
    moduleId: 'ratios_and_statistics',
    moduleName: 'Ratio Analysis & Statistics',
    requestType: 'Data',
    requestIdOrReport: 'Ratio Analysis / Statistics',
    supportStatus: 'verified_live',
    testedEnvironments: ['TallyPrime HTTP/XML Server (port 2004)'],
    untestedEnvironments: ['Tally.ERP 9 live desktop'],
    confirmedRoot: 'ENVELOPE > RATIONAME/RATIOVALUE or STATNAME/STATVALUE',
    confirmedFields: ['RATIONAME', 'RATIOVALUE', 'STATNAME', 'STATVALUE/STATDIRECT', 'STATVALUE/STATCANCELLED'],
    optionalOrAbsentFields: ['RATIOVALUE (blank when Bank OD A/c or denominator is zero)'],
    caveats: 'STATDIRECT counts include voucher types plus master counts.',
    lastVerified: '2026-12-07',
  },
  {
    moduleId: 'group_and_inventory_masters',
    moduleName: 'Groups, Stock Items, Units, Godowns & Cost Centres',
    requestType: 'Collection',
    requestIdOrReport: 'Group / StockItem / Unit / Godown / CostCentre',
    tdlType: 'Group / StockItem / CostCentre',
    supportStatus: 'untested',
    testedEnvironments: [],
    untestedEnvironments: ['TallyPrime HTTP/XML Server (port 2004)', 'Tally.ERP 9'],
    confirmedRoot: 'Pending empirical verification in Phase 4',
    confirmedFields: [],
    optionalOrAbsentFields: [],
    caveats: 'Not yet implemented or verified; scheduled for Phase 4 after live XML probe.',
    lastVerified: 'Not yet verified',
  },
  {
    moduleId: 'list_of_accounts_and_gstr_ui',
    moduleName: 'List of Accounts / GSTR-1 / GSTR-2 / GSTR-3B / MSME UI Reports',
    requestType: 'Data',
    requestIdOrReport: 'List of Accounts / GSTR-1 / GSTR-2 / GSTR-3B / MSME',
    supportStatus: 'unsupported',
    testedEnvironments: ['TallyPrime HTTP/XML Server (port 2004)'],
    untestedEnvironments: [],
    confirmedRoot: 'RESPONSE > LINEERROR',
    confirmedFields: ['LINEERROR'],
    optionalOrAbsentFields: [],
    caveats:
      'GSTR-1/2/3B/MSME return "Could not find Report" or empty payload over XML; List of Accounts hangs/times out on large companies. Use TDL Collections (Ledger, Vouchers : Ledger, Bills Payable) instead.',
    fixturePath: 'fixtures/tallyprime/unsupported_report.sanitized.xml',
    lastVerified: '2026-12-07',
  },
];

export function getCompatibilityRecord(moduleId: string): CompatibilityRecord | undefined {
  return COMPATIBILITY_REGISTRY.find((r) => r.moduleId === moduleId);
}
