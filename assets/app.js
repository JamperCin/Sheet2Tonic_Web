const form = document.getElementById("convert-form");
const fileInput = document.getElementById("file-input");
const dropzone = document.getElementById("dropzone");
const fileName = document.getElementById("file-name");
const statusBox = document.getElementById("status");
const progressPanel = document.getElementById("progress-panel");
const progressStep = document.getElementById("progress-step");
const progressPercent = document.getElementById("progress-percent");
const progressFill = document.getElementById("progress-fill");
const progressLog = document.getElementById("progress-log");
const musicxmlCard = document.getElementById("musicxml-card");
const workspaceSummary = document.getElementById("workspace-summary");
const openWorkspaceBtn = document.getElementById("open-workspace-btn");
const appLayout = document.querySelector(".layout");
const workspaceScreen = document.getElementById("workspace-screen");
const workspaceClose = document.getElementById("workspace-close");
const scorePreviewCard = document.getElementById("score-preview-card");
const scorePreviewStatus = document.getElementById("score-preview-status");
const playbackStatus = document.getElementById("playback-status");
const scorePreviewShell = document.getElementById("score-preview-shell");
const scorePreview = document.getElementById("score-preview");
const renderScoreBtn = document.getElementById("render-score-btn");
const playScoreBtn = document.getElementById("play-score-btn");
const stopScoreBtn = document.getElementById("stop-score-btn");
const musicxmlEditor = document.getElementById("musicxml-editor");
const processXmlBtn = document.getElementById("process-xml-btn");
const processXmlMusic21Btn = document.getElementById("process-xml-music21-btn");
const processXmlSimpleBtn = document.getElementById("process-xml-simple-btn");
const resetXmlBtn = document.getElementById("reset-xml-btn");
const resultCard = document.getElementById("result-card");
const detectedKeySignature = document.getElementById("detected-key-signature");
const keySignature = document.getElementById("key-signature");
const analysisRouteLabel = document.getElementById("analysis-route-label");
const targetKeyInput = document.getElementById("target-key");
const tonicSummary = document.getElementById("tonic-summary");
const openTonicWorkspaceBtn = document.getElementById("open-tonic-workspace-btn");
const downloadBtn = document.getElementById("download-btn");
const downloadDocxBtn = document.getElementById("download-docx-btn");
const downloadOverlayBtn = document.getElementById("download-overlay-btn");
const convertBtn = document.getElementById("convert-btn");
const tonicScreen = document.getElementById("tonic-screen");
const tonicClose = document.getElementById("tonic-close");
const tonicBackToConverterBtn = document.getElementById("tonic-back-to-converter-btn");
const tonicLayoutStatus = document.getElementById("tonic-layout-status");
const tonicLayoutGrid = document.getElementById("tonic-layout-grid");
const tonicTitleInput = document.getElementById("tonic-title-input");
const tonicSubtitleInput = document.getElementById("tonic-subtitle-input");
const tonicComposerInput = document.getElementById("tonic-composer-input");
const tonicKeyLabelInput = document.getElementById("tonic-key-label-input");
const tonicTimeSignatureInput = document.getElementById("tonic-time-signature-input");
const tonicTitleFontSizeInput = document.getElementById("tonic-title-font-size-input");
const tonicSubtitleFontSizeInput = document.getElementById("tonic-subtitle-font-size-input");
const tonicMetaFontSizeInput = document.getElementById("tonic-meta-font-size-input");
const tonicFontSizeInput = document.getElementById("tonic-font-size-input");
const tonicLyricFontSizeInput = document.getElementById("tonic-lyric-font-size-input");
const tonicCopyrightInput = document.getElementById("tonic-copyright-input");
const tonicCopyrightFontSizeInput = document.getElementById("tonic-copyright-font-size-input");

const POLL_INTERVAL_MS = 1500;
const API_BASE = window.SHEET2TONIC_API_ORIGIN + "/api/v1";
const xmlExt = new Set(["xml", "musicxml", "mxl"]);
let latestResult = null;
let latestFilename = "conversion";
let activeJobId = null;
let progressHistory = [];
let originalMusicXmlText = "";
let originalChecks = null;
let renderedMusicXmlText = "";
let scorePreviewRenderer = null;
let playbackContext = null;
let playbackGain = null;
let playbackOscillators = [];
let playbackTimeoutId = null;
let currentTonicLayout = [];
let currentTonicRenderOptions = {
  title: "",
  subtitle: "",
  composer: "",
  key_signature_label: "",
  time_signature: "",
  title_font_size: 20,
  subtitle_font_size: 12,
  meta_font_size: 11,
  tonic_font_size: 14,
  lyric_font_size: 12,
  copyright_text: "",
  copyright_font_size: 10,
};

function setStatus(message, type = "") {
  statusBox.textContent = message;
  statusBox.classList.remove("success", "error");
  if (type) {
    statusBox.classList.add(type);
  }
}

function setScorePreviewStatus(message, type = "") {
  scorePreviewStatus.textContent = message;
  scorePreviewStatus.classList.remove("success", "error");
  if (type) {
    scorePreviewStatus.classList.add(type);
  }
}

function setPlaybackStatus(message, type = "") {
  playbackStatus.textContent = message;
  playbackStatus.classList.remove("success", "error");
  if (type) {
    playbackStatus.classList.add(type);
  }
}

function updatePlaybackControls(isPlaying) {
  playScoreBtn.disabled = isPlaying || !musicxmlEditor.value.trim();
  stopScoreBtn.disabled = !isPlaying;
}

function extensionFromName(name) {
  const parts = name.toLowerCase().split(".");
  return parts.length > 1 ? parts.pop() : "";
}

function isXmlFile(name) {
  return xmlExt.has(extensionFromName(name));
}

function isPdfFile(name) {
  return extensionFromName(name) === "pdf";
}

function compactKeyLabel(value) {
  return value.replace(" major", " maj").replace(" minor", " min");
}

function formatAnalysisRoute(value) {
  if (value === "music21") {
    return "music21";
  }
  if (value === "simple_music21") {
    return "simple music21";
  }
  return "hybrid";
}

function openWorkspaceModal() {
  document.getElementById("lyric-open").hidden = !isPdfFile(latestFilename) ||
    !["127.0.0.1", "localhost"].includes(new URL(API_BASE).hostname);
  appLayout.classList.add("hidden");
  workspaceScreen.classList.remove("hidden");
}

function closeWorkspaceModal() {
  workspaceScreen.classList.add("hidden");
  appLayout.classList.remove("hidden");
  stopScorePlayback(true);
}

function midiToFrequency(midi) {
  return 440 * (2 ** ((midi - 69) / 12));
}

function xmlPitchToMidi(noteEl) {
  const pitchEl = noteEl.getElementsByTagName("pitch")[0];
  if (!pitchEl) {
    return null;
  }
  const step = pitchEl.getElementsByTagName("step")[0]?.textContent?.trim();
  const octave = Number.parseInt(pitchEl.getElementsByTagName("octave")[0]?.textContent ?? "", 10);
  const alter = Number.parseInt(pitchEl.getElementsByTagName("alter")[0]?.textContent ?? "0", 10);
  const semitoneByStep = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  if (!step || Number.isNaN(octave) || !(step in semitoneByStep)) {
    return null;
  }
  return ((octave + 1) * 12) + semitoneByStep[step] + alter;
}

