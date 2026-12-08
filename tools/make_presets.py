"""Write the site's preset configs: {normal,big,huge} x {transparent,white}.
Guns get smaller Trues than abilities."""
import json, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent / "truejectiles" / "data"
SIZES = {"normal": (10, 24), "big": (20, 60), "huge": (40, 160)}  # (gun, ability)
BGS = {"transparent": {"mode": "solid", "tol": 40}, "white": {"mode": "keep", "tol": 40}}
cat = json.loads((ROOT / "catalog.json").read_text())
gun, paths = set(), set()
for hero in cat.values():
    for ab in hero["abilities"].values():
        paths.update(ab["particles"])
        if ab["slot"].startswith("ESlot_Weapon_"): gun.update(ab["particles"])
out = ROOT / "presets"; out.mkdir(exist_ok=True)
for old in out.glob("*.json"): old.unlink()
for size, (g, a) in SIZES.items():
    for bg, bgcfg in BGS.items():
        cfg = {"app": "truejectiles", "version": 1,
               "brush": {"imageId": "freeman", "quality": 8, "size": a},
               "images": [{"id": "freeman", "bg": bgcfg}],
               "assign": {p: {"imageId": "freeman", "quality": 8, "size": g if p in gun else a} for p in sorted(paths)}}
        (out / f"{size}-{bg}.json").write_text(json.dumps(cfg, indent=0))
print(sorted(p.name for p in out.glob("*.json")))
