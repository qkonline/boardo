import { describe, expect, it } from 'vitest';
import { DEFAULT_FIELDS, type CardRec, type ColumnRec, type FieldRec, type MemberRec } from '../../shared/model';
import { exportBoard, exportCsv, parse, readCsv, readDate, resolve, sampleCsv, MAX_CARDS, type Target } from './transfer';

const members: MemberRec[] = [
  { userId: 'ann', name: 'Ann Lee', email: 'ann@x.com', hue: 'rose', role: 'admin' },
  { userId: 'bob', name: 'Bob', email: 'bob@x.com', hue: 'cyan', role: 'member' },
];
const priority: FieldRec = {
  id: 'prio',
  name: 'Priority',
  type: 'dropdown',
  order: 4,
  options: [
    { id: 'hi', label: 'High', hue: 'rose' },
    { id: 'lo', label: 'Low', hue: 'slate' },
  ],
};
const columns: ColumnRec[] = [
  { id: 'c1', name: 'To do', order: 1 },
  { id: 'c2', name: 'Doing', order: 2 },
];

function target(extra: Partial<Target> = {}): Target {
  return { board: { name: 'Launch', hue: 'indigo', maxUploadMB: 30 }, columns, fields: [...DEFAULT_FIELDS, priority], members, cards: [], me: 'ann', admin: true, ...extra };
}
const cardsOf = (r: ReturnType<typeof resolve>) => r.changes.filter((c) => c.kind === 'card').map((c) => c.data as CardRec);

describe('reading', () => {
  it('reads a spreadsheet: quotes, line breaks in a cell, any heading words, semicolons', () => {
    const rows = readCsv('Title;Notes;List\r\n"Plan; the ""big"" day";"Line one\nline two";Doing\n');
    expect(rows).toEqual([
      ['Title', 'Notes', 'List'],
      ['Plan; the "big" day', 'Line one\nline two', 'Doing'],
    ]);
    const p = parse('Card name,Details,List,Assigned to,Priority\nA,first,Doing,"ann@x.com, Bob",High\n,,,,\n', 'x.csv');
    expect(p.source).toBe('spreadsheet');
    expect(p.cards).toHaveLength(1);
    expect(p.cards[0]).toMatchObject({ title: 'A', desc: 'first', column: 'Doing', people: ['ann@x.com', 'Bob'] });
    expect(p.cards[0].values.get('Priority')).toBe('High');
  });

  it('says what a spreadsheet without a Title heading needs', () => {
    expect(() => parse('Name of thing,Other\na,b', 'x.csv')).toThrow(/Title heading/);
  });

  it('reads pasted lines: headings are columns, bullets go, indented lines are the description', () => {
    const p = parse('# To do\n- Write the brief\n  who reads it\n  - and when\n* Book a room\n\n## Done\n1. Pick a date\n[x] Ask Ann');
    expect(p.source).toBe('text');
    expect(p.columns).toEqual(['To do', 'Done']);
    expect(p.cards.map((c) => [c.column, c.title, c.desc])).toEqual([
      ['To do', 'Write the brief', 'who reads it\n- and when'],
      ['To do', 'Book a room', ''],
      ['Done', 'Pick a date', ''],
      ['Done', 'Ask Ann', ''],
    ]);
  });

  it('takes pasted spreadsheet rows (from Excel or Sheets, tab separated) as a spreadsheet', () => {
    const p = parse('Title\tDue\nA\t2026-12-24\nB\t');
    expect(p.source).toBe('spreadsheet');
    expect(p.cards.map((c) => c.title)).toEqual(['A', 'B']);
  });

  it('reads JSON: a list of cards, of titles, and columns with cards', () => {
    expect(parse('[{"name":"A","due":"2026-12-24"},"B"]').cards.map((c) => c.title)).toEqual(['A', 'B']);
    const p = parse('{"columns":[{"name":"Ideas","cards":[{"title":"X","fields":{"Priority":"Low"}}]},"Empty"]}');
    expect(p.columns).toEqual(['Ideas', 'Empty']);
    expect(p.cards[0].values.get('Priority')).toBe('Low');
  });

  it('says plainly when a file is not readable', () => {
    expect(() => parse('{"oops":', 'b.json')).toThrow(/isn’t a JSON file/);
    expect(() => parse('   ')).toThrow(/nothing/);
  });
});

