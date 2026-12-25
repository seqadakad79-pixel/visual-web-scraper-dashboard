import type { ReactNode } from 'react';

export default function StatCard({
  label,
  value,
  icon,
  sub,
}: {
  label: string;
  value: string;
  icon?: ReactNode;
  sub?: string;
}) {
  return (
    <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-zinc-400">{label}</p>
        {icon && <span className="text-emerald-400">{icon}</span>}
      </div>
      <p className="mt-2 text-3xl font-bold text-zinc-100">{value}</p>
      {sub && <p className="mt-1 text-xs text-zinc-500">{sub}</p>}
    </div>
  );
}
