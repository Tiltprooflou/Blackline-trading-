// Static check of every built script. Exit code 1 on any error.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { compile } from './pinelab/compiler.mjs';
const d = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist'); let bad = 0;
for (const f of fs.readdirSync(d).filter(f => f.endsWith('.pine'))) {
  let r; try { r = compile(fs.readFileSync(path.join(d, f), 'utf8')); } catch (e) { r = { errors: [e.stack.split('\n').slice(0, 4).join(' | ')], stats: {} }; }
  console.log(`${r.errors.length ? 'FAIL' : 'PASS'}  ${f}  plots ${r.stats.plots}/64  requests ${r.stats.requests}/40  tuple ${r.stats.tupleElements}/127  functions ${r.stats.functions}`);
  for (const e of r.errors.slice(0, 40)) console.log('   ' + e); bad += r.errors.length;
}
process.exit(bad ? 1 : 0);
