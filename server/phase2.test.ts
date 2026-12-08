import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createServerApp, validateLocalNetworkHost } from '../server.ts';
import {
  COMPATIBILITY_REGISTRY,
  COMPATIBILITY_REGISTRY_VERSION,
} from '../src/shared/compatibilityRegistry.ts';
import {
  extractTallyLineError,
  parseBillsOutstandingXml,
  parseCompaniesXml,
  parseLedgersXml,
  parseTrialBalanceXml,
  parseVouchersXml,
} from '../src/utils/tallyXml.ts';

function readFixture(name: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), 'fixtures', 'tallyprime', name), 'utf8');
}

test('sanitized TallyPrime fixtures parse cleanly and LINEERROR surfaces explicit unsupported error', () => {
  const companies = parseCompaniesXml(readFixture('companies.sanitized.xml'));
  assert.equal(companies.length, 1);
  assert.equal(companies[0].guid, '00000000-0000-4000-8000-000000000001');
  assert.equal(companies[0].companyNumber, '100001');

  const ledgers = parseLedgersXml(readFixture('ledgers.sanitized.xml'), companies[0].name);
  assert.equal(ledgers.length, 2);
  assert.equal(ledgers[0].openingBalance, 2500); // -2500 XML = +2500 Dr
  assert.equal(ledgers[0].closingBalance, 8000);
  assert.equal(ledgers[1].openingBalance, -15000); // +15000 XML = -15000 Cr

  const vouchers = parseVouchersXml(readFixture('ledger_vouchers_cash.sanitized.xml'), companies[0].name);
  assert.equal(vouchers.length, 1);
  assert.equal(vouchers[0].voucherType, 'Cash Receipt');

  const tb = parseTrialBalanceXml(readFixture('trial_balance.sanitized.xml'));
  assert.equal(tb.length, 2);
  assert.equal(tb[1].closingDebit, 8000);

  const bills = parseBillsOutstandingXml(readFixture('bills_payable.sanitized.xml'));
  assert.equal(bills.length, 1);
  assert.equal(bills[0].overdueDays, 60);

  const errMsg = extractTallyLineError(readFixture('unsupported_report.sanitized.xml'));
  assert.match(errMsg ?? '', /Could not find Report 'GSTR-1'/);
});

test('validateLocalNetworkHost restricts endpoints to loopback and private LAN hosts', () => {
  assert.equal(validateLocalNetworkHost('127.0.0.1').ok, true);
  assert.equal(validateLocalNetworkHost('localhost').ok, true);
  assert.equal(validateLocalNetworkHost('192.168.1.44').ok, true);
  assert.equal(validateLocalNetworkHost('10.0.0.12').ok, true);
  assert.equal(validateLocalNetworkHost('172.16.5.2').ok, true);
  assert.equal(validateLocalNetworkHost('tally-server.local').ok, true);

  assert.equal(validateLocalNetworkHost('8.8.8.8').ok, false);
  assert.equal(validateLocalNetworkHost('http://127.0.0.1:2004').ok, false);
  assert.equal(validateLocalNetworkHost('api.example.com').ok, false);
});

test('Compatibility Registry declares verified, untested, and unsupported states explicitly', () => {
  assert.ok(COMPATIBILITY_REGISTRY_VERSION.length > 0);
  assert.ok(COMPATIBILITY_REGISTRY.some((r) => r.supportStatus === 'verified_live'));
  assert.ok(COMPATIBILITY_REGISTRY.some((r) => r.supportStatus === 'untested'));
  assert.ok(COMPATIBILITY_REGISTRY.some((r) => r.supportStatus === 'unsupported'));
  for (const r of COMPATIBILITY_REGISTRY) {
    assert.ok(r.moduleId && r.moduleName && r.caveats && r.lastVerified);
  }
});

