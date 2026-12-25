import type {
  CreateJobBody,
  DedupeConfig,
  Job,
  LogLine,
  ResultRow,
  Template,
  TestExtractionBody,
  TestExtractionResult,
} from '../types';

export const API_BASE: string =
  (import.meta.env.VITE_API_URL as string | undefined) || '';

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string; message?: string };
      message = body.error ?? body.message ?? message;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }
  // 204 No Content
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface HealthResponse {
  status: string;
  uptime?: number;
  [key: string]: unknown;
}

export interface ResultsResponse {
  rows: ResultRow[];
  total: number;
  limit: number;
  offset: number;
}

export interface TemplateDraft {
  name: string;
  description: string;
  seedUrls: string[];
  includePatterns: string[];
  excludePatterns: string[];
  engine: Job['engine'];
  settings: Job['settings'];
  fields: Job['fields'];
  dedupe: DedupeConfig;
}

export interface CreateTemplateBody {
  name: string;
  description: string;
  seedUrls: string[];
  includePatterns: string[];
  excludePatterns: string[];
  engine: Job['engine'];
  settings: Job['settings'];
  fields: Job['fields'];
  dedupe: DedupeConfig;
}

export const api = {
  getHealth: () => req<HealthResponse>('/api/health'),

  listJobs: () =>
    req<{ jobs: Job[] }>('/api/jobs').then((r) => r.jobs),
  getJob: (id: string) =>
    req<{ job: Job; stats: Job['stats']; logs: LogLine[] }>(
      `/api/jobs/${id}`,
    ).then((r) => r.job),
  createJob: (body: CreateJobBody) =>
    req<{ job: Job }>('/api/jobs', {
      method: 'POST',
      body: JSON.stringify(body),
    }).then((r) => r.job),
  deleteJob: (id: string) => req<void>(`/api/jobs/${id}`, { method: 'DELETE' }),
  cancelJob: (id: string) =>
    req<{ ok: boolean }>(`/api/jobs/${id}/cancel`, { method: 'POST' }),
  retryJob: (id: string) =>
    req<{ job: Job }>(`/api/jobs/${id}/retry`, { method: 'POST' }).then(
      (r) => r.job,
    ),

  getResults: (
    jobId: string,
    opts: { limit?: number; offset?: number; search?: string } = {},
  ) => {
    const params = new URLSearchParams();
    if (opts.limit !== undefined) params.set('limit', String(opts.limit));
    if (opts.offset !== undefined) params.set('offset', String(opts.offset));
    if (opts.search) params.set('search', opts.search);
    const qs = params.toString();
    return req<ResultsResponse>(
      `/api/jobs/${jobId}/results${qs ? `?${qs}` : ''}`,
    );
  },
  updateResult: (jobId: string, rowId: string, fields: Record<string, string>) =>
    req<{ row: ResultRow }>(`/api/jobs/${jobId}/results/${rowId}`, {
      method: 'PATCH',
      body: JSON.stringify({ fields }),
    }).then((r) => r.row),
  deleteResult: (jobId: string, rowId: string) =>
    req<void>(`/api/jobs/${jobId}/results/${rowId}`, { method: 'DELETE' }),
  dedupeJob: (jobId: string) =>
    req<{ removed: number }>(`/api/jobs/${jobId}/dedupe`, { method: 'POST' }),

  exportJob: async (
    jobId: string,
    opts: { format: 'csv' | 'xlsx' | 'json'; columns: { field: string; label: string; visible: boolean }[] },
  ): Promise<void> => {
    const res = await fetch(`${API_BASE}/api/jobs/${jobId}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(opts),
    });
    if (!res.ok) {
      let message = `Export failed (${res.status})`;
      try {
        const body = (await res.json()) as { error?: string; message?: string };
        message = body.error ?? body.message ?? message;
      } catch {
        // keep default
      }
      throw new Error(message);
    }
    const blob = await res.blob();
    const ext = opts.format === 'xlsx' ? 'xlsx' : opts.format;
    const filename =
      res.headers.get('Content-Disposition')?.match(/filename="?([^"]+)"?/)?.[1] ??
      `job-${jobId}.${ext}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  testExtraction: (body: TestExtractionBody) =>
    req<TestExtractionResult>('/api/test-extraction', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listTemplates: () =>
    req<{ templates: Template[] }>('/api/templates').then((r) => r.templates),
  createTemplate: (body: CreateTemplateBody) =>
    req<{ template: Template }>('/api/templates', {
      method: 'POST',
      body: JSON.stringify(body),
    }).then((r) => r.template),
  getTemplate: (id: string) =>
    req<{ template: Template }>(`/api/templates/${id}`).then((r) => r.template),
  updateTemplate: (id: string, body: Partial<CreateTemplateBody>) =>
    req<{ template: Template }>(`/api/templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }).then((r) => r.template),
  deleteTemplate: (id: string) =>
    req<void>(`/api/templates/${id}`, { method: 'DELETE' }),
  applyTemplate: (id: string) =>
    req<{ draft: TemplateDraft }>(`/api/templates/${id}/apply`).then(
      (r) => r.draft,
    ),

  // No dedicated /logs route exists on the backend; GET /api/jobs/:id
  // already returns the persisted log lines alongside the job.
  getJobLogs: (id: string) =>
    req<{ job: Job; stats: Job['stats']; logs: LogLine[] }>(
      `/api/jobs/${id}`,
    ).then((r) => r.logs),
};

export function streamUrl(jobId: string): string {
  return `${API_BASE}/api/jobs/${jobId}/stream`;
}
