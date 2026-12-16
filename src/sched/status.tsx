// Confirmed / needs confirmed / needed marks, shared by the Scheduler, plans, the Matrix and the staff agenda.
import { Icon } from '../components/ui';
import { fmtDate, nowIso, todayStr } from '../util';
import { useSched } from './store';
import type { Assignment, Position } from './schema';

export const isConfirmed = (a: Assignment) => a.status === 'confirmed';
/** How many more people a spot needs. A spot for any number of people needs at least one. */
export const neededIn = (pos: Position, have: number) => (pos.slots > 0 ? Math.max(0, pos.slots - have) : have ? 0 : 1);

/**
 * Green check, or a yellow "Needs confirmed". Tapping it switches between the two when `editable`.
 * Past dates only show a check, since there's nothing left to confirm. `small` is a dot with no words.
 */
export function ConfirmMark({ a, editable = false, small = false }: { a: Assignment; editable?: boolean; small?: boolean }) {
  const { save } = useSched();
  const yes = isConfirmed(a);
  const past = a.date < todayStr();
  if (past && !yes) return null;
  const by = yes && a.statusBy ? ` by ${a.statusBy}${a.statusAt ? `, ${fmtDate(a.statusAt.slice(0, 10), { month: 'numeric', day: 'numeric' })}` : ''}` : '';
  const cls = yes ? 'confirm-mark yes' : `confirm-mark no ${small ? 'small' : ''}`;
  const body = yes ? <Icon name="check" size={13} /> : small ? null : 'Needs confirmed';
  if (!editable || past)
    return (
      <span className={cls} role="img" aria-label={yes ? 'Confirmed' : 'Needs confirmed'} title={yes ? `Confirmed${by}` : 'Needs confirmed'}>
        {body}
      </span>
    );
  return (
    <button
      type="button"
      className={cls}
      aria-label={yes ? `${a.name} is confirmed. Undo` : `Confirm ${a.name}`}
      title={yes ? `Confirmed${by}. Click to undo.` : `Click when ${a.name} has confirmed`}
      // not stamped as a schedule change, so it stays out of the staff meeting minutes
      onClick={() => save('SchedAssign', { ...a, status: yes ? '' : 'confirmed', statusAt: yes ? '' : nowIso() }, ['status', 'statusAt', 'statusBy'], 'statusBy').catch(() => {})}
    >
      {body}
    </button>
  );
}

/** Red "Needed: 2". */
export function Needed({ n, onClick }: { n: number; onClick?: () => void }) {
  if (n <= 0) return null;
  return onClick ? (
    <button type="button" className="needed" onClick={onClick}>
      Needed: {n}
    </button>
  ) : (
    <span className="needed">Needed: {n}</span>
  );
}
