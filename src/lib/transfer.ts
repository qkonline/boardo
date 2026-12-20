// Boards in and out of files (R3.8): a board file (JSON) that holds a whole board readably, a
// spreadsheet (CSV) with a card to a row, and plain text with a card to a line. Reading a file
// gives a `Parsed`, in names as people wrote them; `resolve()` matches those names to a board
// (its columns, fields, statuses and people) and gives the records to put, with what it couldn't
// match. Nothing here touches the board: the import sheet shows the result first.

import type { BoardRec, CardRec, ColumnRec, FieldOption, FieldRec, FieldType, Hue, Kind, MemberRec, Role, StatusRole } from '../../shared/model';
import { FIELD_TYPES, HUES, fieldName, newId } from '../../shared/model';
import { nameKey, withNewCardDefaults } from '../../shared/rules';

/** What the board accepts (worker/src/checks.ts LIMITS). */
const MAX = { title: 300, desc: 20_000, value: 20_000, name: 100, option: 60, options: 50, fields: 40, people: 50, deps: 50 };
/** Cards in one import. */
export const MAX_CARDS = 1000;
/** A file's size, in bytes. */
export const MAX_FILE = 5 * 1024 * 1024;

// ---------- the board file ----------

export interface FileCard {
  id?: string;
  title: string;
  description?: string;
  start?: string;
  due?: string;
  status?: string;
  people?: string[];
  fields?: Record<string, string | number | boolean>;
  waitsOn?: string[];
  archived?: boolean;
  /** Only in an export, for reference: who has done their part, the comments and the files' names. */
  done?: string[];
  comments?: { by: string; at: string; text: string }[];
  attachments?: string[];
}

export interface BoardFile {
  boardo: 2;
  exported: string;
  board: { name: string; colour: Hue };
  statuses: { label: string; colour: Hue; role?: StatusRole }[];
  fields: { name: string; type: FieldType; options?: { label: string; colour: Hue }[]; onCard?: boolean }[];
  people: { name: string; email: string; role: Role }[];
  columns: { name: string; cards: FileCard[] }[];
}

/** What the export reads from a board. */
export interface Source {
  board: BoardRec | null;
  columns: ColumnRec[];
  fields: FieldRec[];
  members: MemberRec[];
  cards: CardRec[];
  comments?: { cardId: string; userId: string; at: number; text: string; deleted?: boolean }[];
  files?: { cardId: string; name: string }[];
}

const custom = (fields: FieldRec[]) => fields.filter((f) => !f.builtin);

/** A card's value for a field, as people read it: a label, an email, a date. */
function shown(v: unknown, f: FieldRec, members: Map<string, MemberRec>): string | number | boolean | undefined {
  if (v == null || v === '') return undefined;
  if (f.type === 'dropdown') return f.options?.find((o) => o.id === v)?.label;
  if (f.type === 'person') return members.get(String(v))?.email;
  return v as string | number | boolean;
}

export function exportBoard(s: Source, now = new Date()): BoardFile {
  const members = new Map(s.members.map((m) => [m.userId, m]));
  const status = s.fields.find((f) => f.builtin === 'status');
  const email = (id: string) => members.get(id)?.email;
  const byCol = new Map<string, CardRec[]>();
  for (const c of [...s.cards].sort((a, b) => a.order - b.order)) (byCol.get(c.columnId) ?? byCol.set(c.columnId, []).get(c.columnId)!).push(c);
  const card = (c: CardRec): FileCard => {
    const out: FileCard = { id: c.id, title: c.title };
    if (c.desc) out.description = c.desc;
    if (typeof c.values.start === 'string') out.start = c.values.start;
    if (typeof c.values.end === 'string') out.due = c.values.end;
    const st = status?.options?.find((o) => o.id === c.values.status)?.label;
    if (st) out.status = st;
    const people = c.assignees.map(email).filter((e): e is string => !!e);
    if (people.length) out.people = people;
    const fields: Record<string, string | number | boolean> = {};
    for (const f of custom(s.fields)) {
      const v = shown(c.values[f.id], f, members);
      if (v !== undefined) fields[f.name] = v;
    }
    if (Object.keys(fields).length) out.fields = fields;
    if (c.deps?.length) out.waitsOn = c.deps;
    if (c.archived) out.archived = true;
    const done = Object.keys(c.done).map(email).filter((e): e is string => !!e);
    if (done.length) out.done = done;
    const comments = (s.comments ?? [])
      .filter((m) => m.cardId === c.id && !m.deleted)
      .sort((a, b) => a.at - b.at)
      .map((m) => ({ by: email(m.userId) ?? 'someone who left', at: new Date(m.at).toISOString(), text: m.text }));
    if (comments.length) out.comments = comments;
    const files = (s.files ?? []).filter((f) => f.cardId === c.id).map((f) => f.name);
    if (files.length) out.attachments = files;
    return out;
  };
  const known = new Set(s.columns.map((c) => c.id));
  const columns = s.columns.map((col) => ({ name: col.name, cards: (byCol.get(col.id) ?? []).map(card) }));
  // Cards whose column went (archived ones can be): kept, under a column of their own.
  const lost = s.cards.filter((c) => !known.has(c.columnId));
  if (lost.length) columns.push({ name: 'Without a column', cards: lost.map(card) });
  return {
    boardo: 2,
    exported: now.toISOString(),
    board: { name: s.board?.name ?? 'Board', colour: s.board?.hue ?? 'indigo' },
    statuses: (status?.options ?? []).map((o) => ({ label: o.label, colour: o.hue, ...(o.role ? { role: o.role } : {}) })),
    fields: custom(s.fields).map((f) => ({
      name: f.name,
      type: f.type,
      ...(f.options ? { options: f.options.map((o) => ({ label: o.label, colour: o.hue })) } : {}),
      ...(f.onCard ? { onCard: true } : {}),
    })),
    people: s.members.map((m) => ({ name: m.name, email: m.email, role: m.role })),
    columns,
  };
}