describe('dates', () => {
  it('reads the ways people write dates, day or month first as this device does', () => {
    expect(readDate('2026-12-20', 'dmy')).toEqual({ date: '2026-12-20', at: null });
    expect(readDate('03/04/2026', 'dmy')?.date).toBe('2026-04-03');
    expect(readDate('03/04/2026', 'mdy')?.date).toBe('2026-03-04');
    // A day over 12 can only be one way round.
    expect(readDate('20/12/2026', 'mdy')?.date).toBe('2026-12-20');
    expect(readDate('12/20/26', 'dmy')?.date).toBe('2026-12-20');
    expect(readDate('20 Dec 2026', 'dmy')?.date).toBe('2026-12-20');
    expect(readDate('2026-12-20 14:30', 'dmy')?.at).toBe(new Date(2026, 11, 20, 14, 30).toISOString());
    expect(readDate('31/02/2026', 'dmy')).toBeNull();
    expect(readDate('soon', 'dmy')).toBeNull();
  });
});

describe('matching to a board', () => {
  it('puts cards in their columns, new ones made, with their values, people and statuses', () => {
    const p = parse('Column,Title,Due,Status,People,Priority\nDoing,A,24/12/2026,In progress,Ann Lee,high\nReview,B,,Blocked,bob@x.com,\n,C,,,,\n', 'x.csv');
    const r = resolve(p, target(), { into: 'c1', dates: 'dmy', now: 1 });
    expect(r.newColumns).toEqual(['Review']);
    const [a, b, c] = cardsOf(r);
    expect(a).toMatchObject({ columnId: 'c2', title: 'A', values: { end: '2026-12-24', status: 'prog', prio: 'hi' }, assignees: ['ann'], createdBy: 'ann' });
    expect(b).toMatchObject({ title: 'B', values: { status: 'block' }, assignees: ['bob'] });
    expect(b.columnId).toBe(r.changes.find((x) => x.kind === 'column')!.key);
    expect(c.columnId).toBe('c1');
    expect(r.warnings).toEqual([]);
    expect(r.columns.map((x) => [x.name, x.isNew, x.titles])).toEqual([
      ['To do', false, ['C']],
      ['Doing', false, ['A']],
      ['Review', true, ['B']],
    ]);
  });

  it('adds to the end of a column, in the file’s order', () => {
    const existing = [{ id: 'k', columnId: 'c1', order: 7 } as CardRec];
    const r = resolve(parse('one\ntwo'), target({ cards: existing }), { into: 'c1' });
    expect(cardsOf(r).map((c) => c.order)).toEqual([8, 9]);
  });

  it('for an admin, adds the fields, values and statuses the board is missing', () => {
    const p = parse('Title,Status,Priority,Owner team,Estimate\nA,Waiting,Urgent,Design,3\n', 'x.csv');
    const r = resolve(p, target(), { into: 'c1' });
    expect(r.newFields).toEqual(['Owner team', 'Estimate']);
    expect(r.newOptions).toEqual(['Status: Waiting', 'Priority: Urgent']);
    const fields = r.changes.filter((c) => c.kind === 'field').map((c) => c.data as FieldRec);
    // Fields come first, so cards' values have them.
    expect(r.changes.findIndex((c) => c.kind === 'card')).toBeGreaterThan(r.changes.findLastIndex((c) => c.kind === 'field'));
    const status = fields.find((f) => f.id === 'status')!;
    expect(status.options!.filter((o) => o.role)).toHaveLength(2);
    const card = cardsOf(r)[0];
    expect(card.values.status).toBe(status.options!.find((o) => o.label === 'Waiting')!.id);
    expect(Object.values(card.values)).toEqual(expect.arrayContaining(['Design']));
  });

  it('for a member, leaves out what the board is missing and says so, counted', () => {
    const p = parse('Title,Status,Priority,People,Size\nA,Waiting,Urgent,cy@x.com,L\nB,Waiting,,cy@x.com,\n', 'x.csv');
    const r = resolve(p, target({ admin: false, me: 'bob' }), { into: 'c1' });
    expect(r.changes.some((c) => c.kind === 'field')).toBe(false);
    expect(r.warnings).toEqual([
      'No field called Size here, left out',
      'No status called “Waiting” here, left empty (2 cards)',
      'Priority has no value “Urgent”, left empty',
      'cy@x.com isn’t in this board, left off (2 cards)',
    ]);
  });

  it('links cards that wait on others, by id or title, in the file or already on the board', () => {
    const board = [{ id: 'old1', columnId: 'c1', order: 1, title: 'Book a room' } as CardRec];
    const p = parse('{"cards":[{"id":"x1","title":"Write"},{"title":"Send","waitsOn":["x1","Book a room","Nope"]}]}');
    const r = resolve(p, target({ cards: board }), { into: 'c1' });
    const [write, send] = cardsOf(r);
    expect(send.deps).toEqual([write.id, 'old1']);
    expect(r.warnings).toEqual(['Waits on “Nope”, which isn’t here, left out']);
  });

  it('makes a column for cards without one when asked, and the file’s empty columns too', () => {
    const r = resolve(parse('{"columns":["Ideas","Later"],"cards":["A"]}'), target(), { into: null });
    expect(r.newColumns).toEqual(['Ideas', 'Later', 'Imported']);
    expect(cardsOf(r)[0].columnId).toBe(r.columns.find((c) => c.name === 'Imported')!.id);
  });

  it('cuts what is too long, and refuses too many cards at once', () => {
    const r = resolve(parse('x'.repeat(400)), target(), { into: 'c1' });
    expect(cardsOf(r)[0].title).toHaveLength(300);
    expect(r.warnings[0]).toMatch(/cut short/);
    const many = Array.from({ length: MAX_CARDS + 1 }, (_, i) => `card ${i}`).join('\n');
    expect(() => resolve(parse(many), target(), { into: 'c1' })).toThrow(/up to 1,000/);
  });
});

