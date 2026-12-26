<script lang="ts">
  // The mouse counterpart of Kbd: the same key cap after a control's label,
  // for an action a double-click with the left button runs. The tooltip
  // spells it out; like Kbd, it is hidden from assistive tech so that it
  // stays out of the control's accessible name.
  import { builtin } from "../iconHelper";
  import Icon from "./Icon.svelte";

  const mouseLeft = builtin("mouse-left");
</script>

<kbd
  class="kbd kbd-xs shrink-0 gap-0.5"
  aria-hidden="true"
  title="Double-click"
  data-testid="double-click-hint"
>
  2×<Icon icon={mouseLeft} width="12" height="12" />
</kbd>
