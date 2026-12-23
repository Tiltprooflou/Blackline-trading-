{
const { $, esc, api, top } = BL;
let d = null, busy = false, aloud = false;
try { aloud = localStorage.getItem('onyx-aloud') === '1'; } catch {}
const synth = window.speechSynthesis;
const say = (t = '', bad = false) => { $('stat').textContent = t; $('stat').className = 'ostat' + (bad ? ' dn' : ''); };

// A small, safe subset of Markdown: everything is escaped first.
function md(src) {
  const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>');
  return src.split(/(```[\s\S]*?(?:```|$))/).map((part) => {
    if (part.startsWith('```')) return `<pre>${esc(part.replace(/^```[^\n]*\n?/, '').replace(/```$/, ''))}</pre>`;
    let html = '', list = '', para = [];
    const endP = () => { if (para.length) html += `<p>${para.join('<br>')}</p>`; para = []; };
    const endL = () => { if (list) html += `</${list}>`; list = ''; };
    for (const line of part.split('\n')) {
      const li = line.match(/^\s*(?:([-*•])|(\d+)[.)])\s+(.*)/), h = line.match(/^#{1,6}\s+(.*)/);
      if (li) {
        const kind = li[1] ? 'ul' : 'ol';
        endP();
        if (list !== kind) { endL(); list = kind; html += kind === 'ol' ? `<ol start="${li[2]}">` : '<ul>'; }
        html += `<li>${inline(li[3])}</li>`;
      } else if (h) { endP(); endL(); html += `<p><b>${inline(h[1])}</b></p>`; }
      else if (!line.trim()) endP();
      else { endL(); para.push(inline(line)); }
    }
    endP(); endL();
    return html;
  }).join('');
}

const atEnd = () => { const l = $('log'); return l.scrollHeight - l.scrollTop - l.clientHeight < 80; };
const toEnd = () => { $('log').scrollTop = $('log').scrollHeight; };
function bubble(role, text) {
  const el = document.createElement('div');
  el.className = role === 'user' ? 'me' : 'ox';
  if (role === 'user') el.textContent = text; else el.innerHTML = md(text);
  $('log').append(el);
  return el;
}

function panels() {
  const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const del = (what, id) => `<button class="x" type="button" data-del="${what}" data-id="${id}">Delete</button>`;
  const due = (t) => (t.due ? ` <span class="${!t.done && t.due < today ? 'late' : 'mute'}">${new Date(t.due + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>` : '');
  const none = (t) => `<li class="mute">${t}</li>`;
  $('tasks').innerHTML = d.tasks.map((t) => `<li class="${t.done ? 'done' : ''}"><input type="checkbox" id="t${t.id}" data-task="${t.id}"${t.done ? ' checked' : ''}><label for="t${t.id}">${esc(t.title)}${due(t)}</label>${del('task', t.id)}</li>`).join('') || none('Say “add a task” to start your list.');
  $('notes').innerHTML = d.notes.map((n) => `<li><details><summary>${esc(n.title)}</summary><p>${esc(n.body)}</p></details>${del('note', n.id)}</li>`).join('') || none('Say “take a note” and it lands here.');
  $('memory').innerHTML = d.memory.map((n) => `<li><span>${esc(n.body)}</span>${del('note', n.id)}</li>`).join('') || none('Say “remember that…” and Onyx keeps it.');
}
function log() {
  $('log').innerHTML = '';
  d.messages.forEach((m) => bubble(m.role, m.text));
  if (!d.messages.length) {
    $('log').innerHTML = `<div class="hello"><p>${esc(d.user.handle)}, what are we working on?</p>${['What mistakes keep costing me money?', 'How are my funded accounts doing?', 'Help me plan my day'].map((q) => `<button class="x" type="button" data-q="${q}">${q}</button>`).join('')}</div>`;
  }
  toEnd();
}
async function load(all) {
  const r = await api('/api/onyx');
  if (!r.messages) {
    if (d) return say(r.msg || 'Could not refresh.', true);
    const me = await api('/api/me');
    top(me.user, '/onyx');
    $('main').className = 'band'; $('main').hidden = false;
    $('main').innerHTML = `<div class="wrap gate"><h1>Onyx is private</h1><p>${r.needLogin ? 'Log in with the owner’s account to continue.' : esc(r.msg || 'Could not load Onyx.')}</p>${r.needLogin ? '<a class="btn solid" href="/login">Log in</a>' : ''}</div>`;
    return;
  }
  d = r;
  if (all) {
    top(d.user, '/onyx');
    $('main').hidden = false;
    $('setup').hidden = !d.missing.length;
    $('setup').textContent = d.missing.length ? `Onyx can’t answer yet. Set ${d.missing.join(' and ')} on the server, then restart it.` : '';
    log();
  }
  panels();
}

