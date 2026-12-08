import { useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Activity, AlertCircle, Building2, Check, CheckCircle2, Copy, Download, FileCode2, Plus, ShieldCheck, Trash2, Upload } from 'lucide-react';
import type { BridgeHealthStatus, ImportProgressState, LocalServerSettings } from '../types/tally';
import type {
  DiscoveredCompanyRecord,
  EndpointTestResult,
  SavedEndpoint,
} from '../services/appBackendClient';
import {
  COMPATIBILITY_REGISTRY,
  COMPATIBILITY_REGISTRY_VERSION,
  type SupportStatus,
} from '../shared/compatibilityRegistry';
import { generateLocalBridgeScript, triggerFileDownload } from '../utils/exporters';
import { formatTallyDate } from '../utils/ledgerEngine';
import { SearchableSelect } from './SearchableSelect';

interface LocalServerViewProps {
  settings: LocalServerSettings;
  onUpdateSettings: (next: LocalServerSettings) => void;
  bridgeHealth: BridgeHealthStatus | null;
  isCheckingHealth: boolean;
  onCheckBridgeHealth: (overrideSettings?: LocalServerSettings) => void;
  onImportXmlFile: (xmlText: string, fileName: string) => void;
  onImportXmlBlob?: (file: File) => Promise<void>;
  importProgress?: ImportProgressState | null;
  importWarnings?: string[];
  endpoints?: SavedEndpoint[];
  discoveredCompanies?: DiscoveredCompanyRecord[];
  onSaveEndpoint?: (ep: {
    name: string;
    host: string;
    port: number;
    bridgePort?: number;
    isDefault?: boolean;
  }) => Promise<void>;
  onDeleteEndpoint?: (id: string) => Promise<void>;
  onTestEndpoint?: (id: string) => Promise<EndpointTestResult>;
}

const STATUS_BADGE: Record<SupportStatus, { label: string; cls: string }> = {
  verified_live: {
    label: 'Verified Live',
    cls: 'bg-tiffany-100 text-tiffany-900 dark:bg-tiffany-950 dark:text-tiffany-200',
  },
  partially_supported: {
    label: 'Partial / Heavy',
    cls: 'bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200',
  },
  fixture_only: {
    label: 'Fixture Only',
    cls: 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200',
  },
  untested: {
    label: 'Untested',
    cls: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
  },
  unsupported: {
    label: 'Unsupported',
    cls: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
  },
};

