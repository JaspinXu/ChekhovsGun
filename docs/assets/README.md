# README figures

`v2/` holds three figures, each in Chinese (`-zh`) and English (`-en`), all on a light background. Each has a second file for phones (`-phone`), which the READMEs show below 600px through `<picture>`:

- `hero`: the demo on the product page (`site/`), filmed as an animated WebP.
- `pipeline`: the page's picture of the way from a save to a reminder.
- `retrieval`: the page's chart, one dot for each of the 144 pages of `eval/`, placed by how sure the extension was.

Nothing is drawn for the README: all three are photographs of the product page, so the two cannot disagree. Change the page, then run

```bash
uv run --no-project --with playwright --with pillow python scripts/readme_figures/render.py   # all, or name some: hero pipeline retrieval share
```

What the page shows is made by scripts too:

- `site/scores.js`, the dots and the two rates beside them: `node scripts/readme_figures/scores.mjs` runs the extension's own engine with the on-device model over `eval/`.
- `site/img/*.svg`, the lecture slides and thumbnails in the demo: `node scripts/readme_figures/lecture.mjs`. They are computed, not copied from anybody's video.
- `site/img/*.webp`, the library and the toolbar search: photographs of the real extension, taken along with the store's.
- `site/share.png`, the picture a shared link shows: `render.py share`.

`store/` holds the store listing images (screenshots 1280x800, the 440x280 tile, the 300x300 logo), in Chinese and English: real screenshots of the extension with a made-up library (`scripts/store_figures/demo.json` and the saves of `eval/`), under one line of text.

```bash
uv run --no-project --with playwright --with pillow python scripts/store_figures/render.py
```

`film/` holds the promo film (English, and the cut with Chinese subtitles) and its poster, rendered by `promo/` (see `promo/README.md`).

The formulas under the `retrieval` figure in both READMEs mirror `extension/core/config.js` and `extension/core/retrieve.js`: RRF 0.6/0.4 with k=60, a confidence floor of 0.33 (0.45 with the on-device model), score/top ≥ 0.45, and a library of at least 15 saves. Change them together.
