# Boardo: architecture

Last updated: 29 October 2026

This document describes how Boardo is built and how it connects to Elastic. What Boardo does, and why, is in [PRD.md](PRD.md); requirement numbers like R8.15 refer to it.

## 1. Overview

```
 boardo.kaiserkhan.com (PWA, served by the Worker)  elastic.kaiserkhan.com (Elastic)
          │  HTTPS + WebSocket                                │ HTTPS (OAuth token, scope "elastic")
          ▼                                                   ▼
 boardo-api.kaiserkhan.workers.dev  ── Worker "boardo-api" ──────────────────────
   ├─ D1 "boardo": users, sessions, email codes, boards, members, invites, OAuth codes, app tokens
   ├─ Durable Object Board (one per board, SQLite): columns, cards, fields, comments, files,
   │    time sessions, logs; per-board rev; hibernating WebSockets for live sync
   ├─ R2 "boardo-files": attachments and thumbnails
   ├─ R2 "boardo-backups": nightly copies of each board's text, kept 14 days (section 2.4)
   └─ Resend HTTP API: codes, invites and notes about the account
```

- **The app** is a static Svelte 5 + TypeScript + Vite PWA, served by the Worker at boardo.kaiserkhan.com (since 23 Oct 2026; before, from kaiserkhan.com/boardo on Hostinger). It keeps every board the person belongs to in IndexedDB, works offline and syncs live.
- **Its own origin.** Since 23 Oct 2026 Boardo has its own origin (boardo.kaiserkhan.com), apart from Elastic (elastic.kaiserkhan.com) and anything else on kaiserkhan.com, so no other site's scripts can read its storage. The names from when both apps shared https://kaiserkhan.com stay: IndexedDB `boardo`, `localStorage` keys `boardo:*`, the `boardo-sync` lock, the `boardo` BroadcastChannel and caches `boardo-*`; the service worker's scope is now `/`.
- **D1 is the directory.** It holds:
  - who exists;
  - who is in which board, with which role;
  - invites and tokens.

  The Worker checks membership in D1 before passing any request or socket to a board's Durable Object.
- **Each board's Durable Object holds that board's content.** A per-board `rev` sequence drives sync, and boards are fully independent of one another.
- **My cards is computed on the device** from the boards already synced there. There's no server-side join, and it works offline.
- **Elastic** gets the one cross-board server query. `POST /elastic/cards` fans out to the person's board DOs through an RPC, `myCards(userId)`.

### 1.1 Stack and versions

| Part | Choice |
|---|---|
| App | Svelte ^5.57, Vite ^8.3, TypeScript ^6.0 |
| Tests | Vitest ^4.1, fake-indexeddb ^6.2 |
| Server | Cloudflare Workers, D1, Durable Objects (SQLite storage, hibernation API), R2 |
| Tooling | Wrangler ^4.153, @cloudflare/workers-types (Wrangler needs Node 22); CI on GitHub Actions (`.github/workflows/ci.yml`: checks, unit tests and the build on every push and pull request, no secrets) |
| Email | Resend HTTP API |
| Hosting | The app and the API on one Cloudflare Worker at boardo.kaiserkhan.com, API under /api (`npm run deploy`: tests, build, `wrangler deploy`) |

### 1.2 Patterns carried over from Elastic

