<script lang="ts" generics="T">
  // A text field with a list of suggestions under it (the ARIA combobox
  // pattern): typing filters, ArrowUp/ArrowDown move through the list, Enter
  // (or a click) picks, Escape closes it. The caller filters `items` from
  // `value` and decides what a pick does; keys the list does not use go on to
  // the caller's `onkeydown`. The list opens in the top layer
  // (SuggestionPopup), so no scrolling pane or dialog around it clips it.
  import type { Snippet } from "svelte";
  import type { HTMLInputAttributes } from "svelte/elements";
  import SuggestionPopup from "./SuggestionPopup.svelte";

  interface Props extends Omit<HTMLInputAttributes, "value"> {
    id: string;
    items: readonly T[];
    /** A stable key per item, for the `#each`. */
    key: (item: T) => string;
    value?: string;
    onpick: (item: T) => void;
    /** One option's content; `active` is the highlighted one. */
    option: Snippet<[T, boolean]>;
    /** Highlight the first item as the list opens, so Enter takes it. Off,
     * Enter is the caller's until the reader arrows into the list. */
    autoHighlight?: boolean;
    /** Tab takes the highlighted (or first) item before leaving the field. */
    tabPicks?: boolean;
    /** Shown under the field when the list is open but empty. */
    empty?: Snippet;
    listLabel?: string;
    listTestid?: string;
    optionTestid?: string;
    input?: HTMLInputElement | null;
  }

  let {
    id,
    items,
    key,
    value = $bindable(""),
    onpick,
    option,
    autoHighlight = false,
    tabPicks = false,
    empty,
    listLabel,
    listTestid,
    optionTestid,
    input = $bindable(null),
    class: className = "input input-sm w-full",
    disabled,
    onkeydown,
    oninput,
    onfocus,
    onblur,
    ...rest
  }: Props = $props();

  let open = $state(false);
  let highlighted = $state(-1);
  let list: HTMLElement | null = $state(null);

  const listId = $derived(`${id}-list`);
  const optionId = (i: number): string => `${listId}-${String(i)}`;
  const showList = $derived(open && !disabled && items.length > 0);

  $effect(() => {
    // A shorter list (more typed) can leave the highlight past its end.
    if (highlighted >= items.length) highlighted = autoHighlight ? 0 : -1;
    if (autoHighlight && highlighted < 0 && items.length > 0) highlighted = 0;
  });

  function close(): void {
    open = false;
    highlighted = -1;
  }

  function pick(item: T): void {
    close();
    onpick(item);
  }

  function move(step: number): void {
    open = true;
    const count = items.length;
    if (count === 0) return;
    highlighted =
      highlighted < 0
        ? step > 0
          ? 0
          : count - 1
        : (highlighted + step + count) % count;
    list
      ?.querySelector(`#${CSS.escape(optionId(highlighted))}`)
      ?.scrollIntoView({ block: "nearest" });
  }

  function handleKeydown(
    event: KeyboardEvent & { currentTarget: HTMLInputElement },
  ): void {
    const item = showList ? items[highlighted] : undefined;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      move(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key === "Enter" && item !== undefined) {
      event.preventDefault();
      pick(item);
      return;
    }
    if (event.key === "Tab" && tabPicks && showList) {
      const first = item ?? items[0];
      if (first !== undefined) pick(first);
    } else if (event.key === "Escape" && showList) {
      // The list closes; the dialog or pane around the field stays open.
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    onkeydown?.(event);
  }
</script>

<input
  {id}
  type="text"
  class={className}
  {disabled}
  role="combobox"
  aria-autocomplete="list"
  aria-expanded={showList}
  aria-controls={listId}
  aria-activedescendant={showList && highlighted >= 0
    ? optionId(highlighted)
    : undefined}
  autocomplete="off"
  bind:value
  bind:this={input}
  onkeydown={handleKeydown}
  oninput={(event) => {
    open = true;
    highlighted = autoHighlight ? 0 : -1;
    oninput?.(event);
  }}
  onfocus={(event) => {
    open = true;
    onfocus?.(event);
  }}
  onblur={(event) => {
    close();
    onblur?.(event);
  }}
  {...rest}
/>
<SuggestionPopup
  anchor={input}
  open={showList}
  bind:element={list}
  id={listId}
  role="listbox"
  aria-label={listLabel}
  class="combobox-list"
  data-testid={listTestid}
>
  {#each items as item, i (key(item))}
    <!-- mousedown keeps focus in the field, so it does not blur and close
         the list before the click lands. -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <li
      id={optionId(i)}
      role="option"
      aria-selected={highlighted === i}
      class="combobox-option"
      data-testid={optionTestid}
      onmouseenter={() => (highlighted = i)}
      onmousedown={(event) => event.preventDefault()}
      onclick={() => pick(item)}
    >
      {@render option(item, highlighted === i)}
    </li>
  {/each}
</SuggestionPopup>
{#if empty && open && !disabled && items.length === 0}
  {@render empty()}
{/if}
