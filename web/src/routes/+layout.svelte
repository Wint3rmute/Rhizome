<script lang="ts">
  import "../app.css";
  import Navbar from "../components/Navbar.svelte";
  import WelcomeBanner from "../components/WelcomeBanner.svelte";
  import ProjectListPaletteHost from "../commands/ProjectListPaletteHost.svelte";
  import ToastContainer from "../components/ToastContainer.svelte";
  import DialogHost from "../components/DialogHost.svelte";

  let { children } = $props();
</script>

<div class="h-screen w-screen flex flex-col bg-base-100 text-base-content">
  <Navbar />
  <WelcomeBanner />
  {@render children()}
  <ProjectListPaletteHost />
  <ToastContainer />
  <DialogHost />
</div>
