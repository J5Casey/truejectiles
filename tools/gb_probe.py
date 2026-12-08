import sys
from playwright.sync_api import sync_playwright
UA="Mozilla/5.0 (X11; Linux x86_64; rv:158.0) Gecko/20100101 Firefox/158.0"
with sync_playwright() as p:
    b=p.firefox.launch(); c=b.new_context(storage_state="tools/gb/state.json",user_agent=UA,viewport={"width":1400,"height":1000})
    pg=c.new_page(); pg.goto(sys.argv[1],wait_until="domcontentloaded"); pg.wait_for_timeout(5000)
    pg.screenshot(path=sys.argv[2],full_page=True); print(pg.url); print(pg.title())
    open(sys.argv[2]+".html","w").write(pg.content())
    c.storage_state(path="tools/gb/state.json"); b.close()
