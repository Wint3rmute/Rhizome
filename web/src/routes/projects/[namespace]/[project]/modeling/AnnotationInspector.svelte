<script lang="ts">
  import { onDestroy } from "svelte";
  import MarkdownEditor from "../../../../../components/editor/MarkdownEditor.svelte";
  import FieldLabel from "../../../../../components/FieldLabel.svelte";
  import type { Annotation } from "../../../../../rhizome_wasm_wrapper";
  import {
    MAX_ANNOTATION_SCALE,
    MIN_ANNOTATION_SCALE,
    normalizeAnnotationScale,
  } from "./geometry";

  // Inspector panel for a single selected view annotation: multi-line text
  // plus the font-scale number input. Text goes straight to the annotation
  // so the canvas re-renders live while typing; the page records one undo point per edit session via
  // `ontexteditstart` and persists on `ontextcommitted`.

  interface Props {
    annotation: Annotation;
    /** Fired once per text edit session, just before its first change. */
    ontexteditstart: () => void;
    /** Fired when text is committed (blur or Escape) so the diagram persists. */
    ontextcommitted: () => void;
    /** Fired once per scale edit session (first value-changing keystroke). */
    onscaleeditstart: () => void;
    /** Fired with the normalized scale for every value-changing keystroke. */
    onscalechange: (scale: number) => void;
    /** Fired when scale editing ends (blur) so the diagram persists. */
    onscalecommitted: () => void;
    /**
     * Freezes the text and the scale input.
     * Nothing in this panel navigates, so the whole panel goes inert.
     */
    readonly?: boolean;
  }

  let {
    annotation,
    ontexteditstart,
    ontextcommitted,
    onscaleeditstart,
    onscalechange,
    onscalecommitted,
    readonly = false,
  }: Props = $props();

  let editor = $state<MarkdownEditor | null>(null);
  let box = $state<HTMLElement | null>(null);
  // True once the current focus session recorded its undo point.
  let textArmed = false;

  /** Focus the text editor (double-click target). */
  export function focusText(): void {
    editor?.focus();
  }

  function handleTextInput(text: string): void {
    if (!textArmed) {
      textArmed = true;
      ontexteditstart();
    }
    annotation.text = text;
  }

  function commitText(): void {
    textArmed = false;
    ontextcommitted();
  }

  // Deselecting the note takes the editor away before its blur is told.
  onDestroy(() => {
    if (textArmed) commitText();
  });

  // Draft scale text while the number input is being edited (null when idle).
  // Display falls back to the annotation's scale, so external changes (e.g.
  // the canvas corner-drag handle) show up immediately when not editing.
  // Valid keystrokes propagate live (canvas updates per keypress); the draft
  // keeps showing exactly what was typed until blur canonicalizes it.
  let scaleDraft: string | null = $state(null);
  const displayScale = $derived(scaleDraft ?? String(annotation.scale ?? 1));
  // True once the current focus session recorded its undo point.
  let scaleArmed = false;

  function handleScaleFocus(): void {
    scaleArmed = false;
  }

  function handleScaleInput(e: Event): void {
    const raw = (e.target as HTMLInputElement).value;
    scaleDraft = raw;
    if (raw.trim() === "") return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const next = normalizeAnnotationScale(parsed);
    if (next === (annotation.scale ?? 1)) return;
    if (!scaleArmed) {
      scaleArmed = true;
      onscaleeditstart();
    }
    onscalechange(next);
  }

  function handleScaleBlur(): void {
    scaleDraft = null;
    onscalecommitted();
  }
</script>

<!-- A fieldset (not a div) for the root: `disabled` freezes every control
     at once. Borders, padding, and the fieldset's
     minimum content width are zeroed so it lays out exactly like the div
     it replaces. -->
<fieldset
  disabled={readonly}
  class="space-y-4 text-sm border-0 p-0 m-0 min-w-0"
  data-testid="annotation-inspector"
>
  <div>
    <div class="text-[11px] text-base-content/50 font-mono">Annotation</div>
    <p class="text-xs text-base-content/50 mt-1">
      Free-standing canvas note (Markdown supported).
    </p>
  </div>

  <div class="form-control">
    <span class="label label-text py-1 text-xs font-semibold text-muted">
      Text
    </span>
    <div bind:this={box} class="note-text" data-testid="annotation-text-input">
      {#key annotation}
        <MarkdownEditor
          bind:this={editor}
          value={annotation.text}
          label="Note text"
          placeholder="Write a note…"
          disabled={readonly}
          oninput={handleTextInput}
          onblur={commitText}
          onkeydown={(event) => {
            const focused = document.activeElement;
            if (event.key !== "Escape" || !box?.contains(focused)) return;
            if (focused instanceof HTMLElement) focused.blur();
          }}
        />
      {/key}
    </div>
  </div>

  <div class="form-control">
    <FieldLabel for="annotation-scale-input">Scale</FieldLabel>
    <input
      id="annotation-scale-input"
      type="number"
      min={MIN_ANNOTATION_SCALE}
      max={MAX_ANNOTATION_SCALE}
      step="0.25"
      value={displayScale}
      onfocus={handleScaleFocus}
      oninput={handleScaleInput}
      onblur={handleScaleBlur}
      class="input input-sm w-full"
      data-testid="annotation-scale-input"
    />
  </div>
</fieldset>

<style>
  /* The canvas starts a new line where the source does. */
  .note-text :global([data-soft-break])::after {
    content: "\A";
    white-space: pre;
  }
</style>
