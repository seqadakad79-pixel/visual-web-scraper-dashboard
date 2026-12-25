import type { JobStatus } from '../types';

const COLORS: Record<JobStatus, string> = {
  queued: 'bg-zinc-700 text-zinc-100',
  running: 'bg-blue-600 text-white',
  paused: 'bg-amber-600 text-white',
  completed: 'bg-emerald-600 text-white',
  failed: 'bg-red-600 text-white',
  cancelled: 'bg-zinc-600 text-zinc-200',
};

export default function StatusBadge({ status }: { status: JobStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${COLORS[status]}`}
    >
      {status}
    </span>
  );
}
