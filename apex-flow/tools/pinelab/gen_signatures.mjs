// Extracts function signatures and constant types from a local copy of the
// Pine Script v6 reference (markdown). Usage: node gen_signatures.mjs <reference dir>
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const dir = process.argv[2]; const here = path.dirname(fileURLToPath(import.meta.url));
const fns = {}, vars = {};
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.md') || ['INDEX.md', 'annotations.md', 'operators.md', 'keywords.md'].includes(f)) continue;
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  if (f === 'constants.md') { for (const m of src.matchAll(/^- `([\w.]+)` \((\w+) ([\w ]+)\)/gm)) vars[m[1]] = [m[2], m[3]]; continue; }
  for (const sec of src.split(/^### /m).slice(1)) {
    const head = sec.split('\n')[0].trim().replace(/\\/g, '');
    if (!head.endsWith(')')) { const t = sec.match(/^Type: `(?:(\w+) )?([\w<>]+)`/m); if (t) vars[head] = [t[1] || 'series', t[2]]; continue; }
    const name = head.replace(/\(\)$/, '').replace('<type>', '');
    const sigs = [], rets = [];
    for (const m of sec.matchAll(/^([\w.<>]+)\((.*?)\) → (.+)$/gm)) {
      const ps = m[2].split(',').map(s => s.trim()).filter(Boolean); const k = ps.join(',');
      if (!sigs.some(s => s.join(',') === k)) sigs.push(ps);
      if (!rets.includes(m[3].trim())) rets.push(m[3].trim());
    }
    if (!sigs.length) continue;
    const args = {}; const at = sec.indexOf('**Arguments**');
    if (at >= 0) for (const m of sec.slice(at).split(/\n\*\*/)[0].concat(sec.slice(at).split(/\n\*\*/)[1] || '').matchAll(/^- `([\w. ,]+)` \((.*?)\)(?::|$)/gm)) {
      const opt = /, optional$/.test(m[2]); for (const n of m[1].split(',').map(s => s.trim())) args[n] ??= [m[2].replace(/, optional$/, ''), opt ? 1 : 0];
    }
    fns[name] = { s: sigs, r: rets, a: args };
  }
}
fs.writeFileSync(path.join(here, 'signatures.json'), JSON.stringify({ fns, vars }));
console.log(Object.keys(fns).length, 'functions', Object.keys(vars).length, 'variables');
