// What an import makes (src/lib/transfer.ts), put through the real Board Durable Object: every
// record it gives is one the board takes, for an admin and for a member.
import { beforeEach, describe, expect, it } from 'vitest';
import type { CardRec, ColumnRec, FieldRec, MemberRec } from '../../shared/model';
import { member, startServer, type FakeServer } from '../../test/fake-board';
import { parse, resolve, type Target } from '../../src/lib/transfer';

let server: FakeServer;

beforeEach(async () => {
  server = startServer();
  await server.create('b1', member('ann', 'admin'));
  await server.join('b1', member('bob'));
});

async function target(me: string, admin: boolean): Promise<Target> {
  const recs = async <T>(kind: string) => (await server.records('b1', kind)) as T[];
  return {
    board: (await recs<{ name: string }>('board'))[0] as never,
    columns: await recs<ColumnRec>('column'),
    fields: await recs<FieldRec>('field'),
    members: await recs<MemberRec>('member'),
    cards: await recs<CardRec>('card'),
    me,
    admin,
  };
}

async function put(userId: string, role: 'admin' | 'member', recs: { kind: string; key: string; data: unknown }[]) {
  const b = await server.board('b1');
  const out: { ok: unknown[]; rejected: unknown[]; conflicts: unknown[] }[] = [];
  // As the device sends them: a hundred at a time, in order.
  for (let i = 0; i < recs.length; i += 100) {
    const base = await Promise.all(
      recs.slice(i, i + 100).map(async (r) => {
        const cur = (server.boards.get('b1')!.ctx.storage.sql.exec('SELECT rev FROM records WHERE kind = ? AND key = ?', r.kind, r.key).toArray()[0]?.rev as number) ?? 0;
        return { ...r, base: cur };
      }),
    );
    const [ack] = (await b.httpSync(userId, role, { t: 'put', id: i, recs: base })) as typeof out;
    out.push(ack);
  }
  return out;
}

const csv = [
  'Column,Title,Description,Start,Due,Status,People,Priority,Size,Waits on',
  'To do,Write the brief,"Who reads it,\nand when",2026-12-20,24/12/2026,Not started,ann@example.com,High,3,',
  'Doing,Send it round,,,,Waiting,bob@example.com,Low,,Write the brief',
  ',Loose card,,,,,,,,',
].join('\n');

describe('an import, on the board', () => {
  it('is taken whole from an admin: new fields, values, columns and cards', async () => {
    const r = resolve(parse(csv, 'x.csv'), await target('ann', true), { into: null, dates: 'dmy' });
    const acks = await put('ann', 'admin', r.changes);
    expect(acks.flatMap((a) => a.rejected)).toEqual([]);
    expect(acks.flatMap((a) => a.conflicts)).toEqual([]);
    const cards = (await server.records('b1', 'card')) as CardRec[];
    expect(cards.map((c) => c.title).sort()).toEqual(['Loose card', 'Send it round', 'Write the brief']);
    const send = cards.find((c) => c.title === 'Send it round')!;
    expect(send.assignees).toEqual(['bob']);
    expect(send.deps).toEqual([cards.find((c) => c.title === 'Write the brief')!.id]);
    expect(((await server.records('b1', 'column')) as ColumnRec[]).map((c) => c.name).sort()).toEqual(['Doing', 'Imported', 'To do']);
  });

  it('is taken from a member, with what only admins may add left out', async () => {
    const r = resolve(parse(csv, 'x.csv'), await target('bob', false), { into: null, dates: 'dmy' });
    expect(r.changes.some((c) => c.kind === 'field')).toBe(false);
    expect(r.warnings.length).toBeGreaterThan(0);
    const acks = await put('bob', 'member', r.changes);
    expect(acks.flatMap((a) => a.rejected)).toEqual([]);
    expect(((await server.records('b1', 'card')) as CardRec[]).length).toBe(3);
  });

  it('adds a few hundred cards in batches, none refused', async () => {
    const text = '# Backlog\n' + Array.from({ length: 450 }, (_, i) => `Card ${i + 1}`).join('\n');
    const r = resolve(parse(text), await target('ann', true), { into: null });
    const acks = await put('ann', 'admin', r.changes);
    expect(acks.flatMap((a) => a.rejected)).toEqual([]);
    expect(((await server.records('b1', 'card')) as CardRec[]).length).toBe(450);
  });
});