// ---------- the spreadsheet ----------

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const csvRows = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

/** The headings a spreadsheet of this board has, built-in ones first. */
function headings(fields: FieldRec[]): string[] {
  return ['Column', 'Title', 'Description', 'Start', 'Due', 'Status', 'People', ...custom(fields).map((f) => f.name), 'Waits on'];
}

/** Every card, a row each, for Excel or Google Sheets. Its cards' ids make Waits on readable back in. */
export function exportCsv(s: Source): string {
  const f = exportBoard(s);
  const names = custom(s.fields).map((x) => x.name);
  const rows: unknown[][] = [['ID', ...headings(s.fields), 'Archived']];
  for (const col of f.columns)
    for (const c of col.cards)
      rows.push([
        c.id,
        col.name,
        c.title,
        c.description ?? '',
        c.start ?? '',
        c.due ?? '',
        c.status ?? '',
        (c.people ?? []).join('; '),
        ...names.map((n) => (c.fields?.[n] === true ? 'Yes' : (c.fields?.[n] ?? ''))),
        (c.waitsOn ?? []).join('; '),
        c.archived ? 'Yes' : '',
      ]);
  // A spreadsheet opened by Excel reads the text as UTF-8 only with this mark first.
  return '\ufeff' + csvRows(rows);
}

/** A spreadsheet to fill in: this board's headings and two example rows. */
export function sampleCsv(s: Pick<Source, 'columns' | 'fields' | 'members'>, me?: string): string {
  const status = s.fields.find((f) => f.builtin === 'status')?.options ?? [];
  const first = s.columns[0]?.name ?? 'To do';
  const second = s.columns[1]?.name ?? first;
  const who = (me && s.members.find((m) => m.userId === me)?.email) || s.members[0]?.email || '';
  const today = new Date();
  const day = (n: number) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const example = (f: FieldRec, i: number) =>
    f.type === 'dropdown' ? (f.options?.[i]?.label ?? '') : f.type === 'number' ? 3 + i : f.type === 'checkbox' ? (i ? '' : 'Yes') : '';
  return (
    '\ufeff' +
    csvRows([
      headings(s.fields),
      [first, 'Write the brief', 'What it is for, and who reads it.', day(0), day(3), status[0]?.label ?? '', who, ...custom(s.fields).map((f) => example(f, 0)), ''],
      [second, 'Send the brief round', '', '', day(5), status[1]?.label ?? '', who, ...custom(s.fields).map((f) => example(f, 1)), 'Write the brief'],
    ])
  );
}

/** Rows of cells, quotes and line breaks in cells included. The separator is whichever the heading row uses. */
export function readCsv(text: string): string[][] {
  const head = text.slice(0, text.search(/\r?\n|$/));
  const sep = [',', ';', '\t'].map((c) => [c, head.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell.trim()) {
      cell = '';
      quoted = true;
    } else if (ch === sep) row.push(cell), (cell = '');
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => c.trim()));
}

// ---------- reading a file ----------

/** One card as the file has it, in its own words. */
export interface Draft {
  /** The file's own id or row for the card, so other cards can wait on it. */
  ref: string | null;
  title: string;
  desc: string;
  column: string | null;
  start: unknown;
  due: unknown;
  status: string | null;
  people: string[];
  /** Field name → value, as written. */
  values: Map<string, unknown>;
  waitsOn: string[];
  archived: boolean;
}

