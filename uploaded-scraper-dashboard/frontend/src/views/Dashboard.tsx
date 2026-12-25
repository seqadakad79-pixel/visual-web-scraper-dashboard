import { useEffect, useState } from 'react';
import { Activity, CheckCircle2, FileText, Layers } from 'lucide-react';
import { api } from '../lib/api';
import { errMessage, useToast } from '../lib/toast';
import type { Job } from '../types';
import StatCard from '../components/StatCard';
import StatusBadge from '../components/StatusBadge';
import { formatDate } from '../lib/utils';

export default function Dashboard({ onViewJob }: { onViewJob: (id: string) => void }) {
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    api
      .listJobs()
      .then((j) => {
        if (alive) setJobs(j);
      })
      .catch((err) => toast.error(`Failed to load jobs: ${errMessage(err)}`))
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [toast]);

  const totalPages = jobs.reduce((s, j) => s + j.stats.visited, 0);
  const totalRows = jobs.reduce((s, j) => s + j.stats.extracted, 0);
  const visited = jobs.reduce((s, j) => s + j.stats.visited, 0);
  const succeeded = jobs.reduce((s, j) => s + j.stats.succeeded, 0);
  const successRate = visited === 0 ? '—' : `${Math.round((succeeded / visited) * 100)}%`;

  const recent = [...jobs]
    .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt))
    .slice(0, 5);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Dashboard</h1>

      {loading ? (
        <p className="text-zinc-500">Loading…</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Total jobs" value={String(jobs.length)} icon={<Layers size={20} />} />
            <StatCard label="Pages crawled" value={String(totalPages)} icon={<Activity size={20} />} />
            <StatCard label="Rows extracted" value={String(totalRows)} icon={<FileText size={20} />} />
            <StatCard label="Success rate" value={successRate} sub={visited === 0 ? 'No pages visited yet' : `${succeeded} of ${visited} pages succeeded`} icon={<CheckCircle2 size={20} />} />
          </div>

          <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-5">
            <h2 className="text-lg font-semibold mb-4">Recent jobs</h2>
            {recent.length === 0 ? (
              <p className="text-sm text-zinc-500">
                No jobs yet — create your first crawl.
              </p>
            ) : (
              <ul className="divide-y divide-zinc-800">
                {recent.map((j) => (
                  <li key={j.id}>
                    <button onClick={() => onViewJob(j.id)} className="w-full flex flex-wrap items-center gap-3 py-3 text-left hover:bg-zinc-900/60 rounded px-2 -mx-2">
                      <span className="font-medium flex-1 min-w-[160px]">{j.name}</span>
                      <StatusBadge status={j.status} />
                      <span className="text-sm text-zinc-400">{j.stats.extracted} rows · {j.stats.visited} pages</span>
                      <span className="text-sm text-zinc-500">{formatDate(j.createdAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
