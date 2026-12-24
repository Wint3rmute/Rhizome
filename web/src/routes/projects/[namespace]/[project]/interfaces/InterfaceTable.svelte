<script lang="ts">
  // The ICD table: one row per outward-facing interface of the scope. A row
  // expands in place to its wiring, its warnings and the messages of its
  // protocol, so nothing here sends the reader to another page.
  import Tag from "../../../../../components/Tag.svelte";
  import { SvelteSet } from "svelte/reactivity";
  import type { ResolvedPathname } from "$app/types";
  import {
    codeLocationQuery,
    diagnosticLocation,
  } from "../../../../../components/diagnosticLocation";
  import DiagnosticRow from "../../../../../components/DiagnosticRow.svelte";
  import Icon from "../../../../../components/Icon.svelte";
  import { ICON_STROKE_EMPHASIS, builtin } from "../../../../../iconHelper";
  import {
    isUnspecified,
    relativeKey,
    type IfaceProtocol,
    type InterfaceRow,
    type RowGroup,
    type RowWarning,
  } from "./interfaces";

  interface Props {
    groups: readonly RowGroup[];
    /** Key of the component the table is rooted at. */
    scope: string;
    protocols: ReadonlyMap<string, IfaceProtocol>;
    /** The project's Code page: a warning's `file:line` links there. */
    codeHref?: ResolvedPathname | null;
    /** DOM id of the chapter of each component on the page, by key: a peer
     * with a chapter of its own links to it. */
    anchors?: ReadonlyMap<string, string>;
  }

  let {
    groups,
    scope,
    protocols,
    codeHref = null,
    anchors = new Map(),
  }: Props = $props();

  // The location a warning stems from, in the diagnostics bar's format: the
  // `file:line` label, linking to the Code page when there is one.
  function warningLocation(warning: RowWarning) {
    const location = diagnosticLocation(warning.location ?? {});
    if (location === null) return null;
    return {
      label: location.label,
      href:
        codeHref === null
          ? null
          : (`${codeHref}${codeLocationQuery(location)}` as ResolvedPathname),
    };
  }

  const open = new SvelteSet<string>();

  function rowId(group: RowGroup, row: InterfaceRow): string {
    return `${group.key}\u0000${row.id}`;
  }

  // An id the DOM accepts: the group and port names are model identifiers.
  function domId(id: string): string {
    return `detail-${id.replace(/[^A-Za-z0-9_-]/g, "_")}`;
  }

  // A click on a control inside the row belongs to that control, and a drag
  // that selected text (to copy a port name) is not a request to expand.
  function rowClickIgnored(event: MouseEvent): boolean {
    const target = event.target;
    if (target instanceof Element && target.closest("button, a") !== null) {
      return true;
    }
    return (window.getSelection()?.toString() ?? "") !== "";
  }

  function toggle(id: string): void {
    if (open.has(id)) open.delete(id);
    else open.add(id);
  }

  function peerLabel(key: string, port: string): string {
    return `${relativeKey(scope, key)}/${port}`;
  }
</script>

