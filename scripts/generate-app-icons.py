"""Generate PWA and Android launcher/splash PNGs from the Surya mark (public/logo/surya-mark.svg).

The mark is simple geometry, so it is redrawn here with Pillow (no SVG renderer needed):
navy rounded square, amber sun with five rays, white horizon line. Run from the repo root:

    python scripts/generate-app-icons.py

Re-run after `npx cap add android` (or when the logo changes); it overwrites the generated files.
"""
from __future__ import annotations

import os
from PIL import Image, ImageDraw

NAVY = (0x14, 0x2B, 0x4A, 255)
AMBER = (0xF5, 0x9E, 0x0B, 255)
WHITE = (255, 255, 255, 255)
SS = 4  # supersampling factor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _line(d: ImageDraw.ImageDraw, p0, p1, width, fill):
    d.line([p0, p1], fill=fill, width=round(width))
    r = width / 2
    for x, y in (p0, p1):  # round caps
        d.ellipse([x - r, y - r, x + r, y + r], fill=fill)


def draw_glyphs(d: ImageDraw.ImageDraw, ox: float, oy: float, s: float):
    """Draw sun, rays and horizon; (ox, oy) is where SVG (0,0) lands, s = px per SVG unit."""
    P = lambda x, y: (ox + x * s, oy + y * s)  # noqa: E731
    cx, cy = P(32, 36)
    r = 11 * s
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=AMBER)
    for a, b in (((32, 13), (32, 19)), ((15.5, 20), (19.7, 24.2)), ((48.5, 20), (44.3, 24.2)), ((10, 36), (16, 36)), ((48, 36), (54, 36))):
        _line(d, P(*a), P(*b), 3.5 * s, AMBER)
    _line(d, P(10, 47), P(54, 47), 4 * s, WHITE)


def render(size: int, mode: str) -> Image.Image:
    """mode: rounded (transparent corners), square (full-bleed navy), foreground (glyphs only, adaptive-icon safe zone),
    maskable (full-bleed navy, glyphs inside the 80% safe zone)."""
    S = size * SS
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if mode == "rounded":
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=S * 14 / 64, fill=NAVY)
        draw_glyphs(d, 0, 0, S / 64)
    elif mode == "square":
        d.rectangle([0, 0, S, S], fill=NAVY)
        draw_glyphs(d, 0, 0, S / 64)
    elif mode in ("foreground", "maskable"):
        if mode == "maskable":
            d.rectangle([0, 0, S, S], fill=NAVY)
        box = S * (60 / 108 if mode == "foreground" else 0.78)
        off = (S - box) / 2
        draw_glyphs(d, off, off - box * 0.03, box / 64)
    else:
        raise ValueError(mode)
    return img.resize((size, size), Image.LANCZOS)


def splash(w: int, h: int) -> Image.Image:
    img = Image.new("RGBA", (w, h), NAVY)
    m = min(w, h)
    mark = render(round(m * 0.32), "foreground")
    img.alpha_composite(mark, ((w - mark.width) // 2, (h - mark.height) // 2))
    return img.convert("RGB")


def save(img: Image.Image, *parts: str):
    path = os.path.join(ROOT, *parts)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path, optimize=True)
    print("wrote", os.path.relpath(path, ROOT))


def main():
    # PWA / browser icons
    save(render(192, "rounded"), "public", "icons", "icon-192.png")
    save(render(512, "rounded"), "public", "icons", "icon-512.png")
    save(render(512, "maskable"), "public", "icons", "maskable-512.png")
    save(render(180, "square"), "public", "icons", "apple-touch-icon.png")

    res = os.path.join(ROOT, "android", "app", "src", "main", "res")
    if not os.path.isdir(res):
        print("android/ not found; skipped Android launcher icons and splash")
        return
    densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
    for name, f in densities.items():
        folder = f"mipmap-{name}"
        save(render(round(48 * f), "rounded"), "android", "app", "src", "main", "res", folder, "ic_launcher.png")
        save(render(round(48 * f), "rounded"), "android", "app", "src", "main", "res", folder, "ic_launcher_round.png")
        save(render(round(108 * f), "foreground"), "android", "app", "src", "main", "res", folder, "ic_launcher_foreground.png")
    # Replace every splash.png the Capacitor template generated, keeping each file's size.
    for dirpath, _dirs, files in os.walk(res):
        if "splash.png" in files:
            p = os.path.join(dirpath, "splash.png")
            with Image.open(p) as old:
                w, h = old.size
            save(splash(w, h), os.path.relpath(p, ROOT))


if __name__ == "__main__":
    main()
