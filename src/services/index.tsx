// Services: picks the page. ServicesPage is the part inside FC Hub; TeamApp is the whole app for
// someone signed in with the team passcode (looking only).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LiveBackend } from '../data/liveStore';
import type { RawRow } from '../data/schema';
import { AuthError, getEmail } from '../data/googleAuth';
import { Icon } from '../components/ui';
import { SchedProvider, useSched } from '../sched/store';
import { SvcProvider, SvcUiProvider, useCanEditServices, useSvc, type SvcUi } from './store';
import { PlanPage, PlansList } from './plans';
import { Songs } from './songs';
import { Matrix } from './matrix';
import { Setup } from './setup';

interface Route {
  path: string;
  params: URLSearchParams;
  navigate: (p: string) => void;
}
type Toast = SvcUi['toast'];

function Pages({ path, params }: Omit<Route, 'navigate'>) {
  if (path === '/services/plan') return <PlanPage key={params.get('id')} id={params.get('id') || ''} />;
  if (path === '/services/songs') return <Songs />;
  if (path === '/services/matrix') return <Matrix />;
  return <PlansList />;
}

function Gate({ children }: { children: ReactNode }) {
  const svc = useSvc();
  const sched = useSched();
  const error = svc.error || sched.error;
  if (!svc.configured)
    return (
      <div className="page">
        <div className="card notice">
          <b>Services isn't connected to the Google Sheet yet.</b>
        </div>
      </div>
    );
  if (error)
    return (
      <div className="page">
        <div className="card notice error-card">
          <b>Couldn't load Services</b>
          <p>{error}</p>
          <div className="btn-row">
            <button
              className="btn primary"
              onClick={() => {
                svc.reload();
                sched.reload();
              }}
            >
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  if (!svc.ready || !sched.ready) return <div className="splash">Loading services…</div>;
  return <>{children}</>;
}

export function ServicesPage({ path, params, navigate, toast }: Route & { toast: Toast }) {
  const can = useCanEditServices();
  const [preview, setPreview] = useState(false);
  const canEdit = can && !preview;
  const ui = useMemo<SvcUi>(() => ({ canEdit, toast, navigate, setPreview }), [canEdit, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <SvcUiProvider value={ui}>
      {preview && (
        <div className="banner no-print">
          This is what volunteers see.{' '}
          <button
            className="btn sm"
            onClick={() => {
              setPreview(false);
              navigate('/services/setup');
            }}
          >
            Back to editing
          </button>
        </div>
      )}
      <Gate>{path === '/services/setup' && canEdit ? <Setup /> : <Pages path={path} params={params} />}</Gate>
    </SvcUiProvider>
  );
}

// ---------------- volunteers (team passcode) ----------------

/** Reads plans, songs and who's serving from /api/services/view. It can't write anything. */
function viewBackend(): LiveBackend {
  let last: { at: number; data: Promise<Record<string, RawRow[]>> } | null = null;
  const load = async () => {
    const r = await fetch('/api/services/view', { cache: 'no-store', credentials: 'same-origin' });
    if (r.status === 401) throw new AuthError('Please sign in again.');
    if (!r.ok) throw new Error("The plans couldn't be loaded. Check your connection and try again.");
    return (await r.json()).tables as Record<string, RawRow[]>;
  };
  const no = async () => {
    throw new Error('You can look at plans but not change them.');
  };
  return {
    init: async () => {},
    // the plans and the schedule load together, so share one request
    loadAll: () => {
      if (!last || Date.now() - last.at > 3000) {
        const data = load();
        last = { at: Date.now(), data };
        data.catch(() => (last = null));
      }
      return last.data;
    },
    upsert: no,
    patch: no,
    remove: no,
    userEmail: getEmail,
  };
}

const TEAM_TABS = [
  { path: '/services', label: 'Plans', icon: 'calendar' },
  { path: '/services/songs', label: 'Songs', icon: 'music' },
];

export function TeamApp({ path, params, navigate, onSignOut, banner }: Route & { onSignOut: () => void; banner: ReactNode }) {
  const backend = useMemo(viewBackend, []);
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const toast = useCallback<Toast>((text) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  useEffect(() => {
    if (!path.startsWith('/services')) navigate('/services');
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  const ui = useMemo<SvcUi>(() => ({ canEdit: false, toast, navigate }), [toast]); // eslint-disable-line react-hooks/exhaustive-deps
  const onError = useCallback((m: string) => toast(m, 'error'), [toast]);
  return (
    <SchedProvider demo={false} sheetId="" backend={backend} active onError={onError}>
      <SvcProvider demo={false} sheetId="" backend={backend} active onError={onError}>
        <SvcUiProvider value={ui}>
          <div className="app">
            <header className="topbar">
              <img className="brand-logo" src="./logo.png" alt="" width="32" height="32" />
              <span className="part-btn static">
                <span className="brand">FC Hub</span>
                <span className="part-name">Services</span>
              </span>
              <span className="spacer" />
              <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={onSignOut}>
                <Icon name="logout" size={18} />
              </button>
            </header>
            {banner}
            <main>
              <Gate>
                <Pages path={path} params={params} />
              </Gate>
            </main>
            <nav className="tabbar">
              {TEAM_TABS.map((t, i) => (
                <button key={t.path} className={path === t.path || (i === 0 && path !== TEAM_TABS[1].path) ? 'on' : ''} onClick={() => navigate(t.path)}>
                  <Icon name={t.icon} size={22} />
                  <span>{t.label}</span>
                </button>
              ))}
            </nav>
            <div className="toasts" aria-live="polite">
              {toasts.map((t) => (
                <div key={t.id} className="toast">
                  {t.text}
                </div>
              ))}
            </div>
          </div>
        </SvcUiProvider>
      </SvcProvider>
    </SchedProvider>
  );
}
