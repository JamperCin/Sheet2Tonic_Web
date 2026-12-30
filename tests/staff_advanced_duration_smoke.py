"""Focused local UI/API smoke test for original geometry diagnostics.

Run against a local research backend with local English lyric OCR enabled.
No engraving or AI provider is required. WEB_BASE_URL and CHROMIUM_PATH
match the reverse workspace smoke test.
"""
from io import BytesIO
import os

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright, expect

BASE=os.getenv("WEB_BASE_URL","http://127.0.0.1:3000")


def image_buffer(im,name):
    buf=BytesIO();im.save(buf,format="PNG")
    return {"name":name,"mimeType":"image/png","buffer":buf.getvalue()}


def rest_staff_image():
    im=Image.new("L",(680,160),255);d=ImageDraw.Draw(im)
    spacing=20;middle=80
    for j in range(2,7):d.line((8,j*spacing,672,j*spacing),fill=0,width=2)
    d.ellipse((53,73,77,87),fill=0);d.line((76,80,76,26),fill=0,width=2)
    for x,count,dotted in [(170,2,False),(280,2,True),(410,3,False)]:
        top=middle-(count+1)*spacing/2;bottom=top+(count+1)*spacing
        sx=lambda y:x+(.8+(count-1)*.25)*spacing-.25*(y-top)
        d.line((round(sx(top)),round(top),round(sx(bottom)),round(bottom)),fill=0,width=3)
        for i in range(count):
            cy=top+(.30+i)*spacing;cx=sx(cy)-.60*spacing;r=.27*spacing
            d.ellipse((round(cx-r),round(cy-r),round(cx+r),round(cy+r)),fill=0)
            d.polygon([(round(cx-.12*spacing),round(cy+.18*spacing)),
                       (round(sx(cy+.22*spacing)),round(cy+.22*spacing)),
                       (round(sx(cy+.39*spacing)),round(cy+.39*spacing)),
                       (round(cx+.12*spacing),round(cy+.25*spacing))],fill=0)
        if dotted:
            dx=round(sx(top))+10
            d.ellipse((dx-3,67,dx+3,73),fill=0)
    return image_buffer(im,"rest-diagnostic.png")


def staff_image(mode):
    if mode=="rests":return rest_staff_image()
    im=Image.new("L",(680,160),255);d=ImageDraw.Draw(im)
    for y in (48,64,80,96,112):
        d.line((12,y,668,y),fill=0,width=2)
    d.line((662,48,662,112),fill=0,width=3)
    heads=[(105,80),(225,80),(345,80)] if mode=="mixed" else [(105,64),(225,64)]
    for x,y in heads:
        d.ellipse((x-10,y-7,x+10,y+7),fill=0,outline=0,width=2)
        d.line((x+9,y,x+9,y-35),fill=0,width=2)
    if mode=="mixed":
        d.rectangle((114,45,354,50),fill=0)
        d.rectangle((114,55,234,60),fill=0)
    else:
        for x in (122,133):d.ellipse((x,54,x+5,59),fill=0)
    return image_buffer(im,"staff-diagnostic.png")


def main():
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or None,
                                  headless=True,args=["--no-sandbox"])
        page=browser.new_page()
        page.goto(BASE+"/tonic-to-sheet.html")
        expect(page.locator("#voice-soprano")).to_be_visible()
        page.locator("#rhythm-format").select_option("explicit")
        page.locator("#lyric-ocr-workspace > summary").click()
        page.locator("#lyric-ocr-check").click()
        expect(page.locator("#lyric-ocr-status")).to_contain_text("Local OCR configured")
        page.locator("#lyric-ocr-language").select_option("eng")
        lyric=Image.new("L",(680,64),255)
        font=ImageFont.truetype("DejaVuSans.ttf",22)
        ImageDraw.Draw(lyric).text((90,12),"Test   sample",fill=0,font=font)
        for mode,bar,meter,expected_text in [
            ("dots","d:7/4 r:1","11/16","double dotted"),
            ("mixed","d:1/4 r:1/4 m:1/2","1/4","2 mark(s)"),
            ("rests","d:1 R:1/4 R:3/8 R:1/8","7/16","sixteenth rest")]:
            page.locator("#time-signature").select_option(meter)
            page.locator("#voice-soprano").fill(bar)
            page.locator("#lyric-ocr-file").set_input_files(image_buffer(lyric,"lyric-diagnostic.png"))
            page.locator("#lyric-ocr-prepare").click()
            expect(page.locator("#lyric-ocr-result")).to_be_visible(timeout=15000)
            for detail in ("#lyric-alignment","#lyric-notehead-workspace"):
                if not page.locator(detail).evaluate("(e)=>e.open"):
                    page.locator(detail+" > summary").click()
            page.locator("#lyric-staff-file").set_input_files(staff_image(mode))
            page.locator("#lyric-staff-span").check()
            # Consistent total, wrong duration at each selected event.
            def tamper(route):
                response=route.fetch();data=response.json()
                assert data["version"]==6 and data["proposal_state"]=="review_ordered_candidates",data
                i,j=(1,2) if mode=="rests" else (0,len(data["candidates"])-1)
                a,b=data["candidates"][i],data["candidates"][j]
                for key in ("mark_count","dot_count","duration_quarters","rhythm_evidence"):
                    a[key],b[key]=b[key],a[key]
                for index,c in ((i,a),(j,b)):
                    data["proposals"][index].update(duration_quarters=c["duration_quarters"],rhythm_evidence=c["rhythm_evidence"])
                route.fulfill(response=response,json=data)
            page.route("**/lyric-review/noteheads",tamper)
            page.locator("#lyric-staff-detect").click()
            expect(page.locator("#lyric-staff-status")).to_contain_text("Invalid staff symbol candidate response")
            expect(page.locator("#lyric-staff-copy")).to_be_disabled()
            page.unroute("**/lyric-review/noteheads",tamper)
            page.locator("#lyric-staff-detect").click()
            expect(page.locator("#lyric-staff-status")).to_contain_text("Unreviewed ordered positions")
            expect(page.locator("#lyric-staff-candidates")).to_contain_text(expected_text)
            page.locator("#lyric-staff-copy").click()
            expect(page.locator("#lyric-anchor-fields input[data-anchor='1']")).not_to_have_value("")
            expect(page.locator("#voice-soprano")).to_have_value(bar)
            expect(page.locator("#lyric-ocr-apply")).to_be_disabled()
            if mode=="rests":
                for blocked in (2,3,4):
                    expect(page.locator(f"#lyric-ocr-slots input[data-event='{blocked}']")).to_have_count(0)
        browser.close()
    print("Advanced rhythm browser smoke passed (double dots, mixed beams, dotted rests, tampered sequence rejection).")


if __name__=="__main__":
    main()
