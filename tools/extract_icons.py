"""Pull hero portraits and ability icons out of the game's VPK into truejectiles/data/icons/,
and rewrite the site's catalog to point at them. Run after mods/truejectiles/catalog.py."""
import json, pathlib, subprocess, tempfile
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
GAME = pathlib.Path.home() / ".local/share/Steam/steamapps/common/Deadlock/game/citadel/pak01_dir.vpk"
S2V = ROOT / "tools/s2v/Source2Viewer-CLI"
OUT = ROOT / "truejectiles/data/icons"

cat = json.loads((ROOT / "mods/truejectiles/catalog.json").read_text())
wanted = {h.get("icon") for h in cat.values()} | {a.get("icon") for h in cat.values() for a in h["abilities"].values()}
wanted.discard(None)
OUT.mkdir(exist_ok=True)
for old in OUT.glob("*.webp"): old.unlink()
names = {}
with tempfile.TemporaryDirectory() as tmp:
    for icon in sorted(wanted):
        base, ext = icon.rsplit(".", 1)
        compiled = f"panorama/images/{base}_{ext}.vtex_c"
        subprocess.run([S2V, "-i", GAME, "-o", tmp, "-d", "-f", compiled], capture_output=True)
        png = pathlib.Path(tmp) / f"panorama/images/{base}_{ext}.png"
        if not png.exists(): print("missing", icon); continue
        name = pathlib.Path(base).name + ".webp"
        assert name not in names.values(), name
        im = Image.open(png).convert("RGBA"); im.thumbnail((96, 96), Image.LANCZOS)
        im.save(OUT / name, "WEBP", quality=82, method=6); names[icon] = name
for hero in cat.values():
    for item in [hero, *hero["abilities"].values()]:
        if item.get("icon") in names: item["icon"] = names[item["icon"]]
        else: item.pop("icon", None)
(ROOT / "truejectiles/data/catalog.json").write_text(json.dumps(cat, indent=1))
print(len(names), "icons ->", OUT)
