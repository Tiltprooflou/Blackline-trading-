// The published message formats must describe what the engine really writes.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { simulate } from '../public/intel/core/tape.js'; import { runWarRoom, scoreRun } from '../public/intel/core/warroom.js'; import { advise, DEFAULT_ACCOUNT } from '../public/intel/core/risk.js'; import { council, forecasts } from '../public/intel/core/council.js'; import { threat } from '../public/intel/core/threat.js'; import { AGENTS } from '../public/intel/core/org.js';
const read = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url))), S = (n) => read(`../intel/schemas/${n}.schema.json`), kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' : typeof v);
// Only the keywords our schemas use. An unknown keyword fails, so a rule cannot be skipped silently.
const KNOWN = new Set(['$schema', 'title', 'description', '$defs', '$ref', 'type', 'enum', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems', 'minimum', 'maximum', 'pattern']);
function check(s, v, root, at = '$') {
  for (const k in s) assert.ok(KNOWN.has(k), `${at}: keyword ${k}`); if (s.$ref) return check(root.$defs[s.$ref.split('/').pop()], v, root, at);
  if (s.enum) assert.ok(s.enum.includes(v), `${at}: ${v} is not one of ${s.enum}`); if (s.type) { const t = [s.type].flat(), k = kind(v); assert.ok(t.includes(k) || (t.includes('integer') && Number.isInteger(v)), `${at}: ${k} is not ${t}`); if (v === null) return; }
  if (s.minimum !== undefined) assert.ok(v >= s.minimum, `${at} below minimum`); if (s.maximum !== undefined) assert.ok(v <= s.maximum, `${at} above maximum`); if (s.pattern) assert.match(v, new RegExp(s.pattern), at);
  if (kind(v) === 'array') { if (s.minItems) assert.ok(v.length >= s.minItems, `${at} too short`); if (s.maxItems) assert.ok(v.length <= s.maxItems, `${at} too long`); if (s.items) v.forEach((x, i) => check(s.items, x, root, `${at}[${i}]`)); }
  if (s.properties) { for (const k of s.required || []) assert.ok(v[k] !== undefined, `${at}.${k} is missing`); for (const k in v) if (v[k] !== undefined) { if (s.properties[k]) check(s.properties[k], v[k], root, `${at}.${k}`); else if (s.additionalProperties === false) assert.fail(`${at}.${k} is not described`); } }
}
const ok = (name, list) => { const s = S(name); assert.ok(list.length, name); for (const x of list) check(s, x, s, name); };
const runs = [...Array(8)].map((_, i) => { const t = simulate({ seed: i + 1, date: '2026-12-28', days: 25 }), r = runWarRoom(t, { date: '2026-12-28', min: i % 2 ? 1185 : 590, track: { 'NQ.COBRA': { n: 40, exp: 0.1, ci: [-0.2, 0.4] } } }); return { r, s: scoreRun(r, t) }; }), D = runs.flatMap((x) => Object.values(x.r.desks)), macro = read('../public/intel/data/macro.json');
test('assessments', () => ok('assessment', D.flatMap((d) => d.assessments)));
test('challenges and decisions', () => { ok('challenge', D.flatMap((d) => d.exams)); ok('decision', D.map((d) => d.director)); ok('challenge-final', runs.map((x) => x.r.reaper)); ok('ranking', runs.map((x) => x.r.atlas)); });
test('risk advice, minority and outcomes', () => { ok('risk-advice', D.flatMap((d) => d.assessments).filter((a) => a.entry !== null).flatMap((a) => [advise(a, DEFAULT_ACCOUNT, 590), advise(a, { ...DEFAULT_ACCOUNT, perTrade: 1 }, 590)])); ok('minority', runs.flatMap((x) => x.r.minority)); ok('outcome', runs.flatMap((x) => x.s)); });
test('briefs, forecasts and the threat index', () => { ok('brief', council(macro).reports); ok('forecast', forecasts(macro)); ok('threat', [threat(macro, read('../public/intel/data/stress.json'))]); });
test('every agent’s template exists', () => { for (const a of AGENTS) assert.ok(fs.existsSync(new URL(`../intel/${a.template}`, import.meta.url)), `${a.id} ${a.template}`); });
