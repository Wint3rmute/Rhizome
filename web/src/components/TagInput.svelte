<script lang="ts">
  // Tag list edited as chips: type a tag and press Space, Comma or Enter (or
  // leave the field) to add it; a chip's ✕, or Backspace in the empty field,
  // removes one. Every change reports the whole new list through `onchange`.
  // The caller renders the label and points it at `id`.
  import SuggestionPopup from "./SuggestionPopup.svelte";
  import Tag from "./Tag.svelte";
  import { addTags, removeTag } from "./tagInput";

  interface Props {
    /** The tags currently set. */
    tags: readonly string[];
    /** The input's id, for the caller's `<label for>`. */
    id: string;
    /** Tags used elsewhere in the model, offered as completions. */
    knownTags?: readonly string[];
    placeholder?: string;
    disabled?: boolean;
    onchange: (tags: string[]) => void;
  }

  let {
    tags,
    id,
    knownTags = [],
    placeholder = "Type a tag, press space",
    disabled = false,
    onchange,
  }: Props = $props();

  // The list as last reported, until the caller's `tags` catch up: two tags
  // typed in quick succession must not both start from the same stale list.
  let current = $derived(tags);
  let draft = $state("");
  let open = $state(false);
  // Index of the suggestion picked by Enter; -1 leaves Enter to add the
  // typed text, so arrowing into the list is what makes it pick a suggestion.
  let highlighted = $state(-1);
  let listElement: HTMLElement | null = $state(null);
  let inputElement: HTMLInputElement | null = $state(null);

  let suggestions = $derived(
    knownTags.filter(
      (t) =>
        !current.includes(t) &&
        t.toLowerCase().includes(draft.trim().toLowerCase()),
    ),
  );
  let listId = $derived(`${id}-suggestions`);
  let showList = $derived(open && !disabled && suggestions.length > 0);

  $effect(() => {
    if (highlighted >= suggestions.length) highlighted = -1;
  });

  function change(next: string[]): void {
    current = next;
    onchange(next);
  }

  function commit(): void {
    const next = addTags(current, draft);
    draft = "";
    highlighted = -1;
    if (next.length !== current.length) change(next);
  }

  function pick(tag: string): void {
    clearTimeout(blurTimer);
    draft = "";
    highlighted = -1;
    change(addTags(current, tag));
    // Keep typing (or picking) the next tag without clicking back in.
    inputElement?.focus();
  }

  function move(step: number): void {
    open = true;
    const count = suggestions.length;
    if (count === 0) return;
    highlighted =
      highlighted < 0
        ? step > 0
          ? 0
          : count - 1
        : (highlighted + step + count) % count;
    const options = listElement?.querySelectorAll("[role=option]");
    options?.[highlighted]?.scrollIntoView({ block: "nearest" });
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "Escape" && showList) {
      event.preventDefault();
      open = false;
      highlighted = -1;
    } else if (event.key === "Enter" && showList && highlighted >= 0) {
      event.preventDefault();
      const tag = suggestions[highlighted];
      if (tag !== undefined) pick(tag);
    } else if (
      event.key === " " ||
      event.key === "," ||
      event.key === "Enter"
    ) {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && draft === "") {
      const last = current[current.length - 1];
      if (last !== undefined) change(removeTag(current, last));
    }
  }

  // Leaving the field adds the typed text and closes the list, but only after
  // a beat: a click on a suggestion can blur the input first, and its pick
  // cancels this so the half-typed text is not added as a tag of its own.
  let blurTimer: ReturnType<typeof setTimeout> | undefined;

  function onblur(): void {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      open = false;
      commit();
    }, 150);
  }

  function onfocus(): void {
    clearTimeout(blurTimer);
    open = true;
  }
</script>

<div class="flex flex-col gap-1" data-testid="tag-input">
  {#if current.length > 0}
    <div class="flex flex-wrap gap-1 items-center">
      {#each current as tag (tag)}
        <Tag
          data-testid="tag-chip"
          removeLabel={`Remove tag ${tag}`}
          {disabled}
          onremove={() => change(removeTag(current, tag))}
        >
          {tag}
        </Tag>
      {/each}
    </div>
  {/if}
  <div class="relative">
    <input
      {id}
      class="input input-sm w-full"
      {placeholder}
      {disabled}
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={showList}
      aria-controls={listId}
      aria-activedescendant={showList && highlighted >= 0
        ? `${listId}-${highlighted}`
        : undefined}
      autocomplete="off"
      bind:value={draft}
      bind:this={inputElement}
      {onkeydown}
      {onfocus}
      oninput={() => {
        open = true;
        highlighted = -1;
      }}
      {onblur}
    />
    <SuggestionPopup
      anchor={inputElement}
      open={showList}
      bind:element={listElement}
      id={listId}
      role="listbox"
      class="menu menu-sm flex-nowrap overflow-y-auto bg-base-100 border border-base-300 p-1 shadow-(--shadow-overlay)"
      data-testid="tag-suggestions"
    >
      {#each suggestions as tag, i (tag)}
        <li role="presentation">
          <!-- mousedown keeps focus in the input; a blur that still
                 happens is cancelled by `pick`. -->
          <button
            id="{listId}-{i}"
            type="button"
            role="option"
            aria-selected={highlighted === i}
            tabindex="-1"
            class={highlighted === i ? "bg-base-content/10" : ""}
            onmouseenter={() => (highlighted = i)}
            onmousedown={(event) => event.preventDefault()}
            onclick={() => pick(tag)}
          >
            {tag}
          </button>
        </li>
      {/each}
    </SuggestionPopup>
  </div>
</div>
