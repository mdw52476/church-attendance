// Tasks: assigned to Matt, Brandon, Kaleigh, or other people / ministries; any task can be marked priority.
import { useMemo, useState } from 'react';
import { useStaff } from './store';
import { STAFF, TASK_STATUS, splitNames, type Assignee, type Task, type TaskStatus } from './schema';
import { Confirm, Empty, FilterChip, Icon, Modal, Segmented } from '../components/ui';
import { addDays, fmtDate, nowIso, todayStr, uid } from '../util';

const short = (name: string) => (STAFF.includes(name) ? name.split(' ')[0] : name);
const isOpen = (t: Task) => t.status !== 'done';
const byOrder = (a: Task, b: Task) => (a.due || '9999').localeCompare(b.due || '9999') || a.createdAt.localeCompare(b.createdAt);

export function newTask(assignees: string[] = []): Task {
  return { id: uid('t'), title: '', notes: '', assignees: assignees.join('; '), priority: false, status: 'not_started', due: '', createdBy: '', createdAt: nowIso(), updatedBy: '', updatedAt: '', doneAt: '' };
}

export function useTaskActions() {
  const { save, user } = useStaff();
  const setStatus = (t: Task, status: TaskStatus) => save('Tasks', { ...t, status, doneAt: status === 'done' ? nowIso() : '' }, ['status', 'doneAt']);
  return {
    setStatus,
    cycle: (t: Task) => setStatus(t, t.status === 'not_started' ? 'in_progress' : t.status === 'in_progress' ? 'done' : 'not_started'),
    togglePriority: (t: Task) => save('Tasks', { ...t, priority: !t.priority }, ['priority']),
    user,
  };
}

export function TaskRow({ t, onOpen, hideName }: { t: Task; onOpen: (t: Task) => void; hideName?: string }) {
  const a = useTaskActions();
  const names = splitNames(t.assignees).filter((n) => n !== hideName);
  const overdue = isOpen(t) && t.due && t.due < todayStr();
  return (
    <li className={`task-row ${t.status}`}>
      <button className={`box ${t.status === 'done' ? 'on' : ''}`} aria-label={t.status === 'done' ? 'Mark not done' : 'Mark done'} onClick={() => a.setStatus(t, t.status === 'done' ? 'not_started' : 'done')}>
        {t.status === 'done' && <Icon name="check" size={16} />}
      </button>
      <button className={`star ${t.priority ? 'on' : ''}`} aria-label={t.priority ? 'Remove priority' : 'Mark priority'} title="Priority" onClick={() => a.togglePriority(t)}>
        {t.priority ? '★' : '☆'}
      </button>
      <button className="task-main" onClick={() => onOpen(t)}>
        <span className="task-title">{t.title || <i className="muted">(untitled)</i>}</span>
        {t.notes && <span className="task-notes">{t.notes}</span>}
        <span className="task-meta">
          {names.map((n) => (
            <span key={n} className={`chip sm who-chip ${STAFF.includes(n) ? 'staff' : ''}`}>
              {short(n)}
            </span>
          ))}
          {t.due && <span className={`due ${overdue ? 'overdue' : ''}`}>Due {fmtDate(t.due, { month: 'short', day: 'numeric' })}</span>}
        </span>
      </button>
      <button className={`status-pill ${t.status}`} onClick={() => a.cycle(t)} title="Tap to change">
        {TASK_STATUS.find((s) => s.id === t.status)?.label}
      </button>
    </li>
  );
}

export function TaskList({ tasks, onOpen, hideName, empty }: { tasks: Task[]; onOpen: (t: Task) => void; hideName?: string; empty?: string }) {
  if (!tasks.length) return empty ? <p className="muted small">{empty}</p> : null;
  return (
    <ul className="task-list">
      {tasks.map((t) => (
        <TaskRow key={t.id} t={t} onOpen={onOpen} hideName={hideName} />
      ))}
    </ul>
  );
}

