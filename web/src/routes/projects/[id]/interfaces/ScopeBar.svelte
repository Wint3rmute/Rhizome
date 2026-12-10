<script lang="ts">
  // The scope bar: one query field for the whole page, like the top-level
  // filter of a log search. The leading chips are the scope (the components
  // whose boundaries are listed, one chapter each); the chips after them are
  // filter terms (`tag:rf`, `protocol:uart`). Typing offers both kinds of
  // completion in one list: choosing a component adds it to the scope,
  // choosing a value adds a term.
  import Icon from "../../../../components/Icon.svelte";
  import { ICON_STROKE_EMPHASIS, builtin } from "../../../../iconHelper";
  import {
    ariaKeyShortcuts,
    isDialogOpen,
    isTypingTarget,
    handleShortcut,
    shortcutHint,
    type ShortcutId,
  } from "../../../../shortcuts/registry";
  import {
    filterSuggestions,
    formatFilter,
    parseFilter,
    type Filter,
    type GroupBy,
    type InterfaceRow,
    type ScopeOption,
  } from "./interfaces";

  interface Props {
    options: readonly ScopeOption[];
    /** Component keys in scope, in the order they were added. */
    scopes: readonly string[];
    filters: readonly Filter[];
    /** The interfaces of the current scope, before filtering: the values the
     * bar can complete from. */
    rows: readonly InterfaceRow[];
    group: GroupBy;
    onscopes: (keys: string[]) => void;
    onfilters: (filters: Filter[]) => void;
    ongroup: (group: GroupBy) => void;
  }

  let {
    options,
    scopes,
    filters,
    rows,
    group,
    onscopes,
    onfilters,
    ongroup,
  }: Props = $props();

  type Item =
    | { kind: "scope"; id: string; option: ScopeOption }
    | { kind: "filter"; id: string; filter: Filter };

  const LIST_ID = "interfaces-scope-list";
  const GROUPS: { value: GroupBy; label: string }[] = [
    { value: "none", label: "None" },
    { value: "protocol", label: "Protocol" },
    { value: "peer", label: "Peer" },
  ];

  let draft = $state("");
  let open = $state(false);
  let highlighted = $state(0);
  let input: HTMLInputElement | null = $state(null);
  let blurTimer: ReturnType<typeof setTimeout> | undefined;

  let query = $derived(draft.trim().toLowerCase());

  let items = $derived.by((): Item[] => {
    const out: Item[] = [];
    const typed = parseFilter(draft);
    for (const filter of filterSuggestions(rows, filters)) {
      const text = formatFilter(filter);
      if (query === "" || text.toLowerCase().includes(query)) {
        out.push({ kind: "filter", id: `f-${text}`, filter });
      }
    }
    // What was typed comes after the completions, so Enter takes a completion
    // of a half-typed value (`tag:r`) over the literal. A complete
    // `field:value` is still offered as written, so a value the current rows
    // do not carry can be tried; bare text becomes a text filter.
    if (typed !== null) {
      const text = formatFilter(typed);
      const present = out.some(
        (i) => i.kind === "filter" && formatFilter(i.filter) === text,
      );
      const literal = typed.field !== "text" ? draft.includes(":") : true;
      const asText = typed.field === "text" && !draft.includes(":");
      if (!present && (asText || (typed.field !== "text" && literal))) {
        out.push({ kind: "filter", id: `f-${text}`, filter: typed });
      }
    }
    const candidates = options
      .filter((o) => !scopes.includes(o.key))
      .filter((o) => query === "" || o.key.toLowerCase().includes(query))
      .slice(0, 40)
      .map((option): Item => ({
        kind: "scope",
        id: `s-${option.key}`,
        option,
      }));
    return [...candidates, ...out];
  });

  let scopeItems = $derived(items.filter((i) => i.kind === "scope"));
  let filterItems = $derived(items.filter((i) => i.kind === "filter"));

  function indexOf(item: Item): number {
    return items.indexOf(item);
  }

  function choose(item: Item): void {
    clearTimeout(blurTimer);
    if (item.kind === "scope") {
      onscopes([...scopes, item.option.key]);
    } else {
      onfilters([...filters, item.filter]);
    }
    draft = "";
    highlighted = 0;
    // Closed until the next keystroke or click, so the table is visible.
    open = false;
    input?.focus();
  }

  function removeFilter(filter: Filter): void {
    onfilters(filters.filter((f) => f !== filter));
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      open = true;
      if (items.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      highlighted = (highlighted + step + items.length) % items.length;
      document
        .getElementById(`${LIST_ID}-${String(highlighted)}`)
        ?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      // The highlighted suggestion is what Enter takes; the typed text is
      // used as it stands only when nothing is offered for it.
      const item = items[highlighted];
      const typed = parseFilter(draft);
      if (open && item !== undefined) choose(item);
      else if (typed !== null) {
        onfilters([...filters, typed]);
        draft = "";
        open = false;
      }
    } else if (event.key === "Escape") {
      if (open || draft !== "") {
        event.preventDefault();
        open = false;
        draft = "";
      }
    } else if (event.key === "Backspace" && draft === "") {
      // Filter terms go first, then scope chips from the right.
      const last = filters[filters.length - 1];
      if (last !== undefined) removeFilter(last);
      else if (scopes.length > 0) onscopes(scopes.slice(0, -1));
    }
  }

  // S (registry: interfaces.focus-search) focuses the bar from anywhere on
  // the page, so a reader can start typing a query straight away. The
  // registry keeps it off while typing elsewhere, with a modifier held
  // (Ctrl+S and friends stay the browser's), or while a dialog is open.
  const FOCUS_SEARCH = "interfaces.focus-search" satisfies ShortcutId;

  function onWindowKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.repeat) return;
    handleShortcut(
      event,
      "interfaces",
      {
        typing: isTypingTarget(event.target),
        dialogOpen: isDialogOpen(),
        readonly: false,
        selection: { nodes: 0, notes: 0, primaryNode: false },
      },
      { [FOCUS_SEARCH]: () => input?.focus() },
    );
  }

  let focused = $state(false);

  function onblur(): void {
    focused = false;
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      open = false;
    }, 120);
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<div class="scope-bar flex flex-wrap items-stretch gap-x-6 gap-y-2 px-4 py-3">
  <div class="relative min-w-[320px] flex-1">
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="query flex min-h-9 flex-wrap items-center gap-1 px-2 py-1"
      data-testid="scope-bar"
      onclick={() => {
        open = true;
        input?.focus();
      }}
    >
      <Icon
        icon={builtin("search")}
        class="h-4 w-4 shrink-0 text-muted"
        strokeWidth={ICON_STROKE_EMPHASIS}
      />
      {#each scopes as scope (scope)}
        <span class="chip chip-scope" data-testid="scope-chip">
          <span class="chip-key">scope</span>
          <span class="font-mono">{scope}</span>
          <button
            type="button"
            class="chip-remove"
            aria-label={`Remove ${scope} from the scope`}
            onclick={(event) => {
              event.stopPropagation();
              onscopes(scopes.filter((s) => s !== scope));
            }}
          >
            <Icon
              icon={builtin("x")}
              class="h-3 w-3"
              strokeWidth={ICON_STROKE_EMPHASIS}
            />
          </button>
        </span>
      {/each}
      {#each filters as filter (formatFilter(filter))}
        <span class="chip" data-testid="filter-chip">
          <span class="font-mono">{formatFilter(filter)}</span>
          <button
            type="button"
            class="chip-remove"
            aria-label={`Remove filter ${formatFilter(filter)}`}
            onclick={(event) => {
              event.stopPropagation();
              removeFilter(filter);
            }}
          >
            <Icon
              icon={builtin("x")}
              class="h-3 w-3"
              strokeWidth={ICON_STROKE_EMPHASIS}
            />
          </button>
        </span>
      {/each}
      <input
        bind:this={input}
        bind:value={draft}
        class="min-w-[160px] flex-1 bg-transparent px-1 font-mono text-[13px] outline-none placeholder:font-sans placeholder:text-[14px] placeholder:text-muted"
        placeholder={scopes.length === 0
          ? "Choose a component, or filter: tag:rf"
          : "Add a component, or filter: tag:rf protocol:uart"}
        role="combobox"
        aria-label="Scope and filters"
        aria-autocomplete="list"
        aria-expanded={open && items.length > 0}
        aria-controls={LIST_ID}
        aria-activedescendant={open && items.length > 0
          ? `${LIST_ID}-${String(highlighted)}`
          : undefined}
        autocomplete="off"
        spellcheck="false"
        aria-keyshortcuts={ariaKeyShortcuts(FOCUS_SEARCH)}
        onfocus={() => {
          focused = true;
          clearTimeout(blurTimer);
          open = true;
        }}
        onclick={() => {
          open = true;
        }}
        oninput={() => {
          open = true;
          highlighted = 0;
        }}
        {onkeydown}
        {onblur}
      />
      {#if !focused && draft === ""}
        <kbd
          class="kbd kbd-xs shrink-0 opacity-60"
          title="Press {shortcutHint(FOCUS_SEARCH)} to search"
          data-testid="scope-bar-shortcut"
        >
          {shortcutHint(FOCUS_SEARCH)}
        </kbd>
      {/if}
    </div>

    {#if open && items.length > 0}
      <div
        id={LIST_ID}
        role="listbox"
        aria-label="Scopes and filters"
        class="suggestions absolute top-full left-0 z-50 mt-1 max-h-[360px] w-full max-w-[560px] overflow-y-auto"
        data-testid="scope-suggestions"
      >
        {#if scopeItems.length > 0}
          <div class="section-title">Scope</div>
          {#each scopeItems as item (item.id)}
            {#if item.kind === "scope"}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div
                id="{LIST_ID}-{String(indexOf(item))}"
                role="option"
                tabindex="-1"
                aria-selected={highlighted === indexOf(item)}
                class="option"
                class:active={highlighted === indexOf(item)}
                onmouseenter={() => (highlighted = indexOf(item))}
                onmousedown={(event) => event.preventDefault()}
                onclick={() => choose(item)}
              >
                <span class="font-mono text-[13px]">
                  {item.option.key}
                </span>
                <span class="meta">
                  {item.option.isDefinition ? "definition" : "instance"}
                  · {item.option.interfaceCount}
                  {item.option.interfaceCount === 1
                    ? "interface"
                    : "interfaces"}
                </span>
              </div>
            {/if}
          {/each}
        {/if}
        {#if filterItems.length > 0}
          <div class="section-title">Filter</div>
          {#each filterItems as item (item.id)}
            {#if item.kind === "filter"}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div
                id="{LIST_ID}-{String(indexOf(item))}"
                role="option"
                tabindex="-1"
                aria-selected={highlighted === indexOf(item)}
                class="option"
                class:active={highlighted === indexOf(item)}
                onmouseenter={() => (highlighted = indexOf(item))}
                onmousedown={(event) => event.preventDefault()}
                onclick={() => choose(item)}
              >
                <span class="font-mono text-[13px]">
                  {formatFilter(item.filter)}
                </span>
                <span class="meta">add filter</span>
              </div>
            {/if}
          {/each}
        {/if}
      </div>
    {/if}
  </div>

  <div class="flex items-center gap-2">
    <span class="label-mono" id="interfaces-group-label">Group by</span>
    <div
      class="segmented"
      role="group"
      aria-labelledby="interfaces-group-label"
    >
      {#each GROUPS as option (option.value)}
        <button
          type="button"
          class="segment"
          aria-pressed={group === option.value}
          onclick={() => ongroup(option.value)}
        >
          {option.label}
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  .scope-bar {
    background: var(--color-chrome, var(--color-base-200));
    border-bottom: 1px solid var(--color-base-300);
  }
  .query {
    background: var(--color-sunken, var(--color-base-200));
    border: 1px solid var(--color-line-strong, var(--color-base-300));
    cursor: text;
  }
  .query:focus-within {
    border-color: var(--color-accent-fill, var(--color-primary));
    box-shadow: var(--focus-ring);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 6px;
    background: var(--color-base-100);
    border: 1px solid var(--color-line-strong, var(--color-base-300));
    font-size: 12px;
  }
  .chip-scope {
    border-color: var(--color-base-content);
  }
  .chip-key,
  .label-mono,
  .section-title,
  .meta {
    font-family: var(--font-mono);
    font-size: 11px;
    letter-spacing: 0.06em;
    color: var(
      --color-muted,
      color-mix(in oklab, var(--color-base-content) 60%, transparent)
    );
  }
  .chip-remove {
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    cursor: pointer;
    color: var(--color-muted);
  }
  .chip-remove:hover {
    color: var(--color-base-content);
  }
  .suggestions {
    background: var(--color-base-100);
    border: 1px solid var(--color-line-strong, var(--color-base-300));
    box-shadow: var(--shadow-overlay);
  }
  .section-title {
    padding: 8px 12px 4px;
  }
  .option {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 16px;
    min-height: 28px;
    padding: 4px 12px;
    cursor: pointer;
  }
  .option.active {
    background: var(--color-inverse, var(--color-base-content));
    color: var(--color-inverse-ink, var(--color-base-100));
  }
  .option.active .meta {
    color: inherit;
    opacity: 0.7;
  }
  .segmented {
    display: inline-flex;
    border: 1px solid var(--color-line-strong, var(--color-base-300));
  }
  .segment {
    /* 34px inside the 1px frame: the same 36px as the query field beside it. */
    height: 34px;
    padding: 0 12px;
    font-size: 13px;
    cursor: pointer;
  }
  .segment + .segment {
    border-left: 1px solid var(--color-line-strong, var(--color-base-300));
  }
  .segment:hover {
    background: var(--color-sunken, var(--color-base-200));
  }
  .segment[aria-pressed="true"] {
    background: var(--color-inverse, var(--color-base-content));
    color: var(--color-inverse-ink, var(--color-base-100));
  }
</style>