describe('the board file', () => {
  const board: CardRec[] = [
    { id: 'a', columnId: 'c1', order: 1, title: 'A', desc: 'about a', values: { end: '2026-12-24', status: 'done', prio: 'hi' }, assignees: ['ann', 'bob'], done: { ann: 1 }, archived: false, createdBy: 'ann', created: 1 },
    { id: 'b', columnId: 'c2', order: 1, title: 'B', desc: '', values: {}, assignees: [], done: {}, deps: ['a'], archived: true, createdBy: 'ann', created: 1 },
  ];
  const source = { board: { name: 'Launch', hue: 'cyan' as const, maxUploadMB: 30 }, columns, fields: [...DEFAULT_FIELDS, priority], members, cards: board, comments: [{ cardId: 'a', userId: 'bob', at: 0, text: 'hi' }], files: [{ cardId: 'a', name: 'plan.pdf' }] };

  it('writes names, not ids, and reads back into a new board as it was', () => {
    const f = exportBoard(source, new Date(0));
    expect(f.columns[0].cards[0]).toMatchObject({ title: 'A', status: 'Completed', people: ['ann@x.com', 'bob@x.com'], fields: { Priority: 'High' }, done: ['ann@x.com'], comments: [{ by: 'bob@x.com', text: 'hi' }], attachments: ['plan.pdf'] });
    const p = parse(JSON.stringify(f), 'launch.json');
    expect(p).toMatchObject({ source: 'board file', name: 'Launch', hue: 'cyan' });
    // Into a new board: only the default fields and the creator, no columns yet.
    const fresh = target({ columns: [], fields: DEFAULT_FIELDS, members: [members[0]] });
    const r = resolve(p, fresh, { into: null, asBoard: true });
    expect(r.newColumns).toEqual(['To do', 'Doing']);
    expect(r.newFields).toEqual(['Priority']);
    const [a, b] = cardsOf(r);
    expect(a).toMatchObject({ title: 'A', desc: 'about a', values: { end: '2026-12-24', status: 'done' }, assignees: ['ann'] });
    expect(b).toMatchObject({ archived: true, deps: [a.id] });
    expect(r.warnings).toEqual(['bob@x.com isn’t in this board, left off']);
  });

  it('reads a file from the old Download board, records by kind', () => {
    const old = { boardo: 1, board: [source.board], exported: '', column: columns, field: source.fields, member: members, card: board };
    const p = parse(JSON.stringify(old), 'old.json');
    expect(p.name).toBe('Launch');
    expect(p.cards.map((c) => [c.title, c.column, c.status])).toEqual([
      ['A', 'To do', 'Completed'],
      ['B', 'Doing', null],
    ]);
  });

  it('writes a spreadsheet Excel reads, and a sample with the board’s headings', () => {
    const csv = exportCsv(source);
    expect(csv.startsWith('﻿ID,Column,Title,Description,Start,Due,Status,People,Priority,Waits on,Archived\r\n')).toBe(true);
    const back = parse(csv, 'x.csv');
    expect(back.cards.map((c) => [c.ref, c.title, c.waitsOn, c.archived])).toEqual([
      ['a', 'A', [], false],
      ['b', 'B', ['a'], true],
    ]);
    const sample = parse(sampleCsv(source, 'ann'), 's.csv');
    const r = resolve(sample, target(), { into: 'c1' });
    expect(r.warnings).toEqual([]);
    expect(cardsOf(r)[1].deps).toEqual([cardsOf(r)[0].id]);
  });
});