function detectPlaybackTempo(root) {
  const soundEl = root.querySelector("direction sound[tempo], sound[tempo]");
  if (soundEl) {
    const tempo = Number.parseFloat(soundEl.getAttribute("tempo") || "");
    if (Number.isFinite(tempo) && tempo > 0) {
      return tempo;
    }
  }

  const perMinuteEl = root.querySelector("direction metronome per-minute, metronome per-minute");
  if (perMinuteEl) {
    const tempo = Number.parseFloat(perMinuteEl.textContent || "");
    if (Number.isFinite(tempo) && tempo > 0) {
      return tempo;
    }
  }

  return 96;
}

function collectPlaybackEvents(xmlText) {
  const parsed = new DOMParser().parseFromString(xmlText, "application/xml");
  const parserError = parsed.querySelector("parsererror");
  if (parserError) {
    throw new Error("MusicXML is not valid enough for playback.");
  }

  const root = parsed.documentElement;
  const tempo = detectPlaybackTempo(root);
  const secondsPerQuarter = 60 / tempo;
  const parts = Array.from(root.children).filter((node) => node.tagName === "part");
  const events = [];

  for (const part of parts) {
    let divisions = 1;
    let currentUnits = 0;
    let lastNoteStart = 0;

    for (const measure of Array.from(part.children).filter((node) => node.tagName === "measure")) {
      for (const child of Array.from(measure.children)) {
        if (child.tagName === "attributes") {
          const divisionsEl = child.getElementsByTagName("divisions")[0];
          if (divisionsEl) {
            const parsedDivisions = Number.parseFloat(divisionsEl.textContent || "");
            if (Number.isFinite(parsedDivisions) && parsedDivisions > 0) {
              divisions = parsedDivisions;
            }
          }
          continue;
        }

        if (child.tagName === "backup") {
          const duration = Number.parseFloat(child.getElementsByTagName("duration")[0]?.textContent || "0");
          currentUnits = Math.max(0, currentUnits - duration);
          continue;
        }

        if (child.tagName === "forward") {
          const duration = Number.parseFloat(child.getElementsByTagName("duration")[0]?.textContent || "0");
          currentUnits += duration;
          continue;
        }

        if (child.tagName !== "note") {
          continue;
        }

        const durationUnits = Number.parseFloat(child.getElementsByTagName("duration")[0]?.textContent || "0");
        const isChord = child.getElementsByTagName("chord").length > 0;
        const startUnits = isChord ? lastNoteStart : currentUnits;
        if (!isChord) {
          currentUnits += durationUnits;
        }
        lastNoteStart = startUnits;

        if (child.getElementsByTagName("rest").length > 0) {
          continue;
        }

        const midi = xmlPitchToMidi(child);
        if (!Number.isFinite(midi)) {
          continue;
        }

        const startSeconds = (startUnits / Math.max(divisions, 1)) * secondsPerQuarter;
        const durationSeconds = Math.max((durationUnits / Math.max(divisions, 1)) * secondsPerQuarter, 0.12);
        events.push({
          startSeconds,
          durationSeconds,
          frequency: midiToFrequency(midi),
        });
      }
    }
  }

  return events.sort((left, right) => left.startSeconds - right.startSeconds);
}

async function stopScorePlayback(silent = false) {
  if (playbackTimeoutId) {
    window.clearTimeout(playbackTimeoutId);
    playbackTimeoutId = null;
  }

  for (const oscillator of playbackOscillators) {
    try {
      oscillator.stop();
    } catch {}
    try {
      oscillator.disconnect();
    } catch {}
  }
  playbackOscillators = [];

  if (playbackGain) {
    try {
      playbackGain.disconnect();
    } catch {}
    playbackGain = null;
  }

  if (playbackContext) {
    try {
      await playbackContext.close();
    } catch {}
    playbackContext = null;
  }

  updatePlaybackControls(false);
  if (!silent) {
    setPlaybackStatus("Playback stopped.");
  }
}

async function playScoreFromXml(xmlText) {
  const trimmedXml = xmlText.trim();
  if (!trimmedXml) {
    setPlaybackStatus("MusicXML is empty.", "error");
    return;
  }

  await stopScorePlayback(true);

  const events = collectPlaybackEvents(trimmedXml);
  if (!events.length) {
    setPlaybackStatus("No playable notes were found in the current MusicXML.", "error");
    return;
  }

  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    setPlaybackStatus("This browser does not support Web Audio playback.", "error");
    return;
  }

  playbackContext = new AudioContextClass();
  await playbackContext.resume();

  playbackGain = playbackContext.createGain();
  playbackGain.gain.value = 0.1;
  playbackGain.connect(playbackContext.destination);

  const startAt = playbackContext.currentTime + 0.08;
  let finalEnd = startAt;

  for (const event of events) {
    const oscillator = playbackContext.createOscillator();
    const noteGain = playbackContext.createGain();
    const noteStart = startAt + event.startSeconds;
    const noteEnd = noteStart + event.durationSeconds;

    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(event.frequency, noteStart);

    noteGain.gain.setValueAtTime(0.0001, noteStart);
    noteGain.gain.linearRampToValueAtTime(0.24, noteStart + 0.02);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, noteEnd + 0.03);

    oscillator.connect(noteGain);
    noteGain.connect(playbackGain);
    oscillator.start(noteStart);
    oscillator.stop(noteEnd + 0.05);

    playbackOscillators.push(oscillator);
    finalEnd = Math.max(finalEnd, noteEnd + 0.05);
  }

  updatePlaybackControls(true);
  setPlaybackStatus("Playing rendered score preview...", "success");
  playbackTimeoutId = window.setTimeout(() => {
    stopScorePlayback(true);
    setPlaybackStatus("Playback finished.", "success");
  }, Math.max(0, (finalEnd - playbackContext.currentTime) * 1000));
}



function setKeyDropdownValue(value) {
  const availableValues = Array.from(targetKeyInput.options).map((option) => option.value);
  const normalizedValue = value && availableValues.includes(value) ? value : "";
  targetKeyInput.value = normalizedValue;
}

function expandCompactKeyLabel(value) {
  return value.replace(" maj", " major").replace(" min", " minor");
}

function filenameStem(name) {
  return name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name;
}

function defaultKeySignatureLabel(value) {
  if (!value) {
    return "";
  }
  const [tonic, mode] = value.split(" ");
  return mode === "minor" ? `doh is ${tonic} minor` : `doh is ${tonic}`;
}

function detectTimeSignatureFromMusicXml(xmlText) {
  if (!xmlText.trim()) {
    return "";
  }
  try {
    const parsed = new DOMParser().parseFromString(xmlText, "application/xml");
    const beats = parsed.querySelector("attributes > time > beats")?.textContent?.trim();
    const beatType = parsed.querySelector("attributes > time > beat-type")?.textContent?.trim();
    return beats && beatType ? `${beats}/${beatType}` : "";
  } catch {
    return "";
  }
}

function detectComposerFromMusicXml(xmlText) {
  if (!xmlText.trim()) {
    return "";
  }
  try {
    const parsed = new DOMParser().parseFromString(xmlText, "application/xml");
    const composer =
      parsed.querySelector("identification > creator[type='composer']")?.textContent?.trim()
      || parsed.querySelector("identification > creator")?.textContent?.trim()
      || "";
    return composer;
  } catch {
    return "";
  }
}

function normalizeTonicLineText(value) {
  const cleaned = (value || "").trim();
  if (!cleaned) {
    return "";
  }

  const tokens = [];
  let current = "";
  const separatorChars = new Set([":", "-", ".", "*", "|"]);

  for (const char of cleaned) {
    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    if (separatorChars.has(char)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      tokens.push(char);
      continue;
    }
    current += char;
  }

  if (current) {
    tokens.push(current);
  }
  return tokens.join(" ");
}

