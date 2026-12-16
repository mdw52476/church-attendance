// Templates and kinds of service.
import { useState } from 'react';
import { Empty, Icon } from '../components/ui';
import { CellInput } from '../staff/parts';
import { nowIso, uid } from '../util';
import { useSvc, useUi } from './store';
import { ImportPlanningCenter, type PcExport } from './importPlanningCenter';
import { itemsOf, templatesOf, typeName } from './logic';

export function Setup() {
  const { db, save } = useSvc();
  const { navigate, setPreview, toast } = useUi();
  const [file, setFile] = useState<PcExport | null>(null);
  const openFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      if (!Array.isArray(j.songs) || !Array.isArray(j.serviceTypes)) throw new Error();
      setFile(j);
    } catch {
      toast("That isn't a Planning Center export file. Pick planning-center-export.json.", 'error');
    }
  };
  const [busy, setBusy] = useState(false);
  const templates = templatesOf(db);
  const types = [...db.SvcTypes].sort((a, b) => Number(b.active) - Number(a.active) || a.sort - b.sort);
  const addTemplate = async () => {
    setBusy(true);
    const id = uid('tp');
    const type = types.find((t) => t.active);
    await save('SvcPlans', { id, kind: 'template', typeId: type?.id ?? '', date: '', time: type?.time ?? '', title: 'New template', series: '', notes: '', createdAt: nowIso(), updatedBy: '', updatedAt: '' }).catch(() => {});
    setBusy(false);
    navigate('/services/plan?id=' + id);
  };
  return (
    <div className="page svc-page">
      <div className="page-head">
        <h1>Templates</h1>
        <span className="spacer" />
        <button className="btn primary" disabled={busy} onClick={addTemplate}>
          <Icon name="plus" size={18} /> New template
        </button>
      </div>
      <div className="card plan-card">
        <ul className="plan-list">
          {templates.map((t) => (
            <li key={t.id}>
              <button className="plan-row" onClick={() => navigate('/services/plan?id=' + t.id)}>
                <span className="plan-what">
                  <b>{t.title}</b>
                  <span className="muted small">
                    {typeName(db, t)} · {itemsOf(db, t.id).length} items
                  </span>
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          ))}
        </ul>
        {!templates.length && <Empty>No templates yet. Make one here, or open a plan and save it as a template.</Empty>}
      </div>
      <div className="card">
        <h3>Services</h3>
        <p className="muted small">The kinds of service you plan, with their usual start time.</p>
        {types.map((t) => (
          <div key={t.id} className={`type-row ${t.active ? '' : 'off'}`}>
            <CellInput value={t.name} onSave={(name) => name && save('SvcTypes', { ...t, name }, ['name'])} />
            <input type="time" aria-label={`Usual start time for ${t.name}`} value={t.time} onChange={(e) => save('SvcTypes', { ...t, time: e.target.value }, ['time'])} />
            <button className="btn sm ghost" onClick={() => save('SvcTypes', { ...t, active: !t.active }, ['active'])}>
              {t.active ? 'Hide' : 'Show'}
            </button>
          </div>
        ))}
        <button className="btn sm" onClick={() => save('SvcTypes', { id: uid('type'), name: 'New service', time: '', sort: Math.max(0, ...types.map((t) => t.sort)) + 1, active: true })}>
          <Icon name="plus" size={16} /> Add a service
        </button>
      </div>
      <div className="card">
        <h3>Planning Center</h3>
        <p className="muted small">Bring in songs, templates and plans from the planning-center-export.json file. You'll see what it adds first.</p>
        <label className="btn">
          <Icon name="upload" size={16} /> Choose the export file
          <input
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              openFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      {file && <ImportPlanningCenter file={file} onClose={() => setFile(null)} />}
      {setPreview && (
        <div className="card">
          <h3>Volunteers' view</h3>
          <p className="muted small">Band, vocals, tech and hosts sign in with the team passcode and can only look at plans and songs.</p>
          <button
            className="btn"
            onClick={() => {
              setPreview(true);
              navigate('/services');
            }}
          >
            See what volunteers see
          </button>
        </div>
      )}
    </div>
  );
}
