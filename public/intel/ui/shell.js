// The page frame shared by the app at /warroom and the published private page.
const CAMS = [['hall', 'Whole floor'], ['chair', 'Your chair'], ['room', 'War Room'], ['YM', 'YM desk'], ['NQ', 'NQ desk'], ['ES', 'ES desk'], ['GC', 'GC desk'], ['council', 'Council'], ['observatory', 'Observatory'], ['archive', 'Archive'], ['bridge', 'Command bridge']];
export function shell(el, hosted) {
  const H = hosted ? 'claude-header' : 'div';
  el.innerHTML = `<${H} class="bar"><a class="mark" href="#floor">Blackline War Room</a><nav id="nav" aria-label="Views"></nav><span id="clock"></span></${H}>
  <main><section id="floor" aria-label="Trading floor"><div class="hall"><div id="stage"><p class="no3d">The 3D floor needs WebGL, which is off in this browser. The debate, decisions and reports still work.</p></div>
  <details id="cams"><summary class="btn">Camera</summary><div>${CAMS.map(([k, t]) => `<button data-cam="${k}">${t}</button>`).join('')}</div></details>
  <div class="deck"><div id="caption" aria-live="polite" hidden></div><div class="trans"><ol id="rounds"></ol><div class="ctl"><button class="btn main" id="play">Run the War Room</button><button class="btn" id="next" hidden>Next</button><button class="btn" id="skip" hidden>Skip to result</button><button class="btn" id="speed" aria-label="Playback speed">1×</button></div></div></div></div>
  <aside id="panel" aria-label="Transcript and session"></aside></section><div id="page" hidden></div></main>
  <dialog id="dlg" aria-label="Agent file"><button class="btn" id="dx">Close</button><div id="dbody"></div></dialog>`;
}
