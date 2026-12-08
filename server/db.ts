import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export interface AppSettingsRecord {
  dataDir: string;
  retainRawPayloads: boolean;
  rawRetentionDays: number;
  concurrency: number;
  defaultTimeoutMs: number;
  redactDiagnostics: boolean;
  enableSimulatorFallback: boolean;
}

export interface EndpointRecord {
  id: string;
  name: string;
  host: string;
  port: number;
  bridgePort: number;
  enabled: boolean;
  isDefault: boolean;
  lastCheckedAt: string | null;
  lastStatus: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_tdis_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS endpoints (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        bridge_port INTEGER NOT NULL DEFAULT 9001,
        enabled INTEGER NOT NULL DEFAULT 1,
        is_default INTEGER NOT NULL DEFAULT 0,
        last_checked_at TEXT,
        last_status TEXT,
        last_latency_ms INTEGER,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS companies (
        id TEXT PRIMARY KEY,
        endpoint_id TEXT,
        name TEXT NOT NULL,
        remote_guid TEXT,
        gstin TEXT,
        state TEXT,
        fy_start TEXT,
        fy_end TEXT,
        books_from TEXT,
        email TEXT,
        phone TEXT,
        cin TEXT,
        metadata_json TEXT,
        last_synced_at TEXT,
        FOREIGN KEY(endpoint_id) REFERENCES endpoints(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS extraction_jobs (
        id TEXT PRIMARY KEY,
        endpoint_id TEXT,
        company_id TEXT,
        company_name TEXT NOT NULL,
        period_from TEXT NOT NULL,
        period_to TEXT NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        total_records INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        summary_json TEXT
      );

      CREATE TABLE IF NOT EXISTS job_modules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL,
        module_name TEXT NOT NULL,
        status TEXT NOT NULL,
        record_count INTEGER NOT NULL DEFAULT 0,
        checkpoint TEXT,
        started_at TEXT,
        finished_at TEXT,
        error_message TEXT,
        FOREIGN KEY(job_id) REFERENCES extraction_jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS quarantine_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT,
        company_name TEXT,
        module_name TEXT NOT NULL,
        reason TEXT NOT NULL,
        raw_snippet TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ledgers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_key TEXT NOT NULL,
        name TEXT NOT NULL,
        parent_group TEXT NOT NULL,
        opening_paise INTEGER NOT NULL DEFAULT 0,
        closing_paise INTEGER,
        gstin TEXT,
        reg_type TEXT,
        state TEXT,
        pan TEXT,
        source_job_id TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(company_key, name)
      );

      CREATE TABLE IF NOT EXISTS vouchers (
        id TEXT PRIMARY KEY,
        company_key TEXT NOT NULL,
        master_id TEXT,
        voucher_date TEXT NOT NULL,
        voucher_type TEXT NOT NULL,
        voucher_number TEXT NOT NULL,
        reference_number TEXT,
        reference_date TEXT,
        party_ledger_name TEXT,
        party_gstin TEXT,
        state_name TEXT,
        narration TEXT,
        source_job_id TEXT,
        extracted_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS voucher_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        voucher_id TEXT NOT NULL,
        line_number INTEGER NOT NULL,
        ledger_name TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        cost_centre TEXT,
        FOREIGN KEY(voucher_id) REFERENCES vouchers(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS control_totals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL,
        module_name TEXT NOT NULL,
        scope_label TEXT NOT NULL,
        expected_count INTEGER,
        actual_count INTEGER NOT NULL,
        debit_paise INTEGER NOT NULL DEFAULT 0,
        credit_paise INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        details_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY(job_id) REFERENCES extraction_jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS analytics_rules (
        rule_id TEXT NOT NULL,
        version TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        severity TEXT NOT NULL,
        limitations TEXT NOT NULL,
        PRIMARY KEY(rule_id, version)
      );

      CREATE TABLE IF NOT EXISTS findings (
        id TEXT PRIMARY KEY,
        company_key TEXT NOT NULL,
        rule_id TEXT NOT NULL,
        rule_version TEXT NOT NULL,
        job_id TEXT,
        severity TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new',
        title TEXT NOT NULL,
        rationale TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS finding_reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        finding_id TEXT NOT NULL,
        reviewer TEXT NOT NULL,
        previous_status TEXT,
        new_status TEXT NOT NULL,
        note TEXT,
        changed_at TEXT NOT NULL,
        FOREIGN KEY(finding_id) REFERENCES findings(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS custom_reports (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 1,
        dataset TEXT NOT NULL,
        definition_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS export_history (
        id TEXT PRIMARY KEY,
        job_id TEXT,
        company_name TEXT NOT NULL,
        period_from TEXT NOT NULL,
        period_to TEXT NOT NULL,
        format TEXT NOT NULL,
        scope_label TEXT NOT NULL,
        row_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        file_path TEXT,
        manifest_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ledgers_company ON ledgers(company_key, name);
      CREATE INDEX IF NOT EXISTS idx_vouchers_company_date ON vouchers(company_key, voucher_date);
      CREATE INDEX IF NOT EXISTS idx_entries_voucher ON voucher_entries(voucher_id);
      CREATE INDEX IF NOT EXISTS idx_entries_ledger ON voucher_entries(ledger_name);
      CREATE INDEX IF NOT EXISTS idx_jobs_started ON extraction_jobs(started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_job_modules_job ON job_modules(job_id);
      CREATE INDEX IF NOT EXISTS idx_findings_company_rule ON findings(company_key, rule_id);
      CREATE INDEX IF NOT EXISTS idx_reviews_finding ON finding_reviews(finding_id);
      CREATE INDEX IF NOT EXISTS idx_exports_created ON export_history(created_at DESC);
    `,
  },
];

export class AppDatabase {
  public readonly db: DatabaseSync;
  public readonly dbFile: string;

  constructor(dbFile: string, defaultDataDir: string) {
    this.dbFile = dbFile;
    fs.mkdirSync(path.dirname(dbFile), { recursive: true });
    this.db = new DatabaseSync(dbFile);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.runMigrations();
    this.ensureDefaults(defaultDataDir);
  }

  private runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.db
      .prepare('SELECT version FROM schema_migrations')
      .all() as Array<{ version: number }>;
    const appliedSet = new Set(appliedRows.map((r) => r.version));

    for (const migration of MIGRATIONS) {
      if (appliedSet.has(migration.version)) continue;
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(migration.sql);
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, new Date().toISOString());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  private ensureDefaults(defaultDataDir: string): void {
    const now = new Date().toISOString();
    const endpointCount = (
      this.db.prepare('SELECT COUNT(*) AS cnt FROM endpoints').get() as { cnt: number }
    ).cnt;

    if (endpointCount === 0) {
      this.db
        .prepare(
          `INSERT INTO endpoints (id, name, host, port, bridge_port, enabled, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('ep-local-2004', 'Local TallyPrime (Port 2004)', '127.0.0.1', 2004, 9001, 1, 1, now, now);
    }

    const existingSettings = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('preferences') as { value_json: string } | undefined;

    if (!existingSettings) {
      const defaults: AppSettingsRecord = {
        dataDir: defaultDataDir,
        retainRawPayloads: false,
        rawRetentionDays: 7,
        concurrency: 1,
        defaultTimeoutMs: 120000,
        redactDiagnostics: true,
        enableSimulatorFallback: false,
      };
      this.db
        .prepare('INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)')
        .run('preferences', JSON.stringify(defaults), now);
    }
  }

  getSchemaVersion(): number {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(version), 0) AS ver FROM schema_migrations')
      .get() as { ver: number };
    return row.ver;
  }

  getSettings(fallbackDataDir: string): AppSettingsRecord {
    const row = this.db
      .prepare('SELECT value_json FROM app_settings WHERE key = ?')
      .get('preferences') as { value_json: string } | undefined;
    if (!row) {
      return {
        dataDir: fallbackDataDir,
        retainRawPayloads: false,
        rawRetentionDays: 7,
        concurrency: 1,
        defaultTimeoutMs: 120000,
        redactDiagnostics: true,
        enableSimulatorFallback: false,
      };
    }
    const parsed = JSON.parse(row.value_json) as Partial<AppSettingsRecord>;
    return {
      dataDir: parsed.dataDir || fallbackDataDir,
      retainRawPayloads: Boolean(parsed.retainRawPayloads),
      rawRetentionDays: Number(parsed.rawRetentionDays) || 7,
      concurrency: Math.min(4, Math.max(1, Number(parsed.concurrency) || 1)),
      defaultTimeoutMs: Math.min(1800000, Math.max(10000, Number(parsed.defaultTimeoutMs) || 120000)),
      redactDiagnostics: parsed.redactDiagnostics !== false,
      enableSimulatorFallback: Boolean(parsed.enableSimulatorFallback),
    };
  }

  saveSettings(next: AppSettingsRecord): AppSettingsRecord {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      )
      .run('preferences', JSON.stringify(next), new Date().toISOString());
    return next;
  }

  listEndpoints(): EndpointRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, host, port, bridge_port, enabled, is_default, last_checked_at, last_status, last_latency_ms, last_error, created_at, updated_at
         FROM endpoints ORDER BY is_default DESC, name ASC`,
      )
      .all() as Array<{
      id: string;
      name: string;
      host: string;
      port: number;
      bridge_port: number;
      enabled: number;
      is_default: number;
      last_checked_at: string | null;
      last_status: string | null;
      last_latency_ms: number | null;
      last_error: string | null;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      host: r.host,
      port: r.port,
      bridgePort: r.bridge_port,
      enabled: Boolean(r.enabled),
      isDefault: Boolean(r.is_default),
      lastCheckedAt: r.last_checked_at,
      lastStatus: r.last_status,
      lastLatencyMs: r.last_latency_ms,
      lastError: r.last_error,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  upsertEndpoint(input: {
    id?: string;
    name: string;
    host: string;
    port: number;
    bridgePort?: number;
    enabled?: boolean;
    isDefault?: boolean;
  }): EndpointRecord {
    const now = new Date().toISOString();
    const id = input.id?.trim() || `ep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const bridgePort = input.bridgePort ?? 9001;
    const enabled = input.enabled !== false ? 1 : 0;
    const isDefault = input.isDefault ? 1 : 0;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      if (isDefault) {
        this.db.exec('UPDATE endpoints SET is_default = 0;');
      }
      this.db
        .prepare(
          `INSERT INTO endpoints (id, name, host, port, bridge_port, enabled, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             host = excluded.host,
             port = excluded.port,
             bridge_port = excluded.bridge_port,
             enabled = excluded.enabled,
             is_default = excluded.is_default,
             updated_at = excluded.updated_at`,
        )
        .run(id, input.name.trim(), input.host.trim(), input.port, bridgePort, enabled, isDefault, now, now);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.listEndpoints().find((e) => e.id === id)!;
  }

  deleteEndpoint(id: string): boolean {
    const res = this.db.prepare('DELETE FROM endpoints WHERE id = ?').run(id);
    return Number(res.changes) > 0;
  }

  recordEndpointCheck(
    id: string,
    check: { status: 'online' | 'unreachable' | 'error'; latencyMs: number; error: string | null },
  ): EndpointRecord | undefined {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE endpoints
         SET last_checked_at = ?, last_status = ?, last_latency_ms = ?, last_error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, check.status, check.latencyMs, check.error, now, id);
    return this.listEndpoints().find((e) => e.id === id);
  }

  upsertDiscoveredCompanies(
    endpointId: string,
    endpointLabel: string,
    companies: Array<{
      id: string;
      name: string;
      guid?: string;
      companyNumber?: string;
      gstinOrTin: string;
      state: string;
      financialYearStart: string;
      financialYearEnd: string;
      booksFrom: string;
      email?: string;
      phone?: string;
      cin?: string;
    }>,
  ): Array<{
    id: string;
    endpointId: string;
    endpointLabel: string;
    name: string;
    guid: string | null;
    companyNumber: string | null;
    gstin: string;
    state: string;
    fyStart: string;
    fyEnd: string;
    lastSyncedAt: string;
  }> {
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const stmt = this.db.prepare(
        `INSERT INTO companies (id, endpoint_id, name, remote_guid, gstin, state, fy_start, fy_end, books_from, email, phone, cin, metadata_json, last_synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           endpoint_id = excluded.endpoint_id,
           name = excluded.name,
           remote_guid = excluded.remote_guid,
           gstin = excluded.gstin,
           state = excluded.state,
           fy_start = excluded.fy_start,
           fy_end = excluded.fy_end,
           books_from = excluded.books_from,
           email = excluded.email,
           phone = excluded.phone,
           cin = excluded.cin,
           metadata_json = excluded.metadata_json,
           last_synced_at = excluded.last_synced_at`,
      );
      for (const c of companies) {
        const disambiguatedId = `${endpointId}::${c.guid || `${c.name}::${c.financialYearStart}`}`;
        stmt.run(
          disambiguatedId,
          endpointId,
          c.name,
          c.guid ?? null,
          c.gstinOrTin || '',
          c.state || '',
          c.financialYearStart || '',
          c.financialYearEnd || '',
          c.booksFrom || '',
          c.email ?? null,
          c.phone ?? null,
          c.cin ?? null,
          JSON.stringify({
            endpointLabel,
            companyNumber: c.companyNumber ?? null,
          }),
          now,
        );
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    return this.listDiscoveredCompanies(endpointId);
  }

  listDiscoveredCompanies(endpointId?: string): Array<{
    id: string;
    endpointId: string;
    endpointLabel: string;
    name: string;
    guid: string | null;
    companyNumber: string | null;
    gstin: string;
    state: string;
    fyStart: string;
    fyEnd: string;
    lastSyncedAt: string;
  }> {
    const sql = endpointId
      ? `SELECT c.*, COALESCE(e.name, '') AS endpoint_name
         FROM companies c LEFT JOIN endpoints e ON e.id = c.endpoint_id
         WHERE c.endpoint_id = ? ORDER BY c.name ASC`
      : `SELECT c.*, COALESCE(e.name, '') AS endpoint_name
         FROM companies c LEFT JOIN endpoints e ON e.id = c.endpoint_id
         ORDER BY c.last_synced_at DESC, c.name ASC`;
    const rows = (endpointId ? this.db.prepare(sql).all(endpointId) : this.db.prepare(sql).all()) as Array<{
      id: string;
      endpoint_id: string | null;
      endpoint_name: string;
      name: string;
      remote_guid: string | null;
      gstin: string | null;
      state: string | null;
      fy_start: string | null;
      fy_end: string | null;
      metadata_json: string | null;
      last_synced_at: string | null;
    }>;

    return rows.map((r) => {
      let companyNumber: string | null = null;
      let endpointLabel = r.endpoint_name;
      if (r.metadata_json) {
        try {
          const meta = JSON.parse(r.metadata_json) as { companyNumber?: string | null; endpointLabel?: string };
          companyNumber = meta.companyNumber ?? null;
          if (!endpointLabel && meta.endpointLabel) endpointLabel = meta.endpointLabel;
        } catch {
          // Ignore malformed metadata
        }
      }
      return {
        id: r.id,
        endpointId: r.endpoint_id ?? '',
        endpointLabel,
        name: r.name,
        guid: r.remote_guid,
        companyNumber,
        gstin: r.gstin ?? '',
        state: r.state ?? '',
        fyStart: r.fy_start ?? '',
        fyEnd: r.fy_end ?? '',
        lastSyncedAt: r.last_synced_at ?? '',
      };
    });
  }

  getCacheCounts(): {
    companies: number;
    ledgers: number;
    vouchers: number;
    voucherEntries: number;
    jobs: number;
    exports: number;
    findings: number;
    quarantined: number;
  } {
    const countOf = (table: string) =>
      (this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number }).cnt;
    return {
      companies: countOf('companies'),
      ledgers: countOf('ledgers'),
      vouchers: countOf('vouchers'),
      voucherEntries: countOf('voucher_entries'),
      jobs: countOf('extraction_jobs'),
      exports: countOf('export_history'),
      findings: countOf('findings'),
      quarantined: countOf('quarantine_records'),
    };
  }

  clearStagedCache(): { clearedLedgers: number; clearedVouchers: number } {
    const counts = this.getCacheCounts();
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.exec('DELETE FROM voucher_entries;');
      this.db.exec('DELETE FROM vouchers;');
      this.db.exec('DELETE FROM ledgers;');
      this.db.exec('DELETE FROM quarantine_records;');
      this.db.exec('DELETE FROM control_totals;');
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
    return {
      clearedLedgers: counts.ledgers,
      clearedVouchers: counts.vouchers,
    };
  }

  listRecentJobs(limit = 50): Array<Record<string, unknown>> {
    return this.db
      .prepare(
        `SELECT id, endpoint_id, company_id, company_name, period_from, period_to, status, started_at, finished_at, total_records, error_message, summary_json
         FROM extraction_jobs ORDER BY started_at DESC LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;
  }

  listExportHistory(limit = 100): Array<Record<string, unknown>> {
    return this.db
      .prepare(
        `SELECT id, job_id, company_name, period_from, period_to, format, scope_label, row_count, status, file_path, manifest_json, created_at
         FROM export_history ORDER BY created_at DESC LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;
  }

  recordExportHistory(entry: {
    id?: string;
    jobId?: string | null;
    companyName: string;
    periodFrom: string;
    periodTo: string;
    format: string;
    scopeLabel: string;
    rowCount: number;
    status: 'completed' | 'partial' | 'failed';
    filePath?: string | null;
    manifest?: Record<string, unknown>;
  }): string {
    const id = entry.id || `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    this.db
      .prepare(
        `INSERT INTO export_history (id, job_id, company_name, period_from, period_to, format, scope_label, row_count, status, file_path, manifest_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        entry.jobId ?? null,
        entry.companyName,
        entry.periodFrom,
        entry.periodTo,
        entry.format,
        entry.scopeLabel,
        entry.rowCount,
        entry.status,
        entry.filePath ?? null,
        entry.manifest ? JSON.stringify(entry.manifest) : null,
        new Date().toISOString(),
      );
    return id;
  }

  close(): void {
    this.db.close();
  }
}
