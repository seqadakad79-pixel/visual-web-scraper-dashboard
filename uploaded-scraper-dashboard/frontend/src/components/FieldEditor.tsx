import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { FieldDef, FieldTransform, FieldType } from '../types';
import { uid } from '../lib/utils';

const FIELD_TYPES: FieldType[] = [
  'css',
  'xpath',
  'regex',
  'jsonld',
  'meta',
  'og',
  'attribute',
  'jsvar',
];

const TRANSFORMS: (FieldTransform | '')[] = [
  '',
  'trim',
  'lowercase',
  'uppercase',
  'number',
  'first',
  'last',
];

export default function FieldEditor({
  fields,
  onChange,
}: {
  fields: FieldDef[];
  onChange: (fields: FieldDef[]) => void;
}) {
  const update = (id: string, patch: Partial<FieldDef>) =>
    onChange(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));

  const move = (index: number, dir: -1 | 1) => {
    const next = [...fields];
    const target = index + dir;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  const addField = () =>
    onChange([
      ...fields,
      {
        id: uid(),
        name: `Field ${fields.length + 1}`,
        type: 'css',
        selector: '',
        transform: 'trim',
      },
    ]);

  return (
    <div className="space-y-3">
      {fields.length === 0 && (
        <p className="text-sm text-zinc-500">
          No fields yet — add at least one field to extract.
        </p>
      )}
      {fields.map((f, i) => (
        <div key={f.id} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={f.name}
              onChange={(e) => update(f.id, { name: e.target.value })}
              placeholder="Field name"
              aria-label="Field name"
              className="flex-1 min-w-[140px]"
            />
            <select
              value={f.type}
              onChange={(e) => update(f.id, { type: e.target.value as FieldType })}
              aria-label="Field type"
            >
              {FIELD_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <div className="flex gap-1 ml-auto">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="rounded-md border border-zinc-700 p-1.5 hover:bg-zinc-800 disabled:opacity-30">
                <ArrowUp size={14} />
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === fields.length - 1} aria-label="Move down" className="rounded-md border border-zinc-700 p-1.5 hover:bg-zinc-800 disabled:opacity-30">
                <ArrowDown size={14} />
              </button>
              <button type="button" onClick={() => onChange(fields.filter((x) => x.id !== f.id))} aria-label="Remove field" className="rounded-md border border-zinc-700 p-1.5 text-red-400 hover:bg-zinc-800">
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            {(f.type === 'css' || f.type === 'xpath' || f.type === 'attribute' || f.type === 'regex') && (
              <label className="block">
                <span className="text-xs text-zinc-400">
                  {f.type === 'xpath' ? 'XPath' : f.type === 'regex' ? 'Base selector (optional — regex runs against selected element when set)' : 'Selector'}
                </span>
                <input
                  value={f.selector ?? ''}
                  onChange={(e) => update(f.id, { selector: e.target.value })}
                  placeholder={f.type === 'xpath' ? '//div[@class="x"]' : f.type === 'css' ? 'h1, .title' : 'selector'}
                  className="w-full mt-1"
                />
              </label>
            )}
            {(f.type === 'attribute' || f.type === 'css') && (
              <label className="block">
                <span className="text-xs text-zinc-400">Attribute {f.type === 'css' ? '(optional — read this attribute instead of text)' : ''}</span>
                <input
                  value={f.attribute ?? ''}
                  onChange={(e) => update(f.id, { attribute: e.target.value })}
                  placeholder="href, src, content…"
                  className="w-full mt-1"
                />
              </label>
            )}
            {f.type === 'regex' && (
              <label className="block">
                <span className="text-xs text-zinc-400">Regex (without delimiters)</span>
                <input
                  value={f.regex ?? ''}
                  onChange={(e) => update(f.id, { regex: e.target.value })}
                  placeholder={'https?://[^"\'\\s]+\\.mp4'}
                  className="w-full mt-1"
                />
              </label>
            )}
            {f.type === 'jsonld' && (
              <label className="block">
                <span className="text-xs text-zinc-400">JSON-LD path (dot-path)</span>
                <input
                  value={f.jsonPath ?? ''}
                  onChange={(e) => update(f.id, { jsonPath: e.target.value })}
                  placeholder="name, author.name, thumbnailUrl"
                  className="w-full mt-1"
                />
              </label>
            )}
            {(f.type === 'meta' || f.type === 'og') && (
              <label className="block">
                <span className="text-xs text-zinc-400">Meta name / property</span>
                <input
                  value={f.metaName ?? ''}
                  onChange={(e) => update(f.id, { metaName: e.target.value })}
                  placeholder={f.type === 'og' ? 'og:image' : 'description'}
                  className="w-full mt-1"
                />
              </label>
            )}
            {f.type === 'jsvar' && (
              <label className="block md:col-span-2">
                <span className="text-xs text-zinc-400">JS expression</span>
                <input
                  value={f.jsExpression ?? ''}
                  onChange={(e) => update(f.id, { jsExpression: e.target.value })}
                  placeholder="window.__DATA__.video.url"
                  className="w-full mt-1"
                />
              </label>
            )}
            <label className="block">
              <span className="text-xs text-zinc-400">Transform</span>
              <select
                value={f.transform ?? ''}
                onChange={(e) =>
                  update(f.id, {
                    transform: (e.target.value || undefined) as FieldTransform | undefined,
                  })
                }
                className="w-full mt-1"
              >
                {TRANSFORMS.map((t) => (
                  <option key={t} value={t}>
                    {t === '' ? 'none' : t}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-zinc-400">Fallback value</span>
              <input
                value={f.fallbackValue ?? ''}
                onChange={(e) => update(f.id, { fallbackValue: e.target.value })}
                placeholder="Used when extraction finds nothing"
                className="w-full mt-1"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-zinc-300">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={f.multiple ?? false} onChange={(e) => update(f.id, { multiple: e.target.checked })} />
              Multiple
            </label>
            {f.multiple && (
              <label className="flex items-center gap-2">
                Separator
                <input
                  value={f.separator ?? ' | '}
                  onChange={(e) => update(f.id, { separator: e.target.value })}
                  className="w-20 px-2 py-1"
                />
              </label>
            )}
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={f.required ?? false} onChange={(e) => update(f.id, { required: e.target.checked })} />
              Required
            </label>
          </div>
        </div>
      ))}
      <button type="button" onClick={addField} className="inline-flex items-center gap-2 rounded-md bg-zinc-800 border border-zinc-700 px-3 py-2 text-sm hover:bg-zinc-700">
        <Plus size={14} /> Add field
      </button>
    </div>
  );
}