test('multi-endpoint test discovers and disambiguates duplicate company names, detects unreachable endpoints, and detects active-company drift', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tdis-phase2-'));
  let mockOpenCompanyName = 'Duplicate Trading Co.';
  let mockGuid1 = '11111111-1111-4000-8000-000000000001';

  const tally1 = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
    res.end(`<ENVELOPE><BODY><DATA><COLLECTION>
      <COMPANY NAME="${mockOpenCompanyName}">
        <NAME>${mockOpenCompanyName}</NAME>
        <GUID>${mockGuid1}</GUID>
        <STARTINGFROM>20250401</STARTINGFROM>
        <ENDINGAT>20260331</ENDINGAT>
        <STATENAME>Karnataka</STATENAME>
      </COMPANY>
    </COLLECTION></DATA></BODY></ENVELOPE>`);
  });

  const tally2 = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
    res.end(`<ENVELOPE><BODY><DATA><COLLECTION>
      <COMPANY NAME="Duplicate Trading Co.">
        <NAME>Duplicate Trading Co.</NAME>
        <GUID>22222222-2222-4000-8000-000000000002</GUID>
        <STARTINGFROM>20250401</STARTINGFROM>
        <ENDINGAT>20260331</ENDINGAT>
        <STATENAME>Maharashtra</STATENAME>
      </COMPANY>
    </COLLECTION></DATA></BODY></ENVELOPE>`);
  });

  await new Promise<void>((resolve) => tally1.listen(0, '127.0.0.1', resolve));
  await new Promise<void>((resolve) => tally2.listen(0, '127.0.0.1', resolve));
  const p1 = (tally1.address() as AddressInfo).port;
  const p2 = (tally2.address() as AddressInfo).port;

  // Unused port for unreachable endpoint check
  const deadSrv = http.createServer();
  await new Promise<void>((resolve) => deadSrv.listen(0, '127.0.0.1', resolve));
  const deadPort = (deadSrv.address() as AddressInfo).port;
  await new Promise<void>((resolve) => deadSrv.close(() => resolve()));

  const ctx = await createServerApp({ dataDir: tempRoot, enableVite: false });
  const appSrv = ctx.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => appSrv.once('listening', resolve));
  const appBase = `http://127.0.0.1:${(appSrv.address() as AddressInfo).port}`;

  try {
    const ep1Res = await fetch(`${appBase}/api/endpoints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'ep-1', name: 'Office Tally 1', host: '127.0.0.1', port: p1 }),
    });
    assert.equal(ep1Res.status, 200);

    const ep2Res = await fetch(`${appBase}/api/endpoints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'ep-2', name: 'Branch Tally 2', host: '127.0.0.1', port: p2 }),
    });
    assert.equal(ep2Res.status, 200);

    const epDeadRes = await fetch(`${appBase}/api/endpoints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'ep-dead', name: 'Offline Tally', host: '127.0.0.1', port: deadPort }),
    });
    assert.equal(epDeadRes.status, 200);

    // Reject public host on save
    const badHostRes = await fetch(`${appBase}/api/endpoints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Public', host: '8.8.8.8', port: 9000 }),
    });
    assert.equal(badHostRes.status, 400);

    // Test both live mock endpoints with identically named companies
    const t1 = (await (await fetch(`${appBase}/api/endpoints/ep-1/test`, { method: 'POST' })).json()) as {
      reachable: boolean;
      discoveredCompanies: Array<{ id: string }>;
    };
    const t2 = (await (await fetch(`${appBase}/api/endpoints/ep-2/test`, { method: 'POST' })).json()) as {
      reachable: boolean;
      discoveredCompanies: Array<{ id: string }>;
    };
    assert.equal(t1.reachable, true);
    assert.equal(t2.reachable, true);

    const allDiscovered = ctx.db.listDiscoveredCompanies();
    assert.equal(allDiscovered.length, 2);
    assert.notEqual(allDiscovered[0].id, allDiscovered[1].id);

    // Test unreachable endpoint
    const tDead = (await (await fetch(`${appBase}/api/endpoints/ep-dead/test`, { method: 'POST' })).json()) as {
      reachable: boolean;
      error: string;
      endpoint: { lastStatus: string };
    };
    assert.equal(tDead.reachable, false);
    assert.equal(tDead.endpoint.lastStatus, 'unreachable');
    assert.match(tDead.error, /Cannot reach Tally/);

    // Active-company drift detection: matches first, then detects drift when company changes
    const verifyOk = (await (
      await fetch(`${appBase}/api/endpoints/ep-1/verify-company`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ companyName: 'Duplicate Trading Co.', guid: mockGuid1 }),
      })
    ).json()) as { companyOpen: boolean; activeCompanyDrift: boolean };
    assert.equal(verifyOk.companyOpen, true);
    assert.equal(verifyOk.activeCompanyDrift, false);

    mockOpenCompanyName = 'Different Company Opened';
    mockGuid1 = '99999999-9999-4000-8000-000000000009';
    const verifyDrift = (await (
      await fetch(`${appBase}/api/endpoints/ep-1/verify-company`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: 'Duplicate Trading Co.',
          guid: '11111111-1111-4000-8000-000000000001',
        }),
      })
    ).json()) as { companyOpen: boolean; activeCompanyDrift: boolean };
    assert.equal(verifyDrift.companyOpen, false);
    assert.equal(verifyDrift.activeCompanyDrift, true);

    // Auto-discover multiple running Tally servers across ports
    const discoverRes = await fetch(`${appBase}/api/tally/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hosts: ['127.0.0.1'], ports: [p1, p2, deadPort] }),
    });
    assert.equal(discoverRes.status, 200);
    const discover = (await discoverRes.json()) as {
      servers: Array<{ host: string; port: number; companies: Array<{ name: string }> }>;
    };
    const foundPorts = discover.servers.map((s) => s.port);
    assert.ok(foundPorts.includes(p1));
    assert.ok(foundPorts.includes(p2));
    assert.equal(foundPorts.includes(deadPort), false);
  } finally {
    await new Promise<void>((resolve) => appSrv.close(() => resolve()));
    await new Promise<void>((resolve) => tally1.close(() => resolve()));
    await new Promise<void>((resolve) => tally2.close(() => resolve()));
    ctx.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
