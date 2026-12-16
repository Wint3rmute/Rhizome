<script lang="ts">
  import type { ResolvedPathname } from "$app/types";

  let {
    href,
    parent,
    current,
  }: { href: ResolvedPathname; parent: string; current: string } = $props();
</script>

<nav class="breadcrumbs text-sm text-muted py-0" aria-label="Breadcrumb">
  <ul>
    <li><a {href}>{parent}</a></li>
    <li aria-current="page">{current}</li>
  </ul>
</nav>
