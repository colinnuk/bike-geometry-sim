# Drawing body outlines

`trace.mjs outlines --write` only guesses: it draws tubes between landmarks and pivots. A guessed frame rarely looks like the real one: its seat tube is a sliver, its top tube runs to an invented corner, and it has no lugs, gearbox or windows. Trace every body the photo shows. Use the guesses only for a body the photo hides.

Outlines are pixel rings in the trace's `outlines`: `{ "body", "path", "holes" }`. Export anchors them to the body's points, so a ring must sit where its body is **at top-out**.

## Trace

1. **Get the silhouette.** On a plain light background, run `look.py contours <photo> work/c.json work/c.png`. It writes the outer edge and the holes as polygons, with every vertex numbered. Lower `--threshold` if light paint or silver parts drop out. On a busy background, click vertices from `look.py crop`s instead: one every 10–20 px along straight edges, and closer on curves.
2. **Frame.** Walk the outer contour over the stretches that belong to the frame. Where a moving body covers the frame, bridge across along the frame's own edges on either side, for example the seat tube behind a rocker or the BB shell behind a chainstay. Include the head tube, lugs, seat collar, gearbox or motor housing, and shock and chainguide brackets.
3. **Frame holes.** The front-triangle opening goes in `holes`. Where a link or shock overlaps the opening, route it along the frame's edge instead of round the link. Add real windows, such as lug cut-outs. Skip false holes: highlights or silver paint that read as background.
4. **Moving bodies.** Outline each one: rocker, seatstay, chainstay or swingarm, and any links. Give each its windows.
5. **Pose them.** If the photo is at top-out, use the rings as they are. If it is sagged, or drooped because no shock is fitted, move each body's ring by the rigid transform that takes its photographed pivots to its top-out pivots. `check --overlay` writes the top-out pivots as `solved` marks in pixels. Parts whose model position differs from the photo's (for example a dropout insert in another slot) shift with the point they hold.
6. **Each extra configuration or size.** The rings are shared, but a configuration with a different top-out needs its moving bodies posed again.

## Check

Do this before exporting, and again in the app:

1. **On the photo.** Run `check --overlay work/o.json`, then `look.py overlay <photo> work/o.json work/o.png`. Outlines are drawn in cyan.
   - The frame ring must hug the frame's edge all the way round, with zoomed crops (`--at X Y`) at every junction.
   - Moving-body rings sit on their parts. On a sagged or drooped photo they sit higher by that amount instead, so compare their shapes.
2. **In the app.** Put the drawn bike beside the photo, and at full travel. Fix the ring and export again if you see any of these:
   - a tube or plate in one but not the other;
   - a tube narrower than in the photo;
   - a spike, a sliver or a self-crossing edge;
   - a body that wouldn't be recognised as the real part.

   It is done when the drawing would pass as a side view of this bike.
