// One-time export of songs, templates and plans from Planning Center Services, to bring into FC Hub.
//
//   npm run export-planning-center
//
// It asks for a Planning Center personal access token (Client ID and Secret). The token is used for
// this run only: it isn't saved, shown or put in the export. The script only reads from Planning
// Center, and writes one file, planning-center-export.json, which git ignores.
import fs from 'node:fs';
import readline from 'node:readline';

const BASE = process.env.PCO_BASE || 'https://api.planningcenteronline.com/services/v2';
const OUT = 'planning-center-export.json';

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    rl.question(question, (a) => {
      rl.close();
      if (hidden) console.log('');
      resolve(a.trim());
    });
    if (hidden && process.stdin.isTTY) rl._writeToOutput = () => {};
  });
}

console.log('Planning Center export\n');
console.log('Make a token at https://api.planningcenteronline.com/oauth/applications (Personal Access Tokens), then paste it here.\n');
const id = await ask('Client ID: ');
const secret = await ask('Secret (stays hidden as you paste): ', true);
if (!id || !secret) {
  console.error('Both the Client ID and the Secret are needed.');
  process.exit(1);
}
const headers = { Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'User-Agent': 'Service plan export script' };
const problems = [];

async function get(url) {
  for (let tries = 0; ; tries++) {
    const r = await fetch(url, { headers });
    if ((r.status === 429 || r.status >= 500) && tries < 6) {
      // Planning Center allows about 100 requests every 20 seconds
      await new Promise((ok) => setTimeout(ok, (Number(r.headers.get('retry-after')) || 5) * 1000));
      continue;
    }
    if (r.status === 401) {
      console.error("\nPlanning Center didn't accept that Client ID and Secret. Check them and run this again.");
      process.exit(1);
    }
    if (!r.ok) throw new Error(`${r.status} for ${url.replace(BASE, '')}`);
    return r.json();
  }
}

/** Every page of a list. A part that can't be read is noted and skipped, not fatal. */
async function all(path) {
  const data = [];
  const included = [];
  let url = `${BASE}${path}${path.includes('?') ? '&' : '?'}per_page=100`;
  try {
    while (url) {
      const j = await get(url);
      data.push(...j.data);
      included.push(...(j.included ?? []));
      const next = j.links?.next;
      url = next && next.startsWith(BASE) ? next : '';
    }
  } catch (e) {
    problems.push(e.message);
  }
  return { data, included };
}

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o.attributes?.[k] ?? null]));
const rel = (o, name) => o.relationships?.[name]?.data?.id ?? null;

const ITEM = ['title', 'sequence', 'item_type', 'length', 'description', 'key_name', 'service_position'];
async function items(path) {
  const { data, included } = await all(`${path}/items?include=item_notes`);
  const notes = new Map(included.filter((x) => x.type === 'ItemNote').map((n) => [n.id, n]));
  return data.map((i) => ({
    id: i.id,
    ...pick(i, ITEM),
    songId: rel(i, 'song'),
    arrangementId: rel(i, 'arrangement'),
    notes: (i.relationships?.item_notes?.data ?? []).map((n) => notes.get(n.id)).filter(Boolean).map((n) => pick(n, ['category_name', 'content'])),
  }));
}

let last = 0;
const progress = (what, n, of) => {
  if (Date.now() - last < 1000 && n < of) return;
  last = Date.now();
  console.log(`  ${what}: ${n} of ${of}`);
};

console.log('Reading songs…');
const songs = [];
{
  const { data } = await all('/songs');
  for (const s of data) {
    const { data: arrangements } = await all(`/songs/${s.id}/arrangements`);
    const arr = [];
    for (const a of arrangements) {
      const { data: keys } = await all(`/songs/${s.id}/arrangements/${a.id}/keys`);
      const { data: files } = await all(`/songs/${s.id}/arrangements/${a.id}/attachments`);
      arr.push({
        id: a.id,
        ...pick(a, ['name', 'bpm', 'length', 'meter', 'notes', 'chord_chart_key']),
        keys: keys.map((k) => pick(k, ['name', 'starting_key', 'ending_key'])),
        files: files.map((f) => pick(f, ['filename', 'remote_link', 'filetype', 'pco_type'])),
      });
    }
    songs.push({ id: s.id, ...pick(s, ['title', 'author', 'admin', 'ccli_number', 'copyright', 'themes', 'notes', 'hidden', 'last_scheduled_at', 'created_at']), arrangements: arr });
    progress('songs', songs.length, data.length);
  }
}

console.log('Reading services, templates and plans…');
const serviceTypes = [];
for (const t of (await all('/service_types')).data) {
  const root = `/service_types/${t.id}`;
  const name = t.attributes?.name ?? t.id;
  const type = { id: t.id, ...pick(t, ['name', 'frequency', 'sequence']), templates: [], plans: [] };
  const { data: templates } = await all(`${root}/plan_templates`);
  for (const x of templates) type.templates.push({ id: x.id, ...pick(x, ['name']), items: await items(`${root}/plan_templates/${x.id}`) });
  const { data: plans } = await all(`${root}/plans?order=sort_date`);
  for (const p of plans) {
    const { data: times } = await all(`${root}/plans/${p.id}/plan_times`);
    type.plans.push({
      id: p.id,
      ...pick(p, ['title', 'series_title', 'sort_date', 'dates', 'total_length']),
      times: times.map((x) => pick(x, ['name', 'time_type', 'starts_at', 'ends_at'])),
      items: await items(`${root}/plans/${p.id}`),
    });
    progress(name, type.plans.length, plans.length);
  }
  serviceTypes.push(type);
}

fs.writeFileSync(OUT, JSON.stringify({ exportedAt: new Date().toISOString(), songs, serviceTypes, problems }, null, 1));
console.log(`\nDone. Saved ${OUT}:`);
console.log(`  ${songs.length} songs`);
for (const t of serviceTypes) console.log(`  ${t.name}: ${t.plans.length} plans, ${t.templates.length} templates`);
if (problems.length) console.log(`  ${problems.length} parts couldn't be read (listed in the file)`);
console.log('\nYou can delete the token in Planning Center now.');
process.stdin.destroy(); // let the script end
