<script lang="ts">
  import { page } from "$app/state";
  import SignInLinkPage from "../../components/account/SignInLinkPage.svelte";

  // The token rides in the fragment, which browsers never send to a server,
  // so it stays out of access logs.
  const token = $derived(page.url.hash.replace(/^#/, ""));
</script>

<SignInLinkPage {token} />
