"""Uses the page in Chromium, on a desk and on a phone, and asks axe-core about it.

python bench/check_page.py [axe.min.js] [--pictures]
"""

from __future__ import annotations

import functools
import pathlib
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import Page, expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
CARD = """
  .lead, .in, .key, section, footer, #errors { display: none !important }
  main { padding: 0 56px } h1 { font-size: 98px; margin: 44px 0 26px; white-space: nowrap } #answer { display: none }
  #table { font-size: 21px } #table tr:nth-child(n+7) { display: none } #table th, #table td { height: 58px }
"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_: object) -> None:
        pass


def use(page: Page, address: str) -> None:
    answer = page.locator("#answer")
    page.goto(address)
    expect(answer).to_have_text("Git hides 4 files that Docker and VS Code still ship.")
    page.get_by_role("button", name="The same with **/").click()
    expect(answer).to_have_text("Everything that Git hides stays out of the others too.")
    expect(page.locator("#errors li")).to_have_count(1)
    page.fill("#list", ".env")
    page.fill("#files", "./api\\\\.env")
    expect(answer).to_have_text("Git hides api/.env. Docker and VS Code ship it.")
    page.fill("#files", "<img src=x>")
    expect(page.locator("#table tbody th")).to_have_text("<img src=x>")
    expect(answer).to_have_text("Git hides nothing with this list.")
    page.fill("#files", "")
    expect(answer).to_have_text("Write a file or two on the right.")


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT / "site")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}/"
    axe = [a for a in sys.argv[1:] if a.endswith(".js")]
    with sync_playwright() as play:
        browser = play.chromium.launch()
        for width, height in ((1280, 900), (390, 844), (320, 640)):
            page = browser.new_context(viewport={"width": width, "height": height}, bypass_csp=bool(axe)).new_page()
            said: list[str] = []
            page.on("console", lambda m, said=said: said.append(m.text))
            page.on("pageerror", lambda e, said=said: said.append(str(e)))
            outside: list[str] = []
            page.on("request", lambda r, o=outside: None if r.url.startswith((address, "data:")) else o.append(r.url))
            use(page, address)
            page.goto("about:blank")
            page.goto(address)
            for example in ("copied", "keep"):
                page.locator(f"[data-list={example}]").click()
                assert page.evaluate("document.documentElement.scrollWidth") <= width, f"wider than {width}"
                if axe:
                    page.evaluate(pathlib.Path(axe[0]).read_text("utf-8"))
                    found = page.evaluate("axe.run().then(r => r.violations.map(v => [v.id, v.nodes[0].html]))")
                    assert not found, found
            assert not said, said
            assert not outside, outside
            print(f"{width} x {height}: fine")
        if "--pictures" in sys.argv:
            card = browser.new_context(viewport={"width": 1200, "height": 630}, bypass_csp=True).new_page()
            card.goto(address)
            card.add_style_tag(content=CARD)
            card.evaluate("document.fonts.ready")
            card.screenshot(path=str(ROOT / "site" / "card.png"))
            demo = browser.new_page(viewport={"width": 1280, "height": 1090})
            demo.goto(address)
            demo.evaluate("document.fonts.ready")
            demo.screenshot(path=str(ROOT / "docs" / "demo.png"))
        browser.close()


if __name__ == "__main__":
    main()
