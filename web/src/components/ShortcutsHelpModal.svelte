<script lang="ts">
  // The keyboard shortcuts help page: every entry of the shortcut registry
  // (src/shortcuts/registry.ts), grouped by where it works. Generated, not
  // written: a shortcut added to the registry shows up here by itself, with
  // its aliases and the selection it needs.
  import Modal from "./Modal.svelte";
  import {
    SCOPES,
    SHORTCUTS,
    formatChord,
    isApplePlatform,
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

  const groups: { label: string; shortcuts: Shortcut[] }[] = SCOPES.map(
    ({ scope, label }) => ({
      label,
      shortcuts: SHORTCUTS.filter((s) => s.scope === scope),
    }),
  ).filter((group) => group.shortcuts.length > 0);
</script>

<Modal
  {open}
  {onclose}
  title="Keyboard shortcuts"
  testid="shortcuts-help"
  width="2xl"
>
  <div class="overflow-y-auto -mx-6 px-6 pt-2">
    {#each groups as group (group.label)}
      <section aria-labelledby="shortcuts-{group.label}">
        <h4
          id="shortcuts-{group.label}"
          class="mt-4 mb-1 text-xs font-semibold uppercase tracking-wide text-base-content/60"
        >
          {group.label}
        </h4>
        <table class="table table-sm">
          <tbody>
            {#each group.shortcuts as shortcut (shortcut.id)}
              <tr data-shortcut={shortcut.id}>
                <td class="pl-0">
                  {shortcut.label}
                  {#if shortcut.when}
                    <span class="text-base-content/60">
                      {shortcut.when.label}
                    </span>
                  {/if}
                </td>
                <td class="pr-0 text-right whitespace-nowrap">
                  {#each shortcut.chords as chord, i (i)}
                    {#if i > 0}
                      <span class="mx-1 text-xs text-base-content/60">or</span>
                    {/if}
                    {#if chord.hold}
                      <span class="mr-1 text-xs text-base-content/60">
                        hold
                      </span>
                    {/if}
                    <kbd class="kbd kbd-sm">{formatChord(chord, apple)}</kbd>
                  {/each}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>
    {/each}
  </div>
</Modal>
