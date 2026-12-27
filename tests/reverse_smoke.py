"""Opt-in local browser smoke test against a running research backend.

Set WEB_BASE_URL (default http://127.0.0.1:3000) and optionally CHROMIUM_PATH.
Requires playwright and a Chromium installation. AI is not enabled or billed.
"""
import os
import base64
import json
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

BASE = os.getenv("WEB_BASE_URL", "http://127.0.0.1:3000")
EXE = os.getenv("CHROMIUM_PATH")


def main():
    with sync_playwright() as playwright:
        options = {"headless": True, "args": ["--no-sandbox"]}
        if EXE:
            options["executable_path"] = EXE
        browser = playwright.chromium.launch(**options)
        page = browser.new_page(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
        page.goto(BASE + "/tonic-to-sheet.html", wait_until="domcontentloaded")
        expect(page.locator("#download-staff-pdf")).to_be_disabled()
        page.locator("#load-example").click()
        expect(page.locator("#voice-bass")).to_be_visible()
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-result")).to_be_visible(timeout=45000)
        expect(page.locator("#normalize-text")).to_contain_text("d:1 r:1 m:1 f:1")
        page.locator("#apply-normalized").click()
        expect(page.locator("#rhythm-format")).to_have_value("explicit")
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        expect(page.locator("#download-staff-pdf")).to_be_enabled()
        page.locator("#score-page").evaluate("(img) => img.decode()")
        assert page.locator("#score-page").evaluate("(img) => img.naturalWidth > 0")
        with page.expect_download() as xml:
            page.locator("#download-musicxml").click()
        assert "<score-partwise" in Path(xml.value.path()).read_text()
        with page.expect_download(timeout=45000) as pdf:
            page.locator("#download-staff-pdf").click()
        assert Path(pdf.value.path()).read_bytes().startswith(b"%PDF")
        # Preview and downloads invalidate as soon as the underlying notes change.
        page.locator("#voice-soprano").fill("d:1")
        expect(page.locator("#download-staff-pdf")).to_be_disabled()
        expect(page.locator("#score-placeholder")).to_be_visible()
        page.locator("#render-score").click()
        expect(page.locator("#editor-status")).to_contain_text("same number")
        # The image workflow cannot start without explicit consent.
        page.locator("summary").click()
        expect(page.locator("#recognize-image")).to_be_disabled()
        # Simulate a recognition draft without contacting OpenAI.
        calls = []
        def draft(route):
            calls.append(route.request.url)
            route.fulfill(status=200, content_type="application/json", body=json.dumps({
                "draft": {"voices": [{"name": "soprano", "measures": [
                    {"notation": "d : r | m : f", "issue": ""}]}], "issues": []},
                "review_required": True, "issues": [],
                "candidate": {"key_signature": "C major", "time_signature": "4/4",
                    "rhythm_format": "explicit", "title": "",
                    "voices": [{"name": "soprano", "measures": ["d:1 r:1 m:1 f:1"]}]}
            }))
        page.route("**/tonic-to-sheet/recognize-image", draft)
        for name in ("alto", "tenor", "bass"):
            page.locator(f"[data-voice={name}]").uncheck()
        page.locator("#ai-file").set_input_files({"name": "exercise.png", "mimeType": "image/png",
            "buffer": base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9xkAAAAASUVORK5CYII=")})
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#ai-consent").check()
        page.locator("#recognize-image").click()
        expect(page.locator("#ai-review")).to_be_visible()
        expect(page.locator("#apply-ai")).to_be_disabled()
        expect(page.locator("#score-placeholder")).to_be_visible()
        page.locator("#ai-confirm").check()
        page.locator("#apply-ai").click()
        assert len(calls) == 1
        expect(page.locator("#voice-soprano")).to_have_value("d:1 r:1 m:1 f:1")
        expect(page.locator("#score-placeholder")).to_be_visible()
        page.locator("#load-example").click()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        page.locator("#score-page").evaluate("(img) => img.decode()")
        if os.getenv("SMOKE_SCREENSHOT"):
            page.screenshot(path=os.environ["SMOKE_SCREENSHOT"], full_page=True)
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.locator("#score-zoom").select_option("200")
        assert page.locator("#score-viewport").evaluate("(el) => el.scrollWidth > el.clientWidth")
        page.locator("#score-zoom").select_option("100")
        if os.getenv("SMOKE_MOBILE_SCREENSHOT"):
            page.screenshot(path=os.environ["SMOKE_MOBILE_SCREENSHOT"], full_page=True)
        browser.close()
    print("Reverse workspace smoke test passed: editing, normalization, engraving, downloads, simulated AI review and mobile zoom.")


if __name__ == "__main__":
    main()
