<script lang="ts">
  // The bell in the navbar (database mode, signed in): how many
  // notifications are unread, and the inbox under it. Mentions, replies in
  // your threads and new roles land here; a click opens what it is about and
  // marks it read. The live socket tells it when the unread count moves,
  // and it reads the inbox again then.
  import { untrack } from "svelte";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import type { ResolvedPathname } from "$app/types";
  import Icon from "../Icon.svelte";
  import { builtin } from "../../iconHelper";
  import { when } from "../../account/activityText";
  import {
    notificationTarget,
    notificationText,
    ThreadsClient,
    type InboxNotification,
  } from "../../threads/threads";
  import { projectLock } from "../../collab/projectLock.svelte";

  interface Props {
    /** Talks to the server; a browser client by default. */
    client?: ThreadsClient;
    /** Whether to follow the live socket (stories turn it off). */
    live?: boolean;
  }

  let { client = new ThreadsClient(), live = true }: Props = $props();

  const bellIcon = builtin("bell");
  const unreadIcon = builtin("bell-dot");

  let notifications = $state<InboxNotification[]>([]);
  let unread = $state(0);
  let next = $state<number | null>(null);
  let loaded = $state(false);

  async function load(): Promise<void> {
    try {
      const inbox = await client.inbox({ limit: 20 });
      notifications = inbox.notifications;
      unread = inbox.unread;
      next = inbox.next;
    } catch {
      // The bell stays as it was; the next live update tries again.
    } finally {
      loaded = true;
    }
  }

  async function more(): Promise<void> {
    if (next === null) return;
    try {
      const inbox = await client.inbox({ before: next, limit: 20 });
      notifications = [...notifications, ...inbox.notifications];
      next = inbox.next;
    } catch {
      // Keep what is shown.
    }
  }

  $effect(() => {
    void load();
  });

  // The bell keeps the socket open, also away from any project.
  $effect(() => {
    if (!live) return;
    return projectLock.watchInbox("/");
  });

  // A count that differs from the one shown means the list changed.
  $effect(() => {
    if (!live) return;
    const told = projectLock.unread;
    if (told === null || untrack(() => loaded && told === unread)) return;
    void load();
  });

  async function markAll(): Promise<void> {
    unread = await client.markRead();
    notifications = notifications.map((n) => ({ ...n, read: true }));
  }

  function hrefOf(notification: InboxNotification): ResolvedPathname | null {
    const target = notificationTarget(notification);
    if (target === null) return null;
    const params = { namespace: target.namespace, project: target.project };
    if (target.page === "modeling" && target.thread !== null) {
      const base = resolve(
        "/projects/[namespace]/[project]/modeling/[...view]",
        {
          ...params,
          view: "",
        },
      );
      return `${base}?thread=${String(target.thread)}` as ResolvedPathname;
    }
    return resolve("/projects/[namespace]/[project]/overview", params);
  }

  async function openOne(notification: InboxNotification): Promise<void> {
    if (!notification.read) {
      notification.read = true;
      notifications = [...notifications];
      unread = await client.markRead([notification.id]).catch(() => unread);
    }
    const href = hrefOf(notification);
    if (href !== null) {
      (document.activeElement as HTMLElement | null)?.blur();
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- hrefOf builds it with resolve()
      await goto(href);
    }
  }
</script>

<div
  class="dropdown dropdown-end dropdown-bottom flex items-stretch"
  data-testid="inbox"
>
  <div
    tabindex="0"
    role="button"
    class="nav-cell-btn nav-cell-btn--square relative w-10"
    aria-label={unread > 0
      ? `Notifications, ${String(unread)} unread`
      : "Notifications"}
    title="Notifications"
    onfocus={() => void load()}
  >
    <Icon icon={unread > 0 ? unreadIcon : bellIcon} class="h-4 w-4" />
    {#if unread > 0}
      <span
        class="badge badge-primary badge-xs absolute top-1 right-0.5"
        data-testid="inbox-unread"
      >
        {unread > 99 ? "99+" : unread}
      </span>
    {/if}
  </div>
  <div
    tabindex="-1"
    class="dropdown-content z-50 w-80 max-w-[90vw] bg-base-100 text-base-content border border-line-strong shadow-(--shadow-overlay) text-left text-sm font-normal"
    data-testid="inbox-menu"
  >
    <div
      class="flex items-center justify-between border-b border-line px-3 py-2"
    >
      <span class="text-sm font-semibold">Notifications</span>
      {#if unread > 0}
        <button class="btn btn-ghost btn-xs" onclick={() => void markAll()}>
          Mark all read
        </button>
      {/if}
    </div>
    {#if !loaded}
      <p class="px-3 py-4 text-sm text-base-content/60">Loading…</p>
    {:else if notifications.length === 0}
      <p
        class="px-3 py-4 text-sm text-base-content/60"
        data-testid="inbox-empty"
      >
        Nothing yet. Mentions, replies in your threads and new roles show up
        here.
      </p>
    {:else}
      <ul class="menu menu-sm w-full max-h-96 flex-nowrap overflow-y-auto p-1">
        {#each notifications as notification (notification.id)}
          {@const excerpt = notification.event.payload.excerpt}
          <li>
            <button
              class="flex flex-col items-start gap-0.5"
              data-testid="inbox-item"
              data-read={notification.read ? "true" : "false"}
              onclick={() => void openOne(notification)}
            >
              <span class="flex w-full items-center gap-2">
                {#if !notification.read}
                  <span class="status status-primary" aria-label="Unread"
                  ></span>
                {/if}
                <span class:font-semibold={!notification.read}>
                  {notificationText(notification)}
                </span>
              </span>
              {#if typeof excerpt === "string" && excerpt !== ""}
                <span class="line-clamp-2 text-xs text-base-content/70">
                  {excerpt}
                </span>
              {/if}
              <span class="text-xs text-base-content/50">
                {notification.event.project ?? ""} · {when(
                  notification.event.at,
                )}
              </span>
            </button>
          </li>
        {/each}
        {#if next !== null}
          <li>
            <button class="justify-center" onclick={() => void more()}>
              Show older
            </button>
          </li>
        {/if}
      </ul>
    {/if}
  </div>
</div>
