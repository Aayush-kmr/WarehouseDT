#!/usr/bin/env python3
"""The app icon (1024 x 1024): a small warm-lit warehouse on the dark canvas with a soft accent purple glow, no text.

    python3 scripts/icon.py                 # every variant -> build/icon/<v>.png, contact sheet -> shots/icon-variants.png
    python3 scripts/icon.py --install door  # that variant (light, dark, tinted) -> HomeDT/Resources/Assets.xcassets/AppIcon

Drawn as SVG and rendered with rsvg-convert (brew install librsvg). Dark: the art on a transparent background (the
system draws its dark backdrop). Tinted: the art in grayscale on black, for the system's tint.
"""
import argparse
import json
import pathlib
import shutil
import subprocess
import sys

IOS = pathlib.Path(__file__).resolve().parent.parent
OUT = IOS / "build" / "icon"
ICONSET = IOS / "HomeDT" / "Resources" / "Assets.xcassets" / "AppIcon.appiconset"

CANVAS_TOP, CANVAS_BOTTOM = "#141A2E", "#0B0F1A"
PURPLE = "#A259FF"
WARM_HI, WARM_MID, WARM_LO = "#FFE6B8", "#FFC37A", "#FF9F45"
WALL_HI, WALL_LO = "#26304C", "#151C30"


def defs(extra=""):
    return f"""
  <defs>
    <linearGradient id="canvas" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{CANVAS_TOP}"/><stop offset="1" stop-color="{CANVAS_BOTTOM}"/>
    </linearGradient>
    <radialGradient id="purple" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="{PURPLE}" stop-opacity="0.95"/>
      <stop offset="0.5" stop-color="{PURPLE}" stop-opacity="0.38"/>
      <stop offset="1" stop-color="{PURPLE}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="warm" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{WARM_LO}"/><stop offset="0.55" stop-color="{WARM_MID}"/><stop offset="1" stop-color="{WARM_HI}"/>
    </linearGradient>
    <linearGradient id="spill" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{WARM_MID}" stop-opacity="0.75"/><stop offset="1" stop-color="{WARM_MID}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="wall" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{WALL_HI}"/><stop offset="1" stop-color="{WALL_LO}"/>
    </linearGradient>
    <linearGradient id="slat" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#323C5C"/><stop offset="1" stop-color="#252E49"/>
    </linearGradient>
    <filter id="blur40" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="40"/></filter>
    <filter id="blur18" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="18"/></filter>
    <filter id="blur6" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>
    {extra}
  </defs>"""


def slats(x0, x1, y0, y1, n, gap=7):
    """Garage door panels between y0 and y1."""
    h = (y1 - y0) / n
    out = []
    for i in range(n):
        y = y0 + i * h
        out.append(f'<rect x="{x0}" y="{y:.1f}" width="{x1 - x0}" height="{h - gap:.1f}" rx="5" fill="url(#slat)"/>')
    return "\n    ".join(out)


def door(background):
    """A pitched-roof garage seen from the front, its door half up and warm light pouring out."""
    bg = '<rect width="1024" height="1024" fill="url(#canvas)"/>' if background else ""
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{defs()}
  {bg}
  <ellipse cx="512" cy="540" rx="440" ry="380" fill="url(#purple)" filter="url(#blur40)"/>
  <polygon points="300,812 724,812 900,1000 124,1000" fill="url(#spill)" filter="url(#blur18)" opacity="0.8"/>
  <polygon points="208,470 512,262 816,470 816,812 208,812" fill="url(#wall)"/>
  <polyline points="196,478 512,262 828,478" fill="none" stroke="{PURPLE}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>
  <polyline points="196,478 512,262 828,478" fill="none" stroke="{PURPLE}" stroke-width="30" stroke-linecap="round" stroke-linejoin="round" opacity="0.45" filter="url(#blur18)"/>
  <rect x="330" y="520" width="364" height="292" rx="22" fill="url(#warm)"/>
  <rect x="330" y="520" width="364" height="292" rx="22" fill="{WARM_HI}" opacity="0.35" filter="url(#blur18)"/>
  <g>
    {slats(342, 682, 530, 668, 4)}
  </g>
  <rect x="330" y="664" width="364" height="10" rx="5" fill="#1A2034" opacity="0.6"/>
  <rect x="210" y="806" width="604" height="12" rx="6" fill="#0E1322"/>