export interface Parsed {
  /** What was read, as the preview names it. */
  source: 'board file' | 'spreadsheet' | 'text' | 'cards file';
  /** A board file's name and colour. */
  name: string | null;
  hue: Hue | null;
  /** A board file's statuses and fields, so a board made from it has them as they were. */
  statuses: { label: string; hue: Hue; role?: StatusRole }[] | null;
  fields: { name: string; type: FieldType; options: { label: string; hue: Hue }[]; onCard: boolean }[];
  /** Column names in the file's order, empty ones included. */
  columns: string[];
  cards: Draft[];
  /** Spreadsheet headings that aren't a card's own: a field each, perhaps. */
  extra: string[];
}

/** The words a heading or key may be, for each part of a card. */
const ALIASES: Record<string, string[]> = {
  ref: ['id', 'ref', 'card id', 'key'],
  title: ['title', 'card', 'card title', 'name', 'card name', 'task', 'summary'],
  desc: ['description', 'desc', 'details', 'notes'],
  column: ['column', 'list', 'list name', 'column name', 'group'],
  start: ['start', 'start date', 'starts'],
  due: ['due', 'due date', 'end', 'end date', 'deadline'],
  status: ['status'],
  people: ['people', 'assignees', 'assignee', 'assigned to', 'members', 'owner', 'owners'],
  waitsOn: ['waits on', 'waitson', 'waits', 'depends on', 'dependencies', 'blocked by'],
  archived: ['archived'],
};
const ALIAS = new Map(Object.entries(ALIASES).flatMap(([k, words]) => words.map((w) => [w, k])));
/** Keys a board file's card has that aren't fields and aren't read back in. */
const IGNORED = new Set(['done', 'comments', 'attachments', 'created', 'createdby', 'order', 'columnid', 'values', 'fields', 'assignees_ids', 'deps']);

const keyOf = (s: string) => ALIAS.get(nameKey(s).replace(/[_-]+/g, ' ')) ?? null;

const list = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.map((x) => String(x ?? '').trim()).filter(Boolean)
    : typeof v === 'string'
      ? v.split(/[;,\n]/).map((x) => x.trim()).filter(Boolean)
      : [];

const yes = (v: unknown) => v === true || (typeof v === 'string' && /^(y|yes|true|1|x|✓|✔)$/i.test(v.trim()));

const isHue = (v: unknown): v is Hue => (HUES as readonly string[]).includes(v as string) || v === 'slate' || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v));

function blank(): Draft {
  return { ref: null, title: '', desc: '', column: null, start: null, due: null, status: null, people: [], values: new Map(), waitsOn: [], archived: false };
}

/** A card from an object (a board file's card, or any JSON object with a title). */
function fromObject(o: Record<string, unknown>, column: string | null): Draft {
  const d = blank();
  d.column = column;
  for (const [k, v] of Object.entries(o)) {
    const part = keyOf(k);
    if (part === 'ref') d.ref = v == null ? null : String(v);
    else if (part === 'title') d.title = String(v ?? '');
    else if (part === 'desc') d.desc = String(v ?? '');
    else if (part === 'column') d.column = v == null ? column : String(v);
    else if (part === 'start') d.start = v;
    else if (part === 'due') d.due = v;
    else if (part === 'status') d.status = v == null ? null : String(v);
    else if (part === 'people') d.people = list(v);
    else if (part === 'waitsOn') d.waitsOn = list(v);
    else if (part === 'archived') d.archived = yes(v);
    else if (k === 'fields' && v && typeof v === 'object' && !Array.isArray(v)) for (const [n, x] of Object.entries(v)) d.values.set(n, x);
    else if (!IGNORED.has(k.toLowerCase()) && (typeof v !== 'object' || v === null)) d.values.set(k, v);
  }
  return d;
}

/** A board file downloaded before 20 Dec 2026: the board's records as they were, by kind. */
function fromRecords(j: Record<string, unknown>): Parsed {
  const arr = <T>(k: string) => (Array.isArray(j[k]) ? (j[k] as T[]) : []);
  const board = arr<BoardRec>('board')[0];
  const fields = arr<FieldRec>('field');
  const members = new Map(arr<MemberRec>('member').map((m) => [m.userId, m]));
  const columns = arr<ColumnRec>('column').sort((a, b) => a.order - b.order);
  const names = new Map(columns.map((c) => [c.id, c.name]));
  const status = fields.find((f) => f.builtin === 'status');
  const cards = arr<CardRec>('card')
    .sort((a, b) => a.order - b.order)
    .map((c) => {
      const d = blank();
      d.ref = c.id;
      d.title = c.title;
      d.desc = c.desc;
      d.column = names.get(c.columnId) ?? null;
      d.start = c.values.start ?? null;
      d.due = c.values.end ?? null;
      d.status = status?.options?.find((o) => o.id === c.values.status)?.label ?? null;
      d.people = c.assignees.map((u) => members.get(u)?.email ?? '').filter(Boolean);
      for (const f of custom(fields)) {
        const v = shown(c.values[f.id], f, members);
        if (v !== undefined) d.values.set(f.name, v);
      }
      d.waitsOn = c.deps ?? [];
      d.archived = c.archived;
      return d;
    });
  return {
    source: 'board file',
    name: board?.name ?? (typeof j.board === 'string' ? j.board : null),
    hue: board?.hue ?? null,
    statuses: status?.options?.map((o) => ({ label: o.label, hue: o.hue, ...(o.role ? { role: o.role } : {}) })) ?? null,
    fields: custom(fields).map((f) => ({ name: f.name, type: f.type, options: (f.options ?? []).map((o) => ({ label: o.label, hue: o.hue })), onCard: !!f.onCard })),
    columns: columns.map((c) => c.name),
    cards,
    extra: [],
  };
}

