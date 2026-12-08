import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  BarChart3,
  Code2,
  Columns3,
  FileSpreadsheet,
  History,
  Info,
  Server,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { BridgeHealthStatus, LocalServerSettings } from '../types/tally';

export type NavSection =
  | 'exporter'
  | 'audit'
  | 'analysis'
  | 'history'
  | 'settings'
  | 'server'
  | 'columnar'
  | 'xml'
  | 'about';

interface SidebarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  serverSettings: LocalServerSettings;
  bridgeHealth: BridgeHealthStatus | null;
  isConnected: boolean;
  activeCompanyName: string;
  openCompanyCount: number;
  sidebarOpen: boolean;
  onClose: () => void;
}

const PRIMARY_NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  description: string;
  icon: typeof FileSpreadsheet;
}> = [
  {
    id: 'exporter',
    label: 'Connect & Export',
    description: 'Auto-detect Tally, sync & Excel',
    icon: FileSpreadsheet,
  },
  {
    id: 'audit',
    label: 'Audit Analytics',
    description: 'Cash, MSME FIFO & gaps',
    icon: ShieldAlert,
  },
  {
    id: 'analysis',
    label: 'Tally Reports',
    description: 'Trial Bal, P&L, Daybook & GST',
    icon: BarChart3,
  },
  {
    id: 'history',
    label: 'Export History',
    description: 'Past Excel & CSV exports',
    icon: History,
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Data folder & preferences',
    icon: Settings,
  },
];

const TOOL_NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  description: string;
  icon: typeof FileSpreadsheet;
}> = [
  {
    id: 'columnar',
    label: 'Columnar Columns',
    description: 'F8 report column layout',
    icon: Columns3,
  },
  {
    id: 'server',
    label: 'LAN Servers & Compatibility',
    description: 'Custom LAN IPs & Tally status',
    icon: Server,
  },
  {
    id: 'xml',
    label: 'XML Inspector',
    description: 'Request & response logs',
    icon: Code2,
  },
  {
    id: 'about',
    label: 'About',
    description: 'Developer details & app info',
    icon: Info,
  },
];

export function Sidebar({
  activeSection,
  onSelectSection,
  serverSettings,
  bridgeHealth,
  isConnected,
  activeCompanyName,
  openCompanyCount,
  sidebarOpen,
  onClose,
}: SidebarProps) {
  // Keep the open menu dismissible with Escape without closing it on workspace clicks.
  useEffect(() => {
    if (!sidebarOpen) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('keydown', handleEscape);
    };
  }, [sidebarOpen, onClose]);

  const linkLabel = isConnected
    ? 'Loaded'
    : bridgeHealth?.bridgeReachable && bridgeHealth?.tallyReachable
      ? 'Tally Ready'
      : bridgeHealth?.bridgeReachable
        ? 'Bridge Only'
        : 'Bridge Standby';

  const navContent = (
    <div className="flex h-full w-64 flex-col bg-slate-950 text-slate-200 dark:bg-[#060c14]">
      <div className="flex h-14 items-center justify-between border-b border-slate-800/80 px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src="/logo.jpg"
            alt="LedgerBridge logo"
            className="h-8 w-8 shrink-0 rounded-lg bg-black object-contain ring-1 ring-tiffany-500/40"
          />
          <span className="truncate font-display text-sm font-semibold tracking-tight whitespace-nowrap">
            <span className="text-tiffany-300">Ledger</span>
            <span className="text-slate-100">Bridge</span>
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close side menu"
          aria-label="Close navigation menu"
          className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="Main workspace navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-3">
        {PRIMARY_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={item.description}
              onClick={() => onSelectSection(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                isActive
                  ? 'text-white'
                  : 'text-slate-300 hover:bg-slate-900 hover:text-white'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="sidebar-active-bg"
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                  className="absolute inset-0 rounded-lg bg-tiffany-950/90 ring-1 ring-tiffany-500/45"
                />
              )}
              <Icon
                className={`relative z-10 h-4 w-4 shrink-0 transition-colors ${
                  isActive ? 'text-tiffany-300' : 'text-slate-400'
                }`}
              />
              <span className="relative z-10 truncate text-xs font-medium">{item.label}</span>
            </button>
          );
        })}

        <div className="pt-4 pb-1 px-2 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
          Utilities
        </div>
        {TOOL_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={item.description}
              onClick={() => onSelectSection(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                isActive
                  ? 'text-white'
                  : 'text-slate-300 hover:bg-slate-900 hover:text-white'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="sidebar-active-bg"
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                  className="absolute inset-0 rounded-lg bg-tiffany-950/90 ring-1 ring-tiffany-500/45"
                />
              )}
              <Icon
                className={`relative z-10 h-4 w-4 shrink-0 transition-colors ${
                  isActive ? 'text-tiffany-300' : 'text-slate-400'
                }`}
              />
              <span className="relative z-10 truncate text-xs font-medium">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-800/80 px-4 py-4 text-xs">
        <div className="flex items-center justify-between text-slate-400">
          <span>Tally Status</span>
          <span
            className={
              isConnected || (bridgeHealth?.bridgeReachable && bridgeHealth?.tallyReachable)
                ? 'font-medium text-amber-400'
                : 'font-medium text-tiffany-300'
            }
          >
            {linkLabel}
          </span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-slate-400">
          <span>Active Server</span>
          <span className="tabular-nums text-tiffany-300">
            {serverSettings.host}:{serverSettings.tallyPort}
          </span>
        </div>
        {activeCompanyName && (
          <div className="mt-3 border-t border-slate-800/80 pt-3">
            <div className="flex items-center justify-between text-slate-400">
              <span>Active Company</span>
              {openCompanyCount > 1 && (
                <span className="tabular-nums text-[11px] text-tiffany-300">
                  {openCompanyCount} open
                </span>
              )}
            </div>
            <div className="mt-0.5 truncate font-medium text-amber-200" title={activeCompanyName}>
              {activeCompanyName}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      <aside
        aria-hidden={!sidebarOpen}
        className={`hidden h-full shrink-0 overflow-hidden transition-all duration-200 ease-out lg:block ${
          sidebarOpen
            ? 'w-64 border-r border-slate-200 opacity-100 dark:border-slate-800'
            : 'pointer-events-none w-0 border-r-0 opacity-0'
        }`}
      >
        {navContent}
      </aside>

      <AnimatePresence>
        {sidebarOpen && (
          <div
            className="fixed inset-0 z-40 flex lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-slate-950/60"
              aria-hidden="true"
            />
            <motion.div
              initial={{ x: -260 }}
              animate={{ x: 0 }}
              exit={{ x: -260 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="relative z-50 w-64 max-w-[80vw] shadow-xl"
            >
              {navContent}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
