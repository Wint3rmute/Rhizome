<script lang="ts">
  import { page } from "$app/state";
  import NamespacePage from "../../../components/account/NamespacePage.svelte";
</script>

{#key page.params.namespace}
  <NamespacePage namespace={page.params.namespace ?? ""} />
{/key}