Boardo copies and adapts proven parts of Elastic ([github.com/qkonline/elastic](https://github.com/qkonline/elastic)). It doesn't share code with it at runtime.

| In Elastic | In Boardo |
|---|---|
| `worker/src/index.ts`: JSON-only POST routes, `Refusal` errors, CORS allow-list echo, Bearer tokens | `worker/src/index.ts` |
| `worker/src/auth.ts`: email codes (`sixDigits()`, `sha256(email\|code)`, 10 min life, 5 tries, 60 s resend wait), hashed session tokens | `worker/src/auth.ts`. Mail goes through one `sendMail(env, to, subject, text, html?)` that calls Resend. Since 22 Oct 2026 this went the other way too: Elastic's accounts are made by email code like Boardo's, and its `worker/src/mail.ts` and hourly `limits` are copied from here |
| `worker/src/account.ts`: a DO with SQLite `records(kind, key, rev, data)`, hibernating sockets, `sendSince` chunks, `put` → `ack{ok, conflicts}` inside `transactionSync`, broadcast, ping auto-response | `worker/src/board.ts` |
| `worker/src/checks.ts`: record validation and caps | `worker/src/checks.ts` |
| `src/lib/db.ts`: IndexedDB with `synced` and `outbox` stores, writes noted in the outbox in the same transaction | `src/lib/db.ts` |
| `src/lib/sync.ts`: leader tab lock, backoff 1, 2, 5, 10, 30 s, outbox batching, one put in flight, serial incoming queue | `src/lib/sync.ts`, with one connection per board |
| `src/lib/merge.ts`: `fields()` three-way merge | Card and column merges |
| `src/lib/sync.test.ts`: fake DO and fake WebSocket, several devices with `vi.resetModules` and separate fake IndexedDBs | Multi-user sync tests |
| Service worker build plugin, update check, keyboard-aware viewport, install prompt, sheet and collapsible components | The app shell |

## 2. Data model

### 2.1 D1 (`worker/migrations/0001_init.sql`)

| Table | Columns |
|---|---|
| `users` | id, email UNIQUE, name, hue, created, notes_seen (when the bell was last opened, `0006_notes.sql`) |
| `sessions` | hash PK, user_id, device, created, used, proved (when it last showed it's the account's owner, `0009_proved.sql`) |
| `email_codes` | email PK, hash, tries, sent, expires (one code per address; signing in and signing up are the same step) |
| `boards` | id, name, hue, created_by, created (name and hue mirror the board's own record, for the board list) |
| `members` | board_id, user_id, role (`admin` or `member`), added_at; PK (board_id, user_id) |
| `invites` | id, board_id, email, role, token_hash, invited_by, created, expires, accepted_by |
| `oauth_codes` | code_hash, user_id, client_id, redirect_uri, challenge, scope, expires |
| `app_tokens` | hash PK, id (for listing and revoking), user_id, client_id, scope, label, created, used |
| `passkeys` | id PK (the credential id), user_id, public_key, counter, transports, label (the device), created, used (`0002_passkeys.sql`) |
| `challenges` | id, challenge, user_id, purpose (`add` or `login`), expires: each answered once, within 5 minutes |
| `limits` | key PK, count, start (a window from `start`, an hour or a day by key: codes per email and per network, tries at codes, emails sent, invites, new boards; rows over two days old are dropped as codes are sent) |
| `handoffs` | code_hash PK, user_id, expires, session_hash (a sign-in carried to the app's new address: one use, two minutes; the session it came from ends when it's used, `0008_handoff_session.sql`) |
| `notes` | id PK, user_id, board_id, card_id, kind, at, data (the rest of the update as JSON, names as they were), read_at; kept 60 days (`0006_notes.sql`) |
| `push_subs` | endpoint PK, user_id, created: each browser that turned notifications on, for whom |

Sessions, codes, invite tokens, OAuth codes and app tokens are only ever stored as SHA-256 hashes, and compared with them in constant time where the comparison is in code.

Nothing grows for ever: each time a sign-in code is sent, old `limits` rows, codes that ran out over a day ago, OAuth codes past their five minutes, invites 30 days past their expiry and sessions idle for a year go too (`prune()` in `auth.ts`, as Elastic does it). Notes go after 60 days, challenges and handoffs once expired.

### 2.2 Board Durable Object

Records are `(kind, key, rev, data)`. `data: null` means deleted.

| Kind | Fields | Written by |
|---|---|---|
| `board` | name, hue, maxUploadMB (default 30), background (`{hue}`, `{image: file id}` or none) | admins; a new image must be a background file already uploaded to the board |
| `member` | userId, name, hue, role (a mirror of D1, pushed by the Worker) | server |
| `column` | id, name, order | members |
| `field` | id, key (`start`, `end`, `status` for built-ins, null for custom), name, type, options `[{id, label, hue, role?}]`, order | admins |
| `card` | id, columnId, order, title, desc, values `{fieldId: value}`, assignees `[userId]`, done `{userId: ms}`, deps `[cardId]` (the cards it waits on; left out when none), archived, createdBy, created | members |
| `comment` | id, cardId, userId, text, at, editedAt, deleted | members (their own only) |
| `file` | id, cardId (`_board` for a background image), name, mime, size, by, at, thumb (a thumbnail was stored beside it); the bytes are at R2 `<board>/<id>` and `<board>/<id>.thumb` | server, after an upload |
| `session` | id, cardId, userId, start ms, end ms or null, source | server, from Elastic ops |
| `log` | id, cardId or null, userId, at, action, detail `{field, from, to, …}` | server only |

- **Field types:** `text`, `longtext`, `number`, `date`, `datetime`, `dropdown`, `checkbox`, `person`.
- **Status.** Status is a built-in dropdown field. Two of its options carry fixed roles, `in_progress` and `completed`, which automation relies on. Admins can rename those two options but not remove them (R4.3).
- **Order.** Card and column order are fractional numbers, so two people reordering at the same time don't collide.
- **Dates.** A `date` is a `YYYY-MM-DD` calendar date. A `datetime` is ISO 8601 with offset. Logs and sessions use UTC milliseconds.
- **Text.** All text is plain text. Links are detected on display, and no HTML is ever interpreted.

### 2.3 Rules enforced in the Durable Object

- **Permissions.** Every put is checked against the sender's role (PRD section 2.2):
  - members can't write `board`, `field` or `member`;
  - nobody writes `log`, `session` or `file` directly;
  - a comment can only be changed by its author.
- **Who's talking.** The Worker passes who a connection is in `x-user` and `x-role`, but the DO checks for itself: someone not in its own `member` records gets `{t:'removed'}` and a 4003 close (a socket) or `[{t:'removed'}]` (`httpSync`), and a role is never more than their member record says. Before each put it asks D1 too, so a connection left open by a removal the DO wasn't told of (every `tellBoard` try failed) closes at the next change it sends. A socket also remembers its session's hash (`x-session`): the same query checks the session still exists (4001 when it doesn't), and ending sessions closes their sockets at once (`cutSessions()` in `sockets.ts`, the DO's `dropSessions()`, R9.2c). Someone D1 has and the DO doesn't (it missed being told) is never called removed: the DO answers 409 (`/sync`) or `[{t:'unlisted'}]` (`httpSync`), the Worker passes them on with `relist()` and asks again, and the device retries if that fails. `createBoard` takes its D1 rows back when the board can't be made.
- **Elastic's reads.** `done_at` keeps when each card was last completed (written with each status log; a board from before reads its log once), so `myCards()` never goes through the log. A card change tells Elastic only for the people on it and anyone just taken off.
- **Reads stay small on a big board.** The free plan allows 5 million rows read a day for the whole account, and a request is refused past that, so nothing a change or a fetch does may read every card, comment or log entry. `card_links (rel, to_id, card)` keeps who is on each card (`person`) and what it waits on (`dep`), updated in `write()` (a board from before fills it from its cards once): `myCards()` reads only that person's cards, and a completed card finds the cards waiting on it from there. A partial index on comments by card (`comments_card`) finds who has commented on a card. An edit finds the log entry it may update by walking the rev index newest first, at most 50 changes back. `board.guard.test.ts` checks SQLite's plan for each query in these paths.
- **More limits.** Catch-ups (`hello`): 240 a minute per person, 20 from the start; files: 1 GB a board (R11.8b). On requests instead of WebSockets, `probeLater()` in sync.ts tries a WebSocket every 3 minutes and on coming online.
- **Deleted cards.** A put on a card whose row is a tombstone is refused, so a card deleted for good can't come back from an offline device (R9.5e).
- **Limits.** A board keeps at most 100,000 rows (records, log entries included, and Elastic's op ids) and 20 MB of record data, counted as they're written (kv `usage`). A change that would make a full board bigger is refused one record at a time, like any refusal (the device keeps a copy in Undone changes); one that makes nothing bigger still goes through. Elastic's op ids are kept 62 days (an op over 60 days old is refused anyway). One connection may send 120 puts a minute and one person 240 over all their connections; past that a socket is closed with 1013 and `/sync/http` answers 429, so the device waits and sends again (nothing is lost). One person's changes make at most 30 updates a minute (past that they're counted in kv `held` and each person gets one `more` line from the DO's `alarm()`) and alert phones at most 10 times a minute; an alert goes to at most 25 browsers (the free plan's 50 requests per invocation). A put reads only the cards it writes (and, when a column goes, that column's cards), never every card on the board.
- **Updates (the bell).** With each change it accepts (puts, Elastic's ops, members joining, changing role or leaving), the DO works out who should hear about it (`worker/src/notes.ts`, pure: `cardNotes`, `commentNotes`, `memberNote`; never the person who made the change, never someone not in the board). `sendNotes()` then stores them in D1 (`inbox.ts`), sends `{t:'note'}` on those people's sockets to this board so their devices fetch, and sends an empty Web Push to each browser they turned notifications on in (VAPID, `vapid.ts` and `push.ts` copied from Elastic). Mentions are found in the plain text against the board's member names (`shared/mentions.ts`, the same code the app uses to show them): "@Full Name", or a first name only one member has.
- **Relations.** A new comment needs its card, either on the board or in the same put. A card whose column isn't there (added offline to a column someone removed, or left in one when it was removed) goes to the end of the first column, logged as moved (R9.5b).
- **Column names.** A new or renamed column whose name another column already has (`sameNamed()` in `shared/rules.ts`: trimmed, spaces collapsed, any case) is refused (PRD R3.4a). The app checks the same before it sends.
- **Logs.** The DO writes log entries itself. It diffs each accepted change, so entries can't be forged (R6.4). Actions:
  - created, archived, restored, deleted (for good);
  - moved (column), renamed, description changed;
  - field changed (from, to);
  - assigned, unassigned;
  - part done, part undone;
  - status changed (by hand or automatic);
  - linked, unlinked (a card it waits on added or removed);
  - comment added;
  - file added, file removed;
  - worked (duration, from Elastic);
  - for the board: created, renamed, columns, fields, members and roles, background changed.
- **Completion** runs after each change (R5.1 to R5.5):
  - when every assignee has a `done` entry and Status isn't `completed`, it sets `completed` and logs it;
  - when a part is undone or an assignee is added to a Completed card, it sets `in_progress`;
  - for someone on the card, picking Completed by hand is their own Mark done, and moving off Completed their own Mark not done (`statusAsPart()` in `shared/rules.ts`, before `settle()`, on the board and in the app's `updateCard()`); on a shared card the status then waits for the others. For someone not on the card a status change touches no part.
- **Time spent** is computed from `session` records, never stored on the card. A running session counts up to now. It's shown in total and per person.

### 2.4 Nightly backups

Since 24 November 2026 the Worker's cron (21:17 UTC) asks every board in D1 to write its records, without deleted ones, to R2 `boardo-backups` as `<day>/<board>.jsonl` (`backup.ts`, `Board.backUp()`): a first line `{boardo, id, rev, at}`, then a record to a line. The bucket has no public address, no route reads it, and its lifecycle rule deletes each copy after 14 days. A board that fails is logged and the rest go on; a run takes at most 900 boards. D1 (accounts, sessions) and file bytes aren't copied; D1 has Cloudflare's Time Travel.

To put a deleted board back: add its `boards` and `members` rows to D1 (the `member` records in the copy say who), then call the board's `restore(text)` from a temporary route, removed afterwards. It only fills an empty board, and numbering carries on from the copy's. Files deleted with the board stay gone, though their names come back. A live board is put back to an earlier moment with the Durable Object's own point-in-time recovery instead.

## 3. Sync and offline

- **IndexedDB `boardo`:**
  - `records`, keyed `board:kind:key`;
  - `synced` (the last agreed version, used as the merge base);
  - `outbox`;
  - `meta` (session, board list, revs per board, `owner`: whose data the device holds, and `refused:<board>`: copies of refused changes);
  - `uploads` (file blobs queued while offline).
- **One leader tab** (`navigator.locks` lock `boardo-sync`) holds one WebSocket per board: `GET /sync?board=<id>`, with the token as the second subprotocol. Other tabs follow over a BroadcastChannel. The tab in front takes the lead (it steals the lock on opening and on coming to the front), because a browser can put a background tab to sleep while it still holds the lock; the tab it was taken from closes its sockets and follows. On a network that lets requests through but not WebSockets (two that never open, or one held up for 8 s), boards sync over `POST /sync/http {board, m}` instead: the same `hello` and `put` messages, answered by `Board.httpSync` with the replies a socket would get, and a `hello` from the last point reached while the app is in front: every 4 s for the board on screen (`focusPolling()`, from `App.svelte`), every 15 s for the others, doubling while nothing changes up to 2 minutes, and none while the app is hidden (`src/lib/pollsocket.ts`).
- **Protocol:**
  - `hello{since}` → `changes{recs, more}` chunks, ending with `done`;
  - `put{id, recs:[{kind, key, base, data}]}` → `ack{id, ok, conflicts, rejected}`. An `ok` entry carries `data` when the board stored something other than what was sent (the completion rule moved the status, or someone else's part was kept as it was); `rejected` holds changes the sender wasn't allowed to make, or that didn't pass the checks, with the board's version, which replaces the local copy. Each record is checked on its own, so one bad record never sinks the rest of a put. The device keeps what it had aside (the newest 50 per board, in `meta` `refused:<board>`) and says so in a toast (R9.5a);
  - the log entries a change produced go back to the sender as a `changes` message too;
  - accepted changes are broadcast to the board's other sockets.
- **Conflicts.** A put whose `base` rev is stale comes back in `conflicts`. The device then merges field by field with `fields()` against its `synced` base and sends again, so the latest change wins per field (R9.5). Comments, files, sessions and logs are separate records, so they never conflict.
- **Board list.** `POST /boards` returns the person's boards and pending invites. The app asks on open, when it becomes visible, and when a socket reports a membership change.
  - Joining a board opens its socket.
  - Removal closes the socket with code 4003, and the device deletes that board's local data (R9.7).
- **Reconnect.** Backoff steps are 1, 2, 5, 10 and 30 s. The app reconnects at once on `online` and when it becomes visible, and pings every 20 s while visible.
- **Another account.** A device notes whose data it holds (`owner`). Signing out clears everything; if that was cut short and a different account signs in, everything is cleared first, so nothing of the last person's reaches the new one or is sent as theirs (R9.2a).
- **Failed saves.** When IndexedDB refuses a write (out of storage, say), the change stays on screen and waits in memory, in order, behind any already waiting. A banner says so and offers the waiting changes as a JSON backup. Saving is tried again every 5 s, on coming back online and on coming to the front; once it works the changes go out as usual. Quiet updates and pull to refresh never reload while changes are waiting (R9.3a).
- **Refused changes** are listed in Account under Undone changes, from the copies kept in `refused:<board>`, with Copy for their text and Clear the list (R9.5a). `dropBoard()` first keeps the person's own words that only this device has in meta `lost` (R9.5d), listed there too.
- **Drafts on the device** (`src/lib/draft.ts`, meta `draft:<board>/<card>`): a draft is `{to, from}`, what's being changed and what each thing was when that began. Saving combines lists with `sets()`, leaves alone what was put back as it was, and finds texts changed on both sides (`clashes()`), which the card window settles first (R9.5c). Kept within 250 ms of typing and when the page hides (R4.20b).
- **Moving to a new address** (kaiserkhan.com/boardo/ → boardo.kaiserkhan.com, `src/lib/move.ts`, as Elastic did). The last build left at the old address (`VITE_MOVED_TO` set) shows only "Boardo has moved" (`Moving.svelte`). It waits until every change has been saved on the device, uploaded and synced (`Sync.drained()`; a board that stays live but won't take something is left after 30 s), then asks for a one-time code, clears its IndexedDB (other pages on the old site could read it) and opens the new address with the code and this device's settings (theme, the passkey offer) in the fragment, which never reaches a server. The new address takes them off the address bar, asks "Continue as <email>?" (`Handoff.svelte`; while signed in there as someone else it says so and doesn't use the code) and signs in with the code, which ends the old address's session. Offline it waits and says so; signed out it goes straight there. A Home Screen copy asks first, since its icon keeps the old address.
- **Offline attachments** wait in `uploads` and are sent once back online. Files already viewed are cached by the service worker.
- **Scale.** This approach is comfortable up to about 20 boards per person (R11.8). Beyond that, a per-user Durable Object could multiplex boards over one socket.

## 4. Worker API

Everything is POST with a JSON body, except the sync socket and file transfers. The token travels as `Authorization: Bearer`.

**Auth and profile**
- `/auth/code/send {email, turnstile?}`: rate-limited per email and per network (6 and 30 an hour), and silent on unknown emails. With Turnstile on (`TURNSTILE_SITE_KEY` in wrangler.toml and the secret `TURNSTILE_SECRET`, plus `VITE_TURNSTILE_SITE_KEY` for the app; off while any is missing), the sign-in page sends Turnstile's answer and the Worker checks it first (`src/lib/turnstile.ts`).
- **Email budget.** Every email of every kind comes out of one daily budget, `MAIL_A_DAY` = 35 (`mail.ts`): Boardo shares one Resend free account (100 a day) with Elastic and highyieldprep.com. Once it's spent, a sign-in code is refused with a plain message (try tomorrow, or use a passkey) and nothing is kept, so asking again later works.
- **Networks.** Limits per network count an IPv6 address by its /64 (`network()` in `auth.ts`), since one home or phone has a whole /64.
- The routes that need no sign-in (`/auth/code/send`, `/auth/code/verify`, passkey sign-in, `/auth/handoff`, `/oauth/token`) also go through Cloudflare's rate limiter, 60 requests a minute per network (binding `LIMITER`, namespace 1002; Elastic's is 1001).
- The signed-in routes that write (`WRITES` in `index.ts`, uploads included) go through a second one, 60 a minute per person (`USER_LIMITER`, namespace 1012), so no one account can use up the day's D1 writes. `/boards/create` is also 20 a day per person and `/boards/order` 120 an hour, writing only the boards whose place changed.
- `/auth/code/verify {email, code}` → `{token, user}`: creates the account on first use. A code allows 5 tries, and an address 30 tries a day (`tries:<email>`, as Elastic's `TRIES_A_DAY`), counted only against a code that was sent, so guessing at an address can't lock its owner out.
- `/account/handoff` (signed in) → `{code}`, and `/auth/handoff {code}` → `{token, user, fresh}`: carry a sign-in from the app's old address to its new one. The code is stored only as a hash, works once, and lasts two minutes; once used, the session it came from ends. `/auth/handoff {code, peek: true}` → `{email}` says whose it is without using it: the new address asks "Continue as <email>?" first, and while signed in there as someone else it doesn't use the code at all, so a link with someone else's code can't sign anyone in to that account unawares. `/auth/handoff` is rate-limited like the other open routes. The farewell build clears its IndexedDB as it leaves.
- On the app's own address the API is under `/api` (the Worker strips it, and signed file links keep it); on workers.dev, which app versions from before the move call, it's at the root.
- `/notes` → `{notes, unseen}`: the latest 50 updates and how many came since the bell was last opened, unread. `/notes/seen` (the bell opened), `/notes/read {ids?}` (some, or all without `ids`).
- `/push/subscribe {endpoint}`, `/push/unsubscribe {endpoint}`, `/push/status {endpoint}` → `{on}`: notifications in this browser. Only the browsers' own push services are taken.
- `/auth/signout`, `/auth/signout/others` (Account, Sign out other devices: every session of the account but this one).
- `/auth/proved`, `/auth/prove/send`, `/auth/prove {code}` or `{challengeId, response}`: showing it's the account's owner (R11.6a), kept per session in `sessions.proved` (`0009_proved.sql`) for 20 minutes. Signing in with a code sets it, and so does a passkey over two days old; a handed-over sign-in doesn't. `/me/email/send`, `/me/email/verify` and `/me/delete` answer 403 without it, and the app asks (`Prove.svelte`).
- `/me/email/send {email}`, `/me/email/verify {email, code}`: change one's email. A code goes to the new address and only that changes it; every board's member record follows, every other device is signed out, and the old address is told. Asking is limited to 5 an hour per account. An address another account has is answered the same way, but no email goes and no code works, so this says nothing about who has an account.
- `/me {name?, hue?}`
- `/me/delete`: refused while the person is the last admin of a board.

**Cards**
- `/cards/delete {board, card}`: deletes an archived card for good (an admin, or whoever made it), through the DO's `deleteCard()`: the card, its comments, files and sessions go, the files' bytes are removed from R2, and the log keeps its entries plus a `deleted` one. Devices never delete a card record themselves.

**Passkeys** (`worker/src/passkeys.ts`, `@simplewebauthn/server`, as in Elastic)
- `/auth/passkey/add/start`, `/auth/passkey/add/finish` (signed in): a passkey for this account on this device. The relying party is `kaiserkhan.com` (RP_ID), which Elastic shares, so Boardo's passkeys are named `Boardo: <email>` to tell them apart in the device's list.
- `/auth/passkey/login/start`, `/auth/passkey/login/finish` → `{token, user}`: any passkey for the site may answer (discoverable credentials, also offered in the email field's suggestions); one Boardo doesn't know (Elastic's, or removed) gets a message saying so.
- Both take an answer only from the app's own address (`APP_URL`'s origin, and the local origins in development): any page on kaiserkhan.com can ask the device for a kaiserkhan.com passkey, so the origin the device signed is what tells Boardo's page apart. Both need the device to check its owner (`userVerification: 'required'`, `requireUserVerification`): signing in does, so a passkey that can't is never made.
- `/me/passkeys`, `/me/passkeys/remove`.

**Boards and members**
- `/boards`, `/boards/create`, `/boards/delete` (admin)
- `/members/role`, `/members/remove` (admin; at least one admin always remains, checked in the same D1 statement as the change, so two admins taking each other off at once can't leave none). D1 changes first; the board DO is then told, with two more tries if the call fails. Asking again passes the change on even when D1 already has it, so a failed call is finished by trying again.
- `/invites/create {board, email, role}`: emails `https://boardo.kaiserkhan.com/?invite=<token>` (`APP_URL`) through Resend. (A query string rather than a path, so the static host needs no rewrites.) The subject is always "You're invited to a board on Boardo": the inviter's name and the board's, which they chose, are only in the body, escaped. Invite emails, new or sent again, are limited to 20 a day per inviter and 30 a day per board, and one address in a board gets one at most every 5 minutes.
- `/invites {board}` (admin): the invites waiting in a board.
- `/invites/accept {token}` or `{id}` (from the invites on Home): the signed-in email must match the invite.
- `/invites/peek {token}` (open, no session; the per-network `LIMITER` like the other open routes): the board's name and hue and the inviter's name, for the sign-in page an invite link opens (R9.10a). Never the invited address; an expired or cancelled invite is a 404.
- `/invites/decline {id}`: the invitee turns it down.
- `/invites/revoke`, `/invites/resend`: invites expire after 14 days. Resending waits 5 minutes after the last send.

**Sync**
- `GET /sync?board=<id>`: WebSocket upgrade. A bad token or a non-member still gets an upgrade, followed by `{t:'signedout'}` or `{t:'removed'}` and a close, so the app can tell this apart from a network drop.
- `POST /sync/http {board, m}`: the same messages for networks that block WebSockets; a non-member gets `{msgs: [{t:'removed'}]}`, and too many changes too fast a 429.

**Files**
- `PUT /files?board=&card=&name=`: streams the body to R2. It checks:
  - membership;
  - the board's size limit;
  - the type, by extension **and** by the file's first bytes (JPG, PNG, WebP, GIF, PDF, and Office zip and legacy formats).

  It then writes the `file` record and a log entry through the DO.
- `PUT /files?board=&thumb=<file id>`: an image's thumbnail (a JPEG made on the device, at most 480 px), stored next to the original as `<board>/<id>.thumb`; the `file` record gets `thumb: true`.
- `POST /files/links {board, files}` (members): links good for an hour, `{id: {url, thumb?, exp}}`.
- `GET /files/<board>/<id>[/thumb]?exp=&sig=`: a link, opened. Signed with HMAC (`FILE_SIGNING_KEY`) and checked in constant time, so `<img>` tags and downloads work without a token; this route (with `/photos/`) is the one that skips the origin check, since they send no Origin. Responses send `X-Content-Type-Options: nosniff` and a sandboxing CSP, and non-images send `Content-Disposition: attachment`.
- `POST /files/delete {board, file}`: whoever added it, or an admin. The record goes, with a log entry, and so do the bytes in R2.
- Files added offline wait in IndexedDB (`uploads`) and go once there's a connection.

**Backgrounds and photos**
- `PUT /files?board=&background=1` (admins): a background image, made at most 2400 px on the device. It's stored as a `file` record with `cardId: '_board'` (so it's on no card) and returned, but the board doesn't change: like every other setting it waits for Save, when the device writes `board.background = {image: id}`. The DO accepts a new image id only if it's such a file. Background files no longer in use (replaced, taken away, or uploaded and never saved) are swept, record and bytes, on each board write and each new upload. Served by signed link like any file.
- `PUT /me/photo`: a profile photo, a 512 px square made on the device, at R2 `users/<user id>/<photo id>` (D1 `users.photo`, `0003_photos.sql`), mirrored to every board's `member.photo`. `GET /photos/<user id>/<photo id>` serves it without a token: the id is long and random, and the address changes with each new photo, so it's cached for a year. `/me/photo/remove` takes it away.

**Connected apps and Elastic:** `/oauth/approve`, `/oauth/token`, `/apps`, `/apps/revoke`, `/elastic/cards`, `/elastic/ops` (section 5).

**CORS**
- `https://boardo.kaiserkhan.com` (`ALLOWED_ORIGINS`) may call the API. Every other origin is refused, with two exceptions:
  - the old address, `https://kaiserkhan.com` and `www` (`LEGACY_ORIGINS`), only for what the farewell build calls while it hands a copy over (`FAREWELL` in `index.ts`: `/sync`, `/sync/http`, `/boards`, `/boards/order`, `/notes`, uploads, `/files/links`, `/account/handoff`, `/auth/signout`). Pages on that site (WordPress) can't sign in, use a passkey or change an account;
  - the local origins (`DEV_ORIGINS`: Vite on :5174, previews, Elastic's :5173 and :4173), only when the Worker runs locally (`isDev()`: `DEV_MAIL` is set, in `worker/.dev.vars`), never live.
- The tokens decide what a caller may do: a session token (Boardo) is refused on `/elastic/*`, and an app token (scope `elastic`) is accepted only on `/elastic/*`.

**Headers.** `public/_headers` gives every page and file `X-Frame-Options: DENY` (the connect page's Allow can't be framed), `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, HSTS for a year and a `Permissions-Policy` with no camera, microphone or location. The content policy is report-only for now (`Content-Security-Policy-Report-Only`: scripts from the app and the theme script in `index.html` by its hash, `connect-src` the API and its socket, `img-src` the app with `data:` and `blob:` (signed file links and photos are on the app's own address), Turnstile, `frame-ancestors 'none'`); `src/lib/headers.test.ts` checks the hash still matches. Once the browser's console shows nothing it would block, rename it `Content-Security-Policy`. The API's own answers carry `nosniff`.

**Secrets:** `RESEND_API_KEY`, `FILE_SIGNING_KEY` and `VAPID_PRIVATE_KEY` are Worker secrets, and `TURNSTILE_SECRET` when Turnstile is on. Local values go in the git-ignored `worker/.dev.vars`.

## 5. Elastic connection (OAuth 2.0 authorization code with PKCE)

### 5.1 Connecting

1. In Elastic: Settings → Projects → **Connect Boardo**. Elastic creates a PKCE verifier and challenge (S256) and a `state`, keeps them in `sessionStorage`, then opens:
   `https://boardo.kaiserkhan.com/?connect&client_id=elastic&redirect_uri=https://elastic.kaiserkhan.com/&code_challenge=…&code_challenge_method=S256&state=…`
2. Boardo signs the person in if needed, then asks "Connect Elastic?", listing what Elastic may and may never see. The options are **Allow** and **Cancel**.
3. **Allow** calls `/oauth/approve`, which:
   - checks `client_id` and `redirect_uri` against the clients registered in the Worker (`worker/src/oauth.ts`: `https://elastic.kaiserkhan.com/`, and `http://localhost:5173/` and `:4173/` only when the Worker runs locally; the old `https://kaiserkhan.com/planner/` was dropped on 29 Oct 2026, since that address now sends everyone on to elastic.kaiserkhan.com);
   - stores a one-time code, hashed, valid for 5 minutes;
   - answers with `redirect_uri?code=…&state=…` for the app to go to. **Cancel** answers with `redirect_uri?error=access_denied&state=…`.
4. Elastic checks `state` and calls `/oauth/token {code, verifier, client_id, redirect_uri}` (`redirect_uri` is required, and must be the one the code was given for; every version of Elastic sends it). It receives `{access_token, token_type: 'Bearer', scope: 'elastic', user: {email, name}}`.
   - The token is stored hashed in `app_tokens`.
   - It's listed in Boardo → Settings → Connected apps, where it can be removed.
   - It works on `/elastic/*` only, and a session token never works there.
5. Until 23 October 2026 Elastic kept this token on the device (IndexedDB `meta['boardo']`) and called `/elastic/*` with it. Those routes and tokens still work for app versions from before, and a device that has one hands it to its account (section 5.4).

### 5.4 One link per Elastic account (since 23 October 2026)

The link belongs to the Elastic account, so every device signed in to it has Projects (R8.5). Elastic's Worker (`elastic-day-push`) holds it and talks to Boardo's over **service bindings**, which only Workers on the same Cloudflare account can call:

- Elastic binds `BOARDO` to this Worker's `ElasticLink` entrypoint (`worker/src/link.ts`); this Worker binds `ELASTIC` to Elastic's `BoardoHooks` entrypoint.
- Link tokens have scope **`elastic-link`** and carry `ext`, the Elastic account they belong to (`app_tokens.ext`, migration 0004). They work over the binding only; `/elastic/*` takes only `elastic` tokens. One link per Elastic account: making one deletes any other with the same `ext`. They're listed in Connected apps as Elastic and can be revoked there.
- `ElasticLink` methods:
  - `lookup(email)` → `{boards}` or null: whether a Boardo account has that email. Elastic calls it with its account's verified email, to offer the link (R8.1); nothing outside the binding can ask;
  - `linkByEmail(email, ext)`: the link for the Boardo account with that email;
  - `exchange({code, verifier, redirect_uri}, ext)`: the connect page's code (section 5.1), swapped by Elastic's Worker rather than the app. Errors come back as `{error}`;
  - `adopt(token, ext)`: a device's `elastic` token becomes the account's link, and is revoked;
  - `cards(token)` and `ops(token, ops)`: the same as `/elastic/cards` and `/elastic/ops` (sections 5.2 and 5.3), or null once the link is revoked;
  - `revoke(token)`.
- **Live changes.** Whenever a board broadcasts a change to a card, field, member or the board itself, `Board.tellElastic()` collects everyone in the board (and anyone just taken out) and `notifyElastic()` (`worker/src/notify.ts`) calls `ELASTIC.cardsChanged(exts)` with the Elastic accounts linked to them. Elastic's account sends `{t: 'boardo'}` over its devices' sync sockets, and they fetch the cards again (R8.5a).
- **Taken off in Boardo.** Removing Elastic in Connected apps, or deleting the Boardo account, deletes the link and calls `cardsChanged` for it too (`linksGone()` in `notify.ts`): Elastic's devices fetch, find the link gone and drop Projects within seconds (R8.4).

### 5.2 Reading cards

`POST /elastic/cards` returns `{boards, cards}`: the number of boards the person is in, and their cards that have at least one date and aren't archived, from every board they're in. For each card it returns only:
- `id`, `title`, `start`, `end` (`YYYY-MM-DD`, or ISO 8601 with offset), `hasTime`;
- `board {id, name, hue}`;
- `status {label, role}` (`role` is `in_progress`, `completed` or null);
- `myDone` (when the person's part was done, ms, or null), `completed`, `completedAt` (ms, from the log);
- `url`, the card's own link in Boardo: `https://boardo.kaiserkhan.com/?card=<board>/<card>` (`APP_URL`).

Elastic uses `boards` to decide whether to show the Projects section at all (R8.7).

Comments, files, custom fields and other people's cards are never returned (R8.3).

### 5.3 Writing time and done marks

`POST /elastic/ops {ops: [{id, type, board, cardId, sessionId, at}]}`, where `type` is one of `start`, `stop`, `done` or `undone`. It answers `{results: [{id, ok, error?}]}`; every op gets an answer, and Elastic drops answered ones, refused ones too (`not-member`, `not-assigned`, `bad`).

- The Worker checks that the person is a member of the board; the board's DO checks that they're assigned to the card.
- Ops are idempotent by `id` (the DO keeps the ids it has applied), so retries and late offline deliveries never count twice.
- `start` opens a `session` record (`sessionId`) and sets Status to the `in_progress` option (R5.6), logged as "started work in Elastic".
- `stop` closes the session and logs the time worked.
- `done` and `undone` set or clear the person's part, which triggers the completion rule.
- Log entries and sessions use the op's `at`, so time worked offline is recorded when it really happened (R8.27). An `at` more than 60 days old, or in the future, is refused.

## 6. Changes in Elastic

All of these are in Elastic's repository.

- **`worker/src/boardo.ts`** (Elastic's Worker, since 23 October 2026) holds the account's link in D1 `boardo_links (user_id, token, email, name, declined)` and answers the app, as the signed-in account (set up with a name and an email): `/boardo` (linked as whom, or `match {email, boards}`, and `declined`), `/boardo/link`, `/boardo/connect`, `/boardo/adopt`, `/boardo/cards`, `/boardo/ops`, `/boardo/disconnect`, `/boardo/decline`. Linking, connecting, adopting and disconnecting tell the account's other devices at once. Deleting the Elastic account revokes the link. `BoardoHooks.cardsChanged(accounts)` passes Boardo's changes to each account's devices.
- **`src/lib/boardo.svelte.ts`** holds the `Boardo` class the store keeps as `P.boardo`:
  - `load()` shows the cards kept in IndexedDB as soon as a signed-in device opens (it works offline); `online()` runs once the account's sync connection is up: it hands an old device token to the account, finishes a connect-page return (`?code&state`, PKCE through WebCrypto), asks `/boardo` and fetches the cards;
  - `nudge()` fetches again when the sync connection says `{t: 'boardo'}` or reconnects, plus a fallback every 15 minutes while visible;
  - the offer: `match` shows a card on Today ("See your Boardo cards here?", Show my cards / No thanks) and a button in Settings; `link()`, `decline()`, `connect()` (another email), `disconnect()`;
  - an ops outbox (`meta['boardoOps']`), flushed through Elastic's Worker when online;
  - signing out hides it all; another account signing in on the device wipes what was kept.

  The connect page comes from `VITE_BOARDO_APP`; without it, or without Elastic accounts, Projects stays off.
- **`cardsFor(dayKey, cards, today, clock24)`** is a pure function that applies R8.12 to R8.18 and builds the deadline labels, read from the day being looked at: Overdue, Due today (with the time if there is one), Due tomorrow, a weekday within the next 6 days, otherwise a short date. An overdue card that isn't done shows on every day after its end up to today, whatever its status.
- **`src/components/Projects.svelte` (new):**
  - built on Elastic's `Collapsible` component (R8.8);
  - placed in the plan after the Checklist and before the timeline (and above the empty-day message);
  - shown only when the person is connected and in at least one board;
  - cards are grouped in a folding section per board (`byBoard()`), and the title bar folds the whole section;
  - each row has the title, a status chip, the deadline, and Mark done and Start buttons (Resume or Running when the card's timer is going). Mark done sends a `done` op with no timer (R8.25);
  - tapping a row opens a read-only card sheet (`ProjectCard.svelte`) with **Open in Boardo**.
- **`Item.card?: { id: string; board: string; session?: string | null }`** links a day item to a card, and Elastic's backup import validates it.
  - Starting a card creates a task item with `min: 0`, the card's title and the project's colour. Elastic's existing `startItem` then places it at the current point.
  - Elastic's scheduler already ends a running item at `max(now, start + min + pausedFor)`, so a `min: 0` item counts up and pushes the plan later (R8.20, R8.21).
  - Cards still to work on today count as something to start the day for, so Start my day shows even on a day with no tasks.
- **Ops come from comparing days.** `Planner.put()` compares each changed day with the one it replaces: a card item that starts running sends `start` (a new session id, kept on `Item.card.session` while it runs), one that stops running for any reason sends `stop`, one that becomes done sends `done`, and one reopened from done sends `undone`. Days synced in from another device don't pass through `put()`, so nothing is sent twice.
- **The running card's row** shows elapsed time counting up ("so far"), not a countdown, and books no time's-up alert or push. Its controls:
  - **Pause** sends `stop`, and resuming sends `start` with a new session;
  - **Postpone** sets it aside (`stop`), without asking where to;
  - **Done** sends `stop` and then `done`.
- **Starting another task, or ending the day, while a card runs** sets the card item aside as partly done (`postponed`, "worked … · set aside"): the time worked is kept and the session stops. The card is **not** marked done and stays in Projects (R8.24).
- **Settings → Projects:** connected, the Boardo account, Check for new cards and Disconnect; otherwise Show my Boardo cards (when the email matches) and Use another Boardo account, or Connect Boardo.

## 7. App structure (Boardo)

**Addresses** (`src/lib/route.ts`, R10.2a): `/`, `/my-cards`, `/account`, `/b/<board>/<slug>`, `/b/<board>/<slug>/settings`, `/b/<board>/<slug>/c/<card>`. The store reads the address on start (`showRoute()`; a board not on the device yet waits in `app.waiting` until `setBoards()` has it, and signing in keeps a link opened signed out), `App.svelte` keeps the address and `document.title` in step with what's shown (`app.path`, `app.title`: a new place is a `pushState`, the same place renamed or the first one shown a `replaceState`), and `popstate` shows the place again through `moved()`, which first asks the open card (`app.cardGuard`, set by `CardSheet`) and stays when it has unsaved changes. The Worker serves the app's page for these paths only (`APP_PAGE` in `worker/src/index.ts`); everything else is as before. `?card=<board>/<card>` (Elastic's links) is turned into the card's address on arrival. The old address's farewell build (base `/boardo/`) never touches the address.

**Search** (R3.6a, R9.16 to R9.20) runs on the device over the boards already in memory: `src/lib/search.ts` folds text (lower case, accents off), indexes each card's title, description and comments (through `plain()`), custom field values as they read and file names, caches that per card in a `WeakMap` keyed by the board, rebuilt only for what changed (the board's maps are replaced on every change), and ranks with weights (title 8, files and fields 4, description 3, comments 2; +2 for a whole word, +6 when the title has every word; archived last, then latest activity). `highlight()` and `snippet()` return pieces drawn as `<mark>`, never HTML. A board's search lives in `BoardView` (`app.boardFilters[id].q`); its box is by Activity (`findBox` snippet; on a phone a magnifier there opening it across the filters' row, and `.find-chip` while a search is on); search across boards is `Search.svelte`, on Boards only (`where="bar"` in TabBar while the screen is Boards, `where="head"` in Home's header, like the Bell), state in `app.search`.

**Screens**
- **Sign in:** email, then a 6-digit code, then a name the first time.
- **Home:** the person's boards as tiles, as in Trello (the board's background or colour across the top, then its name and their open cards), pending invites, and a New board tile. Each tile is a link to its board; the person's own order (R2.5a) is `members.position` (migration 0007; null after the placed ones, oldest first), set by `POST /boards/order` (`orderBoards()`), dragged with `src/lib/tiledrag.ts` (the card drag's rules: lift after 6px with a mouse, after a 320ms hold on touch; tiles measured where they rest, not mid-slide) or moved with Alt and an arrow; `app.reorderBoards()` shows it at once and keeps an unsent order in `boardo:board-order` until a refresh sends it.
- **Board:**
  - columns side by side, scrolling sideways on a phone;
  - cards show title, the description's first words under it, the custom fields shown on cards (`FieldRec.onCard`, beside the status: a dropdown as its coloured `StatusChip`, others as grey chips of the same height, wrapping 8px apart; values as words by `fieldText()` in `src/lib/fields.ts`) (two lines at most, marks taken off by `plain()` in `format.ts`), assignees, status, dates and comment and attachment counts;
  - drag within and between columns;
  - filters by person and status, and search (R3.6a), all kept per board in `app.boardFilters` (`{ person, status, q }`); the matches come from `matchBoard()` (`src/lib/search.ts`, R9.17's rules, a per-card index cached against the board's maps), passed as `found` to each `Lane` and `CardTile` (`hit`), which marks the words with `<mark>` and shows where a card matched outside its title; a drop is placed among the cards shown (`dropped()` filters with `keep()`).
- **Card window** (`CardSheet.svelte`: a large window in the middle of the screen on a computer, as in Trello; a tall sheet from the bottom on a phone), with two tabs, Details and History.
  - **Header:** tinted in the status's colour, with the title (text until tapped), the board and column (the column is a balloon), and "1 of 2 done" when several people share it.
  - **Details, side column:** Starts, Due, People, Time, Status, then the custom fields (a dropdown or people field in a `Balloon` like Status; text, numbers and dates edited in place). Values read as text and become editable when tapped; status, column and people open in a `Balloon` (a small popover over the page, so nothing shifts). Time shows Elastic's mark, which opens a balloon on what Elastic is, with a link to it. Then "Mark done" (green, full width) for assignees, or "Mark not done" (soft rose) once their part is done, and Archive.
  - **Details, main column:** Description, Attachments, Dependencies (`Dependencies.svelte`: the cards it waits on along a rail, "This card", then the ones it holds up; picked from a balloon with a search, never offering a card that already waits on this one), Comments (the emoji picker is a balloon).
  - **History** (`CardHistory.svelte`): the card's log as a timeline grouped by day, a coloured point for each kind of change.
  - **Keys** (`enterKey()`): Enter saves the draft, or closes the card with nothing to save; Escape closes (from the page too, after a balloon closed). Not in a text box, a field being edited (Enter finishes it), an open balloon or mention list, or on a key reached with Tab (`:focus-visible`).
  - **Drafts.** Every edit is a draft until Save changes. A bar shows Unsaved changes with Discard and Save changes, and closing (or opening a linked card) with unsaved changes asks first. Mark done, Archive, comments and files act at once; Mark done shows a toast with Undo for 6 seconds, which puts the part and the status back in one change (R4.20c).
- **Archived cards** (`Archive.svelte`): a panel from the right like Activity (one or the other is open), opened from the Archived link and count beside the filters: a search over title, description and comments (every word typed must be found), each card with Open (stacked on top), Restore and Delete.
- **Activity:** the project log, filterable by person and card, in a panel that slides in from the right over the board (a tap outside closes it). It reads as a feed (`src/lib/feed.ts`): days, then runs of one person's changes within 30 minutes (something automatic within a minute joins the run), then each run's changes by card under the card's name; consecutive new cards in one column fold into one line. 40 changes at a time, Load more for the next. A card opened from it stacks on top. The colours of the points (`logTone()`) and the day names (`dayName()`) are shared with the card's History.
- **Board settings** (`BoardSettings.svelte`, R2.6b), in tabs (`SettingsTab` in `src/lib/route.ts`; each has its address, `/settings/<tab>`, Look none; switching is `app.settingsTab()`, a replace, so Back leaves settings); members get People and Leave or delete:
  - Look: name, colour, background (None, Colour or Image as picture choices, with Change image and Remove image) and Scrolling (`BoardRec.pageScroll`, two pictured choices);
  - Cards: who every new card goes to and its status (`BoardRec.newCards`, applied by `withNewCardDefaults()` in `shared/rules.ts`, in the app's `addCard()` and on the board for a new card a device sent without them), and the largest attachment;
  - People: members and roles, inviting (Member or Admin), invites waiting with Resend and Cancel;
  - Fields: the fields editor (`FieldsEditor.svelte`), each field dragged by its grip (`tiledrag.ts` with `attr: 'field'`, `handle: '.grip'`) or moved with the arrow keys on it, kept as a draft order (`FieldsEditor`'s bindable `order`) and saved by `app.orderFields()`, which changes only the fields that moved;
  - Leave or delete.
  Everything in Look and Cards, new roles and the fields' order are one draft: a save bar (`.save-row`) names the changes and saves them (one `saveBoard()`, `orderFields()`, then `setRole()` for each person; a refused role stays a draft), or discards them.
- **My cards:** grouped by deadline or by project.
- **Account** (the person icon; far right on a computer, a tab on a phone): Undone changes (only when a board has refused some: each with its board and time, Copy, and Clear the list), name, photo, email (changed with a code sent to the new address), passkeys, theme, connected apps, sign out (asks first when the outbox, unstored changes or the upload queue aren't empty, `app.unsent()`, with a backup of them, `downloadUnsaved()`), sign out other devices (asks first), delete account. Photo (made square on the device, uploaded on save), name and colour, notifications and theme are drafts in one save bar, as in Board settings.
- **Boardo has moved** (`Moving.svelte`, only in the farewell build at the old address): says where Boardo is now, brings the latest changes across, then opens the new address.

**Interaction**
- Drag uses press-and-hold on touch and a short move threshold with a mouse, with other cards sliding aside, as in Elastic.
- Sheets slide up on a phone. On a computer the card opens in the middle and Activity slides in from the right.
- Installed copies pick up a new build at quiet moments (on coming back to the app or leaving it, never while something is open), and pull down to refresh, as in Elastic (`freshness.svelte.ts`).
- Nothing a person changes is saved until they press Save, Add, Update or Comment, as in Elastic (PRD R11.13).
- **Import and export** (PRD R3.8): `src/lib/transfer.ts` is plain functions, tested in `transfer.test.ts`. `parse()` reads a board file (`boardo: 2`, or the older records-by-kind `boardo: 1`), a spreadsheet (`readCsv()`: quotes, line breaks in cells, comma, semicolon or tab) or text into a `Parsed`, in the file's own words; `resolve()` matches it to a board (`Target`) and gives the records to put (fields, then columns, then cards, at the end of their columns), what it adds and what it left out. `exportBoard()`, `exportCsv()` and `sampleCsv()` write files. Everything goes through `app.put()` like any change, so the board checks it as usual (`worker/src/import.test.ts` puts imports through the real Board DO, a hundred records a put, none refused) and it works offline into an existing board. `Import.svelte` is the sheet (pick, then preview); `app.importInto()` puts and offers Undo, `app.importBoard()` makes a board with `/boards/create`, waits for its first records to arrive, then fills it. A thousand cards is about eleven puts and, with the reads kept small (2.3), a few tens of thousands of rows read.
- **The bell** (`Bell.svelte`, look A of three, chosen 23 Oct 2026): in the top bar on a computer, its list dropping below; at the top right of each screen on a phone, its list filling the page down to the tab bar. Red count, New and Earlier, All and Unread, Mark all as read; tapping an update opens its card. The app fetches `/notes` on opening, on coming back, when a board says `{t:'note'}`, and every 2 minutes while in front (for boards syncing over requests). The Home Screen icon shows the count where the device allows (`setAppBadge`).
- **Mentions** (`MentionPicker.svelte`): "@" in a description or comment opens the board's people just above the @ (a hidden copy of the text box measures where it is); arrows, Enter or Tab, Escape; it never takes focus from the box. `Rich.svelte` shows mentions picked out, each opening who they are.
- **Who someone is** (`PersonLink.svelte` around a name, face or mention, opening `PersonCard.svelte` in a balloon, above the name when it's low on the screen): name, first and last, email, role and open cards in the board. In comments, the card's People and History, and mentions.
- **Emoji** (`EmojiPicker.svelte`, `src/lib/emoji.ts`): about 400 in eight groups with tabs, Recent first (per device, `boardo:emoji-recent`), only emoji from before 2022.
- **Notifications** (Account, `src/lib/push.ts`): a switch per device, worded as Elastic's. The service worker answers a push by fetching `/notes` with the session from IndexedDB (never creating that store), shows each update not shown before (more than three: one saying how many), and on a tap opens Boardo on the card (`?note=` when closed, a message when open). Signing out turns it off on the device.
- When the device can't save, a banner across the top (`SaveError.svelte`, as in Elastic) says so and offers a backup of the waiting changes.
- Everything respects reduced motion.

## 8. Phases

**Phase 0: setup**
- Repository `qkonline/boardo` (public, MIT).
- The app and the API are served by the Worker at boardo.kaiserkhan.com (and `boardo-api.kaiserkhan.workers.dev`, root paths); until 23 Oct 2026 the app was on Hostinger at kaiserkhan.com/boardo.
- Resend sends from `boardo@kaiserkhan.com`. Its SPF and DKIM records go in kaiserkhan.com's DNS (Hostinger's until 23 Oct 2026, Cloudflare's since), on Resend's own names (`send.kaiserkhan.com`, `resend._domainkey`), so they don't touch the domain's existing mail.
- Create D1 `boardo`, R2 `boardo-files` and `boardo-backups` (with its 14-day lifecycle rule) and the Worker `boardo-api`. Set the secrets.
- Scaffold the app with Svelte, Vite, Vitest, Prettier and svelte-check. `npm run deploy` runs the tests and checks, builds and deploys the Worker with the app.
- Confirm the free tiers still cover the plan: SQLite-backed Durable Objects, D1, R2 (10 GB) and Resend (3,000 emails a month, 100 a day).

**Phase 1: accounts and boards**
- Email sign-in, sessions and profile.
- Boards, members, admins and invites.
- The Board DO with columns, cards and the default fields.
- Permission checks, offline storage and live sync for several people.
- Card and project logs.
- Screens: sign in, home, board, card sheet (without comments and files), activity, board settings (members).

**Phase 2: the rest of Boardo**
- Custom fields and the fields editor.
- Comments with emoji.
- Attachments.
- My cards and board filters.
- Connected apps settings.

**Phase 3: time and Elastic**
- Sessions and Time spent.
- Parts done and the completion rule.
- OAuth, `/elastic/cards` and `/elastic/ops`.
- The Elastic changes in section 6.

Each phase is tested, deployed and pushed before the next starts. Phases 0 to 3 shipped on 22 October 2026.

**Since phase 3** (also 22 October 2026)
- Any colour, from a colour wheel, as well as the five.
- Activity as a side panel; status shown as a chip in the card's foot row, and optional; done parts as ticks on the avatars.
- Filters beside the board's name; deleting archived cards.
- Passkeys; quiet updates and pull to refresh; the Account tab.
- Board backgrounds, board tiles, profile photos, changing name and email.
- The card window redesign: drafts until Save, balloons, History as a timeline, Undo after Mark done, Status in the side column, the Elastic balloon.
- Card dependencies.

**23 October 2026**
- Elastic linked per account (section 5.4).
- After an outside review of the code: changes refused one record at a time, kept on the device and listed in Account; cards never lost to a removed column; new comments need their card; the banner when the device can't save; another account on the same device starts clean; the last-admin rule, rate limits and sign-in codes hold when requests arrive at once; membership changes reach the board on a retry; an Elastic stop counts only for its own card; Cloudflare's rate limiter on the open routes.
- The move to boardo.kaiserkhan.com, one Worker serving the app and its API, with each copy at the old address handed over signed in.
- @mentions, the bell and notifications on phones and computers.

## 9. Testing

**Boardo unit tests (Vitest)**
- **Permissions:** a member's write to `field` is refused and the board's version put back (`sync.test.ts`); a role above the member record is never taken, someone not in the board's member list is answered as removed, and a connection left open after a removal the board wasn't told of closes at its next change (`board.guard.test.ts`); a client can't write `log` (`checks.test.ts`).
- **Completion:** one of two assignees done, both done, an undo, a new assignee on a Completed card, and a manual status change (`shared/rules.test.ts`).
- **Logs:** what a card change logs (`shared/rules.test.ts`), a completion logged as automatic (`sync.test.ts`).
- **OAuth** (`oauth.test.ts`): a code swapped once with its PKCE verifier, an unregistered redirect refused (the old `/planner/` one too), local redirects only when running locally, a wrong verifier, a missing or different `redirect_uri`, an expired code, a token revoked from either side, and a token never taken for another scope.
- **Files** (`files.test.ts`): types checked by their first bytes, programs and other zips refused, CSV read as text; signed links opening for an hour as downloads, refused once expired or when anything in them is changed, and given only to members.
- **Merge:** per-field merges, comments are never lost, and dependencies merge as a set (`merge.test.ts`).
- **Checks:** a card's dependency list is kept once each, and refused if it holds the card itself or isn't ids; a field value of up to 20,000 characters (`checks.test.ts`).
- **Backgrounds:** an upload alone never changes the board, only an uploaded image can be saved, and unsaved or replaced images are swept (`background.test.ts`).
- **Deleting:** an archived card goes with its comments, files and time, by an admin or whoever made it (`board.test.ts`).
- **Sync:** two people plus a non-member, each with their own fake IndexedDB, against an in-memory board DO over a fake WebSocket. It checks:
  - edits flow both ways;
  - offline edits merge;
  - the non-member never receives the board;
  - removal wipes the local copy.
- **The Worker's front door** (`index.test.ts`): only the app's own address may call the API; the old address only for the farewell build's routes; local origins only when running locally; `/sync` and `/sync/http` answer a non-member as removed and never reach the board; a signed link without the signing key is a plain refusal.
- **A board's limits** (`board.guard.test.ts`): rows and bytes counted with log entries, a full board refusing what makes it bigger one record at a time, the most rows, Elastic's old op ids dropped, too many puts from one person or one connection, and the updates one person's changes make.
- **Auth** (`auth.test.ts`): the limits and a code's tries hold with many requests at once, and a code signs in only once (each is one D1 statement); an IPv6 /64 limited as one network; 30 tries a day at sent codes, with guesses at an address with no code never counted; the day's email budget, and a sign-in code refused plainly once it's spent; old rows tidied as codes are sent; an email change to a taken address answered as sent and refused at the code, signing out the other devices and telling the old address; Sign out other devices.
- **Passkeys** (`passkeys.test.ts`): taken only from the app's own address (local copies when running locally), never the old address or another subdomain, and asking the device to check its owner.
- **Members:** the last admin stays when two admins take each other off at once, and a change the board DO didn't get is finished by asking again (`boards.test.ts`).
- **Invites** (`boards.test.ts`): nothing the sender typed in the subject, names escaped in the body; only the address it was sent to can join; one sent again at most every 5 minutes; 20 a day per inviter and 30 per board.
- **Refused changes:** one bad record is refused alone, the device keeps a copy and is told, a comment on a card that's gone is refused, and a card added offline to a removed column lands in the first one (`sync.test.ts`, `checks.test.ts`).
- **Elastic:** a stop counts only for the session's own card (`elastic.test.ts`).
- **The bell:** who hears about what, for cards, comments and members (`notes.test.ts`); updates stored by the real Board DO, the red count and seen, read marks, a live `note` to the person's sockets, only real push services, ten browsers per person at most (`inbox.test.ts`); mentions matched by full or unique first name, not inside words or email addresses (`shared/mentions.test.ts`); the wording of every kind (`notetext.test.ts`); VAPID signing (`vapid.test.ts`).
- **Moving:** a handoff code signs in once, as the same person, within two minutes, is kept only as a hash, ends the session it came from, and can say whose it is without being used (`auth.test.ts`).
- **Polling** (`pollsocket.test.ts`): the board on screen every 4 s, others backing off, one at once when a board comes on screen, none while hidden.
- **Headers** (`headers.test.ts`): the content policy's hash matches the inline script, and every page refuses frames.

**Elastic unit tests**
- `cardsFor`:
  - dates in range, one-date cards, no dates;
  - overdue cards kept whatever their status, until my part is done;
  - my part done hidden, Completed shown ticked on the day;
  - every deadline label.
- The ops outbox is idempotent and survives a reload.
- Starting a task while a card runs sets the card aside without marking it done.
- A running `min: 0` card counts up and pushes later tasks.

**Browser checks (headless Chrome, phone and desktop sizes, light and dark)**
- **Boardo**, two browser profiles as two people:
  - the admin creates a board and invites the other, who accepts;
  - each sees only their own boards;
  - drag between columns, edit fields, comment with emoji;
  - upload an image and a PDF, and a blocked type is refused;
  - every action appears in the logs.
- **Boardo, when things don't go through** (`local/qa/safety.mjs`): a refused change shows the toast and appears in Account; a device that can't save shows the banner, keeps the card on screen and sends it once saving works; another account signing in after a cut-short sign-out gets nothing of the last person's.
- **The bell** (`local/qa/bell.mjs`): two people, phone and computer: being put on a card lights the bell live; opening it clears the count and opens the card; an @mention picked from the list reaches the other person quoted and shows picked out; a new due date; Mark all as read; Escape; dark theme.
- **Moving** (`local/qa/move.mjs`): an old address with a change not yet sent switches to the farewell build, sends it, and lands on the new address signed in with its theme.
- **Elastic against a local Boardo:**
  - connect through OAuth, and the Projects section appears;
  - start a card: it counts up and shows In Progress in Boardo;
  - pause and done: Completed once the other assignee is done;
  - Time spent adds up;
  - offline ops flush on reconnect;
  - disconnect hides the section.

**Live:** after each deploy, check with `curl`, sign in with a real email through Resend, and try it as an installed app on iPhone.
