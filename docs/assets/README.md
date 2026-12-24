# README figures

`v2/` holds three figures, each in Chinese (`-zh`) and English (`-en`), all on a light background:

- `hero`: the demo on the product page (`site/`), filmed as an animated WebP; the same run writes `site/share.png`.
- `pipeline`: one save's path from capture to "digested", plus where the optional Python backend joins.
- `retrieval`: why ranking (RRF) and gating (confidence) are separate.

They are rendered from HTML with Playwright:

```bash
uv run --no-project --with playwright --with pillow python scripts/readme_figures/render.py   # all, or name some: hero pipeline retrieval
```

`store/` holds the Edge Add-ons listing images (screenshots 1280x800, the 440x280 tile, the 300x300 logo), in Chinese and English. They frame real screenshots of the extension, taken with a made-up library (`scripts/store_figures/demo.json`):

```bash
uv run --no-project --with playwright python scripts/store_figures/render.py
```

`film/` holds the promo film (English, and the cut with Chinese subtitles) and its poster, rendered by `promo/` (see `promo/README.md`).

Numbers in the README figures mirror `extension/core/config.js` and `extension/core/retrieve.js`: RRF 0.6/0.4 with k=60, at most 4 chunks per save, a confidence floor of 0.33 (0.40 with the neural model), score/top ≥ 0.45, and a library of at least 15 saves. Change them together.
