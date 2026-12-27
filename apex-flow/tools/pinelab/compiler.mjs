// PineLab compiler: strict static checks plus code generation to JavaScript.
// Checks: undefined names, argument names and counts, types, qualifiers, bool
// rules of v6, writes to globals from functions, history-dependent calls in
// conditional scopes (CW10003), plot count, request count, inconsistent returns.
import fs from 'node:fs';
import { parse, PineError } from './parser.mjs';
const DB = JSON.parse(fs.readFileSync(new URL('./signatures.json', import.meta.url)));
const Q = { const: 0, input: 1, simple: 2, series: 3 };
const maxQ = (...a) => a.reduce((m, x) => Q[x] > Q[m] ? x : m, 'const');
const HISTFN = n => (n.startsWith('ta.') || n === 'math.sum' || n === 'fixnan');
const OBJ = new Set(['label.new', 'line.new', 'box.new', 'table.new', 'table.cell', 'plot', 'plotshape', 'bgcolor', 'alertcondition', 'indicator', 'strategy', 'strategy.entry', 'strategy.exit', 'strategy.close', 'request.security', 'request.security_lower_tf', 'table.merge_cells']);
const isObj = n => OBJ.has(n) || n.startsWith('input.');
const PRIM = new Set(['int', 'float', 'bool', 'string', 'color']);
const HANDLES = new Set(['label', 'line', 'box', 'table', 'linefill', 'polyline', 'plot', 'hline']);
const elem = t => /^array<(.*)>$/.exec(t)?.[1];
const num = t => t === 'int' || t === 'float';

