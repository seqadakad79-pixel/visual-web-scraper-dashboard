import { useEffect, useState } from 'react';
import CrawlForm, { emptyDraft, type CrawlDraft } from '../components/CrawlForm';
import { api } from '../lib/api';
import { errMessage, useToast } from '../lib/toast';
import type { CreateJobBody, Template } from '../types';

export default function NewCrawl({
  initialDraft,
  draftKey,
  onCreated,
}: {
  initialDraft: CrawlDraft | null;
  draftKey: number;
  onCreated: (jobId: string) => void;
}) {
  const toast = useToast();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [draft, setDraft] = useState<CrawlDraft>(initialDraft ?? emptyDraft());
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api.listTemplates().catch(() => {
      // Templates are optional for the form; failure is non-fatal.
      setTemplates([]);
    }).then((t) => {
      if (t) setTemplates(t);
    });
  }, []);

  // When the parent hands a new draft (e.g. "Use template"), replace the form.
  useEffect(() => {
    setDraft(initialDraft ?? emptyDraft());
    setSelectedTemplate('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  const loadTemplate = async (id: string) => {
    setSelectedTemplate(id);
    if (!id) return;
    try {
      const applied = await api.applyTemplate(id);
      setDraft({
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
      toast.success(`Template “${applied.name}” loaded.`);
    } catch (err) {
      toast.error(`Failed to load template: ${errMessage(err)}`);
    }
  };

  const submit = async (d: CrawlDraft) => {
    setSubmitting(true);
    try {
      const body: CreateJobBody = {
        name: d.name,
        seedUrls: d.seedUrls,
        includePatterns: d.includePatterns,
        excludePatterns: d.excludePatterns,
        engine: d.engine,
        maxPages: d.settings.maxPages,
        maxDepth: d.settings.maxDepth,
        concurrency: d.settings.concurrency,
        delayMs: d.settings.delayMs,
        respectRobots: d.settings.respectRobots,
        timeoutMs: d.settings.timeoutMs,
        extractFromAllPages: d.settings.extractFromAllPages,
        fields: d.fields,
        dedupe: d.dedupe,
      };
      const job = await api.createJob(body);
      toast.success(`Crawl “${job.name}” created.`);
      onCreated(job.id);
    } catch (err) {
      toast.error(`Failed to create job: ${errMessage(err)}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">New Crawl</h1>
      <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-5">
        <label className="block">
          <span className="text-sm text-zinc-400">Load template</span>
          <select
            value={selectedTemplate}
            onChange={(e) => void loadTemplate(e.target.value)}
            className="w-full mt-1"
          >
            <option value="">— No template —</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <CrawlForm
        key={`${draftKey}-${selectedTemplate}`}
        initial={draft}
        onSubmit={submit}
        submitLabel="Start crawl"
        submitting={submitting}
        showTestPanel
      />
    </div>
  );
}