</svg>"""


def warehouse(background):
    """A wide arched warehouse, the whole roller door glowing warm through its panels."""
    bg = '<rect width="1024" height="1024" fill="url(#canvas)"/>' if background else ""
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{defs()}
  {bg}
  <ellipse cx="512" cy="600" rx="470" ry="330" fill="url(#purple)" filter="url(#blur40)"/>
  <ellipse cx="512" cy="840" rx="330" ry="60" fill="{WARM_MID}" opacity="0.45" filter="url(#blur40)"/>
  <path d="M164,800 L164,520 Q164,330 512,300 Q860,330 860,520 L860,800 Z" fill="url(#wall)"/>
  <path d="M152,532 Q152,322 512,290 Q872,322 872,532" fill="none" stroke="{PURPLE}" stroke-width="16" stroke-linecap="round" opacity="0.9"/>
  <path d="M152,532 Q152,322 512,290 Q872,322 872,532" fill="none" stroke="{PURPLE}" stroke-width="34" stroke-linecap="round" opacity="0.4" filter="url(#blur18)"/>
  <rect x="318" y="500" width="388" height="300" rx="20" fill="url(#warm)"/>
  <g opacity="0.9">
    {"".join(f'<rect x="318" y="{560 + i * 60}" width="388" height="6" fill="#B8742E" opacity="0.55"/>' for i in range(4))}
  </g>
  <rect x="318" y="500" width="388" height="300" rx="20" fill="{WARM_HI}" opacity="0.3" filter="url(#blur18)"/>
  <rect x="236" y="560" width="48" height="48" rx="10" fill="{WARM_MID}" opacity="0.85"/>
  <rect x="740" y="560" width="48" height="48" rx="10" fill="{WARM_MID}" opacity="0.85"/>
  <rect x="150" y="796" width="724" height="12" rx="6" fill="#0E1322"/>
</svg>"""


def iso(background):
    """The warehouse as the app shows it: a small isometric block on a glowing floor, its door lit from inside."""
    bg = '<rect width="1024" height="1024" fill="url(#canvas)"/>' if background else ""
    # Isometric box: front-left face (door), front-right face, roof.
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{defs()}
  {bg}
  <polygon points="512,870 900,646 512,422 124,646" fill="{PURPLE}" opacity="0.55" filter="url(#blur40)"/>
  <polygon points="512,830 832,646 512,462 192,646" fill="#1A1540" opacity="0.9"/>
  <polygon points="236,606 512,766 512,446 236,286" fill="#1F2843"/>
  <polygon points="512,766 788,606 788,286 512,446" fill="#2A3557"/>
  <polygon points="236,286 512,446 788,286 512,126" fill="#343F66"/>
  <polyline points="236,286 512,126 788,286 512,446 236,286" fill="none" stroke="{PURPLE}" stroke-width="12" stroke-linejoin="round" opacity="0.9"/>
  <polyline points="236,286 512,126 788,286 512,446 236,286" fill="none" stroke="{PURPLE}" stroke-width="28" stroke-linejoin="round" opacity="0.35" filter="url(#blur18)"/>
  <polygon points="300,560 456,650 456,486 300,396" fill="url(#warm)"/>
  <polygon points="300,560 456,650 456,486 300,396" fill="{WARM_HI}" opacity="0.4" filter="url(#blur18)"/>
  {"".join(f'<polyline points="300,{436 + i * 34} 456,{526 + i * 34}" stroke="#B8742E" stroke-width="5" opacity="0.55"/>' for i in range(4))}
  <polygon points="300,560 456,650 560,710 404,620" fill="{WARM_MID}" opacity="0.5" filter="url(#blur18)"/>
  <polygon points="620,470 672,440 672,490 620,520" fill="{WARM_MID}" opacity="0.85"/>
