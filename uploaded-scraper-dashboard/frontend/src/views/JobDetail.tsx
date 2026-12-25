import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, RotateCcw } from 'lucide-react';
import { api, streamUrl } from '../lib/api';
import { errMessage, useToast } from '../lib/toast';
import type { ExportColumn, Job, LogLine } from '../types';
import StatusBadge from '../components/StatusBadge';
import LogViewer from '../components/LogViewer';
import ResultsTable from '../components/ResultsTable';
import ColumnManager from '../components/ColumnManager';
import { btnPrimary, btnSecondary, cardCls, formatDate } from '../lib/utils';

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

export default function JobDetail({ jobId, onBack }: { jobId: string; onBack: () => void }) {
  const toast = useToast();
  const [job, setJob] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [columns, setColumns] = useState<ExportColumn[]>([]);
  const [resultsRefresh, setResultsRefresh] = useState(0);
  const [exporting, setExporting] = useState<string | null>(null);
  const sseFailedRef = useRef(false);
  const logsLoadedRef = useRef(false);

  const loadJob = useCallback(async () => {
    try {
      const j = await api.getJob(jobId);
      setJob(j);
      setColumns((prev) => {
        if (prev.length > 0) return prev;
        return [
          ...j.fields.map((f) => ({ field: f.name, label: f.name, visible: true })),
        ];
      });
    } catch (err) {
      toast.error(`Failed to load job: ${errMessage(err)}`);
    } finally {
      setLoading(false);
    }
  }, [jobId, toast]);

  useEffect(() => {
    void loadJob();
  }, [loadJob]);

  // Load historical logs once.
  useEffect(() => {
    if (logsLoadedRef.current) return;
    logsLoadedRef.current = true;
    api.getJobLogs(jobId).then(setLogs).catch(() => {
      // Logs endpoint may be absent; SSE still streams live lines.
    });
  }, [jobId]);

  const isActive = job ? !TERMINAL.has(job.status) : false;

  // Live progress via SSE while running/queued; poll every 3s if SSE fails.
  useEffect(() => {
    if (!job || !isActive) return;
    if (sseFailedRef.current) {
      const t = window.setInterval(() => void loadJob(), 3000);
      return () => window.clearInterval(t);
    }
    const es = new EventSource(streamUrl(jobId));
    es.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data) as {
          type?: string;
          stats?: Job['stats'];
          job?: Job;
          log?: LogLine;
          message?: string;
          level?: LogLine['level'];
          at?: string;
        };
        if (data.type === 'done' || data.job) {
          if (data.job) setJob(data.job);
          if (data.type === 'done') {
            es.close();
            void loadJob();
            setResultsRefresh((r) => r + 1);
          }
          return;
        }
        if (data.stats) {
          setJob((j) => (j ? { ...j, stats: data.stats! } : j));
        }
        if (data.log) setLogs((ls) => [...ls, data.log!]);
        else if (data.message) {
          setLogs((ls) => [
            ...ls,
            { at: data.at ?? new Date().toISOString(), level: data.level ?? 'info', message: data.message! },
          ]);
        }
      } catch {
        // Non-JSON heartbeat — ignore.
      }
    };
    es.onerror = () => {
      sseFailedRef.current = true;
      es.close();
      // Fall back to polling.
      void loadJob();
    };
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.status, jobId]);

  // Refresh results periodically while active.
  useEffect(() => {
    if (!isActive) return;
    const t = window.setInterval(() => setResultsRefresh((r) => r + 1), 10000);
    return () => window.clearInterval(t);
  }, [isActive]);

  const doRetry = async () => {
    if (!job) return;
    try {
      const updated = await api.retryJob(job.id);
      setJob(updated);
      toast.success('Retrying failed pages.');
    } catch (err) {
      toast.error(`Retry failed: ${errMessage(err)}`);
    }
  };

  const doDedupe = async () => {
    if (!job) return;
    try {
      const res = await api.dedupeJob(job.id);
      toast.success(`Removed ${res.removed} duplicate row(s).`);
      setResultsRefresh((r) => r + 1);
    } catch (err) {
      toast.error(`Dedupe failed: ${errMessage(err)}`);
    }
  };

  const doExport = async (format: 'csv' | 'xlsx' | 'json') => {
    if (!job) return;
    setExporting(format);
    try {
      await api.exportJob(job.id, { format, columns });
      toast.success(`Exported ${format.toUpperCase()} file.`);
    } catch (err) {
      toast.error(`Export failed: ${errMessage(err)}`);
    } finally {
      setExporting(null);
    }
  };

  if (loading) return <p className="text-zinc-500">Loading job…</p>;
  if (!job) {
    return (
      <div className="space-y-4">
        <p className="text-zinc-400">Job not found.</p>
        <button onClick={onBack} className={btnSecondary}>Back to Jobs</button>
      </div>
    );
  }

  const totalForProgress = Math.max(job.stats.discovered, job.settings.maxPages, job.stats.visited);
  const progressPct =
    totalForProgress === 0 ? 0 : Math.min(100, Math.round((job.stats.visited / totalForProgress) * 100));

  const chips: [string, number][] = [
    ['Discovered', job.stats.discovered],
    ['Visited', job.stats.visited],
    ['Succeeded', job.stats.succeeded],
    ['Failed', job.stats.failed],
    ['Skipped duplicates', job.stats.skippedDuplicates],
    ['Extracted', job.stats.extracted],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={onBack} className={btnSecondary}>← Jobs</button>
        <h1 className="text-2xl font-bold flex-1 min-w-[200px]">{job.name}</h1>
        <StatusBadge status={job.status} />
      </div>

      <div className={cardCls}>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <div><span className="text-zinc-500">Engine</span><p>{job.engine}</p></div>
          <div><span className="text-zinc-500">Created</span><p>{formatDate(job.createdAt)}</p></div>
          <div><span className="text-zinc-500">Started</span><p>{formatDate(job.startedAt)}</p></div>
          <div><span className="text-zinc-500">Finished</span><p>{formatDate(job.finishedAt)}</p></div>
        </div>
        <div className="mt-4">
          <div className="flex justify-between text-sm text-zinc-400 mb-1">
            <span>Progress — {job.stats.visited} / {totalForProgress} pages</span>
            <span>{progressPct}%</span>
          </div>
          <div className="h-3 rounded-full bg-zinc-800 overflow-hidden">
            <div className="h-full bg-emerald-500 transition-all" style={{ width: `${progressPct}%` }} />
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-4">
          {chips.map(([label, value]) => (
            <span key={label} className="rounded-full bg-zinc-800 border border-zinc-700 px-3 py-1 text-xs">
              {label}: <strong className="text-zinc-100">{value}</strong>
            </span>
          ))}
        </div>
      </div>

      <div className={cardCls}>
        <h2 className="text-lg font-semibold mb-3">Logs</h2>
        <LogViewer logs={logs} />
      </div>

      {job.errors.length > 0 && (
        <div className={cardCls}>
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <h2 className="text-lg font-semibold flex-1">Errors ({job.errors.length})</h2>
            <button onClick={() => void doRetry()} className={btnSecondary}>
              <RotateCcw size={14} /> Retry failed
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-zinc-400 border-b border-zinc-800">
                  <th className="py-2 pr-3 font-medium">URL</th>
                  <th className="py-2 pr-3 font-medium">Message</th>
                  <th className="py-2 font-medium">Time</th>
                </tr>
              </thead>
              <tbody>
                {job.errors.map((e, i) => (
                  <tr key={`${e.url}-${i}`} className="border-b border-zinc-800/60">
                    <td className="py-2 pr-3 break-all max-w-[300px]">{e.url}</td>
                    <td className="py-2 pr-3 break-words">{e.message}</td>
                    <td className="py-2 whitespace-nowrap text-zinc-400">{formatDate(e.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className={cardCls}>
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <h2 className="text-lg font-semibold flex-1">Results</h2>
          <button onClick={() => void doDedupe()} className={btnSecondary}>Remove duplicates</button>
          <div className="flex gap-2">
            {(['csv', 'xlsx', 'json'] as const).map((f) => (
              <button
                key={f}
                onClick={() => void doExport(f)}
                disabled={exporting !== null}
                className={btnPrimary}
              >
                <Download size={14} /> {exporting === f ? 'Exporting…' : f.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <ResultsTable jobId={job.id} columns={columns} refreshKey={resultsRefresh} />
      </div>

      <div className={cardCls}>
        <h2 className="text-lg font-semibold mb-3">Columns</h2>
        <ColumnManager columns={columns} onChange={setColumns} />
      </div>
    </div>
  );
}
