# Bike library file format

The bike library is a folder of static JSON files, one file per size of one bike model. This page is the contract for anyone writing those files by hand or with an importer.

## Schema and versioning

- **JSON Schema (Draft 2020-12):** served at `/schema/bike.schema.json` (committed at `public/schema/bike.schema.json`). Point your file's `$schema` at it to get editor validation.
- **Source of truth:** the Zod schema in `src/library/bikeSchema.ts`. The JSON Schema is generated from it with `pnpm schema:emit`; CI runs `pnpm schema:check` and fails if the committed file is stale.
- **`schemaVersion`:** every file must carry `"schemaVersion": 1`. Additive, optional fields may be added within a version. Any breaking change (renaming or removing a field, changing a unit or convention, making an optional field required) bumps `schemaVersion` and comes with a migration note in this doc.
- **Rules the JSON Schema can't express:** `defaultConfiguration` must match a configuration `id`, and configuration ids must be unique within a file, and a `suspension` block's references must resolve (see [Suspension](#suspension)). The app and the library build enforce these.
- Unknown properties are rejected, so typos fail validation instead of being silently ignored.

## Folder layout

```
public/bikes/<brand>/<model-year>/<size>.json
```

For example `public/bikes/generic/trail/M.json` or `public/bikes/acme/ridgeline-2025/L.json`. Use lowercase, hyphenated folder names. Leave the year off the folder name when `year` is `null`. All sizes of one model-year live in the same folder.

## Library build and index

`pnpm library:build` scans `public/bikes`, validates every size file against the schema, solves every configuration and writes `public/bikes/index.json` (served at `/bikes/index.json`). It runs automatically before `pnpm dev` and `pnpm build`, and as a CI step.

- **Fails** (exit 1, no index written) on: a file that isn't valid JSON or fails the schema, a file outside the `<brand>/<model-year>/<size>.json` layout, a duplicate brand/model/year/size, a configuration the solver rejects (e.g. a chainstay shorter than the BB drop), or a `suspension` block that breaks a kinematic rule (see [Suspension](#suspension)).
- **Warns** (carries on) when a `published` value is outside the tolerance (see below).

The index is **generated, not committed**: `public/bikes/index.json` is gitignored and rebuilt on every dev start, build and CI run, so it can't go stale. Its shape:

```json
{
  "schemaVersion": 1,
  "brands": [
    {
      "name": "Generic",
      "models": [
        {
          "name": "Trail",
          "year": null,
          "folder": "generic/trail",
          "category": "trail",
          "sizes": [{ "size": "M", "path": "generic/trail/M.json" }]
        }
      ]
    }
  ]
}
```

`folder` and `path` are relative to `/bikes/`. Brands and models are sorted by name (then year); sizes run XXS → XXL, with other names after in natural order.

## Units

- Lengths in **millimetres**, angles in **degrees** from horizontal.
- Decimals are allowed (e.g. `"headAngle": 64.5`).

## Example

```json
{
  "$schema": "/schema/bike.schema.json",
  "schemaVersion": 1,
  "brand": "Generic",
  "model": "Trail",
  "year": null,
  "size": "M",
  "category": "trail",
  "source": { "url": null, "notes": null },
  "defaultConfiguration": "standard",
  "configurations": [
    {
      "id": "standard",
      "label": "Standard",
      "frame": {
        "stack": 625,
        "reach": 470,
        "headAngle": 64.5,
        "seatAngle": 77,
        "headTubeLength": 110,
        "seatTubeLength": 430,
        "chainstayLength": 435,
        "bbDrop": 30
      },
      "fork": { "axleToCrown": 571, "offset": 44, "lowerHeadsetStack": 0 },
      "wheels": {
        "front": { "rim": "29", "tyreWidth": 61 },
        "rear": { "rim": "29", "tyreWidth": 61 }
      },
      "published": { "wheelbase": 1237, "trail": 129 }
    }
  ]
}
```

`category` is one of `xc`, `trail`, `enduro`, `downhill`, `road`, `gravel`, `other`.

## Conventions

- **Stack and reach:** vertical and horizontal distance from the BB centre to the top centre of the head tube.
- **BB drop:** how far the BB centre sits below the **rear** axle centre, positive downwards. This matters for mullets and mixed wheel sizes: manufacturers differ on what they measure drop against, so convert to "below the rear axle" before writing the file.
- **Axle-to-crown (A-C):** measured along the steering axis from the bottom of the head tube **plus** `lowerHeadsetStack`. `lowerHeadsetStack` is optional and defaults to `0`. Set it when the manufacturer's quoted numbers assume an external lower headset cup, so the fork starts that far below the head tube.
- **Fork offset:** perpendicular distance from the steering axis to the front axle.
- **Fork travel:** `fork.travel` is optional, in mm. Set it for a suspension fork, and leave it out for a rigid fork (road, gravel and most cyclocross bikes). When it's set, `axleToCrown` is the A-C at **full extension**, and the frame numbers describe the bike with the fork topped out. Compressing the fork by `t` mm shortens the A-C by `t` along the steering axis. The app then shows a "Front travel" slider (0 to `travel`) and a "Fork travel" readout on the canvas. A bike with `fork.travel` and no rear suspension is a hardtail.
- **Fork spring:** `fork.spring` is optional and only allowed with `fork.travel`. See [Springs](#springs).
- **Seat tube:** a straight tube from the BB at `seatAngle`, `seatTubeLength` long (centre-to-top). Effective vs actual seat angle isn't modelled.
- **Wheels:** `rim` is `"29"`, `"27.5"` or `"26"`. 700c uses `"29"` (same 622 mm bead seat diameter). Front and rear are set separately, so mullets are just different `rim` values.
- **Tyre height ≈ width:** the wheel radius is `(BSD + 2 × tyreWidth) / 2`. Real tyres vary, so derived BB height and trail are only accurate to a few mm.

## Suspension

A full-suspension configuration carries an optional `suspension` block describing its rear linkage. Leave it out for a hardtail (`fork.travel` set) or a fully rigid bike. It lives on the **configuration**, so a mullet configuration can carry its own linkage.

The linkage is a set of named **points**, grouped into rigid **bodies** joined by revolute pivots, and driven by the **shock**. Sliding joints (e.g. Switch Infinity) aren't supported; model a flex-stay as a pivot at the flex point.

### Fields

- **`points`:** named points `{ "x": …, "y": … }` in the frame's own coordinates: BB at the origin, x forward, y up, mm.
- **`bodies`:** `{ "id", "points" }`, each with at least two points. The id `"frame"` is required and reserved for the front frame, which is fixed. A point listed on two or more bodies is a **pivot** joining them.
- **`shock`:** `bodyEye` and `shaftEye` (points, each on a body), `eyeToEye` and `stroke` (mm), and an optional `spring` (see [Springs](#springs)).
- **`rearAxle`:** the rear-axle point. It must be on exactly one body, and not the frame.
- **`caliperBody`:** the body the rear brake caliper is mounted on.
- **`idler`** (optional): `point` (the idler centre), `body` (the frame or the link it's mounted on; `point` must be on that body) and `teeth`. Leave it out when there's no idler on the tension run.
- **`jackshaft`** (optional): `point` (the shaft centre), `body` (the frame or the link it's mounted on; `point` must be on that body), `inputTeeth` and `outputTeeth`. The cranks drive a short **primary chain** from the chainring to the input sprocket; the output sprocket on the same shaft drives the **main chain** to the cog. It can sit alongside an `idler`. Leave it out when the chainring drives the main chain directly.
- **`drivetrain`:** `chainring` and `cogs` (teeth; cogs as positive integers, ascending). With a jackshaft, `chainring` is still the crank chainring.
- **`chips`** (optional): the bike's flip chips. See [Flip chips](#flip-chips).
- **`outlines`** (optional): body silhouettes for drawing. See [Outlines](#outlines).
- **`provenance`** (optional): per point, `{ "source", "uncertainty", "note" }`. `source` is `photo`, `measured`, `typed` (from a published figure) or `estimated`; `uncertainty` is roughly one standard deviation in mm (photo-traced pivots are typically 5–10); `note` is optional. Keys must be known points. The app doesn't use it yet; it records how far a later re-fit may move each point.

### Conventions

- **Reference state:** every point describes the bike at **full extension (top-out) with every chip in its default position**, the same state the frame numbers describe.
- **Rear axle:** at top-out the rear-axle point must sit at x = −√(chainstayLength² − bbDrop²), y = bbDrop, so the linkage and the quoted geometry agree.
- **Wheel travel:** how far the rear axle rises (nominal-frame y) from top-out. **Stroke** is eye-to-eye minus the current shock length.
- **Leverage ratio:** d(wheel travel)/d(stroke).
- **Chain growth:** the change from top-out in the length of the chain's tension run. Sprockets use pitch radii, 12.7 / (2 sin(π/N)); the chainring is centred on the BB and the cog on the rear axle. The chain runs over the top of the chainring and the cog, and round an idler on the side away from the straight chainring-to-cog line (over it when its centre is above that line, under it when below). The run is measured from the bottom of the chainring to the bottom of the cog, both fixed to the front frame; chain growth then locks the cassette to the body carrying the rear axle (the convention Linkage and most brands' charts use), adding r_cog × Δθ, where Δθ is that body's rotation from top-out (counter-clockwise positive, x forward, y up). So a single pivot at the BB grows by r_ring × Δθ whatever the cog, and an idler concentric with the main pivot by r_idler × Δθ. **Pedal kickback** (°) = chain growth × 360 / (chainring teeth × 12.7).
- **Jackshaft chains:** with a jackshaft, chain growth is measured on the **main chain**, with the output sprocket (centred on the posed jackshaft point) in place of the chainring; the idler-side rule uses the output-sprocket-to-cog line. The **primary chain** runs the same way from the bottom of the chainring, over both tops, to the bottom of the input sprocket. The shaft is locked to its own body like the cassette: r_out × Δθ of that body comes off the main chain's growth and r_in × Δθ goes on the primary chain's, so a frame-mounted jackshaft's primary chain never grows and one on a link does. **Pedal kickback** at the cranks (°) = 360 × [g_main / (outputTeeth × 12.7) × inputTeeth / chainring + g_primary / (chainring × 12.7)], where g is each chain's growth in mm; without a jackshaft it reduces to the formula above.
- **CoM height:** BB height at the sag point + 1.2 × stack, held constant over the travel. This is an approximation; the app lets riders override it.
- **Anti-squat** (chain-force-line method): the line through the rear axle perpendicular to its velocity meets the chain's tension segment leaving the cog (cog to idler, or cog to chainring; with a jackshaft, the main chain's segment, cog to idler or cog to output sprocket). A line from the rear contact patch through that point is measured at the front contact patch's x; anti-squat % is that height ÷ CoM height × 100.
  - **Limitation:** with a jackshaft on a moving body, the internal reaction forces the primary and main chains put on that body aren't modelled; anti-squat uses the main chain's force line alone.
- **Anti-rise:** the same measure for the line from the rear contact patch through the `caliperBody`'s instant centre relative to the frame (along the direction perpendicular to its velocity when that body only translates).
- Both are evaluated in the ground stance with the fork at its sag point. Parallel lines give no value (a gap in the chart).

### Kinematic rules

The schema checks references: every point a body, the shock, the rear axle, an idler, a jackshaft or a chip override names exists, an idler's or jackshaft's point is on its body, body ids are unique, the shock eyes are on a body, `caliperBody` names a body, chip ids and each chip's position ids are unique, and each chip's `default` names one of its positions. The library build then checks, as **errors**:

- **Mobility:** without the shock the linkage has exactly one degree of freedom. The Grübler count, 3 × (moving bodies) − 2 × Σ(bodies sharing a point − 1), must be 1.
- **Shock length:** at top-out (default chips) the shock eyes are `eyeToEye` apart, ±0.5 mm.
- **Axle position:** at top-out (default chips) the rear-axle point matches `chainstayLength` and `bbDrop`, ±0.5 mm.
- **Assembly:** for **every** chip combination, the linkage assembles over the full stroke (solved in steps of at most 0.5 mm) without a branch flip: no body may turn more than 5° in one step.
- **Travel:** for every chip combination, wheel travel strictly increases with stroke.
- **Chain runs:** for every chip combination, at every step of the stroke and on every cog, a tangent joins each pair of consecutive sprockets on the main chain (and a jackshaft's primary chain): no sprocket overlaps the next so far that the chain can't run between them.

Messages name the configuration, the chip combination (e.g. `chips "Shock mount: Low"`), the culprit (a point, body or the shock) and the stroke where it failed.

### Flip chips

Each entry in `chips` is one chip: an `id`, a `label`, the `default` position id, and two or more `positions`. Each position has an `id`, a `label` and `points`: overrides `{ "x", "y" }` for existing points, in the same reference coordinates as `points`.

- **Overrides move points.** An override replaces where a point sits on **every** body that lists it, so overriding a pivot moves it on both bodies it joins. Points a position doesn't name keep their `points` value.
- **The default position** describes the reference state, so it normally has no overrides (`"points": {}`).
- **Re-assembly.** For any other position, the app re-assembles the linkage at shock length = `eyeToEye`, starting from the reference pose, to find that combination's own top-out. A chip on a shock mount therefore changes the top-out geometry (rear-axle height, so head angle and BB height) as well as the leverage curve. Wheel travel is measured from that combination's top-out.
- **Combinations.** Chips are independent: the app offers one control per chip, and the combinations are every pairing of positions (two 2-position chips give 4). The build checks them all.

The generic trail seed has a high/low shock-mount chip. "Low" moves the frame shock eye 3 mm along the shock axis, away from the rocker eye: at top-out the rocker must turn to keep the eyes 210 mm apart, which raises the rear axle about 8.5 mm relative to the frame. The bike sits about 5 mm lower with a head angle about 0.4° slacker, and has about 1.5 mm less travel.

```json
"chips": [
  {
    "id": "shockMount",
    "label": "Shock mount",
    "default": "high",
    "positions": [
      { "id": "high", "label": "High", "points": {} },
      { "id": "low", "label": "Low", "points": { "shockFrameEye": { "x": 133.6, "y": 242 } } }
    ]
  }
]
```

### Outlines

`outlines` gives bodies a silhouette, drawn instead of the default tubes and plates. Each entry is `{ "body", "path", "holes" }`:

- **`body`:** the body the outline belongs to. It moves with that body.
- **`path`:** the closed outline, at least 3 vertices, in order round the shape.
- **`holes`** (optional): cut-outs, each a ring of at least 3 vertices. The outline is filled even-odd, so holes show through.

A body can have more than one outline. The app smooths each ring with a closed Catmull-Rom curve through its vertices, so a few dozen vertices give a smooth shape. All bikes share one neutral theme: the frame darker, moving bodies a mid tone, both with a thin edge stroke. Pivots, the chip-pivot highlight, axle paths, the chain and the shock are drawn on top. A frame outline also replaces the front-triangle tubes.

**Vertices are anchored**, not absolute. Each is `{ "a", "b", "u", "v" }`: two anchor names and coordinates in the frame where the vector from `a` to `b` is the unit x-axis and its perpendicular, turned 90° anticlockwise, the y-axis:

```
d = B − A
P = A + u·d + v·(−d.y, d.x)
```

and, inverting it for an absolute point P, with w = P − A:

```
u = (w.x·d.x + w.y·d.y) / |d|²
v = (w.y·d.x − w.x·d.y) / |d|²
```

The map is a similarity transform of the two anchors, so:

- A link outline anchored to the link's own points follows the link's rigid motion exactly through the travel, and follows its pivots when they're edited or moved by a chip.
- The `frame` body may also anchor to the geometry landmarks `bb`, `headTubeTop`, `headTubeBottom` and `seatTubeTop` (the solver's points for the configuration). A frame outline anchored to them stretches when reach, stack, head angle or seat tube change, and stays attached.

The schema checks that `body` exists, each anchor is a point on that body (or, for `frame`, a landmark), `a` and `b` differ, and each ring has at least 3 vertices. Don't compute anchors by hand: the tracing tool exports them. Pick anchors near the vertex and well apart, so a small pivot edit doesn't swing distant vertices.

```json
"outlines": [
  {
    "body": "rocker",
    "path": [
      { "a": "rockerPivot", "b": "shockRockerEye", "u": -0.2, "v": 0.3 },
      { "a": "rockerPivot", "b": "seatstayPivot", "u": 1.1, "v": 0.2 },
      { "a": "seatstayPivot", "b": "shockRockerEye", "u": 0.5, "v": -0.4 }
    ]
  }
]
```

### Worked example: a Horst 4-bar

The generic trail bike (`generic/trail/M.json`): chainstay 435, BB drop 30, so the rear axle sits at (−433.964, 30). A chainstay runs from the main pivot to a Horst pivot just ahead of and below the axle; the seatstay carries the axle and drives a rocker on the seat tube, which compresses a near-upright 210 × 55 air shock against a gusset at the BB junction, in front of the seat tube. That gives about 140 mm of travel, with a leverage ratio falling steadily from 2.85 to 2.36 (17% progressive).

```json
"suspension": {
  "points": {
    "mainPivot": { "x": -55, "y": 65 },
    "horstPivot": { "x": -392, "y": 12 },
    "rearAxle": { "x": -433.964, "y": 30 },
    "seatstayPivot": { "x": -148.9, "y": 344.8 },
    "rockerPivot": { "x": -40, "y": 318.5 },
    "shockFrameEye": { "x": 37.4, "y": 148.4 },
    "shockRockerEye": { "x": 8.1, "y": 356.4 }
  },
  "bodies": [
    { "id": "frame", "points": ["mainPivot", "rockerPivot", "shockFrameEye"] },
    { "id": "chainstay", "points": ["mainPivot", "horstPivot"] },
    { "id": "seatstay", "points": ["horstPivot", "rearAxle", "seatstayPivot"] },
    { "id": "rocker", "points": ["rockerPivot", "seatstayPivot", "shockRockerEye"] }
  ],
  "shock": { "bodyEye": "shockFrameEye", "shaftEye": "shockRockerEye", "eyeToEye": 210, "stroke": 55 },
  "rearAxle": "rearAxle",
  "caliperBody": "seatstay",
  "drivetrain": { "chainring": 32, "cogs": [10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 52] }
}
```

Mobility: three moving bodies (3 × 3 = 9) and four pivots joining two bodies each (`mainPivot`, `horstPivot`, `seatstayPivot`, `rockerPivot`: 2 × 4 = 8), so 9 − 8 = 1. The shock eyes are 210.0 mm apart, within ±0.5 of `eyeToEye`. The file also has the shock-mount chip, the shock's air spring and a silhouette for each body (`outlines`), left out here.

## Springs

`shock.spring` and `fork.spring` describe each end's spring. Both are optional; leaving one out means a **coil**, and the app then recommends a rate. A fork spring needs `fork.travel`.

- **Coil:** `{ "type": "coil" }`. Force is rate × stroke, with no preload.
- **Air:** `{ "type": "air", … }` with these fields:
  - `pistonDiameter` (mm): the piston area is A = π × (pistonDiameter / 2)².
  - `positiveLength` (mm): the positive chamber's length at top-out, before spacers.
  - `negativeLength` (mm): the negative chamber's length at top-out.
  - `spacerVolume` (cm³): the volume one spacer takes out of the positive chamber.
  - `spacers` and `maxSpacers`: how many spacers are fitted, and the most the chamber takes. Whole numbers, with `spacers` ≤ `maxSpacers`.
  - `polytropicIndex` (optional, default 1.3) and `equalisationStroke` (optional, mm, default 0).

The air model, with s the stroke (or fork travel) and P the set (gauge) pressure:

- The positive chamber holds A × positiveLength − spacers × spacerVolume at top-out, set to P plus atmospheric pressure (101.325 kPa). It follows P × Vⁿ = constant as the stroke shrinks it by A × s.
- The negative chamber holds A × (negativeLength + s). It equalises with the positive chamber at `equalisationStroke`, and follows the same law from there.
- Force = (P⁺ − P⁻) × A. Shaft area and the air that moves at equalisation are ignored.

The schema also checks that the positive chamber outlasts the full stroke or fork travel with every spacer fitted.

The app recommends a coil rate or an air pressure (in psi, by root search) that sags the rider to the target. Rider weight × g is shared between the ends by the rear bias; the rear wheel force is the shock force ÷ the leverage ratio, and the fork is 1:1.

**Default air chambers.** When a rider switches an end from coil to air and the file has no air spring there, the app uses these **approximate** chambers, labelled "approximate" in the UI:

|       | pistonDiameter | positiveLength       | negativeLength | spacerVolume | spacers / max |
| ----- | -------------- | -------------------- | -------------- | ------------ | ------------- |
| Shock | 36 mm          | 2.2 × stroke + 10 mm | 20 mm          | 3 cm³        | 0 / 6         |
| Fork  | 28 mm          | travel + 70 mm       | 40 mm          | 8 cm³        | 0 / 4         |

They're tuned so a 60–100 kg rider gets about 100–350 psi in the shock and 50–150 psi in the fork. Real chambers differ, so give a bike its own `spring` when you know it.

```json
"shock": {
  "bodyEye": "shockFrameEye",
  "shaftEye": "shockRockerEye",
  "eyeToEye": 210,
  "stroke": 55,
  "spring": {
    "type": "air",
    "pistonDiameter": 36,
    "positiveLength": 131,
    "negativeLength": 20,
    "spacerVolume": 3,
    "spacers": 1,
    "maxSpacers": 6
  }
}
```

## Configurations (flip chips, mullets)

Each file has one or more `configurations`. Chips in a rear linkage are first-class: put them in `suspension.chips` (see [Flip chips](#flip-chips)), not in separate configurations. Configurations are for everything else: wheel-size variants such as a mullet, fork variants, headset angle-set cups, and chips on a hardtail or rigid bike. Each configuration has **full** geometry: `frame`, `fork`, `wheels` and its own `suspension`. Don't write deltas. Give each one a stable `id` (e.g. `"high"`, `"mullet"`) and a human `label` (e.g. `"Mullet"`). `defaultConfiguration` names the manufacturer's standard setup.

## The `published` block

An optional per-configuration block of numbers the manufacturer quotes: `wheelbase`, `trail`, `bbHeight`, `effectiveTopTube`, `frontCentre`. Every field is optional. The app doesn't display them; the library build solves each configuration and **warns** when a published value differs from the solver by more than ±5 mm (lengths) or ±0.2° (angles). The tolerances live in `TOLERANCES` in `src/library/crossCheck.ts`. A warning usually means a typo, a different measuring convention (check BB drop and `lowerHeadsetStack`), or tyre-size approximation.

All derived values are measured with the bike standing on flat ground on both tyres, except effective top tube, which is `reach + stack / tan(seatAngle)` in the nominal frame, as manufacturers quote it.

## Tracing projects

A tracing project (`tracing/<brand>/<model-year>/<size>.trace.json`) records how a bike file's points were traced from a side-on photo, so the trace can be reopened and re-fitted. Its JSON Schema is `public/schema/trace.schema.json`, emitted from `src/tracing/traceSchema.ts` alongside the bike schema. Photos are never committed; `photo` identifies one by `url`, `filename`, pixel `width` and `height`, and `sha256`.

Pixel coordinates are the photo's own (origin top-left, y down); mm coordinates are the bike file's (BB at the origin, y up).

- **`traceVersion`:** `2`. A version 1 project is upgraded as it is read: its calibration `wheelbase` becomes `geometry.published.wheelbase` if none is published (and is dropped otherwise), and its `tyreTop`, `tyreBottom` and `wheelDiameter` become the front tyre's.
- **`bike`**, **`configuration`:** the bike file's identity fields, and the id and label of the traced configuration.
- **`templateId`** (optional): the id of the topology template picked in the tracer.
- **`photo`:** as above, or `null` for a project opened from a bike file.
- **`calibration`:** `landmarks`, pixel clicks of `rearAxle`, `frontAxle`, `bb`, `headTubeTop`, `headTubeBottom`, `shockBodyEye`, `shockShaftEye`, `frontTyreTop`, `frontTyreBottom`, `rearTyreTop` and `rearTyreBottom` (any subset); and `dimensions`, known lengths in mm: `chainstay` (rear axle to BB), `eyeToEye` (shock eyes), and `frontTyreDiameter` and `rearTyreDiameter` (each tyre's outer diameter, top to bottom; not the rim size). There is no calibration wheelbase: the published one is used (see [Fitting](#fitting)). Optionally `geometry`: the photographed bike's `frame`, `fork` and `wheels`, when the photo shows another size or wheel setup than the one traced (see [Photos of another size](#photos-of-another-size)).
- **`points`:** clicked point positions, in pixels.
- **`typed`:** exact positions in mm. They win over clicks and stay fixed in the fit.
- **`provenance`:** per point, as in the bike file.
- **`constraints`:** `{ "a", "b", "length", "tolerance" }`, known distances in mm, such as a link length.
- **`topology`** (optional until picked): the suspension block without `points`, `outlines`, `provenance` and `drivetrain`.
- **`outlines`:** per body, a `path` and optional `holes`, in pixels.
- **`geometry`:** the configuration's `frame`, `fork`, `wheels`, optional `published`, and the suspension `drivetrain`.

The schema checks that every constraint end and provenance key is clicked or typed, that constraints join two different points, and that outlines name topology bodies. A project holds a trace in progress, so it may have topology body points still to place, a body with fewer than 2 points, or a fork spring its travel outgrows; exporting the bike file checks those.

### Fitting

1. **Calibration** maps pixels to mm with a least-squares similarity (scale, rotation, translation). The `bb`, `rearAxle`, `frontAxle`, `headTubeTop` and `headTubeBottom` clicks are matched to where the geometry puts them; known dimensions add scale terms between their two clicks. So does `geometry.published.wheelbase`, between the two axle clicks, unless the photo shows another bike (`calibration.geometry`). A tyre with no diameter given uses an estimate: its rim's bead seat diameter (29" 622, 27.5" 584, 26" 559 mm) plus twice its tyre width, from the photographed bike's wheels. The estimate is never written to the file. It needs at least two matched landmarks, and reports the RMS, each landmark's residual and each scale term's residual (the wheelbase's as `wheelbase`) in mm.
2. **The point fit** adjusts the clicked points (mapped to mm) to honour the constraints, minimising Σ(displacement ÷ uncertainty)² + Σ(constraint residual ÷ tolerance)². A click's uncertainty comes from its provenance (5 mm without one); typed points and zero-uncertainty points don't move. It reports each constraint's fitted distance and residual.

A project with `photo: null` isn't calibrated: its pixels are mm with y flipped (`x_px = x_mm`, `y_px = −y_mm`).

### Photos of another size

Press photos often show a different size, or a mullet where the traced size is full 29. Give the photographed bike's geometry as `calibration.geometry`, and:

- **Calibration** matches the landmark clicks to where _that_ geometry puts them, so the photo is scaled and levelled correctly.
- **Points** are assumed shared between sizes, which holds for most rear ends. Type any that differ, at least the rear axle at the traced size's chainstay and BB drop.
- **Outlines** are anchored where the photographed bike's frame landmarks and rear axle sit, then resolved on the traced bike. A frame outline stretches onto the traced size's head tube and seat tube, and the rear axle's body follows the typed axle.

### Export and import

`src/tracing/convert.ts` turns a project into a one-configuration bike file:

1. Calibrate (skipped when nothing is clicked and there are no outlines).
2. Fit the points. Every clicked and typed point becomes a suspension point, rounded to 0.001 mm.
3. Anchor each pixel outline to its body: each vertex to its nearest anchor and the next nearest at least 1 mm from it (for `frame`, the frame landmarks count as anchors). `u` and `v` are rounded to 6 decimals. With `calibration.geometry`, the vertices are anchored among the photographed bike's anchors, but the pair is the one nearest where the vertex lands on the traced bike, so a re-imported bike file re-anchors to the same pairs. A vertex where no pair settles (the nearest pair swaps as the photographed bike stretches onto the traced one) gets a warning; move it a little.
4. Copy the provenance.
5. Check the traced rear axle (with the default chips) against `chainstayLength` and `bbDrop`. If it is more than ±0.5 mm from where they put it, both are re-derived from the axle (to 0.1 mm) with a warning; type the rear axle to keep published numbers instead.
6. Validate with the bike file parser (failures are errors), then solve the geometry and run the library build's suspension checks (failures are warnings).

Without a topology the export has no suspension block. Importing a bike file opens one configuration (the default unless another is chosen) as a project with every point typed, no photo, no clicks, the provenance kept and the outlines resolved back to (y-flipped) mm. Exporting it again reproduces the configuration, except that outlines are re-anchored to their nearest anchors.

### Templates

`src/tracing/templates.ts` offers starting topologies with default 29er positions that assemble, sweep and pass the library rules: single pivot with flex stays (the generic XC's layout), Horst 4-bar (the generic Trail's layout), short-link VPP/DW, 6-bar, high pivot + idler, and a frame-mounted jackshaft. Applying one records its id as `templateId`, sets the project's topology and nothing else, so it works before calibration; the project's drivetrain is kept. Template points not yet clicked or typed show as ghosts at the template's positions, shifted so its rear axle lands on the traced one, and a bike file can't be exported until every one is placed.