function deriveTonicRenderOptions(result) {
  return {
    title: filenameStem(latestFilename || "Untitled score"),
    subtitle: "",
    composer: detectComposerFromMusicXml(musicxmlEditor.value.trim() || result?.musicxml_text || ""),
    key_signature_label: defaultKeySignatureLabel(result?.key_signature || ""),
    time_signature: detectTimeSignatureFromMusicXml(musicxmlEditor.value.trim() || result?.musicxml_text || ""),
    title_font_size: 20,
    subtitle_font_size: 12,
    meta_font_size: 11,
    tonic_font_size: 14,
    lyric_font_size: 12,
    copyright_text: "",
    copyright_font_size: 10,
  };
}

function cloneMeasureLayout(layout) {
  return (layout || []).map((measure) => ({
    number: measure.number || "",
    soprano: normalizeTonicLineText(measure.soprano || ""),
    alto: normalizeTonicLineText(measure.alto || ""),
    tenor: normalizeTonicLineText(measure.tenor || ""),
    bass: normalizeTonicLineText(measure.bass || ""),
    lyrics: measure.lyrics || "",
  }));
}

function syncTonicSettingsInputs() {
  tonicTitleInput.value = currentTonicRenderOptions.title || "";
  tonicSubtitleInput.value = currentTonicRenderOptions.subtitle || "";
  tonicComposerInput.value = currentTonicRenderOptions.composer || "";
  tonicKeyLabelInput.value = currentTonicRenderOptions.key_signature_label || "";
  tonicTimeSignatureInput.value = currentTonicRenderOptions.time_signature || "";
  tonicTitleFontSizeInput.value = String(currentTonicRenderOptions.title_font_size || 20);
  tonicSubtitleFontSizeInput.value = String(currentTonicRenderOptions.subtitle_font_size || 12);
  tonicMetaFontSizeInput.value = String(currentTonicRenderOptions.meta_font_size || 11);
  tonicFontSizeInput.value = String(currentTonicRenderOptions.tonic_font_size || 14);
  tonicLyricFontSizeInput.value = String(currentTonicRenderOptions.lyric_font_size || 12);
  tonicCopyrightInput.value = currentTonicRenderOptions.copyright_text || "";
  tonicCopyrightFontSizeInput.value = String(currentTonicRenderOptions.copyright_font_size || 10);
}

function syncTonicSettingsState() {
  currentTonicRenderOptions = {
    title: tonicTitleInput.value.trim(),
    subtitle: tonicSubtitleInput.value.trim(),
    composer: tonicComposerInput.value.trim(),
    key_signature_label: tonicKeyLabelInput.value.trim(),
    time_signature: tonicTimeSignatureInput.value.trim(),
    title_font_size: Number.parseFloat(tonicTitleFontSizeInput.value || "20") || 20,
    subtitle_font_size: Number.parseFloat(tonicSubtitleFontSizeInput.value || "12") || 12,
    meta_font_size: Number.parseFloat(tonicMetaFontSizeInput.value || "11") || 11,
    tonic_font_size: Number.parseFloat(tonicFontSizeInput.value || "14") || 14,
    lyric_font_size: Number.parseFloat(tonicLyricFontSizeInput.value || "12") || 12,
    copyright_text: tonicCopyrightInput.value.trim(),
    copyright_font_size: Number.parseFloat(tonicCopyrightFontSizeInput.value || "10") || 10,
  };
}

function groupMeasureLayoutByMusicXml(measureLayout, musicxmlText) {
  if (!measureLayout.length) {
    return [];
  }

  if (!musicxmlText.trim()) {
    return [measureLayout];
  }

  try {
    const parsed = new DOMParser().parseFromString(musicxmlText, "application/xml");
    const parserError = parsed.querySelector("parsererror");
    if (parserError) {
      return [measureLayout];
    }

    const measures = Array.from(parsed.querySelectorAll("part > measure"));
    if (measures.length !== measureLayout.length) {
      return [measureLayout];
    }

    const rows = [];
    let currentRow = [];
    measures.forEach((measureEl, index) => {
      const printEl = Array.from(measureEl.children).find((child) => child.tagName === "print");
      const startsNewRow =
        index === 0 ||
        (printEl && (printEl.getAttribute("new-system") === "yes" || printEl.getAttribute("new-page") === "yes"));
      if (startsNewRow && currentRow.length) {
        rows.push(currentRow);
        currentRow = [];
      }
      currentRow.push({ ...measureLayout[index], _index: index });
    });
    if (currentRow.length) {
      rows.push(currentRow);
    }
    return rows.length ? rows : [measureLayout];
  } catch {
    return [measureLayout];
  }
}

function openTonicWorkspace() {
  stopScorePlayback(true);
  appLayout.classList.add("hidden");
  workspaceScreen.classList.add("hidden");
  tonicScreen.classList.remove("hidden");
}

function closeTonicWorkspace() {
  tonicScreen.classList.add("hidden");
}

function backToXmlWorkspace() {
  closeTonicWorkspace();
  appLayout.classList.add("hidden");
  workspaceScreen.classList.remove("hidden");
}

function backToConverter() {
  closeTonicWorkspace();
  closeWorkspaceModal();
}

let layoutVersion = 0;
let cachedLayout = null;