/** The agenda's Tasks section: Priority first, then each staff member, then everyone else. */
export function TaskBoard() {
  const { db } = useStaff();
  const [editing, setEditing] = useState<Task | null>(null);
  const open = db.Tasks.filter(isOpen).sort(byOrder);
  const others = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of open) {
      if (t.priority) continue;
      const names = splitNames(t.assignees);
      if (names.some((n) => STAFF.includes(n))) continue;
      for (const n of names.length ? names : ['Unassigned']) {
        if (!m.has(n)) m.set(n, []);
        m.get(n)!.push(t);
      }
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [open]);
  const recent = db.Tasks.filter((t) => t.status === 'done' && t.doneAt && t.doneAt.slice(0, 10) >= addDays(todayStr(), -14)).sort((a, b) => b.doneAt.localeCompare(a.doneAt));

  return (
    <div className="task-board">
      <TaskGroup title="★ Priority" tasks={open.filter((t) => t.priority)} onOpen={setEditing} onAdd={() => setEditing({ ...newTask(), priority: true })} empty="No priority tasks." />
      {STAFF.map((n) => {
        const mine = open.filter((t) => splitNames(t.assignees).includes(n));
        return (
          <TaskGroup
            key={n}
            title={n}
            tasks={mine.filter((t) => !t.priority)}
            onOpen={setEditing}
            onAdd={() => setEditing(newTask([n]))}
            hideName={n}
            empty={mine.length ? `Only priority tasks (${mine.length}) — see above.` : 'Nothing open.'}
          />
        );
      })}
      <TaskGroup title="Others" tasks={[]} onOpen={setEditing} onAdd={() => setEditing(newTask())}>
        {others.length ? (
          others.map(([name, list]) => (
            <div key={name} className="sub-group">
              <h5>{name}</h5>
              <TaskList tasks={list} onOpen={setEditing} hideName={name} />
            </div>
          ))
        ) : (
          <p className="muted small">No tasks for other people or ministries.</p>
        )}
      </TaskGroup>
      {recent.length > 0 && (
        <details className="done-list">
          <summary>Completed in the last 2 weeks ({recent.length})</summary>
          <TaskList tasks={recent} onOpen={setEditing} />
        </details>
      )}
      {editing && <TaskEditor task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TaskGroup({ title, tasks, onOpen, onAdd, hideName, empty, children }: { title: string; tasks: Task[]; onOpen: (t: Task) => void; onAdd: () => void; hideName?: string; empty?: string; children?: React.ReactNode }) {
  return (
    <div className="task-group">
      <div className="task-group-head">
        <h4>{title}</h4>
        <button className="btn sm ghost" onClick={onAdd}>
          <Icon name="plus" size={16} /> Add
        </button>
      </div>
      {children ?? <TaskList tasks={tasks} onOpen={onOpen} hideName={hideName} empty={empty} />}
    </div>
  );
}

/** Add or edit one task. */
export function TaskEditor({ task, onClose }: { task: Task; onClose: () => void }) {
  const { db, save, saveMany, remove, user } = useStaff();
  const isNew = !db.Tasks.some((t) => t.id === task.id);
  const [t, setT] = useState<Task>(task);
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<Assignee['kind']>('ministry');
  const [confirmDel, setConfirmDel] = useState(false);
  const names = splitNames(t.assignees);
  const others = db.Assignees.filter((a) => a.active).sort((a, b) => a.name.localeCompare(b.name));
  // names on this task that aren't staff or in the list (e.g. removed later) still show so they can be unticked
  const extra = names.filter((n) => !STAFF.includes(n) && !others.some((o) => o.name === n));

  const toggle = (n: string) => setT({ ...t, assignees: (names.includes(n) ? names.filter((x) => x !== n) : [...names, n]).join('; ') });

  const addAssignee = () => {
    const name = newName.trim();
    if (!name) return;
    const existing = db.Assignees.find((a) => a.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (!existing.active) saveMany('Assignees', [{ ...existing, active: true }]);
    } else saveMany('Assignees', [{ id: uid('as'), name, kind: newKind, active: true }]);
    const nm = existing?.name ?? name;
    if (!names.includes(nm)) setT({ ...t, assignees: [...names, nm].join('; ') });
    setNewName('');
    setAdding(false);
  };

  const submit = async () => {
    if (!t.title.trim()) return;
    const next = { ...t, title: t.title.trim(), createdBy: t.createdBy || user, doneAt: t.status === 'done' ? t.doneAt || nowIso() : '' };
    onClose();
    if (isNew) await save('Tasks', next);
    else {
      const changed = (Object.keys(next) as (keyof Task)[]).filter((k) => next[k] !== task[k]);
      if (changed.length) await save('Tasks', next, changed);
    }
  };

  return (
    <Modal
      title={isNew ? 'New task' : 'Edit task'}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button className="btn danger" onClick={() => setConfirmDel(true)}>
              Delete
            </button>
          )}
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={submit} disabled={!t.title.trim()}>
            Save
          </button>
        </>
      }
    >
      <label className="field">
        <span>Task</span>
        <input autoFocus={isNew} value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && submit()} placeholder="e.g. Get quote for gym floor" />
      </label>
      <div className="field">
        <span>Assigned to</span>
        <div className="pill-row">
          {STAFF.map((n) => (
            <button key={n} className={`pill ${names.includes(n) ? 'on' : ''}`} onClick={() => toggle(n)}>
              {n}
            </button>
          ))}
        </div>
        <div className="pill-row">
          {[...others.map((o) => o.name), ...extra].map((n) => (
            <button key={n} className={`pill ${names.includes(n) ? 'on' : ''}`} onClick={() => toggle(n)}>
              {n}
            </button>
          ))}
          {!adding && (
            <button className="pill add" onClick={() => setAdding(true)}>
              + Person or ministry
            </button>
          )}
        </div>
        {adding && (
          <div className="inline-add">
            <input autoFocus value={newName} placeholder="Name (e.g. Tonya, Media Team)" onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addAssignee()} />
            <Segmented
              value={newKind}
              onChange={setNewKind}
              options={[
                { id: 'person', label: 'Person' },
                { id: 'ministry', label: 'Ministry' },
              ]}
            />
            <button className="btn sm primary" onClick={addAssignee} disabled={!newName.trim()}>
              Add
            </button>
          </div>
        )}
      </div>
      <label className="check-line">
        <input type="checkbox" checked={t.priority} onChange={(e) => setT({ ...t, priority: e.target.checked })} /> ★ Priority
      </label>
      <div className="field">
        <span>Status</span>
        <Segmented value={t.status} onChange={(s) => setT({ ...t, status: s })} options={TASK_STATUS} />
      </div>
      <label className="field">
        <span>Due date (optional)</span>
        <input type="date" value={t.due} onChange={(e) => setT({ ...t, due: e.target.value })} />
      </label>
      <label className="field">
        <span>Notes</span>
        <textarea rows={4} value={t.notes} onChange={(e) => setT({ ...t, notes: e.target.value })} placeholder="Details, next steps, who's been contacted…" />
      </label>
      {!isNew && (
        <p className="muted small">
          Added {fmtDate(t.createdAt.slice(0, 10))}
          {t.createdBy ? ` by ${t.createdBy}` : ''}
          {t.updatedBy ? ` · last changed by ${t.updatedBy}` : ''}
        </p>
      )}
      {confirmDel && (
        <Confirm
          title="Delete task?"
          message={`“${task.title}” will be removed. To keep a record, mark it Completed instead.`}
          onConfirm={() => {
            onClose();
            remove('Tasks', task.id);
          }}
          onClose={() => setConfirmDel(false)}
        />
      )}
    </Modal>
  );
}

