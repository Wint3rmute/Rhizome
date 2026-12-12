<script lang="ts">
  // A checkbox with its label to the right, the whole row clickable. `size`
  // is sm (14px text) for forms and modals, xs (12px) for dense editors
  // such as the port rows. Other attributes (id, disabled, title, onchange,
  // data-testid) go to the <input>. The look is `.checkbox-field` in app.css.
  import type { HTMLInputAttributes } from "svelte/elements";

  let {
    checked = $bindable(false),
    label,
    size = "sm",
    class: className = "",
    ...rest
  }: {
    checked?: boolean;
    label: string;
    size?: "xs" | "sm";
    class?: string;
  } & Omit<
    HTMLInputAttributes,
    "class" | "type" | "checked" | "size"
  > = $props();
</script>

<label class="checkbox-field checkbox-field-{size} {className}">
  <input
    type="checkbox"
    class="checkbox checkbox-{size}"
    bind:checked
    {...rest}
  />
  <span>{label}</span>
</label>
