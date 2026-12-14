<script lang="ts">
  import { page } from "$app/state";
  import GroupPage from "../../../components/account/GroupPage.svelte";
</script>

{#key page.params.handle}
  <GroupPage handle={page.params.handle ?? ""} />
{/key}
