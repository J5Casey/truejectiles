# TRUEjectiles

Deadlock mod that turns hero projectiles into the "True..." Morgan Freeman meme, plus the browser builder for making
your own version with any image or GIF.

- **Builder:** https://truejectiles.j5casey.win (everything is built in your browser, nothing gets uploaded)
- **GameBanana:** https://gamebanana.com/mods/753272
- **Deadlock Mod Manager:** listed under Mod Sources → Builders, so the site can send builds straight to the manager

## Layout
- `index.html`, `src/`, `data/`, `vendor/`: the static site. `src/` has the VPK, KV3, particle and texture writers.
- `builder.json`: the descriptor Deadlock Mod Manager reads.
- `skele/`: the skeleton easter egg (a panorama script, compiled with CS2's resourcecompiler).
- `mod/`: the projectile catalog generator and the default image.
- `tools/`: preset and icon scripts. `test/`: node tests (`node --test test/`).
- `kit/`: [deadlock-modding-kit](https://github.com/J5Casey/deadlock-modding-kit) as a submodule
  (`git submodule update --init`).

License: GPL-3.0. The background removal model and runtime in `vendor/` keep their own licenses (`vendor/LICENSES.md`).
