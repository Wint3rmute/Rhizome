# Fonts, icons and colours

What `rhizome render` draws with. These are the fonts, icons and colours of the
web app.

| File                | What it is                                                             | Licence                                                |
| ------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------ |
| `Inter.ttf`         | Inter 4.001, `ofl/inter/Inter[opsz,wght].ttf` of [Google Fonts]        | [SIL Open Font License 1.1](Inter-OFL.txt)             |
| `JetBrainsMono.ttf` | JetBrains Mono 2.211, `ofl/jetbrainsmono/JetBrainsMono[wght].ttf` there | [SIL Open Font License 1.1](JetBrainsMono-OFL.txt)     |
| `icons.txt`         | The [Lucide] icons, one per line                                       | [ISC, and MIT for those from Feather](Lucide-LICENSE.txt) |
| `colors.txt`        | The theme colours of `design/tokens.json`                              |                                                        |

`just assets` writes the two text files, and CI fails when they are out of date.
`build.rs` turns them into static Rust tables, so that nothing reads them while a
picture is drawn. For the web app, which draws letters with fonts of its own, it
also makes copies of the two fonts without the shapes, to lay out notes with.

[Google Fonts]: https://github.com/google/fonts
[Lucide]: https://lucide.dev
