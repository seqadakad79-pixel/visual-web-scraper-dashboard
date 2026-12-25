import { useEffect, useState } from 'react';
import { Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import CrawlForm, { draftFromTemplate, emptyDraft, type CrawlDraft } from '../components/CrawlForm';
import { api, type CreateTemplateBody } from '../lib/api';
import { errMessage, useToast } from '../lib/toast';
import type { Template } from '../types';
import { btnPrimary, btnSecondary, formatDate } from '../lib/utils';

export default function Templates({
  onUseTemplate,
}: {
  onUseTemplate: (draft: CrawlDraft) => void;
}) {
  const toast = useToast();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{ id: string | null; draft: CrawlDraft } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setTemplates(await api.listTemplates());
    } catch (err) {
      toast.error(`Failed to load templates: ${errMessage(err)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (draft: CrawlDraft) => {
    setSaving(true);
    try {
      const body: CreateTemplateBody = {
        name: draft.name,
        description: draft.description,
        seedUrls: draft.seedUrls,
        includePatterns: draft.includePatterns,
        excludePatterns: draft.excludePatterns,
        engine: draft.engine,
        settings: draft.settings,
        fields: draft.fields,
        dedupe: draft.dedupe,
      };
      if (editing?.id) {
        const updated = await api.updateTemplate(editing.id, body);
        setTemplates((ts) => ts.map((t) => (t.id === updated.id ? updated : t)));
        toast.success(`Template “${updated.name}” updated.`);
      } else {
        const created = await api.createTemplate(body);
        setTemplates((ts) => [created, ...ts]);
        toast.success(`Template “${created.name}” created.`);
      }
      setEditing(null);
    } catch (err) {
      toast.error(`Failed to save template: ${errMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const doDelete = async (t: Template) => {
    if (!window.confirm(`Delete template “${t.name}”?`)) return;
    try {
      await api.deleteTemplate(t.id);
      setTemplates((ts) => ts.filter((x) => x.id !== t.id));
      toast.success(`Template “${t.name}” deleted.`);
    } catch (err) {
      toast.error(`Delete failed: ${errMessage(err)}`);
    }
  };

  const doUse = async (t: Template) => {
    try {
      const applied = await api.applyTemplate(t.id);
      onUseTemplate({
        name: applied.name,
        description: applied.description,
        seedUrls: applied.seedUrls,
        includePatterns: applied.includePatterns,
        excludePatterns: applied.excludePatterns,
        engine: applied.engine,
        settings: applied.settings,
        fields: applied.fields,
        dedupe: applied.dedupe,
      });
    } catch (err) {
      // Fall back to the template as listed if /apply is unavailable.
      toast.error(`Failed to apply template: ${errMessage(err)}`);
      onUseTemplate(draftFromTemplate(t));
    }
  };

  if (loading) return <p className="text-zinc-500">Loading templates…</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold flex-1">Templates</h1>
        <button
          onClick={() => setEditing({ id: null, draft: emptyDraft() })}
          className={btnPrimary}
        >
          <Plus size={16} /> Create template
        </button>
      </div>

      {editing && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-black/70 p-4">
          <div className="mx-auto max-w-4xl rounded-xl bg-zinc-950 border border-zinc-800 p-5 my-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">
                {editing.id ? 'Edit template' : 'New template'}
              </h2>
              <button onClick={() => setEditing(null)} aria-label="Close" className="rounded-md border border-zinc-700 p-1.5 hover:bg-zinc-800">
                <X size={16} />
              </button>
            </div>
            <CrawlForm
              initial={editing.draft}
              onSubmit={save}
              submitLabel={editing.id ? 'Save changes' : 'Create template'}
              submitting={saving}
              showDescription
              showTestPanel
              onCancel={() => setEditing(null)}
            />
          </div>
        </div>
      )}

      {templates.length === 0 ? (
        <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-8 text-center">
          <p className="text-zinc-400">No templates yet — create one to reuse a crawl setup.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {templates.map((t) => (
            <div key={t.id} className="rounded-xl bg-zinc-900 border border-zinc-800 p-5 flex flex-col">
              <h2 className="font-semibold text-lg">{t.name}</h2>
              {t.description && <p className="text-sm text-zinc-400 mt-1">{t.description}</p>}
              <div className="flex flex-wrap gap-2 mt-3 text-xs text-zinc-400">
                <span className="rounded-full bg-zinc-800 border border-zinc-700 px-2.5 py-0.5">Engine: {t.engine}</span>
                <span className="rounded-full bg-zinc-800 border border-zinc-700 px-2.5 py-0.5">{t.fields.length} fields</span>
                <span className="rounded-full bg-zinc-800 border border-zinc-700 px-2.5 py-0.5">{t.seedUrls.length} seed URL{t.seedUrls.length === 1 ? '' : 's'}</span>
              </div>
              <p className="text-xs text-zinc-500 mt-3">Updated {formatDate(t.updatedAt)}</p>
              <div className="flex gap-2 mt-4">
                <button onClick={() => void doUse(t)} className={btnPrimary}>
                  <Play size={14} /> Use template
                </button>
                <button
                  onClick={() => setEditing({ id: t.id, draft: draftFromTemplate(t) })}
                  className={btnSecondary}
                >
                  <Pencil size={14} /> Edit
                </button>
                <button
                  onClick={() => void doDelete(t)}
                  aria-label={`Delete ${t.name}`}
                  className="rounded-md bg-red-600 px-3 py-2 text-sm text-white hover:bg-red-500"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
