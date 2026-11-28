# Targets, check and fit

## Targets file

`tracing/<brand>/<model-year>/<size>.targets.json`:

```json
{
  "sag": 30,
  "cog": 21,
  "targets": [
    {
      "metric": "wheelTravel",
      "value": 150,
      "tolerance": 3,
      "kind": "published",
      "source": "https://..."
    },
    {
      "metric": "progression",
      "value": 22,
      "tolerance": 3,
      "kind": "published",
      "source": "https://..."
    },
    {
      "metric": "axleRearwardAtTravel",
      "travel": 100,
      "value": 12,
      "tolerance": 3,
      "kind": "curve",
      "source": "https://..."
    },
    {
      "metric": "antiSquat",
      "value": 110,
      "tolerance": 15,
      "kind": "published",
      "source": "https://..."
    }
  ]
}
```

| metric                                    | meaning                                                                      |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| `wheelTravel`                             | vertical rear-axle travel over the full stroke (mm)                          |
| `leverageStart`, `leverageEnd`            | leverage ratio at top-out and bottom-out                                     |
| `leverageAtTravel`                        | leverage ratio at `travel` mm                                                |
| `leverageAverage`                         | travel ÷ stroke (follows from the two published numbers: not extra evidence) |
| `progression`                             | (start − end) ÷ start, %                                                     |
| `axleRearwardAtTravel`, `axleRearwardMax` | mm behind the top-out position                                               |
| `antiSquat`, `antiRise`                   | %, at `travel` mm or at sag when omitted                                     |
| `chainGrowth`, `kickback`                 | mm and degrees, same                                                         |

- `tolerance` is how well the source pins the value: about 1–2% of travel, 0.05–0.1 of ratio, 3 points of progression, 10–20 points of anti-squat.
- `sag` is percent of shock stroke (default 30); `cog` the sprocket teeth used for chain metrics.
- `holdout: true`: compared and reported by `check`, never fitted and never RED. Use it for held-out facts.
- Targets describe the default chips. Add `"chips": { "<chipId>": "<positionId>" }` to a target for another position.
- `photoStroke`: `"fit"`, or a number of mm, for a sagged photo. Omit for top-out.
- `hold`: point names `fit` must not move.
- `kind`: `published`, `curve` (read off a graph) or `assumed` (typical of the layout). Assumed targets shape the answer but prove nothing: report them as assumptions.

## When check is red

| Line                                           | Likely cause                                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| published value disagrees                      | BB drop convention, wrong column or size, guessed fork length (research.md)                        |
| calibration RMS, one landmark off              | placement, another size, sag (placing-points.md)                                                   |
| `Linkage has N degrees of freedom`             | a pivot missing from one of its bodies, or a body too many                                         |
| shock eyes not `eyeToEye` apart                | eye clicks wrong, wrong shock size, or no shock constraint                                         |
| does not assemble / rotates N° in one step     | the named pivot is misplaced, links near a straight line (toggle), or a point is on the wrong body |
| travel stops increasing                        | shock mounted to the wrong body, or links crossed the wrong way                                    |
| rear axle traced away from geometry            | type the rear axle                                                                                 |
| travel far from target                         | wrong shock stroke, wrong body for a shock end, or a short link misplaced (short links dominate)   |
| leverage curve slopes the wrong way            | shock-driving pivot positions, or the layout                                                       |
| implausible leverage curve                     | a near-toggle: check the shortest link's two pivots                                                |
| point more than 2 uncertainties from the photo | the fit needed it elsewhere: the layout, a target or another pivot is wrong                        |

## Fit

```
node $S/trace.mjs fit <trace> --targets <targets>            # dry run
node $S/trace.mjs fit <trace> --targets <targets> --write    # store in "typed"
```

It moves every point whose provenance source is not `typed` (and not in `hold`), minimising: distance from the photo click ÷ uncertainty, target error ÷ tolerance, constraint error ÷ tolerance, and keeping the shock eyes `eyeToEye` apart. Clicks in `points` stay as the record of the photo, so fitting again starts from the same evidence. `typed` entries it wrote override the clicks on export: **after moving a click, re-run fit** (or delete that point's `typed` entry).

Run it only once the layout is right and the visible points are placed: with few targets and loose points it will happily produce a wrong linkage that scores well.

Read its output:

- **off photo**: more than about 2 uncertainties means a contradiction. Look at that bolt again.
- **spread**: several different solutions score about the same, so the data does not determine that point. Get another fact or measurement, or report it as unknown. A zero spread only means the search agreed, not that the pivot is right.
- Check what was not targeted (held-out fact, anti-squat, axle path, the pose in the overlay). Travel and leverage targets alone leave anti-squat and anti-rise nearly free.

Use `--starts 40` for six-bars or many estimated points. Fewer estimated points beats more starts.

## Flip chips and other setups

Flip chips go in `topology.chips`, with override points in **mm** (see library-format.md). Solve the default first. `check` prints its points in mm, and each position's top-out head angle, BB height, BB drop and chainstay. Set each override from those points so the position reproduces the published changes, moving the point the real hardware moves. Then compare travel across positions: a spread the maker doesn't quote suggests the offset runs the wrong way. `fit` shifts an override along with its point but does not solve it. If the real chip cannot be expressed (it moves a pivot on one body only), use an equivalent and say so.

- Unknown setting on the user's bike: make the maker's neutral or stock position the default and say it was assumed.
- Figures published only for a non-default position: target them with `"chips"`.
- A chip with many positions (two inserts making a grid): model those with published geometry, usually the ends and the middle, and say the rest were left out.

A different wheel size or fork is another **configuration**: copy the trace, give it a new `configuration.id`, change `geometry`, and export it too; `export` adds it to the same bike file (`--replace` overwrites one).

Another size of a bike already traced: copy the trace, set the new `geometry`, put the photographed size's geometry in `calibration.geometry`, and update the typed rear axle.
