"""Opt-in local browser smoke test against a running research backend.

Set WEB_BASE_URL (default http://127.0.0.1:3000) and optionally CHROMIUM_PATH.
Requires playwright and a Chromium installation. AI is not enabled or billed.
"""
import os
import base64
import json
import re
import fitz
from pathlib import Path
from copy import deepcopy
from xml.etree import ElementTree as ET

from playwright.sync_api import sync_playwright, expect

BASE = os.getenv("WEB_BASE_URL", "http://127.0.0.1:3000")
EXE = os.getenv("CHROMIUM_PATH")


def shared_staff_xml(text):
    """Repack the generic SATB exercise into one two-staff MusicXML part."""
    root = ET.fromstring(text)
    parts = root.findall("part")
    assert [part.get("id") for part in parts] == ["soprano", "alto", "tenor", "bass"]
    part_list = root.find("part-list")
    part_list.clear()
    score_part = ET.SubElement(part_list, "score-part", id="choir")
    ET.SubElement(score_part, "part-name").text = "Choir"
    for part in parts:
        root.remove(part)
    combined = ET.SubElement(root, "part", id="choir")
    for index, source_measure in enumerate(parts[0].findall("measure")):
        measure = ET.SubElement(combined, "measure", dict(source_measure.attrib))
        source_attributes = source_measure.find("attributes")
        if source_attributes is not None:
            attributes = deepcopy(source_attributes)
            clef = attributes.find("clef")
            staves = ET.Element("staves")
            staves.text = "2"
            attributes.insert(list(attributes).index(clef), staves)
            clef.set("number", "1")
            lower = ET.SubElement(attributes, "clef", number="2")
            ET.SubElement(lower, "sign").text = "F"
            ET.SubElement(lower, "line").text = "4"
            measure.append(attributes)
        previous_duration = 0
        for i, part in enumerate(parts):
            if i:
                backup = ET.SubElement(measure, "backup")
                ET.SubElement(backup, "duration").text = str(previous_duration)
            notes = part.findall("measure")[index].findall("note")
            previous_duration = 0
            for note in notes:
                node = deepcopy(note)
                node.find("voice").text = str(i % 2 + 1)
                staff = ET.Element("staff")
                staff.text = str(i // 2 + 1)
                notations = node.find("notations")
                if notations is None:
                    node.append(staff)
                else:
                    node.insert(list(node).index(notations), staff)
                measure.append(node)
                previous_duration += int(node.findtext("duration"))
    return ET.tostring(root, encoding="utf-8")


def main():
    with sync_playwright() as playwright:
        options = {"headless": True, "args": ["--no-sandbox"]}
        if EXE:
            options["executable_path"] = EXE
        browser = playwright.chromium.launch(**options)
        page = browser.new_page(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
        page.goto(BASE + "/tonic-to-sheet.html", wait_until="domcontentloaded")
        expect(page.locator("#download-staff-pdf")).to_be_disabled()
        page.locator("#voice-soprano").fill("d¹ : r₁ | m : f")
        page.locator("#normalize-score").click()
        expect(page.locator("#editor-status")).to_contain_text("no verified mapping")
        page.locator("#source-conventions > summary").click()
        page.locator("#source-conventions details > summary").click()
        page.locator("#digit-offset-0").select_option("1")
        page.locator("#digit-offset-3").select_option("0")
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("d':1 r:1 m:1 f:1")
        page.locator("#apply-normalized").click()
        expect(page.locator("#digit-offset-0")).to_have_value("")
        page.locator("#rhythm-format").select_option("traditional")
        page.locator("#voice-soprano").fill("d . : r | m : f")
        page.locator("#normalize-score").click()
        expect(page.locator("#editor-status")).to_contain_text("Empty subdivided slot")
        if not page.locator("#source-conventions").evaluate("(el) => el.open"):
            page.locator("#source-conventions > summary").click()
        page.locator("#source-octave-soprano").select_option("3")
        page.locator("#blank-rests").check()
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("d,:1/2 R:1/2 r,:1 m,:1 f,:1")
        page.locator("#apply-normalized").click()
        expect(page.locator("#source-conventions")).to_be_hidden()
        expect(page.locator("#source-octave-soprano")).to_have_value("4")
        expect(page.locator("#blank-rests")).not_to_be_checked()
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("d,:1/2 R:1/2 r,:1 m,:1 f,:1")
        page.locator("#rhythm-format").select_option("traditional")
        expect(page.locator("#rhythm-hint")).to_contain_text("Off-beat sustains")
        page.locator("#voice-soprano").fill("d . r : - | m : f")
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("d:1/2 r:1/2~ r:1 m:1 f:1")
        page.locator("#apply-normalized").click()
        expect(page.locator("#voice-soprano")).to_have_value("d:1/2 r:1/2~ r:1 m:1 f:1")
        page.locator("#rhythm-format").select_option("explicit")
        page.locator("#voice-soprano").fill("d:1/2 r:3/2 m:1 f:1")
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("d:1/2 r:3/2 m:1 f:1")
        # A silent odd-meter bar uses the exact bar duration, not an
        # unsupported ordinary note glyph. Verify actual render/download/import.
        page.locator("#time-signature").select_option("5/4")
        expect(page.locator("#rhythm-hint")).to_contain_text("R:5")
        page.locator("#voice-soprano").fill("R:5\nd:4 R:1")
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("R:5")
        page.locator("#apply-normalized").click()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        with page.expect_download() as odd_download:
            page.locator("#download-musicxml").click()
        odd_xml=Path(odd_download.value.path()).read_bytes()
        rest=ET.fromstring(odd_xml).find(".//note")
        assert rest.find("rest").get("measure") == "yes" and rest.findtext("duration") == "320"
        with page.expect_download(timeout=45000) as odd_pdf:
            page.locator("#download-staff-pdf").click()
        assert Path(odd_pdf.value.path()).read_bytes().startswith(b"%PDF")
        page.locator("#exact-import summary").click()
        page.locator("#import-file").set_input_files({
            "name":"odd-rest.musicxml", "mimeType":"application/xml", "buffer":odd_xml,
        })
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-mapping")).to_be_visible(timeout=45000)
        expect(page.locator("#import-parts select")).to_have_count(1)
        expect(page.locator("#import-parts select")).to_have_value("soprano")
        page.locator("#convert-import").click()
        expect(page.locator("#import-events")).to_contain_text("R:5")
        page.locator("#apply-import").click()
        expect(page.locator("#time-signature")).to_have_value("5/4")
        expect(page.locator("#voice-soprano")).to_have_value("R:5\nd:4 R:1")
        page.locator("#exact-import summary").click()
        # Explicit modulation: a G4 tie changes sol-fa from s to d.
        page.locator("#time-signature").select_option("4/4")
        page.locator("#key-signature").select_option("C major")
        soprano = "s:4~\n@key=G major; d:4\n@key=C major; R:4"
        bass = "R:4\n@key=G major; R:4\n@key=C major; R:4"
        page.locator("#voice-soprano").fill(soprano)
        page.locator('[data-voice="bass"]').check()
        page.locator("#voice-bass").fill("R:4\nR:4\nR:4")
        page.locator("#normalize-score").click()
        expect(page.locator("#editor-status")).to_contain_text("all voices")
        page.locator("#voice-bass").fill(bass)
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("@key=G major; d:4")
        page.locator("#apply-normalized").click()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        expect(page.locator("#preview-meta")).to_contain_text("+ key changes")
        with page.expect_download() as mod_download:
            page.locator("#download-musicxml").click()
        mod_xml = Path(mod_download.value.path()).read_bytes()
        for part in ET.fromstring(mod_xml).findall("part"):
            assert [k.findtext("fifths") for k in part.findall("measure/attributes/key")] == ["0", "1", "0"]
        with page.expect_download(timeout=45000) as mod_pdf:
            page.locator("#download-staff-pdf").click()
        assert Path(mod_pdf.value.path()).read_bytes().startswith(b"%PDF")
        page.locator("#exact-import summary").click()
        page.locator("#import-file").set_input_files({
            "name": "key-change.musicxml", "mimeType": "application/xml", "buffer": mod_xml,
        })
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-parts select")).to_have_count(2, timeout=45000)
        page.locator("#convert-import").click()
        expect(page.locator("#import-meta")).to_contain_text("+ key changes")
        expect(page.locator("#import-events")).to_contain_text("@key=G major; d:4")
        page.locator("#apply-import").click()
        expect(page.locator("#voice-soprano")).to_have_value(soprano)
        expect(page.locator("#voice-bass")).to_have_value(bass)
        page.locator("#exact-import summary").click()
        # Combined modulation, a same-duration meter change, and an odd full rest.
        soprano = "s:4~\n@key=G major; @meter=3/4; d:2 R:1\n@meter=6/8; R:3\n@meter=5/4; R:5"
        bass = "R:4\n@key=G major; @meter=3/4; R:3\n@meter=6/8; R:3\n@meter=5/4; R:5"
        page.locator("#voice-soprano").fill(soprano)
        page.locator("#voice-bass").fill(bass.replace("@meter=6/8; ", ""))
        page.locator("#normalize-score").click()
        expect(page.locator("#editor-status")).to_contain_text("all voices")
        page.locator("#voice-bass").fill(bass)
        # A valid-looking but incomplete response with a lost equal-length
        # meter change must not become reviewable normalized events.
        def drop_meter(route):
            response = route.fetch()
            data = response.json()
            for voice in data["voices"]:
                voice["measures"][2] = "R:3"
            route.fulfill(response=response, json=data)
        page.route("**/tonic-to-sheet/normalize", drop_meter)
        page.locator("#normalize-score").click()
        expect(page.locator("#editor-status")).to_contain_text("did not preserve the key, meter, repeat and ending schedule")
        expect(page.locator("#normalize-result")).to_be_hidden()
        page.unroute("**/tonic-to-sheet/normalize", drop_meter)
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("@meter=6/8; R:3")
        page.locator("#apply-normalized").click()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        expect(page.locator("#preview-meta")).to_contain_text("+ meter changes")
        with page.expect_download() as meter_download:
            page.locator("#download-musicxml").click()
        meter_xml = Path(meter_download.value.path()).read_bytes()
        for part in ET.fromstring(meter_xml).findall("part"):
            assert [(t.findtext("beats"), t.findtext("beat-type")) for t in part.findall("measure/attributes/time")] == [
                ("4","4"), ("3","4"), ("6","8"), ("5","4")]
            assert part.find("measure[@number='4']/note/rest").get("measure") == "yes"
        with page.expect_download(timeout=45000) as meter_pdf:
            page.locator("#download-staff-pdf").click()
        assert Path(meter_pdf.value.path()).read_bytes().startswith(b"%PDF")
        page.locator("#exact-import summary").click()
        page.locator("#import-file").set_input_files({
            "name": "meter-change.musicxml", "mimeType": "application/xml", "buffer": meter_xml,
        })
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-parts select")).to_have_count(2, timeout=45000)
        page.locator("#convert-import").click()
        expect(page.locator("#import-meta")).to_contain_text("+ meter changes")
        expect(page.locator("#import-events")).to_contain_text("@key=G major; @meter=3/4; d:2 R:1")
        page.locator("#apply-import").click()
        expect(page.locator("#voice-soprano")).to_have_value(soprano)
        expect(page.locator("#voice-bass")).to_have_value(bass)
        page.locator("#exact-import summary").click()
        # Tuplet grouping can be lost even when all durations remain valid.
        page.locator("#key-signature").select_option("C major")
        page.locator("#time-signature").select_option("3/8")
        soprano = "T2:3 d:3/4 d:3/4\nT3:2 d:1/3 R:1/3 m:1/3 R:1/2"
        bass = "R:3/2\nR:3/2"
        page.locator("#voice-soprano").fill(soprano)
        page.locator("#voice-bass").fill(bass)
        def drop_tuplet(route):
            response = route.fetch()
            data = response.json()
            data["voices"][0]["measures"][0] = "d:3/4 d:3/4"
            route.fulfill(response=response,json=data)
        page.route("**/tonic-to-sheet/normalize",drop_tuplet)
        page.locator("#normalize-score").click()
        expect(page.locator("#editor-status")).to_contain_text("did not preserve the tuplet grouping")
        expect(page.locator("#normalize-result")).to_be_hidden()
        page.unroute("**/tonic-to-sheet/normalize",drop_tuplet)
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("T3:2 d:1/3 R:1/3 m:1/3")
        page.locator("#apply-normalized").click()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        expect(page.locator("#preview-meta")).to_contain_text("+ tuplets")
        with page.expect_download() as td:
            page.locator("#download-musicxml").click()
        tuplet_xml=Path(td.value.path()).read_bytes()
        root=ET.fromstring(tuplet_xml)
        assert [n.findtext("actual-notes") for n in root.findall("part/measure/note/time-modification")] == ["2","2","3","3","3"]
        assert [n.get("type") for n in root.findall("part/measure/note/notations/tuplet")] == ["start","stop","start","stop"]
        with page.expect_download(timeout=45000) as tp:
            page.locator("#download-staff-pdf").click()
        assert Path(tp.value.path()).read_bytes().startswith(b"%PDF")
        page.locator("#exact-import summary").click()
        page.locator("#import-file").set_input_files({"name":"tuplets.musicxml","mimeType":"application/xml","buffer":tuplet_xml})
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-parts select")).to_have_count(2,timeout=45000)
        page.locator("#convert-import").click()
        expect(page.locator("#import-meta")).to_contain_text("+ tuplets")
        expect(page.locator("#import-events")).to_contain_text("T2:3 d:3/4 d:3/4")
        page.locator("#apply-import").click()
        expect(page.locator("#voice-soprano")).to_have_value(soprano)
        expect(page.locator("#voice-bass")).to_have_value(bass)
        page.locator("#exact-import summary").click()
        # Whole repeat schedules must survive normalization, even when notes do not change.
        page.locator("#time-signature").select_option("2/4")
        soprano="@repeat=start; T3:2 d:1/3 R:1/3 m:1/3 R:1\n@repeat=end; R:2"
        bass="@repeat=start; R:2\n@repeat=end; R:2"
        page.locator("#voice-soprano").fill(soprano)
        page.locator("#voice-bass").fill(bass)
        def drop_repeats(route):
            response=route.fetch()
            data=response.json()
            for voice in data["voices"]:
                voice["measures"]=[bar.split("; ",1)[-1] for bar in voice["measures"]]
            route.fulfill(response=response,json=data)
        page.route("**/tonic-to-sheet/normalize",drop_repeats)
        page.locator("#normalize-score").click()
        expect(page.locator("#editor-status")).to_contain_text("did not preserve the key, meter, repeat and ending schedule")
        expect(page.locator("#normalize-result")).to_be_hidden()
        page.unroute("**/tonic-to-sheet/normalize",drop_repeats)
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("@repeat=start; T3:2")
        page.locator("#apply-normalized").click()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        expect(page.locator("#preview-meta")).to_contain_text("+ repeats")
        with page.expect_download() as rd:
            page.locator("#download-musicxml").click()
        repeat_xml=Path(rd.value.path()).read_bytes()
        for part in ET.fromstring(repeat_xml).findall("part"):
            assert len(part.findall("measure"))==2
            assert [r.get("direction") for r in part.findall("measure/barline/repeat")]==["forward","backward"]
        with page.expect_download(timeout=45000) as rp:
            page.locator("#download-staff-pdf").click()
        assert Path(rp.value.path()).read_bytes().startswith(b"%PDF")
        page.locator("#exact-import summary").click()
        page.locator("#import-file").set_input_files({"name":"repeat.musicxml","mimeType":"application/xml","buffer":repeat_xml})
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-parts select")).to_have_count(2,timeout=45000)
        page.locator("#convert-import").click()
        expect(page.locator("#import-meta")).to_contain_text("+ repeats")
        page.locator("#apply-import").click()
        expect(page.locator("#voice-soprano")).to_have_value(soprano)
        expect(page.locator("#voice-bass")).to_have_value(bass)
        page.locator("#exact-import summary").click()
        # Alternate ending boundaries, including an open second bracket,
        # must survive import and normalize without unfolding the score.
        soprano="@repeat=start; T3:2 d:1/3 R:1/3 m:1/3 R:1\n@repeat=end; @ending=1-both; m:2\n@ending=2-both-discontinue; r:2"
        bass="@repeat=start; R:2\n@repeat=end; @ending=1-both; R:2\n@ending=2-both-discontinue; R:2"
        page.locator("#voice-soprano").fill(soprano)
        page.locator("#voice-bass").fill(bass)
        def drop_endings(route):
            response=route.fetch()
            data=response.json()
            for voice in data["voices"]:
                voice["measures"]=[re.sub(r"@ending=[^;]+; ","",bar) for bar in voice["measures"]]
            route.fulfill(response=response,json=data)
        page.route("**/tonic-to-sheet/normalize",drop_endings)
        page.locator("#normalize-score").click()
        expect(page.locator("#editor-status")).to_contain_text("did not preserve the key, meter, repeat and ending schedule")
        expect(page.locator("#normalize-result")).to_be_hidden()
        page.unroute("**/tonic-to-sheet/normalize",drop_endings)
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text("@ending=2-both-discontinue;")
        page.locator("#apply-normalized").click()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        expect(page.locator("#preview-meta")).to_contain_text("+ endings")
        with page.expect_download() as ed:
            page.locator("#download-musicxml").click()
        ending_xml=Path(ed.value.path()).read_bytes()
        for part in ET.fromstring(ending_xml).findall("part"):
            assert len(part.findall("measure")) == 3
            assert [(e.get("number"),e.get("type")) for e in part.findall("measure/barline/ending")] == [
                ("1","start"),("1","stop"),("2","start"),("2","discontinue")]
        with page.expect_download(timeout=45000) as ep:
            page.locator("#download-staff-pdf").click()
        assert Path(ep.value.path()).read_bytes().startswith(b"%PDF")
        page.locator("#exact-import summary").click()
        page.locator("#import-file").set_input_files({"name":"endings.musicxml","mimeType":"application/xml","buffer":ending_xml})
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-parts select")).to_have_count(2,timeout=45000)
        page.locator("#convert-import").click()
        expect(page.locator("#import-meta")).to_contain_text("+ endings")
        page.locator("#apply-import").click()
        expect(page.locator("#voice-soprano")).to_have_value(soprano)
        expect(page.locator("#voice-bass")).to_have_value(bass)
        page.locator("#exact-import summary").click()
        # Multi-stanza Unicode lyrics attach to the written event, even in a tuplet.
        soprano="T3:2 d:1/3[1|single|Ɔdɔ|start][2|single|Test T] r:1/3[1|-||continue] m:1/3[1|-||stop] R:1"
        bass="R:2"
        page.locator("#voice-soprano").fill(soprano)
        page.locator("#voice-bass").fill(bass)
        def drop_lyrics(route):
            response=route.fetch()
            data=response.json()
            for voice in data["voices"]:
                voice["measures"]=[re.sub(r"\[[^\]]*\]","",bar) for bar in voice["measures"]]
            route.fulfill(response=response,json=data)
        page.route("**/tonic-to-sheet/normalize",drop_lyrics)
        page.locator("#normalize-score").click()
        expect(page.locator("#editor-status")).to_contain_text("did not preserve the lyric alignment")
        expect(page.locator("#normalize-result")).to_be_hidden()
        page.unroute("**/tonic-to-sheet/normalize",drop_lyrics)
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-text")).to_contain_text(soprano)
        page.locator("#apply-normalized").click()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        expect(page.locator("#preview-meta")).to_contain_text("+ lyrics")
        with page.expect_download() as ld:
            page.locator("#download-musicxml").click()
        lyric_xml=Path(ld.value.path()).read_bytes()
        assert ET.fromstring(lyric_xml).find("part/measure/note/lyric/text").text=="Ɔdɔ"
        with page.expect_download(timeout=45000) as lp:
            page.locator("#download-staff-pdf").click()
        assert Path(lp.value.path()).read_bytes().startswith(b"%PDF")
        page.locator("#exact-import summary").click()
        page.locator("#import-file").set_input_files({"name":"lyrics.musicxml","mimeType":"application/xml","buffer":lyric_xml})
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-parts select")).to_have_count(2,timeout=45000)
        page.locator("#convert-import").click()
        expect(page.locator("#import-meta")).to_contain_text("+ lyrics")
        page.locator("#apply-import").click()
        expect(page.locator("#voice-soprano")).to_have_value(soprano)
        expect(page.locator("#voice-bass")).to_have_value(bass)
        page.locator("#exact-import summary").click()
        # Actual local OCR, explicit stanza selection and caller-approved placement.
        if os.getenv("TEST_LOCAL_LYRIC_OCR")=="1":
            from io import BytesIO
            from PIL import Image,ImageDraw,ImageFont
            im=Image.new("RGB",(680,220),"white")
            draw=ImageDraw.Draw(im)
            font=ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",48)
            draw.text((25,20),"Amber",font=font,fill="black")
            draw.text((350,20),"Cedar",font=font,fill="black")
            draw.text((25,135),"North",font=font,fill="black")
            draw.text((350,135),"South",font=font,fill="black")
            buf=BytesIO();im.save(buf,format="PNG")
            page.locator("#lyric-ocr-workspace > summary").click()
            page.locator("#lyric-ocr-check").click()
            expect(page.locator("#lyric-ocr-status")).to_contain_text("Local OCR configured")
            page.locator("#lyric-ocr-file").set_input_files({"name":"diagnostic.png","mimeType":"image/png","buffer":buf.getvalue()})
            page.locator("#lyric-ocr-detect").click()
            expect(page.locator("#lyric-row-status")).to_contain_text("2 candidate row")
            page.locator("#lyric-ocr-row").select_option("1")
            page.locator("#lyric-ocr-stanza").fill("3")
            page.locator("#lyric-ocr-prepare").click()
            expect(page.locator("#lyric-ocr-result")).to_be_visible(timeout=45000)
            expect(page.locator("#lyric-ocr-words")).to_contain_text("Amber")
            expect(page.locator("#lyric-ocr-words")).to_contain_text("Cedar")
            expect(page.locator("#lyric-ocr-words")).not_to_contain_text("North")
            expect(page.locator("#lyric-ocr-apply")).to_be_disabled()
            page.locator("#lyric-alignment > summary").click()
            expect(page.locator("#lyric-anchor-fields input")).to_have_count(4)
            for event,x in enumerate([105,260,425,580],1):
                page.locator(f"#lyric-anchor-fields input[data-anchor='{event}']").fill(str(x))
            page.locator("#lyric-align-suggest").click()
            expect(page.locator("#lyric-align-results")).to_contain_text("Amber · proposed event 1")
            expect(page.locator("#lyric-align-results")).to_contain_text("Cedar · proposed event 3")
            expect(page.locator("#voice-soprano")).to_have_value(soprano)
            expect(page.locator("#lyric-ocr-slots input[data-event='1']")).to_have_value("")
            page.locator("#lyric-ocr-slots input[data-event='1']").fill("Verified")
            page.locator("#lyric-align-copy").click()
            expect(page.locator("#lyric-ocr-slots input[data-event='1']")).to_have_value("Verified")
            expect(page.locator("#lyric-ocr-slots input[data-event='3']")).to_have_value("Cedar")
            expect(page.locator("#lyric-ocr-apply")).to_be_disabled()
            page.locator("#lyric-ocr-slots input[data-event='1']").fill("")
            page.locator("#lyric-ocr-slots input[data-event='3']").fill("")
            page.locator("#lyric-ocr-slots input[data-event='2']").fill("Ɛ")
            page.locator("#lyric-ocr-confirm").check()
            def alter_lyric_result(route):
                response=route.fetch()
                data=response.json()
                data["candidate"]["voices"][0]["measures"][0]=data["candidate"]["voices"][0]["measures"][0].replace("r:1/3","f:1/3")
                route.fulfill(response=response,json=data)
            page.route("**/lyric-review/apply",alter_lyric_result)
            page.locator("#lyric-ocr-apply").click()
            expect(page.locator("#lyric-ocr-status")).to_contain_text("did not preserve")
            expect(page.locator("#voice-soprano")).to_have_value(soprano)
            page.unroute("**/lyric-review/apply",alter_lyric_result)
            page.locator("#lyric-ocr-apply").click()
            expect(page.locator("#lyric-ocr-status")).to_contain_text("Reviewed lyrics added")
            expect(page.locator("#voice-soprano")).to_have_value(soprano.replace("[1|-||continue]","[1|-||continue][3|-|Ɛ]"))
            expect(page.locator("#voice-bass")).to_have_value(bass)
            # Separate clean, original two-note geometry fixture; no score inference.
            simple="d:1 r:1"
            page.locator("#voice-soprano").fill(simple)
            page.locator("#lyric-ocr-prepare").click()
            expect(page.locator("#lyric-ocr-result")).to_be_visible(timeout=45000)
            if not page.locator("#lyric-alignment").evaluate("(e)=>e.open"):
                page.locator("#lyric-alignment > summary").click()
            page.locator("#lyric-notehead-workspace > summary").click()
            staff=Image.new("RGB",(680,160),"white");draw=ImageDraw.Draw(staff)
            for y in (48,64,80,96,112):draw.line((12,y,668,y),fill="black",width=2)
            for x,y in ((105,64),(425,88)):
                draw.ellipse((x-10,y-7,x+10,y+7),fill="black")
                draw.line((x+9,y,x+9,y-35),fill="black",width=2)
            staffbuf=BytesIO();staff.save(staffbuf,format="PNG")
            page.locator("#lyric-staff-file").set_input_files({"name":"staff-diagnostic.png","mimeType":"image/png","buffer":staffbuf.getvalue()})
            expect(page.locator("#lyric-staff-detect")).to_be_disabled()
            page.locator("#lyric-staff-span").check()
            page.locator("#lyric-staff-detect").click()
            expect(page.locator("#lyric-staff-status")).to_contain_text("Unreviewed ordered positions",timeout=45000)
            expect(page.locator("#lyric-staff-overlay > div")).to_have_count(2)
            expect(page.locator("#lyric-anchor-fields input[data-anchor='1']")).to_have_value("")
            page.locator("#lyric-anchor-fields input[data-anchor='1']").fill("103")
            page.locator("#lyric-staff-copy").click()
            expect(page.locator("#lyric-anchor-fields input[data-anchor='1']")).to_have_value("103")
            assert abs(int(page.locator("#lyric-anchor-fields input[data-anchor='2']").input_value())-425)<=3
            page.locator("#lyric-align-suggest").click()
            expect(page.locator("#lyric-align-results")).to_contain_text("Cedar · proposed event 2")
            expect(page.locator("#voice-soprano")).to_have_value(simple)
            expect(page.locator("#lyric-ocr-apply")).to_be_disabled()
            page.locator("#lyric-staff-span").uncheck()
            expect(page.locator("#lyric-staff-copy")).to_be_disabled()
            expect(page.locator("#lyric-align-results")).to_be_empty()
            # v2 typed symbols: a filled head, a hollow head, and a blocking half rest.
            page.locator("#time-signature").select_option("5/4")
            mixed="d:1 r:2 R:2"
            page.locator("#voice-soprano").fill(mixed)
            page.locator("#voice-bass").fill("R:5")
            page.locator("#lyric-ocr-prepare").click()
            expect(page.locator("#lyric-ocr-result")).to_be_visible(timeout=45000)
            if not page.locator("#lyric-alignment").evaluate("(e)=>e.open"):
                page.locator("#lyric-alignment > summary").click()
            if not page.locator("#lyric-notehead-workspace").evaluate("(e)=>e.open"):
                page.locator("#lyric-notehead-workspace > summary").click()
            mixedstaff=Image.new("RGB",(680,160),"white");draw=ImageDraw.Draw(mixedstaff)
            for y in (48,64,80,96,112):draw.line((12,y,668,y),fill="black",width=2)
            draw.ellipse((95,57,115,71),fill="black")
            draw.line((114,64,114,29),fill="black",width=2)
            draw.ellipse((415,81,435,95),fill="white",outline="black",width=2)
            draw.line((434,88,434,53),fill="black",width=2)
            draw.rectangle((570,73,590,80),fill="black")
            mixedbuf=BytesIO();mixedstaff.save(mixedbuf,format="PNG")
            page.locator("#lyric-staff-file").set_input_files({"name":"mixed-staff-diagnostic.png","mimeType":"image/png","buffer":mixedbuf.getvalue()})
            page.locator("#lyric-staff-span").check()
            def tamper_kind(route):
                response=route.fetch()
                data=response.json()
                data["candidates"][1]["kind"]="filled_head"
                data["proposals"][1]["kind"]="filled_head"
                route.fulfill(response=response,json=data)
            page.route("**/lyric-review/noteheads",tamper_kind)
            page.locator("#lyric-staff-detect").click()
            expect(page.locator("#lyric-staff-status")).to_contain_text("Invalid staff symbol candidate response")
            expect(page.locator("#lyric-staff-copy")).to_be_disabled()
            page.unroute("**/lyric-review/noteheads",tamper_kind)
            page.locator("#lyric-staff-detect").click()
            expect(page.locator("#lyric-staff-status")).to_contain_text("Unreviewed ordered positions",timeout=45000)
            expect(page.locator("#lyric-staff-candidates")).to_contain_text("hollow head")
            expect(page.locator("#lyric-staff-candidates")).to_contain_text("half rest block")
            page.locator("#lyric-staff-copy").click()
            expect(page.locator("#lyric-anchor-fields input[data-anchor='3']")).not_to_have_value("")
            page.locator("#lyric-align-suggest").click()
            expect(page.locator("#lyric-align-results")).to_contain_text("Cedar · proposed event 2")
            expect(page.locator("#lyric-ocr-slots input[data-event='3']")).to_have_count(0)
            expect(page.locator("#voice-soprano")).to_have_value(mixed)
            expect(page.locator("#lyric-ocr-apply")).to_be_disabled()
            # V3 actual isolated rest glyphs from an original diagnostic rendering.
            import cairosvg
            diagnostic="m:1 R:1 R:1/2 m:2 R:1/2"
            api_origin=page.evaluate("window.SHEET2TONIC_API_ORIGIN")
            response=page.request.post(api_origin+"/api/v1/tonic-to-sheet/render",data={
                "key_signature":"C major","time_signature":"5/4",
                "voices":[{"name":"soprano","measures":["R:5",diagnostic]}]})
            assert response.ok,response.text()
            svg=response.json()["pages_svg"][0]
            root=ET.fromstring(svg)
            staff=[e for e in root.iter() if e.get("class")=="staff"][1]
            coords=[list(map(int,re.findall(r"-?\d+",p.get("d")))) for p in list(staff)[:5]]
            nested=next(e for e in root.iter() if e.get("class")=="definition-scale")
            scale=2100/int(nested.get("viewBox").split()[2])
            margin=next(e for e in root.iter() if e.get("class")=="page-margin")
            ox,oy=map(int,re.findall(r"-?\d+",margin.get("transform")))
            with Image.open(BytesIO(cairosvg.svg2png(bytestring=svg.encode(),output_width=2100,background_color="white"))) as source:
                reststaff=source.convert("L").crop((int((coords[0][0]+ox)*scale),
                    int((coords[0][1]+oy-650)*scale),int((coords[0][2]+ox)*scale),int((coords[-1][1]+oy+650)*scale)))
            lyric=Image.new("RGB",(reststaff.width,64),"white")
            ld=ImageDraw.Draw(lyric);ld.text((12,12),"Test",fill="black",font=font)
            lyricbuf=BytesIO();lyric.save(lyricbuf,format="PNG")
            restbuf=BytesIO();reststaff.save(restbuf,format="PNG")
            page.locator("#voice-soprano").fill(diagnostic)
            page.locator("#lyric-ocr-file").set_input_files({"name":"rest-lyric.png","mimeType":"image/png","buffer":lyricbuf.getvalue()})
            page.locator("#lyric-ocr-prepare").click()
            expect(page.locator("#lyric-ocr-result")).to_be_visible(timeout=45000)
            if not page.locator("#lyric-alignment").evaluate("(e)=>e.open"):
                page.locator("#lyric-alignment > summary").click()
            if not page.locator("#lyric-notehead-workspace").evaluate("(e)=>e.open"):
                page.locator("#lyric-notehead-workspace > summary").click()
            page.locator("#lyric-staff-file").set_input_files({"name":"rest-staff.png","mimeType":"image/png","buffer":restbuf.getvalue()})
            page.locator("#lyric-staff-span").check()
            def tamper_rhythm(route):
                response=route.fetch();data=response.json()
                data["candidates"][0]["rhythm_evidence"]="flag_candidate"
                data["proposals"][0]["rhythm_evidence"]="flag_candidate"
                route.fulfill(response=response,json=data)
            page.route("**/lyric-review/noteheads",tamper_rhythm)
            page.locator("#lyric-staff-detect").click()
            expect(page.locator("#lyric-staff-status")).to_contain_text("Invalid staff symbol candidate response")
            expect(page.locator("#lyric-staff-copy")).to_be_disabled()
            page.unroute("**/lyric-review/noteheads",tamper_rhythm)
            page.locator("#lyric-staff-detect").click()
            expect(page.locator("#lyric-staff-status")).to_contain_text("Unreviewed ordered positions",timeout=45000)
            expect(page.locator("#lyric-staff-candidates")).to_contain_text("quarter rest")
            expect(page.locator("#lyric-staff-candidates")).to_contain_text("eighth rest")
            page.locator("#lyric-staff-copy").click()
            expect(page.locator("#lyric-anchor-fields input[data-anchor='5']")).not_to_have_value("")
            for blocked in [2,3,5]:
                expect(page.locator(f"#lyric-ocr-slots input[data-event='{blocked}']")).to_have_count(0)
            expect(page.locator("#voice-soprano")).to_have_value(diagnostic)
            expect(page.locator("#lyric-ocr-apply")).to_be_disabled()
            # Counted flags, a single augmentation dot and equal-total duration tampering.
            durationbar="m:3/4 f:1/4 R:1"
            response=page.request.post(api_origin+"/api/v1/tonic-to-sheet/render",data={
                "key_signature":"C major","time_signature":"2/4",
                "voices":[{"name":"soprano","measures":["R:2",durationbar]}]})
            assert response.ok,response.text()
            svg=response.json()["pages_svg"][0]
            root=ET.fromstring(svg);staff=[e for e in root.iter() if e.get("class")=="staff"][1]
            coords=[list(map(int,re.findall(r"-?\d+",p.get("d")))) for p in list(staff)[:5]]
            nested=next(e for e in root.iter() if e.get("class")=="definition-scale")
            scale=2100/int(nested.get("viewBox").split()[2])
            margin=next(e for e in root.iter() if e.get("class")=="page-margin")
            ox,oy=map(int,re.findall(r"-?\d+",margin.get("transform")))
            with Image.open(BytesIO(cairosvg.svg2png(bytestring=svg.encode(),output_width=2100,background_color="white"))) as source:
                durationstaff=source.convert("L").crop((int((coords[0][0]+ox)*scale),
                    int((coords[0][1]+oy-650)*scale),int((coords[0][2]+ox)*scale),int((coords[-1][1]+oy+650)*scale)))
            if durationstaff.width<durationstaff.height:
                padded=Image.new("L",(durationstaff.height,durationstaff.height),255);padded.paste(durationstaff,(0,0));durationstaff=padded
            lyric=Image.new("RGB",(durationstaff.width,64),"white")
            ImageDraw.Draw(lyric).text((12,12),"Test",fill="black",font=font)
            lyricbuf=BytesIO();lyric.save(lyricbuf,format="PNG")
            durationbuf=BytesIO();durationstaff.save(durationbuf,format="PNG")
            page.locator("#time-signature").select_option("2/4")
            page.locator("#voice-soprano").fill(durationbar)
            page.locator("#voice-bass").fill("R:2")
            page.locator("#lyric-ocr-file").set_input_files({"name":"duration-lyric.png","mimeType":"image/png","buffer":lyricbuf.getvalue()})
            page.locator("#lyric-ocr-prepare").click()
            expect(page.locator("#lyric-ocr-result")).to_be_visible(timeout=45000)
            if not page.locator("#lyric-alignment").evaluate("(e)=>e.open"):
                page.locator("#lyric-alignment > summary").click()
            if not page.locator("#lyric-notehead-workspace").evaluate("(e)=>e.open"):
                page.locator("#lyric-notehead-workspace > summary").click()
            page.locator("#lyric-staff-file").set_input_files({"name":"duration-staff.png","mimeType":"image/png","buffer":durationbuf.getvalue()})
            page.locator("#lyric-staff-span").check()
            def tamper_duration(route):
                response=route.fetch();data=response.json()
                for i,mark,dot,length in [(0,2,0,"1/4"),(1,1,1,"3/4")]:
                    data["candidates"][i].update(mark_count=mark,dot_count=dot,duration_quarters=length)
                    data["proposals"][i]["duration_quarters"]=length
                route.fulfill(response=response,json=data)
            page.route("**/lyric-review/noteheads",tamper_duration)
            page.locator("#lyric-staff-detect").click()
            expect(page.locator("#lyric-staff-status")).to_contain_text("Invalid staff symbol candidate response")
            expect(page.locator("#lyric-staff-copy")).to_be_disabled()
            page.unroute("**/lyric-review/noteheads",tamper_duration)
            page.locator("#lyric-staff-detect").click()
            expect(page.locator("#lyric-staff-status")).to_contain_text("Unreviewed ordered positions",timeout=45000)
            expect(page.locator("#lyric-staff-candidates")).to_contain_text("3/4 quarter units")
            expect(page.locator("#lyric-staff-candidates")).to_contain_text("2 mark(s)")
            page.locator("#lyric-staff-copy").click()
            expect(page.locator("#lyric-anchor-fields input[data-anchor='3']")).not_to_have_value("")
            expect(page.locator("#voice-soprano")).to_have_value(durationbar)
            expect(page.locator("#lyric-ocr-apply")).to_be_disabled()
            page.locator("#lyric-ocr-workspace > summary").click()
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
        exported = Path(xml.value.path()).read_text()
        assert "<score-partwise" in exported
        with page.expect_download(timeout=45000) as pdf:
            page.locator("#download-staff-pdf").click()
        assert Path(pdf.value.path()).read_bytes().startswith(b"%PDF")
        # Actual MusicXML round-trip through both strict backend endpoints.
        # Deliberately rename one part so the user must map it, not infer it.
        source = ET.fromstring(exported)
        source.find("part-list/score-part/part-name").text = "First line"
        data = ET.tostring(source, encoding="utf-8")
        page.locator("#exact-import summary").click()
        page.locator("#import-file").set_input_files({"name": "exercise.musicxml", "mimeType": "application/xml", "buffer": data})
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-mapping")).to_be_visible(timeout=45000)
        mapping = page.locator("#import-parts select")
        expect(mapping).to_have_count(4)
        expect(mapping.nth(0)).to_have_value("")
        expect(mapping.nth(1)).to_have_value("alto")
        expect(page.locator("#convert-import")).to_be_disabled()
        mapping.nth(0).select_option("bass")
        expect(page.locator("#convert-import")).to_be_disabled()
        mapping.nth(0).select_option("soprano")
        old_title = page.locator("#score-title").input_value()
        old_voice = page.locator("#voice-soprano").input_value()
        page.locator("#convert-import").click()
        expect(page.locator("#import-review")).to_be_visible(timeout=45000)
        expect(page.locator("#import-events")).to_contain_text("d:1 r:1 m:1 f:1")
        expect(page.locator("#score-page")).to_be_visible()
        expect(page.locator("#score-title")).to_have_value(old_title)
        expect(page.locator("#voice-soprano")).to_have_value(old_voice)
        # Changing mapping invalidates the prior candidate without affecting editor.
        mapping.nth(0).select_option("bass")
        expect(page.locator("#import-review")).to_be_hidden()
        expect(page.locator("#download-staff-pdf")).to_be_enabled()
        mapping.nth(0).select_option("soprano")
        page.locator("#convert-import").click()
        expect(page.locator("#import-review")).to_be_visible(timeout=45000)
        page.locator("#apply-import").click()
        expect(page.locator("#rhythm-format")).to_have_value("explicit")
        expect(page.locator("#voice-soprano")).to_have_value(old_voice)
        expect(page.locator("#score-placeholder")).to_be_visible()
        expect(page.locator("#download-staff-pdf")).to_be_disabled()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        with page.expect_download() as new_xml:
            page.locator("#download-musicxml").click()
        assert ET.tostring(ET.fromstring(Path(new_xml.value.path()).read_text())) == ET.tostring(ET.fromstring(exported))
        # Repack the same exercise into two staves with shared voice identifiers.
        page.locator("#import-file").set_input_files({
            "name": "shared.musicxml", "mimeType": "application/xml",
            "buffer": shared_staff_xml(exported),
        })
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-mapping")).to_be_visible(timeout=45000)
        expect(mapping).to_have_count(4)
        expect(page.locator("#import-parts")).to_contain_text("Staff 1 · Voice 1")
        expect(page.locator("#import-parts")).to_contain_text("Staff 2 · Voice 2")
        expect(page.locator("#convert-import")).to_be_disabled()
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        for i, role in enumerate(("soprano", "alto", "tenor", "bass")):
            expect(mapping.nth(i)).to_have_value("")
            mapping.nth(i).select_option(role)
        page.set_viewport_size({"width": 1440, "height": 1000})
        page.locator("#convert-import").click()
        expect(page.locator("#import-review")).to_be_visible(timeout=45000)
        expect(page.locator("#score-page")).to_be_visible()
        expect(page.locator("#import-events")).to_contain_text("d:1 r:1 m:1 f:1")
        page.locator("#apply-import").click()
        expect(page.locator("#score-placeholder")).to_be_visible()
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        with page.expect_download() as shared_xml:
            page.locator("#download-musicxml").click()
        assert ET.tostring(ET.fromstring(Path(shared_xml.value.path()).read_text())) == ET.tostring(ET.fromstring(exported))
        # A genuine cross-bar hold in traditional input becomes a tie, while
        # a later identical syllable stays a fresh attack.
        page.locator("#load-example").click()
        page.locator("#voice-soprano").fill("d : r | m : f\n- : - | f : r")
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-result")).to_be_visible(timeout=45000)
        expect(page.locator("#normalize-text")).to_contain_text("d:1 r:1 m:1 f:1~")
        page.locator("#apply-normalized").click()
        tied_text = "d:1 r:1 m:1 f:1~\nf:2 f:1 r:1"
        expect(page.locator("#voice-soprano")).to_have_value(tied_text)
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        with page.expect_download() as tied_download:
            page.locator("#download-musicxml").click()
        tied_xml = Path(tied_download.value.path()).read_text()
        tied_root = ET.fromstring(tied_xml)
        assert [t.get("type") for t in tied_root.findall(".//part[@id='soprano']//tie")] == ["start", "stop"]
        assert [t.get("type") for t in tied_root.findall(".//part[@id='soprano']//tied")] == ["start", "stop"]
        page.locator("#import-file").set_input_files({
            "name": "shared-tie.musicxml", "mimeType": "application/xml",
            "buffer": shared_staff_xml(tied_xml),
        })
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-mapping")).to_be_visible(timeout=45000)
        for i, role in enumerate(("soprano", "alto", "tenor", "bass")):
            mapping.nth(i).select_option(role)
        page.locator("#convert-import").click()
        expect(page.locator("#import-review")).to_be_visible(timeout=45000)
        expect(page.locator("#import-events")).to_contain_text("f:1~")
        expect(page.locator("#score-page")).to_be_visible()
        page.locator("#apply-import").click()
        expect(page.locator("#voice-soprano")).to_have_value(tied_text)
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        with page.expect_download() as tied_roundtrip:
            page.locator("#download-musicxml").click()
        assert ET.tostring(ET.fromstring(Path(tied_roundtrip.value.path()).read_text())) == ET.tostring(tied_root)
        with page.expect_download(timeout=45000) as tied_pdf:
            page.locator("#download-staff-pdf").click()
        assert Path(tied_pdf.value.path()).read_bytes().startswith(b"%PDF")
        # Fractional pickup and complementary closing bar, in all four lanes.
        page.locator("#pickup-duration").fill("0.5")
        page.locator("#closing-duration").fill("3.5")
        page.locator("#voice-soprano").fill("d:1/2~\nd:1/2 R:1/2 r:1 m:2\nf:3/2 s:2")
        for role in ("alto", "tenor", "bass"):
            page.locator("#voice-" + role).fill("R:1/2\nR:4\nR:7/2")
        page.locator("#normalize-score").click()
        expect(page.locator("#normalize-result")).to_be_visible(timeout=45000)
        expect(page.locator("#normalize-text")).to_contain_text("Pickup: 1/2")
        page.locator("#apply-normalized").click()
        expect(page.locator("#pickup-duration")).to_have_value("1/2")
        expect(page.locator("#closing-duration")).to_have_value("7/2")
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        with page.expect_download() as pickup_download:
            page.locator("#download-musicxml").click()
        pickup_xml = Path(pickup_download.value.path()).read_text()
        pickup_root = ET.fromstring(pickup_xml)
        assert [(m.get("number"), m.get("implicit")) for m in pickup_root.findall("part/measure")[:3]] == [
            ("0", "yes"), ("1", None), ("2", "yes")]
        page.locator("#import-file").set_input_files({
            "name":"shared-pickup.musicxml", "mimeType":"application/xml",
            "buffer":shared_staff_xml(pickup_xml),
        })
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-mapping")).to_be_visible(timeout=45000)
        for i, role in enumerate(("soprano", "alto", "tenor", "bass")):
            mapping.nth(i).select_option(role)
        page.locator("#convert-import").click()
        expect(page.locator("#import-review")).to_be_visible(timeout=45000)
        expect(page.locator("#import-events")).to_contain_text("Closing: 7/2")
        expect(page.locator("#score-page")).to_be_visible()
        page.locator("#apply-import").click()
        expect(page.locator("#pickup-duration")).to_have_value("1/2")
        expect(page.locator("#closing-duration")).to_have_value("7/2")
        page.locator("#render-score").click()
        expect(page.locator("#score-page")).to_be_visible(timeout=45000)
        with page.expect_download() as pickup_roundtrip:
            page.locator("#download-musicxml").click()
        assert ET.tostring(ET.fromstring(Path(pickup_roundtrip.value.path()).read_text())) == ET.tostring(pickup_root)
        # An unmatched tie must not overwrite the editor.
        ET.SubElement(source.find(".//note"), "tie", type="start")
        page.locator("#import-file").set_input_files({"name":"unsupported.xml", "mimeType":"application/xml", "buffer":ET.tostring(source)})
        expect(page.locator("#import-review")).to_be_hidden()
        page.locator("#inspect-parts").click()
        expect(page.locator("#import-mapping")).to_be_visible(timeout=45000)
        mapping.nth(0).select_option("soprano")
        page.locator("#convert-import").click()
        expect(page.locator("#import-status")).to_contain_text("tie stop", timeout=45000)
        expect(page.locator("#import-review")).to_be_hidden()
        expect(page.locator("#download-staff-pdf")).to_be_enabled()
        page.locator("#exact-import summary").click()
        # Preview and downloads invalidate as soon as the underlying notes change.
        page.locator("#voice-soprano").fill("d:1")
        expect(page.locator("#download-staff-pdf")).to_be_disabled()
        expect(page.locator("#score-placeholder")).to_be_visible()
        page.locator("#render-score").click()
        expect(page.locator("#editor-status")).to_contain_text("same number")
        # The image workflow cannot start without explicit consent.
        page.locator("#tonic-ai-workspace > summary").click()
        expect(page.locator("#recognize-image")).to_be_disabled()
        # Simulate a recognition draft without contacting OpenAI.
        calls = []
        uploads = []
        wrong_mapping = False
        uncertain = False
        bad_diagnostics = False
        def draft(route):
            calls.append(route.request.url)
            uploads.append(route.request.post_data_buffer or b"")
            route.fulfill(status=200, content_type="application/json", body=json.dumps({
                "draft": {"voices": [{"name": "soprano", "measures": [
                    {"notation": "d : r | m : f", "issue": "uncertain" if uncertain else ""}]}], "issues": []},
                "review_required": True, "issues": [],
                "diagnostics": {"version":1,"basis":"deterministic_syntax_only",
                    "overall":"local_review_required" if uncertain else "candidate_available",
                    "measures":[{"voice":"alto" if bad_diagnostics else "soprano","measure":1,
                        "status":"reported_uncertain" if uncertain else "checked_in_context",
                        "reason":"model_issue" if uncertain else "none"}]},
                "voice_rows": ({"soprano": {"top": 200 if wrong_mapping else 100, "bottom": 900}}
                               if route.request.url.endswith("/recognize-voice-rows") else None),
                "candidate": None if uncertain else {"key_signature": "C major", "time_signature": "4/4",
                    "rhythm_format": "explicit", "title": "",
                    "voices": [{"name": "soprano", "measures": ["d:1 r:1 m:1 f:1"]}]}
            }))
        page.route("**/tonic-to-sheet/recognize-image", draft)
        page.route("**/tonic-to-sheet/recognize-voice-rows", draft)
        for name in ("alto", "tenor", "bass"):
            page.locator(f"[data-voice={name}]").uncheck()
        page.locator("#ai-file").set_input_files({"name": "exercise.png", "mimeType": "image/png",
            "buffer": base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9xkAAAAASUVORK5CYII=")})
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#ai-consent").check()
        # AI image recognition does not yet accept partial measure metadata.
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#pickup-duration").fill("")
        page.locator("#closing-duration").fill("")
        # Real disabled backend: check uses GET only and a recognition attempt
        # cannot upload despite consent. The synthetic route sees no calls.
        page.locator("#check-ai-availability").click()
        expect(page.locator("#ai-availability")).to_contain_text("disabled")
        page.locator("#ai-consent").check()
        page.locator("#recognize-image").click()
        expect(page.locator("#ai-status")).to_contain_text("No image uploaded")
        expect(page.locator("#ai-consent")).not_to_be_checked()
        assert not calls
        configuration = {"state":"configured","review_required":True,"voice_row_isolation":True,
                         "row_candidate_method":"ink_bands","max_row_candidates":10,
                         "correction_review_version":1,"draft_diagnostics_version":1,
                         "max_image_bytes":4194304,"max_measures":16}
        mode = "incompatible"
        status_checks = []
        def status_reply(route):
            assert route.request.method == "GET" and route.request.post_data is None
            status_checks.append(mode)
            result = dict(configuration)
            if mode == "incompatible": result["review_required"] = False
            if mode == "limited": result["max_image_bytes"] = 1
            route.fulfill(status=200,content_type="application/json",body=json.dumps(result))
        page.route("**/tonic-to-sheet/recognition-status",status_reply)
        for mode in ("incompatible","limited"):
            page.locator("#ai-consent").check()
            page.locator("#recognize-image").click()
            expect(page.locator("#ai-status")).to_contain_text("No image uploaded")
            expect(page.locator("#ai-consent")).not_to_be_checked()
            assert not calls
        mode = "configured"
        page.locator("#check-ai-availability").click()
        expect(page.locator("#ai-availability")).to_contain_text("accuracy are not verified")
        page.locator("#ai-consent").check()
        page.locator("#recognize-image").click()
        expect(page.locator("#ai-review")).to_be_visible()
        expect(page.locator("#apply-ai")).to_be_disabled()
        expect(page.locator("#score-placeholder")).to_be_visible()
        page.locator("#ai-correction > summary").click()
        expect(page.locator("#ai-correction-soprano")).to_have_value("d:1 r:1 m:1 f:1")
        expect(page.locator("#ai-validate-correction")).to_be_disabled()
        page.locator("#ai-correction-soprano").fill("d:1 r:1 s:1 f:1")
        page.locator("#ai-correction-confirm").check()
        page.locator("#ai-validate-correction").click()
        expect(page.locator("#ai-correction-summary")).to_contain_text("1 of 1 voice-measures changed")
        with page.expect_download() as exported:
            page.locator("#ai-export-review").click()
        assert exported.value.suggested_filename == "sheet2tonic-review-summary.json"
        review = json.loads(Path(exported.value.path()).read_text())
        assert review["metrics"]["pitch_at_onset"]["matched"] == 3
        assert "corrected" not in review and "draft" not in review and "s:1" not in str(review)
        # Optional local cross-application handoff: only the actual downloaded
        # counts-only report, exclusively created, never draft/source contents.
        if os.getenv("WEB_ADMIN_CORRECTION_FIXTURE"):
            fd = os.open(os.environ["WEB_ADMIN_CORRECTION_FIXTURE"], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as output:
                json.dump(review, output)
        page.locator("#ai-correction-soprano").fill("d:1 r:1 m:1 f:1")
        expect(page.locator("#ai-correction-confirm")).not_to_be_checked()
        expect(page.locator("#ai-correction-result")).to_be_hidden()
        page.locator("#ai-confirm").check()
        page.locator("#apply-ai").click()
        assert len(calls) == 1
        assert status_checks == ["incompatible","limited","configured","configured"]
        expect(page.locator("#voice-soprano")).to_have_value("d:1 r:1 m:1 f:1")
        expect(page.locator("#score-placeholder")).to_be_visible()
        # Actual PDF preparation, followed by two individually consented
        # mock recognition calls. The original PDF never reaches AI.
        with fitz.open() as doc:
            for i in range(2):
                sheet = doc.new_page(width=300, height=400)
                sheet.insert_text((30, 60), "Original practice page " + str(i + 1))
                if i == 1:
                    for top in (90, 220):
                        sheet.draw_line((25, top), (275, top))
                        sheet.draw_line((25, top+95), (275, top+95))
                        for y in range(top+10,top+90,15):
                            for x in range(32,269,14):
                                sheet.draw_rect(fitz.Rect(x,y,x+7,y+4),color=None,fill=(0,0,0))
            pdf_data = doc.tobytes()
        page.locator("#ai-file").set_input_files({"name":"practice.pdf", "mimeType":"application/pdf", "buffer":pdf_data})
        expect(page.locator("#ai-pdf-controls")).to_be_visible()
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-pdf-meta")).to_contain_text("Page 1 of 2", timeout=45000)
        expect(page.locator("#ai-suggestions")).to_be_hidden()
        expect(page.locator("#ai-image")).to_be_visible()
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#ai-consent").check()
        page.locator("#recognize-image").click()
        expect(page.locator("#ai-review")).to_be_visible()
        assert b"prepared-page-1.png" in uploads[-1] and b"practice.pdf" not in uploads[-1]
        page.locator("#ai-confirm").check()
        page.locator("#apply-ai").click()
        page.locator("#ai-pdf-page").fill("2")
        expect(page.locator("#ai-image")).to_be_hidden()
        expect(page.locator("#ai-consent")).not_to_be_checked()
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-pdf-meta")).to_contain_text("Page 2 of 2", timeout=45000)
        expect(page.locator("#ai-suggested-region option")).to_have_count(3)
        expect(page.locator("#ai-suggestion-hint")).to_contain_text("repeated horizontal rules")
        expect(page.locator("#ai-region-enabled")).not_to_be_checked()
        page.locator("#ai-consent").check()
        page.locator("#ai-suggested-region").select_option("1")
        expect(page.locator("#ai-region-enabled")).to_be_checked()
        expect(page.locator("#ai-region-left")).to_have_value("0")
        expect(page.locator("#ai-region-right")).to_have_value("100")
        assert int(page.locator("#ai-region-top").input_value()) > 40
        expect(page.locator("#recognize-image")).to_be_disabled()
        expect(page.locator("#ai-consent")).not_to_be_checked()
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-pdf-meta")).to_contain_text("selected region", timeout=45000)
        expect(page.locator("#ai-suggestions")).to_be_visible()
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#ai-consent").check()
        page.locator("#ai-suggested-region").select_option("0")
        expect(page.locator("#ai-consent")).not_to_be_checked()
        expect(page.locator("#ai-image")).to_be_hidden()
        expect(page.locator("#ai-region-guide")).to_be_visible()
        page.locator("#ai-region-right").fill("2")
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-status")).to_contain_text("at least 5%")
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#ai-region-left").fill("10")
        page.locator("#ai-region-top").fill("20")
        page.locator("#ai-region-right").fill("90")
        page.locator("#ai-region-bottom").fill("49")
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-pdf-meta")).to_contain_text("selected region", timeout=45000)
        expect(page.locator("#ai-image")).to_be_visible()
        expect(page.locator("#recognize-image")).to_be_disabled()
        expect(page.locator("#ai-row-settings")).to_be_visible()
        page.locator("#ai-isolate-voices").check()
        expect(page.locator("#ai-consent")).to_be_disabled()
        expect(page.locator("#ai-row-candidate-hint")).to_contain_text("visual row candidates")
        expect(page.locator("#ai-row-soprano-candidate")).to_be_visible()
        expect(page.locator("#ai-row-soprano-candidate")).to_have_value("")
        assert page.locator("#ai-row-overlay .ai-row-proposal").count() >= 4
        page.locator("#ai-row-soprano-candidate").select_option("2")
        expect(page.locator("#ai-consent")).not_to_be_checked()
        expect(page.locator("#ai-consent")).to_be_enabled()
        assert page.locator("#ai-row-soprano-top").input_value() != ""
        page.locator("#ai-consent").check()
        page.locator("#ai-row-soprano-candidate").select_option("1")
        expect(page.locator("#ai-consent")).not_to_be_checked()
        page.locator("#ai-row-soprano-top").fill("10")
        expect(page.locator("#ai-row-soprano-candidate")).to_have_value("")
        page.locator("#ai-row-soprano-bottom").fill("11")
        expect(page.locator("#ai-consent")).to_be_disabled()
        page.locator("#ai-row-soprano-bottom").fill("90")
        expect(page.locator("#ai-consent")).to_be_enabled()
        expect(page.locator("#ai-row-overlay .ai-row-band")).to_have_count(1)
        page.locator("#ai-consent").check()
        page.locator("#ai-row-soprano-top").fill("20")
        expect(page.locator("#ai-consent")).not_to_be_checked()
        page.locator("#ai-row-soprano-top").fill("10")
        if os.getenv("SMOKE_CROP_SCREENSHOT"):
            page.locator("#ai-pdf-controls").screenshot(path=os.environ["SMOKE_CROP_SCREENSHOT"])
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if os.getenv("SMOKE_CROP_MOBILE_SCREENSHOT"):
            page.locator("#ai-pdf-controls").screenshot(path=os.environ["SMOKE_CROP_MOBILE_SCREENSHOT"])
        page.set_viewport_size({"width": 1440, "height": 1000})
        page.locator(".reverse-ai details > summary").filter(has_text="Recognition source conventions").click()
        page.locator(".reverse-ai details details > summary").filter(has_text="Positioned octave digits").click()
        page.locator("#ai-digit-offset-0").select_option("1")
        wrong_mapping = True
        page.locator("#ai-consent").check()
        page.locator("#recognize-image").click()
        expect(page.locator("#ai-status")).to_contain_text("different voice-row mapping")
        expect(page.locator("#ai-review")).to_be_hidden()
        wrong_mapping = False
        page.locator("#ai-consent").check()
        page.locator("#recognize-image").click()
        expect(page.locator("#ai-review")).to_be_visible()
        assert calls[-1].endswith("/recognize-voice-rows")
        assert b'{"soprano":{"top":100,"bottom":900}}' in uploads[-1]
        assert b"prepared-page-2-region.png" in uploads[-1]
        assert '{"¹":1}'.encode() in uploads[-1]
        page.locator("#ai-confirm").check()
        page.locator("#append-ai").click()
        expect(page.locator("#voice-soprano")).to_have_value("d:1 r:1 m:1 f:1\nd:1 r:1 m:1 f:1")
        expect(page.locator("#score-placeholder")).to_be_visible()
        assert len(calls) == 4
        page.locator("#ai-pdf-page").fill("3")
        expect(page.locator("#ai-suggestions")).to_be_hidden()
        expect(page.locator("#ai-row-settings")).to_be_hidden()
        expect(page.locator("#ai-image")).to_be_hidden()
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-status")).to_contain_text("Choose a valid PDF page.")
        expect(page.locator("#recognize-image")).to_be_disabled()
        uncertain = True
        page.locator("#ai-file").set_input_files({"name":"exercise.png","mimeType":"image/png",
            "buffer":base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j9xkAAAAASUVORK5CYII=")})
        page.locator("#ai-consent").check()
        page.locator("#recognize-image").click()
        expect(page.locator("#ai-review")).to_be_visible()
        expect(page.locator("#apply-ai")).to_be_hidden()
        expect(page.locator("#ai-diagnostic-rows")).to_contain_text("Soprano · Measure 1 — Source reading uncertain")
        page.locator("#ai-correction > summary").click()
        expect(page.locator("#ai-correction-soprano")).to_have_value("")
        page.locator("#ai-correction-soprano").fill("d:1 r:1 m:1 f:1")
        page.locator("#ai-correction-confirm").check()
        page.locator("#ai-validate-correction").click()
        expect(page.locator("#ai-correction-summary")).to_contain_text("Original draft was unscorable")
        page.locator("#ai-use-correction").click()
        expect(page.locator("#voice-soprano")).to_have_value("d:1 r:1 m:1 f:1")
        expect(page.locator("#score-placeholder")).to_be_visible()
        uncertain = False
        bad_diagnostics = True
        page.locator("#ai-consent").check()
        page.locator("#recognize-image").click()
        expect(page.locator("#ai-status")).to_contain_text("Invalid measure diagnostic response")
        expect(page.locator("#ai-review")).to_be_hidden()
        expect(page.locator("#apply-ai")).to_be_hidden()
        bad_diagnostics = False
        # A second source contains interior horizontal rules; the picker
        # must expose whole connected systems, not individual voice rows.
        with fitz.open() as doc:
            sheet = doc.new_page(width=500,height=700)
            for top in (120,365):
                sheet.draw_rect(fitz.Rect(40,top,460,top+180))
                sheet.draw_line((250,top),(250,top+180))
                for y in (top+45,top+90,top+135):
                    sheet.draw_line((40,y),(460,y))
            connected_pdf = doc.tobytes()
        page.locator("#ai-file").set_input_files({"name":"connected.pdf","mimeType":"application/pdf","buffer":connected_pdf})
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-pdf-meta")).to_contain_text("Page 1 of 1",timeout=45000)
        expect(page.locator("#ai-suggested-region option")).to_have_count(3)
        expect(page.locator("#ai-suggestion-hint")).to_contain_text("connected multi-row frames")
        expect(page.locator("#recognize-image")).to_be_disabled()
        # The recovery option is separate from consent to send notation to
        # the model, and never carries to a newly selected document.
        damaged=re.sub(rb"startxref\s+\d+",b"startxref\n1",connected_pdf)
        page.locator("#ai-file").set_input_files({"name":"damaged.pdf","mimeType":"application/pdf","buffer":damaged})
        expect(page.locator("#ai-recovery")).not_to_be_checked()
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-status")).to_contain_text("needs structural recovery",timeout=45000)
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#ai-recovery").check()
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-pdf-meta")).to_contain_text("Recovery preview",timeout=45000)
        expect(page.locator("#ai-consent")).not_to_be_checked()
        page.locator("#ai-suggested-region").select_option("0")
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-pdf-meta")).to_contain_text("selected region",timeout=45000)
        expect(page.locator("#ai-pdf-meta")).to_contain_text("Recovery preview")
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#ai-recovery").uncheck()
        expect(page.locator("#recognize-image")).to_be_disabled()
        page.locator("#prepare-pdf-page").click()
        expect(page.locator("#ai-status")).to_contain_text("needs structural recovery",timeout=45000)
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
    print("Reverse workspace smoke test passed: editing, normalization, engraving, downloads, exact separate/shared-staff MusicXML import and tied-note, pickup, mixed-meter, tuplet, repeat, ending and lyric round trips, rejection, PDF page/region preparation and advisory ruled and connected-frame suggestions, positioned digit mapping, simulated AI review/append and mobile zoom.")


if __name__ == "__main__":
    main()
