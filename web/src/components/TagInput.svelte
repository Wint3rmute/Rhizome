<script lang="ts">
  // Tag list edited as chips: type a tag and press Space, Comma or Enter (or
  // leave the field) to add it; a chip's ✕, or Backspace in the empty field,
  // removes one. Every change reports the whole new list through `onchange`.
  // The caller renders the label and points it at `id`.
  import Combobox from "./Combobox.svelte";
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

  let suggestions = $derived(
    knownTags.filter(
      (t) =>
        !current.includes(t) &&
        t.toLowerCase().includes(draft.trim().toLowerCase()),
    ),
  );

  function change(next: string[]): void {
    current = next;
    onchange(next);
  }

  function commit(): void {
    const next = addTags(current, draft);
    draft = "";
    if (next.length !== current.length) change(next);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === " " || event.key === "," || event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && draft === "") {
      const last = current[current.length - 1];
      if (last !== undefined) change(removeTag(current, last));
    }
  }
</script>

<div class="flex flex-col gap-1" data-testid="tag-input">
  {#if current.length > 0}
    <div class="flex flex-wrap gap-1 items-center">
      {#each current as tag (tag)}
        <Tag
          mono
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
  <Combobox
    {id}
    items={suggestions}
    key={(tag) => tag}
    bind:value={draft}
    {placeholder}
    {disabled}
    listTestid="tag-suggestions"
    onpick={(tag) => {
      draft = "";
      change(addTags(current, tag));
    }}
    {onkeydown}
    onblur={commit}
  >
    {#snippet option(tag)}{tag}{/snippet}
  </Combobox>
</div>