function fromJson(j: unknown): Parsed {
  const out: Parsed = { source: 'cards file', name: null, hue: null, statuses: null, fields: [], columns: [], cards: [], extra: [] };
  const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (obj(j) && j.boardo === 1 && (Array.isArray(j.card) || Array.isArray(j.column))) return fromRecords(j);
  const cardsOf = (v: unknown, column: string | null) => {
    if (!Array.isArray(v)) return;
    for (const c of v) {
      if (typeof c === 'string') out.cards.push({ ...blank(), title: c, column });
      else if (obj(c)) out.cards.push(fromObject(c, column));
    }
  };
  if (Array.isArray(j)) cardsOf(j, null);
  else if (obj(j)) {
    if (j.boardo === 2) out.source = 'board file';
    const b = obj(j.board) ? j.board : null;
    const name = b ? b.name : (j.name ?? j.board);
    if (typeof name === 'string' && name.trim()) out.name = name.trim();
    const hue = b ? (b.colour ?? b.color ?? b.hue) : (j.colour ?? j.color ?? j.hue);
    if (isHue(hue)) out.hue = hue;
    if (Array.isArray(j.statuses))
      out.statuses = j.statuses
        .filter(obj)
        .map((s) => ({
          label: String(s.label ?? s.name ?? '').trim(),
          hue: isHue(s.colour ?? s.color ?? s.hue) ? ((s.colour ?? s.color ?? s.hue) as Hue) : 'slate',
          ...(s.role === 'in_progress' || s.role === 'completed' ? { role: s.role as StatusRole } : {}),
        }))
        .filter((s) => s.label);
    if (Array.isArray(j.fields))
      for (const f of j.fields.filter(obj)) {
        const fname = String(f.name ?? '').trim();
        if (!fname) continue;
        const type = FIELD_TYPES.includes(f.type as FieldType) ? (f.type as FieldType) : 'text';
        const options = (Array.isArray(f.options) ? f.options : [])
          .map((o) => (typeof o === 'string' ? { label: o, hue: 'slate' as Hue } : obj(o) ? { label: String(o.label ?? ''), hue: isHue(o.colour ?? o.color ?? o.hue) ? ((o.colour ?? o.color ?? o.hue) as Hue) : ('slate' as Hue) } : null))
          .filter((o): o is { label: string; hue: Hue } => !!o?.label.trim());
        out.fields.push({ name: fname, type, options, onCard: f.onCard === true });
      }
    if (Array.isArray(j.columns))
      for (const col of j.columns) {
        const cname = typeof col === 'string' ? col : obj(col) ? String(col.name ?? col.title ?? '') : '';
        if (!cname.trim()) continue;
        out.columns.push(cname.trim());
        if (obj(col)) cardsOf(col.cards, cname.trim());
      }
    cardsOf(j.cards, null);
  }
  for (const c of out.cards) if (c.column && !out.columns.some((n) => nameKey(n) === nameKey(c.column!))) out.columns.push(c.column);
  return out;
}

function fromCsv(rows: string[][]): Parsed {
  const out: Parsed = { source: 'spreadsheet', name: null, hue: null, statuses: null, fields: [], columns: [], cards: [], extra: [] };
  const [head, ...body] = rows;
  const parts = head.map((h) => keyOf(h));
  if (!parts.includes('title')) throw new Error('The first row needs a Title heading, over the cards’ titles.');
  head.forEach((h, i) => !parts[i] && h.trim() && out.extra.push(h.trim()));
  body.forEach((row) => {
    const d = blank();
    head.forEach((h, i) => {
      const v = (row[i] ?? '').trim();
      const part = parts[i];
      if (part === 'ref') d.ref = v || null;
      else if (part === 'title') d.title = row[i] ?? '';
      else if (part === 'desc') d.desc = (row[i] ?? '').trim();
      else if (part === 'column') d.column = v || null;
      else if (part === 'start') d.start = v || null;
      else if (part === 'due') d.due = v || null;
      else if (part === 'status') d.status = v || null;
      else if (part === 'people') d.people = list(v);
      else if (part === 'waitsOn') d.waitsOn = list(v);
      else if (part === 'archived') d.archived = yes(v);
      else if (h.trim() && v) d.values.set(h.trim(), v);
    });
    if (!d.title.trim() && !d.desc && !d.values.size) return;
    out.cards.push(d);
    if (d.column && !out.columns.some((n) => nameKey(n) === nameKey(d.column!))) out.columns.push(d.column);
  });
  return out;
}

