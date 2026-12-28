"""Actual local browser: required/invalid policy blocks staff and reverse uploads."""
import os
import json
from playwright.sync_api import sync_playwright, expect

BASE = os.getenv("WEB_BASE_URL", "http://127.0.0.1:3000")
REQUIRED = {"version":1,"state":"configured","account_required":True,
            "minute_post_limit":12,"daily_post_limit":120}


def main():
    with sync_playwright() as pw:
        options = {"headless":True,"args":["--no-sandbox"]}
        if os.getenv("CHROMIUM_PATH"):
            options["executable_path"] = os.environ["CHROMIUM_PATH"]
        browser = pw.chromium.launch(**options)
        for policy, message in [(REQUIRED, "secure, approved web build"),
                                ({"version":2,"state":"configured"}, "policy is unavailable")]:
            page = browser.new_page()
            page.route("https://**/*", lambda r: r.abort())
            posted = []
            page.on("request", lambda r: posted.append(r.url)
                    if r.method == "POST" and "/api/v1/" in r.url else None)
            page.route("**/api/v1/access-policy", lambda r: r.fulfill(
                status=200,content_type="application/json",
                headers={"Access-Control-Allow-Origin":"*"},
                body=json.dumps(policy)))
            page.goto(BASE,wait_until="domcontentloaded")
            page.locator("#file-input").set_input_files({"name":"synthetic.xml",
                "mimeType":"application/xml","buffer":b"<synthetic/>"})
            page.locator("#convert-btn").click()
            expect(page.locator("#status")).to_contain_text(message)
            page.goto(BASE+"/tonic-to-sheet.html",wait_until="domcontentloaded")
            page.locator("#load-example").click()
            page.locator("#normalize-score").click()
            expect(page.locator("#editor-status")).to_contain_text(message)
            assert posted == [], posted
            page.close()
        browser.close()
    print("Both actual web workspaces blocked protected uploads on required/incompatible access policy.")


if __name__ == "__main__":
    main()
