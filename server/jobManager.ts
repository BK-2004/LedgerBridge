import type { AppDatabase } from './db.ts';
import type { LocalLogger } from './logger.ts';

export type JobStatus = 'queued' | 'running' | 'completed' | 'partial' | 'cancelled' | 'failed';

export interface ActiveJobHandle {
  id: string;
  companyName: string;
  stage: string;
  progressMessage: string;
  startedAt: string;
  status: JobStatus;
  controller: AbortController;
}

export class JobManager {
  private active = new Map<string, ActiveJobHandle>();
  private readonly db: AppDatabase;
  private readonly logger: LocalLogger;

  constructor(db: AppDatabase, logger: LocalLogger) {
    this.db = db;
    this.logger = logger;
  }

  createJob(params: {
    endpointId?: string;
    companyId?: string;
    companyName: string;
    periodFrom: string;
    periodTo: string;
  }): ActiveJobHandle {
    const id = `job-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const startedAt = new Date().toISOString();
    const controller = new AbortController();

    this.db.db
      .prepare(
        `INSERT INTO extraction_jobs (id, endpoint_id, company_id, company_name, period_from, period_to, status, started_at, total_records)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        id,
        params.endpointId ?? null,
        params.companyId ?? null,
        params.companyName,
        params.periodFrom,
        params.periodTo,
        'running',
        startedAt,
      );

    const handle: ActiveJobHandle = {
      id,
      companyName: params.companyName,
      stage: 'initializing',
      progressMessage: `Starting extraction for ${params.companyName}...`,
      startedAt,
      status: 'running',
      controller,
    };
    this.active.set(id, handle);
    this.logger.info('job', `Started job ${id}`, {
      jobId: id,
      periodFrom: params.periodFrom,
      periodTo: params.periodTo,
    });
    return handle;
  }

  updateProgress(jobId: string, stage: string, progressMessage: string): void {
    const h = this.active.get(jobId);
    if (h) {
      h.stage = stage;
      h.progressMessage = progressMessage;
    }
  }

  finishJob(
    jobId: string,
    status: Exclude<JobStatus, 'queued' | 'running'>,
    totalRecords: number,
    errorMessage?: string,
    summary?: Record<string, unknown>,
  ): void {
    const h = this.active.get(jobId);
    if (h) {
      h.status = status;
      this.active.delete(jobId);
    }
    this.db.db
      .prepare(
        `UPDATE extraction_jobs
         SET status = ?, finished_at = ?, total_records = ?, error_message = ?, summary_json = ?
         WHERE id = ?`,
      )
      .run(
        status,
        new Date().toISOString(),
        totalRecords,
        errorMessage ?? null,
        summary ? JSON.stringify(summary) : null,
        jobId,
      );
    this.logger.info('job', `Job ${jobId} finished with status ${status}`, {
      jobId,
      status,
      totalRecords,
    });
  }

  cancelJob(jobId: string): boolean {
    const h = this.active.get(jobId);
    if (!h) return false;
    h.status = 'cancelled';
    h.progressMessage = 'Cancellation requested by user...';
    h.controller.abort(new Error('Job cancelled by user'));
    this.finishJob(jobId, 'cancelled', 0, 'Cancelled by user');
    return true;
  }

  cancelAll(): void {
    for (const id of Array.from(this.active.keys())) {
      this.cancelJob(id);
    }
  }

  listActive(): Array<{
    id: string;
    companyName: string;
    stage: string;
    progressMessage: string;
    startedAt: string;
    status: JobStatus;
  }> {
    return Array.from(this.active.values()).map((h) => ({
      id: h.id,
      companyName: h.companyName,
      stage: h.stage,
      progressMessage: h.progressMessage,
      startedAt: h.startedAt,
      status: h.status,
    }));
  }
}