const BULLET = /^\s*(?:[-*•+]\s+(?:\[[ xX]?\]\s+)?|\d+[.)]\s+|\[[ xX]?\]\s+)/;

/** A card to a line; `# Heading` lines are columns; indented lines go into the card above's description. */
export function fromText(text: string): Parsed {
  const out: Parsed = { source: 'text', name: null, hue: null, statuses: null, fields: [], columns: [], cards: [], extra: [] };
  let column: string | null = null;
  let last: Draft | null = null;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) continue;
    const h = line.match(/^\s*#{1,6}\s+(.+)$/);
    if (h) {
      column = h[1].trim();
      if (!out.columns.some((n) => nameKey(n) === nameKey(column!))) out.columns.push(column);
      last = null;
      continue;
    }
    if (last && /^(\t| {2,})/.test(line)) {
      last.desc = (last.desc ? last.desc + '\n' : '') + line.trim().replace(BULLET, '- ');
      continue;
    }
    last = { ...blank(), title: line.replace(BULLET, '').trim(), column };
    out.cards.push(last);
  }
  return out;
}

/** Read what was picked or pasted. Throws an Error with a message to show when it can't be read. */
export function parse(text: string, filename = ''): Parsed {
  const t = text.replace(/^\ufeff/, '');
  if (!t.trim()) throw new Error('There’s nothing in it.');
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (ext === 'json' || /^\s*[[{]/.test(t)) {
    let j: unknown;
    try {
      j = JSON.parse(t);
    } catch {
      throw new Error('This isn’t a JSON file Boardo can read. Check it was saved whole.');
    }
    const p = fromJson(j);
    if (!p.cards.length && !p.columns.length) throw new Error('No cards or columns in this file.');
    return p;
  }
  if (ext === 'csv' || ext === 'tsv') return fromCsv(readCsv(t));
  // Pasted: a spreadsheet when its first row has a Title heading, otherwise lines.
  const rows = readCsv(t);
  if (rows.length > 1 && rows[0].length > 1 && rows[0].some((h) => keyOf(h) === 'title')) return fromCsv(rows);
  return fromText(t);
}

// ---------- matching a file to a board ----------

export interface Target {
  board: BoardRec | null;
  columns: ColumnRec[];
  fields: FieldRec[];
  members: MemberRec[];
  cards: CardRec[];
  me: string;
  admin: boolean;
}

export interface ResolveOptions {
  /** The column for cards the file doesn't put in one; null makes a column for them. */
  into: string | null;
  /** A whole new board from the file: its statuses and fields as the file has them. */
  asBoard?: boolean;
  /** How a date like 03/04/2026 reads here: day first or month first. */
  dates?: 'dmy' | 'mdy';
  now?: number;
}

export interface Resolved {
  changes: { kind: Kind; key: string; data: unknown }[];
  /** Where the cards go, in the board's order: each column, new or not, and its cards' titles. */
  columns: { id: string; name: string; isNew: boolean; titles: string[] }[];
  cards: string[];
  archived: number;
  newColumns: string[];
  newFields: string[];
  newOptions: string[];
  /** What couldn't be matched or kept, each with how many cards. */
  warnings: string[];
}

/** Day first or month first, as this device writes dates. */
export function dateOrder(locale?: string): 'dmy' | 'mdy' {
  try {
    const parts = new Intl.DateTimeFormat(locale).formatToParts(new Date(2026, 11, 20));
    return parts.findIndex((p) => p.type === 'day') < parts.findIndex((p) => p.type === 'month') ? 'dmy' : 'mdy';
  } catch {
    return 'dmy';
  }
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** A date, and its time when it has one (as an instant), from how people write them. */
export function readDate(v: unknown, order: 'dmy' | 'mdy'): { date: string; at: string | null } | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return null;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]) ? { date: s, at: null } : null;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i);
  if (m) {
    const d = m[7] ? new Date(s.replace(' ', 'T')) : new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
    return isNaN(+d) || !valid(+m[1], +m[2], +m[3]) ? null : { date: m[7] ? ymd(d) : `${m[1]}-${m[2]}-${m[3]}`, at: d.toISOString() };
  }
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:[ T,]+(\d{1,2}):(\d{2})\s*([ap]m)?)?$/i);
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    const dayFirst = a > 12 ? true : b > 12 ? false : order === 'dmy';
    const [day, month] = dayFirst ? [a, b] : [b, a];
    const year = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    if (!valid(year, month, day)) return null;
    const date = `${year}-${pad(month)}-${pad(day)}`;
    if (!m[4]) return { date, at: null };
    let h = +m[4];
    if (m[6]) h = (h % 12) + (/p/i.test(m[6]) ? 12 : 0);
    return { date, at: new Date(year, month - 1, day, h, +m[5]).toISOString() };
  }
  // Words: "20 Dec 2026", "December 20, 2026".
  if (/[a-z]/i.test(s) && /\d{4}/.test(s)) {
    const d = new Date(s);
    if (!isNaN(+d)) return { date: ymd(d), at: /\d:\d\d/.test(s) ? d.toISOString() : null };
  }
  return null;
}

