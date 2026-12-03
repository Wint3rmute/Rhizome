# Rhizome brand assets

This directory holds the source and renders for Rhizome's logo, motion, and
social graphics. See the [published brandbook](https://wint3rmute.github.io/Rhizome/brandbook/)
for downloads and usage guidelines. Edit the sources in `src/` or `brandbook/`,
not the generated files.

## Commands

Run from the repository root:

| Command | Purpose |
|---|---|
| `just brandbook` | Build the standalone site; open `out/brandbook/index.html` to preview. |
| `just media` | Regenerate all brand media in order (SVGs, screenshots, intros, social preview). |
| `just assets-check` | Check that committed generated assets are current. |
| `just remotion` | Preview the video compositions. See the [Remotion guide](remotion/README.md) for render commands. |
| `git lfs pull` | Fetch videos and other LFS assets if the checkout contains only pointers. |
