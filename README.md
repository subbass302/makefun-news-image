[![make.fun · news-image-20261203](https://make.fun/badge/news-image-20261203.svg)](https://make.fun/bounty/news-image-20261203?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261203)
[![rank](https://make.fun/badge/news-image-20261203/subbass302/makefun-news-image/rank.svg)](https://make.fun/bounty/news-image-20261203/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261203)
[![reward](https://make.fun/badge/news-image-20261203/subbass302/makefun-news-image/reward.svg)](https://make.fun/bounty/news-image-20261203?utm_source=github&utm_medium=readme&utm_campaign=news-image-20261203)

# News Image — "Sum up 3 December's world news in one image" (make.fun `news-image-20261203`)

`main.ts` renders ONE 1024×1024 editorial infographic summarizing the world
news of **Thursday 3 December 2026** and writes it to `/output/entry.png`.
Node stdlib only (`fs`, `path`, `zlib`), no network, fully deterministic
(no `Date`, no `Math.random` — two runs are byte-identical).

Run: `node main.ts` (sandbox) · `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts` (local)

## Real contest contract (from the official kit's RULES.txt)

- There is **no `/input` brief**. The entrant researches the day's news and
  bakes it into the repository; the program writes only `/output/entry.png`
  (PNG or JPEG, ≤1 MiB, ≤1024×1024). `MAKEFUN_OUTPUT_DIR` stands in for
  `/output` outside the grader, as in the kit starter.
- The judge is a vision model with **no news feed** and is not told which day
  the contest is about. It judges by what a careful picture editor can tell
  from the image plus its own knowledge. Criteria, in order: (1) one day's
  news that **names the day**, (2) selection & breadth, (3) it reads from the
  image alone, (4) faithful, (5) craft — clean composition, **legible at
  about 300 pixels across**, no garbled text.
- The program runs twice in the sandbox (1 CPU, 512 MB, 60 s); both runs must
  write the same bytes. A gate self-check (same behavior as the kit starter's
  picture refusals) names on stderr any limit the rendered PNG is past.

## Baked brief (single source of truth: `BRIEF` in main.ts)

Researched and cross-checked across AFP/Reuters-carrying outlets; `brief.json`
is a reference copy (the program does not read it). Every word printed comes
from this data — wording is tightened for fit, numbers and attributions are
never changed or dropped.

- **Hero** (CONFLICT, AFP): Russian strikes kill 24 across Ukraine; German
  embassy hit in Kyiv. Summary keeps the toll (24 killed, 90 wounded,
  interior minister attribution), the embassy/Opera damage, the six
  Kharkiv bus-station deaths, and the NATO-meeting dimension ("NATO
  ministers met in Brussels as Poland urged intercepting Russian missiles
  over Ukraine").
- **Grid** (2×2): Xi pledges 'steadfast support' to North Korea (POLITICS);
  Pentagon: China recently tested a space weapon (DEFENSE); Eisenkot confident
  of forming Israeli government, with Bennett's Joint List caveat (MIDDLE
  EAST); Gaia map reveals billions of stars (SCIENCE).
- **Also-today strip**: Southern California floods/mudslides (WEATHER);
  Nvidia's Huang defends chip sales to China (TECHNOLOGY); Ford recalls
  704,000 vehicles; record 1.5 million displaced in Haiti; first Ebola
  vaccine trial doses; Australia beat England by 33 runs, Marsh 105.
- Dropped for space (listed in `brief.json`): Russia petrol output −24%,
  Gaza tent flooding, Botswana elephants, Caspian cargo ship.

## Design (1024×1024, tuned for 300px legibility)

Warm off-white paper, near-black ink, one crimson accent. Type is set large
with heavy stroke weight so it survives the 1024→300 downscale:

1. **Masthead** — "WORLD NEWS" 60px + line-globe mark; "Thursday 3 December
   2026" 30px bold on its own line (the day is named prominently, per judge
   criterion 1); "DAILY BRIEFING" right; newspaper double rules.
2. **Hero panel** — crimson top bar, CONFLICT chip, "TOP STORY", AFP credit;
   headline 37px (2 lines), summary 20.5px (5 lines).
3. **Grid** — stories 02–05 in two columns: numbered category labels with
   source credits, headlines 27px (2–3 lines), summaries 18.5px (2–3 lines).
4. **Also-today strip** — dark band, six one-liners at 18.5px with accent
   bullets.
5. **Footer** — "Sources: AFP, Reuters" + "WORLD NEWS".

All text is measured and wrapped by construction (the layout computes row
heights from actual wrapped lines); a layout audit warns on stderr if any
block exceeds its line budget or the strip would pass the footer rule.

## Rendering (from scratch, no canvas/fonts)

- **PNG encoder**: signature + IHDR (8-bit RGB) + IDAT (zlib level 9) + IEND,
  table-driven CRC32, per-row filter choice (None/Sub/Up by minimum
  sum-of-absolute-signed-bytes) — deterministic.
- **Rasterizer**: signed-distance-field drawing with analytic anti-aliasing —
  filled/rounded rectangles, circles, gradients, thick line segments with
  round caps (coverage = clamp(radius + 0.5 − distance)). The masthead globe
  is drawn with the same segment renderer.
- **Text**: embedded vector stroke font (~110 glyphs) hand-defined as
  polylines on a 10-unit cap-height grid, rasterized through the SDF segment
  renderer at a stroke weight tuned to stay solid at 300px. Accented Latin
  letters fold to base glyphs via NFD normalization.

## Test results

- **Gate limits**: `entry.png` is 1024×1024, 353,355 bytes (≤1,048,576).
  PIL `verify()` passes (whole PNG, chunk CRCs valid).
- **Determinism / repo identity**: two runs produce byte-identical output;
  the repo-root `entry.png` hashes to
  `1bd245e789b1c6033ac3c88a029e827f8e02f75a9a2d51d5d054da55a9a6e63a`,
  identical to fresh renders in `test-outputs/run1` and `test-outputs/run2`
  (`cmp` clean).
- **Runtime**: ~1.6–3 s per render locally (sandbox budget 60 s).
- **300px legibility** (`test-outputs/entry-300.png`, Lanczos downscale of
  the repo `entry.png`; `entry-300-zoom.png` is a nearest-neighbor 3× zoom
  of it for pixel inspection): masthead, the date line, the hero headline,
  all four grid headlines, category labels, and the strip one-liners remain
  readable; hero/grid summaries are small but decipherable. No garbled
  glyphs; digits (24, 90, 704,000, 1.5 million, 33, 105) read cleanly.
- **Layout audit**: no warnings — every headline/summary/strip item fits its
  line budget and the strip ends above the footer rule.

## Files

- `main.ts` — the entry program (renderer + baked brief + gate self-check).
- `entry.png` — the rendered entry at the repo root (byte-identical to what
  the program writes to `/output/entry.png`).
- `brief.json` — reference copy of the baked brief, incl. items dropped for
  space. Not read by the program.
- `test-outputs/` — render runs and the 300px legibility tests.
- `samples/` — leftovers from the first (pre-kit) build's tolerant-parser
  tests; not used by the current program.
