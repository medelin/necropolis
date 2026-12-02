# Assets

Every asset under `packages/web/assets/` is listed here with its source, date, prompt and licence.

Licence note: original assets of this project are CC BY-SA 4.0 (see `LICENSE-ASSETS.md`). The bundled fonts are third-party files that keep their own licence, SIL Open Font License 1.1, with the upstream licence texts in `LICENSES/`. They are not relicensed.

Fonts are shipped unmodified, exactly as published upstream, and are loaded only from these local files (`styles/fonts.css`).

| File | Tool or source | Date | Prompt | Licence |
| --- | --- | --- | --- | --- |
| `fonts/Cinzel-Regular.ttf` | Cinzel 2.000, https://github.com/NDISCOVER/Cinzel at commit `dd598495b0fb2ad84270d5cc75d642d2f1e8eabf` (no release tags upstream), path `fonts/ttf/Cinzel-Regular.ttf` | 2026-12-02 | none (downloaded) | SIL OFL 1.1, `LICENSES/OFL-Cinzel.txt` |
| `fonts/Cinzel-Bold.ttf` | same source, path `fonts/ttf/Cinzel-Bold.ttf` | 2026-12-02 | none (downloaded) | SIL OFL 1.1, `LICENSES/OFL-Cinzel.txt` |
| `fonts/IBMPlexMono-Regular.woff2` | IBM Plex, https://github.com/IBM/plex tag `v6.4.2` (commit `242c4cccd37e87985a5337815c99b960ef13c65c`), path `IBM-Plex-Mono/fonts/complete/woff2/IBMPlexMono-Regular.woff2` | 2026-12-02 | none (downloaded) | SIL OFL 1.1, `LICENSES/OFL-IBM-Plex.txt` |
| `fonts/IBMPlexMono-Bold.woff2` | same source, path `IBM-Plex-Mono/fonts/complete/woff2/IBMPlexMono-Bold.woff2` | 2026-12-02 | none (downloaded) | SIL OFL 1.1, `LICENSES/OFL-IBM-Plex.txt` |

Cinzel upstream publishes only TrueType files, so Cinzel is bundled as `.ttf`; converting it would make a modified version. Weights used: 400 and 700 (Cinzel for the logo, headings and epitaphs; IBM Plex Mono for names, versions, dates and the table).

## Background audio (not part of this repository)

The optional Sound toggle loads `packages/web/public/audio/theme.mp3`. That file is never committed: `packages/web/public/audio/` is git-ignored, and there is deliberately no entry for it in the table above. The GitHub Pages demo ships without audio. Before deploying, the owner supplies a file whose licence permits distribution.
