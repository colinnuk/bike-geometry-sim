---
name: trace-bike
description: Build a bike JSON file (geometry and rear-suspension linkage) for this repo's library from a side-on photo plus researched specs. Use when asked to add, trace or model a bike, size or frame, to make a bike file from a photo, or to correct a bike's suspension kinematics.
---

# Trace a bike

Turn a side-on photo and published facts into `public/bikes/<brand>/<model-year>/<size>.json`.

You work through a **tracing project** (`tracing/<brand>/<model-year>/<size>.trace.json`): photo pixels, researched numbers and per-point provenance. The bike file is exported from it, never written by hand, and the user can open the same project in the app's tracer to adjust it.

The governing rule is **grounding**: every number is _published_ (with a source URL), _measured_ (by the user), _traced_ (seen in the photo) or _estimated_ (solved or assumed, and said to be). A linkage that hits the travel figure with invented pivots is still invented, and the file must say so.

Read before writing any JSON: `docs/library-format.md` (the file contract: coordinates, conventions, tracing format). Read an existing pair as a worked example, picking the closest layout from `tracing/` and `public/bikes/`.

Commands run from the repo root, after `pnpm install`. `look.py` needs Pillow; `look.py contours` and `shapes.py` also need numpy and OpenCV.

```
S=.claude/skills/trace-bike/scripts
python $S/look.py   info|grid|crop|overlay|flip|contours ...  # see the photo, read pixel positions
node   $S/trace.mjs check|fit|outlines|export <trace>  # test, solve, write
python $S/shapes.py  SPEC.json <trace> ...               # clean body outlines from simple shapes
```

Keep the photo in `tracing/photos/` and pictures you generate in `tracing/photos/work/`; both are gitignored.

## 1. Look, then ask

Look at the photo first (`look.py grid`), so your questions are about this bike. Note: which side faces the camera, which wheels, the visible linkage, whether a rider or kickstand loads it, perspective (a rim that looks oval, both cranks fanned out).

- Drive side must show with the bike facing **right**. A left-facing photo: `look.py flip`, and use the flipped file from then on.
- A three-quarter view, or a hidden BB or axle, cannot be calibrated: ask for another photo (side-on, 3 m or more away and zoomed in, camera at hub height, both wheels whole, unridden).

Then ask in **one batch**, only what the photo and the web cannot tell you:

1. Brand, model, model year, size.
2. Wheel setup (29, mullet) and flip chip or other adjustable positions as photographed, and which the rider uses.
3. What differs from stock: fork (travel, offset), shock (eye-to-eye x stroke), headset cups, offset hardware, tyres, drivetrain.
4. Is this their own bike? If so, could they measure with a tape: chainstay, shock eye-to-eye, and pivot-centre to pivot-centre distances (BB to main pivot, along each link)? These become `constraints` and are worth more than any estimate.

If the user cannot be asked or does not know, proceed on the stock build and record each assumption.

**Done when** identity, size and setup are settled and every unanswered item has a written assumption.

## 2. Research

Follow [references/research.md](references/research.md). It covers geometry for the size, then suspension facts, and how to convert manufacturer conventions to this schema.

Write the suspension facts to `<size>.targets.json` beside the trace as you find them (format in [references/fitting.md](references/fitting.md)). When you have more than three, mark at least one `"holdout": true`: it tests the linkage instead of shaping it.

**Done when** all eight `frame` fields, `fork`, `wheels`, the shock's eye-to-eye and stroke and the drivetrain each have a source or a named assumption, and each of travel, leverage curve, progression, axle path, anti-squat and anti-rise is either a value with a URL or "not found".

## 3. Place the points

Follow [references/placing-points.md](references/placing-points.md): identify the layout, build the trace file, click landmarks and pivots from crops, then verify by overlay.

**Done when** `check` reports calibration RMS under 8 mm and every landmark and point has been confirmed on a zoomed overlay crop, with provenance for every point.

## 4. Test and iterate

```
node $S/trace.mjs check <trace> --targets <targets> --overlay tracing/photos/work/overlay.json
```

`check` is your red/green test. Read [references/fitting.md](references/fitting.md) when it is red: it maps each symptom to its cause and explains `fit`, which solves hidden or uncertain pivots against the targets while holding them near where the photo shows them.

After every change, re-run `check` and look at the overlay again. A green number with a pivot drawn in mid-air is a failure.

Iterate on causes in this order: facts (size, shock, units, convention) → layout (which bodies share which pivots) → point placement → fit. Widening a tolerance or an uncertainty to turn a line green hides the error; change one only when you can name the evidence.

Stop and tell the user what is inconsistent if three rounds leave the same line red.

**Done when** `check` prints GREEN, or each remaining RED line has a written explanation (for example, two published sources that disagree), and the held-out check has been compared.

## 5. Export and report

1. Draw bodies with clean lines: build each body's outline from simple shapes measured off the photo (tubes, bosses, plates, housings), with `scripts/shapes.py`, following [references/outlines.md](references/outlines.md). Don't ship `trace.mjs outlines` guesses, which have the wrong shape. Don't trace the photo's edge pixel by pixel either: that keeps every boss, tab and notch.
2. Write `bike.source`: `url` is the manufacturer's page; `notes` carries every source URL, the photo's limits, a numbered **ASSUMPTIONS AND ESTIMATES (verify)** list, disagreements between sources, and the solved figures beside the published ones.
3. `trace.mjs export <trace> --write`, then `pnpm exec prettier --write` on the trace, targets and bike file.
4. `pnpm library:build` and `pnpm test`.
5. Look at it in the app (`pnpm dev`, pick it in the library, run the travel slider) if you have a browser: no body should fold, cross the frame or hit a wheel.
6. Compare the drawn bike with the photo, side by side. It should read as a clean drawing of this frame: every tube, lug, housing and link at its real width, and no bosses, tabs, spikes or notches. A bike that passes every number but looks wrong, or looks noisy, is not finished: fix the shapes (references/outlines.md → Check) and export again.

Then tell the user, briefly:

- travel, leverage curve and anti-squat as solved, beside the published figures;
- which pivots are estimated and how far to trust them;
- which curves are therefore **not** to be relied on;
- what one measurement or better photo would improve it most.

The tracing project is theirs to correct: in the app's "Trace your bike", open the `.trace.json` and load the same photo.
