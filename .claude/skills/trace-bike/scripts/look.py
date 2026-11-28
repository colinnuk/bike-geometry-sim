#!/usr/bin/env python3
"""Pictures an agent can read pixel positions from. Needs Pillow.

  look.py info    PHOTO
  look.py grid    PHOTO OUT.png
  look.py crop    PHOTO X Y OUT.png [--size 160]
  look.py overlay PHOTO OVERLAY.json OUT.png [--at X Y] [--size 400]
  look.py flip    PHOTO OUT.png

All coordinates, in and out, are the photo's own pixels (origin top-left, y down).
"""
import argparse
import hashlib
import json
import os
import sys

try:
    from PIL import Image, ImageDraw, ImageFont, ImageOps
except ImportError:
    sys.exit("Pillow is missing: python -m pip install pillow")

OUTPUT = 1400  # longest side of whole-photo views
CROP_OUTPUT = 960
COLOURS = {
    "landmark": (255, 210, 0),
    "clicked": (0, 230, 255),
    "solved": (255, 40, 200),
    "geometry": (120, 255, 80),
}


def load(path):
    return ImageOps.exif_transpose(Image.open(path)).convert("RGB")


def font(size):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def label(draw, xy, text, colour, size=14):
    f = font(size)
    box = draw.textbbox(xy, text, font=f)
    draw.rectangle((box[0] - 1, box[1] - 1, box[2] + 1, box[3] + 1), fill=(0, 0, 0))
    draw.text(xy, text, fill=colour, font=f)


def view(image, box, longest):
    """The `box` of the photo scaled to `longest`, and a photo-to-view mapping."""
    x0, y0, x1, y1 = box
    scale = longest / max(x1 - x0, y1 - y0)
    out = image.crop(box).resize(
        (round((x1 - x0) * scale), round((y1 - y0) * scale)), Image.LANCZOS
    )
    return out, lambda x, y: ((x - x0) * scale, (y - y0) * scale)


def gridlines(out, to_view, box, step):
    draw = ImageDraw.Draw(out, "RGBA")
    x0, y0, x1, y1 = box
    for x in range((x0 // step + 1) * step, x1, step):
        vx = to_view(x, y0)[0]
        draw.line((vx, 0, vx, out.height), fill=(255, 255, 255, 90), width=1)
        label(draw, (vx + 2, 2), str(x), (255, 255, 255), 12)
    for y in range((y0 // step + 1) * step, y1, step):
        vy = to_view(x0, y)[1]
        draw.line((0, vy, out.width, vy), fill=(255, 255, 255, 90), width=1)
        label(draw, (2, vy + 2), str(y), (255, 255, 255), 12)


def square(image, x, y, size):
    half = size // 2
    return (int(x) - half, int(y) - half, int(x) + half, int(y) + half)


def draw_overlay(out, to_view, data):
    draw = ImageDraw.Draw(out, "RGBA")
    scale = to_view(1, 0)[0] - to_view(0, 0)[0]
    for c in data.get("circles", []):
        cx, cy = to_view(c["x"], c["y"])
        r = c["radius"] * scale
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(120, 255, 80, 200), width=2)
    for line in data.get("lines", []):
        colour = (120, 255, 80) if line["name"] == "geometry" else (255, 40, 200)
        if line["name"] == "shock":
            colour = (255, 120, 0)
        pts = [to_view(p["x"], p["y"]) for p in line["points"]]
        draw.line(pts, fill=colour + (190,), width=2)
    for mark in data.get("marks", []):
        x, y = to_view(mark["x"], mark["y"])
        if not (0 <= x < out.width and 0 <= y < out.height):
            continue
        colour = COLOURS.get(mark["kind"], (255, 255, 255))
        r = 6
        if mark["kind"] == "solved":
            draw.line((x - r, y - r, x + r, y + r), fill=colour, width=2)
            draw.line((x - r, y + r, x + r, y - r), fill=colour, width=2)
        else:
            draw.ellipse((x - r, y - r, x + r, y + r), outline=colour, width=2)
        # Stagger the kinds so the labels of one spot don't cover each other.
        dy = {"landmark": -18, "clicked": 2, "solved": 18, "geometry": -34}[mark["kind"]]
        label(draw, (x + r + 2, y + dy), mark["name"], colour, 13)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("info").add_argument("photo")
    for name in ("grid", "flip"):
        p = sub.add_parser(name)
        p.add_argument("photo")
        p.add_argument("out")
    p = sub.add_parser("crop")
    p.add_argument("photo")
    p.add_argument("x", type=float)
    p.add_argument("y", type=float)
    p.add_argument("out")
    p.add_argument("--size", type=int, default=160)
    p = sub.add_parser("overlay")
    p.add_argument("photo")
    p.add_argument("data")
    p.add_argument("out")
    p.add_argument("--at", type=float, nargs=2)
    p.add_argument("--size", type=int, default=400)
    args = parser.parse_args()

    image = load(args.photo)
    if args.command == "info":
        with open(args.photo, "rb") as f:
            digest = hashlib.sha256(f.read()).hexdigest()
        print(
            json.dumps(
                {
                    "url": None,
                    "filename": os.path.basename(args.photo),
                    "width": image.width,
                    "height": image.height,
                    "sha256": digest,
                },
                indent=2,
            )
        )
        return

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    if args.command == "flip":
        ImageOps.mirror(image).save(args.out)
        return

    if args.command == "grid":
        box = (0, 0, image.width, image.height)
        out, to_view = view(image, box, OUTPUT)
        gridlines(out, to_view, box, 100 if max(image.size) <= 2500 else 250)
    elif args.command == "crop":
        box = square(image, args.x, args.y, args.size)
        out, to_view = view(image, box, CROP_OUTPUT)
        gridlines(out, to_view, box, max(5, round(args.size / 16 / 5) * 5))
    else:
        with open(args.data, encoding="utf-8") as f:
            data = json.load(f)
        if args.at:
            box = square(image, *args.at, args.size)
            out, to_view = view(image, box, CROP_OUTPUT)
        else:
            box = (0, 0, image.width, image.height)
            out, to_view = view(image, box, OUTPUT)
        draw_overlay(out, to_view, data)
    out.save(args.out)
    print(args.out)


if __name__ == "__main__":
    main()
