// One optional lyric-band request per conversion. Local extraction always wins
// when the image, matching lyric slot, or regenerated layout cannot be verified.
async function automaticReview(file, local, consent, signal, progress) {
  const finish = (message, result = local) => ({message, result});
  if (local.ai_review) return finish("OpenAI recognition produced a draft. Check all parts against the original.");
  if (!file.name.toLowerCase().endsWith(".pdf") || !local.musicxml_text) return finish("");
  const xml = new DOMParser().parseFromString(local.musicxml_text, "application/xml");
  const field = xml.querySelector('miscellaneous-field[name="sheet2tonic-lyric-gaps"]');
  if (!field) {
    if (local.measure_layout?.length && !local.measure_layout.some(c=>c.lyrics.trim())) {
      return finish("No lyrics recovered. Check whether the score has sung text. No reliable lyric crop was identified.");
    }
    return finish("");
  }
  const measures = [...xml.querySelectorAll("part:first-of-type > measure")];
  const gaps = JSON.parse(field.textContent).filter(g=>{
    const note = measures[g.bar]?.querySelectorAll("note")[g.note];
    return note?.querySelector("pitch") && !note.querySelector("lyric,rest,grace,chord,tie[type=stop]") &&
      Array.isArray(g.words) && g.words.length;
  });
  if (!gaps.length) return finish("");
  const first = gaps.slice().sort((a,b)=>b.words.length-a.words.length)[0];
  const bar = measures[first.bar].getAttribute("number");
  const bars = [...new Set(gaps.map(g=>measures[g.bar].getAttribute("number")))].join(", ");
  const recommendation = "Check uncertain lyrics in bars "+bars+".";
  if (!consent) return finish(recommendation+" OpenAI can check a cropped lyric band. Use Back to score for individual review.");
  const data = new FormData();
  data.append("file",file);
  data.append("xml",local.musicxml_text);
  data.append("index",String(first.bar));
  progress("Locating the lyric band in bar "+bar+" locally…");
  const preview = await Sheet2TonicAccess.request(API_BASE+"/lyrics/preview",{method:"POST",body:data,signal});
  if (!preview.ok) return finish(recommendation+" Crop unavailable. No OpenAI request sent.");
  const {image,slots} = await preview.json();
  if (!slots.some(s=>s.note===first.note&&!s.text)) return finish(recommendation+" Ambiguous note position. No OpenAI request sent.");
  progress("Checking bar "+bar+" with OpenAI. One lyric crop, no retries…");
  const response = await Sheet2TonicAccess.request(API_BASE+"/lyrics/suggest",{
    method:"POST",signal,headers:{"Content-Type":"application/json"},
    body:JSON.stringify({consent:true,image,positions:slots.map(s=>s.x)})
  });
  if (!response.ok) return finish(recommendation+" OpenAI review unavailable ("+response.status+"). Local draft retained.");
  const {syllables} = await response.json();
  if (!Array.isArray(syllables)||syllables.length!==slots.length) return finish(recommendation+" Invalid reply. Local draft retained.");
  const clean = word=>word.normalize("NFC").toLowerCase().replace(/[.,;:?!]+$/u,"");
  const inserted = [];
  const pending = [];
  const notes = measures[first.bar].querySelectorAll("note");
  slots.forEach((slot,i)=>{
    const gap = gaps.find(g=>g.bar===first.bar && g.note===slot.note);
    const word = syllables[i];
    if (!gap || slot.text || typeof word!=="string" || !/^[\p{L}][\p{L}’'.,?!;:-]{0,39}$/u.test(word)) return;
    if (!gap.words.some(w=>clean(w)===clean(word))) {pending.push(word);return;}
    const note = notes[slot.note];
    if (note.querySelector("lyric")) return;
    const lyric = xml.createElement("lyric");
    lyric.setAttribute("number","1");
    lyric.setAttribute("name","AI-draft");
    const text = xml.createElement("text");
    text.textContent=word;
    lyric.append(text);
    note.insertBefore(lyric,note.querySelector("play,listen"));
    inserted.push(word);
  });
  const extra = pending.length ? " Unconfirmed in bar "+bar+" (not inserted) “"+pending.join(" ”, “")+"”." : "";
  if (!inserted.length) return finish(recommendation+" No confirmed addition in bar "+bar+"."+extra);
  const source = new XMLSerializer().serializeToString(xml);
  const form = new FormData();
  form.append("file",new Blob([source],{type:"application/xml"}),"review.musicxml");
  form.append("target_key",local.key_signature);
  progress("Rechecking the tonic layout…");
  const regenerated = await Sheet2TonicAccess.request(API_BASE+"/convert-xml",{method:"POST",body:form,signal});
  if (!regenerated.ok) return finish(recommendation+" Recheck failed. Local draft retained.");
  const next = await regenerated.json();
  const same = next.key_signature===local.key_signature && next.measure_layout.length===local.measure_layout.length &&
    local.measure_layout.every((cell,i)=>["number","soprano","alto","tenor","bass"].every(k=>cell[k]===next.measure_layout[i][k])
      && (i===first.bar || cell.lyrics===next.measure_layout[i].lyrics));
  const before = local.measure_layout[first.bar];
  const after = next.measure_layout[first.bar];
  const additions = after.lyrics.split(/\s+/).filter(Boolean);
  const retained = [...before.lyrics.split(/\s+/).filter(Boolean),...inserted].every(w=>{
    const i=additions.indexOf(w);
    if(i<0)return false;
    additions.splice(i,1);
    return true;
  });
  if (!same || before.number!==bar || !retained || additions.length ||
      next.score_checks.timing_passed<local.score_checks.timing_passed) {
    return finish(recommendation+" Layout check failed. Local draft retained.");
  }
  next.ai_review="OpenAI and local OCR agreed on “"+inserted.join(" ”, “")+"” in bar "+bar+". Back to score → Reset XML restores the original.";
  return finish(next.ai_review+extra+" "+recommendation,next);
}
