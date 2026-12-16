import { useEffect, useMemo, useState } from 'react';
import { StoreProvider, useStore } from './data/store';
import { SheetsBackend } from './data/sheetsBackend';
import { DemoBackend } from './data/demoBackend';
import { extractSheetId, getConfig, loadConfig, saveLocalConfig, type AppConfig } from './data/config';
import { getEmail, getRole, hasValidToken, initAuth, isServerMode, isStaff, passcodeSignIn, setClientId, signIn, signOut } from './data/googleAuth';
import type { Backend } from './data/backend';
import { applyUpdate, useUpdateState } from './update';
import { CheckIn } from './pages/CheckIn';
import { MeetingNotice } from './staff/live';
import { People } from './pages/People';
import { History } from './pages/History';
import { Reports } from './pages/Reports';
import { Settings } from './pages/Settings';
import { Icon } from './components/ui';
import { StaffProvider, useStaff } from './staff/store';
import { AgendaPage, PastMeetings } from './staff/Agenda';
import { SchedProvider, useSched } from './sched/store';
import { SchedPage } from './sched/pages';
import { SvcProvider, useCanEditServices, useSvc } from './services/store';
import { ServicesPage, TeamApp } from './services';
import { TasksPage } from './staff/Tasks';
import { todayStr } from './util';

type Mode = 'demo' | 'sheets' | '';

/** Opens the part of FC Hub you used last (coordinators start in the Scheduler, the team passcode in Services). */
const startPath = () => {
  const p = localStorage.getItem('ca.part');
  if (getRole() === 'team') return '/services';
  if (getRole() === 'coordinator') return p === 'services' ? '/services' : '/sched';
  return p === 'staff' ? '/staff' : p === 'sched' ? '/sched' : p === 'services' ? '/services' : '/checkin';
};

function useHashRoute() {
  const [hash, setHash] = useState(() => location.hash.slice(1) || startPath());
  useEffect(() => {
    const h = () => setHash(location.hash.slice(1) || startPath());
    window.addEventListener('hashchange', h);
    return () => window.removeEventListener('hashchange', h);
  }, []);
  const [path, query] = hash.split('?');
  const params = new URLSearchParams(query || '');
  const navigate = (p: string) => {
    location.hash = p;
    window.scrollTo(0, 0);
  };
  return { path, params, navigate };
}

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem('ca.mode') as Mode) || '');
  const [signedIn, setSignedIn] = useState(hasValidToken());

  useEffect(() => {
    Promise.all([loadConfig(), initAuth()]).then(([c, auth]) => {
      setClientId(c.googleClientId);
      setSignedIn(auth.signedIn);
      // Already signed in on this device: open the real data (unless they chose the demo)
      if (auth.server && auth.signedIn && localStorage.getItem('ca.mode') !== 'demo') {
        localStorage.setItem('ca.mode', 'sheets');
        setModeState('sheets');
      }
      setConfig(c);
    });
  }, []);

  const setMode = (m: Mode) => {
    if (m) localStorage.setItem('ca.mode', m);
    else localStorage.removeItem('ca.mode');
    setModeState(m);
  };

  const backend = useMemo<Backend | null>(() => {
    if (!config) return null;
    if (mode === 'demo') return new DemoBackend();
    // Browser mode can usually refresh silently if we know who they are; server mode knows for sure.
    if (mode === 'sheets' && config.spreadsheetId && (signedIn || (!isServerMode() && getEmail()))) return new SheetsBackend(config.spreadsheetId);
    return null;
  }, [mode, config, signedIn]);

  if (!config) return <div className="splash">Loading…</div>;

  // Team passcode: plans and songs to look at, nothing else (these devices have no access to the sheet)
  if (mode === 'sheets' && signedIn && getRole() === 'team')
    return (
      <TeamView
        onSignOut={async () => {
          await signOut();
          setSignedIn(false);
          setMode('');
        }}
      />
    );

  if (!backend) {
    return (
      <Welcome
        config={config}
        onDemo={() => setMode('demo')}
        onSignedIn={(c) => {
          setConfig(c);
          setSignedIn(true);
          setMode('sheets');
        }}
      />
    );
  }

  return (
    <StoreProvider backend={backend} key={mode + config.spreadsheetId}>
      <Shell
        config={config}
        onSignOut={async () => {
          if (backend.kind === 'sheets') await signOut();
          setSignedIn(false);
          setMode('');
        }}
        onSwitchToReal={() => setMode('')}
      />
    </StoreProvider>
  );
}

