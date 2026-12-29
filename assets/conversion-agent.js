/* Advisory-only client for the version 1 local planning contract. */
(function(root) {
  "use strict";
  const MAX_BYTES = 2 * 1024 * 1024 + 64 * 1024;
  const instructions = Object.freeze({
    exact_tonic_to_staff: "Syntax accepted. Review explicit events, then engrave the staff score if correct.",
    exact_staff_to_tonic: "Syntax accepted. Use the exact MusicXML import workspace, confirm voice assignments and review the events.",
    inspect_musicxml_mapping: "Exact conversion needs review. Inspect vocal lines and supported notation; correct the source if needed.",
    staff_omr_review: "Use the staff conversion workflow and compare the resulting draft against the original.",
    prepare_tonic_pdf_page: "Prepare one PDF page or region, then review its complete source before transcribing.",
    manual_tonic_image_review: "Review the image and transcribe the supplied source. Image recognition is a separate opt-in action.",
    manual_review: "Review the source and correct unsupported or incomplete notation before conversion."
  });
  const exact = (x, keys) => x && typeof x === "object" && !Array.isArray(x) &&
    Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
  const count = (v,max) => Number.isInteger(v) && v>=1 && v<=max;
  const invalid = () => new Error("Incompatible conversion plan.");
  const scanFormat = name => {
    const extension = name?.split(".").pop().toLowerCase();
    return extension === "jpg" ? "jpeg" : ["pdf","png","jpeg"].includes(extension) ? extension : null;
  };
  function fileSupported(file) {
    return file && file.size > 0 && (scanFormat(file.name) || (/\.(xml|musicxml)$/i.test(file.name) && file.size<=2*1024*1024));
  }
  async function staffFileSource(file, mapping = {}) {
    if (!fileSupported(file)) throw invalid();
    const format = scanFormat(file.name);
    if (format) return {kind:"staff_scan",format};
    const xml = new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
    return {kind:"musicxml",notation:{musicxml_text:xml,part_voices:mapping}};
  }
  function planMessage(source,value) {
    const kind=source.kind, scan=kind==="staff_scan"||kind==="tonic_scan";
    if(!["tonic_text","musicxml","staff_scan","tonic_scan"].includes(kind) || (scan&&!["pdf","png","jpeg"].includes(source.format))) throw invalid();
    const format=scan?source.format:kind==="musicxml"?"musicxml":"structured_tonic";
    const target=kind==="staff_scan"||kind==="musicxml"?"tonic":"staff";
    if(!exact(value,["version","source_kind","input_format","target","assessment","next_action","review_required","decision_source","provider_calls"]) ||
        value.version!==1||value.source_kind!==kind||value.input_format!==format||value.target!==target||
        value.review_required!==true||value.decision_source!=="local_policy"||value.provider_calls!==0||
        !exact(value.assessment,["state","voices","measures"])) throw invalid();
    const a=value.assessment;
    let primary, detail;
    if(scan && a.state==="not_inspected" && a.voices===null && a.measures===null) {
      primary=kind==="staff_scan"?"staff_omr_review":format==="pdf"?"prepare_tonic_pdf_page":"manual_tonic_image_review";
      detail="Source type only — file contents were not inspected. ";
    } else if(!scan && a.state==="syntax_valid" && count(a.voices,4) && count(a.measures,64)) {
      if(kind==="tonic_text" && (a.voices!==source.notation.voices.length || source.notation.voices.some(v=>v.measures.length!==a.measures))) throw invalid();
      primary=kind==="musicxml"?"exact_staff_to_tonic":"exact_tonic_to_staff";
      detail=a.voices+" voice(s), "+a.measures+" measure(s) per voice. ";
    } else if(kind==="musicxml" && a.state==="musicxml_review_needed" && count(a.voices,4) && a.measures===null) {
      primary="inspect_musicxml_mapping"; detail=a.voices+" encoded vocal line(s). ";
    } else if(!scan && a.state==="invalid_or_unsupported" && a.voices===null && a.measures===null) {
      primary="manual_review"; detail="";
    } else throw invalid();
    // Local policy chooses the primary action exactly. Clients cannot act on arbitrary provider output.
    if(value.next_action!==primary) throw invalid();
    return detail+instructions[primary]+" Advisory only — source review required; no OpenAI call.";
  }
  async function request(source, signal) {
    const body=JSON.stringify({version:1,allow_openai:false,source});
    if(new TextEncoder().encode(body).length>MAX_BYTES) throw invalid();
    const response=await root.Sheet2TonicAccess.request(
      new URL("/api/v1/conversion-agent/plan",root.SHEET2TONIC_API_ORIGIN).href,
      {method:"POST",headers:{"Content-Type":"application/json"},body,signal,cache:"no-store"});
    if(!response.ok) throw invalid();
    return planMessage(source,await response.json());
  }
  function mount(button, output, {eligible, busy, buildSource}) {
    let active=null;
    function sync() {
      button.hidden=!eligible();
      output.hidden=button.hidden;
      button.disabled=button.hidden||busy()||active!==null;
    }
    function invalidate() {
      if(active){active.abort();active=null;}
      output.textContent="";
      sync();
    }
    button.addEventListener("click",async()=>{
      if(button.disabled||!eligible()||busy()||active)return;
      const controller=new AbortController();active=controller;sync();
      output.textContent="Checking the local conversion plan…";
      const timer=setTimeout(()=>controller.abort(),30000);
      try {
        const source=await buildSource();
        if(active!==controller||controller.signal.aborted)return;
        const message=await request(source,controller.signal);
        if(active===controller&&!controller.signal.aborted)output.textContent=message;
      } catch(error) {
        if(active===controller)output.textContent=error?.name==="AccessError"?error.message:
          "Conversion planning unavailable or input invalid. You can continue using the existing review tools.";
      } finally {
        clearTimeout(timer);
        if(active===controller) {
          if(controller.signal.aborted)output.textContent="Conversion planning timed out. You can continue using the existing review tools.";
          active=null;sync();
        }
      }
    });
    sync();
    return {sync,invalidate};
  }
  const api={scanFormat,fileSupported,staffFileSource,planMessage,request,mount};
  if(typeof module==="object"&&module.exports)module.exports=api;
  else root.Sheet2TonicPlanner=api;
})(typeof window==="object"?window:globalThis);
