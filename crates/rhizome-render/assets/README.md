# Fonts, icons and colours

What `rhizome render` draws with. These are the fonts, icons and colours of the
web app.

| File                | What it is                                                             | Licence                                                |
| ------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------ |
| `Inter.ttf`         | Inter 4.001, `ofl/inter/Inter[opsz,wght].ttf` of [Google Fonts]        | [SIL Open Font License 1.1](Inter-OFL.txt)             |
| `JetBrainsMono.ttf` | JetBrains Mono 2.211, `ofl/jetbrainsmono/JetBrainsMono[wght].ttf` there | [SIL Open Font License 1.1](JetBrainsMono-OFL.txt)     |
| `icons.txt`         | The [Lucide] icons, one per line                                       | [ISC, and MIT for those from Feather](Lucide-LICENSE.txt) |
| `colors.txt`        | The colours of the themes in `web/src/app.css`                         |                                                        |

`web/src/rustAssets.test.ts` writes the two text files and fails when they are
out of date. To refresh them, run
`just test-web --project unit_tests rustAssets --update`.

[Google Fonts]: https://github.com/google/fonts
[Lucide]: https://lucide.dev
