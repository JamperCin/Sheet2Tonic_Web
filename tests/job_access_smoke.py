"""Actual browser staff upload/poll/delete against local backend. No AI."""
import os
from playwright.sync_api import sync_playwright, expect
from app.tonic_to_sheet import TonicToSheetRequest, convert

BASE = os.getenv("WEB_BASE_URL", "http://127.0.0.1:3000")
EXE = os.getenv("CHROMIUM_PATH")
XML = convert(TonicToSheetRequest(key_signature="C major", time_signature="4/4",
    title="Local timing exercise", voices=[{"name":"soprano","measures":["m:1 R:1 d:2"]}])).musicxml_text.encode()


def main():
    with sync_playwright() as pw:
        options={"headless":True,"args":["--no-sandbox"]}
        if EXE:
            options["executable_path"]=EXE
        browser=pw.chromium.launch(**options)
        page=browser.new_page()
        # No external score renderer/CDN or live AI is necessary for the
        # conversion result, polling and retention contract.
        page.route("https://**/*",lambda route: route.abort())
        requests=[]
        def observe(request):
            if "/api/v1/jobs/" in request.url and request.method in ("GET","DELETE"):
                requests.append((request.method,request.url,request.headers.get("x-job-token")))
        page.on("request",observe)
        page.goto(BASE,wait_until="domcontentloaded")
        page.locator("#file-input").set_input_files({"name":"exercise.musicxml","mimeType":"application/xml","buffer":XML})
        with page.expect_response(lambda r: "/api/v1/jobs/convert" in r.url and r.request.method=="POST") as created:
            page.locator("#convert-btn").click()
        response=created.value
        assert response.ok
        body=response.json()
        token=body["job_token"]
        job_id=body["job_id"]
        assert len(token)==43
        expect(page.locator("#status")).to_contain_text("Tonic draft generated",timeout=30000)
        methods=[method for method,url,header in requests if url.endswith("/"+job_id) and header==token]
        assert "GET" in methods and "DELETE" in methods, methods
        assert all(token not in url for _,url,_ in requests)
        status_url=next(url for method,url,header in requests if method=="GET" and header==token)
        assert page.request.get(status_url).status==404
        assert page.request.get(status_url,headers={"X-Job-Token":token}).status==404
        assert not page.evaluate("(token) => JSON.stringify(localStorage).includes(token) || JSON.stringify(sessionStorage).includes(token)",token)
        browser.close()
    print("Staff browser job credential, conversion and terminal deletion passed.")


if __name__ == "__main__":
    main()
