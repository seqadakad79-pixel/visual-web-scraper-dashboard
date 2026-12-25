import { useState } from 'react';
import { Plus, X } from 'lucide-react';

export default function PatternChips({
  patterns,
  onChange,
  presets,
  placeholder = 'Add pattern…',
}: {
  patterns: string[];
  onChange: (patterns: string[]) => void;
  presets?: readonly string[];
  placeholder?: string;
}) {
  const [input, setInput] = useState('');

  const add = (value: string) => {
    const v = value.trim();
    if (!v || patterns.includes(v)) return;
    onChange([...patterns, v]);
  };

  return (
    <div>
      {presets && presets.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2">
          {presets.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => add(p)}
              disabled={patterns.includes(p)}
              className="rounded-full border border-zinc-700 bg-zinc-800 px-3 py-1 text-xs text-zinc-200 hover:border-emerald-500 disabled:opacity-40"
            >
              {p}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {patterns.map((p) => (
          <span
            key={p}
            className="inline-flex items-center gap-1 rounded-full bg-emerald-950 border border-emerald-800 px-3 py-1 text-xs text-emerald-100"
          >
            {p}
            <button
              type="button"
              onClick={() => onChange(patterns.filter((x) => x !== p))}
              aria-label={`Remove ${p}`}
              className="hover:text-white"
            >
              <X size={12} />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2 mt-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add(input);
              setInput('');
            }
          }}
          placeholder={placeholder}
          className="flex-1"
        />
        <button
          type="button"
          onClick={() => {
            add(input);
            setInput('');
          }}
          className="inline-flex items-center gap-1 rounded-md bg-zinc-800 border border-zinc-700 px-3 py-2 text-sm hover:bg-zinc-700"
        >
          <Plus size={14} /> Add
        </button>
      </div>
      <p className="mt-1 text-xs text-zinc-500">
        Glob like /movie or a regex like /\/watch\/\d+/ — enter a custom pattern and press Add.
      </p>
    </div>
  );
}
