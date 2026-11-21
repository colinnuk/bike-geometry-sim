# Bike library file format

The bike library is a folder of static JSON files, one file per size of one bike model. This page is the contract for anyone writing those files by hand or with an importer.

## Schema and versioning

- **JSON Schema (Draft 2020-12):** served at `/schema/bike.schema.json` (committed at `public/schema/bike.schema.json`). Point your file's `$schema` at it to get editor validation.
- **Source of truth:** the Zod schema in `src/library/bikeSchema.ts`. The JSON Schema is generated from it with `pnpm schema:emit`; CI runs `pnpm schema:check` and fails if the committed file is stale.
- **`schemaVersion`:** every file must carry `"schemaVersion": 1`. Additive, optional fields may be added within a version. Any breaking change (renaming or removing a field, changing a unit or convention, making an optional field required) bumps `schemaVersion` and comes with a migration note in this doc.
- **Rules the JSON Schema can't express:** `defaultConfiguration` must match a configuration `id`, and configuration ids must be unique within a file. The app and the library build enforce both.
- Unknown properties are rejected, so typos fail validation instead of being silently ignored.

## Folder layout

```
public/bikes/<brand>/<model-year>/<size>.json
```

For example `public/bikes/generic/trail/M.json` or `public/bikes/acme/ridgeline-2025/L.json`. Use lowercase, hyphenated folder names. Leave the year off the folder name when `year` is `null`.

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
      "published": { "wheelbase": 1230, "trail": 125 }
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
- **Seat tube:** a straight tube from the BB at `seatAngle`, `seatTubeLength` long (centre-to-top). Effective vs actual seat angle isn't modelled.
- **Wheels:** `rim` is `"29"`, `"27.5"` or `"26"`. 700c uses `"29"` (same 622 mm bead seat diameter). Front and rear are set separately, so mullets are just different `rim` values.
- **Tyre height ≈ width:** the wheel radius is `(BSD + 2 × tyreWidth) / 2`. Real tyres vary, so derived BB height and trail are only accurate to a few mm.

## Configurations (flip chips, mullets)

Each file has one or more `configurations`. A flip-chip position, a mullet setup, or a combination of chips is a separate configuration with **full** geometry: `frame`, `fork` and `wheels`. Don't write deltas. Give each one a stable `id` (e.g. `"high"`, `"low-mullet"`) and a human `label` (e.g. `"Low / Mullet"`). `defaultConfiguration` names the manufacturer's standard setup.

## The `published` block

An optional per-configuration block of numbers the manufacturer quotes: `wheelbase`, `trail`, `bbHeight`, `effectiveTopTube`, `frontCentre`. Every field is optional. The app doesn't display them; the library build solves each configuration and **warns** when a published value differs from the solver by more than ±5 mm (lengths) or ±0.2° (angles). A warning usually means a typo, a different measuring convention (check BB drop and `lowerHeadsetStack`), or tyre-size approximation.

All derived values are measured with the bike standing on flat ground on both tyres, except effective top tube, which is `reach + stack / tan(seatAngle)` in the nominal frame, as manufacturers quote it.
