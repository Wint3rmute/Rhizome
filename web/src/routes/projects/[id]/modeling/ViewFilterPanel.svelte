<script lang="ts">
  import TagInput from "../../../../components/TagInput.svelte";
  import type { MissingComponent } from "./viewFilter";

  interface Props {
    /** The open view's `filter.include_tags`. */
    includeTags: string[];
    /** Every tag used in the model, offered as completions. */
    knownTags?: string[];
    /** Tagged components the filter requires but the canvas does not show. */
    missing?: MissingComponent[];
    readonly?: boolean;
    onchange: (tags: string[]) => void;
  }

  let {
    includeTags,
    knownTags = [],
    missing = [],
    readonly = false,
    onchange,
  }: Props = $props();
</script>

<section data-testid="view-filters" aria-label="Filters">
  <h3
    class="font-semibold text-sm mb-1 text-base-content/70 uppercase tracking-wide"
  >
    Filters
  </h3>
  <fieldset disabled={readonly} class="fieldset p-0">
    <div class="flex items-center gap-1">
      <label class="fieldset-label text-xs" for="view-filter-tag-input">
        Include tags
      </label>
      <!-- `tooltip-bottom`: the inspector column scrolls (`overflow-y: auto`
           clips horizontal overflow too), so a `tooltip-right` bubble is cut
           off at the pane edge. Below the badge the bubble stays inside the
           pane, wrapped to `.filter-help` width (see app.css). -->
      <span
        class="tooltip tooltip-bottom filter-help"
        data-tip="Components tagged with any of these must be shown in this view."
        data-testid="filter-include-tags-help"
      >
        <!-- A button so the tooltip also opens from the keyboard. -->
        <button
          type="button"
          class="badge badge-ghost badge-xs cursor-help"
          aria-label="Components tagged with any of these must be shown in this view."
        >
          ?
        </button>
      </span>
    </div>
    <TagInput
      id="view-filter-tag-input"
      tags={includeTags}
      {knownTags}
      disabled={readonly}
      {onchange}
    />
  </fieldset>

  {#if includeTags.length > 0}
    {#if missing.length === 0}
      <p class="text-xs text-success-ink mt-2" data-testid="filter-complete">
        Every matching component is shown.
      </p>
    {:else}
      <div
        role="status"
        class="alert alert-warning alert-soft mt-2 p-2 text-xs"
        data-testid="filter-missing"
      >
        <!-- One child, so the alert's grid never puts the list beside the
             heading, whatever the viewport width. -->
        <div>
          <p>
            {missing.length} matching component{missing.length === 1 ? "" : "s"}
            not shown (W023):
          </p>
          <ul class="list-disc ms-4">
            {#each missing as item (item.key)}
              <li title={item.key}>
                {item.label}
                <span class="text-base-content/60">
                  ({item.matchedTags.join(", ")})
                </span>
              </li>
            {/each}
          </ul>
        </div>
      </div>
    {/if}
  {/if}
</section>
