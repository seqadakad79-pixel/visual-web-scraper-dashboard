import { useEffect, useRef, useState } from 'react';
import type { LogLine } from '../types';
import { formatTime } from '../lib/utils';

type LevelFilter = 'all' | 'info' | 'warn' | 'error';

const LEVEL_COLOR: Record<LogLine['level'], string> = {
  info: 'text-zinc-300',
  warn: 'text-amber-400',
  error: 'text-red-400',
};

export default function LogViewer({ logs }: { logs: LogLine[] }) {
  const [filter, setFilter] = useState<LevelFilter>('all');
  const endRef = useRef<HTMLDivElement>(null);

  const visible = logs.filter((l) => filter === 'all' || l.level === filter);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visible.length]);

  return (
    <div>
      <div className="flex gap-2 mb-2">
        {(['all', 'info', 'warn', 'error'] as LevelFilter[]).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1 text-xs capitalize ${
              filter === f
                ? 'bg-emerald-500 text-emerald-950 font-medium'
                : 'bg-zinc-800 border border-zinc-700 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            {f}
          </button>
        ))}
        <span className="ml-auto text-xs text-zinc-500 self-center">
          {visible.length} line{visible.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="log-scroll h-64 overflow-y-auto rounded-lg bg-zinc-950 border border-zinc-800 p-3 font-mono text-xs">
        {visible.length === 0 ? (
          <p className="text-zinc-500">No log lines yet.</p>
        ) : (
          visible.map((l, i) => (
            <div key={`${l.at}-${i}`} className="flex gap-2 py-0.5">
              <span className="text-zinc-500 shrink-0">{formatTime(l.at)}</span>
              <span className={`uppercase shrink-0 w-11 ${LEVEL_COLOR[l.level]}`}>{l.level}</span>
              <span className="text-zinc-200 break-words">{l.message}</span>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>
    </div>
  );
}
