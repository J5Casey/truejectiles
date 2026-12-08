from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(); pg=b.new_page(viewport={"width":1500,"height":950})
    pg.on("dialog",lambda d:d.accept())
    pg.goto("https://truejectiles.j5casey.win/",wait_until="domcontentloaded"); pg.wait_for_selector("#heroList li"); pg.wait_for_timeout(1500)
    pg.click("#heroList li:nth-child(15)"); pg.wait_for_timeout(300)
    pg.click("#applyHero"); pg.wait_for_timeout(800)
    pg.screenshot(path="release/preview_site.png"); b.close()
