#!/usr/bin/env python3
"""Scan decompiled abilities/heroes vdata and list projectile particles per hero.
Writes mods/true-projectiles/catalog.json: {hero: {ability: {"kind": ..., "particles": [...]}}}"""
import json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EX = ROOT / "extracted/scripts"
KEYS = re.compile(r"\b(m_szBulletTravelTracerParticle|m_szChargedBulletTravelTracerParticle|m_TracerParticle|m_RicochetTracerParticle|m_particle)\s*=\s*resource_name:\"([^\"]+)\"")

def blocks(text):
    out, name, buf = {}, None, []
    for line in text.splitlines():
        m = re.match(r"^\t([A-Za-z_0-9]+) = $", line)
        if m:
            if name: out[name] = "\n".join(buf)
            name, buf = m.group(1), []
        elif name:
            buf.append(line)
    if name: out[name] = "\n".join(buf)
    return out

LOC = Path.home() / ".local/share/Steam/steamapps/common/Deadlock/game/citadel/resource/localization"
names = {}
for f in [LOC / "citadel_gc/citadel_gc_english.txt", LOC / "citadel_heroes/citadel_heroes_english.txt", LOC / "citadel_gc_hero_names/citadel_gc_hero_names_english.txt"]:
    for k, v in re.findall(r'^\s*"([^"]+)"\s+"([^"]*)"', f.read_text(errors="ignore"), re.M):
        names.setdefault(k, v)

abilities = blocks((EX / "abilities.vdata").read_text())
heroes = blocks((EX / "heroes.vdata").read_text())

# Not real projectiles, or generic effects shared across the game (items, NPCs): leave them alone.
SKIP = {
    "particles/weapon_fx/default_tracer.vpcf",
    "particles/weapon_fx/empty_tracer.vpcf",
}
SKIP_NAME = ("_preview.vpcf", "trail_")

# panorama image paths, e.g. file://{images}/hud/abilities/wraith_lift.psd
ICON = re.compile(r'm_strAbilityImage = panorama:"file://\{images\}/([^"]+)"')
HERO_ICON = re.compile(r'm_strIconImageSmall = panorama:"file://\{images\}/([^"]+)"')

def projectiles(body):
    found = []
    for key, path in KEYS.findall(body):
        # m_particle only counts inside a projectile info block
        if key == "m_particle" and "citadel_projectile" not in body: continue
        if not path or path in found or path in SKIP: continue
        name = path.rsplit("/", 1)[-1]
        if name.endswith(SKIP_NAME[0]) or name.startswith(SKIP_NAME[1]): continue
        found.append(path)
    return found

catalog = {}
for hero, body in heroes.items():
    if not hero.startswith("hero_") or "m_bPlayerSelectable = false" in body: continue
    if hero in ("hero_base", "hero_targetdummy") or "m_bDisabled = true" in body or "m_bInDevelopment = true" in body: continue
    bound = dict(re.findall(r"(ESlot_[A-Za-z_0-9]+) = \"([^\"]+)\"", body))
    entry = {}
    for slot, ab in bound.items():
        if slot.startswith("ESlot_Ability_") and slot[14:] in ("Mantle","Jump","Slide","ZipLine","ZipLineBoost","ClimbRope","Innate1","Innate2","Innate3","Held","Teleport"): continue
        parts = projectiles(abilities.get(ab, ""))
        if parts:
            label = "Gun" if slot == "ESlot_Weapon_Primary" else names.get(ab, "Alt fire" if ab.startswith("citadel_weapon_") else ab)
            entry[ab] = {"slot": slot, "name": label, "particles": parts}
            icon = ICON.search(abilities.get(ab, ""))
            if icon and not slot.startswith("ESlot_Weapon_"): entry[ab]["icon"] = icon.group(1)
    if entry:
        catalog[hero] = {"name": names.get(hero + ":n", hero), "abilities": entry}
        icon = HERO_ICON.search(body)
        if icon: catalog[hero]["icon"] = icon.group(1)

out = Path(__file__).parent / "catalog.json"
out.write_text(json.dumps(catalog, indent=1))
n = sum(len(p["particles"]) for h in catalog.values() for p in h["abilities"].values())
print(f"{len(catalog)} heroes, {sum(len(h["abilities"]) for h in catalog.values())} abilities, {n} particle refs -> {out}")
