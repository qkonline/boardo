<script lang="ts">
  import { DEFAULT_FIELDS, type Hue } from '../../shared/model';
  import { app } from '../lib/store.svelte';
  import { dateOrder, MAX_FILE, parse, resolve, type Parsed, type Resolved, type Target } from '../lib/transfer';
  import HuePicker from './HuePicker.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';

  /**
   * Import (R3.8): a spreadsheet, a board file or pasted lines, into a board or as a new board.
   * Nothing is added until Import: first what was read, where it goes and what was left out.
   */
  const at = app.importing!;
  const board = at.board;
  const b = $derived(board ? app.data[board] : null);

  let step = $state<'pick' | 'preview'>('pick');
  let pasted = $state('');
  let parsed = $state<Parsed | null>(null);
  let fileName = $state('');
  let error = $state('');
  let busy = $state(false);
  let over = $state(false);
  let picker: HTMLInputElement | null = $state(null);
  // Where cards the file doesn't put in a column go: a column's id, or '' for a new column.
  let into = $state(at.column ?? '');
  let name = $state('');
  let hue = $state<Hue>('cyan');

  const dates = dateOrder();

  /** A new board, before it exists: the fields every board starts with, and me in it. */
  function newTarget(): Target {
    const u = app.user!;
    return {
      board: { name: name || 'Board', hue, maxUploadMB: 30 },
      columns: [],
      fields: DEFAULT_FIELDS,
      members: [{ userId: u.id, name: u.name ?? u.email, email: u.email, hue: u.hue, role: 'admin' }],
      cards: [],
      me: u.id,
      admin: true,
    };
  }

  const preview = $derived.by((): { r: Resolved | null; error: string } => {
    if (!parsed) return { r: null, error: '' };
    const t = board ? app.target(board) : newTarget();
    if (!t) return { r: null, error: 'This board hasn’t reached this device yet.' };
    try {
      return { r: resolve(parsed, t, { into: board ? into || null : null, asBoard: !board, dates }), error: '' };
    } catch (e) {
      return { r: null, error: (e as Error).message };
    }
  });
  const r = $derived(preview.r);
  const loose = $derived(!!parsed?.cards.some((c) => !c.column));

  function read(text: string, file = '') {
    error = '';
    try {
      parsed = parse(text, file);
      fileName = file;
      if (!board) {
        name = parsed.name ?? file.replace(/\.[a-z]+$/i, '').replace(/[-_]+/g, ' ').trim();
        if (parsed.hue) hue = parsed.hue;
      }
      // Cards without a column go to the first one unless asked, or a new one when the board has none.
      if (board && !into) into = b?.columns[0]?.id ?? '';
      step = 'preview';
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_FILE) {
      error = 'This file is over 5 MB. Split it into smaller files.';
      return;
    }
    read(await f.text(), f.name);
  }

  // Opened with a file already (New board → Start from a file): straight to the preview.
  if (at.file) read(at.file.text, at.file.name);

  function close() {
    app.sheet = null;
    app.importing = null;
  }

  async function go() {
    if (!r || !parsed) return;
    busy = true;
    error = '';
    try {
      if (board) {
        await app.importInto(board, r);
        close();
      } else {
        const p = parsed;
        await app.importBoard(name.trim(), hue, (t) => resolve(p, t, { into: null, asBoard: true, dates }));
      }
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  const count = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const SHOWN = 3;
</script>

<Sheet variant="form" label={board ? 'Import cards' : 'New board from a file'} onclose={close}>
  <div class="body">
    <div class="top">
      <h2>{board ? 'Import cards' : 'New board from a file'}</h2>
      <button type="button" class="icon-btn" aria-label="Close" onclick={close}><Icon name="close" /></button>
    </div>

    {#if step === 'pick'}
      <button
        type="button"
        class="drop"
        class:over
        data-autofocus
        onclick={() => picker?.click()}
        ondragover={(e) => {
          e.preventDefault();
          over = true;
        }}
        ondragleave={() => (over = false)}
        ondrop={(e) => {
          e.preventDefault();
          over = false;
          void pick(e.dataTransfer?.files[0]);
        }}
      >
        <Icon name="file" />
        <b>Choose a file</b>
        <span>A spreadsheet saved as CSV, a Boardo board file, or text. Or drop it here.</span>
      </button>
      <input
        bind:this={picker}
        type="file"
        accept=".csv,.tsv,.json,.txt,.md,text/csv,application/json,text/plain"
        hidden
        onchange={(e) => void pick(e.currentTarget.files?.[0])}
      />

      <label class="label" for="paste">Or paste</label>
      <textarea
        id="paste"
        class="field"
        rows="6"
        placeholder={'# To do\nWrite the brief\nBook a room\n\n# Doing\nSend the invites'}
        bind:value={pasted}
      ></textarea>
      <p class="note">A card a line. A line starting with # makes a column. Rows copied from a spreadsheet work too, with a Title heading.</p>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      <div class="foot">
        <button type="button" class="link" onclick={() => app.downloadSample(board)}><Icon name="down" /> Sample spreadsheet</button>
        <button class="key ink" disabled={!pasted.trim()} onclick={() => read(pasted)}>Preview</button>
      </div>
    {:else if parsed}
      <p class="from">From {fileName ? fileName : 'what you pasted'}, read as {parsed.source === 'cards file' ? 'a list of cards' : `a ${parsed.source}`}.</p>

      {#if !board}
        <label class="label" for="bname">Board name</label>
        <input id="bname" class="field" maxlength="100" bind:value={name} />
        <span class="label">Colour</span>
        <HuePicker bind:value={hue} />
      {/if}

      {#if r}
        <p class="sum" aria-live="polite">
          <b>{count(r.cards.length, 'card')}</b>{#if r.columns.length}
            {' '}in {count(r.columns.length, 'column')}{/if}{#if r.newColumns.length && board}, {count(r.newColumns.length, 'new column')}{/if}{#if r.archived}, {r.archived} archived{/if}.
        </p>

        {#if board && loose}
          <label class="label" for="into">Cards without a column go to</label>
          <select id="into" class="field" bind:value={into}>
            {#each b?.columns ?? [] as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
            <option value="">A new column, Imported</option>
          </select>
        {/if}

        <ul class="cols">
          {#each r.columns as c (c.id)}
            <li>
              <div class="name">
                <b>{c.name}</b>
                {#if c.isNew && board}<span class="new">New</span>{/if}
                <span class="n">{count(c.titles.length, 'card')}</span>
              </div>
              {#if c.titles.length}
                <p class="titles">
                  {c.titles.slice(0, SHOWN).join(' · ')}{#if c.titles.length > SHOWN}{' '}and {count(c.titles.length - SHOWN, 'more', 'more')}{/if}
                </p>
              {/if}
            </li>
          {/each}
        </ul>

        {#if r.newFields.length || r.newOptions.length}
          <div class="added">
            <b>Also added to the board</b>
            {#if r.newFields.length}<p>{r.newFields.length === 1 ? 'Field' : 'Fields'}: {r.newFields.join(', ')}</p>{/if}
            {#if r.newOptions.length}<p>{r.newOptions.length === 1 ? 'Value' : 'Values'}: {r.newOptions.join(', ')}</p>{/if}
          </div>
        {/if}

        {#if r.warnings.length}
          <div class="left">
            <b>Left out</b>
            <ul>
              {#each r.warnings as w (w)}<li>{w}</li>{/each}
            </ul>
            {#if !board && r.warnings.some((w) => w.includes('isn’t in this board'))}
              <p>Invite people once the board is made, then put them on cards.</p>
            {/if}
          </div>
        {/if}
      {/if}

      {#if preview.error || error}<p class="err" role="alert">{preview.error || error}</p>{/if}
      <div class="foot">
        <button
          class="btn ghost"
          onclick={() => {
            step = 'pick';
            parsed = null;
            error = '';
          }}><Icon name="back" /> Back</button
        >
        {#if board}
          <button class="key ink" disabled={busy || !r || (!r.cards.length && !r.newColumns.length)} onclick={go}>
            {r && r.cards.length ? `Import ${count(r.cards.length, 'card')}` : 'Import columns'}
          </button>
        {:else}
          <button class="key ink" disabled={busy || !r || !name.trim()} onclick={go}>{busy ? 'Making the board…' : 'Create board'}</button>
        {/if}
      </div>
    {/if}
  </div>
</Sheet>

<style>
  .body {
    display: grid;
    gap: 10px;
    padding: 8px 20px max(20px, env(safe-area-inset-bottom));
    overflow: auto;
  }
  .top {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h2 {
    margin: 0;
    font-size: var(--fs-20);
    font-weight: 600;
  }
  .drop {
    display: grid;
    justify-items: center;
    gap: 4px;
    padding: 22px 16px;
    border: 1.5px dashed var(--field-edge);
    border-radius: 6px;
    background: var(--sunk);
    color: var(--text);
    font: inherit;
    text-align: center;
    cursor: pointer;
  }
  .drop:hover,
  .drop.over,
  .drop:focus-visible {
    border-color: var(--accent);
  }
  .drop span {
    color: var(--muted);
    font-size: var(--fs-14);
  }
  .note,
  .from {
    margin: 0;
    color: var(--muted);
    font-size: var(--fs-14);
  }
  textarea {
    resize: vertical;
    font-family: inherit;
  }
  .foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    margin-top: 6px;
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent-text);
    font: inherit;
    font-size: var(--fs-14);
    cursor: pointer;
  }
  .sum {
    margin: 4px 0 0;
  }
  .cols {
    display: grid;
    gap: 0;
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--line);
    border-radius: 6px;
  }
  .cols li {
    padding: 10px 12px;
  }
  .cols li + li {
    border-top: 1px solid var(--line);
  }
  .name {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .name b {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .new {
    padding: 1px 6px;
    border-radius: 3px;
    background: var(--tint-indigo);
    color: var(--t-indigo);
    font-size: var(--fs-12);
    font-weight: 600;
  }
  .n {
    margin-left: auto;
    color: var(--muted);
    font-size: var(--fs-14);
    white-space: nowrap;
  }
  .titles {
    margin: 4px 0 0;
    color: var(--muted);
    font-size: var(--fs-14);
    overflow-wrap: anywhere;
  }
  .added,
  .left {
    display: grid;
    gap: 4px;
    padding: 10px 12px;
    border-radius: 6px;
    font-size: var(--fs-14);
  }
  .added {
    background: var(--tint-indigo);
  }
  .left {
    background: var(--tint-rose);
  }
  .added p,
  .left p {
    margin: 0;
  }
  .left ul {
    margin: 0;
    padding-left: 18px;
  }
  .err {
    margin: 0;
    color: var(--redT);
  }
  @media (pointer: coarse) {
    .link {
      min-height: 44px;
    }
  }
</style>
