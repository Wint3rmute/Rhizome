<script lang="ts">
  // The head of an inspector or detail pane: the kind as a mono eyebrow
  // (Connection, Definition, System, Protocol), then the entity's name as an
  // editable field. Enter or blur commits (`oncommit`), Escape reverts
  // (`oncancel`); `error` shows under the field. Names are model
  // identifiers, so the field is mono in their own case (DESIGN.md "The
  // Identifier Rule"). `badges` follow the name on its row; `children`
  // follow the error, for a full name or a note.
  import type { Snippet } from "svelte";
  import FieldError from "./FieldError.svelte";

  let {
    kind,
    name,
    label,
    title,
    disabled = false,
    error = null,
    level = 3,
    inputTestid,
    errorTestid,
    kindTestid,
    oncommit,
    oncancel,
    badges,
    children,
  }: {
    kind: string;
    name: string;
    /** The field's accessible name, e.g. "Connection name". */
    label: string;
    /** The field's tooltip, e.g. how to save. */
    title?: string;
    disabled?: boolean;
    error?: string | null;
    level?: 2 | 3 | 4;
    inputTestid?: string;
    errorTestid?: string;
    kindTestid?: string;
    oncommit: (input: HTMLInputElement) => void;
    oncancel: (input: HTMLInputElement) => void;
    badges?: Snippet;
    children?: Snippet;
  } = $props();

  const errorId = $props.id();
</script>

<div class="entity-header">
  <div class="entity-header-kind" data-testid={kindTestid}>{kind}</div>
  <svelte:element this={`h${level}`} class="flex items-center gap-2">
    {#key name}
      <input
        type="text"
        value={name}
        onchange={(e) => oncommit(e.currentTarget)}
        onkeydown={(e) => {
          if (e.key === "Enter") {
            // No keypress follows: a rename that opens a dialog would
            // otherwise hand this Enter to the dialog's focused button.
            e.preventDefault();
            e.currentTarget.blur();
          }
          if (e.key === "Escape") oncancel(e.currentTarget);
        }}
        {disabled}
        class={[
          "input input-sm entity-header-name min-w-0 flex-1",
          error !== null && "input-error",
        ]}
        aria-label={label}
        {title}
        aria-invalid={error !== null}
        aria-describedby={error !== null ? errorId : undefined}
        data-testid={inputTestid}
      />
    {/key}
    {@render badges?.()}
  </svelte:element>
  {#if error !== null}
    <FieldError id={errorId} data-testid={errorTestid}>{error}</FieldError>
  {/if}
  {@render children?.()}
</div>
