// LedgerBridge Local Tally Bridge (TallyPrime & Tally.ERP 9)
// Zero-dependency Node.js local CORS + Private Network Access bridge.
// Run on the Windows PC where Tally is open:
//   node tally-bridge.mjs --tally-port=2004 --bridge-port=9001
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
  2004,
);
const BRIDGE_PORT = parsePort(
  readArg('--bridge-port') ?? process.env.BRIDGE_PORT,
  9001,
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
  return Number.isFinite(n) && n >= 5000 && n <= 600000 ? Math.round(n) : fallback;
}

const LIST_COMPANIES_XML = `<?xml version="1.0" encoding="UTF-8"?>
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
</ENVELOPE>`;

function forwardToTally(tallyPort, xmlBuffer, timeoutMs = DEFAULT_TIMEOUT_MS, signal) {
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
          signal?.removeEventListener('abort', abort);
          const rawBuf = Buffer.concat(chunks);
          const utf8Text = decodeTallyBufferToUtf8(rawBuf);
          resolve({
            statusCode: tallyRes.statusCode || 200,
            body: Buffer.from(utf8Text, 'utf8'),
          });
        });
      },
    );

    const abort = () => req.destroy(new Error('Client disconnected before Tally responded.'));
    req.on('timeout', () => {
      req.destroy(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s reaching Tally on 127.0.0.1:${tallyPort}`));
    });
    req.on('error', (err) => {
      signal?.removeEventListener('abort', abort);
      reject(err);
    });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) {
      abort();
      return;
    }
    req.write(xmlBuffer);
    req.end();
  });
}

function resolveTargetTallyPort(req, urlObj) {
  const headerPort = req.headers['x-tally-port'];
  const queryPort = urlObj.searchParams.get('tallyPort');
  return parsePort(
    Array.isArray(headerPort) ? headerPort[0] : (headerPort ?? queryPort),
    DEFAULT_TALLY_PORT,
  );
}

function resolveTimeoutMs(req, urlObj) {
  const headerTimeout = req.headers['x-timeout-ms'];
  const queryTimeout = urlObj.searchParams.get('timeoutMs');
  return parseTimeoutMs(
    Array.isArray(headerTimeout) ? headerTimeout[0] : (headerTimeout ?? queryTimeout),
    DEFAULT_TIMEOUT_MS,
  );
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

  const urlObj = new URL(req.url || '/', `http://127.0.0.1:${BRIDGE_PORT}`);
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
      const companyMatches = xmlText.match(/<COMPANY\b[^>]*>/gi) ?? [];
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
      res.end(`<RESPONSE><STATUS>0</STATUS><ERROR>Cannot reach Tally on 127.0.0.1:${targetTallyPort}: ${msg}</ERROR></RESPONSE>`);
    }
    return;
  }

  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', async () => {
    const body = Buffer.concat(chunks);
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    try {
      const result = await forwardToTally(targetTallyPort, body, targetTimeoutMs, controller.signal);
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(result.statusCode, {
        'Content-Type': 'application/xml; charset=utf-8',
      });
      res.end(result.body);
    } catch (err) {
      if (res.destroyed || res.writableEnded) return;
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(502, { 'Content-Type': 'application/xml; charset=utf-8' });
      res.end(`<RESPONSE><STATUS>0</STATUS><ERROR>Cannot reach Tally on 127.0.0.1:${targetTallyPort}: ${msg}</ERROR></RESPONSE>`);
    }
  });
});

server.listen(BRIDGE_PORT, '127.0.0.1', () => {
  console.log(`LedgerBridge local bridge active on http://127.0.0.1:${BRIDGE_PORT} -> Tally http://127.0.0.1:${DEFAULT_TALLY_PORT}`);
});
