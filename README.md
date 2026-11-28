# Bike Geometry Sim

A browser app for exploring bicycle geometry and rear-suspension kinematics.

Currently hosted on [Cloudflare Pages](https://bike-geometry-sim.colin-noakes.workers.dev/)

## What it does

- **Bike library.** Pick a brand, model and size from a library of real and generic bikes (road, gravel, hardtail, XC, trail, enduro and downhill), including flip-chip and other configurations.
- **Side view.** Draws the bike to scale with its frame, linkage, shock, wheels and drivetrain (including idler/jackshaft layouts).
- **Geometry.** Edit frame, fork and wheel inputs and see the derived numbers (reach, stack, trail, wheelbase and so on) update.
- **Suspension.** Scrub or play the rear wheel through its travel and see the linkage move. Charts cover leverage ratio, wheel travel vs shock stroke, anti-squat, anti-rise, chain growth and pedal kickback, plus sag, spring and fork/rear force panels.
- **Trace a bike.** Trace mode turns a side-on photo into a bike file: calibrate the photo, click landmarks and pivots, pick a linkage layout, fit hidden pivots against published figures, guess outlines, then export the bike file or send it straight to the main view. You can also open a bike file or `.trace.json` project from disk.

Everything runs in the browser; there is no backend. The library is static JSON under `public/bikes/`, described in [docs/library-format.md](docs/library-format.md).

## Running it

Needs Node 24 and pnpm.

```sh
pnpm install
pnpm dev        # dev server (rebuilds the library index first)
```

Other scripts:

| Command                                            | What it does                                                 |
| -------------------------------------------------- | ------------------------------------------------------------ |
| `pnpm build` / `pnpm preview`                      | Production build to `dist/`, and serve it                    |
| `pnpm test`                                        | Run the Vitest suite                                         |
| `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | Static checks (all run in CI)                                |
| `pnpm library:build`                               | Validate every bike file and write `public/bikes/index.json` |
| `pnpm schema:emit` / `pnpm schema:check`           | Regenerate / verify the JSON Schemas from the Zod schemas    |

## Adding bikes

Each size of a bike is one file at `public/bikes/<brand>/<model-year>/<size>.json`. Real bikes are not written by hand: they are exported from a tracing project in `tracing/<brand>/<model-year>/<size>.trace.json`, which records the photo calibration, points and where every number came from. Open a tracing project in the app's Trace mode to adjust it.

### The `trace-bike` agent skill

`.claude/skills/trace-bike/` is a Claude Code skill that does the tracing for you. Ask Claude to "add the Santa Cruz Nomad, size L" with a side-on photo and it will:

1. Look at the photo and ask only what it can't work out (model, size, flip chip, non-stock parts, any tape measurements).
2. Research published geometry and suspension figures (travel, leverage, anti-squat) with sources.
3. Place landmarks and pivots on the photo and check the calibration.
4. Test the linkage against the published figures and fit hidden pivots, iterating until the check passes or the gaps are explained.
5. Export the bike file with every assumption and source listed in its notes, then build the library and run the tests.

Its helper scripts are `scripts/look.py` (inspect and crop the photo; needs Pillow) and `scripts/trace.mjs` (`check`, `fit`, `outlines`, `export`). `.agents/skills/trace-bike/` points other agents at the same skill. Photos live in `tracing/photos/`, which is gitignored.
