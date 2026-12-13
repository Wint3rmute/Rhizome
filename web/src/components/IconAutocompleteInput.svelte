<script lang="ts">
  import FieldLabel from "./FieldLabel.svelte";
  import FieldError from "./FieldError.svelte";
  const closeIcon = builtin("x");
  import Icon from "./Icon.svelte";
  import IconButton from "./IconButton.svelte";
  import Combobox from "./Combobox.svelte";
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

  let suggestions = $derived(searchIcons(value, 10));
  // An unknown name draws the `package` placeholder on the diagram; the
  // field says so rather than silently showing nothing.
  let resolved = $derived(resolveModelIcon(value));
  let activeIcon = $derived(resolved?.icon ?? null);
  let unknown = $derived(resolved !== null && !resolved.known);

  function select(iconName: string): void {
    value = iconName;
    onchange?.(iconName);
  }
</script>

<div
  class="form-control relative w-full"
  data-testid="icon-autocomplete-wrapper"
>
  {#if label}
    <FieldLabel for={id}>{label}</FieldLabel>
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
      <Combobox
        {id}
        items={suggestions}
        key={(s) => s.name}
        bind:value
        autoHighlight
        tabPicks
        listTestid="icon-suggestions-list"
        onpick={(s) => select(s.name)}
        oninput={(e) => onchange?.(e.currentTarget.value.trim())}
        class="input input-sm w-full font-mono text-xs pr-7 {unknown
          ? 'input-error'
          : ''}"
        aria-invalid={unknown ? true : undefined}
        aria-describedby={unknown ? `${id}-unknown` : undefined}
        {placeholder}
      >
        {#snippet option({ name, icon })}
          <Icon {icon} class="w-3.5 h-3.5 shrink-0" />
          <span class="flex-1 truncate font-mono text-xs">{name}</span>
        {/snippet}
      </Combobox>

      {#if value}
        <IconButton
          icon={closeIcon}
          label="Clear icon"
          class="absolute right-1"
          onclick={() => select("")}
        />
      {/if}
    </div>
  </div>
  {#if unknown}
    <FieldError id="{id}-unknown" role="status" data-testid="icon-unknown-hint">
      Unknown Lucide icon: the diagram draws it as <code class="inline-code">
        package
      </code>.
    </FieldError>
  {/if}
</div>