</svg>"""


VARIANTS = {"door": door, "warehouse": warehouse, "iso": iso}


def render(svg: str, png: pathlib.Path, size=1024):
    src = png.with_suffix(".svg")
    src.write_text(svg)
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), "-o", str(png), str(src)], check=True)


def flatten(png: pathlib.Path):
    """App Store icons have no alpha: composite onto the canvas color."""
    from PIL import Image
    im = Image.open(png).convert("RGBA")
    bg = Image.new("RGBA", im.size, CANVAS_BOTTOM)
    Image.alpha_composite(bg, im).convert("RGB").save(png)


def tinted(src: pathlib.Path, dst: pathlib.Path):
    """Grayscale art on black for the tinted appearance."""
    from PIL import Image, ImageOps
    im = Image.open(src).convert("RGBA")
    gray = ImageOps.grayscale(im.convert("RGB"))
    gray = ImageOps.autocontrast(gray, cutoff=1)
    black = Image.new("L", im.size, 0)
    out = Image.composite(gray, black, im.getchannel("A"))
    out.convert("RGB").save(dst)


def contact_sheet(pngs, dst):
    """The variants side by side, masked like the home screen, on the canvas."""
    from PIL import Image, ImageDraw
    tile, pad = 300, 40
    sheet = Image.new("RGB", (pad + len(pngs) * (tile + pad), tile + 2 * pad), "#06080F")
    mask = Image.new("L", (tile, tile), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, tile - 1, tile - 1), radius=int(tile * 0.225), fill=255)
    for i, p in enumerate(pngs):
        im = Image.open(p).convert("RGB").resize((tile, tile), Image.LANCZOS)
        sheet.paste(im, (pad + i * (tile + pad), pad), mask)
    sheet.save(dst)


def install(name):
    OUT.mkdir(parents=True, exist_ok=True)
    ICONSET.mkdir(parents=True, exist_ok=True)
    draw = VARIANTS[name]
    light, dark, tint = ICONSET / "icon-light.png", ICONSET / "icon-dark.png", ICONSET / "icon-tinted.png"
    render(draw(True), light)
    flatten(light)
    render(draw(False), dark)
    fg = OUT / f"{name}-fg.png"
    shutil.copy(dark, fg)
    tinted(fg, tint)
    for p in ICONSET.glob("*.svg"):
        p.unlink()
    images = [
        {"filename": "icon-light.png", "idiom": "universal", "platform": "ios", "size": "1024x1024"},
        {"appearances": [{"appearance": "luminosity", "value": "dark"}], "filename": "icon-dark.png",
         "idiom": "universal", "platform": "ios", "size": "1024x1024"},
        {"appearances": [{"appearance": "luminosity", "value": "tinted"}], "filename": "icon-tinted.png",
         "idiom": "universal", "platform": "ios", "size": "1024x1024"},
    ]
    (ICONSET / "Contents.json").write_text(json.dumps({"images": images, "info": {"author": "xcode", "version": 1}}, indent=2) + "\n")
    root = ICONSET.parent / "Contents.json"
    if not root.exists():
        root.write_text(json.dumps({"info": {"author": "xcode", "version": 1}}, indent=2) + "\n")
    print(f"installed {name}: {light.relative_to(IOS)}, {dark.name}, {tint.name}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--install", choices=sorted(VARIANTS))
    args = ap.parse_args()
    if shutil.which("rsvg-convert") is None:
        sys.exit("rsvg-convert not found: brew install librsvg")
    if args.install:
        install(args.install)
        return
    OUT.mkdir(parents=True, exist_ok=True)
    pngs = []
    for name, draw in VARIANTS.items():
        png = OUT / f"{name}.png"
        render(draw(True), png)
        flatten(png)
        pngs.append(png)
    contact_sheet(pngs, IOS / "shots" / "icon-variants.png")
    print("variants:", ", ".join(VARIANTS), "-> build/icon/, shots/icon-variants.png")


if __name__ == "__main__":
    main()
