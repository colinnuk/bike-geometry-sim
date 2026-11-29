# Drawing body outlines

The app draws each body as a flat silhouette. Aim for **clean lines**: a simplified, technical-drawing version of the real part. It should be recognisably this bike, but with no photographic detail.

- **Keep:** every tube at its real width and angle, lugs and junctions as smooth plates, pivot bosses, a gearbox or motor housing, the shock bracket, and the shape of each link.
- **Leave out:** bottle and accessory bosses, rails, cable ports, brake and derailleur tabs, seat-collar clamps, ribs, small windows, logos, and edge noise from the photo. Sharp corners become small fillets.

Two approaches fail, and both have shipped before. `trace.mjs outlines --write` guesses tubes between landmarks, which gives the wrong shape: a sliver seat tube, invented corners, no lugs or housing. Tracing the photo's edge pixel by pixel gives the right shape but keeps every boss, tab and notch. Build outlines from simple shapes instead.

## Build from shapes

`scripts/shapes.py SPEC.json TRACE.json --overlay o.json --write --preview <photo> work/pv.png` turns a spec of shapes into outlines in the trace. Each body's outline is the union of its shapes, with inside corners filleted. Keep the spec beside the traces (`tracing/<brand>/<model-year>/shapes.json`), so the outlines can be rebuilt and tweaked. The format is in the script's header.

1. **Measure the photo.** On a plain background, `look.py contours <photo> work/c.json work/c.png` gives the silhouette edges, with numbered vertices. Otherwise click edge points from `look.py crop`s.
2. **Tubes → `band`.** Fit a line to each edge of the tube. The centreline is their mid-line, and the width is the gap between them. Measure on clean stretches, away from bosses. A tapered tube gets two widths.
3. **Pivot bosses and axles → `disc`.** Use about the radius of the visible boss.
4. **Lugs, head tube, brackets → `poly`. Housings and link plates → `hull`.** A `hull` point can be a disc (`[x, y, r]`), which gives a link round ends. Use a handful of vertices.
5. **`cut`** only for an opening that defines the part, such as a large window in a rocker. The front-triangle opening forms by itself.
6. **Moving bodies.** Give each one `photoPoints`: the photographed pixel positions of its pivots. `shapes.py` then moves its outline to top-out with `--overlay` (from `trace.mjs check --overlay`). This matters most when the photo is sagged or drooped. Use `follow` for parts the model places differently from the photo, such as a dropout insert in another slot.
7. **Each configuration or size** has its own top-out. Run `check --overlay` and `shapes.py` again for each trace.

## Check

1. **The preview.** `--preview` puts the photo with the outlines beside the outlines filled.
   - The filled side must read as a clean drawing of this frame: every tube, lug, housing and link present, at its photographed width.
   - There must be no bosses, tabs, spikes, notches, slivers or stray gaps where shapes don't quite meet.
2. **In the app**, at top-out and at full travel. Do joints meet cleanly, and does nothing jut out? On a narrow browser pane, copy the canvas into a full-width image to see the whole bike.

Fix the spec and run it again until both look right.
