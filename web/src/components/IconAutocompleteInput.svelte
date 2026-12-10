<script lang="ts">
  const closeIcon = builtin("x");
  import Icon from "./Icon.svelte";
  import SuggestionPopup from "./SuggestionPopup.svelte";
  import { resolveModelIcon, searchIcons, builtin } from "../iconHelper";

  interface Props {
    value?: string;
    placeholder?: string;
    label?: string;
    id?: string;
    onchange?: (value: string) => void;
  }

  let {
    value = $bindable(""),
    placeholder = "e.g. microchip, server, database, wifi",
    label = "Icon (Lucide)",
    id = "icon-autocomplete-input",
    onchange,
  }: Props = $props();

  let isOpen = $state(false);
  let highlightedIndex = $state(-1);
  let listElement: HTMLElement | null = $state(null);
  let inputElement: HTMLInputElement | null = $state(null);

  let suggestions = $derived(isOpen ? searchIcons(value, 10) : []);
  // An unknown name draws the `package` placeholder on the diagram; the
  // field says so rather than silently showing nothing.
  let resolved = $derived(resolveModelIcon(value));
  let activeIcon = $derived(resolved?.icon ?? null);
  let unknown = $derived(resolved !== null && !resolved.known);

  $effect(() => {
    // Reset highlighted index when suggestions change
    if (suggestions.length > 0) {
      if (highlightedIndex >= suggestions.length) {
        highlightedIndex = 0;
      }
    } else {
      highlightedIndex = -1;
    }
  });

  function handleSelect(iconName: string) {
    value = iconName;
    isOpen = false;
    highlightedIndex = -1;
    onchange?.(iconName);
  }

  function handleInput(e: Event) {
    const inputVal = (e.target as HTMLInputElement).value;
    value = inputVal;
    isOpen = true;
    highlightedIndex = 0;
    onchange?.(inputVal.trim());
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (!isOpen || suggestions.length === 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        isOpen = true;
        highlightedIndex = 0;
        e.preventDefault();
      }
      return;
    }

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        highlightedIndex = (highlightedIndex + 1) % suggestions.length;
        scrollToHighlighted();
        break;
      case "ArrowUp":
        e.preventDefault();
        highlightedIndex =
          (highlightedIndex - 1 + suggestions.length) % suggestions.length;
        scrollToHighlighted();
        break;
      case "Enter":
        if (highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
          const suggestion = suggestions[highlightedIndex];
          if (suggestion) {
            e.preventDefault();
            handleSelect(suggestion.name);
          }
        }
        break;
      case "Tab":
        if (highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
          const suggestion = suggestions[highlightedIndex];
          if (suggestion) {
            handleSelect(suggestion.name);
          }
        } else if (suggestions.length > 0) {
          const first = suggestions[0];
          if (first) {
            handleSelect(first.name);
          }
        }
        break;
      case "Escape":
        e.preventDefault();
        isOpen = false;
        highlightedIndex = -1;
        break;
    }
  }

  function scrollToHighlighted() {
    if (!listElement) return;
    const items = listElement.querySelectorAll("li");
    if (highlightedIndex >= 0 && highlightedIndex < items.length) {
      items[highlightedIndex]?.scrollIntoView({ block: "nearest" });
    }
  }

  function handleBlur() {
    // Delay closing so click on suggestion item registers first
    setTimeout(() => {
      isOpen = false;
      highlightedIndex = -1;
    }, 180);
  }
</script>

<div
  class="form-control relative w-full"
  data-testid="icon-autocomplete-wrapper"
>
  {#if label}
    <label class="label py-1" for={id}>
      <span class="label-text text-xs font-semibold text-base-content/70">
        {label}
      </span>
    </label>
  {/if}

  <div class="flex items-center gap-2">
    <!-- Icon Placeholder Box on the left (fixed size, never shifts the textbox) -->
    <div
      class="w-8 h-8 shrink-0 border flex items-center justify-center transition-colors {activeIcon
        ? 'bg-base-100 border-line-strong text-base-content'
        : 'bg-base-100 border-line text-muted'}"
      title={unknown
        ? `Unknown icon: ${value}`
        : activeIcon
          ? `Icon: ${value}`
          : "No icon selected"}
      data-testid="icon-placeholder-box"
    >
      {#if activeIcon}
        <Icon icon={activeIcon} class="w-4 h-4" />
      {:else}
        <span class="text-[10px] select-none opacity-40 font-mono">∅</span>
      {/if}
    </div>

    <!-- Input and dropdown container -->
    <div class="relative flex-1 flex items-center">
      <input
        {id}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen && suggestions.length > 0}
        aria-controls="{id}-listbox"
        aria-activedescendant={highlightedIndex >= 0
          ? `${id}-option-${highlightedIndex}`
          : undefined}
        bind:value
        bind:this={inputElement}
        oninput={handleInput}
        onkeydown={handleKeyDown}
        onfocus={() => {
          isOpen = true;
          if (suggestions.length > 0) highlightedIndex = 0;
        }}
        onblur={handleBlur}
        class="input input-sm w-full font-mono text-xs pr-7"
        class:input-error={unknown}
        aria-invalid={unknown ? true : undefined}
        aria-describedby={unknown ? `${id}-unknown` : undefined}
        {placeholder}
        autocomplete="off"
      />

      {#if value}
        <button
          type="button"
          class="btn btn-xs btn-ghost btn-circle absolute right-1 text-base-content/40 hover:text-base-content"
          onclick={() => handleSelect("")}
          title="Clear icon"
        >
          <Icon icon={closeIcon} class="h-3.5 w-3.5" />
        </button>
      {/if}

      <SuggestionPopup
        anchor={inputElement}
        open={isOpen && suggestions.length > 0}
        bind:element={listElement}
        id="{id}-listbox"
        role="listbox"
        class="overflow-y-auto bg-base-200 p-1 shadow-(--shadow-overlay) border border-base-300 space-y-0.5 text-xs font-mono"
        data-testid="icon-suggestions-list"
      >
        {#each suggestions as { name, icon }, i (name)}
          <li
            id="{id}-option-{i}"
            role="option"
            aria-selected={highlightedIndex === i}
          >
            <button
              type="button"
              tabindex="-1"
              class="flex items-center gap-2.5 w-full px-2.5 py-1.5 text-left transition-colors {highlightedIndex ===
              i
                ? 'bg-electric text-on-electric'
                : 'hover:bg-sunken text-base-content'}"
              onmouseenter={() => (highlightedIndex = i)}
              onmousedown={() => handleSelect(name)}
            >
              <Icon {icon} class="w-3.5 h-3.5 shrink-0" />
              <span class="flex-1 truncate">{name}</span>
            </button>
          </li>
        {/each}
      </SuggestionPopup>
    </div>
  </div>
  {#if unknown}
    <p
      id="{id}-unknown"
      class="mt-1 text-xs text-error-ink"
      data-testid="icon-unknown-hint"
    >
      Unknown Lucide icon: the diagram draws it as <code class="inline-code">
        package
      </code>.
    </p>
  {/if}
</div>