export function LocalServerView({
  settings,
  onUpdateSettings,
  bridgeHealth,
  isCheckingHealth,
  onCheckBridgeHealth,
  onImportXmlFile,
  onImportXmlBlob,
  importProgress = null,
  importWarnings = [],
  endpoints = [],
  discoveredCompanies = [],
  onSaveEndpoint,
  onDeleteEndpoint,
  onTestEndpoint,
}: LocalServerViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [newEpName, setNewEpName] = useState('');
  const [newEpHost, setNewEpHost] = useState('127.0.0.1');
  const [newEpPort, setNewEpPort] = useState('2004');
  const [epError, setEpError] = useState<string | null>(null);
  const [testingEndpointId, setTestingEndpointId] = useState<string | null>(null);
  const [lastEndpointTest, setLastEndpointTest] = useState<EndpointTestResult | null>(null);
  const [compatFilter, setCompatFilter] = useState<SupportStatus | 'all'>('all');

  const filteredCompatibility = useMemo(() => {
    if (compatFilter === 'all') return COMPATIBILITY_REGISTRY;
    return COMPATIBILITY_REGISTRY.filter((r) => r.supportStatus === compatFilter);
  }, [compatFilter]);

  const handleRunEndpointTest = async (ep: SavedEndpoint) => {
    const next = { ...settings, host: ep.host, tallyPort: ep.port };
    onUpdateSettings(next);
    if (!onTestEndpoint) {
      onCheckBridgeHealth(next);
      return;
    }
    setTestingEndpointId(ep.id);
    setEpError(null);
    try {
      const result = await onTestEndpoint(ep.id);
      setLastEndpointTest(result);
    } catch (err) {
      setEpError(err instanceof Error ? err.message : 'Endpoint test failed.');
    } finally {
      setTestingEndpointId(null);
    }
  };

  const handleCreateEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveEndpoint) return;
    setEpError(null);
    const portNum = Number(newEpPort);
    if (!newEpName.trim() || !newEpHost.trim() || !Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
      setEpError('Enter endpoint name, host, and valid port (1024–65535).');
      return;
    }
    try {
      await onSaveEndpoint({
        name: newEpName.trim(),
        host: newEpHost.trim(),
        port: portNum,
        bridgePort: settings.bridgePort,
      });
      setNewEpName('');
    } catch (err) {
      setEpError(err instanceof Error ? err.message : 'Failed to save endpoint.');
    }
  };

  const startCommand = `node tally-bridge.mjs --tally-port=${settings.tallyPort} --bridge-port=${settings.bridgePort}`;

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(startCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  const handleDownloadBridge = () => {
    const script = generateLocalBridgeScript(settings.tallyPort, settings.bridgePort);
    triggerFileDownload(script, 'tally-bridge.mjs', 'text/javascript;charset=utf-8');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (onImportXmlBlob) {
      setImportMessage(`Streaming ${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)...`);
      await onImportXmlBlob(file);
      setImportMessage(`Loaded ${file.name} into Ledger Exporter.`);
      return;
    }
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let text: string;
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
    } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
    } else {
      text = new TextDecoder('utf-8').decode(bytes);
    }
    onImportXmlFile(text, file.name);
    setImportMessage(`Loaded ${file.name} into Ledger Exporter.`);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="border-b border-slate-200 pb-4 dark:border-slate-800">
        <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
          Local Tally Bridge &amp; Desktop Setup Guide
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Hosted browser previews cannot call <code className="font-mono">localhost:{settings.tallyPort}</code>{' '}
          directly because TallyPrime and Tally.ERP 9 do not emit CORS or Private Network Access headers.
          Run the included local Node.js bridge on your Tally PC so LedgerBridge can list open companies
          and route all exports to the selected company.
        </p>
      </div>

      {/* Saved Tally Endpoints (SQLite) */}
      {onSaveEndpoint && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-100 pb-3 dark:border-slate-800">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Saved Tally Endpoints ({endpoints.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Add and select named local Tally HTTP/XML endpoints (persisted locally in SQLite).
            </p>
          </div>

          <div className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {endpoints.map((ep) => {
              const active = ep.port === settings.tallyPort && ep.host === settings.host;
              const isTesting = testingEndpointId === ep.id;
              return (
                <div key={ep.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{ep.name}</span>
                      <span className="font-mono text-slate-500">
                        {ep.host}:{ep.port}
                      </span>
                      {ep.isDefault && (
                        <span className="rounded bg-tiffany-100 px-1.5 py-0.5 text-[10px] font-medium text-tiffany-900 dark:bg-tiffany-950 dark:text-tiffany-200">
                          Default
                        </span>
                      )}
                      {ep.lastStatus && (
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                            ep.lastStatus === 'online'
                              ? 'bg-tiffany-100 text-tiffany-900 dark:bg-tiffany-950 dark:text-tiffany-200'
                              : 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                          }`}
                        >
                          {ep.lastStatus}
                          {ep.lastLatencyMs ? ` · ${ep.lastLatencyMs}ms` : ''}
                        </span>
                      )}
                    </div>
                    {ep.lastError && (
                      <div className="mt-0.5 text-[11px] text-red-600 dark:text-red-400">
                        {ep.lastError}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isTesting}
                      onClick={() => void handleRunEndpointTest(ep)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                        active
                          ? 'border-tiffany-500 bg-tiffany-400 font-semibold text-slate-950'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {isTesting ? 'Testing...' : active ? 'Active · Test & Discover' : 'Select & Discover'}
                    </button>
                    {onDeleteEndpoint && endpoints.length > 1 && (
                      <button
                        type="button"
                        onClick={() => void onDeleteEndpoint(ep.id)}
                        aria-label={`Delete endpoint ${ep.name}`}
                        className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {lastEndpointTest && (
            <div
              className={`mt-3 rounded-lg border px-3.5 py-2.5 text-xs ${
                lastEndpointTest.reachable
                  ? 'border-tiffany-300 bg-tiffany-50/70 text-slate-900 dark:border-tiffany-800 dark:bg-tiffany-950/40 dark:text-tiffany-100'
                  : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200'
              }`}
            >
              {lastEndpointTest.reachable
                ? `Connected in ${lastEndpointTest.latencyMs}ms — discovered ${lastEndpointTest.discoveredCompanies.length} open company record(s).`
                : lastEndpointTest.error}
            </div>
          )}

          {discoveredCompanies.length > 0 && (
            <div className="mt-4">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Building2 className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Discovered Companies ({discoveredCompanies.length} — disambiguated by endpoint + GUID)
              </div>
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                {discoveredCompanies.map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{c.name}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {c.endpointLabel || c.endpointId}
                        {c.guid ? ` · GUID ${c.guid.slice(0, 8)}...` : ''}
                        {c.companyNumber ? ` · #${c.companyNumber}` : ''}
                        {c.state ? ` · ${c.state}` : ''}
                      </div>
                    </div>
                    <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                      {formatTallyDate(c.fyStart)} to {formatTallyDate(c.fyEnd)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={(e) => void handleCreateEndpoint(e)} className="mt-3 grid gap-2 sm:grid-cols-12">
            <input
              type="text"
              placeholder="Endpoint label (e.g. Audit PC Tally)"
              value={newEpName}
              onChange={(e) => setNewEpName(e.target.value)}
              className="sm:col-span-5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              type="text"
              placeholder="127.0.0.1"
              value={newEpHost}
              onChange={(e) => setNewEpHost(e.target.value)}
              className="sm:col-span-3 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <input
              type="number"
              placeholder="2004"
              value={newEpPort}
              onChange={(e) => setNewEpPort(e.target.value)}
              className="sm:col-span-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <button
              type="submit"
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-tiffany-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-tiffany-300"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </form>
          {epError && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{epError}</p>}
        </section>
      )}

      {/* Optional Remote Browser Bridge (Collapsed by default so desktop users aren't cluttered) */}
      <details className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <summary className="cursor-pointer font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
          Advanced: Remote Browser Bridge &amp; Tally Port Setup Guide
        </summary>
        <div className="mt-4 space-y-5">
      <section className="rounded-xl border border-slate-200 bg-slate-50/50 p-5 dark:border-slate-800 dark:bg-slate-950/30">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5 dark:border-slate-800">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              1. Start the Local CORS Bridge (Primary Connection Path)
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Listens on <code className="font-mono">{settings.host}:{settings.bridgePort}</code> and forwards
              unified Tally XML v1 envelopes to <code className="font-mono">127.0.0.1:{settings.tallyPort}</code>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              disabled={isCheckingHealth}
              onClick={() => onCheckBridgeHealth(settings)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-tiffany-400 hover:bg-tiffany-50/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Activity className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
              {isCheckingHealth ? 'Checking...' : 'Check Bridge Health'}
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={handleDownloadBridge}
              className="inline-flex items-center gap-1.5 rounded-lg bg-tiffany-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-tiffany-300 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download tally-bridge.mjs
            </motion.button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <div>
            <label htmlFor="guide-host" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Bridge Host
            </label>
            <SearchableSelect
              id="guide-host"
              ariaLabel="Bridge Host"
              value={settings.host}
              onChange={(host) => onUpdateSettings({ ...settings, host })}
              searchPlaceholder="Search host..."
              className="mt-1"
              options={[
                { value: '127.0.0.1', label: '127.0.0.1' },
                { value: 'localhost', label: 'localhost' },
              ]}
            />
          </div>
          <div>
            <label htmlFor="guide-bridge-port" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Bridge Port (Default 9001)
            </label>
            <input
              id="guide-bridge-port"
              type="number"
              min={1024}
              max={65535}
              value={settings.bridgePort}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isInteger(v)) onUpdateSettings({ ...settings, bridgePort: v });
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="guide-tally-port" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Tally Port (Default 2004)
            </label>
            <input
              id="guide-tally-port"
              type="number"
              min={1024}
              max={65535}
              value={settings.tallyPort}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isInteger(v)) onUpdateSettings({ ...settings, tallyPort: v });
              }}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="guide-timeout" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Tally Timeout (Large Ledgers)
            </label>
            <SearchableSelect
              id="guide-timeout"
              ariaLabel="Tally Timeout"
              value={
                [60000, 120000, 180000, 300000, 600000].includes(settings.timeoutMs)
                  ? String(settings.timeoutMs)
                  : 'custom'
              }
              onChange={(v) => {
                if (v === 'custom') {
                  if ([60000, 120000, 180000, 300000, 600000].includes(settings.timeoutMs)) {
                    onUpdateSettings({ ...settings, timeoutMs: 450000 });
                  }
                  return;
                }
                onUpdateSettings({ ...settings, timeoutMs: Number(v) });
              }}
              searchPlaceholder="Search wait limit..."
              className="mt-1"
              options={[
                { value: '60000', label: '60 seconds' },
                { value: '120000', label: '120 seconds (Default)' },
                { value: '180000', label: '180 seconds (Large Co.)' },
                { value: '300000', label: '300 seconds (Full DayBook)' },
                { value: '600000', label: '600 seconds (10 min)' },
                { value: 'custom', label: 'Custom (seconds)...' },
              ]}
            />
            {![60000, 120000, 180000, 300000, 600000].includes(settings.timeoutMs) && (
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="number"
                  aria-label="Custom Bridge Tally Timeout Seconds"
                  min={10}
                  max={1800}
                  step={15}
                  value={Math.round(settings.timeoutMs / 1000)}
                  onChange={(e) => {
                    const sec = Math.min(1800, Math.max(10, Number(e.target.value) || 120));
                    onUpdateSettings({ ...settings, timeoutMs: sec * 1000 });
                  }}
                  className="h-8 w-28 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">seconds (10–1800s)</span>
              </div>
            )}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950 px-3.5 py-3 font-mono text-xs text-tiffany-300">
          <code className="overflow-x-auto whitespace-nowrap">{startCommand}</code>
          <button
            type="button"
            onClick={handleCopyCommand}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-tiffany-400"
          >
            {copiedCmd ? <Check className="h-3 w-3 text-amber-400" /> : <Copy className="h-3 w-3" />}
            {copiedCmd ? 'Copied' : 'Copy'}
          </button>
        </div>

        {bridgeHealth && (
          <div
            role="status"
            className={`mt-4 flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
              bridgeHealth.bridgeReachable && bridgeHealth.tallyReachable
                ? 'border-tiffany-300 bg-tiffany-50/70 text-slate-900 dark:border-tiffany-800 dark:bg-tiffany-950/40 dark:text-tiffany-100'
                : 'border-amber-200 bg-amber-50/70 text-slate-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100'
            }`}
          >
            {bridgeHealth.bridgeReachable && bridgeHealth.tallyReachable ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-tiffany-700 dark:text-tiffany-300" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            )}
            <span>{bridgeHealth.message}</span>
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="font-display text-sm font-semibold text-tiffany-700 dark:text-tiffany-300">
            2a. TallyPrime — Enable Local Server (F1)
          </h3>
          <ol className="mt-4 space-y-3 text-xs text-slate-700 dark:text-slate-300">
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">01.</span>
              <span>
                Open your company (or multiple companies) in <strong>TallyPrime</strong> and press{' '}
                <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-800">
                  F1
                </kbd>{' '}
                (Help) &rarr; <strong>Settings</strong> &rarr; <strong>Connectivity</strong>.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">02.</span>
              <span>
                Open <strong>Client/Server Configuration</strong> and set{' '}
                <strong>TallyPrime acts as</strong> to <strong>Both</strong> (or Server).
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">03.</span>
              <span>
                Set <strong>Enable ODBC</strong> to <strong>Yes</strong> and confirm{' '}
                <strong>Port</strong> matches <span className="font-mono">{settings.tallyPort}</span>. Press{' '}
                <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-800">
                  Ctrl+A
                </kbd>{' '}
                and restart TallyPrime.
              </span>
            </li>
          </ol>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="font-display text-sm font-semibold text-amber-700 dark:text-amber-400">
            2b. Tally.ERP 9 — Enable Local Server (F12)
          </h3>
          <ol className="mt-4 space-y-3 text-xs text-slate-700 dark:text-slate-300">
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-tiffany-700 dark:text-tiffany-300">01.</span>
              <span>
                Open your company (or multiple companies) in <strong>Tally.ERP 9</strong> and press{' '}
                <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-800">
                  F12
                </kbd>{' '}
                (Configure) &rarr; <strong>Advanced Configuration</strong>.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-tiffany-700 dark:text-tiffany-300">02.</span>
              <span>
                Under <strong>Client/Server Configuration</strong>, set{' '}
                <strong>Tally is acting as</strong> to <strong>Both</strong> (or Server).
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="font-mono font-semibold text-tiffany-700 dark:text-tiffany-300">03.</span>
              <span>
                Set <strong>Enable ODBC Server</strong> to <strong>Yes</strong> and set{' '}
                <strong>Port</strong> to <span className="font-mono">{settings.tallyPort}</span>. Save and
                restart Tally.ERP 9.
              </span>
            </li>
          </ol>
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-[260px] flex-1 items-start gap-3">
            <FileCode2 className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                3. Offline Tally XML Import (Fallback)
              </h3>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                Export Daybook or Ledger Vouchers in XML format from TallyPrime or Tally.ERP 9 and
                upload the <code className="font-mono">.xml</code> file here to generate flat Normal
                and Columnar Excel/CSV exports without running the bridge.
              </p>
              {importMessage && !importProgress?.active && (
                <p className="mt-1.5 text-xs font-medium text-tiffany-700 dark:text-amber-400">
                  {importMessage}
                </p>
              )}
              {importProgress?.active && (
                <div className="mt-2.5 space-y-1.5 rounded-lg border border-tiffany-200 bg-tiffany-50/70 p-2.5 dark:border-tiffany-800 dark:bg-tiffany-950/40">
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-900 dark:text-tiffany-100">
                    <span>{importProgress.stage}</span>
                    <span className="font-mono tabular-nums text-tiffany-700 dark:text-tiffany-300">
                      {importProgress.percent !== null ? `${importProgress.percent}%` : `${importProgress.elapsedSec ?? 0}s`}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={importProgress.percent ?? undefined}
                    className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
                  >
                    <div
                      className={`h-full rounded-full bg-tiffany-500 transition-all duration-200 ${
                        importProgress.percent === null ? 'w-1/2 animate-pulse' : ''
                      }`}
                      style={importProgress.percent !== null ? { width: `${Math.max(4, Math.min(100, importProgress.percent))}%` } : undefined}
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">{importProgress.detail}</p>
                </div>
              )}
              {importWarnings.length > 0 && (
                <div className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <div className="font-semibold">Import warnings ({importWarnings.length})</div>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px]">
                    {importWarnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xml,text/xml,application/xml"
              onChange={handleFileChange}
              className="hidden"
              aria-label="Upload Tally XML file"
            />
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:border-tiffany-400 hover:bg-tiffany-50/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5 text-tiffany-600 dark:text-tiffany-400" />
              Import Tally XML
            </motion.button>
          </div>
        </div>
      </section>
        </div>
      </details>

      {/* Empirical Tally Compatibility Registry */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-tiffany-600 dark:text-tiffany-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Empirical Tally Compatibility Registry (v{COMPATIBILITY_REGISTRY_VERSION})
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Verified requests, confirmed fields, untested modules, and explicitly unsupported Tally UI reports.
            </p>
          </div>
          <SearchableSelect
            ariaLabel="Filter compatibility status"
            value={compatFilter}
            onChange={(v) => setCompatFilter(v as SupportStatus | 'all')}
            searchPlaceholder="Filter status..."
            menuAlign="right"
            className="w-52"
            options={[
              { value: 'all', label: `All Modules (${COMPATIBILITY_REGISTRY.length})` },
              { value: 'verified_live', label: 'Verified Live' },
              { value: 'partially_supported', label: 'Partial / Heavy' },
              { value: 'untested', label: 'Untested' },
              { value: 'unsupported', label: 'Unsupported' },
            ]}
          />
        </div>

        <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
          {filteredCompatibility.map((rec) => {
            const badge = STATUS_BADGE[rec.supportStatus];
            return (
              <div key={rec.moduleId} className="py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {rec.moduleName}
                    <span className="ml-2 font-mono text-[11px] font-normal text-slate-500">
                      {rec.requestType}: {rec.requestIdOrReport}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">{rec.lastVerified}</span>
                  </div>
                </div>
                <p className="mt-1 text-slate-600 dark:text-slate-300">{rec.caveats}</p>
                {rec.confirmedFields.length > 0 && (
                  <div className="mt-1 font-mono text-[11px] text-slate-500">
                    Confirmed: {rec.confirmedFields.slice(0, 8).join(', ')}
                    {rec.confirmedFields.length > 8 ? ` (+${rec.confirmedFields.length - 8} more)` : ''}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
