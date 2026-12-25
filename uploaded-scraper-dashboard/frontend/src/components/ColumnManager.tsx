import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ExportColumn } from '../types';

export default function ColumnManager({
  columns,
  onChange,
}: {
  columns: ExportColumn[];
  onChange: (columns: ExportColumn[]) => void;
}) {
  const move = (index: number, dir: -1 | 1) => {
    const next = [...columns];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  if (columns.length === 0) {
    return <p className="text-sm text-zinc-500">No columns — this job has no fields.</p>;
  }

  return (
    <div className="space-y-2">
      {columns.map((c, i) => (
        <div key={c.field} className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2">
          <input
            type="checkbox"
            checked={c.visible}
            onChange={(e) =>
              onChange(columns.map((x) => (x.field === c.field ? { ...x, visible: e.target.checked } : x)))
            }
            aria-label={`Show ${c.field}`}
          />
          <span className="text-xs font-mono text-zinc-500 w-28 truncate" title={c.field}>
            {c.field}
          </span>
          <input
            value={c.label}
            onChange={(e) =>
              onChange(columns.map((x) => (x.field === c.field ? { ...x, label: e.target.value } : x)))
            }
            aria-label={`Label for ${c.field}`}
            className="flex-1 px-2 py-1"
          />
          <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="rounded-md border border-zinc-700 p-1 hover:bg-zinc-800 disabled:opacity-30">
            <ArrowUp size={13} />
          </button>
          <button type="button" onClick={() => move(i, 1)} disabled={i === columns.length - 1} aria-label="Move down" className="rounded-md border border-zinc-700 p-1 hover:bg-zinc-800 disabled:opacity-30">
            <ArrowDown size={13} />
          </button>
        </div>
      ))}
      <p className="text-xs text-zinc-500">
        Visible columns are used for the results table and the export. Rename a label to change the exported header.
      </p>
    </div>
  );
}
