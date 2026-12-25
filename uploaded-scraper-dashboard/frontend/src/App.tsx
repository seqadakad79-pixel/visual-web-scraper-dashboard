import { useState } from 'react';
import { Globe, History, LayoutDashboard, PlusCircle, Save } from 'lucide-react';
import Dashboard from './views/Dashboard';
import NewCrawl from './views/NewCrawl';
import Jobs from './views/Jobs';
import JobDetail from './views/JobDetail';
import Templates from './views/Templates';
import { draftFromTemplate, type CrawlDraft } from './components/CrawlForm';
import type { Job } from './types';

export type View = 'dashboard' | 'new' | 'jobs' | 'templates' | 'job-detail';

const NAV: { id: View; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'new', label: 'New Crawl', icon: PlusCircle },
  { id: 'jobs', label: 'Jobs', icon: History },
  { id: 'templates', label: 'Templates', icon: Save },
];

export default function App() {
  const [view, setView] = useState<View>('dashboard');
  const [jobId, setJobId] = useState<string | null>(null);
  const [crawlDraft, setCrawlDraft] = useState<CrawlDraft | null>(null);
  const [draftKey, setDraftKey] = useState(0);
  const [mobileNav, setMobileNav] = useState(false);

  const goJobDetail = (id: string) => {
    setJobId(id);
    setView('job-detail');
    setMobileNav(false);
  };

  const goNewCrawl = (draft: CrawlDraft | null = null) => {
    setCrawlDraft(draft);
    setDraftKey((k) => k + 1);
    setView('new');
    setMobileNav(false);
  };

  const go = (v: View) => {
    if (v === 'new') goNewCrawl(null);
    else {
      setView(v);
      setMobileNav(false);
    }
  };

  const rerunToForm = (job: Job) => goNewCrawl(draftFromTemplate({
    ...job,
    description: '',
  }));

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex">
      {/* Sidebar */}
      <aside className="hidden md:flex w-60 shrink-0 flex-col border-r border-zinc-800 bg-zinc-900/50 p-4">
        <div className="flex items-center gap-2 px-2 py-3">
          <Globe size={22} className="text-emerald-400" />
          <span className="font-bold text-lg">Scraper Dashboard</span>
        </div>
        <nav className="mt-4 space-y-1">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => go(id)}
              className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                view === id || (id === 'jobs' && view === 'job-detail')
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              <Icon size={18} /> {label}
            </button>
          ))}
        </nav>
        <p className="mt-auto text-xs text-zinc-600 px-2">
          Backend: {import.meta.env.VITE_API_URL || 'same origin (/api)'}
        </p>
      </aside>

      {/* Main */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="md:hidden flex items-center gap-2 border-b border-zinc-800 bg-zinc-900/50 px-4 py-3">
          <Globe size={20} className="text-emerald-400" />
          <span className="font-bold flex-1">Scraper Dashboard</span>
          <button
            onClick={() => setMobileNav((v) => !v)}
            className="rounded-md border border-zinc-700 px-3 py-1.5 text-sm"
            aria-label="Toggle navigation"
          >
            Menu
          </button>
        </header>
        {mobileNav && (
          <nav className="md:hidden border-b border-zinc-800 bg-zinc-900 p-2 space-y-1">
            {NAV.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => go(id)}
                className="w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-zinc-200 hover:bg-zinc-800"
              >
                <Icon size={16} /> {label}
              </button>
            ))}
          </nav>
        )}
        <main className="flex-1 p-4 md:p-8 max-w-6xl w-full mx-auto">
          {view === 'dashboard' && <Dashboard onViewJob={goJobDetail} />}
          {view === 'new' && (
            <NewCrawl
              initialDraft={crawlDraft}
              draftKey={draftKey}
              onCreated={goJobDetail}
            />
          )}
          {view === 'jobs' && <Jobs onViewJob={goJobDetail} onRerun={rerunToForm} />}
          {view === 'job-detail' && jobId && (
            <JobDetail jobId={jobId} onBack={() => setView('jobs')} />
          )}
          {view === 'templates' && <Templates onUseTemplate={(d) => goNewCrawl(d)} />}
        </main>
      </div>
    </div>
  );
}
