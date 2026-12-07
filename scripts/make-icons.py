"""
Makes every StreamCamels icon from the owner-approved picture of Kaharamamm's face (7 Dec 2026, option 2, flat colour).

The picture was generated, so it is cleaned before use: the charcoal tile and the Kick-green ring are redrawn as exact
shapes (crisp, even), the background around his head is made one flat colour, and the head's grain is smoothed.
Writes build/icon-master.png (1024), build/icon.png and build/icon.ico (the installer and StreamCamels.exe), the
panel's icons and the tray icons.

    python scripts/make-icons.py [source.png]

Needs Python 3 with Pillow and NumPy. The source stays in the private asset library, not in this repository.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SOURCE = Path(sys.argv[1] if len(sys.argv) > 1 else "D:/Claude-Assets/09-Generated/MCVC/streamcamels/icon/icon-source-kaharamamm-flat.png")
ROOT = Path(__file__).resolve().parent.parent
CHARCOAL = (17, 20, 24)  # #111418, the panel's darkest ground
GREEN = (83, 252, 24)  # #53FC18, Kick green
SIZE = 1024
RADIUS = 0.2  # tile corner radius, share of the size
SS = 4  # supersampling for the redrawn shapes


def rounded_mask(size: int, inset: float, radius: float) -> Image.Image:
    """Antialiased rounded-square mask; inset and radius in pixels of `size`."""
    big = Image.new("L", (size * SS, size * SS), 0)
    ImageDraw.Draw(big).rounded_rectangle((inset * SS, inset * SS, (size - inset) * SS - 1, (size - inset) * SS - 1), radius=radius * SS, fill=255)
    return big.resize((size, size), Image.LANCZOS)


def ring_geometry(tile: np.ndarray) -> tuple[float, float]:
    """Inset of the ring's outer edge and the ring's width, as shares of the tile, read from the picture."""
    g = (tile[..., 1] > 170) & (tile[..., 0] < 160) & (tile[..., 2] < 110)
    h, w = g.shape
    outer, width = [], []
    for line in (g[h // 2, : w // 2], g[h // 2, w // 2 :][::-1], g[: h // 3, w // 2], g[h // 2 :, w // 2][::-1]):
        xs = np.flatnonzero(line)
        if xs.size == 0:
            continue
        first = xs[0]
        run = np.flatnonzero(~line[first:])
        outer.append(first / w)
        width.append((run[0] if run.size else 1) / w)
    if not outer:
        raise SystemExit("No green ring found in the source picture.")
    return float(np.median(outer)), float(np.median(width))


def head_layer(tile: Image.Image, inner_inset: float, inner_radius: float) -> Image.Image:
    """The head on transparency: everything inside the ring that is not the flat charcoal around it."""
    w = tile.width
    smooth = tile.filter(ImageFilter.MedianFilter(3))
    flood = smooth.copy()
    marker = (255, 0, 255)
    pad = int(inner_inset) + 6
    seeds = [(pad, pad), (w - pad, pad), (pad, w // 2), (w - pad, w // 2), (pad + 40, w - pad - 60), (w - pad - 40, w - pad - 60)]
    for s in seeds:
        r, g, b = flood.getpixel(s)
        if abs(r - CHARCOAL[0]) + abs(g - CHARCOAL[1]) + abs(b - CHARCOAL[2]) < 60:
            ImageDraw.floodfill(flood, s, marker, thresh=40)
    a = np.asarray(flood)
    background = (a[..., 0] == 255) & (a[..., 1] == 0) & (a[..., 2] == 255)
    inside = np.asarray(rounded_mask(w, inner_inset, inner_radius)) > 127
    alpha = Image.fromarray(((~background & inside) * 255).astype(np.uint8))
    # Soften the cut by half a pixel so the outline meets the new ground smoothly.
    alpha = alpha.filter(ImageFilter.GaussianBlur(0.6))
    out = smooth.convert("RGBA")
    out.putalpha(alpha)
    return out


def master() -> Image.Image:
    src = Image.open(SOURCE).convert("RGB")
    dark = np.asarray(src.convert("L")) < 90
    ys, xs = np.nonzero(dark)
    tile = src.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    side = min(tile.size)
    tile = tile.resize((side, side), Image.LANCZOS)
    outer, width = ring_geometry(np.asarray(tile))

    radius = RADIUS * SIZE
    ring_out = outer * SIZE
    ring_w = width * SIZE
    inner = ring_out + ring_w

    head = head_layer(tile, inner * side / SIZE, max(radius - inner, 4) * side / SIZE).resize((SIZE, SIZE), Image.LANCZOS)

    img = Image.new("RGBA", (SIZE, SIZE), CHARCOAL + (255,))
    img.alpha_composite(head)
    ring = Image.new("RGBA", (SIZE, SIZE), GREEN + (255,))
    ring_mask = np.asarray(rounded_mask(SIZE, ring_out, radius - ring_out)).astype(np.int16) - np.asarray(rounded_mask(SIZE, inner, max(radius - inner, 4))).astype(np.int16)
    ring.putalpha(Image.fromarray(np.clip(ring_mask, 0, 255).astype(np.uint8)))
    img.alpha_composite(ring)
    img.putalpha(rounded_mask(SIZE, 0, radius))
    return img


def save(img: Image.Image, rel: str, size: int | None = None) -> None:
    out = img if size is None else img.resize((size, size), Image.LANCZOS)
    path = ROOT / rel
    out.save(path, optimize=True)
    print(f"{rel} ({out.width} px)")


def main() -> None:
    m = master()
    save(m, "build/icon-master.png")
    save(m, "build/icon.png", 512)
    m.save(ROOT / "build/icon.ico", sizes=[(s, s) for s in (16, 20, 24, 32, 40, 48, 64, 128, 256)])
    print("build/icon.ico (16-256 px)")
    for size in (192, 512):
        save(m, f"panel/public/icons/icon-{size}.png", size)
    # Maskable: Android and some launchers crop to a circle, so the tile sits in the safe zone on a full-bleed ground.
    full = Image.new("RGBA", (SIZE, SIZE), CHARCOAL + (255,))
    inner = m.resize((int(SIZE * 0.8),) * 2, Image.LANCZOS)
    full.alpha_composite(inner, (int(SIZE * 0.1),) * 2)
    save(full, "panel/public/icons/icon-maskable-512.png", 512)
    for name, size in (("tray.png", 16), ("tray@1.5x.png", 24), ("tray@2x.png", 32)):
        save(m, f"desktop/{name}", size)


if __name__ == "__main__":
    main()
