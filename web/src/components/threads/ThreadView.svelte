<script lang="ts">
  // One thread, opened: its comments oldest first, who wrote them and when,
  // edit for your own comments, delete for owners and admins, resolve or
  // reopen, and a reply box.
  import Icon from "../Icon.svelte";
  import { builtin } from "../../iconHelper";
  import { when } from "../../account/activityText";
  import type { SharingClient } from "../../account/sharing";
  import { attemptResolve, type Thread } from "../../threads/threads";
  import type { CommentDraft } from "../../threads/commentDraft.svelte";
  import CommentBody from "./CommentBody.svelte";
  import CommentComposer from "./CommentComposer.svelte";

  interface Props {
    thread: Thread;
    /** The signed-in account's handle, or null. */
    me: string | null;
    /** Whether they may comment here. */
    canComment: boolean;
    /** Whether they own the project or are an instance admin (delete comments). */
    owns?: boolean;
    onReply: (body: string) => Promise<void>;
    /** The unsent reply, kept by the host. */
    draft?: CommentDraft;
    onResolve: (resolved: boolean) => Promise<void>;
    onEdit: (comment: number, body: string) => Promise<void>;
    onDelete: (comment: number) => Promise<void>;
    onBack?: (() => void) | undefined;
    /** Opens the view at the revision the thread was started on. */
    thenHref?: string | null;
    sharing?: SharingClient;
  }

  let {
    thread,
    me,
    canComment,
    owns = false,
    onReply,
    draft,
    onResolve,
    onEdit,
    onDelete,
    onBack,
    thenHref = null,
    sharing,
  }: Props = $props();

  let editing = $state<number | null>(null);
  let busy = $state(false);
  let resolved = $derived(thread.resolvedAt !== null);

  let failure = $state<string | null>(null);

  async function remove(comment: number): Promise<void> {
    failure = null;
    try {
      await onDelete(comment);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
  }

  async function toggleResolved(): Promise<void> {
    busy = true;
    failure = await attemptResolve(!resolved, onResolve);
    busy = false;
  }
</script>

<section class="flex flex-col gap-3" data-testid="thread-view">
  <header class="flex items-center gap-2">
    {#if onBack}
      <button
        class="btn btn-ghost btn-xs btn-square"
        aria-label="All threads"
        onclick={onBack}
      >
        <Icon icon={builtin("arrow-left")} class="h-4 w-4" />
      </button>
    {/if}
    <div class="flex flex-1 flex-wrap items-center gap-1 text-xs">
      {#if resolved}
        <span class="badge badge-sm badge-success badge-soft">Resolved</span>
      {/if}
      {#if thread.outdated}
        <span
          class="badge badge-sm badge-warning badge-soft"
          title="What this thread was on is no longer in the view"
        >
          Outdated
        </span>
      {/if}
      {#if thenHref !== null}
        <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built from resolve() by the host -->
        <a class="link link-hover text-base-content/60" href={thenHref}>
          As it was then
        </a>
      {/if}
    </div>
    {#if canComment}
      <button
        class="btn btn-ghost btn-xs"
        disabled={busy}
        onclick={() => void toggleResolved()}
      >
        <Icon
          icon={builtin(resolved ? "rotate-ccw" : "check")}
          class="h-3.5 w-3.5"
        />
        {resolved ? "Reopen" : "Resolve"}
      </button>
    {/if}
  </header>

  <ol class="flex flex-col gap-3">
    {#each thread.comments as comment (comment.id)}
      {const mine = $derived(
        comment.author !== null && comment.author.handle === me,
      )}
      <li class="flex flex-col gap-1" data-testid="thread-comment">
        <div class="flex items-baseline gap-2 text-xs">
          <span class="font-semibold">
            {comment.author?.displayName ?? "Someone"}
          </span>
          <span class="text-base-content/60">
            {when(comment.createdAt)}{comment.editedAt !== null
              ? " · edited"
              : ""}
          </span>
          {#if comment.body !== null && canComment && (mine || owns)}
            <div class="ml-auto flex gap-1">
              {#if mine}
                <button
                  class="link link-hover text-base-content/60"
                  onclick={() => (editing = comment.id)}
                >
                  Edit
                </button>
              {/if}
              {#if owns}
                <button
                  class="link link-hover text-base-content/60"
                  onclick={() => void remove(comment.id)}
                >
                  Delete
                </button>
              {/if}
            </div>
          {/if}
        </div>
        {#if comment.body === null}
          <p class="text-sm italic text-base-content/50">Comment deleted</p>
        {:else if editing === comment.id}
          <CommentComposer
            initial={comment.body}
            submitLabel="Save"
            autofocus
            {...sharing !== undefined && { sharing }}
            onCancel={() => (editing = null)}
            onSubmit={async (body) => {
              await onEdit(comment.id, body);
              editing = null;
            }}
          />
        {:else}
          <CommentBody body={comment.body} />
        {/if}
      </li>
    {/each}
  </ol>

  {#if failure !== null}
    <p role="alert" class="text-sm text-error">{failure}</p>
  {/if}

  {#if canComment}
    <CommentComposer
      submitLabel="Reply"
      placeholder="Reply… @mention people or groups"
      {...sharing !== undefined && { sharing }}
      {...draft !== undefined && { draft }}
      onSubmit={onReply}
    />
  {/if}
</section>
