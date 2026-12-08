import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { XmlExchangeLog } from '../types/tally';
import { triggerFileDownload } from '../utils/exporters';

interface XmlInspectorViewProps {
  logs: XmlExchangeLog[];
}

export function XmlInspectorView({ logs }: XmlInspectorViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activeLog = logs.find((l) => l.id === selectedId) ?? logs[0] ?? null;

  const handleCopy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Clipboard API may be unavailable in restricted frames
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
          Tally XML Request &amp; Response Inspector
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Inspect the exact unified Tally XML v1 Collection envelopes routed through your local
          bridge to the selected Tally company.
        </p>
      </div>

      {logs.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            No XML exchanges recorded yet
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Click Connect on the Ledger Exporter page to inspect outbound XML v1 envelopes sent
            through your local Tally bridge.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:text-slate-300">
              Recent XML Envelopes ({logs.length})
            </div>
            <div className="max-h-[540px] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
              {logs.map((log) => {
                const isSelected = activeLog?.id === log.id;
                return (
                  <button
                    key={log.id}
                    type="button"
                    onClick={() => setSelectedId(log.id)}
                    className={`w-full px-4 py-3 text-left transition-colors ${
                      isSelected
                        ? 'bg-tiffany-50/80 dark:bg-tiffany-950/50'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {log.operation}
                      </span>
                      <span
                        className={`text-[11px] font-medium ${
                          log.status === 'ok'
                            ? 'text-tiffany-700 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {log.status === 'ok' ? 'OK' : 'Err'}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-mono">Tally :{log.tallyPort}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{log.durationMs}ms</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{log.timestamp}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {activeLog && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Outbound Request XML (Unified Tally XML v1)
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      POST {activeLog.endpoint} &rarr; Tally 127.0.0.1:{activeLog.tallyPort}
                      {activeLog.companyName ? ` · Company: ${activeLog.companyName}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopy(activeLog.requestXml, 'req')}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {copiedKey === 'req' ? (
                        <Check className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedKey === 'req' ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(activeLog.requestXml, 'tally-request.xml', 'application/xml')
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </button>
                  </div>
                </div>
                <pre className="max-h-64 overflow-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed text-tiffany-100">
                  {activeLog.requestXml}
                </pre>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Inbound Response XML
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeLog.responseXmlTruncated
                        ? `${activeLog.responseXml.length.toLocaleString()} characters shown; ${activeLog.responseXmlOriginalLength?.toLocaleString()} total (middle omitted to limit memory)`
                        : `${activeLog.responseXml.length.toLocaleString()} characters`}
                      {' · '}{activeLog.durationMs}ms
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopy(activeLog.responseXml, 'res')}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      {copiedKey === 'res' ? (
                        <Check className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedKey === 'res' ? 'Copied' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(activeLog.responseXml, 'tally-response.xml', 'application/xml')
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download
                    </button>
                  </div>
                </div>
                <pre className="max-h-80 overflow-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed text-amber-100">
                  {activeLog.responseXml}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
