# Placing points on the photo

## Identify the layout

`src/tracing/templates.ts` holds starting topologies with a description of where each point sits on a real bike: single pivot with flex stays, plain single pivot, Horst 4-bar, short-link (VPP/DW), 6-bar, high pivot with idler, jackshaft. Pick the closest and copy its `topology` (bodies, shock, rearAxle, caliperBody, idler, jackshaft), then change it to match the bike. Replace the shock's `eyeToEye` and `stroke` with the real ones.

Decide each of these from the photo and the research, not from the layout's name:

- Which body carries the rear axle? (A pivot on the chainstay ahead of the axle puts it on the seatstay; no pivot there, or one above the axle, puts it on the chainstay or swingarm.)
- What does each end of the shock bolt to? A shock end that moves is not on `frame`.
- Which body holds the brake caliper?
- Rules: `frame` is one body; a point on two bodies is a pivot; the Grübler count must be 1 (3 × moving bodies − 2 × joints). A flex stay is a pivot at the flex point. A sliding joint or sliding shock extender cannot be expressed: choose the closest pin-joint equivalent and say so.

## Build the trace

Start from `look.py info <photo>` (the `photo` block) and this skeleton. `docs/library-format.md` → Tracing projects defines every field; `public/schema/trace.schema.json` is the schema.

```json
{
  "$schema": "/schema/trace.schema.json",
  "traceVersion": 2,
  "bike": {
    "brand": "",
    "model": "",
    "year": 2026,
    "size": "L",
    "category": "trail",
    "source": { "url": null, "notes": null }
  },
  "configuration": { "id": "standard", "label": "Standard" },
  "photo": { "...": "from look.py info" },
  "calibration": { "landmarks": {}, "dimensions": {} },
  "points": {},
  "typed": {},
  "provenance": {},
  "constraints": [],
  "topology": {},
  "outlines": [],
  "geometry": {
    "frame": {},
    "fork": {},
    "wheels": {},
    "published": {},
    "drivetrain": { "chainring": 32, "cogs": [10, 12, 14] }
  }
}
```

- `points`: **pixels** in the photo, y down. Every pivot, shock eye and the rear axle.
- `typed`: **mm**, BB origin, x forward, y up. Overrides the click. Put the rear axle here at x = −√(chainstay² − bbDrop²), y = bbDrop, with provenance `typed`.
- `constraints`: `{ "a", "b", "length", "tolerance" }` for tape measurements and published link lengths. Add the shock: its eyes, length = eye-to-eye, tolerance 0.5.
- `provenance`: for every point, `{ "source", "uncertainty", "note" }`.

| source      | meaning                                  | uncertainty (mm) | `fit` moves it? |
| ----------- | ---------------------------------------- | ---------------- | --------------- |
| `typed`     | from a published figure                  | 0.5              | no              |
| `measured`  | measured on the bike                     | 1–3              | slightly        |
| `photo`     | bolt or axle clearly visible             | 4–8              | within reason   |
| `estimated` | hidden behind a guard, link or chainring | 15–30            | yes             |

A hidden pivot still gets a pixel guess in `points`: it is the anchor `fit` works from. In `note`, say what you saw or why you put it there.

## Reading pixel positions

Never read a position off the whole photo: it is downscaled and you will be tens of mm out.

1. `look.py grid` to find roughly where each feature is.
2. `look.py crop <photo> X Y out.png --size 160` round it. Grid labels are original pixels.
3. Click the **centre of the bolt or hub**, to the nearest pixel. If the feature is near the crop's edge, crop again centred on it.
4. After placing a group, draw the overlay (below) and compare each mark with the pixel under it.

One photo pixel is typically 1–2 mm.

What pivots look like: round bolt heads or dust caps where two parts overlap. Paint seams, cable bosses, bottle bolts and decals mimic them; a pivot needs two parts that rotate relative to each other. Shock eyes are the centres of the mounting bolts, not the ends of the shock body: find the bolt where the frame tab, link or yoke wraps round the shock. Dials, valves and dots on the shock body mimic it. `check` prints the clicked eye distance beside the shock's eye-to-eye: more than 5 mm apart means look again before a fit absorbs it. The BB is the spindle centre (centre of the crank bolt), not the chainring's outline.

## Calibration landmarks

In `calibration.landmarks`, as pixels: `bb`, `rearAxle`, `frontAxle`, `headTubeTop`, `headTubeBottom` (centres of the tube's ends, on the steering axis), `shockBodyEye`, `shockShaftEye`, `frontTyreTop`, `frontTyreBottom`, `rearTyreTop`, `rearTyreBottom`. At least `bb`, both axles and both head tube ends. Dimensions: `eyeToEye`; tyre diameters only if measured. Tyre edge landmarks are optional: drop them if they pull the axles off their hubs.

Read the residuals from `check`:

- One landmark far off: it was placed wrongly. Crop it again.
- Head tube and BB agree but axles don't: the bike is **sagged**, or the chart numbers are wrong for this setup. See below.
- Everything off proportionally: the photo shows **another size**. Compare the head tube length and wheelbase in the photo with each size's chart. Put the photographed size's `frame`, `fork`, `wheels` in `calibration.geometry`, keep the wanted size in `geometry`, and type the rear axle (rules in `docs/library-format.md`).
- Errors that grow away from the centre: lens distortion or an angled shot. Widen uncertainties and say so.

### A sagged photo

Points in the file describe the bike at **top-out**. If the photo was taken with a rider, or the bike settled under its own weight (axles closer to BB height than the chart says, shock eyes closer than eye-to-eye):

1. Leave `rearAxle`, `frontAxle` and tyre landmarks out of calibration; use `bb`, head tube and a known length.
2. Keep every click in `points` as photographed, including the rear axle (its top-out position stays in `typed`).
3. Set `"photoStroke": "fit"` in the targets file. `fit` then solves for the shock stroke at which the photo was taken and returns top-out points.

Outlines traced on such a photo are in the sagged pose; use the guessed ones for moving bodies.

## Verify by overlay

```
node $S/trace.mjs check <trace> --overlay tracing/photos/work/o.json
python $S/look.py overlay <photo> tracing/photos/work/o.json tracing/photos/work/o.png
python $S/look.py overlay <photo> tracing/photos/work/o.json tracing/photos/work/z.png --at X Y --size 300
```

Yellow = your landmarks, cyan = clicks, magenta crosses and lines = the exported linkage, green = where the geometry puts the frame and wheels. Check: green wheels sit on the tyres, green head tube lies on the head tube, every magenta cross is on its bolt, every magenta body lies along real material.
