(() => {
  const sample = document.querySelector("#sample");
  const listen = document.querySelector("#listen");
  const melody = [0,0,4,4,5,5,4,3,3,2,2,1,1,0];
  const pitches = [0,2,4,5,7,9];
  const syllables = ["d","r","m","f","s","l"];
  let drawing = "";
  for (let line = 0; line < 2; line++) {
    drawing += `<g transform="translate(0 ${line*124+37})" fill="#24354e">
      <path d="M8 0H432 M8 10H432 M8 20H432 M8 30H432 M8 40H432 M8 0V40 M250 0V40 M432 0V40" fill="none" stroke="#596477"/>
      <path transform="translate(32 30)" d="M-2 -54 C-24 -32 18 -1 6 21 Q4 29 -6 24 M-2 -54 C21 -29 -30 -19 -14 1 C0 17 19 2 10 -9 C4 -17 -12 -9 -4 1" stroke="currentColor" stroke-width="3" fill="none"/>
      <circle cx="26" cy="51" r="4"/>
      <text x="55" y="18" font-family="Georgia" font-size="24" font-weight="bold">4<tspan x="55" dy="22">4</tspan></text>
      <path stroke="#a57e33" d="M250 65v23"/>
    </g>`;
  }
  melody.forEach((pitch,i) => {
    const beat = i%7;
    const x = 92 + beat*45;
    const y = 37 + Math.floor(i/7)*124;
    const height = 50 - pitch*5;
    drawing += `<g class="tone" transform="translate(${x} ${y})">
      <rect x="-17" y="-10" width="34" height="104" rx="10" fill="#ffbd38" opacity="0"/>
      <g transform="translate(0 ${height})" stroke="#1b2433" stroke-width="2">
        ${pitch===0 ? '<path d="M-11 0H11"/>' : ""}
        <ellipse rx="6" ry="4" transform="rotate(-22)" fill="${beat===6?"white":"#1b2433"}"/>
        <path d="M5 -2v-32"/>
      </g>
      <text y="83" text-anchor="middle" fill="#344968" font-family="Georgia" font-weight="bold" font-size="26">${syllables[pitch]}</text>
      ${beat===6?'<path d="M36 77h16" stroke="#344968" stroke-width="2"/>':""}
    </g>`;
  });
  sample.innerHTML = drawing;
  const highlights = [...sample.querySelectorAll("rect")];
  let audio;
  function stop() {
    audio?.close();
    audio = null;
    highlights.forEach(rect => rect.setAttribute("opacity",0));
    listen.textContent = "▶  Play example";
  }
  listen.onclick = () => {
    if (audio) return stop();
    const context = audio = new AudioContext();
    listen.textContent = "■  Stop example";
    let time = context.currentTime;
    melody.forEach((pitch,i) => {
      const tone = context.createOscillator();
      const envelope = context.createGain();
      const length = i%7 === 6 ? 0.84 : 0.42;
      tone.frequency.value = 261.63 * 2**(pitches[pitch]/12);
      envelope.gain.setValueAtTime(0,time);
      envelope.gain.linearRampToValueAtTime(0.18,time+0.015);
      envelope.gain.exponentialRampToValueAtTime(0.001,time+length);
      tone.connect(envelope).connect(context.destination);
      tone.onended = () => {
        if (context !== audio) return;
        highlights[i].setAttribute("opacity",0);
        if (i+1 === melody.length) stop();
        else highlights[i+1].setAttribute("opacity",0.65);
      };
      tone.start(time);
      time += length;
      tone.stop(time);
    });
    highlights[0].setAttribute("opacity",0.65);
  };
  document.querySelector("#dropzone").addEventListener("click",stop);
  document.querySelector("#convert-form").addEventListener("submit",stop);
})();
