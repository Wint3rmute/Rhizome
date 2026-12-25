# Rhizome media

All of Rhizome's image, video and vector media: the logo, motion and social
graphics, and the video tutorials. See the
[published brandbook](https://wint3rmute.github.io/Rhizome/brandbook/) for
downloads and usage guidelines. Edit the sources, never the generated files.

| Path | What it is |
|---|---|
| `src/` | Logo, favicon and social-screenshot generators (Node scripts). |
| `brandbook/` | The standalone brandbook site. |
| `remotion/` | Remotion compositions: the logo intro, the social preview and the `Tutorial` composition. See the [Remotion guide](remotion/README.md). |
| `renders/` | Generated logo/social renders (intro videos in Git LFS; the social MP4 is local-only). |
| `tutorials/` | Video tutorial scripts (`*.tutorial.ts`) and the recorder that films them. |
| `videos/` | Rendered video tutorials and their screenshot baselines (Git LFS). See [videos/README.md](videos/README.md). |

## Commands

Run from the repository root:

| Command | Purpose |
|---|---|
| `just brandbook` | Build the standalone site; open `out/brandbook/index.html` to preview. |
| `just media` | Regenerate all brand media in order (SVGs, screenshots, intros, social preview). |
| `just remotion` | Preview the video compositions. See the [Remotion guide](remotion/README.md) for render commands. |
| `just video-frames` | Record the video tutorials and compare their screenshots (CI runs this). |
| `just video-renders` | Record and render the video tutorials into `videos/`. |
| `git lfs pull` | Fetch videos and other LFS assets if the checkout contains only pointers. |