async function renderTonicLayoutWorkspace() {
  const version = ++layoutVersion;
  let plan;
  if (choirMode.checked && currentTonicLayout.length) {
    const {tonic_font_size, lyric_font_size} = currentTonicRenderOptions;
    const body = JSON.stringify({
      key_signature: latestResult?.key_signature || "", solfa_text:"",
      measure_layout: currentTonicLayout, render_options:{tonic_font_size, lyric_font_size}
    });
    try {
      if (cachedLayout?.body === body) plan = cachedLayout.plan;
      else {
        const res = await Sheet2TonicAccess.request(API_BASE+"/choir-layout", {
          method:"POST", headers:{"Content-Type":"application/json"}, body,
          signal:AbortSignal.timeout(10000)
        });
        if (!res.ok) throw Error();
        plan = await res.json();
        if (version !== layoutVersion) return;
        cachedLayout = {body, plan};
      }
    } catch {
      if (version !== layoutVersion) return;
    }
    document.getElementById("choir-count-label").textContent = plan
      ? "Automatic layout · "+plan.count+" numbered measures per full row, based on notes and lyrics."
      : "Automatic preview unavailable. Export will calculate the layout.";
  }
  const active = tonicLayoutGrid.contains(document.activeElement) ? document.activeElement : null;
  tonicLayoutGrid.innerHTML = "";
  if (!currentTonicLayout.length) {
    tonicLayoutStatus.textContent = "No tonic layout is available yet. Process MusicXML first.";
    openTonicWorkspaceBtn.disabled = true;
    return;
  }

  const concerns = new Map();
  for (const warning of latestResult?.score_checks?.warnings || []) {
    const match = /^Bar (.+?) — (.+)$/.exec(warning);
    if (match) concerns.set(match[1],match[2]);
  }
  if (latestResult?.musicxml_text?.includes("sheet2tonic-uncertain-lyrics")) {
    const xml = new DOMParser().parseFromString(latestResult.musicxml_text,"application/xml");
    const measures = xml.querySelector("part")?.querySelectorAll("measure");
    const hints = xml.querySelector('miscellaneous-field[name="sheet2tonic-uncertain-lyrics"]');
    for (const index of hints?.textContent.trim().split(/\s+/) || []) {
      const number = measures?.[index]?.getAttribute("number");
      if (number) concerns.set(number,[concerns.get(number),"check scanned lyrics"].filter(Boolean).join(", "));
    }
  }
  const choir = Boolean(plan);
  const indexed = currentTonicLayout.map((cell, _index) => ({ ...cell, _index }));
  const rows = choir ? plan.rows.map(({start,widths}) =>
    widths.map((units,i)=>({...indexed[start+i],units}))) : groupMeasureLayoutByMusicXml(indexed, musicxmlEditor.value.trim() || latestResult?.musicxml_text || "");
  const fixedColumns = Math.max(...rows.map(row => row.length), 1);
  const pages = [];
  for (let index = 0; index < rows.length;) {
    const capacity = choir ? (index === 0 ? 7 : 8) : 4;
    pages.push(rows.slice(index, index + capacity));
    index += capacity;
  }
  tonicLayoutStatus.textContent = `Editable tonic layout ready. ${currentTonicLayout.length} measure${currentTonicLayout.length === 1 ? "" : "s"} arranged across ${rows.length} row${rows.length === 1 ? "" : "s"}.`;
  if (latestResult?.score_checks?.warnings?.length) {
    tonicLayoutStatus.textContent += " " + latestResult.score_checks.warnings.length + " checks need review. See the score workspace.";
  }
  if (latestResult?.lyric_review) tonicLayoutStatus.textContent += " " + latestResult.lyric_review;
  openTonicWorkspaceBtn.disabled = false;

  pages.forEach((pageRows, pageIndex) => {
    const page = document.createElement("section");
    page.className = choir ? "tonic-page choir-page" : "tonic-page";

    const header = document.createElement("header");
    header.className = "tonic-page-header";

    const title = document.createElement("div");
    title.className = "tonic-page-title";
    title.textContent = currentTonicRenderOptions.title || filenameStem(latestFilename || "Untitled score");
    title.style.fontSize = `${currentTonicRenderOptions.title_font_size}px`;
    header.appendChild(title);

    if (currentTonicRenderOptions.subtitle) {
      const subtitle = document.createElement("div");
      subtitle.className = "tonic-page-subtitle";
      subtitle.textContent = currentTonicRenderOptions.subtitle;
      subtitle.style.fontSize = `${currentTonicRenderOptions.subtitle_font_size}px`;
      header.appendChild(subtitle);
    }

    const meta = document.createElement("div");
    meta.className = "tonic-page-meta";
    meta.style.fontSize = `${currentTonicRenderOptions.meta_font_size}px`;

    const leftMeta = document.createElement("div");
    leftMeta.className = "tonic-page-meta-left";
    leftMeta.textContent = [currentTonicRenderOptions.key_signature_label, currentTonicRenderOptions.time_signature].filter(Boolean).join("   ");
    meta.appendChild(leftMeta);

    const rightMeta = document.createElement("div");
    rightMeta.className = "tonic-page-meta-right";
    rightMeta.textContent = currentTonicRenderOptions.composer || "";
    meta.appendChild(rightMeta);
    header.appendChild(meta);
    if (pageIndex === 0) page.appendChild(header);

    const body = document.createElement("div");
    body.className = "tonic-page-body";

    pageRows.forEach((rowMeasures) => {
      const row = document.createElement("section");
      row.className = "tonic-row";
      const columns = choir ? rowMeasures.length : fixedColumns;
      row.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
      if (choir) {
        const units = rowMeasures.reduce((sum, cell) => sum + cell.units, 0);
        row.style.width = `${Math.min(100, units * 100 / 520)}%`;
        row.style.gridTemplateColumns = rowMeasures.map(cell => `minmax(0, ${cell.units}fr)`).join(" ");
        if (rowMeasures.at(-1)._index === indexed.length - 1) row.classList.add("final-system");
      }

      for (let columnIndex = 0; columnIndex < columns; columnIndex += 1) {
        const measure = rowMeasures[columnIndex];
        const cell = document.createElement("article");
        cell.className = "tonic-cell";

        if (!measure) {
          cell.classList.add("tonic-cell-empty");
          row.appendChild(cell);
          continue;
        }

        const number = document.createElement("div");
        number.className = "tonic-cell-number";
        number.textContent = measure.number;
        if (concerns.has(String(measure.number))) {
          cell.classList.add("needs-review");
          cell.title = concerns.get(String(measure.number));
          number.setAttribute("aria-label","Bar "+measure.number+" · "+cell.title);
        }
        cell.appendChild(number);

        const lines = [
          ["soprano", "Soprano tonic"],
          ["alto", "Alto tonic"],
          ["lyrics", "Lyrics"],
          ["tenor", "Tenor tonic"],
          ["bass", "Bass tonic"],
        ];

        lines.forEach(([field, placeholder]) => {
          const input = document.createElement("input");
          input.type = "text";
          input.className = `tonic-line-input${field === "lyrics" ? " tonic-line-input-lyrics" : ""}`;
          input.placeholder = choir ? "" : placeholder;
          input.setAttribute("aria-label", `${placeholder}, ${measure.number ? "measure " + measure.number : "pickup"}`);
          input.value = measure[field] || "";
          input.style.fontSize = `${field === "lyrics" ? currentTonicRenderOptions.lyric_font_size : currentTonicRenderOptions.tonic_font_size}px`;
          input.dataset.measureIndex = String(measure._index);
          input.dataset.field = field;
          cell.appendChild(input);
        });

        row.appendChild(cell);
      }

      body.appendChild(row);
    });

    page.appendChild(body);

    const footer = document.createElement("footer");
    footer.className = "tonic-page-footer";

    const copyright = document.createElement("div");
    copyright.className = "tonic-page-footer-center";
    copyright.textContent = currentTonicRenderOptions.copyright_text || "";
    copyright.style.fontSize = `${currentTonicRenderOptions.copyright_font_size}px`;
    footer.appendChild(copyright);

    page.appendChild(footer);
    tonicLayoutGrid.appendChild(page);
  });
  if (active?.dataset.field) {
    const input = tonicLayoutGrid.querySelector('[data-measure-index="'+active.dataset.measureIndex+'"][data-field="'+active.dataset.field+'"]');
    input?.focus({preventScroll:true});
    input?.setSelectionRange(active.selectionStart,active.selectionEnd);
  }
}

function solfaTextFromLayout(layout) {
  const measureText = layout
    .map((measure) => {
      const primary = measure.soprano || measure.alto || measure.tenor || measure.bass || "";
      return primary.trim();
    })
    .filter(Boolean);
  return measureText.length ? `| ${measureText.join(" | ")} |` : "(empty)";
}

const autoLyrics=document.getElementById("automatic-lyrics");
const autoStatus=document.getElementById("automatic-status");
const skipReview=document.getElementById("skip-review");
const localReview=["127.0.0.1","localhost"].includes(new URL(API_BASE).hostname);
const staffPlanner=Sheet2TonicPlanner.mount(document.getElementById("staff-plan"),document.getElementById("staff-plan-status"),{
  eligible:()=>Boolean(Sheet2TonicPlanner.fileSupported(fileInput.files[0])),
  busy:()=>convertBtn.disabled,
  buildSource:()=>Sheet2TonicPlanner.staffFileSource(fileInput.files[0])
});
function setSelectedFile(file) {
  staffPlanner.invalidate();
  autoLyrics.checked=false;
  document.getElementById("allow-ai").checked=false;
  document.getElementById("automatic-option").hidden=!localReview||!file||!isPdfFile(file.name);
  if (!file) {
    document.querySelector("#options").hidden = true;
    dropzone.querySelector("span").textContent = "Choose a score";
    return;
  }
  document.querySelector("#options").hidden = false;
  dropzone.querySelector("span").textContent = "Change score";
  fileName.textContent = file.name;
  latestFilename = file.name;
  targetKeyInput.value = "";
}

