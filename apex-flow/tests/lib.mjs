import fs from 'node:fs'; import { compile } from '../tools/pinelab/compiler.mjs'; import { run } from '../tools/pinelab/runtime.mjs';
const cache = {}; export const src = n => fs.readFileSync(new URL(`../dist/BLACKLINE_APEX_FLOW_1.1_${n}.pine`, import.meta.url), 'utf8');
export const script = n => cache[n] ??= (() => { const r = compile(src(n)); if (r.errors.length) throw new Error(n + ': ' + r.errors.join('\n')); return r; })();
// Every fact about every signal that a trader could see, as one comparable string.
export const sig = v => [v.kind, v.dir, v.msg, v.pw, v.p1, v.p2, v.s?.id, v.s?.score, v.s?.stage, v.s?.entry, v.s?.invalid, v.s?.conTop].join('|');
export function signals(name, opt) { const out = []; const R = run(script(name), { ...opt, onBar: (i, g, c, r) => { for (const v of g('E').evt) out.push(c.b.t[i] + ' ' + sig(v)); opt.onBar?.(i, g, c, r); } }); return { out, R }; }
export { run };
