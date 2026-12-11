#!/bin/bash
# Skeleton easter egg for TRUEjectiles: compile src/panorama with CS2's resourcecompiler (headless, tools/rc.sh
# from rem-nyc) and pack out/pak01_dir.vpk. The host layout is Valve's hud_screen_effects_low_health plus one
# <scripts> include; recheck it against the game's copy after Deadlock patches.
set -e; cd "$(dirname "$0")"
C="$HOME/.local/share/Steam/steamapps/common/Counter-Strike Global Offensive"
A="$C/content/csgo_addons/remnyc"; G="$C/game/csgo_addons/remnyc"; RC=../../mods/rem-nyc/tools/rc.sh
S=../../tools/s2v/Source2Viewer-CLI
while pgrep -f '^[A-Za-z]:.*[\\/]deadlock\.exe' >/dev/null; do sleep 30; done   # the compiler uses the GPU
rm -rf "$A/panorama" "$G/panorama"; mkdir -p "$A"; cp -r src/panorama "$A/"
for f in $(cd src && find panorama -type f ! -name "*.png"); do
  "$RC" -i "Z:$(echo "$A/$f" | tr / '\\')" | grep -E "compiled|ERROR" | sed "s|^|$f: |"
done
rm -rf work/mod out; mkdir -p work/mod out; cp -r "$G/panorama" work/mod/
# the sprite sheet: our own vtex encoder (CS2 needs a .vtex wrapper for panorama images)
mkdir -p work/mod/panorama/images/tj
python3 -c "from PIL import Image; open('work/skele_sheet.rgba','wb').write(Image.open('src/panorama/images/tj/skele_sheet.png').convert('RGBA').tobytes())"
node ../../mods/bazinga/tools/encode.mjs work/skele_sheet.rgba 1024 512 work/mod/panorama/images/tj/skele_sheet_png.vtex_c
find work/mod -type f | sed 's|work/mod/||'
"$S" -i work/mod --vpk_create out/pak01_dir.vpk -q