const choirMode = document.getElementById("compact-choir");
const extraVerses = document.getElementById("extra-verses");
function choirExportOptions() {
  return {
    ...currentTonicRenderOptions,
    compact_choir: choirMode.checked,
    stanza_lyrics: choirMode.checked ? extraVerses.value.trim().split(/\n\s*\n/).filter(Boolean) : [],
  };
}

choirMode.addEventListener("change", () => {
  document.getElementById("choir-count-label").hidden = !choirMode.checked;
  document.getElementById("choir-verses").hidden = !choirMode.checked;
  renderTonicLayoutWorkspace();
});

const pickupAfter = document.getElementById("pickup-after");
const relativeLower = document.getElementById("relative-lower");

function showScoreChecks(report) {
  const section = document.getElementById("score-checks");
  section.hidden = !report;
  if (!report) return;
  const selected = pickupAfter.value;
  const counts = report.measures ? `${report.timing_passed} of ${report.measures} bars passed timing checks`
    : "Timing unavailable";
  document.getElementById("check-summary").textContent = counts +
    (report.opening_pickup ? " · Possible opening pickup" : "");
  const list = document.getElementById("check-list");
  list.replaceChildren();
  for (const warning of report.warnings) {
    const entry = document.createElement("li");
    entry.textContent = warning;
    list.append(entry);
  }
  document.getElementById("check-detail").hidden = !list.childElementCount;
  pickupAfter.replaceChildren(new Option("Keep in original bar", ""));
  for (const number of report.pickup_candidates) pickupAfter.add(new Option("After bar " + number, number));
  if (report.pickup_candidates.includes(selected)) pickupAfter.value = selected;
  document.getElementById("pickup-setting").hidden = !report.pickup_candidates.length;
}

function resetConversionArtifacts() {
  layoutVersion++;
  cachedLayout=null;
  autoStatus.hidden=true;
  autoStatus.textContent="";
  pickupAfter.replaceChildren();
  relativeLower.checked = false;
  originalChecks = null;
  showScoreChecks(null);
  releaseSourcePreview();
  extraVerses.value = "";
  latestResult = null;
  originalMusicXmlText = "";
  renderedMusicXmlText = "";
  musicxmlEditor.value = "";
  currentTonicLayout = [];
  currentTonicRenderOptions = {
    title: "",
    subtitle: "",
    composer: "",
    key_signature_label: "",
    time_signature: "",
    title_font_size: 20,
    subtitle_font_size: 12,
    meta_font_size: 11,
    tonic_font_size: 14,
    lyric_font_size: 12,
    copyright_text: "",
    copyright_font_size: 10,
  };
  analysisRouteLabel.textContent = "Route: -";
  musicxmlCard.classList.add("hidden");
  resultCard.classList.add("hidden");
  tonicSummary.textContent = "Process MusicXML to open the tonic layout workspace for editing and final export.";
  tonicLayoutGrid.innerHTML = "";
  tonicLayoutStatus.textContent = "Generated tonic layout will appear here after processing MusicXML.";
  syncTonicSettingsInputs();
  openTonicWorkspaceBtn.disabled = true;
  downloadBtn.disabled = true;
  downloadDocxBtn.disabled = true;
  downloadOverlayBtn.disabled = true;
  processXmlBtn.disabled = true;
  processXmlMusic21Btn.disabled = true;
  processXmlSimpleBtn.disabled = true;
  resetXmlBtn.disabled = true;
  renderScoreBtn.disabled = true;
  openWorkspaceBtn.disabled = true;
  updatePlaybackControls(false);
  scorePreview.innerHTML = "";
  setScorePreviewStatus("Sheet preview will appear here after MusicXML extraction.");
  setPlaybackStatus("Playback uses the current MusicXML in the editor.");
  workspaceSummary.textContent = "MusicXML workspace will be ready after extraction.";
  stopScorePlayback(true);
  closeTonicWorkspace();
  closeWorkspaceModal();
}

function resetProgressState() {
  progressHistory = [];
  progressLog.innerHTML = "";
  progressStep.textContent = "Waiting to start.";
  progressPercent.textContent = "0%";
  progressFill.style.width = "0%";
}

function showProgressPanel() {
  progressPanel.classList.remove("hidden");
}

function addProgressLogEntry(message) {
  if (!message || progressHistory[progressHistory.length - 1] === message) {
    return;
  }

  progressHistory.push(message);
  const item = document.createElement("li");
  item.textContent = message;
  progressLog.appendChild(item);
}

function updateProgress(progress, step) {
  progressStep.textContent = step;
  progressPercent.textContent = `${progress}%`;
  progressFill.style.width = `${progress}%`;
  addProgressLogEntry(step);

  const detectedKeyMatch = /^Detected key signature: Key (.+)$/.exec(step);
  if (detectedKeyMatch) {
    setKeyDropdownValue(expandCompactKeyLabel(detectedKeyMatch[1]));
  }
}

function getOsmdConstructor() {
  return window.opensheetmusicdisplay?.OpenSheetMusicDisplay || window.OSMD?.OpenSheetMusicDisplay || null;
}

function ensureScorePreviewRenderer() {
  if (scorePreviewRenderer) {
    return scorePreviewRenderer;
  }

  const OpenSheetMusicDisplay = getOsmdConstructor();
  if (!OpenSheetMusicDisplay) {
    throw new Error("Sheet music preview library is not available.");
  }

  scorePreviewRenderer = new OpenSheetMusicDisplay(scorePreview, {
    autoResize: true,
    backend: "svg",
    drawTitle: false,
    drawingParameters: "compacttight",
    setWantedStemDirectionByXml: true,
  });
  return scorePreviewRenderer;
}

let sourcePreviewUrl = null;
function releaseSourcePreview() {
  if (sourcePreviewUrl) URL.revokeObjectURL(sourcePreviewUrl);
  sourcePreviewUrl = null;
  scorePreview.querySelector("iframe")?.remove();
}

