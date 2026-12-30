"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const voices = ["soprano", "alto", "tenor", "bass"];
  const checks = [...document.querySelectorAll("[data-voice]")];
  const editors = new Map();
  const activeVoices = () => voices.filter((name) => checks.find((c) => c.dataset.voice === name).checked);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const state = {busy: false, result: null, scoreRequest: null, normalized: null, candidate: null, reviewContext: null, correction: null,
    page: 0, pageUrl: null, imageUrl: null, imageFile: null, preparedRegion: false, rowCandidates: [], preparedHeight: 0, pdfFile: null, pdfCount: 0, guideUrl: null, suggestions: [], importText: null, importParts: [], importCandidate: null};
  let typedPlanner, xmlPlanner, scanPlanner;
  const lyricReview = {prepared:null, source:null, normalized:null, url:null, rows:null, matches:null, staff:null, staffURL:null};
  const localReview = {packet:null, rows:[], candidate:null};
  const major = ["C","G","D","A","E","B","F#","C#","F","Bb","Eb","Ab","Db","Gb","Cb"];
  const minor = ["A","E","B","F#","C#","G#","D#","A#","D","G","C","F","Bb","Eb","Ab"];
  for (const [names, mode] of [[major, "major"], [minor, "minor"]]) {
    for (const key of names) $("key-signature").add(new Option(key + " " + mode, key + " " + mode));
  }
  for (const denominator of [4,8,2,16]) {
    for (let n = 1; n <= 12; n++) $("time-signature").add(new Option(n + "/" + denominator));
  }
  $("time-signature").value = "4/4";

  for (const name of voices) {
    const group = document.createElement("label");
    group.className = "reverse-voice reverse-field";
    group.textContent = cap(name) + " · one measure per line";
    const input = document.createElement("textarea");
    input.id = "voice-" + name;
    input.className = "text-input";
    input.rows = 3;
    input.spellcheck = false;
    group.append(input);
    $("voice-editors").append(group);
    const convention = document.createElement("label");
    convention.className = "reverse-field";
    convention.textContent = cap(name) + " source tonic octave";
    const octave = document.createElement("select");
    octave.className = "text-input";
    octave.id = "source-octave-" + name;
    for (let n = 1; n <= 7; n++) octave.add(new Option(n === 4 ? "4 (default)" : String(n), String(n)));
    octave.value = "4";
    convention.append(octave);
    $("source-octaves").append(convention);
    const aiConvention = document.createElement("label");
    aiConvention.className = "reverse-field";
    aiConvention.textContent = cap(name) + " source tonic octave";
    const aiOctave = octave.cloneNode(true);
    aiOctave.id = "ai-source-octave-" + name;
    aiOctave.value = "4";
    aiConvention.append(aiOctave);
    $("ai-source-octaves").append(aiConvention);
    editors.set(name, {input, group, octave, convention, aiOctave, aiConvention});
  }

  const digits = ["¹", "²", "³", "₁", "₂", "₃"];
  const regionEdges = ["left", "top", "right", "bottom"];
  for (const [container, prefix] of [["source-digit-offsets", "digit-offset-"], ["ai-digit-offsets", "ai-digit-offset-"]]) {
    digits.forEach((digit, index) => {
      const label = document.createElement("label");
      label.className = "reverse-field";
      label.textContent = digit + " offset";
      const select = document.createElement("select");
      select.className = "text-input"; select.id = prefix + index;
      select.add(new Option("Unmapped", ""));
      for (let n = -3; n <= 3; n++) select.add(new Option(n > 0 ? "+" + n : String(n), String(n)));
      label.append(select); $(container).append(label);
    });
  }
  function digitOffsets(prefix) {
    return Object.fromEntries(digits.map((digit, i) => [digit, $(prefix + i).value])
      .filter(([,value]) => value !== "").map(([digit,value]) => [digit, Number(value)]));
  }
  function setDigitOffsets(prefix, offsets = {}) {
    digits.forEach((digit, i) => $(prefix + i).value = Object.hasOwn(offsets, digit) ? String(offsets[digit]) : "");
  }

  const rowEditors = new Map();
  for (const name of voices) {
    const group = document.createElement("div");
    group.className = "ai-row-editor";
    const heading = document.createElement("strong");
    heading.textContent = cap(name); group.append(heading);
    const choose = document.createElement("label");
    choose.className = "reverse-field ai-row-choose";
    choose.textContent = cap(name) + " suggested row";
    const picker = document.createElement("select");
    picker.className = "text-input"; picker.id = "ai-row-" + name + "-candidate";
    picker.add(new Option("Set manually", ""));
    picker.addEventListener("change", () => {
      const chosen = picker.value === "" ? null : state.rowCandidates[Number(picker.value)];
      if (chosen) {
        const row = rowEditors.get(name);
        row.top.value = String(chosen.top / 10); row.bottom.value = String(chosen.bottom / 10);
      }
      rowSelectionChanged();
    });
    choose.append(picker); group.append(choose);
    const fields = {};
    for (const edge of ["top","bottom"]) {
      const label = document.createElement("label");
      label.className = "reverse-field"; label.textContent = cap(edge) + " %";
      const input = document.createElement("input");
      input.className = "text-input"; input.type = "number"; input.min = "0"; input.max = "100"; input.step = "1";
      input.id = "ai-row-" + name + "-" + edge;
      input.addEventListener("input", () => { picker.value = ""; rowSelectionChanged(); });
      label.append(input); group.append(label); fields[edge] = input;
    }
    $("ai-row-editors").append(group);
    rowEditors.set(name, {group, picker, choose, ...fields});
  }
  let rowVoiceKey = "";
  function clearVoiceRows() {
    $("ai-isolate-voices").checked = false;
    for (const row of rowEditors.values()) { row.top.value = row.bottom.value = ""; row.picker.value = ""; }
  }
  function readRowCandidates(result, region) {
    const list = Object.hasOwn(result, "row_candidates") ? result.row_candidates : [];
    const method = result.row_candidate_method ?? null;
    if (!Array.isArray(list) || list.length > 10 || (!region && list.length) ||
        (list.length ? method !== "ink_bands" : method !== null)) throw new Error("Invalid row candidate metadata.");
    let previous = 0;
    for (const row of list) {
      if (!row || Object.keys(row).length !== 2 || !Number.isInteger(row.top) || !Number.isInteger(row.bottom) ||
          row.top % 10 || row.bottom % 10 || row.top < previous || row.bottom > 1000 || row.bottom-row.top < 20 ||
          Math.floor(result.height*row.bottom/1000)-Math.floor(result.height*row.top/1000) < 12)
        throw new Error("Invalid row candidate metadata.");
      previous = row.bottom;
    }
    return list;
  }
  function setRowCandidates(candidates, height = 0) {
    state.rowCandidates = candidates;
    state.preparedHeight = height;
    for (const row of rowEditors.values()) {
      row.picker.replaceChildren(new Option("Set manually", ""));
      candidates.forEach((band,i) => row.picker.add(new Option("Row " + (i+1) + " · " + band.top/10 + "–" + band.bottom/10 + "%", String(i))));
      row.choose.hidden = !candidates.length;
    }
  }
  function syncVoiceRows() {
    const names = activeVoices();
    const key = names.join(",");
    if (rowVoiceKey !== key) {
      rowVoiceKey = key; clearVoiceRows(); $("ai-consent").checked = false;
    }
    for (const [name, row] of rowEditors) row.group.hidden = !names.includes(name);
  }
  function getVoiceRows() {
    if (!$("ai-isolate-voices").checked) return null;
    if (!state.preparedRegion || !activeVoices().length) throw new Error("Prepare a single-system region and select voices.");
    const rows = {};
    for (const name of activeVoices()) {
      const row = rowEditors.get(name);
      if (!/^\d{1,3}$/.test(row.top.value) || !/^\d{1,3}$/.test(row.bottom.value)) throw new Error("Enter both edges of each voice row as whole percentages.");
      const top = Number(row.top.value) * 10, bottom = Number(row.bottom.value) * 10;
      if (top < 0 || bottom > 1000 || bottom - top < 20) throw new Error("Each row must be at least 2% high and within the image.");
      if (Math.floor(state.preparedHeight*bottom/1000)-Math.floor(state.preparedHeight*top/1000) < 12) throw new Error("Each row must be at least 12 pixels high.");
      rows[name] = {top, bottom};
    }
    const ordered = Object.values(rows).sort((a,b) => a.top-b.top);
    if (ordered.some((row,i) => i && ordered[i-1].bottom > row.top)) throw new Error("Voice rows must not overlap.");
    return rows;
  }
  function updateRowGuide() {
    const selected = state.preparedRegion && $("ai-isolate-voices").checked;
    $("ai-row-settings").hidden = !state.preparedRegion;
    $("ai-row-controls").hidden = !selected;
    $("ai-source-view").classList.toggle("isolated", selected);
    $("ai-row-overlay").hidden = !selected;
    $("ai-row-overlay").replaceChildren();
    $("ai-row-candidate-hint").textContent = state.rowCandidates.length ?
      state.rowCandidates.length + " visual row candidates. These may include lyrics, labels or other non-voice content. Assign each voice yourself, or set its edges manually." :
      "No reliable row candidates. Set the row edges manually.";
    $("ai-consent-text").textContent = selected ?
      "I agree to send only the selected voice strips to OpenAI for recognition. Sheet2Tonic receives the prepared image. This may use a billed API request." :
      "I agree to send the previewed image to OpenAI for recognition. This may use a billed API request.";
    try {
      const rows = getVoiceRows();
      if (!rows) return true;
      for (const [name, row] of Object.entries(rows)) {
        const band = document.createElement("div");
        band.className = "ai-row-band";
        band.style.top = row.top / 10 + "%"; band.style.height = (row.bottom - row.top) / 10 + "%";
        const label = document.createElement("span"); label.textContent = cap(name);
        band.append(label); $("ai-row-overlay").append(band);
      }
      $("ai-row-feedback").textContent = "Check the labeled strips against the original before consenting.";
      return true;
    } catch (error) {
      if (selected) state.rowCandidates.forEach((row,i) => {
        const band = document.createElement("div"); band.className = "ai-row-proposal";
        band.style.top = row.top/10 + "%"; band.style.height = (row.bottom-row.top)/10 + "%";
        const label = document.createElement("span"); label.textContent = "Row " + (i+1);
        band.append(label); $("ai-row-overlay").append(band);
      });
      $("ai-row-feedback").textContent = error.message;
      return false;
    }
  }
  function rowSelectionChanged() {
    $("ai-consent").checked = false;
    resetAI();
  }
  $("ai-isolate-voices").addEventListener("change", rowSelectionChanged);
  function sameRows(expected, actual) {
    return actual && typeof actual === "object" && !Array.isArray(actual) &&
      Object.keys(actual).length === Object.keys(expected).length &&
      Object.entries(expected).every(([name,row]) => actual[name] && Object.keys(actual[name]).length === 2 &&
        actual[name].top === row.top && actual[name].bottom === row.bottom);
  }

  function status(id, message, error = false) {
    $(id).textContent = message;
    $(id).dataset.error = String(error);
  }
  function updateVoices() {
    syncVoiceRows();
    const traditional = $("rhythm-format").value === "traditional";
    $("source-conventions").hidden = !traditional;
    for (const name of voices) {
      const enabled = checks.find((c) => c.dataset.voice === name).checked;
      editors.get(name).group.hidden = !enabled;
      editors.get(name).input.disabled = !enabled;
      editors.get(name).convention.hidden = !enabled;
      editors.get(name).aiConvention.hidden = !enabled;
      editors.get(name).octave.disabled = !enabled || !traditional;
      editors.get(name).input.placeholder = $("rhythm-format").value === "traditional" ?
        (name === "bass" ? "d,, : - | s,, : -" : "d : r | m : f") : "d:1 r:1 m:1 f:1";
    }
    $("rhythm-hint").textContent = $("rhythm-format").value === "traditional" ?
      "Use : between beats, | at the midpoint, . for half-beats, spaced commas for subdivisions, R for rests, - for sustain (including at the start of the next measure). Attached commas mark lower octaves. Off-beat sustains crossing the next grid pulse are written as ties; use explicit durations for exact source glyphs." :
      "Write syllable:duration in quarter lengths, e.g. d:2~ d:2 for one tied note. ~ ties to the next identical pitch in the same voice, even across measures. Use R:1 for a one-quarter rest, or R:5 for a completely silent 5/4 measure. For a new key or meter at a measure boundary, enter @key=G major; and/or @meter=3/4; (in that order) before events in every selected voice. Set the opening key and meter in the selectors. Add @repeat=start; or @repeat=end; after any key/meter declarations in every selected voice. Use @repeat=both; for one repeated bar. For alternate endings use @repeat=end; @ending=1-both; then @ending=2-both; after a common repeated body. For a triplet, enter T3:2 d:1/3 r:1/3 m:1/3 (three equal written values in the time of two). Attach lyrics to notes, e.g. d:1[1|single|Ɔdɔ]. Use ascending stanza numbers 1–8 and explicit extension markers.";
  }
  function resetPreview(message = "") {
    typedPlanner?.invalidate();
    if (state.pageUrl) URL.revokeObjectURL(state.pageUrl);
    state.pageUrl = null;
    state.result = state.scoreRequest = state.normalized = null;
    state.page = 0;
    $("score-page").removeAttribute("src");
    $("score-page").hidden = true;
    $("score-placeholder").hidden = false;
    $("page-controls").hidden = true;
    $("zoom-controls").hidden = true;
    $("normalize-result").hidden = true;
    $("preview-meta").textContent = "Your engraved score will appear here.";
    status("preview-status", message);
    updateControls();
  }
  function resetAI() {
    state.candidate = null; state.reviewContext = null;
    $("ai-diagnostics").hidden = true; $("ai-diagnostics").open = false; $("ai-diagnostic-rows").replaceChildren();
    $("ai-correction").hidden = true; $("ai-correction").open = false;
    $("ai-correction-editors").replaceChildren();
    clearCorrection();
    $("ai-review").hidden = true;
    $("ai-confirm").checked = false;
    $("ai-confirm-label").hidden = true;
    $("apply-ai").hidden = true; $("append-ai").hidden = true;
    status("ai-status", "");
    updateControls();
  }
  const diagnosticStatuses = new Map([
    ["checked_in_context",["none","Syntax checked in full draft"]],
    ["standalone_valid",["none","Standalone syntax checked — verify context"]],
    ["blocked_layout",["layout_mismatch","Layout mismatch — do not assume measure alignment"]],
    ["blocked_global",["global_issue","Global uncertainty prevents local validation"]],
    ["unreadable",["empty_notation","Unreadable or empty measure"]],
    ["reported_uncertain",["model_issue","Source reading uncertain"]],
    ["needs_context",["preceding_note_required","Needs preceding note / tie context"]]
  ]);
  const invalidDiagnosticReasons = new Map([
    ["rhythm_structure","Check beat count, rhythm or subdivision"],
    ["register_mapping","Check octave marks or source register mapping"],
    ["sustain_rule","Check sustain or tie notation"],
    ["notation_invalid","Check unsupported or invalid notation"]
  ]);
  function showDraftDiagnostics(value, selected, count, hasCandidate) {
    const exact = (obj, keys) => obj && typeof obj === "object" && !Array.isArray(obj) &&
      Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k));
    const allStatus = {candidate_available:"checked_in_context",layout_blocked:"blocked_layout",global_blocked:"blocked_global"};
    const invalid = () => {throw new Error("Invalid measure diagnostic response.");};
    if(!exact(value,["version","basis","overall","measures"]) || value.version!==1 ||
       value.basis!=="deterministic_syntax_only" ||
       (!Object.hasOwn(allStatus,value.overall) && value.overall!=="local_review_required") ||
       (value.overall==="candidate_available")!==hasCandidate ||
       !Array.isArray(value.measures) || value.measures.length!==selected.length*count) invalid();
    const seen=new Set(), items=[];
    for(const row of value.measures){
      if(!exact(row,["voice","measure","status","reason"]) || !selected.includes(row.voice) ||
         !Number.isInteger(row.measure) || row.measure<1 || row.measure>count)invalid();
      const id=row.voice+":"+row.measure;
      if(seen.has(id))invalid();
      seen.add(id);
      const rule=diagnosticStatuses.get(row.status);
      if(row.status==="invalid_notation" ? !invalidDiagnosticReasons.has(row.reason) : !rule || rule[0]!==row.reason) invalid();
      if(Object.hasOwn(allStatus,value.overall) ? row.status!==allStatus[value.overall] :
         ["checked_in_context","blocked_layout","blocked_global"].includes(row.status))invalid();
      const li=document.createElement("li");
      li.textContent=cap(row.voice)+" · Measure "+row.measure+" — "+
        (row.status==="invalid_notation"?invalidDiagnosticReasons.get(row.reason):rule[1]);
      items.push(li);
    }
    $("ai-diagnostic-rows").replaceChildren(...items);
    $("ai-diagnostics").hidden=false;
    $("ai-diagnostics").open=!hasCandidate;
  }
  function clearCorrection() {
    state.correction = null;
    $("ai-correction-confirm").checked = false;
    $("ai-correction-result").hidden = true;
    $("ai-correction-measures").replaceChildren();
    $("ai-correction-summary").textContent = "";
    status("ai-correction-status", "");
  }
  function correctionChanged() {
    clearCorrection();
    $("ai-confirm").checked = false;
    updateControls();
  }
  function openCorrection(context, candidate) {
    state.reviewContext = context;
    clearCorrection();
    const container = $("ai-correction-editors");
    container.replaceChildren();
    for (const name of context.voice_names) {
      const label = document.createElement("label");
      label.className = "reverse-field";
      label.textContent = cap(name) + " · " + context.expected_measures + " complete measure(s)";
      const input = document.createElement("textarea");
      input.className = "text-input"; input.id = "ai-correction-" + name;
      input.rows = Math.min(5, Math.max(2, context.expected_measures));
      input.spellcheck = false; input.placeholder = "Enter explicit syllable:duration events";
      input.value = candidate?.voices.find(v => v.name === name)?.measures.join("\n") || "";
      input.addEventListener("input", correctionChanged);
      label.append(input); container.append(label);
    }
    $("ai-correction").hidden = false;
  }
  const reviewMetricNames = ["segments","pitch_at_onset","duration_at_onset","ties_at_onset"];
  function validReviewCount(n) { return Number.isInteger(n) && n >= 0 && n <= 4096; }
  function validateReviewSummary(summary, target) {
    const required = ["version","basis","original_status","target_voice_measures","comparable_voice_measures",
      "unchanged_voice_measures","changed_voice_measures","unscorable_voice_measures","original_issue_count","metrics"];
    if (!summary || Object.keys(summary).length !== required.length || !required.every(k => Object.hasOwn(summary,k)) ||
        summary.version !== 1 || summary.basis !== "user_reviewed_correction" ||
        summary.target_voice_measures !== target ||
        ![summary.comparable_voice_measures,summary.unchanged_voice_measures,summary.changed_voice_measures,
          summary.unscorable_voice_measures,summary.original_issue_count].every(validReviewCount)) throw new Error("Invalid correction summary.");
    if (summary.original_status === "comparable") {
      if (summary.comparable_voice_measures !== target || summary.unchanged_voice_measures + summary.changed_voice_measures !== target ||
          summary.unscorable_voice_measures !== 0 || summary.original_issue_count !== 0 || !summary.metrics ||
          Object.keys(summary.metrics).length !== reviewMetricNames.length) throw new Error("Invalid comparable summary.");
      for (const key of reviewMetricNames) {
        const m = summary.metrics[key];
        if (!m || Object.keys(m).length !== 3 || ![m.matched,m.original,m.reviewed].every(validReviewCount) ||
            m.matched > Math.min(m.original,m.reviewed)) throw new Error("Invalid comparison counts.");
      }
    } else if (summary.original_status !== "unscorable" || summary.comparable_voice_measures !== 0 ||
        summary.unchanged_voice_measures !== 0 || summary.changed_voice_measures !== 0 || summary.unscorable_voice_measures !== target ||
        summary.metrics !== null || summary.original_issue_count === 0) throw new Error("Invalid unscorable summary.");
    return Object.fromEntries(required.map(key => [key,summary[key]]));
  }
  $("ai-correction-confirm").addEventListener("change", () => {
    if (!$("ai-correction-confirm").checked) clearCorrection();
    updateControls();
  });
  $("ai-validate-correction").addEventListener("click", async () => {
    if (state.busy || !state.reviewContext || !$("ai-correction-confirm").checked) return;
    const context = state.reviewContext;
    try {
      const corrected_voices = context.voice_names.map(name => ({
        name, measures: $("ai-correction-" + name).value.trim().split(/\r?\n/).map(m => m.trim())
      }));
      if (corrected_voices.some(v => v.measures.length !== context.expected_measures ||
          v.measures.some(m => !m || m.length > 2048))) throw new Error("Enter every complete measure for every selected voice.");
      state.correction = null; $("ai-correction-result").hidden = true;
      setBusy(true); status("ai-correction-status", "Validating your correction without AI…");
      const result = await api("/validate-correction", {...context, corrected_voices, reviewed:true});
      const corrected = result.corrected;
      validateImported(corrected, Object.fromEntries(context.voice_names.map(name => [name,name])));
      if (corrected.key_signature !== context.key_signature || corrected.time_signature !== context.time_signature ||
          corrected.pickup_duration || corrected.closing_duration || requestHasContextMarkers(corrected) || requestHasTupletMarkers(corrected) || requestHasLyricMarkers(corrected) ||
          corrected_voices.some(v => JSON.stringify(v.measures) !== JSON.stringify(corrected.voices.find(p=>p.name===v.name)?.measures)))
        throw new Error("Validated correction does not match your submitted events.");
      const target = context.voice_names.length * context.expected_measures;
      const summary = validateReviewSummary(result.summary,target);
      const counts = {unchanged:0,changed:0,unscorable:0}, seen = new Set();
      if (!Array.isArray(result.measures) || result.measures.length !== target) throw new Error("Invalid measure review.");
      for (const row of result.measures) {
        const id = row?.voice + ":" + row?.measure;
        if (!row || Object.keys(row).length !== 3 || !context.voice_names.includes(row.voice) ||
            !Number.isInteger(row.measure) || row.measure < 1 || row.measure > context.expected_measures ||
            !Object.hasOwn(counts,row.status) || seen.has(id)) throw new Error("Invalid measure review.");
        seen.add(id); counts[row.status]++;
      }
      if (counts.unchanged !== summary.unchanged_voice_measures || counts.changed !== summary.changed_voice_measures ||
          counts.unscorable !== summary.unscorable_voice_measures) throw new Error("Invalid measure review counts.");
      $("ai-correction-measures").replaceChildren();
      for (const row of result.measures) {
        const item = document.createElement("li");
        item.textContent = cap(row.voice) + " · Measure " + row.measure + " — " + row.status;
        $("ai-correction-measures").append(item);
      }
      $("ai-correction-summary").textContent = summary.original_status === "comparable" ?
        summary.changed_voice_measures + " of " + target + " voice-measures changed; " + summary.unchanged_voice_measures + " unchanged. This is agreement with your correction, not independently verified accuracy." :
        "Original draft was unscorable. All " + target + " voice-measures were validated from your correction; no original accuracy score is available.";
      state.correction = {corrected,summary};
      $("ai-correction-result").hidden = false;
      status("ai-correction-status", "Correction validated. Apply, append or export the summary explicitly.");
    } catch(error) { state.correction = null; $("ai-correction-result").hidden = true; status("ai-correction-status",error.message,true); }
    finally { setBusy(false); }
  });
  $("ai-use-correction").addEventListener("click", () => {
    if (state.busy || !state.correction) return;
    useRequest({...state.correction.corrected,title:$("score-title").value.trim()});
    $("ai-consent").checked = false; resetAI();
    status("editor-status","Validated correction copied to editor. Engrave explicitly.");
  });
  $("ai-export-review").addEventListener("click", () => {
    if (state.busy || !state.correction) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(state.correction.summary,null,2)],{type:"application/json"}));
    const link = document.createElement("a");
    link.href = url; link.download = "sheet2tonic-review-summary.json";
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  });
  function hasPartialMeasures() {
    return Boolean($("pickup-duration").value.trim() || $("closing-duration").value.trim());
  }
  function hasContextMarkers() {
    return activeVoices().some(name => editors.get(name).input.value.includes("@"));
  }
  function requestHasContextMarkers(request) {
    return request.voices.some(voice => voice.measures.some(bar => bar.includes("@")));
  }
  function stripLyrics(text) { return text.replace(/\[[^\[\]\r\n]*\]/g, ""); }
  function hasLyricMarkers() {
    return activeVoices().some(name => /[\[\]]/.test(editors.get(name).input.value));
  }
  function requestHasLyricMarkers(request) {
    return request.voices.some(v => v.measures.some(bar => /[\[\]]/.test(bar)));
  }
  function hasTupletMarkers() {
    return activeVoices().some(name => /(?:^|\s)T/.test(stripLyrics(editors.get(name).input.value)));
  }
  function requestHasTupletMarkers(request) {
    return request.voices.some(v => v.measures.some(bar => /(?:^|\s)T/.test(stripLyrics(bar))));
  }
  const tupletRatios = new Set(["T2:3", "T3:2", "T4:3", "T5:4", "T6:4", "T7:4", "T9:8"]);
  function tupletSchedule(request) {
    const result = [];
    for (const voice of [...request.voices].sort((a,b) => a.name.localeCompare(b.name))) {
      for (let barIndex = 0; barIndex < voice.measures.length; barIndex++) {
        const bar = stripLyrics(voice.measures[barIndex]);
        if (!/(?:^|\s)T/.test(bar)) continue;
        if (request.rhythm_format !== "explicit") throw new Error("Tuplets require explicit durations.");
        const tokens = bar.replace(/^(?:@key=[^;\r\n]{1,16};[ \t]+)?(?:@meter=[^;\r\n]{1,8};[ \t]+)?(?:@repeat=(?:start|end|both);[ \t]+)?(?:@ending=(?:1-(?:start|stop|both)|2-(?:start|stop|both|discontinue|both-discontinue));[ \t]+)?/, "").trim().split(/\s+/);
        let remaining = 0, index = 0;
        for (const token of tokens) {
          if (token.startsWith("T")) {
            if (remaining || !tupletRatios.has(token)) throw new Error("Invalid or nested tuplet group.");
            remaining = Number(token[1]);
            result.push([voice.name, barIndex, index, token]);
          } else {
            if (remaining) {
              if (!/^(?:R|[drmfslt][ea]?(?:'{1,3}|,{1,3})?):[0-9]{1,2}(?:\/[0-9]{1,3}|\.[0-9]{1,6})?~?$/.test(token))
                throw new Error("Tuplet requires explicit note or rest events.");
              remaining--;
            }
            index++;
          }
        }
        if (remaining) throw new Error("Incomplete tuplet group.");
      }
    }
    return result;
  }
  // Compare the exact written note position and annotation, not the sounded note count.
  function lyricSchedule(request) {
    const result = [];
    for (const voice of [...request.voices].sort((a,b) => a.name.localeCompare(b.name))) {
      for (let barIndex = 0; barIndex < voice.measures.length; barIndex++) {
        const bar = voice.measures[barIndex];
        if (!/[\[\]]/.test(bar)) continue;
        if (request.rhythm_format !== "explicit") throw new Error("Lyrics require explicit durations.");
        const body = bar.replace(/^(?:@key=[^;\r\n]{1,16};[ \t]+)?(?:@meter=[^;\r\n]{1,8};[ \t]+)?(?:@repeat=(?:start|end|both);[ \t]+)?(?:@ending=(?:1-(?:start|stop|both)|2-(?:start|stop|both|discontinue|both-discontinue));[ \t]+)?/, "").trim();
        let cursor = 0, position = 0;
        for (const match of body.matchAll(/[^\s\[\]]+(?:\[[^\[\]\r\n]*\])*/g)) {
          const gap = body.slice(cursor, match.index);
          if ((gap && !/^\s+$/.test(gap)) || (cursor && !gap)) throw new Error("Malformed attached lyric bracket.");
          cursor = match.index + match[0].length;
          const token = match[0], head = token.split("[", 1)[0];
          const suffix = token.slice(head.length);
          if (suffix) {
            if (!/^[drmfslt][ea]?(?:'{1,3}|,{1,3})?:[0-9]{1,2}(?:\/[0-9]{1,3}|\.[0-9]{1,6})?~?$/.test(head))
              throw new Error("Lyrics must be attached to pitched explicit events.");
            let stanza = 0;
            for (const item of suffix.matchAll(/\[([^\[\]\r\n]*)\]/g)) {
              const f = item[1].split("|"), n = Number(f[0]);
              if (![3,4].includes(f.length) || !/^[1-8]$/.test(f[0]) || n <= stanza ||
                  !["-","single","begin","middle","end"].includes(f[1]) ||
                  (f.length === 4 && !["start","continue","stop"].includes(f[3])) ||
                  f[2].trim() !== f[2] || [...f[2]].length > 128 || /[@\p{C}\p{Zl}\p{Zp}]/u.test(f[2]) ||
                  (["continue","stop"].includes(f[3]) ? f[1] !== "-" || f[2] !== "" : !f[2]))
                throw new Error("Invalid lyric stanza, syllable or extension.");
              stanza = n;
              result.push([voice.name, barIndex, position, item[0]]);
            }
          }
          if (!head.startsWith("T")) position++;
        }
        if (body.slice(cursor).trim()) throw new Error("Malformed attached lyric bracket.");
      }
    }
    return result;
  }
  function contextLabel(request) {
    const has = tag => request.voices.some(v => v.measures.some(bar => bar.includes(tag)));
    return request.key_signature + (has("@key=") ? " + key changes" : "") + " · " +
      request.time_signature + (has("@meter=") ? " + meter changes" : "") + (requestHasTupletMarkers(request) ? " + tuplets" : "") + (has("@repeat=") ? " + repeats" : "") + (has("@ending=") ? " + endings" : "") + (requestHasLyricMarkers(request) ? " + lyrics" : "");
  }
  // Check both kinds of directives independently, including equal-length
  // meter changes such as 3/4 -> 6/8. Never silently drop a change.
  function contextSchedule(request) {
    let key = request.key_signature, meter = request.time_signature, repeating = false, endingState = null;
    const schedule = [];
    for (let i = 0; i < request.voices[0].measures.length; i++) {
      const markers = request.voices.map(v => {
        const bar = v.measures[i];
        if (!bar.includes("@")) return [null, null, null, null];
        const m = /^(?:@key=([^;\r\n]{1,16});[ \t]+)?(?:@meter=([^;\r\n]{1,8});[ \t]+)?(?:@repeat=(start|end|both);[ \t]+)?(?:@ending=(1-(?:start|stop|both)|2-(?:start|stop|both|discontinue|both-discontinue));[ \t]+)?([^@\r\n]+)$/.exec(bar);
        const k = m?.[1]?.trim().replaceAll("♭","b").replaceAll("♯","#") ?? null;
        const t = m?.[2]?.trim() ?? null;
        const repeat = m?.[3] ?? null;
        const ending = m?.[4] ?? null;
        if (!m || !m[5].trim() || (k !== null && ![...$("key-signature").options].some(o => o.value === k)) ||
            (t !== null && ![...$("time-signature").options].some(o => o.value === t)))
          throw new Error("Use supported @key, @meter, @repeat and/or @ending declarations followed by events.");
        return [k, t, repeat, ending];
      });
      const [k, t, repeat, ending] = markers[0];
      if (markers.some(([vk, vt, vr, ve]) => vk !== k || vt !== t || vr !== repeat || ve !== ending) ||
          (i === 0 && (k !== null || t !== null)) || k === key || t === meter)
        throw new Error("Use the same non-redundant key and meter changes, repeat signs and endings in all voices; set the opening context in the selectors.");
      const label = ending?.[0] ?? null, kind = ending?.slice(2) ?? null;
      const left = ["start","both","both-discontinue"].includes(kind) ? label : null;
      const right = kind && kind !== "start" ? label : null;
      const starts = repeat === "start" || repeat === "both", ends = repeat === "end" || repeat === "both";
      if (endingState === "await-second" && left !== "2") throw new Error("Second ending must follow the first ending immediately.");
      if (left === "1") {
        if (endingState !== null || !repeating || starts) throw new Error("First ending requires a preceding explicit repeat body.");
        endingState = "first";
      } else if (left === "2") {
        if (endingState !== "await-second" || repeating || repeat !== null) throw new Error("Second ending requires a completed first ending.");
        endingState = "second";
      }
      if (endingState === "first") {
        if (starts || ends !== (right === "1")) throw new Error("First ending must stop at the backward repeat.");
        if (k !== null || t !== null) throw new Error("Key or meter changes within the first ending are unsupported.");
      } else if (endingState === "second" && repeat !== null) throw new Error("Repeat signs inside the second ending are unsupported.");
      if (right !== null) {
        if (endingState === "first" && right === "1") endingState = "await-second";
        else if (endingState === "second" && right === "2") endingState = null;
        else throw new Error("Ending stop must match its explicit start.");
      }
      if (k !== null) key = k;
      if (t !== null) meter = t;
      if (repeat === "start" || repeat === "both") {
        if (repeating) throw new Error("Nested repeat signs are not supported.");
        repeating = true;
      }
      if (repeat === "end" || repeat === "both") {
        if (!repeating) throw new Error("Repeat end requires an explicit start.");
        repeating = false;
      }
      schedule.push([key, meter, repeat, ending]);
    }
    if (repeating) throw new Error("Unclosed repeat section.");
    if (endingState !== null) throw new Error("Incomplete first/second ending pair.");
    return schedule;
  }
  function updateControls() {
    const b = state.busy;
    updateLyricControls();
    $("editor-fields").disabled = b;
    for (const id of ["render-score", "normalize-score", "load-example",
                      "ai-file", "ai-measures", "ai-confirm", "ai-pdf-page", "ai-recovery", "ai-blank-rests", "ai-region-enabled", "ai-suggested-region", ...regionEdges.map(edge => "ai-region-" + edge), ...digits.map((_,i) => "ai-digit-offset-" + i), ...voices.map(name => "ai-source-octave-" + name)]) $(id).disabled = b;
    $("ai-isolate-voices").disabled = b;
    $("check-ai-availability").disabled = b;
    for (const row of rowEditors.values()) { row.top.disabled = row.bottom.disabled = b; row.picker.disabled = b; }
    const rowsValid = updateRowGuide();
    $("ai-consent").disabled = b || !state.imageFile || !rowsValid;
    $("prepare-pdf-page").disabled = b || !state.pdfFile;
    $("apply-normalized").disabled = b || !state.normalized;
    $("import-file").disabled = b;
    $("inspect-parts").disabled = b || !$("import-file").files.length;
    for (const select of $("import-parts").querySelectorAll("select")) select.disabled = b;
    $("convert-import").disabled = b || !importMapping();
    $("apply-import").disabled = b || !state.importCandidate;
    $("download-staff-pdf").disabled = b || !state.scoreRequest;
    $("download-musicxml").disabled = b || !state.result;
    $("recognize-image").disabled = b || hasPartialMeasures() || hasContextMarkers() || hasTupletMarkers() || hasLyricMarkers() || !state.imageFile || !rowsValid || !$("ai-consent").checked;
    $("apply-ai").disabled = b || !state.candidate || !$("ai-confirm").checked;
    $("append-ai").disabled = b || !state.candidate || !$("ai-confirm").checked || $("rhythm-format").value !== "explicit" || hasPartialMeasures() || hasContextMarkers() || hasTupletMarkers() || hasLyricMarkers();
    for (const field of $("ai-correction-editors").querySelectorAll("textarea")) field.disabled = b;
    $("ai-correction-confirm").disabled = b || !state.reviewContext;
    $("ai-validate-correction").disabled = b || !state.reviewContext || !$("ai-correction-confirm").checked;
    $("ai-use-correction").disabled = b || !state.correction;
    $("ai-append-correction").disabled = b || !state.correction || $("rhythm-format").value !== "explicit" || hasPartialMeasures() || hasContextMarkers() || hasTupletMarkers() || hasLyricMarkers();
    $("ai-export-review").disabled = b || !state.correction;
    $("prev-page").disabled = b || state.page <= 0;
    $("next-page").disabled = b || !state.result || state.page >= state.result.page_count - 1;
    updateLocalControls();
    typedPlanner?.sync(); xmlPlanner?.sync(); scanPlanner?.sync();
    $("reverse-form").setAttribute("aria-busy", String(b));
  }
  function setBusy(value) {
    state.busy = value;
    updateControls();
  }

  function sourceConventions() {
    if ($("rhythm-format").value !== "traditional") return {source_octaves: {}, source_digit_offsets: {}, blank_subdivisions_are_rests: false};
    return {source_octaves: Object.fromEntries(activeVoices().map((name) =>
      [name, Number(editors.get(name).octave.value)]).filter(([, octave]) => octave !== 4)),
      source_digit_offsets: digitOffsets("digit-offset-"),
      blank_subdivisions_are_rests: $("blank-rests").checked};
  }

  function buildRequest() {
    const chosen = activeVoices();
    if (!chosen.length) throw new Error("Select at least one voice.");
    const parts = chosen.map((name) => {
      const value = editors.get(name).input.value.trim();
      if (!value) throw new Error("Enter notation for " + cap(name) + ".");
      const measures = value.split(/\r?\n/).map((line) => line.trim());
      if (measures.length > 64 || measures.some((line) => !line || line.length > 2048)) {
        throw new Error(cap(name) + ": use 1–64 nonblank measures, one per line (maximum 2048 characters per measure).");
      }
      return {name, measures};
    });
    if (parts.some((p) => p.measures.length !== parts[0].measures.length)) {
      throw new Error("All selected voices must have the same number of measures.");
    }
    return {title: $("score-title").value.trim(), key_signature: $("key-signature").value,
      time_signature: $("time-signature").value, rhythm_format: $("rhythm-format").value,
      pickup_duration: $("pickup-duration").value.trim() || null,
      closing_duration: $("closing-duration").value.trim() || null, ...sourceConventions(), voices: parts};
  }
  function useRequest(request) {
    $("score-title").value = request.title || "";
    $("key-signature").value = request.key_signature;
    $("time-signature").value = request.time_signature;
    $("rhythm-format").value = request.rhythm_format;
    $("pickup-duration").value = request.pickup_duration || "";
    $("closing-duration").value = request.closing_duration || "";
    $("blank-rests").checked = request.blank_subdivisions_are_rests === true;
    setDigitOffsets("digit-offset-", request.source_digit_offsets ?? {});
    for (const name of voices) {
      editors.get(name).octave.value = String(request.source_octaves?.[name] ?? 4);
      const voice = request.voices.find((v) => v.name === name);
      checks.find((c) => c.dataset.voice === name).checked = Boolean(voice);
      editors.get(name).input.value = voice ? voice.measures.join("\n") : "";
    }
    updateVoices();
    resetPreview();
  }

  function apiURL(path) {
    const origin = window.SHEET2TONIC_API_ORIGIN;
    if (!origin) throw new Error("Backend URL is not configured. Build the web app with API_ORIGIN.");
    return new URL(path.startsWith("/sheet-to-tonic/") ? "/api/v1" + path : "/api/v1/tonic-to-sheet" + path, origin).href;
  }
  async function recognitionAvailability() {
    $("ai-availability").textContent = "Checking recognition configuration…";
    try {
      const response = await Sheet2TonicAccess.request(apiURL("/recognition-status"), {cache:"no-store",signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw Error();
      const value = await response.json();
      if (!value || !["configured","disabled","not_configured"].includes(value.state) ||
          value.review_required !== true || value.voice_row_isolation !== true ||
          value.row_candidate_method !== "ink_bands" || value.correction_review_version !== 1 ||
          value.draft_diagnostics_version !== 1 ||
          !Number.isInteger(value.max_row_candidates) || value.max_row_candidates < 1 || value.max_row_candidates > 10 ||
          !Number.isInteger(value.max_image_bytes) || value.max_image_bytes < 1 || value.max_image_bytes > 4*1024*1024 ||
          !Number.isInteger(value.max_measures) || value.max_measures < 1 || value.max_measures > 16) throw Error();
      $("ai-availability").textContent = value.state === "configured" ?
        "AI recognition configured. Live provider availability and accuracy are not verified." :
        value.state === "disabled" ? "AI recognition is disabled by the backend." :
          "AI recognition is not configured on the backend.";
      if(value.state !== "configured") $("ai-consent").checked = false;
      return value;
    } catch (_) {
      $("ai-availability").textContent = "Recognition status unavailable or incompatible.";
      $("ai-consent").checked = false;
      throw Error("Recognition status is unavailable or incompatible. No image uploaded.");
    }
  }
  $("check-ai-availability").addEventListener("click", async () => {
    if(state.busy)return;
    setBusy(true);
    try { await recognitionAvailability(); }
    catch(error) { status("ai-status",error.message,true); }
    finally { setBusy(false); }
  });
  async function api(path, request, format = "json") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const multipart = request instanceof FormData;
      const response = await Sheet2TonicAccess.request(apiURL(path), {method: "POST", signal: controller.signal,
        headers: multipart ? {} : {"Content-Type": "application/json"},
        body: multipart ? request : JSON.stringify(request)});
      if (!response.ok) {
        let message = "Request failed (" + response.status + ").";
        try {
          const payload = await response.json();
          if (typeof payload.detail === "string") message = payload.detail;
          else if (Array.isArray(payload.detail)) message = payload.detail.map((item) => item.msg).join("; ");
        } catch (_) { /* keep status-based error */ }
        throw new Error(message);
      }
      if (format === "pdf") {
        if (!response.headers.get("Content-Type")?.startsWith("application/pdf")) {
          throw new Error("Backend did not return a PDF.");
        }
        return await response.blob();
      }
      return await response.json();
    } catch (error) {
      if (error.name === "AbortError") throw new Error("The backend did not respond in time. Try a smaller score.");
      if (error instanceof TypeError) throw new Error("Cannot reach the backend. Check the API URL and connection.");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function showPage(index) {
    if (state.pageUrl) URL.revokeObjectURL(state.pageUrl);
    state.page = index;
    state.pageUrl = URL.createObjectURL(new Blob([state.result.pages_svg[index]], {type: "image/svg+xml"}));
    $("score-page").src = state.pageUrl; // Never inject SVG markup into the document.
    $("score-page").alt = "Staff score, page " + (index + 1);
    $("score-page").hidden = false;
    $("score-placeholder").hidden = true;
    $("page-controls").hidden = false;
    $("zoom-controls").hidden = false;
    $("score-page").style.width = $("score-zoom").value + "%";
    $("page-label").textContent = (index + 1) + " / " + state.result.page_count;
    $("score-viewport").scrollTop = 0;
    updateControls();
  }
  function download(blob, suffix) {
    const base = (state.scoreRequest?.title || "sheet2tonic-staff").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 100);
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url; link.download = (base || "sheet2tonic-staff") + suffix;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function formatEvents(request) {
    const boundary = [request.pickup_duration ? "Pickup: " + request.pickup_duration : "",
      request.closing_duration ? "Closing: " + request.closing_duration : ""].filter(Boolean).join(" · ");
    return (boundary ? boundary + " quarter lengths\n\n" : "") + request.voices.map((v) => cap(v.name) + "\n" +
      v.measures.map((m, i) => (i + 1) + ". " + m).join("\n")).join("\n\n");
  }

  function importMapping() {
    if (!state.importText || !state.importParts.length) return null;
    const selects = [...$("import-parts").querySelectorAll("select")];
    const values = selects.map((select) => select.value);
    if (selects.length !== state.importParts.length || values.some((v) => !voices.includes(v)) ||
        new Set(values).size !== values.length) return null;
    return Object.fromEntries(state.importParts.map((part, index) => [part.id, values[index]]));
  }
  function clearImportReview() {
    state.importCandidate = null;
    $("import-review").hidden = true;
    $("import-events").textContent = "";
    $("import-meta").textContent = "";
  }
  function clearImportParts() {
    xmlPlanner?.invalidate();
    state.importText = null; state.importParts = [];
    clearImportReview();
    $("import-parts").replaceChildren();
    $("import-mapping").hidden = true;
  }
  function inspectResponse(response) {
    const parts = response?.parts;
    if (!Array.isArray(parts) || !parts.length || parts.length > 4 ||
        parts.some((p) => !p || typeof p.id !== "string" || !p.id.trim() || p.id.length > 128 ||
          typeof p.name !== "string" || p.name.length > 160 ||
          (p.suggested_voice !== null && !voices.includes(p.suggested_voice))) ||
        new Set(parts.map((p) => p.id)).size !== parts.length) {
      throw new Error("Backend returned invalid part data.");
    }
    return parts;
  }
  function validateImported(request, mapping) {
    const roles = Object.values(mapping);
    const allowedKey = [...$("key-signature").options].some((o) => o.value === request?.key_signature);
    const allowedMeter = [...$("time-signature").options].some((o) => o.value === request?.time_signature);
    if (!request || request.rhythm_format !== "explicit" || !allowedKey || !allowedMeter ||
        (request.source_octaves != null && (typeof request.source_octaves !== "object" ||
          Array.isArray(request.source_octaves) || Object.keys(request.source_octaves).length !== 0)) ||
        (request.source_digit_offsets != null && (typeof request.source_digit_offsets !== "object" || Array.isArray(request.source_digit_offsets) || Object.keys(request.source_digit_offsets).length !== 0)) ||
        (request.blank_subdivisions_are_rests != null && request.blank_subdivisions_are_rests !== false) ||
        typeof request.title !== "string" || request.title.length > 160 ||
        [request.pickup_duration, request.closing_duration].some((v) =>
          v != null && (typeof v !== "string" || !/^[0-9]{1,2}(?:\/[0-9]{1,3}|\.[0-9]{1,6})?$/.test(v))) ||
        !Array.isArray(request.voices) || request.voices.length !== roles.length ||
        request.voices.some((p) => !p || !roles.includes(p.name) || !Array.isArray(p.measures) ||
          !p.measures.length || p.measures.length > 64 || p.measures.some((bar) =>
            typeof bar !== "string" || !bar.trim() || bar.length > 2048 || /[\r\n]/.test(bar))) ||
        new Set(request.voices.map((p) => p.name)).size !== roles.length ||
        request.voices.some((p) => p.measures.length !== request.voices[0].measures.length)) {
      throw new Error("Backend returned invalid imported events.");
    }
    contextSchedule(request);
    tupletSchedule(request);
    lyricSchedule(request);
    return request;
  }
  function updateLyricControls() {
    const b = state.busy;
    for (const name of ["check","language","file","voice","measure","stanza","confirm","row"]) $("lyric-ocr-"+name).disabled = b;
    $("lyric-ocr-prepare").disabled = b || !$("lyric-ocr-language").value || !$("lyric-ocr-file").files.length || $("rhythm-format").value !== "explicit";
    $("lyric-ocr-detect").disabled = b || !$("lyric-ocr-file").files.length;
    const anchors=[...$("lyric-anchor-fields").querySelectorAll("input")];
    $("lyric-align-suggest").disabled = b || !lyricReview.prepared || !anchors.length || anchors.some(a=>!a.value.trim() || !a.validity.valid);
    $("lyric-align-copy").disabled = b || !lyricReview.matches?.some(m=>m.state==="suggested");
    $("lyric-staff-file").disabled=b||!lyricReview.prepared;
    $("lyric-staff-span").disabled=b||!lyricReview.prepared;
    $("lyric-staff-detect").disabled=b||!lyricReview.prepared||!$("lyric-staff-file").files.length||!$("lyric-staff-span").checked;
    $("lyric-staff-copy").disabled=b||!lyricReview.staff?.proposals.length||!$("lyric-staff-span").checked||!anchors.some(a=>!a.value.trim());
    for(const a of anchors)a.disabled=b;
    $("lyric-ocr-apply").disabled = b || !lyricReview.prepared || !$("lyric-ocr-confirm").checked;
    for (const field of $("lyric-ocr-slots").querySelectorAll("input,select")) field.disabled = b;
  }
  function clearLyricReview() {
    lyricReview.prepared = lyricReview.source = lyricReview.normalized = null;
    lyricReview.matches=null;
    clearStaffCandidates();
    $("lyric-staff-file").value="";
    $("lyric-staff-span").checked=false;
    $("lyric-alignment").hidden=true;
    $("lyric-anchor-fields").replaceChildren(); $("lyric-align-results").replaceChildren();
    if (lyricReview.url) URL.revokeObjectURL(lyricReview.url);
    lyricReview.url = null;
    $("lyric-ocr-image").removeAttribute("src");
    $("lyric-ocr-result").hidden = true;
    $("lyric-ocr-confirm").checked = false;
    $("lyric-ocr-slots").replaceChildren();
    $("lyric-ocr-words").replaceChildren();
    updateLyricControls();
  }
  const stableJSON = value => JSON.stringify(value, (_,v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v);
  $("lyric-ocr-check").addEventListener("click", async () => {
    if (state.busy) return;
    clearLyricReview();
    $("lyric-ocr-language").replaceChildren(new Option("Check availability first",""));
    setBusy(true);
    try {
      const response=await Sheet2TonicAccess.request(apiURL("/lyric-review/status"),{cache:"no-store",signal:AbortSignal.timeout(8000)});
      if(!response.ok) throw new Error("OCR status unavailable.");
      const data=await response.json();
      if(data.version!==1 || data.review_required!==true || data.automatic_alignment!==false || !Array.isArray(data.languages) || data.languages.length>8 || data.languages.some(l=>typeof l!=="string" || !/^[a-z]{3}(?:_[a-z]{3,8})?$/.test(l)) || new Set(data.languages).size!==data.languages.length) throw new Error("Incompatible OCR configuration.");
      if(data.state!=="configured" || !data.languages.length) throw new Error("Local OCR is not configured. You can still type lyrics manually.");
      $("lyric-ocr-language").replaceChildren(...data.languages.map(l=>new Option(l,l)));
      status("lyric-ocr-status","Local OCR configured. Choose a one-line crop and its target.");
    } catch(error) {status("lyric-ocr-status",error.message,true);}
    finally {setBusy(false);}
  });
  const hashFile=async file=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("");
  $("lyric-ocr-file").addEventListener("change",()=>{
    lyricReview.rows=null;
    $("lyric-ocr-row").replaceChildren(new Option("Whole image (one line)",""));
    $("lyric-row-status").textContent="";
  });
  $("lyric-ocr-row").addEventListener("change",clearLyricReview);
  $("lyric-ocr-detect").addEventListener("click",async()=>{
    if(state.busy)return;
    clearLyricReview(); lyricReview.rows=null;
    $("lyric-ocr-row").replaceChildren(new Option("Whole image (one line)",""));
    try {
      const file=$("lyric-ocr-file").files[0];
      if(!file || !file.size || file.size>2*1024*1024)throw new Error("Choose a PNG/JPEG lyric-only crop up to 2 MiB.");
      setBusy(true);status("lyric-row-status","Finding horizontal ink bands…");
      const form=new FormData();form.append("file",file);
      const data=await api("/lyric-review/rows",form);
      if(data.version!==1 || data.basis!=="unreviewed_lyric_row_candidates" || data.crop_sha256!==await hashFile(file) ||
         !Number.isInteger(data.width)||data.width<80||data.width>2400||!Number.isInteger(data.height)||data.height<20||data.height>800||
         !["ink_bands","rule_like_ink","ambiguous_bands","no_clear_bands"].includes(data.method)||!Array.isArray(data.rows)||data.rows.length>8||
         data.rows.some((r,i)=>r.row!==i+1||!Number.isInteger(r.top)||!Number.isInteger(r.bottom)||r.top<0||r.bottom>data.height||r.bottom-r.top<20||r.bottom-r.top>400||(i&&r.top<data.rows[i-1].bottom)))
        throw new Error("Invalid row detection response.");
      lyricReview.rows=data;
      for(const r of data.rows)$("lyric-ocr-row").add(new Option("Candidate "+r.row+" · y="+r.top+"–"+r.bottom+" px",String(r.row)));
      status("lyric-row-status",data.rows.length?data.rows.length+" candidate row(s). Choose the intended row; assign stanza separately.":"No clear separated row. Crop one lyric line manually.",!data.rows.length);
    } catch(error){status("lyric-row-status",error.message,true);}
    finally{setBusy(false);}
  });
  for (const field of ["language","file","voice","measure","stanza"]) $("lyric-ocr-"+field).addEventListener("change",()=>{clearLyricReview();status("lyric-ocr-status","");});
  $("lyric-ocr-confirm").addEventListener("change",updateLyricControls);
  $("lyric-ocr-prepare").addEventListener("click",async()=>{
    if(state.busy)return;
    clearLyricReview();
    try {
      const source=buildRequest(), file=$("lyric-ocr-file").files[0], voice=$("lyric-ocr-voice").value,
        measure=Number($("lyric-ocr-measure").value), stanza=Number($("lyric-ocr-stanza").value), language=$("lyric-ocr-language").value;
      if(source.rhythm_format!=="explicit" || !source.voices.some(v=>v.name===voice && v.measures[measure-1]) || !Number.isInteger(measure) || !Number.isInteger(stanza) || stanza<1 || stanza>8 || !file || !file.size || file.size>2*1024*1024 || !language)
        throw new Error("Choose an explicit score, selected voice, valid measure and stanza, and one crop up to 2 MiB.");
      setBusy(true); status("lyric-ocr-status","Validating score and reading local crop…");
      const normalized=validateImported(await api("/normalize",source),Object.fromEntries(source.voices.map(v=>[v.name,v.name])));
      if (stableJSON(contextSchedule(source))!==stableJSON(contextSchedule(normalized)) || stableJSON(tupletSchedule(source))!==stableJSON(tupletSchedule(normalized)) || stableJSON(lyricSchedule(source))!==stableJSON(lyricSchedule(normalized))) throw new Error("Normalization did not preserve written notation metadata.");
      const form=new FormData();
      form.append("file",file);form.append("score_json",JSON.stringify(normalized));
      for(const [k,v] of Object.entries({voice,measure,stanza,language}))form.append(k,String(v));
      const rowId=$("lyric-ocr-row").value;
      const row=rowId?lyricReview.rows?.rows.find(r=>r.row===Number(rowId)):null;
      if(rowId&&!row)throw new Error("Detect lyric rows again.");
      if(row){form.append("row_top",String(row.top));form.append("row_bottom",String(row.bottom));}
      const data=await api("/lyric-review/prepare",form);
      const digest=v=>typeof v==="string" && /^[a-f0-9]{64}$/.test(v);
      if(data.version!==1 || data.basis!=="unreviewed_local_ocr" || data.voice!==voice || data.measure!==measure || data.stanza!==stanza || data.language!==language || !digest(data.score_sha256) || !digest(data.crop_sha256) ||
        !Number.isInteger(data.width) || data.width<80 || data.width>2400 || !Number.isInteger(data.height) || data.height<20 || data.height>400 ||
        !Array.isArray(data.slots) || !data.slots.length || data.slots.length>64 || new Set(data.slots.map(s=>s.event)).size!==data.slots.length || data.slots.some(s=>!Number.isInteger(s.event)||s.event<1||s.event>64||typeof s.notation!=="string"||s.notation.length>32) ||
        !Array.isArray(data.words) || data.words.length>64 || data.words.some(w=>typeof w.text!=="string" || !w.text || w.text.length>256 || !Number.isFinite(w.confidence)||w.confidence<0||w.confidence>100||![w.x,w.y,w.width,w.height].every(Number.isInteger)||w.x<0||w.y<0||w.width<1||w.height<1||w.x+w.width>data.width||w.y+w.height>data.height) || !Number.isInteger(data.skipped) || data.skipped<0)
        throw new Error("Invalid local OCR review response.");
      const localDigest=await hashFile(file);
      if(localDigest!==data.crop_sha256 || (row&&(data.row_top!==row.top||data.row_bottom!==row.bottom||data.source_height!==lyricReview.rows.height||data.width!==lyricReview.rows.width))) throw new Error("The OCR response does not match this crop or selected row.");
      if(data.events!==undefined && (!Array.isArray(data.events)||!data.events.length||data.events.length>64||data.events.some((e,i)=>e.event!==i+1||typeof e.notation!=="string"||e.notation.length>32||typeof e.eligible!=="boolean"||!(e.eligible?e.reason===null:["rest","tied_continuation","occupied_stanza"].includes(e.reason)))||
          stableJSON(data.events.filter(e=>e.eligible).map(({event,notation})=>({event,notation})))!==stableJSON(data.slots)))throw new Error("Invalid written-event alignment targets.");
      lyricReview.prepared=data; lyricReview.source=stableJSON(source); lyricReview.normalized=normalized;
      lyricReview.url=URL.createObjectURL(file); $("lyric-ocr-image").src=lyricReview.url;
      for(const w of data.words) {
        const li=document.createElement("li");li.textContent=w.text+" · OCR "+w.confidence+"% · x="+w.x+" px";$("lyric-ocr-words").append(li);
      }
      if(!data.words.length) $("lyric-ocr-words").textContent="No readable words found. Use manual review.";
      if(Array.isArray(data.events)){
        $("lyric-alignment").hidden=false;
        for(const event of data.events){
          const label=document.createElement("label"); label.className="reverse-field";
          label.textContent="Event "+event.event+" · "+event.notation+(event.eligible?"":" ("+event.reason.replaceAll("_"," ")+")");
          const field=document.createElement("input");field.type="number";field.min="0";field.max=String(data.width-1);field.step="1";field.className="text-input";field.dataset.anchor=event.event;field.placeholder="x position (px)";
          field.addEventListener("input",invalidateLyricAlignment);
          label.append(field);$("lyric-anchor-fields").append(label);
        }
      }
      for(const slot of data.slots) {
        const label=document.createElement("label");label.className="reverse-field";label.textContent="Written event "+slot.event+" · "+slot.notation;
        const input=document.createElement("input");input.className="text-input";input.maxLength=128;input.dataset.event=slot.event;input.type="text";input.placeholder="Verified lyric (optional)";
        const select=document.createElement("select");select.className="text-input";select.dataset.syllabic=slot.event;select.setAttribute("aria-label","Syllabic label for event "+slot.event);
        for(const v of ["-","single","begin","middle","end"])select.add(new Option(v==="-"?"Syllabic unspecified":v,v));
        label.append(input,select);$("lyric-ocr-slots").append(label);
        input.addEventListener("input",()=>{$("lyric-ocr-confirm").checked=false;updateLyricControls();});
        select.addEventListener("change",()=>{$("lyric-ocr-confirm").checked=false;updateLyricControls();});
      }
      $("lyric-ocr-result").hidden=false; status("lyric-ocr-status","Unreviewed OCR ready. Assign and confirm the text yourself."+ (data.skipped?" Some OCR entries were omitted.":""));
    } catch(error){clearLyricReview();status("lyric-ocr-status",error.message,true);}
    finally{setBusy(false);}
  });
  function invalidateLyricAlignment(){
    lyricReview.matches=null;$("lyric-align-results").replaceChildren();$("lyric-ocr-confirm").checked=false;updateLyricControls();
  }
  function clearStaffCandidates(){
    lyricReview.staff=null;
    if(lyricReview.staffURL)URL.revokeObjectURL(lyricReview.staffURL);
    lyricReview.staffURL=null;
    $("lyric-staff-preview").hidden=true;
    $("lyric-staff-image").removeAttribute("src");
    $("lyric-staff-overlay").replaceChildren();
    $("lyric-staff-candidates").replaceChildren();
    status("lyric-staff-status","");
  }
  $("lyric-staff-file").addEventListener("change",()=>{
    clearStaffCandidates();$("lyric-staff-span").checked=false;invalidateLyricAlignment();
  });
  $("lyric-staff-span").addEventListener("change",()=>{
    if(!$("lyric-staff-span").checked){clearStaffCandidates();invalidateLyricAlignment();}
    updateLyricControls();
  });
  const staffKinds=["filled_head","hollow_head","half_rest_block","whole_rest_block","quarter_rest","eighth_rest","sixteenth_rest","thirty_second_rest","sixty_fourth_rest"];
  const staffRestBases={whole_rest_block:4,half_rest_block:2,quarter_rest:1,eighth_rest:.5,sixteenth_rest:.25,thirty_second_rest:.125,sixty_fourth_rest:.0625};
  const rhythmEvidence=["rest_shape","stemless_head","isolated_stem","flag_candidate","beam_candidate","uncertain"];
  function staffDuration(event){
    const raw=event.notation?.match(/:(\d+(?:[/.]\d+)?)~?$/)?.[1];
    if(!raw)return null;
    const [numerator,denominator]=raw.split("/").map(Number), duration=denominator===undefined?numerator:numerator/denominator;
    return duration;
  }
  function expectedStaffKind(event){
    const duration=staffDuration(event);
    if(event.reason==="rest")return Object.entries(staffRestBases).find(([kind,base])=>[base,base*1.5,base*1.75].includes(duration))?.[0]??null;
    return [2,3,3.5,4,6,7].includes(duration)?"hollow_head":[1,1.5,1.75,.5,.75,.875,.25,.375,.4375,.125,.1875,.21875,.0625,.09375,.109375].includes(duration)?"filled_head":null;
  }
  function validRhythmCandidate(c){
    if(!rhythmEvidence.includes(c.rhythm_evidence)||!["none","up","down"].includes(c.stem_direction))return false;
    if(c.kind.endsWith("_rest")||c.kind.endsWith("_rest_block"))return c.rhythm_evidence==="rest_shape"&&c.stem_direction==="none";
    if(c.rhythm_evidence==="rest_shape")return false;
    if(c.rhythm_evidence==="stemless_head")return c.kind==="hollow_head"&&c.stem_direction==="none";
    return c.rhythm_evidence==="uncertain"||c.stem_direction!=="none";
  }
  function quarterValue(raw){
    if(typeof raw!=="string"||!/^\d{1,6}(?:\/[1-9]\d{0,5})?$/.test(raw))return null;
    const [n,d=1]=raw.split("/").map(Number),v=n/d;
    let a=n,b=d;while(b){const rest=a%b;a=b;b=rest;}
    return Number.isFinite(v)&&v>0&&a===1&&raw===(d===1?String(n):n+"/"+d)?v:null;
  }
  function validDurationCandidate(c){
    const mark=c.mark_count,dot=c.dot_count,ev=c.rhythm_evidence,kind=c.kind;
    if(!(mark===null||Number.isInteger(mark)&&mark>=0&&mark<=4)||!(dot===null||dot===0||dot===1||dot===2))return false;
    if(ev==="rest_shape"&&mark!==null||["isolated_stem","stemless_head"].includes(ev)&&mark!==0||
      ["flag_candidate","beam_candidate"].includes(ev)&&mark!==null&&(mark<1||kind!=="filled_head")||ev==="uncertain"&&mark!==null)return false;
    let base=null;
    if(ev==="rest_shape")base=staffRestBases[kind]??null;
    else if(kind==="hollow_head"&&mark===0)base=ev==="stemless_head"?4:ev==="isolated_stem"?2:null;
    else if(kind==="filled_head"){
      if(ev==="isolated_stem"&&mark===0)base=1;
      else if(["flag_candidate","beam_candidate"].includes(ev)&&mark>0)base=1/2**mark;
    }
    const expected=base===null||dot===null?null:base*(dot===2?1.75:dot===1?1.5:1);
    return expected===null?c.duration_quarters===null:quarterValue(c.duration_quarters)===expected;
  }
  function validDurationCheck(d,p){
    const check=d.duration_check;
    if(!check||!["total_match","total_mismatch","incomplete_evidence"].includes(check.state))return false;
    const lengths=p.events.map(staffDuration);
    if(lengths.some(v=>v===null||!Number.isFinite(v)||v<=0))return false;
    const written=lengths.reduce((a,b)=>a+b,0), reported=quarterValue(check.written_total);
    if(reported===null||Math.abs(written-reported)>1e-7)return false;
    const observed=d.candidates.map(c=>quarterValue(c.duration_quarters));
    if(!observed.length||observed.some(v=>v===null))return check.observed_total===null&&check.state==="incomplete_evidence";
    const total=observed.reduce((a,b)=>a+b,0);
    return quarterValue(check.observed_total)===total&&check.state===(Math.abs(total-written)<1e-7?"total_match":"total_mismatch");
  }
  function validateStaffDurationPacket(d,p,staffDigest,hasTuplets){
    const integer=Number.isInteger, states=["no_clear_staff","no_candidates","ambiguous_candidates","candidates_found"];
    if(d.version!==6||d.basis!=="unreviewed_staff_extended_rest_candidates"||d.score_sha256!==p.score_sha256||d.crop_sha256!==p.crop_sha256||d.staff_sha256!==staffDigest||d.voice!==p.voice||d.measure!==p.measure||d.stanza!==p.stanza||d.width!==p.width||
        !integer(d.height)||d.height<60||d.height>800||!states.includes(d.detector_state)||!Number.isFinite(d.skew_degrees)||Math.abs(d.skew_degrees)>2||
        !Array.isArray(d.staff_lines)||![0,5].includes(d.staff_lines.length)||d.staff_lines.some((y,i)=>!integer(y)||y<0||y>=d.height||(i&&y<=d.staff_lines[i-1]))||
        !Array.isArray(d.candidates)||d.candidates.length>64||d.candidates.some((c,i)=>!c||c.candidate!==i+1||!staffKinds.includes(c.kind)||!validRhythmCandidate(c)||!validDurationCandidate(c)||![c.left,c.top,c.right,c.bottom,c.x,c.y].every(integer)||c.left<0||c.top<0||c.right>d.width||c.bottom>d.height||c.left>c.x||c.x>=c.right||c.top>c.y||c.y>=c.bottom||(i&&c.x<d.candidates[i-1].x))||
        !["unsupported_event_types","uncertain_detection","candidate_count_mismatch","candidate_type_mismatch","duration_evidence_mismatch","duration_total_mismatch","review_ordered_candidates"].includes(d.proposal_state)||!Array.isArray(d.proposals)||!validDurationCheck(d,p)||
        (d.proposal_state==="review_ordered_candidates"?(d.detector_state!=="candidates_found"||d.duration_check.state!=="total_match"||d.staff_lines.length!==5||hasTuplets||d.proposals.length!==p.events.length||d.candidates.length!==p.events.length||d.proposals.some((a,i)=>!a||a.event!==p.events[i].event||a.candidate!==i+1||a.x!==d.candidates[i].x||a.kind!==d.candidates[i].kind||a.kind!==expectedStaffKind(p.events[i])||a.rhythm_evidence!==d.candidates[i].rhythm_evidence||a.duration_quarters!==d.candidates[i].duration_quarters||quarterValue(a.duration_quarters)!==staffDuration(p.events[i])||(i&&a.x-d.proposals[i-1].x<4))):d.proposals.length!==0))
      throw new Error("Invalid staff symbol candidate response.");
    return d;
  }
  $("lyric-staff-detect").addEventListener("click",async()=>{
    if(state.busy||!lyricReview.prepared||!$("lyric-staff-span").checked)return;
    clearStaffCandidates(); invalidateLyricAlignment();
    try {
      if(stableJSON(buildRequest())!==lyricReview.source)throw new Error("Editor changed. Prepare again.");
      const p=lyricReview.prepared,file=$("lyric-staff-file").files[0];
      if(!file||!file.size||file.size>2*1024*1024)throw new Error("Choose a staff PNG/JPEG up to 2 MiB.");
      setBusy(true);status("lyric-staff-status","Finding staff symbol candidates…");
      const form=new FormData();
      form.append("file",file);form.append("score_json",JSON.stringify(lyricReview.normalized));
      for(const [k,v] of Object.entries({score_sha256:p.score_sha256,crop_sha256:p.crop_sha256,voice:p.voice,measure:p.measure,stanza:p.stanza,lyric_width:p.width,same_span:"true",candidate_version:"6"}))form.append(k,String(v));
      const d=await api("/lyric-review/noteheads",form);
      validateStaffDurationPacket(d,p,await hashFile(file),tupletSchedule(lyricReview.normalized).some(t=>t[0]===p.voice&&t[1]===p.measure-1));
      if(stableJSON(buildRequest())!==lyricReview.source)throw new Error("Editor changed. Prepare again.");
      lyricReview.staff=d;
      lyricReview.staffURL=URL.createObjectURL(file);
      $("lyric-staff-image").src=lyricReview.staffURL;
      $("lyric-staff-preview").hidden=false;
      for(const c of d.candidates){
        const box=document.createElement("div");
        Object.assign(box.style,{position:"absolute",boxSizing:"border-box",border:"2px solid #e45416",left:(100*c.left/d.width)+"%",top:(100*c.top/d.height)+"%",width:(100*(c.right-c.left)/d.width)+"%",height:(100*(c.bottom-c.top)/d.height)+"%"});
        $("lyric-staff-overlay").append(box);
        const li=document.createElement("li");li.textContent="Candidate "+c.candidate+" · "+c.kind.replaceAll("_"," ")+" · "+c.rhythm_evidence.replaceAll("_"," ")+(c.mark_count>0?" · "+c.mark_count+" mark(s)":"")+(c.dot_count===2?" · double dotted":c.dot_count===1?" · dotted":"")+" · "+(c.duration_quarters===null?"duration unresolved":c.duration_quarters+" quarter units")+" · x="+c.x+" px, y="+c.y+" px";$("lyric-staff-candidates").append(li);
      }
      const reasons={unsupported_event_types:"Written events require manual anchors (unsupported glyph duration, rest or tuplet).",uncertain_detection:"No clear unambiguous symbol sequence. Mark positions manually.",candidate_count_mismatch:"Candidate count differs from written events. Mark positions manually.",candidate_type_mismatch:"Candidate symbol types differ from written events. Mark positions manually.",duration_evidence_mismatch:"Individual durations are unresolved or incompatible. Mark positions manually.",duration_total_mismatch:"Detected duration total differs from the written measure. Mark positions manually.",review_ordered_candidates:"Unreviewed ordered positions available. Check every box against the source; copy only if correct."};
      status("lyric-staff-status",d.candidates.length+" candidate(s). Written duration "+d.duration_check.written_total+" quarter units; detected "+(d.duration_check.observed_total??"unresolved")+". "+(d.skew_degrees?"Mild skew corrected; source x positions preserved. ":"")+reasons[d.proposal_state],d.proposals.length===0);
    }catch(error){clearStaffCandidates();status("lyric-staff-status",error.message,true);}
    finally{setBusy(false);}
  });
  $("lyric-staff-copy").addEventListener("click",()=>{
    if(state.busy||!lyricReview.staff||!$("lyric-staff-span").checked)return;
    try {
      if(stableJSON(buildRequest())!==lyricReview.source)throw new Error("Editor changed. Prepare again.");
      for(const a of lyricReview.staff.proposals){
        const field=$("lyric-anchor-fields").querySelector('input[data-anchor="'+a.event+'"]');
        if(field&&!field.value.trim())field.value=String(a.x);
      }
      invalidateLyricAlignment();
      status("lyric-staff-status","Candidate positions copied into empty fields only. Verify each position before suggesting matches.");
    }catch(error){status("lyric-staff-status",error.message,true);}
  });
  $("lyric-ocr-image").addEventListener("click",event=>{
    if(state.busy||!lyricReview.prepared||$("lyric-alignment").hidden||!$("lyric-alignment").open)return;
    const field=[...$("lyric-anchor-fields").querySelectorAll("input")].find(e=>!e.value);
    if(!field)return;
    const rect=event.currentTarget.getBoundingClientRect();
    field.value=String(Math.max(0,Math.min(lyricReview.prepared.width-1,Math.round((event.clientX-rect.left)/rect.width*lyricReview.prepared.width))));
    invalidateLyricAlignment();
  });
  $("lyric-align-suggest").addEventListener("click",async()=>{
    if(state.busy||!lyricReview.prepared)return;
    invalidateLyricAlignment();
    try {
      if(stableJSON(buildRequest())!==lyricReview.source)throw new Error("Editor changed. Prepare again.");
      const p=lyricReview.prepared, anchors=[...$("lyric-anchor-fields").querySelectorAll("input")].map(e=>({event:Number(e.dataset.anchor),x:e.value.trim()?Number(e.value):NaN}));
      if(anchors.length!==p.events.length||anchors.some((a,i)=>!Number.isInteger(a.x)||a.x<0||a.x>=p.width||(i&&a.x-anchors[i-1].x<4)))throw new Error("Enter every written event's increasing x position, at least four pixels apart.");
      setBusy(true);status("lyric-ocr-status","Checking geometric alignment…");
      const result=await api("/lyric-review/align",{score:lyricReview.normalized,score_sha256:p.score_sha256,crop_sha256:p.crop_sha256,voice:p.voice,measure:p.measure,stanza:p.stanza,width:p.width,height:p.height,anchors,words:p.words});
      const states=["suggested","low_confidence","joined_or_wide","ambiguous","too_far","blocked_event","collision"];
      const matches=result.matches;
      if(result.version!==1||result.basis!=="unreviewed_geometric_proposals"||result.score_sha256!==p.score_sha256||result.crop_sha256!==p.crop_sha256||result.voice!==p.voice||result.measure!==p.measure||result.stanza!==p.stanza||
         !Array.isArray(matches)||matches.length!==p.words.length||matches.some((m,i)=>m.word!==i+1||!states.includes(m.state)||!p.events.some(e=>e.event===m.nearest_event)||!Number.isFinite(m.distance_px)||m.distance_px<0||m.distance_px>p.width||(m.state==="suggested"?(m.event!==m.nearest_event||!p.slots.some(s=>s.event===m.event)):m.event!==null))||
         new Set(matches.filter(m=>m.state==="suggested").map(m=>m.event)).size!==matches.filter(m=>m.state==="suggested").length)throw new Error("Invalid geometric proposal response.");
      lyricReview.matches=matches;
      for(const m of matches){
        const li=document.createElement("li");li.textContent=p.words[m.word-1].text+" · "+(m.state==="suggested"?"proposed event "+m.event+" ("+m.distance_px+" px)":"review: "+m.state.replaceAll("_"," ")+" (nearest "+m.nearest_event+")");$("lyric-align-results").append(li);
      }
      if(!matches.length)$("lyric-align-results").textContent="No OCR words to align.";
      status("lyric-ocr-status","Unreviewed alignment proposals ready. No text or notation has been changed.");
    }catch(error){status("lyric-ocr-status",error.message,true);}
    finally{setBusy(false);}
  });
  $("lyric-align-copy").addEventListener("click",()=>{
    if(state.busy||!lyricReview.prepared||!lyricReview.matches)return;
    for(const m of lyricReview.matches.filter(m=>m.state==="suggested")){
      const field=$("lyric-ocr-slots").querySelector('input[data-event="'+m.event+'"]');
      if(field&&!field.value)field.value=lyricReview.prepared.words[m.word-1].text;
    }
    $("lyric-ocr-confirm").checked=false;updateLyricControls();
    status("lyric-ocr-status","Proposals copied to empty review fields only. Verify every assignment before confirming.");
  });
  $("lyric-ocr-apply").addEventListener("click",async()=>{
    if(state.busy || !lyricReview.prepared || !$("lyric-ocr-confirm").checked)return;
    try {
      if(stableJSON(buildRequest())!==lyricReview.source) throw new Error("Editor changed. Prepare the lyric crop again.");
      const p=lyricReview.prepared, base=lyricReview.normalized, edits=[...$("lyric-ocr-slots").querySelectorAll("input[data-event]")].filter(e=>e.value.length).map(e=>({event:Number(e.dataset.event),text:e.value,syllabic:$("lyric-ocr-slots").querySelector('[data-syllabic="'+e.dataset.event+'"]').value}));
      if(!edits.length)throw new Error("Enter at least one verified lyric.");
      setBusy(true);status("lyric-ocr-status","Validating reviewed lyric additions…");
      const result=await api("/lyric-review/apply",{score:base,score_sha256:p.score_sha256,voice:p.voice,measure:p.measure,stanza:p.stanza,reviewed:true,edits});
      if(result.version!==1 || result.basis!=="caller_reviewed_lyric_additions")throw new Error("Invalid lyric validation response.");
      const candidate=validateImported(result.candidate,Object.fromEntries(base.voices.map(v=>[v.name,v.name])));
      // Independently verify the complete returned score against the exact requested additions.
      const expected=JSON.parse(JSON.stringify(base)), part=expected.voices.find(v=>v.name===p.voice);
      const original=part.measures[p.measure-1], prefix=original.match(/^(?:@key=[^;\r\n]{1,16};[ \t]+)?(?:@meter=[^;\r\n]{1,8};[ \t]+)?(?:@repeat=(?:start|end|both);[ \t]+)?(?:@ending=(?:1-(?:start|stop|both)|2-(?:start|stop|both|discontinue|both-discontinue));[ \t]+)?/)[0];
      let event=0;
      part.measures[p.measure-1]=prefix+[...original.slice(prefix.length).matchAll(/[^\s\[\]]+(?:\[[^\[\]\r\n]*\])*/g)].map(m=>{
        const token=m[0];if(token.startsWith("T"))return token;
        event++;const edit=edits.find(e=>e.event===event);if(!edit)return token;
        const head=token.split("[",1)[0], suffix=[...token.matchAll(/\[[^\[\]\r\n]*\]/g)].map(x=>x[0]);
        suffix.push("["+p.stanza+"|"+edit.syllabic+"|"+edit.text+"]");suffix.sort((a,b)=>Number(a[1])-Number(b[1]));
        return head+suffix.join("");
      }).join(" ");
      if(stableJSON(candidate)!==stableJSON(expected))throw new Error("Returned score did not preserve the reviewed additions and original notation.");
      if(stableJSON(buildRequest())!==lyricReview.source)throw new Error("Editor changed. Prepare again.");
      useRequest(candidate);clearLyricReview();status("lyric-ocr-status","Reviewed lyrics added. Engrave again to preview.");
    } catch(error){status("lyric-ocr-status",error.message,true);}
    finally{setBusy(false);}
  });
  $("import-file").addEventListener("change", () => {
    clearImportParts();
    status("import-status", "");
    updateControls();
  });
  $("inspect-parts").addEventListener("click", async () => {
    if (state.busy) return;
    clearImportParts();
    const file = $("import-file").files[0];
    if (!file || !/\.(musicxml|xml)$/i.test(file.name) || !file.size || file.size > 2 * 1024 * 1024) {
      status("import-status", "Choose a nonempty .musicxml or .xml file up to 2 MiB.", true);
      updateControls(); return;
    }
    try {
      setBusy(true); status("import-status", "Inspecting vocal lines…");
      let xml;
      try { xml = new TextDecoder("utf-8", {fatal: true}).decode(await file.arrayBuffer()); }
      catch (_) { throw new Error("Choose a valid UTF-8 MusicXML file."); }
      const parts = inspectResponse(await api("/sheet-to-tonic/inspect", {musicxml_text: xml}));
      state.importText = xml; state.importParts = parts;
      for (const part of parts) {
        const label = document.createElement("label");
        label.className = "reverse-field";
        label.textContent = (part.name || "Unnamed part") + " (" + part.id + ")";
        const select = document.createElement("select");
        select.className = "text-input";
        select.add(new Option("Choose a voice", ""));
        for (const voice of voices) select.add(new Option(cap(voice), voice));
        select.value = part.suggested_voice || "";
        select.addEventListener("change", () => {
          clearImportReview(); xmlPlanner?.invalidate(); status("import-status", importMapping() ? "Ready to validate." : "Choose a unique role for every vocal line.");
          updateControls();
        });
        label.append(select); $("import-parts").append(label);
      }
      $("import-mapping").hidden = false;
      status("import-status", "Review each vocal line assignment before converting.");
    } catch (error) { clearImportParts(); status("import-status", error.message, true); }
    finally { setBusy(false); }
  });
  $("convert-import").addEventListener("click", async () => {
    const mapping = importMapping();
    if (state.busy || !mapping) return;
    clearImportReview();
    try {
      setBusy(true); status("import-status", "Validating exact musical events…");
      const request = validateImported(await api("/sheet-to-tonic/structured", {
        musicxml_text: state.importText, part_voices: mapping
      }), mapping);
      state.importCandidate = request;
      $("import-meta").textContent = `${request.title || "Untitled score"} · ${contextLabel(request)}`;
      $("import-events").textContent = formatEvents(request);
      $("import-review").hidden = false;
      status("import-status", "Review the exact events. Your existing editor has not changed.");
    } catch (error) { status("import-status", error.message, true); }
    finally { setBusy(false); }
  });
  $("apply-import").addEventListener("click", () => {
    if (state.busy || !state.importCandidate) return;
    const request = state.importCandidate;
    useRequest(request); resetAI(); clearImportReview();
    status("import-status", "Imported events copied to the editor. Engrave to preview.");
    status("editor-status", "Imported MusicXML events are ready for editing or engraving.");
    updateControls();
  });

  $("reverse-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.busy) return;
    resetPreview();
    try {
      const request = buildRequest();
      setBusy(true); status("editor-status", "Engraving validated notation…");
      const result = await api("/render", request);
      if (!result?.score?.musicxml_text || !Array.isArray(result.pages_svg) ||
          !result.pages_svg.length || result.pages_svg.length !== result.page_count ||
          result.pages_svg.some((page) => typeof page !== "string")) {
        throw new Error("The backend returned an invalid staff preview.");
      }
      state.result = result; state.scoreRequest = request;
      $("preview-meta").textContent = contextLabel(request) + " · " +
        result.score.voices + " voice(s) · " + result.score.measures + " measure(s)";
      showPage(0);
      status("editor-status", "Score engraved. Review the preview before downloading.");
    } catch (error) {
      status("editor-status", error.message, true);
    } finally { setBusy(false); }
  });
  $("normalize-score").addEventListener("click", async () => {
    if (state.busy) return;
    $("normalize-result").hidden = true; state.normalized = null;
    try {
      const request = buildRequest();
      setBusy(true); status("editor-status", "Validating rhythm and pitches…");
      const normalized = await api("/normalize", request);
      const reviewed = validateImported(normalized, Object.fromEntries(request.voices.map(v => [v.name, v.name])));
      if (JSON.stringify(contextSchedule(request)) !== JSON.stringify(contextSchedule(reviewed)))
        throw new Error("Normalization did not preserve the key, meter, repeat and ending schedule.");
      if (JSON.stringify(tupletSchedule(request)) !== JSON.stringify(tupletSchedule(reviewed)))
        throw new Error("Normalization did not preserve the tuplet grouping.");
      if (JSON.stringify(lyricSchedule(request)) !== JSON.stringify(lyricSchedule(reviewed)))
        throw new Error("Normalization did not preserve the lyric alignment.");
      state.normalized = reviewed;
      $("normalize-text").textContent = formatEvents(state.normalized);
      $("normalize-result").hidden = false;
      status("editor-status", "Explicit events are ready for review.");
    } catch (error) { status("editor-status", error.message, true); }
    finally { setBusy(false); }
  });
  $("apply-normalized").addEventListener("click", () => {
    if (!state.normalized || state.busy) return;
    const request = state.normalized; useRequest(request);
    status("editor-status", "Validated events copied to the editor. Engrave to preview.");
  });
  $("score-zoom").addEventListener("change", () => {
    $("score-page").style.width = $("score-zoom").value + "%";
    $("score-viewport").scrollLeft = 0;
  });
  $("prev-page").addEventListener("click", () => showPage(state.page - 1));
  $("next-page").addEventListener("click", () => showPage(state.page + 1));
  $("download-musicxml").addEventListener("click", () => {
    if (state.result && !state.busy) download(new Blob([state.result.score.musicxml_text],
      {type: "application/vnd.recordare.musicxml+xml"}), ".musicxml");
  });
  $("download-staff-pdf").addEventListener("click", async () => {
    if (!state.scoreRequest || state.busy) return;
    try {
      setBusy(true); status("preview-status", "Preparing staff PDF…");
      download(await api("/export-pdf", state.scoreRequest, "pdf"), ".pdf");
      status("preview-status", "PDF download requested.");
    } catch (error) { status("preview-status", error.message, true); }
    finally { setBusy(false); }
  });
  $("load-example").addEventListener("click", () => {
    useRequest({title: "Scale exercise", key_signature: "C major", time_signature: "4/4", rhythm_format: "traditional",
      voices: [{name: "soprano", measures: ["d : r | m : f", "s : - | m : r"]},
        {name: "alto", measures: ["s, : - | d : -", "m : - | d : -"]},
        {name: "tenor", measures: ["m, : - | r, : -", "d, : - | r, : -"]},
        {name: "bass", measures: ["d,, : - | s,, : -", "d,, : - | s,, : -"]}]});
    resetAI(); status("editor-status", "Original scale example loaded.");
  });
  $("editor-fields").addEventListener("input", () => {
    updateVoices(); resetPreview("Input changed. Engrave again to update the preview.");
    status("editor-status", "");
  });
  for (const id of ["key-signature", "time-signature", "rhythm-format", "blank-rests", ...voices.map(name => "source-octave-" + name)]) $(id).addEventListener("change", rowSelectionChanged);
  for (const id of ["pickup-duration", "closing-duration"]) $(id).addEventListener("input", rowSelectionChanged);
  for (const check of checks) check.addEventListener("change", resetAI);
  function clearSourceImage() {
    state.preparedRegion = false; clearVoiceRows(); setRowCandidates([]);
    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    state.imageUrl = null; state.imageFile = null;
    $("ai-image").hidden = true; $("ai-image").removeAttribute("src");
    $("ai-consent").checked = false;
    resetAI();
  }
  function showSourceImage(file) {
    state.imageFile = file;
    state.imageUrl = URL.createObjectURL(file);
    $("ai-image").src = state.imageUrl; $("ai-image").hidden = false;
  }
  function recognitionConventions() {
    return {
      source_octaves: Object.fromEntries(activeVoices().map(name =>
        [name, Number(editors.get(name).aiOctave.value)]).filter(([, octave]) => octave !== 4)),
      source_digit_offsets: digitOffsets("ai-digit-offset-"),
      blank_subdivisions_are_rests: $("ai-blank-rests").checked
    };
  }
  $("ai-file").addEventListener("change", () => {
    scanPlanner?.invalidate();
    clearSourceImage();
    state.pdfFile = null; state.pdfCount = 0; clearGuide(); resetRegion();
    $("ai-pdf-controls").hidden = true; $("ai-pdf-meta").textContent = "";
    $("ai-pdf-page").value = "1"; $("ai-pdf-page").max = "64";
    $("ai-recovery").checked = false;
    const inherited = sourceConventions();
    for (const name of voices) editors.get(name).aiOctave.value = String(inherited.source_octaves[name] ?? 4);
    $("ai-blank-rests").checked = inherited.blank_subdivisions_are_rests;
    setDigitOffsets("ai-digit-offset-", inherited.source_digit_offsets);
    const file = $("ai-file").files[0];
    if (file && (file.type === "application/pdf" || /\.pdf$/i.test(file.name))) {
      if (!file.size || file.size > 12 * 1024 * 1024) status("ai-status", "Choose a nonempty PDF up to 12 MiB.", true);
      else { state.pdfFile = file; $("ai-pdf-controls").hidden = false; }
    } else if (file && ["image/png", "image/jpeg"].includes(file.type) && file.size && file.size <= 4 * 1024 * 1024) {
      showSourceImage(file);
    } else if (file) status("ai-status", "Choose a PDF, JPEG or PNG within the size limits.", true);
    updateControls();
  });
  function clearGuide() {
    if (state.guideUrl) URL.revokeObjectURL(state.guideUrl);
    state.guideUrl = null; $("ai-guide-image").removeAttribute("src"); $("ai-region-guide").hidden = true;
    state.suggestions = []; $("ai-suggestions").hidden = true;
    $("ai-suggested-region").replaceChildren(new Option("Choose a region", ""));
  }
  function resetRegion() {
    $("ai-region-enabled").checked = false;
    regionEdges.forEach(edge => $("ai-region-" + edge).value = ["left","top"].includes(edge) ? "0" : "100");
    updateRegionGuide();
  }
  function getRegion() {
    if (!$("ai-region-enabled").checked) return null;
    const region = Object.fromEntries(regionEdges.map(edge => {
      const raw = $("ai-region-" + edge).value;
      const value = Number(raw);
      if (!raw.trim() || !Number.isInteger(value) || value < 0 || value > 100) throw new Error("Region edges must be whole percentages from 0 to 100.");
      return [edge, value * 10];
    }));
    if (region.right - region.left < 50 || region.bottom - region.top < 50) throw new Error("Region must cover at least 5% of page width and height.");
    return region;
  }
  function updateRegionGuide() {
    const enabled = $("ai-region-enabled").checked;
    $("ai-region-controls").hidden = !enabled;
    $("ai-region-guide").hidden = !enabled || !state.guideUrl;
    try {
      const r = getRegion();
      $("ai-region-box").hidden = !r;
      if (r) Object.assign($("ai-region-box").style, {left:r.left/10+"%", top:r.top/10+"%", width:(r.right-r.left)/10+"%",height:(r.bottom-r.top)/10+"%"});
    } catch (_) { $("ai-region-box").hidden = true; }
  }
  function readSuggestions(result, region) {
    const list = Object.hasOwn(result, "suggested_regions") ? result.suggested_regions : [];
    if (!Array.isArray(list) || list.length > 12 || (region && list.length)) throw new Error("Invalid score region suggestions.");
    let previous = 0;
    for (const item of list) {
      if (!item || Object.keys(item).length !== 4 || item.left !== 0 || item.right !== 1000 ||
          !Number.isInteger(item.top) || !Number.isInteger(item.bottom) || item.top % 10 || item.bottom % 10 ||
          item.top < previous || item.bottom > 1000 || item.bottom - item.top < 50) throw new Error("Invalid score region suggestions.");
      previous = item.bottom;
    }
    const method = Object.hasOwn(result, "suggestion_method") ? result.suggestion_method : (list.length ? "framed" : null);
    if ((list.length && !["framed","connected_frames","paired_rules"].includes(method)) ||
        (!list.length && method !== null)) throw new Error("Invalid score region suggestion method.");
    return {list, method};
  }
  function showGuide(file, {list:suggestions, method}) {
    clearGuide(); state.guideUrl = URL.createObjectURL(file);
    state.suggestions = suggestions;
    suggestions.forEach((r, i) => $("ai-suggested-region").add(new Option("Region " + (i+1) + " — " + r.top/10 + "–" + r.bottom/10 + "%", String(i))));
    $("ai-suggestions").hidden = !suggestions.length;
    const basis = {"framed":"printed frame boundaries", "connected_frames":"connected multi-row frames",
      "paired_rules":"repeated horizontal rules and populated rows"}[method];
    $("ai-suggestion-hint").textContent = basis ? "Based on " + basis + ", not recognized notes or voices. Check complete measures and every intended voice before preparing." : "";
    $("ai-guide-image").src = state.guideUrl; updateRegionGuide();
  }
  $("ai-suggested-region").addEventListener("change", () => {
    const value = $("ai-suggested-region").value;
    if (state.busy || value === "") return;
    const r = state.suggestions[Number(value)];
    if (!r) return;
    $("ai-region-enabled").checked = true;
    regionEdges.forEach(edge => $("ai-region-" + edge).value = String(r[edge]/10));
    invalidatePdfRegion();
    $("ai-suggested-region").value = "";
  });
  function invalidatePdfPage() {
    clearSourceImage(); clearGuide(); resetRegion();
    $("ai-pdf-meta").textContent = state.pdfCount ? state.pdfCount + " pages. Prepare the selected page before recognition." : "";
    updateControls();
  }
  function invalidatePdfRegion() {
    clearSourceImage(); updateRegionGuide();
    $("ai-pdf-meta").textContent = "Selection changed. Prepare the page or region again before recognition.";
    updateControls();
  }
  $("ai-pdf-page").addEventListener("input", invalidatePdfPage);
  $("ai-recovery").addEventListener("change", invalidatePdfPage);
  $("ai-region-enabled").addEventListener("change", invalidatePdfRegion);
  for (const edge of regionEdges) $("ai-region-" + edge).addEventListener("input", invalidatePdfRegion);
  let dragStart = null;
  function guidePoint(event) {
    const rect = $("ai-region-guide").getBoundingClientRect();
    return [Math.round(100*Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width))),
      Math.round(100*Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height)))];
  }
  $("ai-region-guide").addEventListener("pointerdown", event => {
    if (state.busy || !$("ai-region-enabled").checked) return;
    dragStart = guidePoint(event); $("ai-region-guide").setPointerCapture(event.pointerId);
  });
  function finishDrag(event) {
    if (!dragStart || state.busy) { dragStart = null; return; }
    const end = guidePoint(event), start = dragStart; dragStart = null;
    const values = [Math.min(start[0],end[0]), Math.min(start[1],end[1]), Math.max(start[0],end[0]), Math.max(start[1],end[1])];
    regionEdges.forEach((edge,i) => $("ai-region-"+edge).value = String(values[i]));
    invalidatePdfRegion();
  }
  $("ai-region-guide").addEventListener("pointerup", finishDrag);
  $("ai-region-guide").addEventListener("pointercancel", () => dragStart = null);
  for (const id of ["ai-blank-rests", ...digits.map((_,i) => "ai-digit-offset-" + i), ...voices.map(name => "ai-source-octave-" + name)]) $(id).addEventListener("change", rowSelectionChanged);
  $("prepare-pdf-page").addEventListener("click", async () => {
    if (state.busy || !state.pdfFile) return;
    clearSourceImage();
    const page = Number($("ai-pdf-page").value);
    if (!Number.isInteger(page) || page < 1 || page > (state.pdfCount || 64)) {
      status("ai-status", "Choose a valid PDF page.", true); return;
    }
    setBusy(true);
    status("ai-status", "Preparing selected page or region without AI…");
    try {
      const region = getRegion();
      const data = new FormData();
      data.append("file", state.pdfFile);
      data.append("page_number", String(page));
      data.append("allow_repaired", String($("ai-recovery").checked));
      if (region) data.append("region", JSON.stringify(region));
      const result = await api("/prepare-pdf-page", data);
      const returnedRegion = result.region ?? null;
      const regionMatches = region ? returnedRegion && regionEdges.every(edge => returnedRegion[edge] === region[edge]) && Object.keys(returnedRegion).length === 4 : returnedRegion === null;
      if (!regionMatches || !Number.isInteger(result.page_count) || result.page_count < page || result.page_count > 64 ||
          result.page_number !== page || !["image/png", "image/jpeg"].includes(result.mime_type) ||
          !Number.isInteger(result.width) || result.width < 1 || result.width > 3000 ||
          !Number.isInteger(result.height) || result.height < 1 || result.height > 3000 ||
          typeof result.repaired_document !== "boolean" || (result.repaired_document && !$("ai-recovery").checked) ||
          typeof result.image_base64 !== "string" || result.image_base64.length > 5592408) {
        throw new Error("Backend returned invalid prepared-page data.");
      }
      const suggestions = readSuggestions(result, region);
      const rowCandidates = readRowCandidates(result, region);
      const bytes = Uint8Array.from(atob(result.image_base64), char => char.charCodeAt(0));
      if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw new Error("Invalid prepared image size.");
      const file = new File([bytes], "prepared-page-" + page + (region ? "-region" : "") + (result.mime_type === "image/png" ? ".png" : ".jpg"), {type: result.mime_type});
      const bitmap = await createImageBitmap(file);
      const valid = bitmap.width === result.width && bitmap.height === result.height;
      bitmap.close();
      if (!valid) throw new Error("Prepared image dimensions do not match.");
      state.pdfCount = result.page_count; $("ai-pdf-page").max = String(result.page_count);
      if (!region) showGuide(file, suggestions);
      state.preparedRegion = Boolean(region);
      setRowCandidates(rowCandidates, result.height);
      showSourceImage(file);
      $("ai-pdf-meta").textContent = "Page " + page + " of " + result.page_count + (region ? " · selected region" : " · full page") + (result.repaired_document ? " — Recovery preview: verify the original page count and content carefully; export a clean PDF if incomplete." : "");
      status("ai-status", !region && suggestions.list.length ? "Page prepared. Choose a suggested region, or inspect the full page before consenting to recognition." : "Page prepared. Inspect the image before consenting to recognition.");
    } catch (error) { status("ai-status", error.message, true); }
    finally { setBusy(false); }
  });
  $("ai-measures").addEventListener("input", rowSelectionChanged);
  $("ai-consent").addEventListener("change", updateControls);
  $("ai-confirm").addEventListener("change", updateControls);
  $("recognize-image").addEventListener("click", async () => {
    if (state.busy || hasPartialMeasures() || hasContextMarkers() || hasTupletMarkers() || hasLyricMarkers() || !$("ai-consent").checked) return;
    resetAI();
    try {
      const file = state.imageFile;
      if (!file || !["image/jpeg", "image/png"].includes(file.type) || file.size > 4 * 1024 * 1024) {
        throw new Error("Choose a JPEG or PNG image up to 4 MiB.");
      }
      const selected = activeVoices(), count = Number($("ai-measures").value);
      if (!selected.length || !Number.isInteger(count) || count < 1 || count > 16) {
        throw new Error("Choose voices and enter a measure count between 1 and 16.");
      }
      setBusy(true); status("ai-status","Checking recognition configuration before upload…");
      const availability = await recognitionAvailability();
      if(availability.state !== "configured")
        throw Error($("ai-availability").textContent+" No image uploaded.");
      if(file.size < 1 || file.size > availability.max_image_bytes || count > availability.max_measures) {
        $("ai-consent").checked = false;
        throw Error("The selection exceeds the backend recognition limits. No image uploaded.");
      }
      const data = new FormData();
      data.append("file", file); data.append("key_signature", $("key-signature").value);
      data.append("time_signature", $("time-signature").value); data.append("voice_names", selected.join(","));
      data.append("expected_measures", String(count)); data.append("allow_ai", "true");
      const conventions = recognitionConventions();
      data.append("source_octaves", JSON.stringify(conventions.source_octaves));
      data.append("source_digit_offsets", JSON.stringify(conventions.source_digit_offsets));
      data.append("blank_subdivisions_are_rests", String(conventions.blank_subdivisions_are_rests));
      setBusy(true); status("ai-status", "Recognizing uploaded notation. A billed request may be used…");
      const rows = getVoiceRows();
      if (rows) data.append("voice_rows", JSON.stringify(rows));
      const result = await api(rows ? "/recognize-voice-rows" : "/recognize-image", data);
      if (rows ? !sameRows(rows, result.voice_rows) : result.voice_rows != null) throw new Error("Recognition returned a different voice-row mapping. Draft rejected.");
      if (result.review_required !== true || !Array.isArray(result.draft?.voices) || !Array.isArray(result.draft?.issues) || !Array.isArray(result.issues)) throw new Error("Invalid review-only recognition draft.");
      $("ai-draft").textContent = result.draft.voices.map((v) => cap(v.name) + "\n" + v.measures.map((m,i) =>
        (i+1) + ". " + (m.notation || "[Unreadable]") + (m.issue ? " — " + m.issue : "")).join("\n")).join("\n\n");
      if (result.candidate) {
        validateImported(result.candidate, Object.fromEntries(selected.map(name => [name, name])));
        if (result.review_required !== true || result.issues.length ||
            result.candidate.key_signature !== $("key-signature").value ||
            result.candidate.time_signature !== $("time-signature").value ||
            result.candidate.voices.some(v => v.measures.length !== count) ||
            result.candidate.pickup_duration || result.candidate.closing_duration || requestHasContextMarkers(result.candidate) || requestHasTupletMarkers(result.candidate) || requestHasLyricMarkers(result.candidate)) {
          throw new Error("Recognition candidate does not match the selected score layout.");
        }
        $("ai-draft").textContent += "\n\nCanonical events (tonic octave 4):\n" +
          result.candidate.voices.map(v => cap(v.name) + "\n" + v.measures.join("\n")).join("\n\n");
      }
      $("ai-issues").replaceChildren();
      for (const issue of result.issues) {
        const li = document.createElement("li"); li.textContent = issue; $("ai-issues").append(li);
      }
      showDraftDiagnostics(result.diagnostics, selected, count, !!result.candidate);
      state.candidate = result.candidate || null;
      openCorrection({key_signature:$("key-signature").value,time_signature:$("time-signature").value,
        voice_names:selected,expected_measures:count, ...conventions,draft:result.draft},state.candidate);
      $("ai-review").hidden = false;
      $("ai-confirm-label").hidden = !state.candidate; $("apply-ai").hidden = !state.candidate; $("append-ai").hidden = !state.candidate;
      status("ai-status", state.candidate ? "Review the draft before copying it into the editor." :
        "Some readings require correction. Enter corrected notation manually; no score was generated.");
    } catch (error) { status("ai-status", error.message, true); }
    finally { setBusy(false); }
  });
  $("apply-ai").addEventListener("click", () => {
    if (state.busy || !state.candidate || !$("ai-confirm").checked) return;
    useRequest({...state.candidate, title: $("score-title").value.trim()});
    $("ai-consent").checked = false;
    resetAI(); status("editor-status", "Reviewed AI events copied to the editor. Edit if needed and engrave explicitly.");
  });

  async function appendReviewed(candidate, statusId) {
    if (state.busy || !candidate) return;
    try {
      const request = buildRequest();
      if (request.rhythm_format !== "explicit" || request.pickup_duration || request.closing_duration || requestHasContextMarkers(request) || requestHasContextMarkers(candidate) || requestHasTupletMarkers(request) || requestHasLyricMarkers(request) || requestHasTupletMarkers(candidate) || requestHasLyricMarkers(candidate) ||
          request.key_signature !== candidate.key_signature || request.time_signature !== candidate.time_signature ||
          request.voices.length !== candidate.voices.length ||
          request.voices.some(v => !candidate.voices.some(p => p.name === v.name))) {
        throw new Error("Append requires an explicit full-measure score with one fixed matching key, meter and voices, without tuplets, repeats, endings or attached lyrics.");
      }
      if (request.voices[0].measures.length + candidate.voices[0].measures.length > 64) throw new Error("The combined score would exceed 64 measures per voice.");
      setBusy(true);
      // Validate both the existing score and the combined score independently;
      // an unresolved tie at the existing boundary cannot be bridged silently.
      await api("/normalize", request);
      const combined = {...request, voices: request.voices.map(v => ({
        name: v.name, measures: [...v.measures, ...candidate.voices.find(p => p.name === v.name).measures]
      }))};
      const result = await api("/normalize", combined);
      validateImported(result, Object.fromEntries(activeVoices().map(name => [name, name])));
      useRequest(result);
      $("ai-consent").checked = false; resetAI();
      status("editor-status", "Reviewed page appended. Check page order and engrave explicitly.");
    } catch (error) { status(statusId, error.message, true); }
    finally { setBusy(false); }
  }
  $("append-ai").addEventListener("click", () => {
    if ($("ai-confirm").checked) appendReviewed(state.candidate,"ai-status");
  });
  $("ai-append-correction").addEventListener("click", () => {
    if (state.correction) appendReviewed(state.correction.corrected,"ai-correction-status");
  });

  // Offline review packets are data only. Never concatenate glyph labels into notation.
  const packetExact=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&
    Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
  const packetInt=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
  const packetInvalid=()=>{throw new Error("Invalid local review packet, layout or source integrity.");};
  const glyphLabels=new Set(["d","r","m","f","s","l","t","e","a","R","-",":",".","|",",","'"]);
  async function readLocalPacket(file) {
    if(!file||!file.size||file.size>8*1024*1024||!crypto.subtle) packetInvalid();
    const p=JSON.parse(await file.text());
    if(!packetExact(p,["version","basis","training","production","layout","rows"])||
       p.version!==1||p.basis!=="offline_local_tonic_review_packet"||p.training!=="synthetic_only"||
       p.production!=="not_approved")packetInvalid();
    const l=p.layout;
    if(!packetExact(l,["key_signature","time_signature","voice_names","expected_measures","source_octaves","source_digit_offsets"])||
       ![...$("key-signature").options].some(o=>o.value===l.key_signature)||
       ![...$("time-signature").options].some(o=>o.value===l.time_signature)||
       !Array.isArray(l.voice_names)||l.voice_names.length<1||l.voice_names.length>4||
       l.voice_names.some(v=>!voices.includes(v))||new Set(l.voice_names).size!==l.voice_names.length||
       !packetInt(l.expected_measures,1,16)||!Array.isArray(p.rows)||p.rows.length!==l.voice_names.length*l.expected_measures)packetInvalid();
    for(const [obj,keys,min,max] of [[l.source_octaves,l.voice_names,1,7],[l.source_digit_offsets,digits,-3,3]]){
      if(!obj||typeof obj!=="object"||Array.isArray(obj)||
        Object.entries(obj).some(([k,v])=>!keys.includes(k)||!packetInt(v,min,max)))packetInvalid();
    }
    const seen=new Set(),rows=[];
    let pixels=0;
    for(const row of p.rows){
      if(!packetExact(row,["draft","ink_base64"]))packetInvalid();
      const d=row.draft;
      if(!packetExact(d,["voice","measure","source_sha256","pixel_width","regions"])||
        !l.voice_names.includes(d.voice)||!packetInt(d.measure,1,l.expected_measures)||
        typeof d.source_sha256!=="string"||!/^[a-f0-9]{64}$/.test(d.source_sha256)||
        !packetInt(d.pixel_width,1,4096)||!Array.isArray(d.regions)||d.regions.length>256)packetInvalid();
      const id=d.voice+":"+d.measure;
      if(seen.has(id))packetInvalid();
      seen.add(id);
      let end=0;
      for(const r of d.regions){
        if(!packetExact(r,["start","end","label","confidence_bp","shape_bp","segmentation","review_required"])||
           !packetInt(r.start,end,d.pixel_width-1)||!packetInt(r.end,r.start+1,d.pixel_width)||
           (r.label!==null&&!glyphLabels.has(r.label))||!packetInt(r.confidence_bp,0,10000)||
           !packetInt(r.shape_bp,0,10000)||!["column_gap","weak_bridge"].includes(r.segmentation)||
           (r.segmentation==="weak_bridge"&&r.label!==null)||r.review_required!==true)packetInvalid();
        end=r.end;
      }
      const n=d.pixel_width*64;
      pixels+=n;
      if(pixels>4*1024*1024||typeof row.ink_base64!=="string"||
         row.ink_base64.length!==4*Math.ceil(n/3)||!/^[A-Za-z0-9+/]+={0,2}$/.test(row.ink_base64))packetInvalid();
      const raw=atob(row.ink_base64);
      if(raw.length!==n)packetInvalid();
      const ink=Uint8Array.from(raw,c=>c.charCodeAt(0));
      const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",ink));
      if([...digest].map(b=>b.toString(16).padStart(2,"0")).join("")!==d.source_sha256)packetInvalid();
      rows.push({draft:d,ink});
    }
    rows.sort((a,b)=>l.voice_names.indexOf(a.draft.voice)-l.voice_names.indexOf(b.draft.voice)||a.draft.measure-b.draft.measure);
    return {layout:l,rows};
  }
  function clearLocalResult(){
    localReview.candidate=null;
    $("local-review-result").hidden=true;
    $("local-review-events").textContent="";
  }
  function clearLocalPacket(){
    localReview.packet=null;localReview.rows=[];
    clearLocalResult();
    $("local-review-rows").replaceChildren();
    $("local-review-confirm").checked=false;
    $("local-review-content").hidden=true;
    $("local-review-layout").textContent="";
  }
  function updateLocalControls(){
    $("local-review-file").disabled=state.busy;
    $("local-review-confirm").disabled=state.busy||!localReview.packet;
    for(const r of localReview.rows){r.input.disabled=state.busy;r.confirm.disabled=state.busy;}
    $("validate-local-review").disabled=state.busy||!localReview.packet||
      !$("local-review-confirm").checked||!localReview.rows.every(r=>r.confirm.checked&&r.input.value.trim());
    $("apply-local-review").disabled=state.busy||!localReview.candidate;
  }
  function renderLocalPacket(packet){
    localReview.packet=packet;
    const l=packet.layout;
    const octaves=Object.entries(l.source_octaves).map(([k,v])=>cap(k)+": "+v).join(", ")||"default octave 4";
    const marks=Object.entries(l.source_digit_offsets).map(([k,v])=>k+": "+v).join(", ")||"none mapped";
    $("local-review-layout").textContent=l.key_signature+" · "+l.time_signature+" · "+l.voice_names.map(cap).join(", ")+" · "+
      l.expected_measures+" full measure(s) per voice. Source octaves: "+octaves+". Positioned marks: "+marks+". Explicit rests only.";
    for(const row of packet.rows){
      const d=row.draft,wrap=document.createElement("section");
      wrap.className="local-review-row";
      const heading=document.createElement("h4");heading.textContent=cap(d.voice)+" · Measure "+d.measure;
      const scroll=document.createElement("div");scroll.className="local-source-scroll";scroll.tabIndex=0;
      const canvas=document.createElement("canvas");canvas.width=d.pixel_width;canvas.height=64;
      canvas.setAttribute("aria-label","Source crop for "+heading.textContent);canvas.setAttribute("role","img");
      const ctx=canvas.getContext("2d"),image=ctx.createImageData(d.pixel_width,64);
      for(let i=0;i<row.ink.length;i++){const shade=255-row.ink[i],j=i*4;image.data[j]=image.data[j+1]=image.data[j+2]=shade;image.data[j+3]=255;}
      ctx.putImageData(image,0,0);scroll.append(canvas);
      const evidence=document.createElement("details"),summary=document.createElement("summary");
      summary.textContent=d.regions.length+" visual region(s), "+d.regions.filter(r=>r.label===null).length+" unresolved";
      const list=document.createElement("ol");list.className="local-evidence";
      for(const r of d.regions){
        const li=document.createElement("li");
        li.textContent="Pixels "+r.start+"–"+r.end+": "+(r.label===null?"Unresolved":r.label)+
          (r.segmentation==="weak_bridge"?" (possible split — review)":"")+
          " · confidence "+(r.confidence_bp/100).toFixed(1)+"% · shape "+(r.shape_bp/100).toFixed(1)+"%";
        list.append(li);
      }
      evidence.append(summary,list);
      const label=document.createElement("label");label.className="reverse-field";label.textContent="Verified traditional notation";
      const input=document.createElement("textarea");input.className="text-input";input.rows=2;input.maxLength=2048;input.spellcheck=false;
      label.append(input);
      const confirmLabel=document.createElement("label");confirmLabel.className="reverse-consent";
      const confirm=document.createElement("input");confirm.type="checkbox";
      const text=document.createElement("span");text.textContent="I checked the complete crop and resolved every region and omission.";
      confirmLabel.append(confirm,text);
      input.addEventListener("input",()=>{confirm.checked=false;clearLocalResult();updateLocalControls();});
      confirm.addEventListener("change",()=>{clearLocalResult();updateLocalControls();});
      wrap.append(heading,scroll,evidence,label,confirmLabel);
      $("local-review-rows").append(wrap);
      localReview.rows.push({draft:d,input,confirm});
    }
    $("local-review-content").hidden=false;
  }
  $("local-review-file").addEventListener("change",async()=>{
    if(state.busy)return;
    clearLocalPacket();status("local-review-status","");
    const file=$("local-review-file").files[0];
    if(!file){updateLocalControls();return;}
    setBusy(true);
    try{
      renderLocalPacket(await readLocalPacket(file));
      status("local-review-status","Packet integrity checked locally. Review every crop before validation.");
    }catch(error){
      clearLocalPacket();
      status("local-review-status","Cannot import this packet. Check its schema, size and source digest.",true);
    }finally{setBusy(false);}
  });
  $("local-review-confirm").addEventListener("change",()=>{clearLocalResult();updateLocalControls();});
  $("validate-local-review").addEventListener("click",async()=>{
    if(state.busy||$("validate-local-review").disabled)return;
    clearLocalResult();setBusy(true);status("local-review-status","Checking experimental review availability…");
    try{
      const response=await Sheet2TonicAccess.request(apiURL("/local-review-status"),{cache:"no-store",signal:AbortSignal.timeout(8000)});
      if(!response.ok)throw new Error("Local review is unavailable on this backend.");
      const info=await response.json();
      if(!packetExact(info,["version","state","max_review_bytes"])||info.version!==1||
         info.state!=="enabled"||info.max_review_bytes!==2*1024*1024)throw new Error("Experimental local review is disabled or incompatible.");
      const l=localReview.packet.layout;
      const measures=localReview.rows.map(r=>({draft:r.draft,reviewed_notation:r.input.value.trim(),
        source_reviewed:true,all_regions_and_omissions_resolved:true}));
      if(measures.some(r=>/[\r\n]/.test(r.reviewed_notation)))throw new Error("Enter one complete measure in each field.");
      const payload={...l,layout_reviewed:true,measures};
      if(new TextEncoder().encode(JSON.stringify(payload)).length>info.max_review_bytes)throw new Error("Reviewed notation exceeds the validation limit.");
      status("local-review-status","Validating confirmed notation without AI…");
      const result=await api("/validate-local-review",payload);
      if(!packetExact(result,["version","basis","candidate"])||result.version!==1||result.basis!=="caller_reviewed_local_notation")
        throw new Error("Invalid local review response.");
      const candidate=validateImported(result.candidate,Object.fromEntries(l.voice_names.map(v=>[v,v])));
      if(candidate.key_signature!==l.key_signature||candidate.time_signature!==l.time_signature||
         candidate.pickup_duration!=null||candidate.closing_duration!=null||requestHasContextMarkers(candidate)||requestHasTupletMarkers(candidate) || requestHasLyricMarkers(candidate)||
         candidate.voices.some(v=>v.measures.length!==l.expected_measures))throw new Error("Validated layout does not match the packet.");
      localReview.candidate=candidate;
      $("local-review-events").textContent=candidate.voices.map(v=>cap(v.name)+":\n"+v.measures.join("\n")).join("\n\n");
      $("local-review-result").hidden=false;
      status("local-review-status","Review validated. Replace editor explicitly; no staff score was generated.");
    }catch(error){clearLocalResult();status("local-review-status",error.message,true);}
    finally{setBusy(false);}
  });
  $("apply-local-review").addEventListener("click",()=>{
    if(state.busy||!localReview.candidate)return;
    useRequest({...localReview.candidate,title:$("score-title").value.trim()});
    clearLocalPacket();$("local-review-file").value="";
    status("local-review-status","Reviewed events copied into the editor. Engrave explicitly.");
    status("editor-status","Reviewed local events copied to editor.");
    updateControls();
  });

  const planner=Sheet2TonicPlanner;
  typedPlanner=planner.mount($("typed-plan"),$("typed-plan-status"),{
    eligible:()=>true,busy:()=>state.busy,buildSource:()=>({kind:"tonic_text",notation:buildRequest()})});
  xmlPlanner=planner.mount($("xml-plan"),$("xml-plan-status"),{
    eligible:()=>Boolean($("import-file").files[0] && /\.(xml|musicxml)$/i.test($("import-file").files[0].name) &&
      planner.fileSupported($("import-file").files[0]) && (!state.importParts.length || importMapping())),
    busy:()=>state.busy,buildSource:()=>planner.staffFileSource($("import-file").files[0],importMapping()||{})});
  scanPlanner=planner.mount($("scan-plan"),$("scan-plan-status"),{
    eligible:()=>Boolean(state.pdfFile||state.imageFile),busy:()=>state.busy,
    buildSource:()=>({kind:"tonic_scan",format:state.pdfFile?"pdf":state.imageFile.type==="image/png"?"png":"jpeg"})});
  updateVoices(); updateControls();
})();
