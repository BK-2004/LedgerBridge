import { useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import { formatTallyDate } from '../utils/ledgerEngine';

interface DdMmYyyyDateInputProps {
  id?: string;
  ariaLabel?: string;
  value: string; // ISO YYYY-MM-DD
  onChange: (isoDate: string) => void;
  className?: string;
}

function parseDdMmYyyyToIso(raw: string): string | null {
  const m = raw.trim().match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (!m) return null;
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  const yyyy = Number(m[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yyyy < 1900 || yyyy > 2200) {
    return null;
  }
  const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (
    dt.getUTCFullYear() !== yyyy ||
    dt.getUTCMonth() !== mm - 1 ||
    dt.getUTCDate() !== dd
  ) {
    return null;
  }
  return `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

export function DdMmYyyyDateInput({
  id,
  ariaLabel,
  value,
  onChange,
  className = '',
}: DdMmYyyyDateInputProps) {
  const [draft, setDraft] = useState(() => (value ? formatTallyDate(value) : ''));
  const pickerRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(value ? formatTallyDate(value) : '');
  }, [value]);

  const handleTextChange = (next: string) => {
    setDraft(next);
    const parsed = parseDdMmYyyyToIso(next);
    if (parsed) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    const parsed = parseDdMmYyyyToIso(draft);
    if (parsed) {
      if (parsed !== value) onChange(parsed);
      setDraft(formatTallyDate(parsed));
    } else {
      setDraft(value ? formatTallyDate(value) : '');
    }
  };

  const openPicker = () => {
    const el = pickerRef.current;
    if (!el) return;
    if (typeof (el as HTMLInputElement & { showPicker?: () => void }).showPicker === 'function') {
      try {
        (el as HTMLInputElement & { showPicker: () => void }).showPicker();
        return;
      } catch {
        // Fallback below
      }
    }
    el.focus();
    el.click();
  };

  return (
    <div className={`relative flex items-center ${className}`}>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        placeholder="dd-mm-yyyy"
        value={draft}
        onChange={(e) => handleTextChange(e.target.value)}
        onBlur={handleBlur}
        className="h-9 w-full rounded-lg border border-slate-300 bg-white pr-8 pl-2.5 font-mono text-xs tabular-nums text-slate-900 focus:border-tiffany-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
      />
      <button
        type="button"
        onClick={openPicker}
        title="Pick date from calendar"
        aria-label={`Open calendar picker for ${ariaLabel || 'date'}`}
        className="absolute right-1.5 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-tiffany-600 dark:hover:bg-slate-700 dark:hover:text-tiffany-400"
      >
        <Calendar className="h-3.5 w-3.5" />
      </button>
      <input
        ref={pickerRef}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        onChange={(e) => {
          if (e.target.value) onChange(e.target.value);
        }}
        className="pointer-events-none absolute right-0 bottom-0 h-0 w-0 opacity-0"
      />
    </div>
  );
}
