import { Menu, PanelLeftClose } from 'lucide-react';
import type { NavSection } from './Sidebar';

interface TopHeaderProps {
  activeSection: NavSection;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
}

const SECTION_LABELS: Record<NavSection, string> = {
  exporter: 'Connect & Export',
  audit: 'Audit Analytics',
  analysis: 'Tally Reports',
  history: 'Export History',
  settings: 'Settings',
  server: 'LAN Servers & Compatibility',
  columnar: 'Columnar Columns',
  xml: 'XML Inspector',
  about: 'About LedgerBridge',
};

export function TopHeader({
  activeSection,
  sidebarOpen,
  onToggleSidebar,
}: TopHeaderProps) {
  return (
    <header className="z-20 grid h-14 shrink-0 grid-cols-[40px_minmax(0,1fr)_40px] items-center border-b border-slate-200 bg-white px-4 transition-colors duration-200 dark:border-slate-800 dark:bg-slate-900 sm:px-6">
      <div className="flex items-center">
        <button
          type="button"
          data-sidebar-toggle="true"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={sidebarOpen}
          title={sidebarOpen ? 'Close side menu' : 'Open side menu'}
          className="rounded-md p-2 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          {sidebarOpen ? (
            <PanelLeftClose className="h-4 w-4 text-tiffany-600 dark:text-tiffany-400" />
          ) : (
            <Menu className="h-4 w-4" />
          )}
        </button>
      </div>

      <h1 className="truncate text-center font-display text-sm font-semibold tracking-tight text-tiffany-700 dark:text-tiffany-300 sm:text-base">
        {SECTION_LABELS[activeSection]}
      </h1>

      <div aria-hidden="true" />
    </header>
  );
}
