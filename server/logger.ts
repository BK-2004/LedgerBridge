import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  category: string;
  message: string;
  meta?: Record<string, unknown>;
}

const SENSITIVE_KEY_RE = /(password|passwd|secret|token|api[-_]?key|auth|cookie|credential)/i;
const SENSITIVE_TEXT_PATTERNS: Array<[RegExp, string]> = [
  [/<ENVELOPE[\s\S]*?<\/ENVELOPE>/gi, '<ENVELOPE>[REDACTED_XML_PAYLOAD]</ENVELOPE>'],
  [/<VOUCHER[\s\S]*?<\/VOUCHER>/gi, '<VOUCHER>[REDACTED_VOUCHER]</VOUCHER>'],
  [/<LEDGER[\s\S]*?<\/LEDGER>/gi, '<LEDGER>[REDACTED_LEDGER]</LEDGER>'],
  [/<AMOUNT[^>]*>[\s\S]*?<\/AMOUNT>/gi, '<AMOUNT>[REDACTED]</AMOUNT>'],
  [/<NARRATION[^>]*>[\s\S]*?<\/NARRATION>/gi, '<NARRATION>[REDACTED]</NARRATION>'],
  [/<PARTYGSTIN[^>]*>[\s\S]*?<\/PARTYGSTIN>/gi, '<PARTYGSTIN>[REDACTED]</PARTYGSTIN>'],
  [/\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g, '[REDACTED_GSTIN]'],
  [/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, '[REDACTED_PAN]'],
  [/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]'],
];

export function redactString(input: string): string {
  let out = input;
  for (const [pattern, replacement] of SENSITIVE_TEXT_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return '[TRUNCATED]';
  if (typeof value === 'string') return redactString(value);
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = redactValue(v, depth + 1);
      }
    }
    return clean;
  }
  return String(value);
}

export class LocalLogger {
  private logFile: string;
  private ring: StructuredLogEntry[] = [];
  private readonly maxRing = 200;

  constructor(logsDir: string) {
    fs.mkdirSync(logsDir, { recursive: true });
    this.logFile = path.join(logsDir, 'tdis.log.jsonl');
  }

  setLogsDir(logsDir: string): void {
    fs.mkdirSync(logsDir, { recursive: true });
    this.logFile = path.join(logsDir, 'tdis.log.jsonl');
  }

  log(level: LogLevel, category: string, message: string, meta?: Record<string, unknown>): void {
    const entry: StructuredLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      category,
      message: redactString(message),
      meta: meta ? (redactValue(meta) as Record<string, unknown>) : undefined,
    };
    this.ring.unshift(entry);
    if (this.ring.length > this.maxRing) {
      this.ring.length = this.maxRing;
    }
    try {
      fs.appendFileSync(this.logFile, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {
      // Never crash app on disk log append error
    }
  }

  info(category: string, message: string, meta?: Record<string, unknown>): void {
    this.log('info', category, message, meta);
  }

  warn(category: string, message: string, meta?: Record<string, unknown>): void {
    this.log('warn', category, message, meta);
  }

  error(category: string, message: string, meta?: Record<string, unknown>): void {
    this.log('error', category, message, meta);
  }

  getRecent(limit = 100): StructuredLogEntry[] {
    if (this.ring.length >= limit) {
      return this.ring.slice(0, limit);
    }
    const diskEntries = this.readPersisted(limit);
    if (diskEntries.length > this.ring.length) {
      return diskEntries.slice(0, limit);
    }
    return this.ring.slice(0, limit);
  }

  readPersisted(limit = 250): StructuredLogEntry[] {
    try {
      if (!fs.existsSync(this.logFile)) return [...this.ring];
      const raw = fs.readFileSync(this.logFile, 'utf8');
      const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const out: StructuredLogEntry[] = [];
      for (let i = lines.length - 1; i >= 0 && out.length < limit; i -= 1) {
        try {
          const parsed = JSON.parse(lines[i]) as StructuredLogEntry;
          if (parsed && parsed.timestamp && parsed.level && parsed.message) {
            out.push(parsed);
          }
        } catch {
          // Ignore malformed log lines
        }
      }
      return out;
    } catch {
      return [...this.ring];
    }
  }

  getLogFilePath(): string {
    return this.logFile;
  }

  buildDiagnosticReport(extra: Record<string, unknown>): Record<string, unknown> {
    return {
      generatedAt: new Date().toISOString(),
      redactionPolicy: 'Credentials, XML payloads, GSTINs, PANs, narrations, and amounts redacted',
      runtime: {
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        cpus: os.cpus().length,
        totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
        freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
      },
      application: redactValue(extra),
      recentLogs: this.getRecent(50),
    };
  }
}
