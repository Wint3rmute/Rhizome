<script lang="ts">
  // Who may see a project, as one radio per visibility with what it means.
  // Shared by the New project dialog and the project's settings.
  import { VISIBILITIES } from "../account/sharing";
  import type { Visibility } from "../vfs/types";

  let {
    value,
    disabled = false,
    onchange,
  }: {
    value: Visibility | undefined;
    disabled?: boolean;
    onchange: (visibility: Visibility) => void;
  } = $props();

  // The dialog can open over the settings page: a shared name would make the
  // two one radio group.
  const name = $props.id();
</script>

<div class="space-y-2" role="radiogroup" aria-label="Visibility">
  {#each VISIBILITIES as option (option.visibility)}
    <label class="flex items-start gap-3 cursor-pointer">
      <input
        type="radio"
        class="radio radio-sm mt-0.5"
        {name}
        value={option.visibility}
        checked={value === option.visibility}
        {disabled}
        onchange={() => onchange(option.visibility)}
      />
      <span>
        <span class="font-semibold">{option.label}</span>
        <span class="block text-sm text-muted">
          {option.description}
        </span>
      </span>
    </label>
  {/each}
</div>
