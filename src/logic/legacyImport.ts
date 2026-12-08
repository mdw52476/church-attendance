// Importer for the church's original attendance spreadsheet layout:
//   row 1:   [ , , , <special col e.g. "Fr-Giving">, 11/15/26, 11/8/26, ... ]
//   rows 2+: summary rows ("TOTAL NUMBER:", "Kids", ...) with A = "0"
//   section header rows: A empty, B = section title ("Regular Attendees", ...)
//   person rows: A = TRUE/FALSE, B = name ("Last, First (note)"), C = tag, then one mark per date
// A mark is any non-empty cell other than FALSE/0 (TRUE, X, 1, 2…).
//
// The 2025 and mid-week tabs use a simpler layout ("names"): names in column A, no checkbox or tag
// columns, sometimes a percentage in B, then one column per date.

import type { AgeGroup, Attendance, Category, ChurchEvent, Family, FamilyMember, Person } from '../types';
import { newPerson } from '../data/store';
import { addMonths, nowIso, parseDate, todayStr, uid } from '../util';

export interface LegacyColumn {
  index: number;
  header: string;
  kind: 'date' | 'special';
  date: string; // YYYY-MM-DD ('' for a special column until the user picks one)
  originalDate?: string; // set when a Monday/Saturday date was moved to Sunday
  total: number; // from the "TOTAL" row, 0 if none
}

export interface LegacyLayout {
  headerRow: number;
  totalRow: number;
  columns: LegacyColumn[];
  style: 'checkbox' | 'names';
}

export interface SpecialChoice {
  include: boolean;
  name: string;
  date: string;
}

export interface LegacyOptions {
  specials: Record<number, SpecialChoice>;
  sundayTypeId: string; // the event type this tab's dates are recorded as
  specialTypeId: string;
  existingPeople: Person[];
  existingEvents: ChurchEvent[];
  existingAttendance: Attendance[];
}

export interface LegacyResult {
  newPeople: Person[];
  matchedExisting: number;
  families: Family[];
  members: FamilyMember[];
  events: ChurchEvent[];
  attendance: Attendance[];
  anonymousTotal: number;
  placeholders: string[]; // names imported as descriptions
  merged: string[]; // duplicate rows combined into one person
  skippedEvents: string[];
  notes: string[];
  activeCount: number;
  inactiveCount: number;
  addOn: boolean; // an earlier import exists, so only new dates are brought in
  inactiveAttendees: string[]; // people marked inactive in the app who attended one of the new dates
}

const DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/;

