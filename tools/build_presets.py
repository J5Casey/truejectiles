"""Build the GameBanana preset VPKs by loading each preset on the live TRUEjectiles page (same code path users get)."""
import sys, pathlib
from playwright.sync_api import sync_playwright
OUT = pathlib.Path(sys.argv[1])
URL = "https://truejectiles.j5casey.win/"
with sync_playwright() as p:
    b = p.chromium.launch()
    names = [f"{s}-{b}" for b in ("transparent", "white") for s in ("normal", "big", "huge")]
    names += [f"cube-{s}-{b}" for b in ("transparent", "background") for s in ("normal", "big", "huge")]
    for name in names:
        ctx = b.new_context(accept_downloads=True); pg = ctx.new_page()
        pg.on("dialog", lambda d: d.accept())
        pg.goto(URL + "?nocache=" + name, wait_until="domcontentloaded"); pg.wait_for_selector("#heroList li"); pg.wait_for_timeout(1500)
        pg.select_option("#preset", name)
        pg.wait_for_timeout(3000)
        print(name, "|", pg.inner_text("#status"), "|", pg.inner_text("#summary"))
        *cube, size, bg = name.split("-")
        label = {"transparent": "Transparent", "white": "White", "background": "Dark background"}[bg]
        d = OUT / f"{'Spinning cube ' if cube else ''}{size.capitalize()} - {label}"; d.mkdir(parents=True, exist_ok=True)
        # the Download button; the Install button would try a running mod manager first
        with pg.expect_download(timeout=180000) as dl: pg.click("#download")
        dl.value.save_as(d / "pak01_dir.vpk")
        ctx.close()
    b.close()