function TeamView({ onSignOut }: { onSignOut: () => void }) {
  return <TeamApp {...useHashRoute()} onSignOut={onSignOut} banner={<UpdateBanner />} />;
}

function Welcome(props: { config: AppConfig; onDemo: () => void; onSignedIn: (c: AppConfig) => void }) {
  return isServerMode() ? <PasscodeWelcome {...props} /> : <GoogleWelcome {...props} />;
}

function Logo() {
  return (
    <div className="logo">
      <img src="./logo.png" alt="" width="96" height="96" />
    </div>
  );
}

/** Live site: sign in with your name + the church passcode. */
function PasscodeWelcome({ config, onDemo, onSignedIn }: { config: AppConfig; onDemo: () => void; onSignedIn: (c: AppConfig) => void }) {
  const [name, setName] = useState(() => getEmail());
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!name.trim()) return setErr('Please enter your name.');
    if (!code.trim()) return setErr('Please enter the passcode.');
    setBusy(true);
    try {
      await passcodeSignIn(name.trim(), code);
      localStorage.setItem('ca.mode', 'sheets');
      onSignedIn(getConfig());
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="welcome">
      <form className="welcome-card" onSubmit={go}>
        <Logo />
        <h1>{config.churchName}</h1>
        <p className="muted">FC Hub</p>
        <div className="setup">
          <label className="field">
            <span>Your name</span>
            <input value={name} autoComplete="name" autoCapitalize="words" placeholder="e.g. Sarah Smith" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Passcode</span>
            <input value={code} type="password" autoComplete="current-password" onChange={(e) => setCode(e.target.value)} />
          </label>
        </div>
        <button className="btn primary big" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        {err && <p className="error">{err}</p>}
        <p className="muted small">Use the passcode you were given: church, staff, worship and tech team, or your own Scheduler coordinator code. You'll stay signed in on this device, and your name is recorded with any changes you make.</p>
        <hr />
        <button className="btn" type="button" onClick={onDemo}>
          Try it with sample data
        </button>
        <a className="muted small" href="./privacy.html">
          Privacy policy
        </a>
      </form>
    </div>
  );
}