function parseSheetDate(s: string): string {
  const m = s.trim().match(DATE_RE);
  if (!m) return '';
  let y = Number(m[3]);
  if (y < 100) y += 2000;
  return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

const isMark = (v: string | undefined) => {
  const s = (v ?? '').trim();
  return s !== '' && !/^(false|0|no)$/i.test(s);
};

/** `sundays`: the tab records Sunday services, so a Monday/Saturday date is moved to that Sunday. */
export function detectLayout(values: string[][], sundays = true): LegacyLayout | null {
  let headerRow = -1;
  for (let r = 0; r < Math.min(values.length, 12); r++) {
    if ((values[r] || []).filter((c) => DATE_RE.test(String(c).trim())).length >= 3) {
      headerRow = r;
      break;
    }
  }
  if (headerRow < 0) return null;
  const header = values[headerRow];
  let totalRow = -1;
  for (let r = headerRow + 1; r < Math.min(values.length, headerRow + 12); r++) {
    if ((values[r] || []).slice(0, 4).some((c) => /total/i.test(String(c)))) {
      totalRow = r;
      break;
    }
  }
  const checkboxes = values.slice(headerRow + 1).filter((r) => /^(true|false)$/i.test(String(r?.[0] ?? '').trim())).length;
  const style = checkboxes >= 1 ? 'checkbox' : 'names';
  const columns: LegacyColumn[] = [];
  for (let c = style === 'checkbox' ? 3 : 1; c < header.length; c++) {
    const h = String(header[c] ?? '').trim();
    if (!h) continue;
    const total = totalRow >= 0 ? Number(String(values[totalRow][c] ?? '').replace(/[^\d]/g, '')) || 0 : 0;
    let date = parseSheetDate(h);
    const dow = date ? parseDate(date).getDay() : -1;
    if (date && sundays && dow >= 2 && dow <= 5) {
      // a weekday among the Sundays (Christmas Eve): a special event, with the date already known
      columns.push({ index: c, header: h, kind: 'special', date, total });
    } else if (date) {
      let originalDate: string | undefined;
      if (sundays && (dow === 1 || dow === 6)) {
        // Sunday service recorded on a Monday/Saturday: snap to the Sunday
        const d = parseDate(date);
        d.setDate(d.getDate() + (dow === 1 ? -1 : 1));
        originalDate = date;
        date = todayStr(d);
      }
      columns.push({ index: c, header: h, kind: 'date', date, originalDate, total });
    } else {
      columns.push({ index: c, header: h, kind: 'special', date: '', total });
    }
  }
  return { headerRow, totalRow, columns, style };
}

// ---------- names ----------

const PLACEHOLDER =
  /\b(guests?|kids?|child(ren)?|boy|girl|man|woman|lady|family|fam|friends?|mom|dad|mother|father|sister|brothers?|son|daughter|grand(son|daughter|ma|pa|kids|parents)|gma|gpa|husband|wife|cousin|neighbor|relative|boyfriend|girlfriend|gf|roommate|uncle|aunt|nephew|niece|step(sister|dad|mom)|parents|group|older|mystery|person|people|couple|someone|baby|other|and|with|from|sitting|member|bil|guy|know)\b/i;

function looksPlaceholder(s: string) {
  return !s || PLACEHOLDER.test(s) || /\d|\?|['’]s\b/.test(s);
}

export interface ParsedName {
  first: string;
  last: string;
  description: string;
  named: boolean; // has a real first name
}

export function parseName(raw: string): ParsedName {
  const clean = raw.replace(/\s+/g, ' ').trim();
  const parens = [...clean.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim()).filter((p) => p && !/^youth$/i.test(p));
  const rest = clean.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const note = parens.join('; ');

  if (rest.includes(',')) {
    const [a, ...b] = rest.split(',');
    const last = a.replace(/\?/g, '').trim();
    const first = b.join(',').trim();
    if (looksPlaceholder(last) && last) return { first: '', last: '', description: clean, named: false };
    if (looksPlaceholder(first)) return { first: '', last, description: clean, named: false };
    return { first, last, description: note, named: true };
  }
  if (!rest || looksPlaceholder(rest)) return { first: '', last: '', description: clean, named: false };
  const words = rest.split(' ');
  if (words.length === 1) return { first: words[0], last: '', description: note, named: true };
  if (words.length === 2) return { first: words[0], last: words[1], description: note, named: true };
  return { first: '', last: '', description: clean, named: false };
}

function ageFromTag(tag: string, text: string): AgeGroup | null {
  const t = tag.toLowerCase();
  if (/baby|infant|nursery/.test(t)) return 'infant';
  if (/toddler/.test(t)) return 'toddler';
  if (/kid|pre-?k|child/.test(t)) return 'kids';
  if (/youth/.test(t)) return 'youth';
  if (/adult/.test(t)) return 'adult';
  const x = text.toLowerCase();
  if (/\(youth\)|\byouth\b/.test(x)) return 'youth';
  if (/\bbaby\b/.test(x)) return 'infant';
  if (/\b(kid|child)\b/.test(x)) return 'kids';
  return null;
}

const catRank: Record<Category, number> = { first_time: 0, returning: 1, non_regular: 2, regular: 3 };

// ---------- matching rows to people already in the app ----------

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const fullName = (first: string, last: string) => (first && last ? norm(`${first} ${last}`) : '');
/** The name the importer stores on attendance rows; it survives later renames in the app. */
const importName = (n: { first: string; last: string; description: string }) => norm([n.first, n.last].filter(Boolean).join(' ') || n.description);

/**
 * Finds the app person for each sheet row, so a repeat import never recreates anyone.
 * A current full name wins. Otherwise candidates share the same name/description text, or were
 * imported under that name and later renamed; past attendance picks between them.
 */
function matchRows(rows: Row[], oldEventIds: Map<string, string>, opts: LegacyOptions): (Person | undefined)[] {
  const out: (Person | undefined)[] = rows.map(() => undefined);
  const claimed = new Set<string>();
  const byFull = new Map<string, Person>();
  for (const p of opts.existingPeople) {
    const k = fullName(p.firstName, p.lastName);
    if (k && !byFull.has(k)) byFull.set(k, p);
  }
  rows.forEach((row, i) => {
    const p = byFull.get(fullName(row.name.first, row.name.last));
    if (p) {
      out[i] = p;
      claimed.add(p.id);
    }
  });

  const relevant = new Set(oldEventIds.values());
  const attended = new Map<string, Set<string>>();
  const importedAs = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(v);
  for (const a of opts.existingAttendance) {
    if (relevant.has(a.eventId)) add(attended, a.personId, a.eventId);
    if (a.checkedInBy === 'import') add(importedAs, norm(a.personName), a.personId);
  }
  const ident = (first: string, last: string, description: string) => [first, last, description].map(norm).join('|');

  const tryMatch = (i: number) => {
    const n = rows[i].name;
    const marks = rows[i].dates.map((k) => oldEventIds.get(k)).filter((id): id is string => !!id);
    const aliases = importedAs.get(importName(n)) ?? new Set<string>();
    let best: { p: Person; score: number } | null = null;
    for (const p of opts.existingPeople) {
      if (claimed.has(p.id)) continue;
      const sameText = !(n.first && n.last) && ident(p.firstName, p.lastName, p.description) === ident(n.first, n.last, n.description);
      if (!sameText && !aliases.has(p.id)) continue;
      const seen = attended.get(p.id) ?? new Set<string>();
      const hits = marks.filter((id) => seen.has(id)).length;
      if (!sameText) {
        // same old name only: needs matching history, or a name specific enough to be unique
        const specific = (n.first && n.last) || (!n.first && !n.last);
        if (marks.length ? hits / marks.length < 0.8 : !(specific && aliases.size === 1)) continue;
      }
      const score = hits - (marks.length - hits) - (seen.size - hits) * 0.5;
      if (!best || score > best.score) best = { p, score };
    }
    if (best) {
      out[i] = best.p;
      claimed.add(best.p.id);
    }
  };
  // rows with past attendance claim their person first; a brand-new row can't take someone else's
  const hasPast = rows.map((r) => r.dates.some((k) => oldEventIds.has(k)));
  rows.forEach((_, i) => !out[i] && hasPast[i] && tryMatch(i));
  rows.forEach((_, i) => !out[i] && !hasPast[i] && tryMatch(i));
  // one person on two lines under two names ("Thompson, Louise" and "Louise (John's mom)")
  rows.forEach((r, i) => !out[i] && r.renamed && (out[i] = out[rows.findIndex((x, j) => out[j] && x.renamed && x.raw === r.raw)]));
  return out;
}

// ---------- build ----------

/** People written differently in the 2025 and mid-week tabs → how they were first imported, or are named in the app. */
const ALSO_KNOWN_AS: Record<string, string> = {
  'foy, austin': 'Jones, Austin',
  'gabbard, hadley': 'Gabbard, Adley',
  'whitmer, vanessa': 'Pearson, Vanessa',
  "alexis (riley's girlfriend)": 'Dotson, Alexis',
  'christi, tyler': 'Richardson, Tyler',
  'baker, liv': 'Baker, Olivia',
  'wensler, austin': 'Weisler, Austin',
  'gingrich, one': 'Gingrich son',
  'bolgiano, cambria': 'Bolgiano, Kambrey?',
  'thompson, louise': "John Thompson's mom",
  "louise (john's mom)": "John Thompson's mom",
};

/** Section titles in the "names" layout, where a person with no visits also has an otherwise empty row. */
const SECTION_TITLE = /attendees?\)?$|^recent\/returning guests$|^1st time|^non-regular youth$/i;

interface Row {
  raw: string;
  tag: string;
  section: string;
  name: ParsedName;
  renamed?: boolean; // raw came from ALSO_KNOWN_AS
  dates: string[]; // event keys this row is marked on
}

export function buildLegacy(values: string[][], layout: LegacyLayout, opts: LegacyOptions): LegacyResult {
  const notes: string[] = [];
  const placeholders: string[] = [];
  const merged: string[] = [];
  const skippedEvents: string[] = [];

  // usable columns -> event keys
  const cols = layout.columns
    .map((c) => {
      if (c.kind === 'date') return { ...c, typeId: opts.sundayTypeId, name: '', key: `${opts.sundayTypeId}|${c.date}` };
      const s = opts.specials[c.index];
      if (!s?.include || !s.date) return null;
      return { ...c, date: s.date, typeId: opts.specialTypeId, name: s.name.trim() || c.header, key: `${opts.specialTypeId}|${s.date}|${s.name}` };
    })
    .filter((c): c is NonNullable<typeof c> => !!c);
  for (const c of layout.columns) if (c.originalDate) notes.push(`${c.header} is not a Sunday, so it was recorded as Sunday ${c.date}.`);

  // ---- rows ----
  let rows: Row[] = [];
  const names = layout.style === 'names';
  let section = names ? 'Regular Attendees' : '';
  for (let r = (names ? Math.max(layout.headerRow, layout.totalRow) : layout.headerRow) + 1; r < values.length; r++) {
    const row = values[r] || [];
    if (names) {
      const written = String(row[0] ?? '').trim();
      const raw = ALSO_KNOWN_AS[norm(written)] ?? written;
      if (!raw) continue;
      if (SECTION_TITLE.test(raw)) section = raw;
      else rows.push({ raw, tag: '', section, name: parseName(raw), renamed: raw !== written, dates: cols.filter((col) => isMark(row[col.index])).map((col) => col.key) });
      continue;
    }
    const a = String(row[0] ?? '').trim();
    const b = String(row[1] ?? '').trim();
    const c = String(row[2] ?? '').trim();
    if (!b) continue;
    if (!a && !c) {
      section = b;
      continue;
    }
    if (!/^(true|false)$/i.test(a)) continue; // summary rows
    rows.push({ raw: b, tag: c, section, name: parseName(b), dates: cols.filter((col) => isMark(row[col.index])).map((col) => col.key) });
  }

  // ---- dates already in the app (one event per type and day) ----
  const oldEventIds = new Map<string, string>();
  for (const c of cols) {
    const ev = opts.existingEvents.find((e) => e.eventTypeId === c.typeId && e.date === c.date);
    if (!ev) continue;
    oldEventIds.set(c.key, ev.id);
    skippedEvents.push(`${c.name} ${c.date}`.trim());
  }

  // ---- match existing app people; a repeat import only needs rows marked on a new date ----
  const addOn = opts.existingEvents.some((e) => e.createdBy === 'import');
  let matched = matchRows(rows, oldEventIds, opts);
  if (addOn) {
    const keep = rows.map((r) => r.dates.some((k) => !oldEventIds.has(k)));
    matched = matched.filter((_, i) => keep[i]);
    rows = rows.filter((_, i) => keep[i]);
  }

  // ---- people (duplicate rows are merged by first+last) ----
  const byKey = new Map<string, { person: Person; existing: boolean; visits: Set<string>; firstTimeTag: boolean }>();
  const rowPerson: string[] = [];
  const colDate = new Map(cols.map((c) => [c.key, c.date]));

  for (const [i, row] of rows.entries()) {
    const n = row.name;
    const ex = matched[i];
    const key = ex ? `__id${ex.id}` : n.named && n.last ? fullName(n.first, n.last) : `__row${i}`;
    const visits = new Set(row.dates);
    const isRegularSection = /^\W*regular/i.test(row.section) && !/non-?regular/i.test(row.section);
    const tag = row.tag.toLowerCase();
    let category: Category;
    if (/1st|first/.test(tag)) category = visits.size >= 2 ? 'returning' : 'first_time';
    else if (/return/.test(tag)) category = 'returning';
    else if (isRegularSection && !(names && addOn)) category = 'regular';
    else if (/non-?regular/i.test(row.section)) category = 'non_regular';
    else if (/guest/i.test(row.section) && (/1st|first/i.test(row.section) || !/return/i.test(row.section)) && visits.size <= 1) category = 'first_time';
    else category = 'returning';
    // unnamed placeholders stay on the check-in list only when they're part of a regular family
    const inactive = /one time|past/i.test(row.section) || /non-?return/.test(tag) || (!n.named && (!isRegularSection || (names && addOn)));
    const age = ageFromTag(row.tag, row.raw);
    if (!n.named && !ex) placeholders.push(row.raw);

    const prev = byKey.get(key);
    if (prev) {
      merged.push(row.raw);
      row.dates.forEach((d) => prev.visits.add(d));
      const p = prev.person;
      rowPerson.push(p.id);
      if (prev.existing) continue; // never change details already kept in the app
      if (catRank[category] > catRank[p.category]) p.category = category;
      if (!inactive) p.status = 'active';
      if (age && !p.ageGroupManual) {
        p.ageGroup = age;
        p.ageGroupManual = true;
      }
      if (n.description && !p.description.includes(n.description)) p.description = [p.description, n.description].filter(Boolean).join('; ');
      continue;
    }
    if (ex) {
      byKey.set(key, { person: ex, existing: true, visits, firstTimeTag: false });
      rowPerson.push(ex.id);
      continue;
    }
    const p = newPerson({
      firstName: n.first,
      lastName: n.last,
      description: n.description,
      category,
      ageGroup: age ?? 'adult',
      ageGroupManual: !!age, // tag came from the sheet; keep it until a birthdate is added
      status: inactive ? 'inactive' : 'active',
      followUp: '',
      notes: row.section ? `Imported from "${row.section}"` : '',
    });
    byKey.set(key, { person: p, existing: false, visits, firstTimeTag: !names && (/1st|first/.test(tag) || (/guest/i.test(row.section) && !/return/.test(tag))) });
    rowPerson.push(p.id);
  }
  // age tags from the sheet are just tags, not locks — leave auto rules free once a birthdate exists
  for (const { person, existing } of byKey.values()) if (!existing && person.ageGroupManual && !person.birthdate) person.ageGroupManual = false;

  const entries = [...byKey.values()];
  for (const e of entries) {
    const ds = [...e.visits].map((k) => colDate.get(k)!).sort();
    if (!e.existing && ds[0]) e.person.firstVisit = ds[0];
    // older history: someone not seen in the last 6 months shouldn't land on the check-in list
    if (!e.existing && addOn && ds.length && ds[ds.length - 1] < addMonths(todayStr(), -6)) e.person.status = 'inactive';
    // rows combined from two sections: two visits means they've returned
    if (!e.existing && e.person.category === 'first_time' && new Set(ds).size >= 2) e.person.category = 'returning';
  }

  // ---- families: consecutive rows sharing a last name within a section ----
  const families: Family[] = [];
  const members: FamilyMember[] = [];
  const peopleById = new Map(entries.map((e) => [e.person.id, e.person]));
  let group: { key: string; section: string; ids: string[]; name: string } | null = null;
  const closeGroup = () => {
    if (!group) return;
    const ids = [...new Set(group.ids)];
    // on a repeat import, leave the families already set up in the app alone
    const known = addOn && ids.some((id) => opts.existingPeople.some((p) => p.id === id));
    if (ids.length >= 2 && !known) {
      const ps = ids.map((id) => peopleById.get(id)!);
      const primary = ps.find((p) => p.ageGroup === 'adult' && p.firstName) ?? ps.find((p) => p.firstName);
      const f: Family = { id: uid('f'), name: group.name, primaryAdultId: primary?.id ?? '', notes: '' };
      families.push(f);
      ids.forEach((personId) => members.push({ id: uid('fm'), familyId: f.id, personId }));
    }
    group = null;
  };
  rows.forEach((row, i) => {
    const last = row.name.last;
    const key = last.toLowerCase();
    if (key && group && group.key === key && group.section === row.section) {
      group.ids.push(rowPerson[i]);
      return;
    }
    // "Gingrich son" directly under "Gingrich, Titus" joins that family
    const firstWord = row.raw.split(/[\s,]+/)[0].toLowerCase();
    if (!key && group && group.key === firstWord && group.section === row.section) {
      group.ids.push(rowPerson[i]);
      return;
    }
    closeGroup();
    if (key && row.name.named) group = { key, section: row.section, ids: [rowPerson[i]], name: last.charAt(0).toUpperCase() + last.slice(1) };
  });
  closeGroup();

  // ---- events ----
  const events: ChurchEvent[] = [];
  const eventIdByKey = new Map<string, string>();
  const namedCount = new Map<string, number>();
  for (const e of entries) for (const k of e.visits) namedCount.set(k, (namedCount.get(k) ?? 0) + 1);
  let anonymousTotal = 0;
  const ts = nowIso();
  for (const c of cols) {
    if (eventIdByKey.has(c.key) || oldEventIds.has(c.key)) continue;
    const named = namedCount.get(c.key) ?? 0;
    if (!named && !c.total) continue;
    const anon = Math.max(0, c.total - named);
    anonymousTotal += anon;
    const ev: ChurchEvent = {
      id: uid('e'),
      eventTypeId: c.typeId,
      date: c.date,
      name: c.kind === 'special' ? c.name : '',
      anonCount: anon,
      anonNotes: anon ? 'From the old attendance sheet total' : '',
      notes: 'Imported from the old attendance sheet',
      createdBy: 'import',
      createdAt: ts,
      updatedBy: '',
      updatedAt: '',
    };
    events.push(ev);
    eventIdByKey.set(c.key, ev.id);
  }

  // ---- attendance (category snapshot: first visit as first-time guest, then returning) ----
  const attendance: Attendance[] = [];
  for (const e of entries) {
    const p = e.person;
    const keys = [...e.visits].filter((k) => eventIdByKey.has(k)).sort((a, b) => colDate.get(a)!.localeCompare(colDate.get(b)!));
    keys.forEach((k, i) => {
      const cat: Category =
        p.category === 'regular' || p.category === 'non_regular' ? p.category : e.firstTimeTag && i === 0 ? 'first_time' : 'returning';
      const name = p.firstName || p.lastName ? [p.firstName, p.lastName].filter(Boolean).join(' ') : p.description;
      attendance.push({
        id: uid('a'),
        eventId: eventIdByKey.get(k)!,
        personId: p.id,
        personName: name,
        category: cat,
        ageGroup: p.ageGroup,
        section: p.section,
        checkedInBy: 'import',
        checkedInAt: colDate.get(k)! + 'T12:00:00.000Z',
      });
    });
  }

  const newPeople = entries.filter((e) => !e.existing).map((e) => e.person);
  return {
    newPeople,
    matchedExisting: entries.filter((e) => e.existing).length,
    families,
    members,
    events,
    attendance,
    anonymousTotal,
    placeholders,
    merged,
    skippedEvents,
    notes,
    activeCount: newPeople.filter((p) => p.status === 'active').length,
    inactiveCount: newPeople.filter((p) => p.status === 'inactive').length,
    addOn,
    inactiveAttendees: entries
      .filter((e) => e.existing && e.person.status === 'inactive' && [...e.visits].some((k) => eventIdByKey.has(k)))
      .map((e) => (e.person.firstName ? `${e.person.firstName} ${e.person.lastName}`.trim() : e.person.description || e.person.lastName)),
  };
}