function speak(text) {
  if (!aloud || !synth) return;
  synth.cancel();
  const plain = text.replace(/```[\s\S]*?```/g, ' ').replace(/^\s*(?:[-*•]|#{1,6})\s+/gm, '').replace(/[*`]/g, '');
  // Short pieces: some browsers cut off long speech.
  for (const s of plain.match(/[^.!?\n]+[.!?]*(?:\d[^.!?\n]*[.!?]*)*\n?/g) || []) if (s.trim()) synth.speak(new SpeechSynthesisUtterance(s.trim()));
}

async function ask(text) {
  text = text.trim();
  if (!text || busy) return;
  busy = true; $('send').disabled = true;
  synth?.cancel();
  $('log').querySelector('.hello')?.remove();
  const mine = bubble('user', text), el = bubble('assistant', '');
  $('text').value = ''; grow(); toEnd(); say('Thinking…');
  let reply = '', err = null, done = false;
  try {
    const r = await fetch('/api/onyx/chat', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    if (!r.ok) err = (await r.json().catch(() => ({}))).msg || 'Server error.';
    else {
      const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done: end } = await rd.read();
        if (end) break;
        buf += value;
        const lines = buf.split('\n'); buf = lines.pop();
        const stick = atEnd();
        for (const line of lines) {
          const m = JSON.parse(line);
          if (m.k === 'text') { reply += m.d; say(); }
          if (m.k === 'reset') reply = m.text;
          if (m.k === 'step') say(m.d + '…');
          if (m.k === 'error') err = m.msg;
          if (m.k === 'done') done = true;
        }
        el.innerHTML = md(reply);
        if (stick) toEnd();
      }
    }
  } catch { err = 'The connection dropped.'; }
  if (!done) err ||= 'The answer was cut off.';
  busy = false; $('send').disabled = false;
  if (err) {
    // Nothing was saved to the conversation, so hand the message back.
    mine.remove(); el.remove();
    if (!$('text').value) $('text').value = text;
    grow(); say(err, true);
  } else { say(); speak(reply); }
  load(false);
}

const grow = () => { const t = $('text'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
$('text').addEventListener('input', grow);
$('text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask($('text').value); } });
$('ask').addEventListener('submit', (e) => { e.preventDefault(); ask($('text').value); });
$('log').addEventListener('click', (e) => { const q = e.target.closest('[data-q]'); if (q) ask(q.dataset.q); });

// Talk: the browser turns speech into text, then it is sent like a typed message.
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!Rec) $('mic').hidden = true;
else {
  let rec = null;
  $('mic').onclick = () => {
    if (rec) return rec.stop();
    if (busy) return;
    synth?.cancel();
    let heard = '', bad = '';
    rec = new Rec();
    rec.lang = navigator.language || 'en-US'; rec.interimResults = true;
    rec.onresult = (e) => { heard = [...e.results].map((x) => x[0].transcript).join(''); $('text').value = heard; grow(); };
    rec.onerror = (e) => { bad = e.error === 'not-allowed' ? 'Allow the microphone in your browser to talk to Onyx.' : e.error === 'no-speech' ? 'I didn’t hear anything.' : 'Voice input isn’t working in this browser right now.'; };
    rec.onend = () => { rec = null; $('mic').setAttribute('aria-pressed', 'false'); $('mic').textContent = 'Talk'; if (bad) say(bad, true); else { say(); ask(heard); } };
    rec.start();
    $('mic').setAttribute('aria-pressed', 'true'); $('mic').textContent = 'Stop'; say('Listening…');
  };
}
if (!synth) $('speak').hidden = true;
$('speak').setAttribute('aria-pressed', aloud);
$('speak').onclick = () => {
  aloud = !aloud; if (!aloud) synth.cancel();
  $('speak').setAttribute('aria-pressed', aloud);
  try { localStorage.setItem('onyx-aloud', aloud ? '1' : '0'); } catch {}
};

// Deleting takes a second click to confirm.
const sure = (b) => {
  if (b.dataset.sure) return true;
  const t = b.textContent; b.dataset.sure = '1'; b.textContent = 'Sure?';
  setTimeout(() => { delete b.dataset.sure; b.textContent = t; }, 3000);
  return false;
};
$('clear').onclick = async () => {
  if (busy || !sure($('clear'))) return;
  const r = await api('/api/onyx/delete', { what: 'chat' });
  if (r.ok) await load(true);
  say(r.msg, !r.ok);
};
document.querySelector('.panels').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-del]');
  if (!b || !sure(b)) return;
  const r = await api('/api/onyx/delete', { what: b.dataset.del, id: +b.dataset.id });
  say(r.msg, !r.ok); load(false);
});
document.querySelector('.panels').addEventListener('change', async (e) => {
  const id = e.target.dataset.task;
  if (!id) return;
  const r = await api(`/api/onyx/task/${id}`, { done: e.target.checked });
  if (!r.ok) say(r.msg, true);
  load(false);
});
load(true);
}