function valid(y: number, m: number, d: number): boolean {
  const x = new Date(y, m - 1, d);
  return y >= 1900 && y <= 2200 && x.getMonth() === m - 1 && x.getDate() === d;
}

const HUE_CYCLE: Hue[] = ['indigo', 'cyan', 'lime', 'yellow', 'rose'];

/** Counted messages: "Not in this board, left off: ann@x.com (3 cards)". */
class Tally {
  private m = new Map<string, number>();
  add(msg: string) {
    this.m.set(msg, (this.m.get(msg) ?? 0) + 1);
  }
  list(): string[] {
    return [...this.m].map(([msg, n]) => (n > 1 ? `${msg} (${n} cards)` : msg));
  }
}

/**
 * Match a file to a board: the records to put (new fields and options first, then new columns,
 * then the cards, in the file's order at the end of their columns) and what couldn't be matched.
 * Admins get what the board is missing (fields, dropdown values, statuses); members get those
 * left out, said in the warnings.
 */
export function resolve(p: Parsed, t: Target, o: ResolveOptions): Resolved {
  const now = o.now ?? Date.now();
  const order = o.dates ?? 'dmy';
  const tally = new Tally();
  const changes: Resolved['changes'] = [];
  const newFields: string[] = [];
  const newOptions: string[] = [];
  if (p.cards.length > MAX_CARDS)
    throw new Error(`This has ${p.cards.length.toLocaleString()} cards. Boardo adds up to ${MAX_CARDS.toLocaleString()} at a time: split it into parts.`);

  // Fields, by name (built-in ones by theirs too), changed copies kept here until put.
  const fields = new Map(t.fields.map((f) => [f.id, f]));
  const touched = new Set<string>();
  const byName = (name: string) => [...fields.values()].find((f) => nameKey(fieldName(f)) === nameKey(name) || nameKey(f.name) === nameKey(name));
  let hues = 0;
  const addOption = (f: FieldRec, label: string, hue?: Hue, role?: StatusRole): FieldOption | null => {
    if ((f.options?.length ?? 0) >= MAX.options) return null;
    const opt: FieldOption = { id: newId(8), label: label.trim().slice(0, MAX.option), hue: hue ?? HUE_CYCLE[hues++ % HUE_CYCLE.length], ...(role ? { role } : {}) };
    fields.set(f.id, { ...f, options: [...(f.options ?? []), opt] });
    touched.add(f.id);
    return opt;
  };
  const option = (f: FieldRec, label: string) => f.options?.find((x) => nameKey(x.label) === nameKey(label));

  // A new board takes the file's statuses as they were: the two that automation needs keep their
  // place (renamed to the file's words), the rest as the file has them.
  const status = fields.get('status');
  if (o.asBoard && status && p.statuses?.length) {
    const opts: FieldOption[] = [];
    for (const s of p.statuses.slice(0, MAX.options)) {
      const kept = s.role ? status.options?.find((x) => x.role === s.role) : undefined;
      if (s.role && opts.some((x) => x.role === s.role)) continue;
      opts.push({ id: kept?.id ?? newId(8), label: s.label.slice(0, MAX.option), hue: s.hue, ...(s.role ? { role: s.role } : {}) });
    }
    for (const role of ['in_progress', 'completed'] as const)
      if (!opts.some((x) => x.role === role)) opts.push(status.options!.find((x) => x.role === role)!);
    fields.set('status', { ...status, options: opts });
    touched.add('status');
  }

  // Fields the file describes (a board file) or names (a spreadsheet's other headings).
  let fieldOrder = Math.max(0, ...t.fields.map((f) => f.order));
  const makeField = (name: string, type: FieldType, options: { label: string; hue: Hue }[] = [], onCard = false): FieldRec | null => {
    if (!t.admin || [...fields.values()].filter((f) => !f.builtin).length >= MAX.fields) return null;
    const f: FieldRec = { id: newId(), name: name.slice(0, MAX.name), type, order: (fieldOrder += 1), ...(onCard ? { onCard } : {}) };
    if (type === 'dropdown') f.options = options.slice(0, MAX.options).map((x) => ({ id: newId(8), label: x.label.slice(0, MAX.option), hue: x.hue }));
    fields.set(f.id, f);
    touched.add(f.id);
    newFields.push(f.name);
    return f;
  };
  for (const spec of p.fields) if (!byName(spec.name)) makeField(spec.name, spec.type, spec.options, spec.onCard);
  // Other values in the file, by name: a field each, made as text (long text when they're long).
  const named = new Set<string>();
  for (const c of p.cards) for (const k of c.values.keys()) named.add(k);
  for (const k of named) {
    if (byName(k)) continue;
    const long = p.cards.some((c) => {
      const v = c.values.get(k);
      return typeof v === 'string' && (v.length > 120 || v.includes('\n'));
    });
    const numbers = p.cards.every((c) => !c.values.has(k) || typeof c.values.get(k) === 'number');
    if (!makeField(k, numbers ? 'number' : long ? 'longtext' : 'text')) tally.add(`No field called ${k} here, left out`);
  }

  // Columns: by name, new ones after the board's own, in the file's order.
  const cols = [...t.columns];
  const newColumns: string[] = [];
  let colOrder = Math.max(0, ...cols.map((c) => c.order));
  const column = (name: string): ColumnRec => {
    const found = cols.find((c) => nameKey(c.name) === nameKey(name));
    if (found) return found;
    const c: ColumnRec = { id: newId(), name: name.trim().slice(0, MAX.name), order: (colOrder += 1) };
    cols.push(c);
    newColumns.push(c.name);
    changes.push({ kind: 'column', key: c.id, data: c });
    return c;
  };
  for (const name of p.columns) column(name);
  let into: ColumnRec | undefined = o.into ? cols.find((c) => c.id === o.into) : undefined;
  if (!into && p.cards.some((c) => !c.column)) into = o.into === null || !cols.length ? column(cols.length ? 'Imported' : 'To do') : cols[0];

  // People, by email or name.
  const person = (s: string): MemberRec | undefined => {
    const k = nameKey(s);
    return t.members.find((m) => m.email.toLowerCase() === k) ?? (t.members.filter((m) => nameKey(m.name) === k).length === 1 ? t.members.find((m) => nameKey(m.name) === k) : undefined);
  };

  // Cards: ids first, so a card can wait on one further down the file.
  const ids = p.cards.map(() => newId());
  const refs = new Map<string, string>();
  p.cards.forEach((c, i) => {
    if (c.ref) refs.set(c.ref, ids[i]);
    if (c.title.trim() && !refs.has('title:' + nameKey(c.title))) refs.set('title:' + nameKey(c.title), ids[i]);
  });
  const existing = (s: string) => {
    if (t.cards.some((c) => c.id === s)) return s;
    const same = t.cards.filter((c) => nameKey(c.title) === nameKey(s));
    return same.length === 1 ? same[0].id : undefined;
  };
  const last = new Map<string, number>();
  const orderIn = (col: string) => {
    const n = (last.get(col) ?? Math.max(0, ...t.cards.filter((c) => c.columnId === col).map((c) => c.order))) + 1;
    last.set(col, n);
    return n;
  };
  const dateField = (id: 'start' | 'end') => fields.get(id);

  const out: CardRec[] = [];
  p.cards.forEach((d, i) => {
    let title = d.title.replace(/\s+/g, ' ').trim();
    if (!title) {
      title = 'Untitled';
      tally.add('No title, called Untitled');
    }
    if (title.length > MAX.title) {
      title = title.slice(0, MAX.title);
      tally.add(`A title longer than ${MAX.title} letters was cut short`);
    }
    let desc = d.desc.trim();
    if (desc.length > MAX.desc) {
      desc = desc.slice(0, MAX.desc);
      tally.add('A long description was cut short');
    }
    const col = d.column ? column(d.column) : into!;
    const values: CardRec['values'] = {};
    for (const [key, raw] of [
      ['start', d.start],
      ['end', d.due],
    ] as const) {
      if (raw == null || raw === '') continue;
      const r = readDate(raw, order);
      if (!r) {
        tally.add(`${key === 'start' ? 'Start' : 'Due'} date “${String(raw)}” isn’t a date Boardo reads, left empty`);
        continue;
      }
      values[key] = dateField(key)?.type === 'datetime' && r.at ? r.at : r.date;
    }
    if (d.status) {
      const st = fields.get('status');
      let opt = st && option(st, d.status);
      if (!opt && st && t.admin) {
        opt = addOption(st, d.status) ?? undefined;
        if (opt) newOptions.push(`Status: ${opt.label}`);
      }
      if (opt) values.status = opt.id;
      else tally.add(`No status called “${d.status}” here, left empty`);
    }
    for (const [name, raw] of d.values) {
      if (raw == null || raw === '') continue;
      const f = byName(name);
      if (!f) continue;
      if (f.builtin) {
        tally.add(`${fieldName(f)} is read from its own heading, left out`);
        continue;
      }
      const v = value(f, raw);
      if (v !== undefined) values[f.id] = v;
    }

    const people: string[] = [];
    for (const s of d.people) {
      const m = person(s);
      if (m) people.includes(m.userId) || people.push(m.userId);
      else tally.add(`${s} isn’t in this board, left off`);
    }
    if (people.length > MAX.people) people.length = MAX.people;

    const deps: string[] = [];
    for (const w of d.waitsOn) {
      const id = refs.get(w) ?? refs.get('title:' + nameKey(w)) ?? existing(w);
      if (id && id !== ids[i]) deps.includes(id) || deps.push(id);
      else if (!id) tally.add(`Waits on “${w}”, which isn’t here, left out`);
    }
    if (deps.length > MAX.deps) deps.length = MAX.deps;

    let card: CardRec = {
      id: ids[i],
      columnId: col.id,
      order: orderIn(col.id),
      title,
      desc,
      values,
      assignees: people,
      done: {},
      ...(deps.length ? { deps } : {}),
      archived: d.archived,
      createdBy: t.me,
      created: now,
    };
    card = withNewCardDefaults(card, t.board, t.members.map((m) => m.userId), fields.get('status'));
    out.push(card);
  });

  function value(f: FieldRec, raw: unknown): string | number | boolean | null | undefined {
    const s = typeof raw === 'string' ? raw.trim() : raw;
    switch (f.type) {
      case 'text':
      case 'longtext': {
        const text = String(s);
        if (text.length > MAX.value) tally.add(`${f.name}: a long value was cut short`);
        return f.type === 'text' ? text.replace(/\s+/g, ' ').slice(0, MAX.value) : text.slice(0, MAX.value);
      }
      case 'number': {
        const n = typeof s === 'number' ? s : Number(String(s).replace(/[,\s]/g, ''));
        if (Number.isFinite(n)) return n;
        tally.add(`${f.name}: “${String(s)}” isn’t a number, left empty`);
        return undefined;
      }
      case 'checkbox':
        if (yes(s)) return true;
        if (s === false || /^(n|no|false|0|)$/i.test(String(s))) return undefined;
        tally.add(`${f.name}: “${String(s)}” isn’t yes or no, left empty`);
        return undefined;
      case 'date':
      case 'datetime': {
        const r = readDate(s, order);
        if (!r) {
          tally.add(`${f.name}: “${String(s)}” isn’t a date Boardo reads, left empty`);
          return undefined;
        }
        return f.type === 'datetime' ? (r.at ?? new Date(r.date + 'T00:00').toISOString()) : r.date;
      }
      case 'dropdown': {
        const cur = fields.get(f.id)!;
        let opt = option(cur, String(s));
        if (!opt && t.admin) {
          opt = addOption(cur, String(s)) ?? undefined;
          if (opt) newOptions.push(`${cur.name}: ${opt.label}`);
        }
        if (opt) return opt.id;
        tally.add(`${f.name} has no value “${String(s)}”, left empty`);
        return undefined;
      }
      case 'person': {
        const m = person(String(s));
        if (m) return m.userId;
        tally.add(`${String(s)} isn’t in this board, left out of ${f.name}`);
        return undefined;
      }
    }
  }

  // Fields first, so the cards' values have them when they arrive.
  const fieldChanges = [...touched].map((id) => ({ kind: 'field' as Kind, key: id, data: fields.get(id) }));
  const all = [...fieldChanges, ...changes, ...out.map((c) => ({ kind: 'card' as Kind, key: c.id, data: c }))];
  const shownCols = cols
    .filter((c) => out.some((x) => x.columnId === c.id) || newColumns.includes(c.name))
    .sort((a, b) => a.order - b.order)
    .map((c) => ({ id: c.id, name: c.name, isNew: newColumns.includes(c.name), titles: out.filter((x) => x.columnId === c.id).map((x) => x.title) }));
  return {
    changes: all,
    columns: shownCols,
    cards: out.map((c) => c.id),
    archived: out.filter((c) => c.archived).length,
    newColumns,
    newFields,
    newOptions,
    warnings: tally.list(),
  };
}