/** Fallback (e.g. running on your own computer): personal Google sign-in. */
function GoogleWelcome({ config, onDemo, onSignedIn }: { config: AppConfig; onDemo: () => void; onSignedIn: (c: AppConfig) => void }) {
  const [clientId, setClientIdField] = useState(config.googleClientId);
  const [sheet, setSheet] = useState(config.spreadsheetId);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const needsSetup = !config.googleClientId || !config.spreadsheetId;
  const [showSetup, setShowSetup] = useState(needsSetup);

  const go = async () => {
    setErr('');
    const id = extractSheetId(sheet);
    if (!clientId.trim() || !id) {
      setErr('Enter both the Google Client ID and the Google Sheet link.');
      setShowSetup(true);
      return;
    }
    if (clientId.trim() !== config.googleClientId || id !== config.spreadsheetId) saveLocalConfig({ googleClientId: clientId.trim(), spreadsheetId: id });
    setClientId(clientId.trim());
    setBusy(true);
    try {
      localStorage.setItem('ca.mode', 'sheets');
      await signIn(clientId.trim());
      onSignedIn(getConfig());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="welcome">
      <div className="welcome-card">
        <Logo />
        <h1>{config.churchName}</h1>
        <p className="muted">FC Hub</p>
        <button className="btn primary big" onClick={go} disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in with Google'}
        </button>
        {err && <p className="error">{err}</p>}
        <p className="muted small">Only people the Google Sheet is shared with can see or change the data.</p>
        {showSetup ? (
          <div className="setup">
            <label className="field">
              <span>Google OAuth Client ID</span>
              <input value={clientId} placeholder="1234-abc.apps.googleusercontent.com" onChange={(e) => setClientIdField(e.target.value)} />
            </label>
            <label className="field">
              <span>Google Sheet link</span>
              <input value={sheet} placeholder="https://docs.google.com/spreadsheets/d/…" onChange={(e) => setSheet(e.target.value)} />
            </label>
            <p className="muted small">See SETUP.md for how to get these. You can also put them in config.json so nobody has to type them.</p>
          </div>
        ) : (
          <button className="link" onClick={() => setShowSetup(true)}>
            Change connection settings
          </button>
        )}
        <hr />
        <button className="btn" onClick={onDemo}>
          Try it with sample data
        </button>
      </div>
    </div>
  );
}

const STAFF_TABS = [
  { path: '/staff', label: 'Agenda', icon: 'clipboard' },
  { path: '/staff/tasks', label: 'Tasks', icon: 'check' },
  { path: '/staff/past', label: 'Past', icon: 'sort' },
  { path: '/settings', label: 'Settings', icon: 'gear' },
];

const PARTS = [
  { id: 'attendance', label: 'Attendance', path: '/checkin' },
  { id: 'staff', label: 'Staff Meetings', path: '/staff' },
  { id: 'sched', label: 'Scheduler', path: '/sched' },
  { id: 'services', label: 'Services', path: '/services' },
] as const;

const SCHED_TABS = [
  { path: '/sched', label: 'Sunday', icon: 'calendar' },
  { path: '/sched/team', label: 'Teams', icon: 'clipboard' },
  { path: '/sched/people', label: 'People', icon: 'users' },
  { path: '/sched/setup', label: 'Setup', icon: 'edit' },
  { path: '/settings', label: 'Settings', icon: 'gear' },
];
const SVC_TABS = [
  { path: '/services', label: 'Plans', icon: 'calendar' },
  { path: '/services/songs', label: 'Songs', icon: 'music' },
  { path: '/services/matrix', label: 'Matrix', icon: 'grid' },
  { path: '/services/setup', label: 'Templates', icon: 'clipboard' },
  { path: '/settings', label: 'Settings', icon: 'gear' },
];
type Part = (typeof PARTS)[number]['id'];

const TABS = [
  { path: '/checkin', label: 'Check-in', icon: 'clipboard' },
  { path: '/people', label: 'People', icon: 'users' },
  { path: '/history', label: 'History', icon: 'calendar' },
  { path: '/reports', label: 'Reports', icon: 'chart' },
  { path: '/settings', label: 'Settings', icon: 'gear' },
];

function UpdateBanner() {
  const { available, unsaved } = useUpdateState();
  if (!available) return null;
  return (
    <div className="banner update">
      {unsaved ? (
        'A new version is ready. Submit your check-ins first, then update.'
      ) : (
        <>
          A new version is ready.{' '}
          <button className="btn sm primary" onClick={applyUpdate}>
            Update now
          </button>
        </>
      )}
    </div>
  );
}

function Shell(props: { config: AppConfig; onSignOut: () => void; onSwitchToReal: () => void }) {
  const { backend, toast } = useStore();
  const route = useHashRoute();
  const coordinator = backend.kind !== 'demo' && getRole() === 'coordinator';
  const staff = !coordinator && (backend.kind === 'demo' || isStaff());
  // Settings is shared: it stays in whichever part you came from
  const [lastPart, setLastPart] = useState<Part>(() => {
    const p = localStorage.getItem('ca.part');
    return p === 'staff' || p === 'sched' || p === 'services' ? p : 'attendance';
  });
  const part: Part = coordinator
    ? route.path.startsWith('/services')
      ? 'services'
      : 'sched'
    : !staff
      ? 'attendance'
      : route.path.startsWith('/staff')
        ? 'staff'
        : route.path.startsWith('/sched')
          ? 'sched'
          : route.path.startsWith('/services')
            ? 'services'
          : route.path === '/settings'
            ? lastPart
            : 'attendance';
  useEffect(() => {
    if (route.path === '/settings') return;
    setLastPart(part);
    localStorage.setItem('ca.part', part);
  }, [part, route.path]);
  // a volunteer who follows a staff link lands on check-in; coordinators stay in the Scheduler
  useEffect(() => {
    const at = (p: string) => route.path.startsWith(p);
    if (coordinator && !at('/sched') && !at('/services')) route.navigate('/sched');
    else if (!staff && !coordinator && (at('/staff') || at('/sched') || at('/services'))) route.navigate('/checkin');
    else if (route.path === '/staff/schedule') route.navigate('/sched/team');
  }, [staff, coordinator, route.path]); // eslint-disable-line react-hooks/exhaustive-deps
  const demo = backend.kind === 'demo';
  return (
    <StaffProvider demo={demo} sheetId={props.config.staffSpreadsheetId} active={staff && (part === 'staff' || demo)} onError={(m) => toast(m, 'error')}>
      <SchedProvider demo={demo} sheetId={props.config.spreadsheetId} active={(staff || coordinator) && part !== 'attendance'} onError={(m) => toast(m, 'error')}>
        <SvcProvider demo={demo} sheetId={props.config.spreadsheetId} active={(staff || coordinator) && part === 'services'} onError={(m) => toast(m, 'error')}>
          <ShellBody {...props} route={route} part={part} staff={staff} coordinator={coordinator} />
        </SvcProvider>
      </SchedProvider>
    </StaffProvider>
  );
}

function PartSwitcher({ part, staff, coordinator, onPick }: { part: Part; staff: boolean; coordinator: boolean; onPick: (p: Part) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [open]);
  const label = PARTS.find((p) => p.id === part)!.label;
  const parts = coordinator ? PARTS.filter((p) => p.id === 'sched' || p.id === 'services') : PARTS;
  if (!staff && !coordinator) return <span className="brand">FC Hub</span>;
  return (
    <div className="part-switch">
      <button
        className="part-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        <span className="brand">FC Hub</span>
        <span className="part-name">{label}</span>
        <span className="caret">▾</span>
      </button>
      {open && (
        <div className="part-menu" role="menu">
          {parts.map((p) => (
            <button key={p.id} role="menuitemradio" aria-checked={p.id === part} className={p.id === part ? 'on' : ''} onClick={() => onPick(p.id)}>
              {p.label}
              {p.id === part && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function StaffPage({ path, params, navigate }: ReturnType<typeof useHashRoute>) {
  const { configured, ready, error, reload } = useStaff();
  if (!configured)
    return (
      <div className="page">
        <div className="card notice">
          <b>Staff Meetings isn't connected to its Google Sheet yet.</b>
          <p>Add the staff sheet's ID to config.json as "staffSpreadsheetId" (see SETUP.md).</p>
        </div>
      </div>
    );
  if (error)
    return (
      <div className="page">
        <div className="card notice error-card">
          <b>Couldn't load Staff Meetings</b>
          <p>{error}</p>
          <div className="btn-row">
            <button className="btn primary" onClick={() => reload()}>
              Try again
            </button>
          </div>
        </div>
      </div>
    );
  if (!ready) return <div className="splash">Loading staff meetings…</div>;
  if (path === '/staff/tasks') return <TasksPage />;
  if (path === '/staff/past') return <PastMeetings onNavigate={navigate} />;
  const date = params.get('date') || todayStr();
  return <AgendaPage key={date} date={date} onNavigate={navigate} />;
}

function ShellBody({ config, onSignOut, onSwitchToReal, route, part, staff, coordinator }: { config: AppConfig; onSignOut: () => void; onSwitchToReal: () => void; route: ReturnType<typeof useHashRoute>; part: Part; staff: boolean; coordinator: boolean }) {
  const { loading, error, toasts, toast, authExpired, reload, saving, backend } = useStore();
  const staffStore = useStaff();
  const schedStore = useSched();
  const svcStore = useSvc();
  const svcEdit = useCanEditServices();
  const { path, params, navigate } = route;
  const [reconnecting, setReconnecting] = useState(false);

  const reconnect = async () => {
    // Passcode sign-in ended (signed out elsewhere or passcode changed): back to the sign-in screen
    if (isServerMode()) return onSignOut();
    setReconnecting(true);
    try {
      await signIn(config.googleClientId);
      await reload();
    } catch {
      /* stays on banner */
    } finally {
      setReconnecting(false);
    }
  };

  const refresh = () => {
    if (part === 'staff') return staffStore.reload();
    if (part === 'sched') return schedStore.reload();
    if (part === 'services') return Promise.all([svcStore.reload(), schedStore.reload()]);
    return reload();
  };
  const svcTabs = svcEdit ? SVC_TABS : SVC_TABS.filter((t) => t.path !== '/services/setup');
  const tabs = (part === 'staff' ? STAFF_TABS : part === 'sched' ? SCHED_TABS : part === 'services' ? svcTabs : TABS).filter((t) => !coordinator || t.path !== '/settings');

  const sheetUrl = `https://docs.google.com/spreadsheets/d/${config.spreadsheetId}/edit`;

  let page;
  if (loading) page = <div className="splash">Loading attendance data…</div>;
  else if (error)
    page = (
      <div className="page">
        <div className="card notice error-card">
          <b>Couldn't load data</b>
          <p>{error}</p>
          <div className="btn-row">
            {authExpired ? (
              <button className="btn primary" onClick={reconnect} disabled={reconnecting}>
                Sign in again
              </button>
            ) : (
              <button className="btn primary" onClick={() => reload()}>
                Try again
              </button>
            )}
            <button className="btn" onClick={onSignOut}>
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  else if (part === 'staff' && path !== '/settings') page = <StaffPage {...route} />;
  else if (part === 'services' && path !== '/settings') page = <ServicesPage {...route} toast={toast} />;
  else if (part === 'sched' && (path !== '/settings' || coordinator)) page = <SchedPage path={path} params={params} navigate={navigate} onSignOut={onSignOut} />;
  else if (path === '/people') page = <People />;
  else if (path === '/history') page = <History onNavigate={navigate} />;
  else if (path === '/reports') page = <Reports />;
  else if (path === '/settings') page = <Settings onSignOut={onSignOut} onSwitchToReal={onSwitchToReal} sheetUrl={sheetUrl} />;
  else page = <CheckIn key={params.get('event') ?? 'today'} eventId={params.get('event') ?? undefined} onNavigate={navigate} />;

  return (
    <div className="app">
      <header className="topbar">
        <img className="brand-logo" src="./logo.png" alt="" width="32" height="32" />
        <PartSwitcher part={part} staff={staff} coordinator={coordinator} onPick={(p) => navigate(PARTS.find((x) => x.id === p)!.path)} />
        {backend.kind === 'demo' && <span className="chip sm demo">Demo</span>}
        <span className="spacer" />
        {staff && <MeetingNotice sheetId={config.staffSpreadsheetId} demo={backend.kind === 'demo'} inStaff={part === 'staff'} onOpen={navigate} />}
        {(saving || staffStore.saving || schedStore.saving || svcStore.saving) && <span className="saving">Saving…</span>}
        <button className="icon-btn" onClick={refresh} aria-label="Refresh data" title="Refresh">
          <Icon name="refresh" size={18} />
        </button>
      </header>
      <UpdateBanner />
      {authExpired && !error && (
        <div className="banner">
          Your Google sign-in expired.{' '}
          <button className="btn sm primary" onClick={reconnect} disabled={reconnecting}>
            Sign in again
          </button>
        </div>
      )}
      <main>{page}</main>
      <nav className="tabbar">
        {tabs.map((t) => (
          <button key={t.path} className={path === t.path || (t === tabs[0] && !tabs.some((x) => x.path === path)) ? 'on' : ''} onClick={() => navigate(t.path)}>
            <Icon name={t.icon} size={22} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
