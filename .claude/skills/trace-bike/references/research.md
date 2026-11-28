# Researching a bike

Search for the exact model **year and generation**: names are reused across redesigns with different linkages. Confirm the photo matches (shock position, link shapes) before trusting a page.

## Geometry

Preference order: the manufacturer's chart for the size → the manufacturer's press or media kit, or PDF manual (search for these by name: they can carry the only official leverage and anti-squat graphs) → a geometry database (Geometry Geeks, Bike Insights, 99spokes) → a review that reprints the chart. Cross-check two where you can and record disagreements.

- If a site refuses automated reads, use another source and say the manufacturer's page was not verified. If a chart is drawn by JavaScript, read it in a browser.
- Charts often have a column per flip-chip position and per wheel setup. Take the one matching your configuration; never mix columns.

### Mapping to `frame`, `fork`, `wheels`

| Schema field       | Usual chart name       | Watch for                                                                                                                                      |
| ------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `reach`, `stack`   | Reach, Stack           | Adjustable headsets: take the stock position.                                                                                                  |
| `headAngle`        | Head tube angle        |                                                                                                                                                |
| `seatAngle`        | Seat tube angle        | Prefer the effective angle, which is what makes effective top tube agree.                                                                      |
| `headTubeLength`   | Head tube              |                                                                                                                                                |
| `seatTubeLength`   | Seat tube              | Centre-to-top.                                                                                                                                 |
| `chainstayLength`  | Chainstay, rear centre | Axle to BB in a straight line. Often differs by size. On a suspension bike, quoted unsagged.                                                   |
| `bbDrop`           | BB drop, BB offset     | Below the **rear** axle, positive down. Mullets are often quoted to the front axle. If only BB height is given: rear wheel radius − BB height. |
| `fork.axleToCrown` | Fork length, A-C       | At full extension. Rarely on the bike chart: use the fork maker's chart for that model, travel and wheel size.                                 |
| `fork.offset`      | Offset, rake           |                                                                                                                                                |
| `fork.travel`      | Fork travel            |                                                                                                                                                |
| `wheels.*`         | Tyre spec              | `tyreWidth` in mm (2.4 in ≈ 61).                                                                                                               |

Rear wheel radius = (bead seat diameter + 2 × tyre width) / 2, with 622 (29), 584 (27.5), 559 (26).

Put every quoted `wheelbase`, `bbHeight`, `trail`, `frontCentre` and `effectiveTopTube` in `geometry.published`. They are not used to solve the bike (the wheelbase also helps scale the photo), so they are your independent test of the numbers above. `check` flags a gap over 5 mm: look for a wrong BB drop convention, a headset cup (`lowerHeadsetStack`), or a guessed fork length first. A guessed `axleToCrown` may be adjusted until wheelbase and BB height agree; record that it was derived.

## Suspension

Facts to find, roughly from most to least often published:

1. Rear travel, shock eye-to-eye × stroke, shock type (air or coil). Spec sheets, frame manual, shock-fit guides from shock makers or coil-spring and bearing sellers.
2. Layout name and what drives the shock (Horst link, VPP, DW, flex stay, high pivot with idler, 6-bar).
3. Progression %, starting and ending leverage ratio.
4. Axle path (mm rearward, at what travel), anti-squat at sag, anti-rise.
5. Flip chips: which pivot or mount moves, and the resulting changes in angle, BB height and chainstay.
6. Drivetrain: chainring, cassette cogs, idler or jackshaft tooth counts.

Where to look: the manufacturer's technology page, press release and frame service manual (pivot hardware diagrams show the layout, including pivots the photo hides); launch reviews and long-term tests; independent kinematic analyses and published graphs; patents for unusual layouts; rider forums and bearing-kit listings (they count the pivots).

- The manufacturer's figures outrank an independent analysis. When two curves disagree, target the maker's and record both.
- Reading a graph: screenshot it in a browser into `tracing/photos/work/`, then `look.py crop` it. Take the pixel positions of two labelled gridlines on each axis and interpolate. Read every value before the first `fit`. If you later re-read one, record both readings and why.
- A published graph is a source: read values off it at start, sag and end, label them `"kind": "curve"`, and give them a wider tolerance than quoted numbers.
- Note how a figure was defined. Anti-squat depends on sag, cog, chainring and centre-of-mass assumptions; this app's centre of mass is approximate, so absolute values often differ by 10–20 points. Progression may mean percent of the start ratio or a difference in ratio.
- Paywalled or members-only data stays unread. Ask the user if they have it.
- "Not found" is a valid result. A value from a similar or older bike is an assumption, labelled `"kind": "assumed"`, never a published figure.

## Shock and fork springs

A missing `spring` means **coil**, so every air shock and air fork needs one. Without published chamber dimensions, use the app's approximate chambers (`docs/library-format.md` → Default air chambers) and list them as assumptions. The trace holds these under `topology.shock.spring` and `geometry.fork.spring`.

## Keeping track

Cite only pages you opened; mark a figure seen only in a search summary as unverified. If the photo's build or colour doesn't match the stated year, tell the user.

Keep a running list: value, URL, date read, and any source that disagrees. It becomes `bike.source.notes`. Report facts in your own words and numbers; don't paste page text or save a site's images into the repo.
