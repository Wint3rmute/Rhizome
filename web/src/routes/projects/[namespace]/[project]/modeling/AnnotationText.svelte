<script lang="ts">
  // One annotation's Markdown text as SVG <text>/<tspan> runs (pure SVG, no
  // foreignObject). DiagramCanvas is the only caller, so the modeling page,
  // static, embed, and book views cannot drift apart.
  import { note_lines } from "rhizome";
  import { textRunBox } from "./textRunBox";

  let {
    text,
    x,
    y,
    scale = 1,
    fill = "var(--color-base-content)",
    pointerEventsNone = true,
    linksNeedModifier = false,
  }: {
    text: string;
    x: number;
    y: number;
    scale?: number;
    fill?: string;
    pointerEventsNone?: boolean;
    /**
     * Where a plain click on the note already means "select / drag / edit"
     * (the modeling canvas), a link opens only on Ctrl/Cmd+click. Read-only
     * views open it on a plain click.
     */
    linksNeedModifier?: boolean;
  } = $props();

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

  const lines = $derived(note_lines(text));

  // Inline-code markers, drawn as their own <rect>s because SVG text has no
  // background box. Boxes are measured from the rendered tspans' glyphs
  // (textRunBox; not getBBox, which WebKit answers with the whole <text>), so
  // they hug whatever font/scale is active — the SVG half of `.inline-code`
  // (app.css). `fill` comes from the same custom property the HTML renderer
  // uses. Padding/radius scale with the annotation so the marker stays put.
  const CODE_PAD_X = 3;
  const CODE_PAD_Y = 2;
  const CODE_RADIUS = 4;

  interface CodeBox {
    x: number;
    y: number;
    width: number;
    height: number;
    rx: number;
  }

  let codeBoxes = $state<Record<string, CodeBox>>({});
  let textEl = $state<SVGTextElement>();

  $effect(() => {
    const el = textEl;
    if (el === undefined) return;
    const next: Record<string, CodeBox> = {};
    for (const [li, line] of lines.entries()) {
      // A block of code stays plain, as in the HTML renderer.
      if (line.codeBlock) continue;
      for (const [ri, run] of line.runs.entries()) {
        if (!run.marks.includes("code")) continue;
        const target = el.querySelector<SVGTextContentElement>(
          `[data-code="${li}-${ri}"]`,
        );
        if (target === null) continue;
        const box = textRunBox(target);
        if (box === null) continue;
        const padX = CODE_PAD_X * scale;
        const padY = CODE_PAD_Y * scale;
        next[`${li}-${ri}`] = {
          x: box.x - padX,
          y: box.y - padY,
          width: box.width + 2 * padX,
          height: box.height + 2 * padY,
          rx: CODE_RADIUS * scale,
        };
      }
    }
    codeBoxes = next;
  });
</script>

{#each Object.entries(codeBoxes) as [key, box] (key)}
  <rect
    x={box.x}
    y={box.y}
    width={box.width}
    height={box.height}
    rx={box.rx}
    fill="var(--inline-code-bg)"
    style="pointer-events: none"
  />
{/each}

<text
  bind:this={textEl}
  {fill}
  text-anchor="start"
  style={pointerEventsNone
    ? "pointer-events: none; user-select: none"
    : "user-select: none"}
>
  {#each lines as { runs, start, font, codeBlock }, li (li)}
    <tspan
      x={x + start.x * scale}
      y={y + start.y * scale}
      font-size={font * scale}
    >
      {#if runs.length === 0}
        &nbsp;
      {:else}
        {#each runs as { text: words, marks, href }, ri (ri)}
          {#snippet run()}
            <tspan
              data-code={marks.includes("code") && !codeBlock
                ? `${li}-${ri}`
                : undefined}
              font-weight={marks.includes("bold") ? "bold" : undefined}
              font-style={marks.includes("italic") ? "italic" : undefined}
              text-decoration={marks.includes("strike")
                ? "line-through"
                : marks.includes("link")
                  ? "underline"
                  : undefined}
              font-family={marks.includes("code") ? "monospace" : undefined}
              fill={marks.includes("link") ? "var(--color-primary)" : undefined}
            >
              {words}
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
              {@render run()}
            </a>
          {:else}
            {@render run()}
          {/if}
        {/each}
      {/if}
    </tspan>
  {/each}
</text>
