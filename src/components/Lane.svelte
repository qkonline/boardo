<script lang="ts">
  import type { CardRec, ColumnRec } from '../../shared/model';
  import type { BoardState } from '../lib/board.svelte';
  import type { Hit } from '../lib/search';
  import { drag } from '../lib/drag.svelte';
  import { app } from '../lib/store.svelte';
  import CardTile from './CardTile.svelte';
  import Icon from './Icon.svelte';

  /** One column: a sunk lane with its name, its cards, and Add a card. */
  let {
    col,
    b,
    cards,
    filtered,
    found = null,
    words = [],
    onmenu,
    onmove,
  }: {
    col: ColumnRec;
    b: BoardState;
    cards: CardRec[];
    filtered: boolean;
    /** While searching: where each card matched, and the words (R3.6a). */
    found?: Map<string, Hit> | null;
    words?: string[];
    onmenu: () => void;
    /** A card moved with Alt and an arrow: by so many places, or columns. */
    onmove: (card: string, dx: number, dy: number) => void;
  } = $props();

  let adding = $state(false);
  let title = $state('');
  let input: HTMLTextAreaElement | null = $state(null);
  let list: HTMLDivElement | null = $state(null);

  // Where a dragged card would land in this lane (index among the cards other than it). The
  // dragged card stays in place, faded: its touch events need it to stay in the page.
  const dropAt = $derived(drag.drop?.column === col.id ? drag.drop.index : -1);
  const slots = $derived.by(() => {
    let i = 0;
    return cards.map((c) => (c.id === drag.card ? -1 : i++));
  });
  const others = $derived(slots.filter((s) => s >= 0).length);

  /** Several lines pasted in: a card each (R3.8e), unless asked for one card. */
  const lines = $derived(title.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, '').trim()).filter(Boolean));
  const MANY = 200;

  async function add(e?: Event, one = false) {
    e?.preventDefault();
    const t = title.trim();
    if (!t) return;
    if (!one && lines.length > 1) {
      if (lines.length > MANY) return;
      const titles = lines;
      title = '';
      await app.addCards(b.id, col.id, titles);
    } else {
      title = '';
      await app.addCard(b.id, col.id, one ? t.replace(/\s*\n\s*/g, ' ') : t);
    }
    queueMicrotask(() => {
      input?.focus();
      list?.scrollTo({ top: list.scrollHeight });
    });
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void add();
    } else if (e.key === 'Escape') {
      adding = false;
      title = '';
    }
  }

  function nudge(e: KeyboardEvent) {
    const id = (e.target as HTMLElement).dataset?.card;
    const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
    if (!id || !d || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    onmove(id, d[0], d[1]);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the cards in it are buttons) -->
<section onkeydown={nudge} class="lane" data-lane={col.id} aria-label={col.name}>
  <header class="lane-h">
    <h2>{col.name || 'Untitled column'}</h2>
    <span class="n">{cards.length}</span>
    <button class="icon-btn" aria-label="Column options for {col.name}" onclick={onmenu}><Icon name="more" /></button>
  </header>
  <div class="cards" data-scroll bind:this={list}>
    {#each cards as c, i (c.id)}
      {#if dropAt >= 0 && dropAt === slots[i]}<div class="drop" aria-hidden="true"></div>{/if}
      <CardTile card={c} {b} hit={found?.get(c.id)} {words} />
    {/each}
    {#if dropAt >= 0 && dropAt === others}<div class="drop" aria-hidden="true"></div>{/if}
    {#if !cards.length && filtered}
      <p class="none">No cards match.</p>
    {/if}
    {#if adding}
      <form class="adder" onsubmit={add}>
        <textarea
          class="field"
          rows="2"
          placeholder="What needs doing?"
          aria-label="New card title"
          maxlength={lines.length > 1 ? 30000 : 300}
          bind:value={title}
          bind:this={input}
          onkeydown={key}
          onblur={() => !title.trim() && (adding = false)}
        ></textarea>
        {#if lines.length > MANY}
          <p class="many">That's {lines.length} lines. To add more than {MANY} cards, use Import cards in this column's menu.</p>
        {/if}
        <div class="row">
          <button class="key ink" type="submit" disabled={!title.trim() || lines.length > MANY}
            >{lines.length > 1 ? `Add ${lines.length} cards` : 'Add card'}</button
          >
          {#if lines.length > 1}
            <button class="btn ghost" type="button" onclick={() => add(undefined, true)}>As one card</button>
          {:else}
            <button class="btn ghost" type="button" onclick={() => ((adding = false), (title = ''))}>Cancel</button>
          {/if}
        </div>
      </form>
    {/if}
  </div>
  {#if !adding}
    <button
      class="add"
      onclick={() => {
        adding = true;
        queueMicrotask(() => input?.focus());
      }}><Icon name="plus" /> Add a card</button
    >
  {/if}
</section>

<style>
  .lane {
    flex: 0 0 min(84vw, 320px);
    max-height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--sunk);
    border-radius: var(--r-card);
    scroll-snap-align: start;
    min-width: 0;
  }
  @media (min-width: 768px) {
    .lane {
      flex-basis: 290px;
    }
  }
  .lane-h {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 2px 8px 0 14px;
    min-height: 44px;
  }
  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: var(--fs-15);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .n {
    color: var(--muted);
    font-weight: 500;
    font-size: var(--fs-13);
  }
  .cards {
    flex: 1 1 auto;
    min-height: 12px;
    overflow-y: auto;
    /* Up and down only: a sideways scroll over a column has to reach the board. */
    overscroll-behavior-y: contain;
    padding: 2px 8px 4px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .drop {
    height: 4px;
    margin: -2px 2px;
    border-radius: 2px;
    background: var(--accent);
    flex: none;
  }
  .none {
    margin: 4px 6px;
    color: var(--muted);
    font-size: var(--fs-13);
  }
  .add {
    display: flex;
    align-items: center;
    gap: 8px;
    /* Even on all sides, so its hover colour never meets the cards above (a scrolled column cuts them off right there). */
    margin: 8px;
    padding: 0 8px;
    min-height: 44px;
    border: none;
    border-radius: var(--r-ctl);
    background: transparent;
    color: var(--muted);
    font: 500 var(--fs-14) var(--font);
    cursor: pointer;
    flex: none;
  }
  @media (hover: hover) {
    .add:hover {
      background: color-mix(in oklab, var(--text) 6%, transparent);
    }
  }
  .adder {
    display: grid;
    gap: 8px;
  }
  .adder textarea {
    min-height: 64px;
    resize: none;
  }
  .row {
    display: flex;
    gap: 8px;
  }
  .many {
    margin: 0;
    color: var(--muted);
    font-size: var(--fs-14);
  }
</style>
