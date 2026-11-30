from PIL import Image
from pathlib import Path

src_dir = Path("images/cotswolds/_src")
out_dir = Path("images/cotswolds")
out_dir.mkdir(parents=True, exist_ok=True)

TARGET_RATIO = 4 / 3
SIZES = [640, 960]

for src in sorted(src_dir.glob("*.jpg")):
    im = Image.open(src).convert("RGB")
    w, h = im.size
    cur = w / h
    if cur > TARGET_RATIO:
        nw = int(h * TARGET_RATIO)
        left = (w - nw) // 2
        im = im.crop((left, 0, left + nw, h))
    elif cur < TARGET_RATIO:
        nh = int(w / TARGET_RATIO)
        top = (h - nh) // 2
        im = im.crop((0, top, w, top + nh))
    stem = src.stem
    for width in SIZES:
        resized = im.resize((width, int(width / TARGET_RATIO)), Image.Resampling.LANCZOS)
        jpg_path = out_dir / f"{stem}-{width}.jpg"
        webp_path = out_dir / f"{stem}-{width}.webp"
        resized.save(jpg_path, "JPEG", quality=78, optimize=True, progressive=True)
        resized.save(webp_path, "WEBP", quality=75, method=6)
        print(
            f"{jpg_path.name}: {jpg_path.stat().st_size // 1024}KB  "
            f"{webp_path.name}: {webp_path.stat().st_size // 1024}KB"
        )

print("done")