export function compile(src) {
  const ast = parse(src); const errs = []; const warns = [];
  const types = new Map(), fns = new Map(); let uid = 0, plots = 0, reqs = 0, tupleEls = 0; const usedB = new Set(); const siteLines = {};
  const E = (l, m) => { errs.push(`line ${l}: ${m}`); };
  const validType = (t, l) => { const b = t.replace(/[<>,]/g, ' ').trim().split(/\s+/); for (const x of b) if (!PRIM.has(x) && !HANDLES.has(x) && !types.has(x) && x !== 'array' && x !== 'map') E(l, `unknown type '${x}'`); return t; };
  const can = (from, to) => from === to || from === 'any' || to === 'any' || (from === 'int' && to === 'float') || (from === 'na' && to !== 'bool');
  const unify = (a, b, l, what) => { if (a === b) return a; if (a === 'na') return b; if (b === 'na') return a; if (num(a) && num(b)) return 'float'; E(l, `${what}: incompatible types ${a} and ${b}`); return a; };

  class Scope { constructor(par, kind) { this.par = par; this.kind = kind; this.m = new Map(); this.fn = par?.fn ?? null; this.cond = par?.cond ?? 0; }
    get(n) { let s = this; while (s) { const v = s.m.get(n); if (v) return v; s = s.par; } return null; }
    add(n, v, l) { if (this.m.has(n) && n !== '_') E(l, `'${n}' already declared in this scope`); this.m.set(n, v); return v; } }
  const G = new Scope(null, 'global');
  const reassigned = new Set(); const scan = (ns, pre) => { for (const n of ns) { if (n.k === 'fn') { scan(n.b, n.n + '/'); continue; } if (n.k === 'set' && n.lhs.k === 'name') reassigned.add(pre + n.lhs.n); for (const c of [n.b, n.t, n.e && Array.isArray(n.e) ? n.e : null]) if (Array.isArray(c)) scan(c, pre); const x = n.e; if (x && x.k === 'if') { scan(x.th, pre); if (x.e) scan(x.e, pre); }  if (x && x.k === 'switch') for (const c of x.cs) scan(c.b, pre); } };
  scan(ast, '');

  // ---- expressions -------------------------------------------------------
  const path = e => e.k === 'name' ? e.n : e.k === 'mem' ? (path(e.o) ? path(e.o) + '.' + e.n : null) : null;
  function ex(e, S) { const r = ex0(e, S); e.t = r.t; e.q = r.q ?? 'series'; e.el = r.el; return e; }
  function boolean(e, S, what) { ex(e, S); if (e.t !== 'bool') E(e.l, `${what} must be bool, got ${e.t}`); }
  function ex0(e, S) {
    switch (e.k) {
      case 'num': return { t: e.int ? 'int' : 'float', q: 'const' };
      case 'str': return { t: 'string', q: 'const' };
      case 'col': return { t: 'color', q: 'const' };
      case 'bool': return { t: 'bool', q: 'const' };
      case 'par': ex(e.e, S); return e.e;
      case 'tup': e.es.forEach(x => ex(x, S)); return { t: 'tuple', q: 'series', el: e.es.map(x => x.t) };
      case 'name': {
        const s = S.get(e.n); if (s) { e.sym = s; if (S.fn && s.global) S.fn.globals.add(s); return { t: s.t, q: s.q }; }
        if (e.n === 'na') return { t: 'na', q: 'const' };
        const v = DB.vars[e.n]; if (v) { e.bi = e.n; return { t: v[1], q: v[0] }; }
        E(e.l, `undefined name '${e.n}'`); return { t: 'any' };
      }
      case 'mem': {
        const p = path(e); const root = p?.split('.')[0];
        if (p && !S.get(root)) {
          if (DB.vars[p]) { e.bi = p; return { t: DB.vars[p][1], q: DB.vars[p][0] }; }
          if (types.has(root)) { E(e.l, `'${p}' is not a value`); return { t: 'any' }; }
          E(e.l, `undefined '${p}'`); return { t: 'any' };
        }
        ex(e.o, S); const ty = types.get(e.o.t); if (!ty) { E(e.l, `'${e.o.t}' has no field '${e.n}'`); return { t: 'any' }; }
        const f = ty.f.find(x => x.n === e.n); if (!f) { E(e.l, `type ${e.o.t} has no field '${e.n}'`); return { t: 'any' }; }
        return { t: f.ty };
      }
      case 'un': ex(e.a, S); if (e.op === 'not') { if (e.a.t !== 'bool') E(e.l, `'not' needs bool, got ${e.a.t}`); return { t: 'bool', q: e.a.q }; } if (!num(e.a.t)) E(e.l, `unary ${e.op} on ${e.a.t}`); return { t: e.a.t, q: e.a.q };
      case 'bin': {
        ex(e.a, S); const lazy = e.op === 'and' || e.op === 'or'; if (lazy) S.cond++; ex(e.b, S); if (lazy) S.cond--;
        const a = e.a.t, b = e.b.t, q = maxQ(e.a.q, e.b.q);
        if (lazy) { if (a !== 'bool' || b !== 'bool') E(e.l, `'${e.op}' needs bool operands, got ${a} and ${b}`); return { t: 'bool', q }; }
        if (e.op === '==' || e.op === '!=') { if (a === 'na' || b === 'na') E(e.l, 'compare with na() instead of == na'); else if (!(a === b || (num(a) && num(b)) || a === 'any' || b === 'any')) E(e.l, `cannot compare ${a} with ${b}`); return { t: 'bool', q }; }
        if (['<', '>', '<=', '>='].includes(e.op)) { if (!num(a) || !num(b)) E(e.l, `'${e.op}' on ${a} and ${b}`); return { t: 'bool', q }; }
        if (e.op === '+' && a === 'string' && b === 'string') return { t: 'string', q };
        if (!num(a) || !num(b)) { E(e.l, `'${e.op}' on ${a} and ${b}`); return { t: 'any', q }; }
        return { t: e.op === '/' ? 'float' : a === 'int' && b === 'int' ? 'int' : 'float', q };
      }
      case 'tern': boolean(e.c, S, 'ternary condition'); S.cond++; ex(e.th, S); ex(e.e, S); S.cond--; { const t = unify(e.th.t, e.e.t, e.l, 'ternary'); e.isTern = true; const r = { t, q: maxQ(e.c.q, e.th.q, e.e.q) }; e.tt = r.t; return r; }
      case 'hist': {
        ex(e.a, S); ex(e.i, S); if (e.i.t !== 'int') E(e.l, `history offset must be int, got ${e.i.t}`);
        if (e.a.k === 'mem' && !e.a.bi) E(e.l, 'cannot use [] on a field; reference the object history first');
        if (S.fn) S.fn.hist = true; let a = e.a; while (a.k === 'par') a = a.e;
        if (S.cond && !a.bi && (!a.sym || a.sym.cond)) E(e.l, 'history of an expression or local variable inside a conditional or loop scope is inconsistent'); if (a.sym) a.sym.hist = true; else if (!a.bi) e.site = ++uid; e.base = a; return { t: e.a.t, q: 'series', el: e.a.el };
      }
      case 'if': return ifv(e, S);
      case 'switch': return swv(e, S);
      case 'call': return call(e, S);
    }
    throw new Error('expr ' + e.k);
  }
  const lastT = b => { const x = b[b.length - 1]; return x.k === 'expr' ? x.e.t : x.k === 'decl' ? x.sym?.t : x.k === 'set' ? x.lhs.t : 'void'; };
  function inner(S) { const c = new Scope(S, 'local'); c.cond = S.cond + 1; return c; }
  function ifv(e, S) { if (!e.st) valued([{ k: 'expr', e }]); boolean(e.c, S, 'if condition'); stmts(e.th, inner(S)); let t = lastT(e.th); if (e.e) { if (e.st) for (const z of e.e) if (z.k === 'expr' && z.e.k === 'if') { z.st = true; z.e.st = true; } stmts(e.e, inner(S)); if (!e.st) t = unify(t, lastT(e.e), e.l, 'if branches'); } return { t }; }
  function swv(e, S) { if (!e.st) valued([{ k: 'expr', e }]); if (e.on) ex(e.on, S); let t = null; for (const c of e.cs) { if (c.v) { ex(c.v, S); if (e.on ? !(can(c.v.t, e.on.t) || can(e.on.t, c.v.t)) : c.v.t !== 'bool') E(e.l, 'switch case type'); } stmts(c.b, inner(S)); if (!e.st) t = t === null ? lastT(c.b) : unify(t, lastT(c.b), e.l, 'switch branches'); } return { t: t ?? 'void' }; }

  function bind(as, ps, l, what) { // -> array aligned to ps
    const out = new Array(ps.length).fill(null); let i = 0, named = false;
    for (const a of as) { if (a.n) { named = true; const j = ps.indexOf(a.n); if (j < 0) return `${what} has no parameter '${a.n}'`; if (out[j]) return `${what}: '${a.n}' given twice`; out[j] = a.e; } else { if (named) return `${what}: positional argument after named`; if (i >= ps.length) return `${what}: too many arguments`; out[i++] = a.e; } }
    return out;
  }
  const alt = s => s.split(' | ').map(x => x.trim());
  function argOk(spec, a) { if (a.t === 'plot_simple_display' && /\bplot_display\b/.test(spec)) return true; // display.none and display.all fit every display parameter
    if (/array<>/.test(spec)) return a.t !== 'bool'; // spec like 'series int/float'
    if (/variable, function|any array type|<|type|tuple|matrix|\bany\b/.test(spec) && !/^(const|input|simple|series) (int|float|string|bool)/.test(spec)) return true;
    return alt(spec).some(s => { const m = /^(const|input|simple|series)\s+(.+)$/.exec(s); const q = m ? m[1] : 'series'; const ts = (m ? m[2] : s).split('/').map(x => x.replace(/<.*/, '')); return Q[a.q] <= Q[q] && ts.some(t => can(a.t, t) || (t === 'enum')); });
  }
  function builtin(e, n, as, S) {
    usedB.add(n); const d = DB.fns[n]; if (n.startsWith('request.')) reqs++;
    if (HISTFN(n)) { if (S.cond) E(e.l, `${n}() keeps history and is called in a conditional or loop scope (CW10003)`); if (S.fn) S.fn.hist = true; }
    if (['plot', 'bgcolor', 'alertcondition', 'plotshape', 'fill', 'hline'].includes(n)) { if (S.kind !== 'global' || S.fn) E(e.l, `${n}() is only allowed in the global scope`); }
    const closureArg = n.startsWith('request.security');
    for (const a of as) if (!(closureArg && a.e.k === 'tup')) ex(a.e, S); else { a.e.es.forEach(x => ex(x, S)); a.e.t = 'tuple'; a.e.q = 'series'; a.e.el = a.e.es.map(x => x.t); }
    let best = null, msg = '';
    for (let o = 0; o < d.s.length; o++) {
      let ps = d.s[o]; const vi = ps.indexOf('...'); if (vi >= 0) { ps = ps.slice(0, vi); const base = ps[ps.length - 1].replace(/\d+$/, ''); let k = Number(/\d+$/.exec(ps[ps.length - 1])?.[0] ?? 0); while (ps.length < as.length) { ps.push(base + (++k)); d.a[base + k] ??= [d.a[base + '0']?.[0] ?? 'any', 1]; } }
      const b = bind(as, ps, e.l, n + '()'); if (typeof b === 'string') { msg = b; continue; }
      const miss = ps.filter((p, i) => !b[i] && d.a[p] && !d.a[p][1] && !(/^arg\d|^number\d/.test(p) && i > 0) && !(n === 'nz' && p === 'replacement') && !(p === 'timezone' && n !== 'time'));
      if (miss.length) { msg = `${n}(): missing '${miss[0]}'`; continue; }
      let bad = null; ps.forEach((p, i) => { if (b[i] && d.a[p] && !argOk(d.a[p][0], b[i])) bad ??= `${n}(): argument '${p}' expects ${d.a[p][0]}, got ${b[i].q} ${b[i].t}`; });
      if (bad) { msg = bad; continue; }
      best = { o, ps, b }; break;
    }
    if (!best) { E(e.l, msg); return { t: 'any' }; }
    e.bf = n; e.bound = best; e.site = ++uid; siteLines['k' + e.site] = e.l;
    if (n === 'plot') { plots += 1 + (best.b[2] && best.b[2].q === 'series' ? 1 : 0); } if (n === 'bgcolor' || n === 'alertcondition') plots++;
    const A = best.b.filter(Boolean); const q = n.startsWith('input.') ? 'input' : maxQ(...A.map(x => x.q)); const r = d.r;
    if (closureArg) { const x = best.b[best.ps.indexOf('expression')]; if (x.t === 'tuple' && x.el) tupleEls += x.el.length; if (n.endsWith('_lower_tf')) return x.t === 'tuple' ? { t: 'tuple', el: x.el.map(t => `array<${t}>`) } : { t: `array<${x.t}>` }; return { t: x.t, el: x.el }; }
    if (n.startsWith('array.')) { const id = best.b[0]; if (n === 'array.from') { let t = A[0].t; for (const x of A) t = unify(t, x.t, e.l, 'array.from'); return { t: `array<${t}>` }; } const et = elem(id.t); if (!et) { E(e.l, `${n}() needs an array, got ${id.t}`); return { t: 'any' }; } const vi = best.ps.indexOf(n === 'array.fill' ? 'value' : n === 'array.includes' || n === 'array.indexof' ? 'value' : 'value'); if (vi >= 0 && best.b[vi] && !can(best.b[vi].t, et)) E(e.l, `${n}(): value is ${best.b[vi].t}, array holds ${et}`); if (['array.get', 'array.pop', 'array.shift', 'array.first', 'array.last', 'array.remove'].includes(n)) return { t: et }; if (['array.max', 'array.min', 'array.sum'].includes(n)) return { t: et }; if (['array.copy', 'array.slice'].includes(n)) return { t: id.t }; }
    if (n === 'nz' || n === 'fixnan') { if (A[0].t === 'bool') E(e.l, `${n}() does not accept bool in v6`); return { t: A.reduce((t, x) => unify(t, x.t, e.l, n), A[0].t === 'na' ? 'na' : A[0].t), q }; }
    if (n === 'na') { if (A[0].t === 'bool') E(e.l, 'na() does not accept bool in v6'); return { t: 'bool', q: maxQ('simple', q) }; }
    const rt = r.map(x => x.replace(/^(const|input|simple|series) /, ''));
    if (rt.includes('int') && rt.includes('float')) return { t: A.filter(x => num(x.t)).every(x => x.t === 'int') && A.some(x => x.t === 'int') ? 'int' : 'float', q };
    const fixed = /^(simple|series) /.exec(r[r.length - 1])?.[1]; const qq = r.length === 1 && fixed ? fixed : q; return { t: rt[0], q: /^(str|math|color)\.|^(int|float|string|bool)$/.test(n) ? q : n.startsWith('input.') ? 'input' : qq };
  }
  function call(e, S) {
    const p = path(e.f); const root = p?.split('.')[0];
    if (e.f.k === 'name' && fns.has(p)) return udf(e, fns.get(p), e.as.map(a => a), S);
    if (p && !S.get(root)) {
      if (e.f.k === 'mem' && e.f.n === 'new' && types.has(path(e.f.o))) {
        const ty = types.get(path(e.f.o)); for (const a of e.as) ex(a.e, S); const b = bind(e.as, ty.f.map(f => f.n), e.l, ty.n + '.new()'); if (typeof b === 'string') { E(e.l, b); return { t: ty.n }; }
        ty.f.forEach((f, i) => { if (b[i] && !can(b[i].t, f.ty)) E(e.l, `${ty.n}.new(): field '${f.n}' is ${f.ty}, got ${b[i].t}`); }); e.ctor = ty; e.bv = b; return { t: ty.n };
      }
      if (p === 'array.new') { if (!e.g) { E(e.l, 'array.new needs a type'); return { t: 'any' }; } validType(e.g[0], e.l); for (const a of e.as) ex(a.e, S); if (e.as[1] && !can(e.as[1].e.t, e.g[0])) E(e.l, `array.new<${e.g[0]}> initial value is ${e.as[1].e.t}`); if (e.as[0] && e.as[0].e.t !== 'int') E(e.l, 'array size must be int'); e.arr = e.g[0]; return { t: `array<${e.g[0]}>` }; }
      if (DB.fns[p]) return builtin(e, p, e.as, S);
      E(e.l, `undefined function '${p}'`); e.as.forEach(a => ex(a.e, S)); return { t: 'any' };
    }
    if (e.f.k === 'mem') {
      ex(e.f.o, S); const rt = e.f.o.t; const ns = rt.startsWith('array<') ? 'array' : HANDLES.has(rt) ? rt : null; const n = ns && `${ns}.${e.f.n}`;
      if (n && DB.fns[n]) return builtin(e, n, [{ n: null, e: e.f.o }, ...e.as], S);
      const f = fns.get(e.f.n); if (f?.method) return udf(e, f, [{ n: null, e: e.f.o }, ...e.as], S);
      E(e.l, `no method '${e.f.n}' on ${rt}`); return { t: 'any' };
    }
    E(e.l, `undefined function '${p}'`); return { t: 'any' };
  }
  function udf(e, f, as, S) {
    for (const a of as) if (a.e.t === undefined || !a.e.q) ex(a.e, S); const b = bind(as, f.ps.map(p => p.n), e.l, f.n + '()'); if (typeof b === 'string') { E(e.l, b); return { t: f.ret }; }
    f.ps.forEach((p, i) => { if (!b[i]) { if (!p.d) E(e.l, `${f.n}(): missing '${p.n}'`); return; } if (!can(b[i].t, p.ty)) E(e.l, `${f.n}(): '${p.n}' is ${p.ty}, got ${b[i].t}`); if (p.q === 'simple' && Q[b[i].q] > Q.simple) E(e.l, `${f.n}(): '${p.n}' must be simple, got ${b[i].q}`); });
    if (f.hist && S.cond) E(e.l, `${f.n}() keeps history and is called in a conditional or loop scope (CW10003)`); if (f.hist && S.fn) S.fn.hist = true; if (f.draws && S.fn) S.fn.draws = true;
    e.udf = f; e.bv = b; e.site = ++uid; siteLines['k' + e.site] = e.l; return { t: f.ret, el: f.el, q: 'series' };
  }
  // ---- statements ----------------------------------------------------------
  function stmts(b, S) { for (const s of b) st(s, S); }
  const mk = (S, n, t, q, o = {}) => ({ n, t, q, id: ++uid, global: S.kind === 'global', gfn: S.fn, cond: S.cond > 0, ...o });
  function valued(b) { const x = b[b.length - 1]; if (x.k === 'expr' && (x.e.k === 'if' || x.e.k === 'switch')) { x.st = false; x.e.st = false; if (x.e.k === 'if') { valued(x.e.th); if (x.e.e) valued(x.e.e); } else x.e.cs.forEach(c => valued(c.b)); } }
  function st(s, S) {
    switch (s.k) {
      case 'type': { if (types.has(s.n)) E(s.l, `type ${s.n} redefined`); const ty = { n: s.n, f: s.fs }; types.set(s.n, ty); for (const f of s.fs) { validType(f.ty, s.l); if (f.d) { ex(f.d, S); if (!can(f.d.t, f.ty)) E(s.l, `${s.n}.${f.n} default is ${f.d.t}, field is ${f.ty}`); if (f.d.neg) E(s.l, `${s.n}.${f.n}: negative default is undocumented, set it in a constructor`); } } return; }
      case 'fn': {
        if (fns.has(s.n) || DB.fns[s.n]) E(s.l, `function ${s.n} redefined`); const S2 = new Scope(G, 'fn'); const f = { n: s.n, ps: s.ps, method: s.method, hist: false, globals: new Set(), id: ++uid, node: s }; S2.fn = f; S2.cond = 0;
        for (const p of s.ps) { if (!p.ty) E(s.l, `${s.n}(): parameter '${p.n}' needs a type`); validType(p.ty, s.l); if (p.d) ex(p.d, S2); p.sym = S2.add(p.n, mk(S2, p.n, p.ty, p.q ?? 'series', { param: true, global: false }), s.l); }
        valued(s.b); stmts(s.b, S2); const last = s.b[s.b.length - 1]; if (['for', 'forin', 'while'].includes(last.k)) E(s.l, `${s.n}(): ends in a control structure, so its return type is ambiguous`);
        f.ret = lastT(s.b); f.el = last.e?.el; if (last.k === 'expr' && f.ret === undefined) E(s.l, `${s.n}(): no return value`); if (f.ret === 'na') E(s.l, `${s.n}(): returns bare na`); fns.set(s.n, f); s.f = f; return;
      }
      case 'decl': {
        ex(s.e, S); let t = s.ty ? validType(s.ty, s.l) : s.e.t; if (!s.ty && t === 'na') E(s.l, `'${s.n}' = na needs a type`); if (t === 'void' || t === 'tuple') E(s.l, `'${s.n}' assigned ${t}`); if (s.ty && !can(s.e.t, s.ty)) E(s.l, `'${s.n}' is ${s.ty}, value is ${s.e.t}`);
        if (s.q === 'const' && s.e.q !== 'const') E(s.l, `const '${s.n}' initialised with ${s.e.q}`); const re = reassigned.has((S.fn ? S.fn.n + '/' : '') + s.n); if (s.mode && S.fn) S.fn.hist = true; if (s.mode && S.cond && S.kind === 'local') E(s.l, `var '${s.n}' in a conditional scope`);
        s.sym = S.add(s.n, mk(S, s.n, t, s.mode || re ? 'series' : s.e.q, { v: !!s.mode, p: s.mode === 'varip' }), s.l); return;
      }
      case 'tuple': { ex(s.e, S); const el = s.e.el ?? s.e.udf?.el; if (s.e.t !== 'tuple' || !el) { E(s.l, `right side is ${s.e.t}, not a tuple`); s.syms = s.ns.map(n => S.add(n, mk(S, n, 'any', 'series'), s.l)); return; } if (el.length !== s.ns.length) E(s.l, `tuple has ${el.length} values, ${s.ns.length} names`); s.syms = s.ns.map((n, i) => S.add(n, mk(S, n, el[i], 'series'), s.l)); return; }
      case 'set': {
        ex(s.lhs, S); ex(s.e, S); if (s.lhs.k === 'name') { const y = s.lhs.sym; if (!y) { E(s.l, `'${s.lhs.n}' cannot be assigned`); return; } if (y.param) E(s.l, `parameter '${y.n}' cannot be reassigned`); if (S.fn && y.global) E(s.l, `function modifies global '${y.n}'`); } else if (s.lhs.k !== 'mem' || s.lhs.bi) E(s.l, 'bad assignment target');
        let rt = s.e.t; if (s.op !== ':=') { rt = s.op === '+=' && s.lhs.t === 'string' && rt === 'string' ? 'string' : num(s.lhs.t) && num(rt) ? (s.op === '/=' ? 'float' : unify(s.lhs.t, rt, s.l, s.op)) : (E(s.l, `${s.op} on ${s.lhs.t} and ${rt}`), rt); } if (!can(rt, s.lhs.t)) E(s.l, `cannot assign ${rt} to ${s.lhs.t}`); return;
      }
      case 'expr': if (s.st) s.e.st = true; ex(s.e, S); return;
      case 'while': boolean(s.c, S, 'while condition'); stmts(s.b, inner(S)); return;
      case 'for': { ex(s.from, S); ex(s.to, S); if (s.from.t !== 'int' || s.to.t !== 'int') E(s.l, `loop bounds must be int, got ${s.from.t} and ${s.to.t}`); const I = inner(S); s.sym = I.add(s.n, mk(I, s.n, 'int', 'series'), s.l); stmts(s.b, I); return; }
      case 'forin': { ex(s.s, S); const I = inner(S); const t = elem(s.s.t); if (!t) E(s.l, `cannot iterate ${s.s.t}`); if (s.i) s.isym = I.add(s.i, mk(I, s.i, 'int', 'series'), s.l); s.sym = I.add(s.n, mk(I, s.n, t ?? 'any', 'series'), s.l); stmts(s.b, I); return; }
      case 'break': case 'continue': return;
    }
    throw new Error('stmt ' + s.k);
  }
  stmts(ast, G);
  if (plots > 64) E(0, `${plots} plot counts, limit 64`); if (reqs > 40) E(0, `${reqs} request calls, limit 40`); if (tupleEls > 127) E(0, `${tupleEls} tuple elements, limit 127`);
  const stats = { plots, requests: reqs, tupleElements: tupleEls, functions: fns.size, types: types.size, builtins: [...usedB].sort() };
  if (errs.length) return { errors: errs, warns, stats };

  // ---- code generation -----------------------------------------------------
  const js = JSON.stringify; const tcode = t => t === 'bool' ? 1 : num(t) ? 0 : 2;
  const ref = y => y.p ? `$B.vp.v${y.id}` : y.v ? (y.global ? `$G.v${y.id}` : `$s.v${y.id}`) : y.global ? `g${y.id}` : `l${y.id}`; const hs = y => y.global ? '$G' : '$s';
  const rec = y => y.hist ? `$R(${hs(y)},'h${y.id}',$c.bar,${ref(y)});` : '';
  const defv = t => t === 'bool' ? 'false' : num(t) ? 'NaN' : 'null';
  function X(e) {
    switch (e.k) {
      case 'num': return Number.isFinite(e.v) ? (e.v < 0 ? `(${e.v})` : String(e.v)) : 'NaN';
      case 'str': case 'col': return js(e.v); case 'bool': return String(e.v); case 'par': return `(${X(e.e)})`; case 'tup': return `[${e.es.map(X).join(',')}]`;
      case 'name': if (e.sym) return ref(e.sym); if (e.n === 'na') return 'NaN'; return `$B.v($c,${js(e.bi)})`;
      case 'mem': return e.bi ? `$B.v($c,${js(e.bi)})` : `$F(${X(e.o)},${js(e.n)},${e.l})`;
      case 'un': return e.op === 'not' ? `!${P(e.a)}` : `${e.op}${P(e.a)}`;
      case 'bin': { const a = P(e.a), b = P(e.b); if (e.op === 'and') return `(${a}&&${b})`; if (e.op === 'or') return `(${a}||${b})`; if (e.op === '==') return `$EQ(${a},${b},${e.l})`; if (e.op === '!=') return `!$EQ(${a},${b},${e.l})`; return `(${a}${e.op}${b})`; }
      case 'tern': return `(${X(e.c)}?${N(e.th, e.tt)}:${N(e.e, e.tt)})`;
      case 'hist': { const a = e.base, i = X(e.i), d = tcode(e.t); if (a.sym) return `$H(${hs(a.sym)}.h${a.sym.id},$c.bar,${i},${d},${e.l})`; if (a.bi) return `$B.h($c,${js(a.bi)},${i})`; return `$HX($s,'x${e.site}',$c.bar,${X(a)},${i},${d})`; }
      case 'if': case 'switch': return `(()=>{${blk([{ k: 'expr', e: { ...e, st: true, ret: e.t }, l: e.l }])}})()`;
      case 'call': return callJs(e);
    }
  }
  const P = e => (['name', 'num', 'mem', 'call', 'par', 'hist', 'bin', 'tern'].includes(e.k) ? X(e) : `(${X(e)})`);
  const N = (e, t) => e.t === 'na' ? defv(t) : X(e);
  function callJs(e) {
    if (e.ctor) return `$new(${js(e.ctor.n)},{${e.ctor.f.map((f, i) => `${js(f.n)}:${e.bv[i] ? N(e.bv[i], f.ty) : f.d ? X(f.d) : defv(f.ty)}`).join(',')}})`;
    if (e.arr) return `$B.arr(${e.as[0] ? X(e.as[0].e) : 0},${e.as[1] ? N(e.as[1].e, e.arr) : defv(e.arr)})`;
    if (e.udf) return `f${e.udf.id}($c,$K($s,'k${e.site}')${e.bv.map((b, i) => ',' + (b ? N(b, e.udf.ps[i].ty) : X(e.udf.ps[i].d))).join('')})`;
    const n = e.bf, m = n.replace(/\./g, '_'); const { ps, b, o } = e.bound;
    if (n === 'request.security' || n === 'request.security_lower_tf') { const xi = ps.indexOf('expression'); return `$B.${m}($c,$s,'k${e.site}',{${ps.map((p, i) => i !== xi && b[i] ? `${p}:${X(b[i])},` : '').join('')}},($c,$s)=>${X(b[xi])},${e.t === 'tuple' ? (e.el ?? b[xi].el).length : 0})`; }
    if (isObj(n)) return `$B.${m}($c,$s,'k${e.site}',{${ps.map((p, i) => b[i] ? `${p}:${X(b[i])}` : '').filter(Boolean).join(',')}})`;
    if (n === 'str.tostring' ) return `$B.${m}($c,$s,0,${X(b[0])},${b[1] ? X(b[1]) : 'undefined'})`;
    let k = b.length; while (k && !b[k - 1]) k--; const et = n.startsWith('array.') ? elem(b[0].t ?? '') : null;
    return `$B.${m}($c,$s,'k${e.site}'${b.slice(0, k).map(x => ',' + (x ? (et && x.t === 'na' ? defv(et) : X(x)) : 'undefined')).join('')})`;
  }
  function blk(b, ret) { let o = ''; b.forEach((s, i) => { o += S_(s, ret && i === b.length - 1); }); return o; }
  function S_(s, ret) {
    switch (s.k) {
      case 'type': case 'fn': return '';
      case 'decl': { const y = s.sym; const v = N(s.e, y.t); let o; if (y.p) o = `if(!$B.vp.i${y.id}){$B.vp.i${y.id}=1;${ref(y)}=${v};}`; else if (y.v) o = `if(!(${y.global ? '$G' : '$s'}.i${y.id})){${y.global ? '$G' : '$s'}.i${y.id}=1;${ref(y)}=${v};}`; else o = y.global ? `${ref(y)}=${v};` : `let ${ref(y)}=${v};`; return o + rec(y) + (ret ? `return ${ref(y)};` : ''); }
      case 'tuple': { const t = `t${++uid}`; return `const ${t}=${X(s.e)};` + s.syms.map((y, i) => `${y.global ? '' : 'let '}${ref(y)}=${t}[${i}];${rec(y)}`).join(''); }
      case 'set': { const l = s.lhs; if (l.k === 'name') { const y = l.sym, r = ref(y); return `${r}${s.op === ':=' ? '=' : s.op}${N(s.e, y.t)};` + rec(y) + (ret ? `return ${r};` : ''); } const o = X(l.o); return `$W(${o},${js(l.n)},${l.l}).${l.n}${s.op === ':=' ? '=' : s.op}${N(s.e, l.t)};` + (ret ? `return ${X(l)};` : ''); }
      case 'expr': { const e = s.e; if (ret && (e.k === 'if' || e.k === 'switch')) { e.st = true; e.ret = e.t; } if (e.st && e.k === 'if') { const r = e.ret; return `if(${X(e.c)}){${blk(e.th, r)}}` + (e.e ? `else{${blk(e.e.map(z => z.k === 'expr' && z.e.k === 'if' ? { ...z, e: { ...z.e, st: true, ret: r } } : z), r)}}` : r ? `return ${defv(r)};` : ''); }
        if (e.st && e.k === 'switch') { const r = e.ret; let o = ''; const sv = e.on ? `s${++uid}` : null; if (sv) o += `const ${sv}=${X(e.on)};`; let first = true, dflt = false; for (const c of e.cs) { if (c.v) { o += `${first ? '' : 'else '}if(${e.on ? `$EQ(${sv},${X(c.v)},${e.l})` : X(c.v)}){${blk(c.b, r)}}`; first = false; } else { dflt = true; o += first ? blk(c.b, r) : `else{${blk(c.b, r)}}`; } } if (r && !dflt) o += `return ${defv(r)};`; return `{${o}}`; }
        if (e.k === 'if') return `if(${X(e.c)}){${blk(e.th)}}` + (e.e ? `else{${blk(e.e)}}` : '');
        return ret ? `return ${X(e)};` : `${X(e)};`; }
      case 'while': return `while($L()&&${X(s.c)}){${blk(s.b)}}`;
      case 'for': { const a = `a${++uid}`, d = `d${uid}`; const i = `l${s.sym.id}`; return `{const ${a}=${X(s.from)};const ${d}=${a}<=${X(s.to)}?1:-1;for(let ${i}=${a};$L()&&(${d}>0?${i}<=${X(s.to)}:${i}>=${X(s.to)});${i}+=${d}*${s.by ? X(s.by) : 1}){${blk(s.b)}}}`; }
      case 'forin': { const a = `a${++uid}`; return `{const ${a}=${X(s.s)};for(let i${uid}=0;$L()&&i${uid}<${a}.length;i${uid}++){${s.i ? `let l${s.isym.id}=i${uid};` : ''}let l${s.sym.id}=${a}[i${uid}];${blk(s.b)}}}`; }
      case 'break': return 'break;'; case 'continue': return 'continue;';
    }
  }
  let out = ''; const gl = []; for (const y of G.m.values()) if (!y.v) gl.push(`g${y.id}=${defv(y.t)}`); if (gl.length) out += `let ${gl.join(',')};\n`; out += 'let $G=null;\n';
  for (const s of ast) if (s.k === 'fn') { const f = s.f; out += `function f${f.id}($c,$s${s.ps.map(p => ',l' + p.sym.id).join('')}){/*${s.n}*/${s.ps.map(p => rec(p.sym)).join('')}${blk(s.b, true)}}\n`; }
  out += `return {bind(g){$G=g;},main($c,$s){${blk(ast)}},glob(n){return ({${[...G.m].map(([n, y]) => `${js(n)}:()=>${ref(y)}`).join(',')}})[n]();}};`;
  return { errors: [], warns, stats, code: out, siteLines, ast, types: [...types.keys()] };
}
