// The app's state: who's signed in, their boards (each a BoardState kept in sync with its
// board), what's on screen, and every action people take. Changes are applied here at once,
// saved to IndexedDB with a note to send them, and sent by sync.ts when there's a connection.

import {
  between,
  DEFAULT_FIELDS,
  type BoardRec,
  type CardRec,
  type ColumnRec,
  type CommentRec,
  type FieldRec,
  type FileRec,
  type Hue,
  type Kind,
  newId,
  type Note,
  type Role,
} from '../../shared/model';
import { optionWithRole, sameNamed, settle, statusAsPart, withNewCardDefaults } from '../../shared/rules';
import { API, ApiError, call, putBlob, setToken, whenSignedOut } from './api';
import { fitImage } from './images';
import { BoardState } from './board.svelte';
import * as db from './db';
import { splitRid } from './db';
import { exportBoard, exportCsv, sampleCsv, type Resolved, type Source, type Target } from './transfer';
import { draftWords, type KeptDraft } from './draft';
import { Files } from './files.svelte';
import { arrival, type Carried, MOVED_TO, moveUrl } from './move';
import { parsePath, pathOf, type Route, type SettingsTab, titleOf } from './route';
import { alertsOff } from './push';
import { addPasskey, passkeySignIn, passkeysAvailable } from './passkeys';
import { Sync } from './sync';

export interface User {
  id: string;
  email: string;
  name: string | null;
  hue: Hue;
  photo?: string | null;
}

export interface BoardItem {
  id: string;
  name: string;
  hue: Hue;
  role: Role;
}

export interface Invite {
  id: string;
  role: Role;
  expires: number;
  board: { name: string; hue: Hue };
  by: string | null;
}

export type Screen =
  | { name: 'home' }
  | { name: 'board'; id: string }
  | { name: 'boardSettings'; id: string; tab?: SettingsTab }
  | { name: 'mycards' }
  | { name: 'settings' };

export type Theme = 'auto' | 'light' | 'dark';

const keptCopies = (n: number) =>
  n === 1 ? "1 change you hadn't saved or sent is kept in Account." : `${n} changes you hadn't saved or sent are kept in Account.`;

const THEME_KEY = 'boardo:theme';
const SCREEN_KEY = 'boardo:screen';
const HIDE_DONE_KEY = 'boardo:hide-done';
const OTHER_INVITE_KEY = 'boardo:other-invite';
const PASSKEY_ASK_KEY = 'boardo:passkey-ask';
/** An order of the boards not yet saved on the server (made offline): sent on the next refresh. */
const ORDER_KEY = 'boardo:board-order';

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeLocal(key: string, v: string | null): void {
  try {
    if (v == null) localStorage.removeItem(key);
    else localStorage.setItem(key, v);
  } catch {
    /* private mode */
  }
}

/** Boards in the order of `ids`; any not in it keep their order, after. */
function inOrder<T extends { id: string }>(list: T[], ids: string[]): T[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  return [...list].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity));
}

/** The number on the Home Screen icon, where the device shows one. */
function badge(n: number): void {
  const nav = typeof navigator === 'undefined' ? null : (navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> });
  if (!nav?.setAppBadge) return;
  void (n ? nav.setAppBadge(n) : nav.clearAppBadge?.())?.catch(() => {});
}

export class App {
  ready = $state(false);
  user = $state<User | null>(null);
  token: string | null = null;
  boards = $state.raw<BoardItem[]>([]);
  invites = $state.raw<Invite[]>([]);
  data = $state.raw<Record<string, BoardState>>({});
  screen = $state<Screen>({ name: 'home' });
  /** The board whose Activity panel is open. */
  activity = $state<string | null>(null);
  /** The board whose Archived cards panel is open. */
  archive = $state<string | null>(null);
  /** Search across all boards (R9.16): open, and what's typed, kept while the app is open. */
  search = $state({ open: false, q: '' });
  /** Each board's filters and search (R3.6, R3.6a), kept while the app is open, left or not. */
  /** Boards whose completed cards this person hides, kept on this device (R3.6c). */
  hidesDone(id: string): boolean {
    return (readLocal(HIDE_DONE_KEY) ?? '').split(',').includes(id);
  }
  hideDone(id: string, on: boolean): void {
    const ids = new Set((readLocal(HIDE_DONE_KEY) ?? '').split(',').filter(Boolean));
    if (on) ids.add(id);
    else ids.delete(id);
    writeLocal(HIDE_DONE_KEY, ids.size ? [...ids].join(',') : null);
  }
  boardFilters = $state<Record<string, { person: string; status: string; q: string }>>({});
  /** What the Archived panel searches for when it opens (a board's search sends its words). */
  archiveQuery = '';
  /** The card open in the card sheet. */
  open = $state<{ board: string; id: string } | null>(null);
  /** A place from the address whose board hasn't reached this device yet: shown once it has. */
  waiting = $state<Route | null>(null);
  /** The card window's check before something outside it closes it (Back): false when it asked first. */
  cardGuard: (() => boolean) | null = null;
  /** Overlays: New board, invites to show after a link was opened. */
  sheet = $state<'newBoard' | 'shortcuts' | 'import' | null>(null);
  /** What the import sheet adds to: a board (and the column picked for cards without one), or a new board from a file. */
  importing = $state<{ board: string | null; column: string | null; file?: { text: string; name: string } } | null>(null);
  toast = $state<{ text: string; id: number; undo?: () => void } | null>(null);
  theme = $state<Theme>('auto');
  online = $state(typeof navigator === 'undefined' ? true : navigator.onLine);
  /** Whether I've connected an app (Elastic) to my account; null until known. The card's Time row shows only then, or once time is logged on it. */
  usesElastic = $state<boolean | null>(null);
  /** An invite link was opened (`?invite=`): accepted once signed in. */
  inviteToken: string | null = null;
  /** Just signed in with a code on a device that can hold a passkey, and none is set up yet. */
  offerPasskey = $state(false);
  /** Saving on this device is failing ('full': out of storage): changes wait here, shown, until it works. */
  saveError = $state<'full' | 'failed' | null>(null);
  /** Changes made here that this device hasn't managed to store yet, oldest first. */
  private unsaved: { board: string; kind: Kind; key: string; data: unknown }[] = [];
  private saving = false;
  private saveRetry: ReturnType<typeof setTimeout> | null = null;
  /** The bell: this person's latest updates, how many came since it was last opened, and whether it's open. */
  notes = $state.raw<Note[]>([]);
  /** Whether the updates have come from the server since this copy started (they aren't kept on the device). */
  notesLoaded = $state(false);
  unseen = $state(0);
  bell = $state(false);
  private noteWait: ReturnType<typeof setTimeout> | null = null;
  /** The last build at the old address, handing this copy over (moveHome()). */
  moving = $state<'saving' | 'offline' | 'going' | null>(null);
  /** A sign-in carried from the old address, waiting for "Continue as …?" (arrive()). */
  handoff = $state<{ code: string; email: string } | null>(null);
  /** My cards: group by deadline or by project. */
  myCardsBy = $state<'deadline' | 'project'>('deadline');

