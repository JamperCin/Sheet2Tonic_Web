(() => {
  const el = id => document.getElementById("lyric-" + id);
  const dialog = el("dialog"), bar = el("bar"), slots = el("slots");
  const message = text => { el("message").textContent = text; };
  let source, xml, measures, preview, request;
  let history = null;

  function replaceScore(value) {
    musicxmlEditor.value = value;
    musicxmlEditor.dispatchEvent(new Event("input", {bubbles:true}));
    dialog.close();
    renderSheetMusicPreview(value);
  }

  el("undo").onclick = () => {
    if (history && history.after === musicxmlEditor.value) {
      replaceScore(history.before);
      history = null;
    }
  };

  async function loadBar() {
    request?.abort();
    const task = request = new AbortController();
    preview = null;
    el("detail").hidden = true;
    message("Preparing the crop locally…");
    const data = new FormData();
    data.append("file", fileInput.files[0]);
    data.append("xml", source);
    data.append("index", bar.value);
    try {
      const res = await Sheet2TonicAccess.request(API_BASE + "/lyrics/preview", {method:"POST", body:data, signal:task.signal});
      const result = await res.json();
      if (!res.ok) throw new Error(result.detail);
      if (task !== request) return;
      preview = result;
      el("image").src = "data:image/png;base64," + result.image;
      slots.replaceChildren();
      result.slots.forEach((item, i) => {
        const label = document.createElement("label");
        label.textContent = "Note " + (i+1);
        const input = document.createElement("input");
        input.maxLength = 40;
        input.value = item.text;
        input.placeholder = "Blank";
        input.title = "Original: " + (item.text || "blank");
        label.append(input);
        slots.append(label);
      });
      el("suggest").disabled = false;
      el("detail").hidden = false;
      message("Local preview. Check the measure before sending or editing.");
    } catch (e) {
      if (!task.signal.aborted) message(e.message);
    }
  }

  el("open").onclick = () => {
    source = musicxmlEditor.value;
    xml = new DOMParser().parseFromString(source, "application/xml");
    measures = Array.from(xml.querySelector("part")?.querySelectorAll("measure") || []);
    bar.replaceChildren();
    const hints = xml.querySelector('miscellaneous-field[name="sheet2tonic-uncertain-lyrics"]');
    const flagged = new Set((hints?.textContent || "").split(/\s+/).filter(Boolean).map(Number)
      .filter(i => Number.isInteger(i) && i >= 0 && i < measures.length));
    measures.forEach((m, i) => {
      const name = m.getAttribute("number") || "Pickup";
      bar.add(new Option(name + (flagged.has(i) ? " · Check" : ""), i));
    });
    if (flagged.size) bar.value = String([...flagged][0]);
    el("flagged").textContent = flagged.size ?
      "OCR readings differed in measures " + [...flagged].map(i => measures[i].getAttribute("number")).join(", ") + "." : "";
    el("undo").hidden = !history || history.after !== source || history.file !== fileInput.files[0];
    dialog.showModal();
    if (measures.length) loadBar();
    else { el("detail").hidden = true; message("Check the MusicXML first."); }
  };
  bar.onchange = loadBar;
  dialog.onclose = () => { request?.abort(); preview = null; el("image").removeAttribute("src"); };
  el("suggest").onclick = async () => {
    const task = request;
    el("suggest").disabled = true;
    message("Checking this crop. Closing stops waiting but may not prevent billing.");
    try {
      const res = await Sheet2TonicAccess.request(API_BASE + "/lyrics/suggest", {
        method:"POST", signal:task.signal, headers:{"Content-Type":"application/json"},
        body:JSON.stringify({consent:true, image:preview.image, positions:preview.slots.map(s => s.x)})
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.detail);
      if (task.signal.aborted) return;
      let count = 0;
      result.syllables.forEach((word,i) => {
        const label = slots.children[i], input = label.querySelector("input");
        if (!word || word === input.value) return;
        const use = document.createElement("button");
        use.type = "button";
        use.textContent = "Use “" + word + "”";
        use.onclick = () => { input.value = word; use.remove(); };
        label.append(use);
        count++;
      });
      message(count ? "Choose suggestions to use, then apply edits." : "No additional suggestions. Check the crop manually.");
    } catch (e) {
      if (!task.signal.aborted) message(e.message);
    }
  };
  el("apply").onclick = () => {
    if (!preview || musicxmlEditor.value !== source) return message("Reopen review to load the current score.");
    const notes = measures[Number(bar.value)].querySelectorAll("note");
    const edits = preview.slots.map((s,i) => ({...s, value:slots.children[i].querySelector("input").value.trim()}))
      .filter(s => s.value !== s.text);
    if (!edits.length) return message("No edits to apply.");
    if (edits.some(s => /\s/.test(s.value) || !notes[s.note])) return message("Use one syllable per note.");
    for (const edit of edits) {
      const node = notes[edit.note];
      let lyric = node.querySelector("lyric");
      if (!edit.value) { lyric?.remove(); continue; }
      if (!lyric) {
        lyric = xml.createElement("lyric");
        lyric.setAttribute("number", "1");
        node.insertBefore(lyric, node.querySelector("play,listen"));
      }
      let text = lyric.querySelector("text");
      if (!text) { text = xml.createElement("text"); lyric.append(text); }
      text.textContent = edit.value;
    }
    history = {before:source, after:new XMLSerializer().serializeToString(xml), file:fileInput.files[0]};
    replaceScore(history.after);
  };
})();
