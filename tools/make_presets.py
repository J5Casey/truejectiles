"""Write the site's preset configs: {normal,big,huge} x {transparent,white} for the True
image, and {normal,big,huge} x {transparent,background} for the spinning cube GIF.
Guns get smaller Trues than abilities."""
import json, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent / "truejectiles" / "data"
SIZES = {"normal": (10, 24), "big": (20, 60), "huge": (40, 160)}  # (gun, ability)
# (preset name prefix, image id, quality index, {bg name: bg})
# The cube is 64 frames: quality 7 = 128px frames, a 1024x1024 sheet (4 MB) instead of 16 MB at 256px.
LOOKS = [
    ("", "freeman", 8, {"transparent": {"mode": "solid", "tol": 40}, "white": {"mode": "keep", "tol": 40}}),
    ("cube-", "cube", 7, {"transparent": {"mode": "solid", "tol": 40}, "background": {"mode": "keep", "tol": 40}}),
]
cat = json.loads((ROOT / "catalog.json").read_text())
gun, paths = set(), set()
for hero in cat.values():
    for ab in hero["abilities"].values():
        paths.update(ab["particles"])
        if ab["slot"].startswith("ESlot_Weapon_"): gun.update(ab["particles"])
out = ROOT / "presets"; out.mkdir(exist_ok=True)
for old in out.glob("*.json"): old.unlink()
for prefix, image, q, bgs in LOOKS:
    for size, (g, a) in SIZES.items():
        for bg, bgcfg in bgs.items():
            cfg = {"app": "truejectiles", "version": 1,
                   "brush": {"imageId": image, "quality": q, "size": a},
                   "images": [{"id": image, "bg": bgcfg}],
                   "assign": {p: {"imageId": image, "quality": q, "size": g if p in gun else a} for p in sorted(paths)}}
            (out / f"{prefix}{size}-{bg}.json").write_text(json.dumps(cfg, indent=0))
print(sorted(p.name for p in out.glob("*.json")))
