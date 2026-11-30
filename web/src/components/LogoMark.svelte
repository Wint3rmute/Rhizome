<script lang="ts">
  // The Rhizome mark, drawn as a single-colour shape masked over
  // currentColor, so it follows the text colour of every theme without a
  // second asset.
  import logoMarkUrl from "../../assets/logo-mark.svg";

  let { class: sizeClass, testid }: { class: string; testid?: string } =
    $props();

  // Quoted so the inlined data URI cannot break the url() token.
  const maskImage = `url("${logoMarkUrl}")`;
</script>

<span
  data-testid={testid}
  class="inline-block bg-current {sizeClass}"
  style:mask-image={maskImage}
  style:-webkit-mask-image={maskImage}
  style:mask-position="center"
  style:mask-size="contain"
  style:mask-repeat="no-repeat"
  style:-webkit-mask-position="center"
  style:-webkit-mask-size="contain"
  style:-webkit-mask-repeat="no-repeat"
  aria-hidden="true"
></span>
