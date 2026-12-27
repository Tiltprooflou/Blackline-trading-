// PineLab parser: Pine Script v6 source to AST. Deliberately stricter than
// TradingView on line wrapping and reserved words, so passing here is meaningful.
export class PineError extends Error { constructor(msg, line) { super(`line ${line}: ${msg}`); this.line = line; } }
const RESERVED = new Set('catch class do ellipse in is polygon range return struct text throw try'.split(' '));
const KW = new Set('if else for while switch var varip type enum method and or not true false to by in break continue import export const'.split(' '));
const OPS = ['=>', ':=', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '+', '-', '*', '/', '%', '<', '>', '=', '?', ':', ',', '.', '(', ')', '[', ']'];

export function lex(src) {
  const toks = []; const lines = src.split('\n'); let depth = 0;
  for (let ln = 0; ln < lines.length; ln++) {
    const s = lines[ln]; let i = 0; const N = ln + 1;
    if (s.includes('\t')) throw new PineError('tab character', N);
    const body = s.trim(); if (!body || body.startsWith('//')) continue;
    const ind = s.length - s.trimStart().length;
    if (depth === 0) { if (ind % 4) throw new PineError(`indent of ${ind} is not a multiple of 4`, N); toks.push({ k: 'ind', v: ind / 4, l: N }); }
    i = ind;
    while (i < s.length) {
      const c = s[i];
      if (c === ' ') { i++; continue; }
      if (c === '/' && s[i + 1] === '/') break;
      if (c === '"' || c === "'") {
        let j = i + 1, out = '';
        while (j < s.length && s[j] !== c) { if (s[j] === '\\') { const e = s[j + 1]; out += e === 'n' ? '\n' : e === 't' ? '\t' : e; j += 2; } else out += s[j++]; }
        if (j >= s.length) throw new PineError('unterminated string', N);
        toks.push({ k: 'str', v: out, l: N }); i = j + 1; continue;
      }
      if (c === '#') { const m = /^#([0-9a-fA-F]{8}|[0-9a-fA-F]{6})\b/.exec(s.slice(i)); if (!m) throw new PineError('bad color', N); toks.push({ k: 'col', v: m[0], l: N }); i += m[0].length; continue; }
      let m = /^(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
      if (m && /[\d.]/.test(c) && (c !== '.' || /\d/.test(s[i + 1] || ''))) { toks.push({ k: 'num', v: Number(m[0]), int: !/[.eE]/.test(m[0]), l: N }); i += m[0].length; continue; }
      m = /^[A-Za-z_]\w*/.exec(s.slice(i));
      if (m) { const w = m[0]; toks.push({ k: KW.has(w) ? 'kw' : 'id', v: w, l: N }); i += w.length; continue; }
      const op = OPS.find(o => s.startsWith(o, i)); if (!op) throw new PineError(`unexpected character '${c}'`, N);
      if ('(['.includes(op)) depth++; if (')]'.includes(op)) depth--;
      toks.push({ k: 'op', v: op, l: N }); i += op.length;
    }
    if (depth === 0) toks.push({ k: 'nl', l: N });
  }
  if (depth) throw new PineError('unbalanced brackets', lines.length);
  toks.push({ k: 'ind', v: 0, l: lines.length }, { k: 'eof', l: lines.length });
  return toks;
}

export function parse(src) {
  const T = lex(src); let p = 0;
  const pk = (o = 0) => T[p + o]; const isv = (v, o = 0) => pk(o).v === v && (pk(o).k === 'op' || pk(o).k === 'kw');
  const err = m => { throw new PineError(m + ` (at '${pk().v ?? pk().k}')`, pk().l); };
  const eat = v => isv(v) ? T[p++] : err(`expected '${v}'`);
  const id = () => { if (pk().k !== 'id') err('expected identifier'); if (RESERVED.has(pk().v)) err(`'${pk().v}' is reserved`); return T[p++].v; };
  const nl = () => { if (pk().k !== 'nl') err('expected end of line'); p++; };
  const typeAt = q => { // returns [typeString, nextPos] or null
    if (T[q].k !== 'id') return null; let t = T[q].v; q++;
    while (T[q].v === '.' && T[q + 1].k === 'id') { t += '.' + T[q + 1].v; q += 2; }
    if (T[q].v === '<') { const a = []; q++; for (;;) { const r = typeAt(q); if (!r) return null; a.push(r[0]); q = r[1]; if (T[q].v === ',') { q++; continue; } if (T[q].v === '>') { q++; break; } return null; } t += '<' + a.join(',') + '>'; }
    return [t, q];
  };
  function block(level) {
    const out = [];
    for (;;) { if (pk().k === 'eof') break; if (pk().k !== 'ind') err('internal: expected indent'); if (pk().v < level) break; if (pk().v > level) err('unexpected indent'); if (pk(1).k === 'eof') { p++; break; } p++; out.push(stmt(level)); }
    if (!out.length) err('expected an indented block'); return out;
  }
  const body = level => { nl(); return block(level + 1); };
  function params() {
    eat('('); const ps = [];
    while (!isv(')')) {
      let q = null; if (pk().k === 'id' && ['simple', 'series', 'const', 'input'].includes(pk().v) && pk(1).k === 'id') q = T[p++].v;
      const t = typeAt(p); let ty = null; if (t && T[t[1]].k === 'id') { ty = t[0]; p = t[1]; }
      const n = id(); let d = null; if (isv('=')) { p++; d = expr(0); } ps.push({ q, ty, n, d }); if (isv(',')) p++;
    }
    eat(')'); return ps;
  }
  const isFn = () => { let q = p; if (T[q].k !== 'id' || T[q + 1].v !== '(') return false; let d = 0; for (q++; T[q].k !== 'nl' && T[q].k !== 'eof'; q++) { if (T[q].v === '(' && T[q].k === 'op') d++; if (T[q].v === ')' && T[q].k === 'op') { d--; if (!d) return T[q + 1].v === '=>'; } } return false; };
  function fn(level, method, l) { if (level) err('functions must be global'); const n = id(); const ps = params(); eat('=>'); const b = pk().k === 'nl' ? body(level) : [exprStmt()]; return { k: 'fn', n, ps, b, method, l }; }
  function exprStmt() { const l = pk().l; const e = expr(0); nl(); return { k: 'expr', e, l }; }
  function ifx(level) { const l = pk().l; eat('if'); const c = expr(0); const t = body(level); let e = null; if (pk().k === 'ind' && pk().v === level && pk(1).v === 'else' && pk(1).k === 'kw') { p += 2; e = isv('if') ? [{ k: 'expr', e: ifx(level), l: pk().l }] : body(level); } return { k: 'if', c, th: t, e, l }; }
  function sw(level) { const l = pk().l; eat('switch'); const on = pk().k === 'nl' ? null : expr(0); nl(); const cs = []; while (pk().k === 'ind' && pk().v === level + 1) { p++; const v = isv('=>') ? null : expr(0); eat('=>'); cs.push({ v, b: pk().k === 'nl' ? body(level + 1) : [stmt(level + 1)] }); } return { k: 'switch', on, cs, l }; }
  function forx(level) {
    const l = pk().l; eat('for'); 
    if (isv('[')) { p++; const a = id(); eat(','); const b = id(); eat(']'); eat('in'); const s = expr(0); return { k: 'forin', i: a, n: b, s, b: body(level), l }; }
    const n = id(); if (isv('in')) { p++; const s = expr(0); return { k: 'forin', i: null, n, s, b: body(level), l }; }
    eat('='); const from = expr(0); eat('to'); const to = expr(0); let by = null; if (isv('by')) { p++; by = expr(0); } return { k: 'for', n, from, to, by, b: body(level), l };
  }
  const valueOf = level => isv('if') ? ifx(level) : isv('switch') ? sw(level) : null;
  function stmt(level) {
    const l = pk().l;
    if (isv('type') || isv('enum')) {
      if (level) err('types must be global'); const kind = T[p++].v; const n = id(); nl(); const fs = [];
      while (pk().k === 'ind' && pk().v === 1) { p++; if (kind === 'enum') { const m = id(); let v = m; if (isv('=')) { p++; v = T[p++].v; } nl(); fs.push({ n: m, v }); } else { const t = typeAt(p); if (!t) err('expected field type'); p = t[1]; const f = id(); let d = null; if (isv('=')) { p++; d = expr(0); if (!['num', 'str', 'bool', 'col', 'name', 'mem'].includes(d.k)) err('field default must be a plain literal'); } nl(); fs.push({ n: f, ty: t[0], d }); } }
      return { k: kind, n, fs, l };
    }
    if (isv('method')) { p++; return fn(level, true, l); }
    if (isFn()) return fn(level, false, l);
    if (isv('if')) return { k: 'expr', e: ifx(level), l, st: true };
    if (isv('switch')) return { k: 'expr', e: sw(level), l, st: true };
    if (isv('for')) return forx(level);
    if (isv('while')) { p++; const c = expr(0); return { k: 'while', c, b: body(level), l }; }
    if (isv('break') || isv('continue')) { const k = T[p++].v; nl(); return { k, l }; }
    if (isv('[')) { let q = p + 1; const ns = []; let ok = true; for (;;) { if (T[q].k !== 'id') { ok = false; break; } ns.push(T[q].v); q++; if (T[q].v === ',') { q++; continue; } if (T[q].v === ']') { q++; break; } ok = false; break; } if (ok && T[q].v === '=') { p = q + 1; const e = expr(0); nl(); return { k: 'tuple', ns, e, l }; } }
    let mode = null, q = null; if (isv('var') || isv('varip')) mode = T[p++].v;
    if (isv('const') || (pk().k === 'id' && ['simple', 'series', 'input'].includes(pk().v) && pk(1).k === 'id')) q = T[p++].v;
    const t = typeAt(p);
    if (t && T[t[1]].k === 'id' && T[t[1] + 1].v === '=') { p = t[1]; const n = id(); eat('='); const v = valueOf(level); const e = v || expr(0); if (!v) nl(); return { k: 'decl', mode, q, ty: t[0], n, e, l }; }
    if (pk().k === 'id' && pk(1).v === '=' && pk(1).k === 'op') { const n = id(); eat('='); const v = valueOf(level); const e = v || expr(0); if (!v) nl(); return { k: 'decl', mode, q, ty: null, n, e, l }; }
    if (mode || q) err('expected declaration');
    const lhs = expr(0);
    const op = [':=', '+=', '-=', '*=', '/=', '%='].find(o => isv(o));
    if (op) { p++; const v = op === ':=' ? valueOf(level) : null; const e = v || expr(0); if (!v) nl(); return { k: 'set', lhs, op, e, l }; }
    nl(); return { k: 'expr', e: lhs, l };
  }
  const BP = { or: 1, and: 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 };
  function expr(min) {
    let a = unary();
    for (;;) { const t = pk(); const bp = (t.k === 'op' || t.k === 'kw') ? BP[t.v] : 0; if (!bp || bp < min) break; p++; const b = expr(bp + 1); a = { k: 'bin', op: t.v, a, b, l: t.l }; }
    if (min === 0 && isv('?')) { const l = pk().l; p++; const t = expr(0); eat(':'); const e = expr(0); a = { k: 'tern', c: a, th: t, e, l }; }
    return a;
  }
  function unary() { const t = pk(); if (isv('-') || isv('+') || isv('not')) { p++; const a = unary(); if (t.v === '-' && a.k === 'num') return { ...a, v: -a.v, neg: true }; return { k: 'un', op: t.v, a, l: t.l }; } return postfix(primary()); }
  function args() { eat('('); const as = []; while (!isv(')')) { if (pk().k === 'id' && pk(1).v === '=' && pk(1).k === 'op') { const n = T[p].v; p += 2; as.push({ n, e: expr(0) }); } else as.push({ n: null, e: expr(0) }); if (isv(',')) p++; else if (!isv(')')) err("expected ',' or ')'"); } eat(')'); return as; }
  function postfix(a) {
    for (;;) {
      const l = pk().l;
      if (isv('.')) { p++; if (pk().k !== 'id' && pk().k !== 'kw') err('expected member'); a = { k: 'mem', o: a, n: T[p++].v, l }; }
      else if (isv('<') && a.k === 'mem' && a.n === 'new') { const save = p; const g = []; let q = p + 1, ok = true; for (;;) { const r = typeAt(q); if (!r) { ok = false; break; } g.push(r[0]); q = r[1]; if (T[q].v === ',') { q++; continue; } if (T[q].v === '>' && T[q + 1].v === '(') { q++; break; } ok = false; break; } if (!ok) { p = save; return a; } p = q; a = { k: 'call', f: a, g, as: args(), l }; }
      else if (isv('(')) a = { k: 'call', f: a, as: args(), l };
      else if (isv('[')) { p++; const i = expr(0); eat(']'); a = { k: 'hist', a, i, l }; }
      else return a;
    }
  }
  function primary() {
    const t = pk();
    if (t.k === 'num') { p++; return { k: 'num', v: t.v, int: t.int, l: t.l }; }
    if (t.k === 'str') { p++; return { k: 'str', v: t.v, l: t.l }; }
    if (t.k === 'col') { p++; return { k: 'col', v: t.v, l: t.l }; }
    if (isv('true') || isv('false')) { p++; return { k: 'bool', v: t.v === 'true', l: t.l }; }
    if (isv('(')) { p++; const e = expr(0); eat(')'); return { k: 'par', e, l: t.l }; }
    if (isv('[')) { p++; const es = []; while (!isv(']')) { es.push(expr(0)); if (isv(',')) p++; } eat(']'); return { k: 'tup', es, l: t.l }; }
    if (t.k === 'id') { if (RESERVED.has(t.v) && pk(1).v !== '.') err(`'${t.v}' is reserved`); p++; return { k: 'name', n: t.v, l: t.l }; }
    err('unexpected token');
  }
  return block(0);
}
