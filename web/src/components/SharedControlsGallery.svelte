<script lang="ts">
  // Storybook host for the small shared controls (IconButton, Tag,
  // StatusBadge, SegmentedControl): every size and tone side by side, so a change to their
  // app.css rules shows up in one screenshot.
  import IconButton from "./IconButton.svelte";
  import Tag from "./Tag.svelte";
  import StatusBadge from "./StatusBadge.svelte";
  import SegmentedControl from "./SegmentedControl.svelte";
  import { builtin } from "../iconHelper";

  let { onaction }: { onaction?: (name: string) => void } = $props();

  let tags = $state(["rf", "power", "telemetry"]);
  let mode = $state<"none" | "protocol" | "peer">("protocol");
</script>

<div class="flex flex-col gap-4 p-4 text-sm">
  <section class="flex items-center gap-2" aria-label="Icon buttons">
    <IconButton
      icon={builtin("pencil")}
      label="Rename"
      size="xs"
      onclick={() => onaction?.("rename-xs")}
    />
    <IconButton
      icon={builtin("pencil")}
      label="Rename"
      onclick={() => onaction?.("rename-sm")}
    />
    <IconButton
      icon={builtin("x")}
      label="Close"
      size="md"
      onclick={() => onaction?.("close")}
    />
    <IconButton
      icon={builtin("trash")}
      label="Delete"
      tone="danger"
      onclick={() => onaction?.("delete")}
    />
    <IconButton icon={builtin("trash")} label="Delete (disabled)" disabled />
  </section>

  <ul aria-label="Rows">
    <li class="group/row row-select flex items-center gap-2 px-2 py-0.5">
      <span class="flex-1">Row with hidden actions</span>
      <IconButton
        icon={builtin("trash")}
        label="Delete row"
        tone="danger"
        reveal="row"
        onclick={() => onaction?.("delete-row")}
      />
    </li>
    <li
      class="row-select flex items-center gap-2 px-2 py-0.5"
      aria-current="true"
    >
      Selected row
    </li>
  </ul>

  <section class="flex flex-wrap items-center gap-2" aria-label="Tags">
    {#each tags as tag (tag)}
      <Tag
        mono
        removeLabel={`Remove tag ${tag}`}
        onremove={() => (tags = tags.filter((t) => t !== tag))}
      >
        {tag}
      </Tag>
    {/each}
    <Tag size="xs" tone="quiet">leaf</Tag>
    <Tag tone="quiet">L2</Tag>
    <Tag size="md" tone="strong" mono>flight-controller</Tag>
  </section>

  <section class="flex flex-wrap items-center gap-2" aria-label="Statuses">
    <StatusBadge status="success">Passed</StatusBadge>
    <StatusBadge status="warning">Partial</StatusBadge>
    <StatusBadge status="error">Failed</StatusBadge>
    <StatusBadge status="neutral">None</StatusBadge>
    <StatusBadge status="success" quiet>3 complete</StatusBadge>
    <StatusBadge status="warning" quiet>1 partial</StatusBadge>
    <StatusBadge status="error" size="xs">unresolved</StatusBadge>
  </section>

  <section class="flex flex-wrap items-center gap-2" aria-label="Segmented">
    <SegmentedControl
      aria-label="Group by"
      options={[
        { value: "none", label: "Flat" },
        { value: "protocol", label: "Protocol" },
        { value: "peer", label: "Peer", disabled: true },
      ]}
      value={mode}
      onchange={(next) => (mode = next)}
    />
    <SegmentedControl
      size="md"
      aria-label="Group by (md)"
      options={[
        { value: "none", label: "Flat" },
        { value: "protocol", label: "Protocol" },
        { value: "peer", label: "Peer" },
      ]}
      value={mode}
      onchange={(next) => (mode = next)}
    />
  </section>
</div>
