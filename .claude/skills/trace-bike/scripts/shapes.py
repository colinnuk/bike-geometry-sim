#!/usr/bin/env python3
"""Clean body outlines from simple shapes, written into a tracing project. Needs numpy and OpenCV.

  shapes.py SPEC.json TRACE.json [--overlay O.json] [--write] [--preview PHOTO OUT.png]

SPEC lists, per body, the shapes whose union is its silhouette, in photo pixels:

  {
    "fillet": 10,                           # default rounding of inside corners (px)
    "bodies": {
      "frame": {
        "fillet": 14,
        "add": [
          {"band": [[x1, y1], [x2, y2], w1, w2]},  # a tube: centreline end to end, width at each end
          {"disc": [[x, y], r]},                    # a boss round a pivot or axle
          {"poly": [[x, y], ...]},                  # a plate or lug
          {"hull": [[x, y], [x, y, r], ...]}        # convex hull of points and discs (housings, link plates)
        ],
        "cut": [ ...the same shapes, removed: windows... ]
      },
      "rocker": {
        "add": [...],
        "photoPoints": {"rockerFrame": [x, y], "seatstayRocker": [x, y]},
        "follow": [{"point": "rearAxle", "photo": [x, y], "box": [[x0, y0], [x1, y1]]}]
      }
    }
  }

A body with "photoPoints" was photographed away from top-out (sagged, or drooped with
no shock). With --overlay (from `trace.mjs check --overlay`), its outline is moved by
the rigid transform that takes those photographed pivots to their top-out positions
(the overlay's "solved" marks). "follow" moves the vertices inside a box by how far a
point moved beyond that, for parts the model places differently from the photo (a
dropout insert in another slot).
"""
import argparse
import json
import math
import sys

try:
    import cv2
    import numpy as np
except ImportError:
    sys.exit("shapes.py needs numpy and OpenCV: python -m pip install numpy opencv-python-headless")

SCALE = 4  # supersampling, so rounding stays smooth


def draw(mask, shape, value):
    s = SCALE
    if "band" in shape:
        p, q, w1, w2 = shape["band"]
        p, q = np.array(p, float), np.array(q, float)
        d = (q - p) / np.linalg.norm(q - p)
        n = np.array([-d[1], d[0]])
        quad = [p + n * w1 / 2, q + n * w2 / 2, q - n * w2 / 2, p - n * w1 / 2]
        cv2.fillPoly(mask, [(np.array(quad) * s).astype(np.int32)], value)
        cv2.circle(mask, tuple((p * s).astype(int)), int(w1 / 2 * s), value, -1)
        cv2.circle(mask, tuple((q * s).astype(int)), int(w2 / 2 * s), value, -1)
    elif "disc" in shape:
        (x, y), r = shape["disc"]
        cv2.circle(mask, (int(x * s), int(y * s)), int(r * s), value, -1)
    elif "poly" in shape:
        cv2.fillPoly(mask, [(np.array(shape["poly"], float) * s).astype(np.int32)], value)
    elif "hull" in shape:
        pts = []
        for p in shape["hull"]:
            if len(p) == 3:  # a disc: round ends for a link plate
                pts += [(p[0] + p[2] * math.cos(a), p[1] + p[2] * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 32)]
            else:
                pts.append(p)
        hull = cv2.convexHull(np.array(pts, np.float32)).reshape(-1, 2)
        cv2.fillPoly(mask, [(hull * s).astype(np.int32)], value)
    else:
        sys.exit(f"Unknown shape: {shape}")


def rings(spec, size, fillet, tolerance=1.2):
    s = SCALE
    mask = np.zeros((size[1] * s, size[0] * s), np.uint8)
    for shape in spec.get("add", []):
        draw(mask, shape, 255)
    for shape in spec.get("cut", []):
        draw(mask, shape, 0)
    if fillet:
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(fillet * s), int(fillet * s)))
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, k)
        for shape in spec.get("cut", []):  # keep windows the rounding filled in
            draw(mask, shape, 0)
    found, hierarchy = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    if not found:
        sys.exit("A body has no shapes")
    outers = [i for i in range(len(found)) if hierarchy[0][i][3] == -1]
    outer = max(outers, key=lambda i: cv2.contourArea(found[i]))
    if len(outers) > 1:
        print("  warning: shapes don't all touch; only the largest piece is kept", file=sys.stderr)

    def simplify(c):
        return [(x / s, y / s) for x, y in cv2.approxPolyDP(c, tolerance * s, True)[:, 0, :]]

    holes = [
        simplify(found[i])
        for i in range(len(found))
        if hierarchy[0][i][3] == outer and cv2.contourArea(found[i]) > 100 * s * s
    ]
    return simplify(found[outer]), holes


