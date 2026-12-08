"""Build the GameBanana preset VPKs by loading each preset on the live TRUEjectiles page (same code path users get)."""
import sys, pathlib
from playwright.sync_api import sync_playwright
OUT = pathlib.Path(sys.argv[1])
URL = "https://truejectiles.j5casey.win/"
with sync_playwright() as p:
    b = p.chromium.launch()
    for name in ("normal", "big", "huge"):
        ctx = b.new_context(accept_downloads=True); pg = ctx.new_page()
        pg.on("dialog", lambda d: d.accept())
        pg.goto(URL + "?nocache=" + name, wait_until="domcontentloaded"); pg.wait_for_selector("#heroList li"); pg.wait_for_timeout(1500)
        pg.select_option("#preset", name)
        pg.wait_for_function("document.querySelector('#status').textContent.includes('preset')", timeout=30000) if False else pg.wait_for_timeout(3000)
        print(name, "|", pg.inner_text("#status"), "|", pg.inner_text("#summary"))
        d = OUT / name.capitalize(); d.mkdir(parents=True, exist_ok=True)
        with pg.expect_download(timeout=180000) as dl: pg.click("#build")
        dl.value.save_as(d / "pak01_dir.vpk")
        ctx.close()
    b.close()
