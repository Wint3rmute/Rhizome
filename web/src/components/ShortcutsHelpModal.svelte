<script lang="ts">
  // The keyboard shortcuts help page: every entry of the shortcut registry
  // (src/shortcuts/registry.ts), grouped by where it works. Generated, not
  // written: a shortcut added to the registry shows up here by itself, with
  // its aliases and the selection it needs.
  //
  // Built as a sibling of the Ctrl/Cmd-K palette (CommandPalette.svelte)
  // rather than on the shared Modal: the same full-bleed scrim, square box,
  // mono header strip, mono group labels, 13px rows and footer hints, so the
  // two keyboard surfaces read as one family. Two balanced columns keep the
  // whole list on screen at a laptop height without scrolling.
  import {
    SCOPES,
    SHORTCUTS,
    formatChord,
    isApplePlatform,
    shortcutHint,
    type Shortcut,
  } from "../shortcuts/registry";

  interface Props {
    open: boolean;
    onclose: () => void;
    /** Which platform's modifiers to print; defaults to this browser's. */
    userAgent?: string;
  }

  let {
    open,
    onclose,
    userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
  }: Props = $props();

  let apple = $derived(isApplePlatform(userAgent));

  interface Block {
    label: string;
    shortcuts: Shortcut[];
  }

  // One block per scope, or per section within a scope (Modeling is split so
  // the columns balance); a block never breaks across the two columns.
  const ALL: readonly Shortcut[] = SHORTCUTS;
  const blocks: Block[] = SCOPES.flatMap(({ scope, label }) => {
    const inScope = ALL.filter((s) => s.scope === scope);
    const sections = [...new Set(inScope.map((s) => s.section))];
    return sections.map((section) => ({
      label: section === undefined ? label : `${label} · ${section}`,
      shortcuts: inScope.filter((s) => s.section === section),
    }));
  }).filter((block) => block.shortcuts.length > 0);

  let box = $state<HTMLElement | undefined>(undefined);

  // Focus moves into the dialog so screen readers land in it and Escape is
  // caught wherever the user was; it returns to the page when it closes.
  $effect(() => {
    if (open) box?.focus();
  });

  function handleWindowKeyDown(event: KeyboardEvent): void {
    if (!open || event.key !== "Escape") return;
    event.preventDefault();
    onclose();
  }
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

{#if open}
  <div
    class="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[8vh] cursor-pointer bg-scrim"
    role="dialog"
    aria-modal="true"
    aria-labelledby="shortcuts-help-title"
    data-testid="shortcuts-help"
    tabindex="-1"
    onclick={(event) => {
      if (event.target === event.currentTarget) onclose();
    }}
    onkeydown={() => {}}
  >
    <div
      bind:this={box}
      tabindex="-1"
      class="w-full max-w-[920px] max-h-[84vh] bg-base-100 border border-line shadow-(--shadow-overlay) flex flex-col overflow-hidden cursor-default outline-none"
      data-testid="shortcuts-help-box"
    >
      <div
        class="flex items-center gap-2 px-4 py-2 border-b border-line font-mono text-[11px] leading-[14px] font-medium text-muted"
      >
        <h2 id="shortcuts-help-title" class="truncate">Keyboard shortcuts</h2>
        <span class="ml-auto tabular-nums">{ALL.length} shortcuts</span>
      </div>

      <div class="flex-1 overflow-y-auto p-1">
        <div class="columns-1 md:columns-2 gap-x-1">
          {#each blocks as block (block.label)}
            <section
              class="break-inside-avoid pb-1"
              aria-label={block.label}
              data-block={block.label}
            >
              <h3
                class="px-2.5 pt-2.5 pb-1 font-mono text-[11px] leading-[14px] font-medium text-muted"
              >
                {block.label}
              </h3>
              <ul class="text-[13px]">
                {#each block.shortcuts as shortcut (shortcut.id)}
                  <li
                    class="flex min-h-6 items-center gap-3 px-2.5"
                    data-shortcut={shortcut.id}
                  >
                    <span class="min-w-0">
                      {shortcut.label}
                      {#if shortcut.when}
                        <span class="text-muted">{shortcut.when.label}</span>
                      {/if}
                    </span>
                    <span
                      class="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-muted"
                    >
                      {#each shortcut.chords as chord, i (i)}
                        {#if i > 0}<span>or</span>{/if}
                        {#if chord.hold}<span>hold</span>{/if}
                        <kbd class="kbd kbd-xs font-mono text-base-content">
                          {formatChord(chord, apple)}
                        </kbd>
                      {/each}
                    </span>
                  </li>
                {/each}
              </ul>
            </section>
          {/each}
        </div>
      </div>

      <div
        class="flex items-center gap-3 border-t border-base-300 px-4 py-1.5 text-[11px] text-base-content/40"
      >
        <span>esc close</span>
        <span class="ml-auto font-mono">
          {shortcutHint("help.open", userAgent)} opens this anywhere
        </span>
      </div>
    </div>
  </div>
{/if}
