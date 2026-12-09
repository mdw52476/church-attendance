// Staff Meetings data store (see data/liveStore.tsx for how shared editing works).
import { useMemo, type ReactNode } from 'react';
import { SheetsBackend } from '../data/sheetsBackend';
import { createLiveStore, type LiveBackend } from '../data/liveStore';
import { MemoryBackend } from './memoryBackend';
import { STAFF_SCHEMA, fromRawStaff, toRawStaff, type StaffDB } from './schema';

const live = createLiveStore<StaffDB & Record<string, { id: string }[]>>({
  name: 'staff',
  schema: STAFF_SCHEMA,
  fromRaw: (t, r) => fromRawStaff(t as keyof typeof STAFF_SCHEMA, r),
  toRaw: (t, o) => toRawStaff(t as keyof typeof STAFF_SCHEMA, o),
});

export const useStaff = live.useLive;

export function StaffProvider({ demo, sheetId, active, onError, children }: { demo: boolean; sheetId: string; active: boolean; onError: (msg: string) => void; children: ReactNode }) {
  const backend = useMemo<LiveBackend | null>(() => (demo ? new MemoryBackend() : sheetId ? new SheetsBackend(sheetId, STAFF_SCHEMA) : null), [demo, sheetId]);
  return (
    <live.Provider backend={backend} active={active} onError={onError}>
      {children}
    </live.Provider>
  );
}
