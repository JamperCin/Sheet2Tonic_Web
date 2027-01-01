// Browser-only playback of written MusicXML events. Never infer missing SATB roles.
const rehearsal = (() => {
  const byId = id => document.getElementById(id);
  const editor = byId("musicxml-editor");
  const play = byId("play-score-btn");
  const stopButton = byId("stop-score-btn");
  const all = byId("piano-all");
  const speed = byId("piano-speed");
  const tracks = byId("piano-tracks");
  const status = byId("playback-status");
  const text = (node, selector) => node.querySelector(selector)?.textContent.trim();
  let score, session;

  function readScore(xml) {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    const root = doc.documentElement;
    if (doc.querySelector("parsererror") || root.localName !== "score-partwise")
      throw new Error("Check the MusicXML. Piano playback needs a partwise score.");
    const names = new Map([...root.querySelectorAll("score-part")].map(p => [p.id, text(p,"part-name")]));
    const tempo = Number(root.querySelector("sound[tempo]")?.getAttribute("tempo") ||
      text(root,"metronome per-minute") || 96);
    const parts = [...root.children].filter(node => node.localName === "part");
    const events = [], lines = [], lengths = [];
    for (const [index, part] of parts.entries()) {
      const partLines = new Map();
      let divisions = 1;
      const bars = [...part.children].filter(node => node.localName === "measure");
      for (const [bar, measure] of bars.entries()) {
        // All offsets are in quarters, including when divisions change mid-score.
        let cursor = 0, prior = 0;
        for (const node of measure.children) {
          const tag = node.localName;
          if (tag === "attributes") {
            divisions = Number(text(node,"divisions") || divisions);
            if (!Number.isFinite(divisions) || divisions <= 0) throw new Error("Invalid MusicXML divisions.");
            continue;
          }
          if (!["backup","forward","note"].includes(tag) || node.querySelector("grace")) continue;
          const duration = Number(text(node,"duration")) / divisions;
          if (!Number.isFinite(duration) || duration <= 0) throw new Error("Check note durations before rehearsing.");
          if (tag === "backup") {
            cursor = Math.max(0, cursor - duration);
            continue;
          }
          const chord = node.querySelector("chord");
          const offset = chord ? prior : cursor;
          if (!chord) { prior = cursor; cursor += duration; }
          lengths[bar] = Math.max(lengths[bar] || 0, offset + duration);
          const pitch = node.querySelector("pitch");
          if (!pitch) continue;
          const step = {C:0,D:2,E:4,F:5,G:7,A:9,B:11}[text(pitch,"step")];
          const midi = 12 * (Number(text(pitch,"octave")) + 1) + step + Number(text(pitch,"alter") || 0);
          if (!Number.isFinite(midi) || midi < 0 || midi > 127) throw new Error("Check pitches before rehearsing.");
          const staff = text(node,"staff") || "1", voice = text(node,"voice") || "1";
          const key = JSON.stringify([staff,voice]);
          if (!partLines.has(key)) {
            const line = {staff, voice, part:index+1, name:names.get(part.id) || "Part " + (index+1)};
            partLines.set(key, line);
            lines.push(line);
          }
          events.push({bar, offset, duration, midi, line:partLines.get(key),
            tieIn:!!node.querySelector('tie[type="stop"], tied[type="stop"]'),
            tieOut:!!node.querySelector('tie[type="start"], tied[type="start"]')});
        }
      }
      for (const line of partLines.values()) {
        line.label = partLines.size === 1 ? line.name :
          line.name + " · staff " + line.staff + " / voice " + line.voice;
      }
    }
    const labels = lines.map(line => line.label);
    for (const line of lines) {
      if (labels.indexOf(line.label) !== labels.lastIndexOf(line.label)) line.label += " (" + line.part + ")";
    }
    // Retain silent measures and every other part's timing even when soloing.
    let end = 0;
    const starts = Array.from(lengths, length => { const start = end; end += length || 0; return start; });
    for (const event of events) event.start = starts[event.bar] + event.offset;
    const sustained = new Map(), notes = [];
    for (const event of events.sort((a,b) => a.start - b.start)) {
      const key = JSON.stringify([event.line.part,event.line.staff,event.line.voice,event.midi]);
      const earlier = sustained.get(key);
      let note = event;
      if (event.tieIn && earlier && Math.abs(earlier.start + earlier.duration - event.start) < 1e-6) {
        earlier.duration += event.duration;
        note = earlier;
      } else notes.push(note);
      if (event.tieOut) sustained.set(key, note);
      else sustained.delete(key);
    }
    return {lines, notes, end, tempo:Number.isFinite(tempo) && tempo > 0 ? tempo : 96};
  }

  function controls() {
    const active = score?.lines.filter(line => line.box.checked) || [];
    play.disabled = !!session || !active.length;
    stopButton.disabled = !session;
    speed.disabled = !!session;
    all.disabled = !score?.lines.length;
    status.classList.remove("error");
    if (!score) { status.textContent = ""; return; }
    if (!active.length) { status.textContent = "Select at least one part."; return; }
    status.textContent = (session ? "Playing" : "Ready") + " · " +
      (active.length === 1 ? active[0].label : active.length + " parts") + " · " +
      Math.round(score.tempo * Number(speed.value)) + " BPM";
  }

  function mix(only) {
    for (const line of score.lines) {
      if (only) line.box.checked = only === line || only === all;
      if (session) session.gains.get(line).gain.setTargetAtTime(line.box.checked ? 1 : 0, session.audio.currentTime, 0.01);
    }
    if (!score.lines.some(line => line.box.checked)) stop();
    controls();
  }

  function stop() {
    if (!session) return;
    const {audio, timer} = session;
    session = null;
    clearInterval(timer);
    audio.close().catch(() => {});
    controls();
  }

  function refresh() {
    stop();
    tracks.replaceChildren();
    score = null;
    controls();
    if (!editor.value.trim()) return;
    try {
      score = readScore(editor.value.trim());
    } catch (error) {
      status.textContent = error.message;
      status.classList.add("error");
      return;
    }
    for (const line of score.lines) {
      const item = document.createElement("div");
      item.className = "piano-track";
      const label = document.createElement("label");
      line.box = document.createElement("input");
      line.box.type = "checkbox";
      line.box.checked = true;
      line.box.onchange = () => mix();
      label.append(line.box, line.label);
      const solo = document.createElement("button");
      solo.type = "button";
      solo.textContent = "Solo";
      solo.setAttribute("aria-label", "Solo " + line.label);
      solo.onclick = () => mix(line);
      item.append(label, solo);
      tracks.append(item);
    }
    controls();
    if (!score.lines.length) status.textContent = "No pitched notes found.";
  }

  function schedulePiano(audio, wave, destination, midi, start, duration) {
    const oscillator = audio.createOscillator(), envelope = audio.createGain();
    oscillator.setPeriodicWave(wave);
    oscillator.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    const end = start + duration;
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(0.15, start + Math.min(0.005, duration/3));
    envelope.gain.exponentialRampToValueAtTime(0.15 * Math.exp(-Math.min(duration,8)), end);
    envelope.gain.exponentialRampToValueAtTime(0.0001, end + 0.09);
    oscillator.connect(envelope).connect(destination);
    oscillator.start(start);
    oscillator.stop(end + 0.1);
  }

  async function start() {
    if (session || play.disabled) return;
    const audio = new (window.AudioContext || window.webkitAudioContext)();
    const run = session = {audio, gains:new Map()};
    const master = audio.createDynamicsCompressor();
    master.connect(audio.destination);
    for (const line of score.lines) {
      const gain = audio.createGain();
      gain.gain.value = line.box.checked ? 1 : 0;
      gain.connect(master);
      run.gains.set(line, gain);
    }
    controls();
    await audio.resume();
    if (session !== run) return;
    const unit = 60 / (score.tempo * Number(speed.value));
    const origin = audio.currentTime + 0.08;
    const wave = audio.createPeriodicWave(new Float32Array(8),
      new Float32Array([0,1,0.52,0.24,0.12,0.08,0.035,0.018]));
    let next = 0;
    // Schedule a small window so long scores can be stopped without queuing every oscillator.
    function tick() {
      if (session !== run) return;
      while (next < score.notes.length) {
        const note = score.notes[next];
        const at = origin + note.start * unit;
        if (at > audio.currentTime + 0.4) break;
        next++;
        const onset = Math.max(at, audio.currentTime);
        const remaining = at + note.duration * unit - onset;
        if (remaining > 0) schedulePiano(audio, wave, run.gains.get(note.line), note.midi, onset, remaining);
      }
      if (audio.currentTime >= origin + score.end * unit + 0.12) {
        stop();
        status.textContent = "Playback finished.";
      }
    }
    run.timer = setInterval(tick, 80);
    tick();
  }

  play.onclick = () => start().catch(() => {
    stop();
    status.textContent = "Piano playback unavailable. Check your browser’s audio settings.";
    status.classList.add("error");
  });
  stopButton.onclick = stop;
  all.onclick = () => mix(all);
  speed.onchange = controls;
  window.addEventListener("pagehide", stop);
  return {refresh, stop, readScore};
})();