async function renderSheetMusicPreview(xmlText, reason = "preview") {
  releaseSourcePreview();
  const trimmedXml = xmlText.trim();
  if (!trimmedXml) {
    scorePreview.innerHTML = '<p class="score-preview-empty">MusicXML is empty. Add or restore XML, then render the score preview.</p>';
    renderedMusicXmlText = "";
    renderScoreBtn.disabled = true;
    setScorePreviewStatus("MusicXML is empty.", "error");
    return false;
  }

  renderScoreBtn.disabled = true;
  setScorePreviewStatus(reason === "initial" ? "Rendering extracted sheet music..." : "Rendering corrected sheet music...");

  try {
    const renderer = ensureScorePreviewRenderer();
    await renderer.load(trimmedXml);
    renderer.render();
    renderedMusicXmlText = trimmedXml;
    scorePreviewShell.scrollTop = 0;
    workspaceSummary.textContent =
      reason === "initial"
        ? "Extracted MusicXML rendered successfully. Open the review workspace to inspect and correct it."
        : "Rendered score updated from your XML edits. Review it in the workspace, then process to sol-fa.";
    setScorePreviewStatus(
      reason === "initial"
        ? "Rendered sheet music preview is ready."
        : "Sheet music preview updated from your XML edits.",
      "success",
    );
    return true;
  } catch (error) {
    const source = fileInput.files[0];
    if (source && isPdfFile(source.name)) {
      renderedMusicXmlText = "";
      sourcePreviewUrl = URL.createObjectURL(source);
      const frame = document.createElement("iframe");
      frame.title = "Original staff PDF";
      frame.style.cssText = "width:100%;height:70vh;border:0";
      frame.src = sourcePreviewUrl;
      scorePreview.replaceChildren(frame);
      setScorePreviewStatus("Showing the original PDF. The extracted MusicXML could not be rendered.", "error");
      workspaceSummary.textContent = "Compare the original PDF with the XML before generating sol-fa.";
      return false;
    }
    scorePreview.textContent = error.message || "Unable to render sheet music preview from the current MusicXML.";
    setScorePreviewStatus("Rendered preview failed. Fix the MusicXML and try again.", "error");
    workspaceSummary.textContent = "Rendered preview failed. Open the review workspace, fix the MusicXML, and rerender.";
    return false;
  } finally {
    renderScoreBtn.disabled = !musicxmlEditor.value.trim();
  }
}

async function pollJob(jobId, jobToken) {
  if (!/^[0-9a-f]{32}$/.test(jobId) || !/^[A-Za-z0-9_-]{43}$/.test(jobToken)) {
    throw new Error("The conversion service returned an incompatible job credential.");
  }
  const jobUrl = `${API_BASE}/jobs/${jobId}`;
  const start = Date.now();
  while (activeJobId === jobId) {
    const payload = await readJobStatus(
      jobUrl, jobToken,
      start + 240000,
      seconds => setStatus(`Connection interrupted. Checking progress again in ${seconds}s…`)
    );
    if (payload.job_id !== jobId) throw new Error("Unexpected conversion job response.");
    const elapsed = Date.now() - start;

    if (payload.status === "queued" && elapsed > 30000) {
      throw new Error("The worker hasn't started. Try again later or upload MusicXML.");
    }
    setStatus(`${payload.current_step} · ${Math.round(elapsed / 1000)}s elapsed`);
    updateProgress(payload.progress, payload.current_step);

    if (payload.status === "completed") {
      await releaseJobResult(jobUrl, jobToken);
      return payload;
    }

    if (payload.status === "failed") {
      await releaseJobResult(jobUrl, jobToken);
      throw new Error(payload.error || payload.current_step || "Conversion failed.");
    }

    await new Promise((resolve) => window.setTimeout(resolve, elapsed > 15000 ? 3000 : POLL_INTERVAL_MS));
  }

  throw new Error("A newer conversion started before this one finished.");
}

resetProgressState();
resetConversionArtifacts();
document.querySelector("#help").onclick = () => document.querySelector("#guide").showModal();
dropzone.onclick = () => fileInput.click();

fileInput.addEventListener("change", () => {
  setSelectedFile(fileInput.files[0]);
  resetConversionArtifacts();
  setStatus("");
});

targetKeyInput.addEventListener("change", () => {

  if (musicxmlCard.classList.contains("hidden")) {
    return;
  }

  processXmlBtn.disabled = !musicxmlEditor.value.trim();
  const currentKey = targetKeyInput.value.trim();
  if (latestResult && !resultCard.classList.contains("hidden") && currentKey === latestResult.key_signature) {
    downloadBtn.disabled = false;
    downloadDocxBtn.disabled = false;
    downloadOverlayBtn.disabled = !isPdfFile(latestFilename);
    openTonicWorkspaceBtn.disabled = false;
    setStatus("Conversion complete.", "success");
    return;
  }

  downloadBtn.disabled = true;
  downloadDocxBtn.disabled = true;
  downloadOverlayBtn.disabled = true;
  openTonicWorkspaceBtn.disabled = true;
  tonicSummary.textContent = "Key signature changed. Process the MusicXML again to refresh the tonic layout.";
  setStatus("Key signature changed. Process the MusicXML again to refresh the tonic sol-fa transcription.");
});

["dragenter", "dragover"].forEach((eventName) => {
  form.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.add("is-drag");
  });
});

["dragleave", "drop"].forEach((eventName) => {
  form.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.remove("is-drag");
  });
});

form.addEventListener("drop", (event) => {
  const droppedFiles = event.dataTransfer.files;
  if (convertBtn.disabled || !droppedFiles || droppedFiles.length === 0) {
    return;
  }
  fileInput.files = droppedFiles;
  setSelectedFile(droppedFiles[0]);
  resetConversionArtifacts();
  setStatus("");
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const file = fileInput.files[0];
  if (!file) {
    setStatus("Choose a file first.", "error");
    return;
  }

  const data = new FormData();
  data.append("file", file);
  const ai = document.querySelector("#allow-ai");
  const allowLyrics=localReview&&isPdfFile(file.name)&&autoLyrics.checked;
  const allowFull=ai.checked;
  autoLyrics.checked=false;
  autoLyrics.disabled=true;
  data.append("allow_ai", String(ai.checked));
  ai.checked = false;
  ai.disabled = true;
  if (targetKeyInput.value.trim()) {
    data.append("target_key", targetKeyInput.value.trim());
  }

  activeJobId = null;
  resetConversionArtifacts();
  dropzone.disabled = targetKeyInput.disabled = convertBtn.disabled = true;
  staffPlanner.sync();
  showProgressPanel();
  resetProgressState();

  updateProgress(5, "Reading file...");
  setStatus("Uploading file and preparing conversion...");

  try {
    const createResponse = await Sheet2TonicAccess.request(`${API_BASE}/jobs/convert`, {
      method: "POST",
      body: data,
    });

    const createPayload = await createResponse.json();
    if (!createResponse.ok) {
      throw new Error(createPayload.detail || "Conversion failed.");
    }

    activeJobId = createPayload.job_id;
    updateProgress(createPayload.progress, createPayload.current_step);
    const payload = await pollJob(createPayload.job_id, createPayload.job_token);
    const baseline=payload.result;
    const controller=new AbortController();
    skipReview.onclick=()=>controller.abort();
    const timeout=setTimeout(()=>controller.abort(),55000);
    let message="";
    try {
      if(localReview){
        const checked=await automaticReview(file,baseline,allowLyrics,controller.signal,step=>{
          skipReview.hidden=false;
          updateProgress(99,step);
        });
        payload.result=checked.result;
        message=checked.message;
      }
    } catch {
      payload.result=baseline;
      message="Optional lyric check stopped or unavailable. Local draft retained.";
    } finally {
      clearTimeout(timeout);
      skipReview.hidden=true;
      skipReview.onclick=null;
    }
    const checks=payload.result.score_checks;
    const flagged=checks?.warnings?.filter(w=>w.startsWith("Bar ")).map(w=>w.split(" — ")[0].slice(4))||[];
    if(flagged.length) message+=" Check notation in "+(flagged.length===1?"bar ":"bars ")+flagged.join(", ")+".";
    autoStatus.textContent=message.trim();
    autoStatus.hidden=!autoStatus.textContent;
    const review = document.querySelector("#ai-review");
    review.textContent = [payload.result.ai_review, payload.result.lyric_review].filter(Boolean).join(" ");
    review.hidden = !review.textContent;

    detectedKeySignature.textContent = payload.result.detected_key_signature || payload.result.key_signature;
    setKeyDropdownValue(payload.result.key_signature);
    originalChecks = baseline.score_checks;
    showScoreChecks(payload.result.score_checks);
    originalMusicXmlText = baseline.musicxml_text || "";
    musicxmlEditor.value = payload.result.musicxml_text || originalMusicXmlText;
    musicxmlCard.classList.remove("hidden");
    processXmlBtn.disabled = !originalMusicXmlText.trim();
    processXmlMusic21Btn.disabled = !originalMusicXmlText.trim();
    processXmlSimpleBtn.disabled = !originalMusicXmlText.trim();
    resetXmlBtn.disabled = !originalMusicXmlText.trim();
    renderScoreBtn.disabled = !originalMusicXmlText.trim();
    openWorkspaceBtn.disabled = !originalMusicXmlText.trim();
    updatePlaybackControls(false);

    if (musicxmlEditor.value.trim()) {
      await renderSheetMusicPreview(musicxmlEditor.value, "initial");
      openWorkspaceModal();
    }
    if (payload.result.measure_layout?.length) {
      latestResult = payload.result;
      currentTonicLayout = cloneMeasureLayout(latestResult.measure_layout);
      currentTonicRenderOptions = deriveTonicRenderOptions(latestResult);
      syncTonicSettingsInputs();
      await renderTonicLayoutWorkspace();
      keySignature.textContent = latestResult.key_signature;
      analysisRouteLabel.textContent = "Route: "+formatAnalysisRoute(latestResult.analysis_route);
      tonicSummary.textContent = "Editable tonic draft ready. Review flagged bars before export.";
      resultCard.classList.remove("hidden");
      downloadBtn.disabled = downloadDocxBtn.disabled = false;
      downloadOverlayBtn.disabled = !isPdfFile(latestFilename);
      openTonicWorkspace();
      setStatus("Tonic draft generated. Review the marked passages before export.", "success");
    } else {
      setStatus("No usable tonic measures. Check the source score or edit MusicXML.", "error");
    }
  } catch (error) {
    resetConversionArtifacts();
    const advice=!allowFull&&isPdfFile(file.name)&&/recognition|audiveris|oemer|musicxml/i.test(error.message)
      ? " Consider enabling OpenAI score recognition for this PDF and trying again." : "";
    setStatus(error.message+advice, "error");
  } finally {
    autoLyrics.disabled=false;
    activeJobId = null;
    ai.disabled = false;
    progressPanel.classList.add("hidden");
    dropzone.disabled = targetKeyInput.disabled = convertBtn.disabled = false;
    staffPlanner.sync();
  }
});