/** The Tasks tab: every task, filterable, plus the list of other people and ministries. */
export function TasksPage() {
  const { db } = useStaff();
  const [who, setWho] = useState<string>(() => localStorage.getItem('ca.taskWho') || 'all');
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const pick = (w: string) => {
    setWho(w);
    localStorage.setItem('ca.taskWho', w);
  };
  const list = db.Tasks.filter((t) => {
    if (!showDone && t.status === 'done') return false;
    const names = splitNames(t.assignees);
    if (who === 'priority') return t.priority;
    if (who === 'others') return !names.some((n) => STAFF.includes(n));
    if (who !== 'all') return names.includes(who);
    return true;
  }).sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || Number(b.priority) - Number(a.priority) || byOrder(a, b));

  return (
    <div className="page staff-page">
      <div className="page-head">
        <h1>Tasks</h1>
        <button className="btn primary" onClick={() => setEditing(newTask(STAFF.includes(who) ? [who] : []))}>
          <Icon name="plus" size={18} /> New task
        </button>
      </div>
      <div className="chip-scroll wrap">
        <FilterChip on={who === 'all'} onClick={() => pick('all')}>
          All
        </FilterChip>
        <FilterChip on={who === 'priority'} onClick={() => pick('priority')}>
          ★ Priority
        </FilterChip>
        {STAFF.map((n) => (
          <FilterChip key={n} on={who === n} onClick={() => pick(n)}>
            {short(n)}
          </FilterChip>
        ))}
        <FilterChip on={who === 'others'} onClick={() => pick('others')}>
          Others
        </FilterChip>
      </div>
      <label className="check-line small">
        <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show completed
      </label>
      <div className="card">{list.length ? <TaskList tasks={list} onOpen={setEditing} hideName={STAFF.includes(who) ? who : undefined} /> : <Empty>No tasks here.</Empty>}</div>
      <AssigneesCard />
      {editing && <TaskEditor task={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function AssigneesCard() {
  const { db, saveMany } = useStaff();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Assignee['kind']>('ministry');
  const [renaming, setRenaming] = useState<Assignee | null>(null);
  const [newName, setNewName] = useState('');
  const active = db.Assignees.filter((a) => a.active).sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  const count = (n: string) => db.Tasks.filter((t) => t.status !== 'done' && splitNames(t.assignees).includes(n)).length;

  const add = () => {
    const n = name.trim();
    if (!n || STAFF.includes(n)) return;
    const ex = db.Assignees.find((a) => a.name.toLowerCase() === n.toLowerCase());
    saveMany('Assignees', [ex ? { ...ex, active: true } : { id: uid('as'), name: n, kind, active: true }]);
    setName('');
  };

  const rename = () => {
    const a = renaming!;
    const n = newName.trim();
    setRenaming(null);
    if (!n || n === a.name) return;
    saveMany('Assignees', [{ ...a, name: n }]);
    const tasks = db.Tasks.filter((t) => splitNames(t.assignees).includes(a.name)).map((t) => ({ ...t, assignees: splitNames(t.assignees).map((x) => (x === a.name ? n : x)).join('; ') }));
    saveMany('Tasks', tasks);
  };

  return (
    <div className="card">
      <div className="card-head">
        <h3>Other people &amp; ministries</h3>
      </div>
      <p className="muted small">Tasks can be assigned to these as well as to Matt, Brandon and Kaleigh.</p>
      <ul className="assignee-list">
        {active.map((a) => (
          <li key={a.id}>
            <span className={`chip sm ${a.kind}`}>{a.kind === 'ministry' ? 'Ministry' : 'Person'}</span>
            <b>{a.name}</b>
            <span className="muted small">{count(a.name) ? `${count(a.name)} open` : ''}</span>
            <span className="spacer" />
            <button
              className="icon-btn sm"
              aria-label={`Rename ${a.name}`}
              onClick={() => {
                setRenaming(a);
                setNewName(a.name);
              }}
            >
              <Icon name="edit" size={16} />
            </button>
            <button className="icon-btn sm" aria-label={`Remove ${a.name}`} title="Remove from the list (their tasks stay)" onClick={() => saveMany('Assignees', [{ ...a, active: false }])}>
              <Icon name="x" size={16} />
            </button>
          </li>
        ))}
      </ul>
      <div className="inline-add">
        <input value={name} placeholder="Add a person or ministry" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { id: 'person', label: 'Person' },
            { id: 'ministry', label: 'Ministry' },
          ]}
        />
        <button className="btn sm primary" onClick={add} disabled={!name.trim()}>
          Add
        </button>
      </div>
      {renaming && (
        <Modal
          title={`Rename ${renaming.name}`}
          onClose={() => setRenaming(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRenaming(null)}>
                Cancel
              </button>
              <button className="btn primary" onClick={rename}>
                Save
              </button>
            </>
          }
        >
          <label className="field">
            <span>Name</span>
            <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && rename()} />
          </label>
          <p className="muted small">Their tasks move to the new name.</p>
        </Modal>
      )}
    </div>
  );
}
