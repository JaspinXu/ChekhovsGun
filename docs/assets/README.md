# README figures

`v2/` holds three figures, each in Chinese (`-zh`) and English (`-en`), all on a light background:

- `hero`: the demo on the product page (`site/`), filmed as an animated WebP; the same run writes `site/share.png`.
- `pipeline`: one save's journey from the save button to "learned", as five islands; the optional Python backend is the boat.
- `retrieval`: why ranking (RRF) and gating (confidence) are separate: two pages from `eval/` for which the same save comes first, and only one is worth a card.

They are laid out in HTML and rendered with Playwright. The islands and the boat are cut-out drawings in `scripts/readme_figures/art/`, made by Codex from the poses in `extension/gull.js`; every word is set in code, so both languages share them. The scores in `retrieval` come from `scripts/readme_figures/example.mjs`, which runs the extension's own engine each time.

```bash
npm ci
uv run --no-project --with playwright --with pillow python scripts/readme_figures/render.py   # all, or name some: hero pipeline retrieval
```

`store/` holds the Edge Add-ons listing images (screenshots 1280x800, the 440x280 tile, the 300x300 logo), in Chinese and English. They frame real screenshots of the extension, taken with a made-up library (`scripts/store_figures/demo.json`):

```bash
uv run --no-project --with playwright python scripts/store_figures/render.py
```

`film/` holds the promo film (English, and the cut with Chinese subtitles) and its poster, rendered by `promo/` (see `promo/README.md`).

The formulas under the `retrieval` figure in both READMEs mirror `extension/core/config.js` and `extension/core/retrieve.js`: RRF 0.6/0.4 with k=60, a confidence floor of 0.33 (0.40 with the neural model), score/top ≥ 0.45, and a library of at least 15 saves. Change them together.