musicxmlEditor.addEventListener("input", () => {
  if (musicxmlEditor.value === originalMusicXmlText) {
    showScoreChecks(originalChecks);
  } else {
    document.getElementById("check-summary").textContent = "MusicXML edited. Timing will be checked on generation.";
    document.getElementById("check-detail").hidden = true;
  }
  const hasText = musicxmlEditor.value.trim().length > 0;
  processXmlBtn.disabled = !hasText;
  processXmlMusic21Btn.disabled = !hasText;
  processXmlSimpleBtn.disabled = !hasText;
  renderScoreBtn.disabled = !hasText;
  openWorkspaceBtn.disabled = !hasText;
  updatePlaybackControls(false);
  resetXmlBtn.disabled = !originalMusicXmlText.trim();
  if (!hasText) {
    scorePreview.innerHTML = '<p class="score-preview-empty">MusicXML is empty. Add or restore XML, then render the score preview.</p>';
    renderedMusicXmlText = "";
    setScorePreviewStatus("MusicXML is empty.", "error");
    workspaceSummary.textContent = "MusicXML is empty. Restore the extracted XML or paste corrected XML before rendering.";
  } else if (musicxmlEditor.value.trim() !== renderedMusicXmlText) {
    setScorePreviewStatus("MusicXML changed. Render the sheet preview again to verify your edits.");
    workspaceSummary.textContent = "MusicXML changed. Open the review workspace and rerender the score to verify your edits.";
  }
  if (latestResult) {
    downloadBtn.disabled = true;
    downloadDocxBtn.disabled = true;
    downloadOverlayBtn.disabled = true;
    openTonicWorkspaceBtn.disabled = true;
    tonicSummary.textContent = "MusicXML changed after tonic generation. Process the MusicXML again to refresh the tonic layout.";
  }
});

resetXmlBtn.addEventListener("click", () => {
  showScoreChecks(originalChecks);
  musicxmlEditor.value = originalMusicXmlText;
  musicxmlEditor.dispatchEvent(new Event("input"));
  autoStatus.hidden=true;
  processXmlBtn.disabled = !originalMusicXmlText.trim();
  processXmlMusic21Btn.disabled = !originalMusicXmlText.trim();
  processXmlSimpleBtn.disabled = !originalMusicXmlText.trim();
  renderScoreBtn.disabled = !originalMusicXmlText.trim();
  openWorkspaceBtn.disabled = !originalMusicXmlText.trim();
  setStatus("MusicXML preview reset to the extracted version.");
  renderSheetMusicPreview(originalMusicXmlText, "initial");
});

openWorkspaceBtn.addEventListener("click", () => {
  openWorkspaceModal();
});

openTonicWorkspaceBtn.addEventListener("click", () => {
  openTonicWorkspace();
});

workspaceClose.addEventListener("click", closeWorkspaceModal);
tonicClose.addEventListener("click", backToXmlWorkspace);
tonicBackToConverterBtn.addEventListener("click", backToConverter);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !workspaceScreen.classList.contains("hidden")) {
    closeWorkspaceModal();
  } else if (event.key === "Escape" && !tonicScreen.classList.contains("hidden")) {
    backToXmlWorkspace();
  }
});

tonicLayoutGrid.addEventListener("input", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }
  const measureIndex = Number.parseInt(target.dataset.measureIndex || "", 10);
  const field = target.dataset.field;
  if (!Number.isInteger(measureIndex) || !field || !currentTonicLayout[measureIndex]) {
    return;
  }
  layoutVersion++;
  const nextValue = field === "lyrics" ? target.value : normalizeTonicLineText(target.value);
  currentTonicLayout[measureIndex][field] = nextValue;
  if (latestResult) {
    latestResult.measure_layout = cloneMeasureLayout(currentTonicLayout);
    latestResult.solfa_text = solfaTextFromLayout(currentTonicLayout);
  }
  downloadBtn.disabled = false;
  downloadDocxBtn.disabled = false;
  downloadOverlayBtn.disabled = !isPdfFile(latestFilename);
});

tonicLayoutGrid.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.dataset.field !== "lyrics") target.value = normalizeTonicLineText(target.value);
  if (choirMode.checked) renderTonicLayoutWorkspace();
});

[tonicTitleInput, tonicSubtitleInput, tonicComposerInput, tonicKeyLabelInput, tonicTimeSignatureInput, tonicTitleFontSizeInput, tonicSubtitleFontSizeInput, tonicMetaFontSizeInput, tonicFontSizeInput, tonicLyricFontSizeInput, tonicCopyrightInput, tonicCopyrightFontSizeInput].forEach((input) => {
  input.addEventListener("input", () => {
    syncTonicSettingsState();
    renderTonicLayoutWorkspace();
    downloadBtn.disabled = !latestResult;
    downloadDocxBtn.disabled = !latestResult;
  });
});

