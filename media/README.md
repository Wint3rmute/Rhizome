# Rhizome media

All of Rhizome's image, video and vector media: the logo, motion and social
graphics, and the video tutorials. See the
[published brandbook](https://wint3rmute.github.io/Rhizome/brandbook/) for
downloads and usage guidelines. Edit the sources, never the generated files.

| Path | What it is |
|---|---|
| `src/` | Generators of the logo, the favicons, the social screenshots, and the theme colours and icons for the web app and the Rust renderer (Node scripts). |
| `brandbook/` | The standalone brandbook site. |
| `remotion/` | Remotion compositions: the logo intro, the social preview and the `Tutorial` composition. See the [Remotion guide](remotion/README.md). |
| `launch/` | The product launch video: its screenplay and the filming of the app for it. |
| `renders/` | Generated logo/social renders (intro videos in Git LFS; the social MP4 is local-only; five nominal social posters). |
| `tutorials/` | Video tutorial scripts (`*.tutorial.ts`) and the recorder that films them. |
| `videos/` | Rendered video tutorials and their screenshot baselines (Git LFS). See [videos/README.md](videos/README.md). |

## Commands

Run from the repository root:

| Command | Purpose |
|---|---|
| `just brandbook` | Build the standalone site; open `out/brandbook/index.html` to preview. |
| `just assets` | Regenerate the logo SVGs, the favicons and the theme colours and icons. |
| `just assets-verify` | Test the generators and check that the files above are up to date (CI runs this). |
| `just media` | Regenerate all brand media in order (`just assets`, screenshots, intros, nominal social previews, the launch video). |
| `just remotion` | Preview the video compositions. See the [Remotion guide](remotion/README.md) for render commands. |
| `just launch-video` | Render the launch video into `remotion/out/launch.mp4`. |
| `just video-frames` | Compare tutorial and launch screenshots in CI or locally. See [video baselines](videos/README.md). |
| `just video-renders` | Record and render the video tutorials into `videos/`. |
| `git lfs pull` | Fetch videos and other LFS assets if the checkout contains only pointers. |
