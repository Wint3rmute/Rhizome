# Rhizome brand assets

This directory holds the source and renders for Rhizome’s logo, motion, and
social graphics. See the [published brandbook](https://wint3rmute.github.io/Rhizome/brandbook/)
for downloads and usage guidelines. Edit the sources in `src/` or `brandbook/`,
not the generated files.

## Commands

Run from the repository root:

| Command | Purpose |
|---|---|
| `just brandbook` | Build the standalone site; open `out/brandbook/index.html` to preview. |
| `just assets` | Regenerate the logo SVGs, favicons, and landing hero. |
| `just assets-check` | Check that committed generated assets are current. |
| `just logo-intro` | Render the light and dark intro videos; commit the results through Git LFS. |
| `just wasm` then `just logo-social-shots` | Re-capture app screenshots before refreshing the social preview. |
| `just remotion` | Preview the video compositions. See the [Remotion guide](remotion/README.md) for render commands. |
| `git lfs pull` | Fetch videos and other LFS assets if the checkout contains only pointers. |
