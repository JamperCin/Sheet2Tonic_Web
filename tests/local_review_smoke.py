"""Browser smoke for real offline packet -> reviewed validation, no AI requests."""
import copy
import json
import os
from pathlib import Path

from playwright.sync_api import sync_playwright,expect

BASE=os.getenv("WEB_BASE_URL","http://127.0.0.1:3000")
EXE=os.getenv("CHROMIUM_PATH")
FIXTURE=Path(os.environ["LOCAL_REVIEW_FIXTURE"])


def main():
    with sync_playwright() as pw:
        opts={"headless":True,"args":["--no-sandbox"]}
        if EXE:opts["executable_path"]=EXE
        browser=pw.chromium.launch(**opts)
        page=browser.new_page(viewport={"width":1280,"height":900})
        errors=[];posts=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.on("request",lambda r:posts.append((r.url,r.post_data)) if r.method=="POST" else None)
        page.goto(BASE+"/tonic-to-sheet.html")
        page.locator("#local-review-workspace summary").click()
        original=page.locator("#voice-soprano").input_value()
        page.locator("#local-review-file").set_input_files(str(FIXTURE))
        expect(page.locator("#local-review-status")).to_contain_text("Packet integrity checked locally")
        expect(page.locator("#local-review-rows canvas")).to_be_visible()
        assert not posts
        entry=page.locator("#local-review-rows textarea")
        confirm=page.locator("#local-review-rows input[type=checkbox]")
        expect(entry).to_have_value("")
        expect(page.locator("#validate-local-review")).to_be_disabled()
        entry.fill("R")
        confirm.check()
        expect(page.locator("#validate-local-review")).to_be_disabled()
        page.locator("#local-review-confirm").check()
        expect(page.locator("#validate-local-review")).to_be_enabled()

        # Never POST on disabled or incompatible status, even after confirmation.
        pattern="**/api/v1/tonic-to-sheet/local-review-status"
        page.route(pattern,lambda route:route.fulfill(status=200,json={"version":1,"state":"disabled","max_review_bytes":2*1024*1024},
                                                     headers={"Access-Control-Allow-Origin":BASE}))
        page.locator("#validate-local-review").click()
        expect(page.locator("#local-review-status")).to_contain_text("disabled or incompatible")
        assert not posts
        page.unroute(pattern)

        # Real backend, explicit source review. The request has no pixel/PNG bytes.
        page.locator("#validate-local-review").click()
        expect(page.locator("#local-review-result")).to_be_visible()
        expect(page.locator("#local-review-events")).to_contain_text("R:1")
        assert len(posts)==1 and posts[0][0].endswith("/validate-local-review")
        payload=json.loads(posts[0][1]);assert "ink_base64" not in posts[0][1] and len(payload["measures"])==1
        assert payload["measures"][0]["reviewed_notation"]=="R"
        assert payload["measures"][0]["source_reviewed"] is True
        assert page.locator("#voice-soprano").input_value()==original
        expect(page.locator("#download-staff-pdf")).to_be_disabled()

        # Changes invalidate the candidate and the corresponding review confirmation.
        entry.fill("d")
        expect(page.locator("#local-review-result")).to_be_hidden()
        expect(confirm).not_to_be_checked()
        expect(page.locator("#validate-local-review")).to_be_disabled()
        entry.fill("R")
        confirm.check()
        page.locator("#validate-local-review").click()
        expect(page.locator("#local-review-result")).to_be_visible()
        page.locator("#apply-local-review").click()
        expect(page.locator("#voice-soprano")).to_have_value("R:1")
        expect(page.locator("#rhythm-format")).to_have_value("explicit")
        expect(page.locator("#local-review-content")).to_be_hidden()
        expect(page.locator("#download-staff-pdf")).to_be_disabled()

        # Corrupt the source binding; the packet must be refused before any POST.
        bad=json.loads(FIXTURE.read_text());bad["rows"][0]["draft"]["source_sha256"]="0"*64
        count=len(posts)
        page.locator("#local-review-file").set_input_files({"name":"bad.json","mimeType":"application/json","buffer":json.dumps(bad).encode()})
        expect(page.locator("#local-review-status")).to_contain_text("Cannot import")
        expect(page.locator("#local-review-content")).to_be_hidden()
        assert len(posts)==count and not errors,(posts,errors)

        # Mobile width remains in bounds with a real source crop.
        page.set_viewport_size({"width":390,"height":844})
        page.locator("#local-review-file").set_input_files(str(FIXTURE))
        expect(page.locator("#local-review-content")).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        browser.close()
    print("Local review: real packet, digest rejection, disabled preflight, review gates, real backend validation, pixels withheld, invalidation, explicit editor apply, mobile width passed.")


if __name__=="__main__":
    main()