renderScoreBtn.addEventListener("click", async () => {
  await renderSheetMusicPreview(musicxmlEditor.value, "edited");
});

playScoreBtn.addEventListener("click", async () => {
  try {
    await playScoreFromXml(musicxmlEditor.value);
  } catch (error) {
    setPlaybackStatus(error.message || "Playback failed.", "error");
    updatePlaybackControls(false);
  }
});

stopScoreBtn.addEventListener("click", async () => {
  await stopScorePlayback();
});

async function processMusicXml(analysisRoute) {
  const xmlText = musicxmlEditor.value.trim();
  if (!xmlText) {
    setStatus("MusicXML preview is empty.", "error");
    return;
  }

  processXmlBtn.disabled = true;
  processXmlMusic21Btn.disabled = true;
  processXmlSimpleBtn.disabled = true;
  downloadBtn.disabled = true;
  downloadDocxBtn.disabled = true;
  setStatus(`Processing corrected MusicXML to Sol-fa via ${formatAnalysisRoute(analysisRoute)}...`);

  try {
    const data = new FormData();
    const xmlBlob = new Blob([xmlText], { type: "application/vnd.recordare.musicxml+xml" });
    data.append("file", xmlBlob, "preview.musicxml");
    if (targetKeyInput.value.trim()) {
      data.append("target_key", targetKeyInput.value.trim());
    }
    data.append("analysis_route", analysisRoute);
    data.append("relative_lower", String(relativeLower.checked));
    if (pickupAfter.value) data.append("pickup_after", pickupAfter.value);

    const response = await Sheet2TonicAccess.request(`${API_BASE}/convert-xml`, {
      method: "POST",
      body: data,
    });

    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.detail || "MusicXML processing failed.");
    }

    autoStatus.hidden=true;
    showScoreChecks(payload.score_checks);
    latestResult = payload;
    detectedKeySignature.textContent = payload.detected_key_signature || payload.key_signature;
    keySignature.textContent = payload.key_signature;
    analysisRouteLabel.textContent = `Route: ${formatAnalysisRoute(payload.analysis_route)}`;
    currentTonicLayout = cloneMeasureLayout(payload.measure_layout || []);
    currentTonicRenderOptions = deriveTonicRenderOptions(payload);
    syncTonicSettingsInputs();
    await renderTonicLayoutWorkspace();
    tonicSummary.textContent = "Tonic layout generated. Open the tonic workspace to edit, adjust settings, and export.";
    resultCard.classList.remove("hidden");
    downloadBtn.disabled = false;
    downloadDocxBtn.disabled = false;
    downloadOverlayBtn.disabled = !isPdfFile(latestFilename);
    openTonicWorkspace();
    setStatus(`Sol-fa generated via ${formatAnalysisRoute(payload.analysis_route)}. Edit the tonic layout and export when ready.`, "success");
  } catch (error) {
    latestResult = null;
    currentTonicLayout = [];
    analysisRouteLabel.textContent = "Route: -";
    resultCard.classList.add("hidden");
    tonicLayoutGrid.innerHTML = "";
    tonicSummary.textContent = "Processing failed. Fix the MusicXML or try another route.";
    downloadBtn.disabled = true;
    downloadDocxBtn.disabled = true;
    downloadOverlayBtn.disabled = true;
    setStatus(error.message, "error");
  } finally {
    processXmlBtn.disabled = !musicxmlEditor.value.trim();
    processXmlMusic21Btn.disabled = !musicxmlEditor.value.trim();
    processXmlSimpleBtn.disabled = !musicxmlEditor.value.trim();
  }
}

processXmlBtn.addEventListener("click", async () => {
  await processMusicXml("hybrid");
});

processXmlMusic21Btn.addEventListener("click", async () => {
  await processMusicXml("music21");
});

processXmlSimpleBtn.addEventListener("click", async () => {
  await processMusicXml("simple_music21");
});

downloadBtn.addEventListener("click", async () => {
  if (!latestResult) {
    setStatus("Run a conversion first.", "error");
    return;
  }

  downloadBtn.disabled = true;
  setStatus("Building PDF report ...");

  try {
    const response = await Sheet2TonicAccess.request(`${API_BASE}/export-pdf`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        key_signature: latestResult.key_signature,
        solfa_text: solfaTextFromLayout(currentTonicLayout) || latestResult.solfa_text,
        source_filename: latestFilename,
        measure_layout: currentTonicLayout,
        musicxml_text: musicxmlEditor.value.trim() || latestResult.musicxml_text || "",
        render_options: choirExportOptions(),
      }),
    });

    if (!response.ok) {
      const payload = await response.json();
      throw new Error(payload.detail || "PDF export failed.");
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const stem = filenameStem(latestFilename);
    anchor.href = url;
    anchor.download = `${stem || "conversion"}_solfa.pdf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setStatus("PDF downloaded.", "success");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    downloadBtn.disabled = false;
  }
});

downloadDocxBtn.addEventListener("click", async () => {
  if (!latestResult) {
    setStatus("Run a conversion first.", "error");
    return;
  }
  downloadDocxBtn.disabled = true;
  setStatus("Building editable Word document ...");
  try {
    const response = await Sheet2TonicAccess.request(`${API_BASE}/export-docx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        key_signature: latestResult.key_signature,
        solfa_text: solfaTextFromLayout(currentTonicLayout) || latestResult.solfa_text,
        source_filename: latestFilename,
        measure_layout: currentTonicLayout,
        musicxml_text: musicxmlEditor.value.trim() || latestResult.musicxml_text || "",
        render_options: choirExportOptions(),
      }),
    });
    if (!response.ok) {
      const payload = await response.json();
      throw new Error(payload.detail || "DOCX export failed.");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${filenameStem(latestFilename) || "conversion"}_solfa.docx`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setStatus("Editable DOCX downloaded.", "success");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    downloadDocxBtn.disabled = false;
  }
});

downloadOverlayBtn.addEventListener("click", async () => {
  const file = fileInput.files[0];
  if (!latestResult || !file) {
    setStatus("Run a conversion first.", "error");
    return;
  }
  if (!isPdfFile(file.name)) {
    setStatus("Original-file tonic overlay is currently available for PDF uploads only.", "error");
    return;
  }

  downloadOverlayBtn.disabled = true;
  setStatus("Inscribing tonic directly on the original PDF...");

  try {
    const data = new FormData();
    data.append("file", file);
    data.append("musicxml_text", musicxmlEditor.value.trim());
    data.append("key_signature", latestResult.key_signature);

    const response = await Sheet2TonicAccess.request(`${API_BASE}/export-overlay-pdf`, {
      method: "POST",
      body: data,
    });

    if (!response.ok) {
      const payload = await response.json();
      throw new Error(payload.detail || "Original PDF inscription failed.");
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const stem = filenameStem(latestFilename);
    anchor.href = url;
    anchor.download = `${stem || "conversion"}_inscribed.pdf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setStatus("Original PDF with tonic inscription downloaded.", "success");
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    downloadOverlayBtn.disabled = !latestResult || !isPdfFile(latestFilename);
  }
});

if (location.origin === "http://127.0.0.1:3000" && API_BASE === "http://127.0.0.1:8001/api/v1") {
  const reviewLink = document.createElement("a");
  reviewLink.href = "http://127.0.0.1:8001/review";
  reviewLink.textContent = "Local lyric review";
  reviewLink.target = "_blank";
  reviewLink.rel = "noopener";
  document.querySelector(".panel-input").append(reviewLink);
}

