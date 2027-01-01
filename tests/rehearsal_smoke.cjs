// Run after node build.mjs --local with Chrome and playwright-core available.
// Serve the built UI and a simulated conversion through intercepted requests.
const {chromium} = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const voices = ["Soprano","Alto","Tenor","Bass"];
function pitch(n, voice=1, tie="") {
  return `<note><pitch><step>C</step><octave>${n}</octave></pitch><duration>4</duration>${tie}<voice>${voice}</voice></note>`;
}
const xml = `<score-partwise><part-list>${voices.map((v,i)=>`<score-part id="P${i}"><part-name>${v}</part-name></score-part>`).join("")}</part-list>
  ${voices.map((v,i)=>`<part id="P${i}"><measure number="1">${i===1?'<note><rest/><duration>4</duration></note>':pitch(5-i)}</measure>
  <measure number="2"><attributes><divisions>2</divisions></attributes>${pitch(5-i)}</measure></part>`).join("")}</score-partwise>`;

(async () => {
  const browser = await chromium.launch({channel:"chrome"});
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(6000);
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === "http://127.0.0.1:4130")
        return route.fulfill({path:path.join(__dirname,"../dist",url.pathname === "/" ? "index.html" : url.pathname)});
      if (url.origin !== "http://127.0.0.1:8001") return route.abort();
      const job_id = "b".repeat(32);
      const headers = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"*","Access-Control-Allow-Methods":"GET,POST,DELETE,OPTIONS"};
      if (route.request().method() === "OPTIONS") return route.fulfill({headers,status:204});
      const json = url.pathname.endsWith("access-policy") ? {version:1,state:"local_only",account_required:false} :
        url.pathname.endsWith("jobs/convert") ? {job_id,job_token:"a".repeat(43),progress:5,current_step:"Starting"} :
        {job_id,status:"completed",progress:100,current_step:"Done",result:{musicxml_text:xml,key_signature:"C major"}};
      return route.fulfill({headers,json});
    });
    // Observe the actual Web Audio signal without changing the mix.
    await page.addInitScript(() => {
      const compressor = AudioContext.prototype.createDynamicsCompressor;
      AudioContext.prototype.createDynamicsCompressor = function() {
        const output = compressor.call(this);
        const analyser = this.createAnalyser();
        output.connect(analyser);
        const data = new Float32Array(analyser.fftSize);
        window.pianoTest = {time:()=>this.currentTime, audible:()=>{
          analyser.getFloatTimeDomainData(data);
          return data.some(value=>Math.abs(value)>0.001);
        }};
        return output;
      };
    });
    await page.goto("http://127.0.0.1:4130/");
    await page.setInputFiles("#file-input",{name:"test.musicxml",mimeType:"application/xml",buffer:Buffer.from(xml)});
    await page.click("#convert-btn");
    await page.waitForSelector("#piano-tracks input");
    assert.equal(await page.locator("#piano-tracks input").count(),4);
    const timing = await page.evaluate(source => {
      const score = rehearsal.readScore(source);
      return score.notes.filter(n=>n.line.label==="Alto").map(n=>[n.start,n.duration]);
    },xml);
    assert.deepEqual(timing, [[4,2]]);
    await page.getByRole("button",{name:"Solo Alto"}).click();
    assert.equal(await page.locator("#piano-tracks :checked").count(),1);
    await page.selectOption("#piano-speed","0.75");
    await page.click("#play-score-btn");
    await page.waitForFunction(()=>document.querySelector("#playback-status").textContent==="Playing · Alto · 72 BPM");
    // The solo Alto rests for four beats while the three muted parts have notes.
    await page.waitForFunction(()=>window.pianoTest?.time()>0.3);
    assert.equal(await page.evaluate(()=>window.pianoTest.audible()),false);
    await page.waitForFunction(()=>window.pianoTest.audible());
    assert.ok(await page.evaluate(()=>window.pianoTest.time()>3.3));
    await page.getByLabel("Bass",{exact:true}).check();
    assert.equal(await page.locator("#piano-tracks :checked").count(),2);
    await page.click("#piano-all");
    assert.equal(await page.locator("#piano-tracks :checked").count(),4);
    await page.click("#stop-score-btn");
    assert.ok(await page.isEnabled("#play-score-btn"));
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.locator(".rehearsal").evaluate(n=>n.getBoundingClientRect().right<=innerWidth));
    const shared = `<score-partwise><part id="A"><measure>${pitch(4,1,'<tie type="start"/>')}<backup><duration>4</duration></backup>${pitch(3,2)}</measure><measure>${pitch(4,1,'<tie type="stop"/>')}</measure></part></score-partwise>`;
    await page.fill("#musicxml-editor",shared);
    assert.deepEqual(await page.evaluate(source=>rehearsal.readScore(source).notes.map(n=>[n.start,n.duration]),shared),[[0,8],[0,4]]);
    assert.equal(await page.locator("#piano-tracks input").count(),2);
    await page.click("#play-score-btn");
    await page.fill("#musicxml-editor","<invalid>");
    assert.ok(await page.isDisabled("#stop-score-btn"));
    assert.ok(await page.isDisabled("#play-score-btn"));
    assert.deepEqual(errors,[]);
    console.log("PASS: upload, SATB, rests, tempo, solo, live mix, shared voices, ties, mobile width, edit and stop");
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