  files = new Files((t) => this.say(t));
  private sync: Sync;
  private pending = new Map<string, number>();
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.sync = new Sync(API, {
      changed: (board, ids) => void this.reload(board, ids),
      status: (board, s) => {
        const b = this.data[board];
        if (b) b.status = s;
      },
      signedOut: () => void this.signedOut(),
      removed: (board, kept) => this.boardGone(board, kept),
      // A board says there's something new: fetch once, even when several say so together.
      noted: () => {
        if (this.noteWait) clearTimeout(this.noteWait);
        this.noteWait = setTimeout(() => ((this.noteWait = null), void this.loadNotes()), 400);
      },
      refused: (board, n) => {
        const name = this.boards.find((x) => x.id === board)?.name ?? 'the board';
        this.say(
          n === 1
            ? `A change in ${name} wasn't allowed, so it was undone. A copy is in Account.`
            : `${n} changes in ${name} weren't allowed, so they were undone. Copies are in Account.`,
        );
      },
    });
    whenSignedOut(() => void this.signedOut());
    this.readOtherInvite();
    const t = readLocal(THEME_KEY);
    this.theme = t === 'light' || t === 'dark' ? t : 'auto';
  }

  // ---------- starting up ----------

  async init(): Promise<void> {
    const params = new URLSearchParams(location.search);
    const invite = params.get('invite');
    // A card's link as Elastic opens it (`?card=<board>/<card>`) becomes the card's own address.
    const cardLink = params.get('card')?.split('/');
    // A notification tapped while Boardo was closed (src/sw.js).
    const noteLink = params.get('note');
    if (invite) this.inviteToken = invite;
    if (invite || cardLink || noteLink)
      history.replaceState(null, '', cardLink?.length === 2 ? `/b/${cardLink[0]}/c/${cardLink[1]}` : location.pathname);
    // The place the address names (src/lib/route.ts), if any.
    const route = parsePath(location.pathname);
    const session = await db.getMeta<{ token: string; user: User }>('session');
    if (session) {
      // Devices signed in before the owner was noted: note it now.
      if (!(await db.getMeta('owner'))) await db.putMeta('owner', session.user.id);
      this.token = session.token;
      this.user = session.user;
      setToken(session.token);
      this.boards = (await db.getMeta<BoardItem[]>('boards')) ?? [];
      await this.loadLocal();
      if (route) this.showRoute(route);
      else this.restoreScreen();
      this.sync.start(session.token, this.boards.map((b) => b.id));
      void this.refresh();
      void this.loadNotes().then(() => noteLink && this.openNoteById(noteLink));
      await this.files.load();
      void this.files.pump();
    }
    addEventListener('popstate', () => this.moved());
    // A notification tapped while Boardo was open.
    navigator.serviceWorker?.addEventListener('message', (e) => {
      if (e.data?.t === 'open-note' && typeof e.data.id === 'string') void this.loadNotes().then(() => this.openNoteById(e.data.id));
    });
    if (typeof addEventListener === 'function') {
      addEventListener('online', () => {
        this.online = true;
        this.retrySaves();
        void this.refresh();
        void this.loadNotes();
        void this.files.pump();
      });
      addEventListener('offline', () => (this.online = false));
      document.addEventListener('visibilitychange', () => {
        const v = !document.hidden;
        this.sync.setVisible(v);
        if (v) {
          this.retrySaves();
          void this.refresh();
          void this.loadNotes();
          void this.files.pump();
        }
      });
    }
    // Arrived from the app's old address: this device's settings, and its sign-in (move.ts).
    const came = arrival();
    if (came) await this.arrive(came);
    this.ready = true;
    void db.requestPersistence();
    // Boards that sync over plain requests can't be told at once: look now and then.
    setInterval(() => typeof document !== 'undefined' && !document.hidden && void this.loadNotes(), 120_000);
  }

  /**
   * Arrived from the old address with its device settings and, if signed in there, a sign-in
   * code. The code is only used once the person says it's them ("Continue as …?"), and never
   * while signed in here as someone else: a link with someone else's code mustn't sign anyone
   * in to that account unawares.
   */
  private async arrive(came: NonNullable<ReturnType<typeof arrival>>): Promise<void> {
    if (came.settings.theme) this.setTheme(came.settings.theme);
    if (came.settings.passkeyAsk) writeLocal(PASSKEY_ASK_KEY, came.settings.passkeyAsk);
    if (!came.code) return;
    let email: string;
    try {
      email = (await call<{ email: string }>('/auth/handoff', { code: came.code, peek: true })).email;
    } catch (e) {
      this.say((e as Error).message);
      return;
    }
    if (this.token) {
      if (this.user && this.user.email !== email)
        this.say(`You're signed in here as ${this.user.email}, so the sign-in for ${email} wasn't used. Sign out first to use it.`);
      return;
    }
    this.handoff = { code: came.code, email };
  }

  /** The answer to "Continue as …?": sign in with the carried code, or not. */
  async takeHandoff(yes: boolean): Promise<void> {
    const h = this.handoff;
    if (!h) return;
    try {
      if (yes) await this.signedIn(await call<{ token: string; user: User }>('/auth/handoff', { code: h.code }));
    } catch (e) {
      this.say((e as Error).message);
    } finally {
      this.handoff = null;
    }
  }

  /** This device's own settings, to carry to a new address. */
  private carried(): Carried {
    return { theme: this.theme, ...(readLocal(PASSKEY_ASK_KEY) === 'no' ? { passkeyAsk: 'no' as const } : {}) };
  }

  /**
   * The last build left at the old address (`MOVED_TO`): once everything changed here has reached
   * the boards (saved on this device, uploaded, synced), go to the new address, taking this
   * sign-in (a one-time code) and this device's settings. Offline it waits, and says so.
   */
  async moveHome(): Promise<void> {
    if (!MOVED_TO || this.moving === 'going') return;
    this.moving = 'saving';
    // The sign-in has to be loaded first, or this would leave without it.
    while (!this.ready) await new Promise((r) => setTimeout(r, 100));
    const since = Date.now();
    for (;;) {
      const signedIn = !!this.token;
      this.retrySaves();
      void this.files.pump();
      const saved = !this.hasUnsaved && this.files.queue.length === 0;
      const live = this.boards.every((b) => this.data[b.id]?.status === 'live');
      // Records a board won't take stay behind rather than keep everyone waiting.
      const synced = (await this.sync.drained()) || (live && Date.now() - since > 30_000);
      if (!signedIn || (saved && synced)) {
        try {
          const code = signedIn ? (await call<{ code: string }>('/account/handoff')).code : null;
          this.moving = 'going';
          const to = moveUrl(code, this.carried());
          // Nothing is left behind at the old address, which other pages on that site could read:
          // everything has reached the boards, and this session ends once the new address uses the code.
          this.sync.stop();
          await db.clearAll().catch(() => {});
          location.replace(to);
          return;
        } catch (e) {
          // Signed out meanwhile: go anyway, to sign in there.
          if (e instanceof ApiError && e.status === 401) {
            this.moving = 'going';
            location.replace(moveUrl(null, this.carried()));
            return;
          }
        }
      }
      const offline = !this.online || this.boards.some((b) => this.data[b.id]?.status === 'offline');
      this.moving = offline ? 'offline' : 'saving';
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  private async loadLocal(): Promise<void> {
    const all = await db.getRecords();
    const data: Record<string, BoardState> = {};
    for (const b of this.boards) data[b.id] = new BoardState(b.id);
    const by = new Map<string, { kind: Kind; key: string; data: unknown }[]>();
    for (const r of all) {
      if (!data[r.board]) continue;
      let list = by.get(r.board);
      if (!list) by.set(r.board, (list = []));
      list.push(r);
    }
    for (const [id, recs] of by) data[id].apply(recs);
    this.data = data;
  }

  private restoreScreen(): void {
    try {
      const s = JSON.parse(readLocal(SCREEN_KEY) ?? 'null') as Screen | null;
      if (!s) return;
      if ('id' in s && !this.boards.some((b) => b.id === s.id)) return;
      // Activity used to be a screen of its own.
      if ((s.name as string) === 'activity' && 'id' in s) return void (this.screen = { name: 'board', id: s.id });
      this.screen = s;
    } catch {
      /* ignore */
    }
  }

  /** The board list and invites, from the server. Boards gone from it are dropped here. */
  /** Whether an app is connected (Account's Connected apps sets it too). */
  async checkApps(): Promise<void> {
    try {
      this.usesElastic = (await call<{ apps: unknown[] }>('/apps')).apps.length > 0;
    } catch {
      /* offline: asked again on the next refresh */
    }
  }

  async refresh(): Promise<void> {
    if (!this.token) return;
    let res: { user: User; boards: BoardItem[]; invites: Invite[] };
    await this.sendOrder();
    try {
      res = await call('/boards');
    } catch {
      return;
    }
    // An order still waiting to be saved wins over the server's older one.
    const waiting = this.orderWaiting();
    if (waiting) res.boards = inOrder(res.boards, waiting);
    if (this.usesElastic === null) void this.checkApps();
    this.user = res.user;
    await db.putMeta('session', { token: this.token, user: res.user });
    await this.setBoards(res.boards);
    this.invites = res.invites;
    // Once they've given their name, so the board's people hear who joined.
    if (this.inviteToken && this.user?.name) {
      const t = this.inviteToken;
      this.inviteToken = null;
      await this.acceptInvite({ token: t });
    }
  }

  private async setBoards(list: BoardItem[]): Promise<void> {
    const ids = new Set(list.map((b) => b.id));
    for (const b of this.boards)
      if (!ids.has(b.id)) {
        const kept = await db.dropBoard(b.id);
        if (kept) this.say(`You're no longer in ${b.name}. ${keptCopies(kept)}`);
      }
    const data: Record<string, BoardState> = {};
    for (const b of list) data[b.id] = this.data[b.id] ?? new BoardState(b.id);
    this.boards = list;
    this.data = data;
    await db.putMeta('boards', list);
    this.sync.setBoards(list.map((b) => b.id));
    const s = this.screen;
    if ('id' in s && !ids.has(s.id)) this.go({ name: 'home' });
    // A place from the address, waiting for its board: shown now, or let go if it isn't one of theirs.
    if (this.waiting && !this.showRoute(this.waiting)) this.waiting = null;
    if (this.open && !ids.has(this.open.board)) this.open = null;
    if (this.activity && !ids.has(this.activity)) this.activity = null;
    if (this.archive && !ids.has(this.archive)) this.archive = null;
  }

  private boardGone(id: string, kept = 0): void {
    const b = this.boards.find((x) => x.id === id);
    if (!b) return;
    void this.setBoards(this.boards.filter((x) => x.id !== id));
    this.say(`You're no longer in ${b.name}.${kept ? ` ${keptCopies(kept)}` : ''}`);
  }

  /** Records that changed from the board: reload them, unless a change made here is still saving. */
  private async reload(board: string, ids: string[]): Promise<void> {
    const b = this.data[board];
    if (!b) return;
    const recs: { kind: Kind; key: string; data: unknown }[] = [];
    for (const id of ids) {
      if (this.pending.get(id)) continue;
      const [, kind, key] = splitRid(id);
      recs.push({ kind, key, data: await db.getRecord(id) });
    }
    b.apply(recs);
    // The board's own name and colour show in the board list too.
    if (recs.some((r) => r.kind === 'board') && b.board)
      this.boards = this.boards.map((x) => (x.id === board ? { ...x, name: b.board!.name, hue: b.board!.hue } : x));
  }

  // ---------- signing in ----------

  /** `turnstile`: Cloudflare Turnstile's answer, when it's on (src/lib/turnstile.ts). */
  async sendCode(email: string, turnstile?: string): Promise<void> {
    await call('/auth/code/send', turnstile ? { email, turnstile } : { email });
  }

  async verifyCode(email: string, code: string): Promise<void> {
    const res = await call<{ token: string; user: User; fresh: boolean }>('/auth/code/verify', { email, code });
    await this.signedIn(res);
    // A new account isn't asked at once: the offer waits for the next sign-in with a code.
    if (!res.fresh) void this.maybeOfferPasskey();
  }

  /** Sign in with a passkey (`autofill`: picked from the email field's suggestions). */
  async signInWithPasskey(autofill = false): Promise<void> {
    await this.signedIn(await passkeySignIn<{ token: string; user: User; fresh: boolean }>(autofill));
  }

  private async maybeOfferPasskey(): Promise<void> {
    if (!passkeysAvailable() || readLocal(PASSKEY_ASK_KEY) === 'no') return;
    try {
      const { passkeys } = await call<{ passkeys: unknown[] }>('/me/passkeys');
      this.offerPasskey = !passkeys.length;
    } catch {
      /* offline: ask another time */
    }
  }

  async addPasskey(): Promise<void> {
    await addPasskey();
    this.offerPasskey = false;
  }

  /** Not now: the offer comes back after the next sign-in with a code; Don't ask stops it. */
  dismissPasskey(forGood: boolean): void {
    this.offerPasskey = false;
    if (forGood) writeLocal(PASSKEY_ASK_KEY, 'no');
  }

  private async signedIn(res: { token: string; user: User }): Promise<void> {
    // A link opened before signing in (a board, a card) is where this person meant to go: it waits
    // for their boards, and the address stays as it is meanwhile.
    this.waiting = parsePath(location.pathname);
    // Anything left on this device from someone else (sign-out normally clears it, but it can be
    // cut short) goes first, so none of it reaches this account or is sent as theirs.
    if ((await db.getMeta('owner')) !== res.user.id) {
      await db.clearAll();
      this.files.clear();
    }
    this.token = res.token;
    this.user = res.user;
    setToken(res.token);
    await db.putMeta('session', { token: res.token, user: res.user });
    await db.putMeta('owner', res.user.id);
    this.boards = [];
    this.data = {};
    this.screen = { name: 'home' };
    this.sync.start(res.token, []);
    await this.refresh();
    this.waiting = null;
    void this.loadNotes();
  }

  async saveProfile(patch: { name?: string; hue?: Hue }): Promise<void> {
    const res = await call<{ user: User }>('/me', patch);
    this.user = res.user;
    await db.putMeta('session', { token: this.token, user: res.user });
    if (this.inviteToken) await this.refresh();
  }

  /** Changing one's email: a code goes to the new address first. */
  async sendEmailChange(email: string): Promise<void> {
    await call('/me/email/send', { email });
  }

  async confirmEmailChange(email: string, code: string): Promise<void> {
    const res = await call<{ user: User }>('/me/email/verify', { email, code });
    this.user = res.user;
    await db.putMeta('session', { token: this.token, user: res.user });
  }

  /** A profile photo, already made square and small (`squarePhoto`), uploaded. */
  async setPhoto(photo: Blob): Promise<void> {
    const res = await putBlob<{ user: User | null }>('/me/photo', photo);
    if (res.user) this.user = res.user;
    await db.putMeta('session', { token: this.token, user: this.user });
  }

  async removePhoto(): Promise<void> {
    const res = await call<{ user: User | null }>('/me/photo/remove');
    if (res.user) this.user = res.user;
    await db.putMeta('session', { token: this.token, user: this.user });
  }

  async signOut(): Promise<void> {
    // This device stops getting notifications for this person (someone else may sign in here).
    await alertsOff().catch(() => {});
    try {
      await call('/auth/signout');
    } catch {
      /* gone anyway */
    }
    await this.signedOut();
  }

  /** Sign out every other device signed in to this account. */
  async signOutOthers(): Promise<void> {
    await call('/auth/signout/others');
  }

  async deleteAccount(): Promise<void> {
    await call('/me/delete');
    await this.signedOut();
  }

  /** Signed out (here or elsewhere): nothing about any board stays on this device. */
  private async signedOut(): Promise<void> {
    if (!this.token) return;
    this.sync.stop();
    this.token = null;
    setToken(null);
    await db.clearAll();
    this.files.clear();
    this.unsaved = [];
    this.saveError = null;
    this.notes = [];
    this.notesLoaded = false;
    this.unseen = 0;
    this.bell = false;
    badge(0);
    this.user = null;
    this.boards = [];
    this.invites = [];
    this.usesElastic = null;
    this.data = {};
    this.open = null;
    this.activity = null;
    this.archive = null;
    this.sheet = null;
    this.screen = { name: 'home' };
    this.setOtherInvite(null);
    writeLocal(HIDE_DONE_KEY, null);
    writeLocal(SCREEN_KEY, null);
    writeLocal(ORDER_KEY, null);
  }

  /**
   * This person's own order of their boards (R2.5a), from dragging them on Boards: shown at once,
   * and kept on the server so every device has it. Offline, it waits and goes on the next refresh.
   */
  async reorderBoards(ids: string[]): Promise<void> {
    const next = inOrder(this.boards, ids);
    if (next.map((b) => b.id).join() === this.boards.map((b) => b.id).join()) return;
    this.boards = next;
    await db.putMeta('boards', next);
    writeLocal(ORDER_KEY, JSON.stringify(next.map((b) => b.id)));
    await this.sendOrder();
  }

  private orderWaiting(): string[] | null {
    try {
      const ids = JSON.parse(readLocal(ORDER_KEY) ?? 'null');
      return Array.isArray(ids) ? ids : null;
    } catch {
      return null;
    }
  }

  private async sendOrder(): Promise<void> {
    const ids = this.orderWaiting();
    if (!ids || !this.token) return;
    try {
      await call('/boards/order', { ids });
      if (this.orderWaiting()?.join() === ids.join()) writeLocal(ORDER_KEY, null);
    } catch {
      /* kept, and sent again on the next refresh */
    }
  }

  // ---------- screens ----------

  /** This place's address and the window's title (src/lib/route.ts). */
  get path(): string {
    return pathOf(this.screen, this.open, (id) => this.boards.find((b) => b.id === id)?.name);
  }
  get title(): string {
    const card = this.open ? (this.data[this.open.board]?.card.get(this.open.id)?.title ?? '') : undefined;
    return titleOf(this.screen, card, (id) => this.boards.find((b) => b.id === id)?.name);
  }

  /** Show the place an address names. A board not on this device yet waits in `waiting`. */
  showRoute(r: Route): boolean {
    const id = 'id' in r.screen ? r.screen.id : null;
    if (id && !this.boards.some((b) => b.id === id)) {
      this.waiting = r;
      return false;
    }
    this.waiting = null;
    this.go(r.screen);
    if (r.card) this.open = r.card;
    return true;
  }

  /** Back or Forward. A card with changes not yet saved asks first, and the address stays on it. */
  private moved(): void {
    const r = parsePath(location.pathname);
    if (this.open && r?.card?.id !== this.open.id && this.cardGuard && !this.cardGuard()) {
      history.pushState(null, '', this.path);
      return;
    }
    if (r && this.showRoute(r)) return;
    this.waiting = null;
    this.go({ name: 'home' });
  }

  go(s: Screen): void {
    this.screen = s;
    this.search.open = false;
    this.open = null;
    this.activity = null;
    this.archive = null;
    writeLocal(SCREEN_KEY, JSON.stringify(s));
    if (typeof window !== 'undefined') window.scrollTo({ top: 0 });
  }

  /** Another tab of Board settings: the same place, so drafts stay and the address is replaced. */
  settingsTab(tab: SettingsTab): void {
    if (this.screen.name !== 'boardSettings') return;
    this.screen = { ...this.screen, tab };
    writeLocal(SCREEN_KEY, JSON.stringify(this.screen));
  }

  openCard(board: string, id: string): void {
    this.open = { board, id };
  }

  /** A short message; with `undo`, it stays a little longer and carries an Undo button. */
  say(text: string, undo?: () => void): void {
    this.toast = { text, id: Date.now(), undo };
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toast = null), undo ? 6000 : 4000);
  }

  setTheme(t: Theme): void {
    this.theme = t;
    writeLocal(THEME_KEY, t === 'auto' ? null : t);
    if (t === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
  }

  /** My role in a board: as the board itself last said, else as the board list says. */
  roleIn(board: string): Role | undefined {
    const me = this.user?.id;
    return (me && this.data[board]?.member.get(me)?.role) || this.boards.find((b) => b.id === board)?.role;
  }

  isAdmin(board: string): boolean {
    return this.roleIn(board) === 'admin';
  }

  // ---------- boards ----------

  async createBoard(name: string, hue: Hue): Promise<void> {
    const res = await call<{ board: BoardItem }>('/boards/create', { name, hue });
    await this.setBoards([...this.boards, res.board]);
    this.sheet = null;
    this.go({ name: 'board', id: res.board.id });
  }

  async deleteBoard(id: string): Promise<void> {
    await call('/boards/delete', { board: id });
    await this.setBoards(this.boards.filter((b) => b.id !== id));
  }

  async leaveBoard(id: string): Promise<void> {
    await call('/members/remove', { board: id });
    await this.setBoards(this.boards.filter((b) => b.id !== id));
  }

  async acceptInvite(by: { id?: string; token?: string }): Promise<void> {
    try {
      const res = await call<{ board: BoardItem | null }>('/invites/accept', by);
      await this.refresh();
      if (res.board) {
        this.go({ name: 'board', id: res.board.id });
        this.say(`You joined ${res.board.name}.`);
      }
    } catch (e) {
      // Signed in with another address than the invite's: said on Boards until dealt with.
      if (by.token && (e as ApiError).status === 403) {
        const { board } = await call<{ board: { name: string } }>('/invites/peek', { token: by.token }).catch(() => ({ board: { name: 'a board' } }));
        this.setOtherInvite({ token: by.token, board: board.name });
        this.go({ name: 'home' });
      } else this.say((e as Error).message);
      await this.refresh();
    }
  }

  /** An invite opened here that was sent to another address than this account's. */
  otherInvite = $state<{ token: string; board: string } | null>(null);
  setOtherInvite(v: { token: string; board: string } | null): void {
    this.otherInvite = v;
    writeLocal(OTHER_INVITE_KEY, v && JSON.stringify(v));
  }
  private readOtherInvite(): void {
    try {
      const v = JSON.parse(readLocal(OTHER_INVITE_KEY) ?? 'null');
      if (v && typeof v.token === 'string' && typeof v.board === 'string') this.otherInvite = v;
    } catch {
      /* not one */
    }
  }
  /** Sign out, keeping the invite for the next sign-in. Not while changes here would be lost: Account asks. */
  async useOtherAddress(): Promise<void> {
    const t = this.otherInvite?.token;
    if (!t) return;
    if (await this.unsent()) {
      this.go({ name: 'settings' });
      this.say("Some changes haven't reached Boardo yet. Sign out here once they have.");
      return;
    }
    this.inviteToken = t;
    await this.signOut();
  }

  async declineInvite(id: string): Promise<void> {
    await call('/invites/decline', { id });
    this.invites = this.invites.filter((i) => i.id !== id);
  }

  // ---------- changing records ----------

  /**
   * Save changes to a board's records: shown at once, stored, then sent. If this device can't
   * store them, they stay shown and wait in `unsaved`, behind any already waiting, while a
   * banner says so and saving is tried again.
   */
  async put(board: string, changes: { kind: Kind; key: string; data: unknown }[]): Promise<void> {
    const b = this.data[board];
    if (!b || !changes.length) return;
    b.apply(changes);
    const recs = changes.map((c) => ({ board, ...c }));
    this.hold(recs);
    if (this.unsaved.length || this.saving) {
      this.unsaved.push(...recs);
      return;
    }
    try {
      await db.putLocal(recs);
    } catch (e) {
      this.unsaved.push(...recs);
      this.saveFailed(e);
      return;
    }
    this.letGo(recs);
    this.sync.kick(board);
  }

  /** Changes being stored: news from the board doesn't replace them on screen meanwhile. */
  private hold(recs: { board: string; kind: Kind; key: string }[]): void {
    for (const r of recs) {
      const id = db.rid(r.board, r.kind, r.key);
      this.pending.set(id, (this.pending.get(id) ?? 0) + 1);
    }
  }

  private letGo(recs: { board: string; kind: Kind; key: string }[]): void {
    for (const r of recs) {
      const id = db.rid(r.board, r.kind, r.key);
      const n = (this.pending.get(id) ?? 1) - 1;
      if (n > 0) this.pending.set(id, n);
      else this.pending.delete(id);
    }
  }

  private saveFailed(e: unknown): void {
    console.error('Saving', e);
    this.saveError = (e as DOMException)?.name === 'QuotaExceededError' ? 'full' : 'failed';
    if (!this.saveRetry) this.saveRetry = setTimeout(() => ((this.saveRetry = null), this.retrySaves()), 5000);
  }

  /** Try again to store the changes waiting here, in the order they were made. */
  private retrySaves(): void {
    if (this.saving || !this.unsaved.length) return;
    this.saving = true;
    const batch = this.unsaved.splice(0);
    void db.putLocal(batch).then(
      () => {
        this.saving = false;
        this.letGo(batch);
        for (const board of new Set(batch.map((r) => r.board))) this.sync.kick(board);
        if (this.unsaved.length) return this.retrySaves();
        this.saveError = null;
      },
      (e) => {
        this.saving = false;
        this.unsaved.unshift(...batch);
        this.saveFailed(e);
      },
    );
  }

  /** Whether changes made here are still waiting to be stored (a reload now would lose them). */
  get hasUnsaved(): boolean {
    return this.unsaved.length > 0 || this.saving;
  }

  /**
   * How many changes made here haven't reached the boards: not stored yet, stored but not sent,
   * or files waiting to upload. Signing out clears the device, so it asks first when there are any.
   */
  async unsent(): Promise<number> {
    const outbox = await db.getOutbox().catch(() => [] as string[]);
    return this.unsaved.length + outbox.length + this.files.queue.length;
  }

  /** The changes that haven't reached the boards (see `unsent`), as a file to keep. */
  async downloadUnsaved(): Promise<void> {
    const names = new Map(this.boards.map((b) => [b.id, b.name]));
    const out: object[] = this.unsaved.map((r) => ({ board: names.get(r.board) ?? r.board, kind: r.kind, data: r.data }));
    for (const id of await db.getOutbox().catch(() => [] as string[])) {
      const [board, kind] = splitRid(id);
      out.push({ board: names.get(board) ?? board, kind, data: await db.getRecord(id).catch(() => null) });
    }
    for (const u of this.files.queue) out.push({ board: names.get(u.board) ?? u.board, kind: 'file', data: { card: u.card, name: u.name } });
    const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `boardo-unsaved-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** A board as its import and export see it (src/lib/transfer.ts). */
  target(board: string): Target | null {
    const b = this.data[board];
    if (!b || !this.user) return null;
    return { board: b.board, columns: b.columns, fields: b.fields, members: b.members, cards: [...b.card.values()], me: this.user.id, admin: this.isAdmin(board) };
  }

  private save(text: string, type: string, name: string): void {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private fileName(board: string, ext: string): string {
    const name = this.boards.find((b) => b.id === board)?.name ?? 'board';
    return `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'board'}-${new Date().toISOString().slice(0, 10)}.${ext}`;
  }

  private source(board: string): Source {
    const b = this.data[board];
    return { board: b.board, columns: b.columns, fields: b.fields, members: b.members, cards: [...b.card.values()], comments: [...b.comment.values()], files: [...b.file.values()] };
  }

  /** The whole board as a board file (admins, R3.8c): read back in, it makes the board again. */
  downloadBoard(board: string): void {
    if (!this.data[board]) return;
    this.save(JSON.stringify(exportBoard(this.source(board)), null, 2), 'application/json', this.fileName(board, 'json'));
  }

  /** Every card as a spreadsheet, a row each (admins, R3.8c). */
  downloadCsv(board: string): void {
    if (!this.data[board]) return;
    this.save(exportCsv(this.source(board)), 'text/csv', this.fileName(board, 'csv'));
  }

  /** A spreadsheet to fill in, with this board's headings (R3.8a). */
  downloadSample(board: string | null): void {
    const b = board ? this.data[board] : null;
    const text = sampleCsv(b ? { columns: b.columns, fields: b.fields, members: b.members } : { columns: [], fields: DEFAULT_FIELDS, members: [] }, this.user?.id);
    this.save(text, 'text/csv', 'boardo-cards.csv');
  }

  openImport(board: string | null, column: string | null = null, file?: { text: string; name: string }): void {
    this.importing = { board, column, file };
    this.sheet = 'import';
  }

  /**
   * Add what a file matched to (R3.8b): fields first, then columns, then cards. Undo archives the
   * cards and takes away the columns it made (a card is deleted for good only from Archived).
   */
  async importInto(board: string, r: Resolved): Promise<void> {
    await this.put(board, r.changes);
    const n = r.cards.length;
    const what = [n ? (n === 1 ? '1 card' : `${n.toLocaleString()} cards`) : '', r.newColumns.length ? (r.newColumns.length === 1 ? '1 column' : `${r.newColumns.length} columns`) : '']
      .filter(Boolean)
      .join(' and ');
    const newCols = r.changes.filter((c) => c.kind === 'column').map((c) => c.key);
    this.say(`Added ${what || 'nothing'}`, () => {
      const b = this.data[board];
      if (!b) return;
      const back: { kind: Kind; key: string; data: unknown }[] = [];
      for (const id of r.cards) {
        const c = b.card.get(id);
        if (c && !c.archived) back.push({ kind: 'card', key: id, data: { ...c, archived: true } });
      }
      // A column it made goes only when nothing else was added to it since.
      for (const id of newCols)
        if (b.column.has(id) && b.cardsIn(id).every((c) => r.cards.includes(c.id))) back.push({ kind: 'column', key: id, data: null });
      void this.put(board, back).then(() => this.say(n ? 'Import undone. Its cards are in Archived.' : 'Import undone.'));
    });
  }

  /** A new board from a board file, a spreadsheet or lines (R3.8d): made, then filled once it has arrived here. */
  async importBoard(name: string, hue: Hue, into: (t: Target) => Resolved): Promise<void> {
    const res = await call<{ board: BoardItem }>('/boards/create', { name, hue });
    const id = res.board.id;
    await this.setBoards([...this.boards, res.board]);
    // Its first records (the default fields, its admin) come from the board: wait for them.
    const until = Date.now() + 20_000;
    while (!(this.data[id]?.field.has('status') && this.data[id]?.member.has(this.user!.id))) {
      if (Date.now() > until) {
        this.sheet = null;
        this.go({ name: 'board', id });
        throw new Error('The board was made, but it hasn’t reached this device yet. Import the file into it from Board settings.');
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    const r = into(this.target(id)!);
    await this.put(id, r.changes);
    this.sheet = null;
    this.importing = null;
    this.go({ name: 'board', id });
    this.say(`Made ${name} with ${r.cards.length === 1 ? '1 card' : `${r.cards.length.toLocaleString()} cards`}${r.archived ? `, ${r.archived} of them archived` : ''}`);
  }

  // ---------- the bell ----------

  async loadNotes(): Promise<void> {
    if (!this.token) return;
    try {
      const res = await call<{ notes: Note[]; unseen: number }>('/notes');
      this.notes = res.notes;
      this.notesLoaded = true;
      // Open: whatever just came is seen already.
      if (this.bell && res.unseen) void call('/notes/seen').catch(() => {});
      this.unseen = this.bell ? 0 : res.unseen;
      badge(this.unseen);
    } catch {
      /* offline: the last ones stay */
    }
  }

  /** The bell opened: the red count goes, here and on the person's other devices. */
  openBell(): void {
    this.bell = true;
    if (!this.unseen) return;
    this.unseen = 0;
    badge(0);
    void call('/notes/seen').catch(() => {});
  }

  /** An update tapped: it's read, and its card (or board) opens. */
  openNote(n: Note): void {
    this.bell = false;
    if (!n.read) {
      this.notes = this.notes.map((x) => (x.id === n.id ? { ...x, read: true } : x));
      void call('/notes/read', { ids: [n.id] }).catch(() => {});
    }
    if (!this.boards.some((b) => b.id === n.board)) return this.say(`You're no longer in ${n.boardName}.`);
    this.go({ name: 'board', id: n.board });
    if (!n.card) return;
    if (this.data[n.board] && !this.data[n.board].card.get(n.card)) return this.say("That card isn't there any more.");
    this.open = { board: n.board, id: n.card };
  }

  openNoteById(id: string): void {
    const n = this.notes.find((x) => x.id === id);
    if (n) this.openNote(n);
  }

  async readAllNotes(): Promise<void> {
    this.notes = this.notes.map((x) => (x.read ? x : { ...x, read: true }));
    this.unseen = 0;
    badge(0);
    await call('/notes/read', {}).catch(() => {});
  }

  // ---------- changes the board refused ----------

  /** Copies of changes the board refused, on every board, newest first, with the board's name. */
  async undoneChanges(): Promise<(db.Refused & { boardName: string })[]> {
    // Drafts of cards that were deleted while they weren't open.
    for (const d of await db.getDrafts()) {
      const b = this.data[d.board];
      if (b?.loaded && b.status === 'live' && !b.card.has(d.card)) await this.keepDraftWords(d.board, d.card, d.kept);
    }
    const out: (db.Refused & { boardName: string })[] = await db.getLost();
    for (const b of this.boards) for (const r of await db.getRefused(b.id)) out.push({ ...r, boardName: b.name });
    return out.sort((a, b) => b.at - a.at);
  }

  /** An unsaved draft whose card is gone: its words go to Account's Undone changes. */
  async keepDraftWords(board: string, card: string, kept: KeptDraft): Promise<void> {
    const words = draftWords(kept);
    if (words.length) await db.keepRefused(board, words.map((w) => ({ id: db.rid(board, w.kind, card), data: w.data })));
    await db.putDraft(board, card, null);
  }

  async clearUndone(): Promise<void> {
    await db.clearLost();
    for (const b of this.boards) await db.clearRefused(b.id);
  }

  private card(board: string, id: string): CardRec | undefined {
    return this.data[board]?.card.get(id);
  }

  async addCard(board: string, columnId: string, title: string, at: 'top' | 'bottom' = 'bottom'): Promise<string> {
    const b = this.data[board];
    const list = b.cardsIn(columnId);
    const order = at === 'top' ? between(null, list[0]?.order) : between(list.at(-1)?.order, null);
    // A new card has nobody and no status, unless the board's admins chose what new cards start with.
    const card = withNewCardDefaults(
      {
        id: newId(),
        columnId,
        order,
        title: title.trim(),
        desc: '',
        values: {},
        assignees: [],
        done: {},
        archived: false,
        createdBy: this.user!.id,
        created: Date.now(),
      },
      b.board,
      b.member.keys(),
      b.statusField,
    );
    await this.put(board, [{ kind: 'card', key: card.id, data: card }]);
    return card.id;
  }

  /** Several cards at once, a title each, at the end of a column (lines pasted into Add a card, R3.8e). Undo archives them. */
  async addCards(board: string, columnId: string, titles: string[]): Promise<void> {
    const b = this.data[board];
    let last = b.cardsIn(columnId).at(-1)?.order;
    const cards = titles.map((title) =>
      withNewCardDefaults(
        { id: newId(), columnId, order: (last = between(last, null)), title: title.trim().slice(0, 300), desc: '', values: {}, assignees: [], done: {}, archived: false, createdBy: this.user!.id, created: Date.now() },
        b.board,
        b.member.keys(),
        b.statusField,
      ),
    );
    await this.put(board, cards.map((c) => ({ kind: 'card' as Kind, key: c.id, data: c })));
    this.say(`Added ${cards.length} cards`, () => {
      const back = cards.flatMap((x) => {
        const c = this.data[board]?.card.get(x.id);
        return c && !c.archived ? [{ kind: 'card' as Kind, key: c.id, data: { ...c, archived: true } }] : [];
      });
      void this.put(board, back);
    });
  }

  /** Change a card. Parts and status follow the completion rule here too, as the board will. */
  async updateCard(board: string, id: string, patch: Partial<CardRec>): Promise<void> {
    const prev = this.card(board, id);
    if (!prev) return;
    const status = this.data[board].statusField;
    // As the board does it: Completed picked by hand is your own Mark done, moving off it your Mark not done.
    const asked = this.user ? statusAsPart(prev, { ...prev, ...patch }, this.user.id, status, Date.now()) : { ...prev, ...patch };
    const next = settle(prev, asked, status).card;
    if (JSON.stringify(next) === JSON.stringify(prev)) return;
    await this.put(board, [{ kind: 'card', key: id, data: next }]);
    const completed = optionWithRole(status, 'completed')?.id;
    if (completed && patch.values?.status === completed && next.values.status !== completed && this.user && next.done[this.user.id] != null)
      this.say("Your part is done. The card completes when everyone's part is done.");
  }

  async setValue(board: string, id: string, field: string, value: string | number | boolean | null): Promise<void> {
    const prev = this.card(board, id);
    if (!prev) return;
    const values = { ...prev.values };
    if (value === null || value === '') delete values[field];
    else values[field] = value;
    await this.updateCard(board, id, { values });
  }

  async toggleAssignee(board: string, id: string, userId: string): Promise<void> {
    const prev = this.card(board, id);
    if (!prev) return;
    const on = prev.assignees.includes(userId);
    await this.updateCard(board, id, {
      assignees: on ? prev.assignees.filter((u) => u !== userId) : [...prev.assignees, userId],
    });
  }

  async markPart(board: string, id: string, done: boolean): Promise<void> {
    const prev = this.card(board, id);
    if (!prev || !this.user) return;
    // A second tap in the same spot (Mark not done takes Mark done's place) isn't meant.
    if (Date.now() - this.markedAt < 400) return;
    this.markedAt = Date.now();
    const parts = { ...prev.done };
    if (done) parts[this.user.id] = Date.now();
    else delete parts[this.user.id];
    await this.updateCard(board, id, { done: parts });
    if (!done) return;
    const status = prev.values.status;
    const now = this.card(board, id)?.values.status;
    this.say('Marked done', () => void this.unmarkPart(board, id, status, now));
  }
  private markedAt = 0;

  /** Undo of Mark done: the part goes, and the status is what it was (unless it has changed since). */
  private async unmarkPart(board: string, id: string, was: CardRec['values'][string] | undefined, then: unknown): Promise<void> {
    const cur = this.card(board, id);
    if (!cur || !this.user) return;
    const done = { ...cur.done };
    delete done[this.user.id];
    const values = { ...cur.values };
    if (values.status === then && then !== was) {
      if (was == null) delete values.status;
      else values.status = was;
    }
    await this.updateCard(board, id, { done, values });
  }

  /** An admin takes someone else's done mark off their part (the board refuses anyone else). */
  async undoPart(board: string, id: string, userId: string): Promise<void> {
    const prev = this.card(board, id);
    if (!prev || prev.done[userId] == null) return;
    const parts = { ...prev.done };
    delete parts[userId];
    await this.updateCard(board, id, { done: parts });
  }

  /** Move a card into a column, between two neighbours (ids, or null at either end). */
  async moveCard(board: string, id: string, columnId: string, beforeId: string | null, afterId: string | null) {
    const b = this.data[board];
    const order = between(
      beforeId ? b.card.get(beforeId)?.order : null,
      afterId ? b.card.get(afterId)?.order : null,
    );
    await this.updateCard(board, id, { columnId, order });
  }

  /**
   * Put a card at a place in its column, or another's (0 is the top), counting only `among` when
   * given (the cards a filter shows). What happened is read out.
   */
  async placeCard(board: string, id: string, at: number, columnId?: string, among?: (c: CardRec) => boolean): Promise<void> {
    const b = this.data[board];
    const card = this.card(board, id);
    const col = b?.column.get(columnId ?? card?.columnId ?? '');
    if (!b || !card || !col) return;
    const list = b.cardsIn(col.id).filter((c) => c.id !== id && (!among || among(c)));
    const i = Math.max(0, Math.min(at, list.length));
    await this.moveCard(board, id, col.id, list[i - 1]?.id ?? null, list[i]?.id ?? null);
    this.heard = `Moved to ${col.name}, position ${i + 1} of ${list.length + 1}`;
  }
  /** Read out by a screen reader, not shown. */
  heard = $state('');

  async archiveCard(board: string, id: string, archived: boolean): Promise<void> {
    const prev = this.card(board, id);
    if (!prev) return;
    const patch: Partial<CardRec> = { archived };
    // Restored into a column that's gone: the first one.
    if (!archived && !this.data[board].column.has(prev.columnId)) {
      const first = this.data[board].columns[0];
      if (first) patch.columnId = first.id;
    }
    const wasOpen = this.open?.board === board && this.open.id === id;
    await this.updateCard(board, id, patch);
    if (archived && wasOpen) {
      // Focus goes on to the card after it, not back to the top of the page.
      const list = this.data[board].cardsIn(prev.columnId);
      const next = list.find((c) => c.order > prev.order) ?? list.at(-1);
      this.open = null;
      if (next) setTimeout(() => document.activeElement === document.body && document.querySelector<HTMLElement>(`[data-card="${next.id}"]`)?.focus({ preventScroll: true }));
    }
    // Archiving happens at once, so it can be taken back; Undo opens the card again if it was open.
    if (archived)
      this.say('Card archived', () =>
        void this.archiveCard(board, id, false).then(() => wasOpen && this.openCard(board, id)),
      );
  }

  /** Delete an archived card for good. Done by the board itself, so it needs a connection. */
  async deleteCard(board: string, id: string): Promise<void> {
    await call('/cards/delete', { board, card: id });
    if (this.open?.board === board && this.open.id === id) this.open = null;
  }

  /** Whether I may delete this card: an admin, or whoever made it. */
  canDelete(board: string, id: string): boolean {
    const c = this.data[board]?.card.get(id);
    return !!c && (this.isAdmin(board) || c.createdBy === this.user?.id);
  }

  // ---------- columns ----------

  async addColumn(board: string, name: string): Promise<void> {
    const cols = this.data[board].columns;
    if (sameNamed(cols, name)) return;
    const col: ColumnRec = { id: newId(), name: name.trim(), order: between(cols.at(-1)?.order, null) };
    await this.put(board, [{ kind: 'column', key: col.id, data: col }]);
  }

  async renameColumn(board: string, id: string, name: string): Promise<void> {
    const col = this.data[board].column.get(id);
    if (!col || !name.trim() || col.name === name.trim() || sameNamed(this.data[board].columns, name, id)) return;
    await this.put(board, [{ kind: 'column', key: id, data: { ...col, name: name.trim() } }]);
  }

  async moveColumn(board: string, id: string, dir: -1 | 1): Promise<void> {
    const cols = this.data[board].columns;
    const i = cols.findIndex((c) => c.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= cols.length) return;
    const [a, b] = dir < 0 ? [cols[j - 1], cols[j]] : [cols[j], cols[j + 1]];
    const order = between(a?.order, b?.order);
    await this.put(board, [{ kind: 'column', key: id, data: { ...cols[i], order } }]);
  }

  /** Remove a column: its cards move to another column, or are archived. */
  /** Archive a column's completed cards, with Undo. */
  async archiveDone(board: string, columnId: string): Promise<void> {
    const b = this.data[board];
    const done = optionWithRole(b.statusField, 'completed')?.id;
    const cards = b.cardsIn(columnId).filter((c) => done && c.values.status === done);
    if (!cards.length) return;
    await this.put(board, cards.map((c) => ({ kind: 'card' as Kind, key: c.id, data: { ...c, archived: true } })));
    this.say(cards.length === 1 ? '1 card archived' : `${cards.length} cards archived`, () => {
      const back = cards.flatMap((x) => {
        const c = this.data[board]?.card.get(x.id);
        return c ? [{ kind: 'card' as Kind, key: c.id, data: { ...c, archived: false } }] : [];
      });
      void this.put(board, back);
    });
  }

  async removeColumn(board: string, id: string, moveTo: string | null): Promise<void> {
    const b = this.data[board];
    const changes: { kind: Kind; key: string; data: unknown }[] = [];
    const target = moveTo ? b.cardsIn(moveTo) : [];
    let last = target.at(-1)?.order ?? 0;
    for (const c of b.cardsIn(id)) {
      if (moveTo) changes.push({ kind: 'card', key: c.id, data: { ...c, columnId: moveTo, order: (last = last + 1) } });
      else changes.push({ kind: 'card', key: c.id, data: { ...c, archived: true } });
    }
    const col = b.column.get(id);
    const before = b.cardsIn(id).map((c) => ({ id: c.id, columnId: c.columnId, order: c.order }));
    changes.push({ kind: 'column', key: id, data: null });
    await this.put(board, changes);
    // Undo puts the column back, and its cards in it, as they are now otherwise.
    if (col)
      this.say(!before.length ? 'Column removed' : moveTo ? 'Column removed, its cards moved' : 'Column removed, its cards archived', () => {
        const back = before.flatMap((x) => {
          const c = this.data[board]?.card.get(x.id);
          return c ? [{ kind: 'card' as Kind, key: c.id, data: { ...c, columnId: x.columnId, order: x.order, archived: false } }] : [];
        });
        void this.put(board, [{ kind: 'column', key: id, data: col }, ...back]);
      });
  }

  // ---------- board settings (admins) ----------

  async saveBoard(board: string, patch: Partial<BoardRec>): Promise<void> {
    const cur = this.data[board]?.board;
    if (!cur) return;
    await this.put(board, [{ kind: 'board', key: 'main', data: { ...cur, ...patch } }]);
    this.boards = this.boards.map((x) => (x.id === board ? { ...x, name: patch.name ?? x.name, hue: patch.hue ?? x.hue } : x));
  }

  /** A background image for a board (admins): made smaller here, then uploaded. */
  /**
   * Upload a background image (admins), made smaller here first. It isn't the board's background
   * until the board is saved with it; the id and the smaller image (for a preview) come back.
   */
  async uploadBackground(board: string, file: File): Promise<{ id: string; image: Blob }> {
    const image = await fitImage(file);
    const res = await putBlob<{ file: FileRec }>(`/files?${new URLSearchParams({ board, background: '1' })}`, image);
    this.data[board]?.apply([{ kind: 'file', key: res.file.id, data: res.file }]);
    return { id: res.file.id, image };
  }

  async saveField(board: string, field: FieldRec): Promise<void> {
    await this.put(board, [{ kind: 'field', key: field.id, data: field }]);
  }

  async addField(board: string, f: Omit<FieldRec, 'id' | 'order'>): Promise<string> {
    const fields = this.data[board].fields;
    const field: FieldRec = { ...f, id: newId(), order: between(fields.at(-1)?.order, null) };
    await this.saveField(board, field);
    return field.id;
  }

  /** Remove a custom field, and its value on every card. */
  async removeField(board: string, id: string): Promise<void> {
    const b = this.data[board];
    const f = b.field.get(id);
    if (!f || f.builtin) return;
    const changes: { kind: Kind; key: string; data: unknown }[] = [{ kind: 'field', key: id, data: null }];
    for (const c of b.card.values())
      if (id in c.values) {
        const values = { ...c.values };
        delete values[id];
        changes.push({ kind: 'card', key: c.id, data: { ...c, values } });
      }
    await this.put(board, changes);
  }

  /**
   * The fields in a new order (admins, from Board settings' Save changes). Fields that keep their
   * place among the others keep their order; only the moved ones change, each between its new
   * neighbours. Fields missing from `ids` (added meanwhile) stay at the end.
   */
  async orderFields(board: string, ids: string[]): Promise<void> {
    const b = this.data[board];
    const list = [...ids.map((id) => b.field.get(id)).filter((f) => !!f), ...b.fields.filter((f) => !ids.includes(f.id))];
    // The longest run already in order stays put (the rest move around it).
    const keep = steady(list.map((f) => f.order));
    const orders = list.map((f) => f.order);
    for (let i = 0; i < list.length; i++) {
      if (keep.has(i)) continue;
      const next = list.findIndex((_, j) => j > i && keep.has(j));
      orders[i] = between(i > 0 ? orders[i - 1] : null, next < 0 ? null : orders[next]);
    }
    const changes = list.flatMap((f, i) => (orders[i] === f.order ? [] : [{ kind: 'field' as Kind, key: f.id, data: { ...f, order: orders[i] } }]));
    if (changes.length) await this.put(board, changes);
  }

  async setRole(board: string, userId: string, role: Role): Promise<void> {
    await call('/members/role', { board, user: userId, role });
    // Shown at once; the board's own copy of the record follows over sync.
    const b = this.data[board];
    const m = b?.member.get(userId);
    if (m) b.apply([{ kind: 'member', key: userId, data: { ...m, role } }]);
  }

  async removeMember(board: string, userId: string): Promise<void> {
    await call('/members/remove', { board, user: userId });
  }

  // ---------- comments ----------

  async addComment(board: string, cardId: string, text: string): Promise<void> {
    const c: CommentRec = { id: newId(), cardId, userId: this.user!.id, text: text.trim(), at: Date.now() };
    await this.put(board, [{ kind: 'comment', key: c.id, data: c }]);
  }

  async editComment(board: string, id: string, text: string): Promise<void> {
    const c = this.data[board]?.comment.get(id);
    if (!c || c.userId !== this.user?.id) return;
    await this.put(board, [{ kind: 'comment', key: id, data: { ...c, text: text.trim(), editedAt: Date.now() } }]);
  }

  async deleteComment(board: string, id: string): Promise<void> {
    const c = this.data[board]?.comment.get(id);
    if (!c || c.userId !== this.user?.id) return;
    await this.put(board, [{ kind: 'comment', key: id, data: { ...c, text: '', deleted: true } }]);
  }

  // ---------- My cards ----------

  /** Every card assigned to me, across my boards, archived ones left out. */
  myCards = $derived.by(() => {
    const me = this.user?.id;
    if (!me) return [];
    const out: { board: BoardItem; card: CardRec; state: BoardState }[] = [];
    for (const item of this.boards) {
      const state = this.data[item.id];
      if (!state) continue;
      for (const card of state.card.values())
        if (!card.archived && card.assignees.includes(me)) out.push({ board: item, card, state });
    }
    return out;
  });
}

export const app = new App();
export { ApiError };

/** The places of the longest run of numbers already in rising order (kept when reordering). */
function steady(xs: number[]): Set<number> {
  const len = xs.map(() => 1);
  const prev = xs.map(() => -1);
  for (let i = 0; i < xs.length; i++)
    for (let j = 0; j < i; j++)
      if (xs[j] < xs[i] && len[j] + 1 > len[i]) {
        len[i] = len[j] + 1;
        prev[i] = j;
      }
  const keep = new Set<number>();
  for (let i = len.indexOf(Math.max(0, ...len)); i >= 0; i = prev[i]) keep.add(i);
  return keep;
}
