// A reactive tick that advances whenever the page finishes loading web fonts.
//
// SVG text on the diagram is measured from the DOM (getComputedTextLength)
// to lay out labels. The labels are set in JetBrains Mono, a web font, so a
// label measured before the font arrives is measured in the fallback font
// and the layout is off until something else re-renders it. Reading
// `fontLoads.tick` inside a measuring $effect re-runs it once the fonts are
// in.

class FontLoadState {
  tick = $state(0);
  #listening = false;

  /** Start listening (idempotent; a no-op without the Font Loading API). */
  listen(): void {
    if (this.#listening || typeof document === "undefined") return;
    const fonts = document.fonts as FontFaceSet | undefined;
    if (!fonts) return;
    this.#listening = true;
    const bump = () => {
      this.tick += 1;
    };
    fonts.addEventListener("loadingdone", bump);
    void fonts.ready.then(bump);
  }
}

export const fontLoads = new FontLoadState();
