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

abilities = blocks((EX / "abilities.vdata").read_text())
heroes = blocks((EX / "heroes.vdata").read_text())

def projectiles(body):
    found = []
    for key, path in KEYS.findall(body):
        # m_particle only counts inside a projectile info block
        if key == "m_particle" and "citadel_projectile" not in body: continue
        if path and path not in found: found.append(path)
    return found

catalog = {}
for hero, body in heroes.items():
    if not hero.startswith("hero_") or "m_bPlayerSelectable = false" in body: continue
    bound = dict(re.findall(r"(ESlot_[A-Za-z_0-9]+) = \"([^\"]+)\"", body))
    entry = {}
    for slot, ab in bound.items():
        if slot.startswith("ESlot_Ability_") and slot[14:] in ("Mantle","Jump","Slide","ZipLine","ZipLineBoost","ClimbRope","Innate1","Innate2","Innate3","Held","Teleport"): continue
        parts = projectiles(abilities.get(ab, ""))
        if parts: entry[ab] = {"slot": slot, "particles": parts}
    if entry: catalog[hero] = entry

out = Path(__file__).parent / "catalog.json"
out.write_text(json.dumps(catalog, indent=1))
n = sum(len(p["particles"]) for h in catalog.values() for p in h.values())
print(f"{len(catalog)} heroes, {sum(len(h) for h in catalog.values())} abilities, {n} particle refs -> {out}")
