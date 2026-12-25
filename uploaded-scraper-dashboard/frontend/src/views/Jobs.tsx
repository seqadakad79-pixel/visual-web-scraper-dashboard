import { useEffect, useState } from 'react';
import { Eye, Play, RotateCcw, Trash2, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { errMessage, useToast } from '../lib/toast';
import type { CreateJobBody, Job } from '../types';
import StatusBadge from '../components/StatusBadge';
import { formatDate } from '../lib/utils';

export default function Jobs({
  onViewJob,
  onRerun,
}: {
  onViewJob: (id: string) => void;
  onRerun: (job: Job) => void;
}) {
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setJobs(await api.listJobs());
    } catch (err) {
      toast.error(`Failed to load jobs: ${errMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doRetry = async (job: Job) => {
    try {
      await api.retryJob(job.id);
      toast.success(`Retrying failed pages for “${job.name}”.`);
      void load();
    } catch (err) {
      toast.error(`Retry failed: ${errMessage(err)}`);
    }
  };

  const doCancel = async (job: Job) => {
    try {
      await api.cancelJob(job.id);
      toast.success(`Job “${job.name}” cancelled.`);
      void load();
    } catch (err) {
      toast.error(`Cancel failed: ${errMessage(err)}`);
    }
  };

  const doDelete = async (job: Job) => {
    if (!window.confirm(`Delete job “${job.name}” and its results?`)) return;
    try {
      await api.deleteJob(job.id);
      setJobs((js) => js.filter((j) => j.id !== job.id));
      toast.success(`Job “${job.name}” deleted.`);
    } catch (err) {
      toast.error(`Delete failed: ${errMessage(err)}`);
    }
  };

  const doRerun = async (job: Job) => {
    try {
      const body: CreateJobBody = {
        name: job.name,
        seedUrls: job.seedUrls,
        includePatterns: job.includePatterns,
        excludePatterns: job.excludePatterns,
        engine: job.engine,
        maxPages: job.settings.maxPages,
        maxDepth: job.settings.maxDepth,
        concurrency: job.settings.concurrency,
        delayMs: job.settings.delayMs,
        respectRobots: job.settings.respectRobots,
        timeoutMs: job.settings.timeoutMs,
        extractFromAllPages: job.settings.extractFromAllPages,
        fields: job.fields,
        dedupe: job.dedupe,
      };
      const created = await api.createJob(body);
      toast.success(`Re-run started as “${created.name}”.`);
      onViewJob(created.id);
    } catch (err) {
      toast.error(`Re-run failed: ${errMessage(err)}`);
      // Fall back to prefilling the New Crawl form with this job's config.
      onRerun(job);
    }
  };

  if (loading) return <p className="text-zinc-500">Loading jobs…</p>;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Jobs</h1>
      {jobs.length === 0 ? (
        <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-8 text-center">
          <p className="text-zinc-400">No jobs yet — create your first crawl.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-zinc-800">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-zinc-900 text-left text-zinc-400">
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Engine</th>
                <th className="px-4 py-3 font-medium">Discovered</th>
                <th className="px-4 py-3 font-medium">Visited</th>
                <th className="px-4 py-3 font-medium">Succeeded</th>
                <th className="px-4 py-3 font-medium">Failed</th>
                <th className="px-4 py-3 font-medium">Extracted</th>
                <th className="px-4 py-3 font-medium">Created</th>
                <th className="px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id} className="border-t border-zinc-800 hover:bg-zinc-900/50">
                  <td className="px-4 py-3 font-medium">{j.name}</td>
                  <td className="px-4 py-3"><StatusBadge status={j.status} /></td>
                  <td className="px-4 py-3 text-zinc-400">{j.engine}</td>
                  <td className="px-4 py-3">{j.stats.discovered}</td>
                  <td className="px-4 py-3">{j.stats.visited}</td>
                  <td className="px-4 py-3">{j.stats.succeeded}</td>
                  <td className="px-4 py-3">{j.stats.failed}</td>
                  <td className="px-4 py-3">{j.stats.extracted}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-zinc-400">{formatDate(j.createdAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1">
                      <button onClick={() => onViewJob(j.id)} title="View" aria-label="View job" className="rounded-md border border-zinc-700 p-1.5 hover:bg-zinc-800"><Eye size={14} /></button>
                      {j.errors.length > 0 && (
                        <button onClick={() => void doRetry(j)} title="Retry failed" aria-label="Retry failed" className="rounded-md border border-zinc-700 p-1.5 hover:bg-zinc-800 text-amber-400"><RotateCcw size={14} /></button>
                      )}
                      {(j.status === 'running' || j.status === 'queued') && (
                        <button onClick={() => void doCancel(j)} title="Cancel" aria-label="Cancel job" className="rounded-md border border-zinc-700 p-1.5 hover:bg-zinc-800 text-amber-400"><XCircle size={14} /></button>
                      )}
                      <button onClick={() => void doRerun(j)} title="Re-run (new job from this config)" aria-label="Re-run job" className="rounded-md border border-zinc-700 p-1.5 hover:bg-zinc-800 text-emerald-400"><Play size={14} /></button>
                      <button onClick={() => void doDelete(j)} title="Delete" aria-label="Delete job" className="rounded-md border border-zinc-700 p-1.5 hover:bg-zinc-800 text-red-400"><Trash2 size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
