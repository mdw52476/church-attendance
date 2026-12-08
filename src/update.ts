// Keeps the app up to date. A home-screen app is usually resumed rather than reloaded, so it can run an
// old copy for weeks. Each time the app is opened or brought back we compare the published page with
// the one running: if it changed, the app reloads itself, or shows a notice if someone is mid-task.

import { useSyncExternalStore } from 'react';

/** Built asset names (they change with every deploy). Empty when running in development. */
const fingerprint = (html: string) => [...new Set(html.match(/assets\/index-[\w-]+\.(?:js|css)/g) ?? [])].sort().join('|');

const running = fingerprint([...document.querySelectorAll('script[src], link[href]')].map((e) => e.getAttribute('src') ?? e.getAttribute('href')).join(' '));
const TRIED = 'ca.updateTried';

let state = { available: '', unsaved: false };
const listeners = new Set<() => void>();
const set = (next: Partial<typeof state>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};
export const useUpdateState = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

const unsavedWork = new Set<string>();
/** Screens call this while they hold unsaved or in-progress work, so the app never reloads over it. */
export function holdUpdates(key: string, on: boolean) {
  on ? unsavedWork.add(key) : unsavedWork.delete(key);
  if (state.unsaved !== unsavedWork.size > 0) set({ unsaved: unsavedWork.size > 0 });
}

const busy = () => unsavedWork.size > 0 || !!document.querySelector('.modal') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');

/** Loads the newest version. The changed address makes sure the phone doesn't reuse its saved copy. */
export function applyUpdate() {
  try {
    sessionStorage.setItem(TRIED, state.available);
  } catch {
    /* ignore */
  }
  const url = new URL(location.href);
  url.searchParams.set('v', Date.now().toString(36));
  location.replace(url);
}

/** True if a newer version is published. Throws when offline. */
export async function checkForUpdate(): Promise<boolean> {
  if (!running) return false;
  const res = await fetch(`./?check=${Date.now()}`, { cache: 'no-store' });
  const latest = res.ok ? fingerprint(await res.text()) : '';
  if (!latest) throw new Error('Could not check for updates');
  set({ available: latest === running ? '' : latest });
  return !!state.available;
}

let lastCheck = 0;
async function autoCheck(mayReload: boolean) {
  if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 20000) return;
  lastCheck = Date.now();
  try {
    if (!(await checkForUpdate()) || !mayReload || busy()) return;
    // one automatic try per version, so a problem can never cause a reload loop
    if (sessionStorage.getItem(TRIED) !== state.available) applyUpdate();
  } catch {
    /* offline: try again next time */
  }
}

export function startUpdateChecks() {
  const url = new URL(location.href);
  if (url.searchParams.has('v')) {
    url.searchParams.delete('v');
    history.replaceState(null, '', url);
  }
  if (!running) return;
  void autoCheck(true);
  document.addEventListener('visibilitychange', () => autoCheck(true));
  window.addEventListener('pageshow', () => autoCheck(true));
  // left open on screen: only show the notice, don't reload while someone is looking at it
  setInterval(() => autoCheck(false), 15 * 60 * 1000);
}