<div class="overflow-x-auto">
  <table
    class="table table-sm w-full min-w-[1000px] table-fixed"
    data-testid="interface-table"
  >
    <colgroup>
      <col style="width: 36px" />
      <col style="width: 20%" />
      <col style="width: 11%" />
      <col style="width: 9%" />
      <col style="width: 18%" />
      <col style="width: 96px" />
      <col />
      <col style="width: 168px" />
    </colgroup>
    <thead>
      <tr>
        <th class="w-9"><span class="sr-only">Details</span></th>
        <th>Interface</th>
        <th>Protocol</th>
        <th>Role</th>
        <th>Connected to</th>
        <th>Required</th>
        <th>Tags</th>
        <th>Warnings</th>
      </tr>
    </thead>
    {#each groups as group (group.key)}
      <tbody>
        {#if group.title !== null}
          <tr class="group-row" data-testid="interface-group">
            <th colspan="8" scope="rowgroup">
              <span class="font-mono">{group.title}</span>
              <span class="ml-2 text-muted">{group.rows.length}</span>
            </th>
          </tr>
        {/if}
        {#each group.rows as row (row.id)}
          {const id = $derived(rowId(group, row))}
          {const expanded = $derived(open.has(id))}
          <!-- The whole row opens the details. The chevron button stays the
               keyboard route, and the badge and links keep their own clicks. -->
          <tr
            class={["interface-row", expanded && "expanded"]}
            data-testid="interface-row"
            data-port={row.port}
            onclick={(event) => {
              if (rowClickIgnored(event)) return;
              toggle(id);
            }}
          >
            <td class="expander-cell p-0">
              <button
                type="button"
                class="expander"
                aria-expanded={expanded}
                aria-controls={domId(id)}
                aria-label={`${expanded ? "Hide" : "Show"} details of ${row.port}`}
                title={expanded ? "Hide details" : "Show details"}
                onclick={() => toggle(id)}
              >
                <Icon
                  icon={builtin(expanded ? "chevron-down" : "chevron-right")}
                  class="h-4 w-4"
                  strokeWidth={ICON_STROKE_EMPHASIS}
                />
              </button>
            </td>
            <td>
              <div class="font-mono text-[13px]">{row.port}</div>
              {#if row.fullName !== ""}
                <div class="text-muted">{row.fullName}</div>
              {/if}
            </td>
            <td class="font-mono text-[13px]">
              {#if isUnspecified(row)}
                <span
                  class="unspecified font-sans whitespace-nowrap"
                  data-testid="protocol-unspecified"
                >
                  Not specified
                </span>
              {:else}
                {row.protocol === "" ? "—" : row.protocol}
              {/if}
            </td>
            <td class="font-mono text-[13px]">{row.role}</td>
            <td>
              {#if row.status === "contract"}
                <span class="text-muted">Definition: nothing wired</span>
              {:else if row.peers.length === 0}
                <span class="text-muted">Not connected</span>
              {:else}
                <ul class="flex flex-col gap-0.5">
                  {#each row.peers as peer (peer.connection)}
                    <li class="font-mono text-[13px]">
                      {#if anchors.has(peer.key)}
                        <a
                          class="link link-hover"
                          href="#{anchors.get(peer.key)}"
                          title="Jump to {peer.key}"
                          data-testid="peer-link"
                        >
                          {peerLabel(peer.key, peer.port)}
                        </a>
                      {:else}
                        {peerLabel(peer.key, peer.port)}
                      {/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            </td>
            <td class={[!row.required && "text-muted"]}>
              {row.required ? "Required" : "Optional"}
            </td>
            <td>
              <div class="flex flex-wrap gap-1">
                {#each row.tags as tag (tag)}
                  <Tag>{tag}</Tag>
                {/each}
              </div>
            </td>
            <td>
              {#each row.warnings as warning (warning.code + warning.text)}
                <button
                  type="button"
                  class="badge badge-sm badge-warning cursor-pointer"
                  aria-expanded={expanded}
                  aria-controls={domId(id)}
                  title={warning.text}
                  data-testid="interface-warning"
                  onclick={() => toggle(id)}
                >
                  <Icon
                    icon={builtin("triangle-exclamation-point")}
                    class="h-3 w-3"
                    strokeWidth={ICON_STROKE_EMPHASIS}
                  />
                  {warning.code}
                </button>
              {/each}
            </td>
          </tr>
          {#if expanded}
            <tr class="detail-row" data-testid="interface-detail">
              <td></td>
              <td colspan="7" id={domId(id)}>
                {@render detail(row)}
              </td>
            </tr>
          {/if}
        {/each}
      </tbody>
    {/each}
  </table>
</div>

{#snippet detail(row: InterfaceRow)}
  {const protocol = $derived(protocols.get(row.protocol))}
  {#if row.warnings.length > 0}
    <div class="mt-2 flex flex-col gap-2" data-testid="interface-warnings">
      {#each row.warnings as warning (warning.code + warning.text)}
        <div class="warning-panel">
          <ul>
            <DiagnosticRow
              diagnostic={{ code: warning.code, message: warning.text }}
              location={warningLocation(warning)}
              specLink={warning.code !== "no-protocol"}
            />
          </ul>
          <p class="px-3 pb-2 pl-9 text-muted">{warning.hint}</p>
        </div>
      {/each}
    </div>
  {/if}
  <div class="grid gap-x-8 gap-y-4 pt-2 pb-3 md:grid-cols-2">
    <dl class="flex flex-col gap-4">
      <div>
        <dt class="detail-label">Wiring</dt>
        <dd>
          {#if row.peers.length === 0 && row.delegatedTo === undefined}
            <span class="text-muted">Nothing is wired to this port.</span>
          {/if}
          {#each row.peers as peer (peer.connection)}
            <div>
              <span class="font-mono text-[13px]">
                {peerLabel(peer.key, peer.port)}
              </span>
              <span class="text-muted">
                via
                <span class="font-mono text-[13px]">
                  {peer.connection}
                </span>
              </span>
            </div>
          {/each}
          {#if row.delegatedTo !== undefined}
            <div class="text-muted">
              Terminates at
              <span class="font-mono text-[13px] text-base-content">
                {row.delegatedTo.key.slice(scope.length + 1)}/{row.delegatedTo
                  .port}
              </span>
            </div>
          {/if}
        </dd>
      </div>
      {#if row.inferredFrom !== undefined}
        <div>
          <dt class="detail-label">Inherits</dt>
          <dd class="text-muted">
            Protocol and role from
            <span class="font-mono text-[13px] text-base-content">
              {row.inferredFrom.owner}/{row.inferredFrom.port}
            </span>
          </dd>
        </div>
      {/if}
    </dl>

    <div>
      <div class="detail-label">Messages</div>
      {#if protocol === undefined || protocol.messages.length === 0}
        <p class="text-muted" data-testid="no-messages">
          {row.protocol === ""
            ? "This port names no protocol."
            : `No messages are defined for ${row.protocol} yet.`}
        </p>
      {:else}
        <ul class="flex flex-col gap-2">
          {#each protocol.messages as message (message.label)}
            <li>
              <span class="font-mono text-[13px]">{message.label}</span>
              {#if message.fullName !== ""}
                <span class="text-muted"> {message.fullName}</span>
              {/if}
              {#if message.fields.length > 0}
                <ul class="mt-0.5 ml-4">
                  {#each message.fields as field (field.label)}
                    <li class="font-mono text-[12px]">
                      {field.label}
                      <span class="text-muted">
                        {field.type}{field.unit === ""
                          ? ""
                          : ` · ${field.unit}`}
                      </span>
                    </li>
                  {/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
{/snippet}

<style>
  /* A gap in the model, not a value: Inter, muted, italic, dashed outline. */
  .unspecified {
    display: inline-block;
    padding: 0 6px;
    font-style: italic;
    color: var(--color-muted);
    border: 1px dashed var(--color-line-strong);
  }
  .warning-panel {
    background: var(--color-chrome);
    border: 1px solid var(--color-line);
  }
  .expander {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    cursor: pointer;
    color: var(--color-muted);
  }
  .expander:hover {
    background: var(--color-sunken);
    color: var(--color-base-content);
  }
  .interface-row {
    cursor: pointer;
  }
  /* Cells share the first line's baseline, so a one-line value sits on the
     line of the port name rather than between its two lines. The expander
     is a 36px cell from the top, centred on that same first line. */
  .interface-row > td {
    vertical-align: baseline;
  }
  .interface-row > td.expander-cell {
    vertical-align: top;
  }
  /* The detail's headings speak like the column headers above them. */
  .detail-label {
    margin-bottom: 4px;
    font: 500 12px/16px var(--font-mono);
    letter-spacing: 0.06em;
    color: var(--color-muted);
  }
  .interface-row.expanded,
  .interface-row.expanded + .detail-row {
    background: var(--color-sunken);
  }
  .group-row th {
    background: var(--color-sunken);
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--color-base-content);
  }
</style>