def rigid(src, dst):
    """Least-squares rotation and translation taking src points to dst points."""
    s, d = np.array(src, float), np.array(dst, float)
    sm, dm = s.mean(0), d.mean(0)
    sc, dc = s - sm, d - dm
    a = (sc * dc).sum()
    b = (sc[:, 0] * dc[:, 1] - sc[:, 1] * dc[:, 0]).sum()
    if len(src) == 1:
        a, b = 1.0, 0.0
    n = math.hypot(a, b)
    a, b = a / n, b / n
    return lambda p: (
        a * (p[0] - sm[0]) - b * (p[1] - sm[1]) + dm[0],
        b * (p[0] - sm[0]) + a * (p[1] - sm[1]) + dm[1],
    )


def inside(p, box):
    (x0, y0), (x1, y1) = box
    return min(x0, x1) <= p[0] <= max(x0, x1) and min(y0, y1) <= p[1] <= max(y0, y1)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("spec")
    parser.add_argument("trace")
    parser.add_argument("--overlay")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--preview", nargs=2, metavar=("PHOTO", "OUT"))
    args = parser.parse_args()

    spec = json.load(open(args.spec, encoding="utf-8"))
    trace = json.load(open(args.trace, encoding="utf-8"))
    photo = trace.get("photo") or {}
    size = (photo.get("width", 2000), photo.get("height", 2000))
    solved = {}
    if args.overlay:
        marks = json.load(open(args.overlay, encoding="utf-8"))["marks"]
        solved = {m["name"]: (m["x"], m["y"]) for m in marks if m["kind"] == "solved"}

    outlines = []
    for body, b in spec["bodies"].items():
        path, holes = rings(b, size, b.get("fillet", spec.get("fillet", 10)))
        if b.get("photoPoints"):
            if not solved:
                sys.exit(f'{body} has photoPoints: pass --overlay from "trace.mjs check --overlay"')
            names = list(b["photoPoints"])
            move = rigid([b["photoPoints"][n] for n in names], [solved[n] for n in names])

            def pose(ring):
                out = [move(p) for p in ring]
                for f in b.get("follow", []):
                    m = move(f["photo"])
                    dx, dy = solved[f["point"]][0] - m[0], solved[f["point"]][1] - m[1]
                    out = [(q[0] + dx, q[1] + dy) if inside(p, f["box"]) else q for p, q in zip(ring, out)]
                return out

            path, holes = pose(path), [pose(h) for h in holes]
        entry = {"body": body, "path": [{"x": round(x, 2), "y": round(y, 2)} for x, y in path]}
        if holes:
            entry["holes"] = [[{"x": round(x, 2), "y": round(y, 2)} for x, y in h] for h in holes]
        outlines.append(entry)
        print(f"  {body}: {len(path)} vertices, {len(holes)} hole(s)")

    kept = [o for o in trace.get("outlines", []) if o["body"] not in spec["bodies"]]
    trace["outlines"] = kept + outlines
    if args.write:
        with open(args.trace, "w", encoding="utf-8") as f:
            json.dump(trace, f, indent=2)
        print(f"Wrote outlines to {args.trace}")
    else:
        print("Dry run (pass --write)")

    if args.preview:
        img = cv2.imread(args.preview[0])
        flat = np.full_like(img, 255)
        for o in trace["outlines"]:
            ring = lambda r: np.array([[p["x"], p["y"]] for p in r], np.int32)
            m = np.zeros(img.shape[:2], np.uint8)
            cv2.fillPoly(m, [ring(o["path"])], 255)
            for h in o.get("holes", []):
                cv2.fillPoly(m, [ring(h)], 0)
            flat[m > 0] = (80, 60, 50) if o["body"] == "frame" else (165, 145, 135)
            for r in [o["path"], *o.get("holes", [])]:
                cv2.polylines(img, [ring(r)], True, (255, 200, 0), 2)
        cv2.imwrite(args.preview[1], np.hstack([img, flat]))
        print(f"Preview: {args.preview[1]} (photo with outlines | the outlines filled)")


if __name__ == "__main__":
    main()
