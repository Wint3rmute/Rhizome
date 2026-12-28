<script lang="ts">
  // The text of one note, as native SVG text (no foreignObject). Rust says
  // where every piece of it goes (`draw_note`), for this canvas and for
  // `rhizome render` alike, so nothing is measured or placed here. The pieces
  // are drawn at scale 1 and from (0, 0): the caller moves and scales them.
  import type { NoteColor, NoteDrawing } from "rhizome";

  let {
    drawing,
    ink,
    linksNeedModifier = false,
  }: {
    drawing: NoteDrawing;
    /** The colour of text that is not a link. */
    ink: string;
    /**
     * Where a plain click on the note already means "select / drag / edit"
     * (the modeling canvas), a link opens only on Ctrl/Cmd+click. Read-only
     * views open it on a plain click.
     */
    linksNeedModifier?: boolean;
  } = $props();

  // Rust names colours as `design/tokens.json` does, and so do the variables.
  const paint = (color: NoteColor): string =>
    color === "ink" ? ink : `var(--${color})`;

  // Links open in a new tab. The anchor is a real SVG <a>, so middle-click
  // and the browser's context menu work too; this only gates the click where
  // the canvas owns it, and keeps the click from reaching the diagram (node
  // navigation, deselection) underneath.
  function onLinkClick(event: MouseEvent, href: string): void {
    event.stopPropagation();
    if (!linksNeedModifier) return;
    event.preventDefault();
    // Opened by hand rather than left to the browser's own Ctrl/Cmd+click,
    // which some browsers (headless ones among them) skip, and which would
    // open a background tab where a plain click elsewhere opens a foreground
    // one.
    if (event.ctrlKey || event.metaKey) {
      window.open(href, "_blank", "noopener,noreferrer");
    }
  }
</script>

<g style="pointer-events: none">
  {#each drawing.grounds as { rect, radius, color }, i (i)}
    <rect {...rect} rx={radius} fill={paint(color)} />
  {/each}
  {#each drawing.texts as { stroke, color }, i (i)}
    {#if stroke}
      <rect {...stroke} fill={paint(color)} />
    {/if}
  {/each}
</g>

<!-- With `geometricPrecision` the letters are as wide as the font says at every
     zoom, which is what Rust reckons with. -->
<text
  text-rendering="geometricPrecision"
  style="pointer-events: none; user-select: none"
>
  {#each drawing.texts as { text, at, size, mono, bold, italic, color, href }, i (i)}
    {#snippet words()}
      <tspan
        x={at.x}
        y={at.y}
        font-family={mono ? "var(--font-mono)" : "var(--font-sans)"}
        font-size={size}
        font-weight={bold ? "bold" : undefined}
        font-style={italic ? "italic" : undefined}
        fill={paint(color)}
        xml:space="preserve"
      >
        {text}
      </tspan>
    {/snippet}
    {#if href !== undefined}
      <a
        data-testid="annotation-link"
        {href}
        target="_blank"
        rel="external noopener noreferrer"
        style:pointer-events="auto"
        style:cursor={linksNeedModifier ? undefined : "pointer"}
        onclick={(event) => {
          onLinkClick(event, href);
        }}
      >
        {#if linksNeedModifier}
          <title>{`${href} — Ctrl/Cmd+click to open`}</title>
        {/if}
        {@render words()}
      </a>
    {:else}
      {@render words()}
    {/if}
  {/each}
</text>
