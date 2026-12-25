// Runs the scanner in PineTS, an independent Pine runtime (AGPL, a development tool, not shipped here), and compares it
// with the engine on the same bars. This is not TradingView's compiler.
//   npm install --prefix /tmp/pine pinets
//   python tradingview/check/bars.py /tmp/pine && NODE_PATH=/tmp/pine/node_modules node tradingview/check/run.mjs /tmp/pine
import fs from 'fs'
import {createRequire} from 'module'
const {PineTS} = createRequire(import.meta.url)('pinets')
const dir = process.argv[2]
let wrong = 0, total = 0
for (const m of ['NQ', 'GC']) {
  const D = JSON.parse(fs.readFileSync(`${dir}/cmp-${m}.json`))
  let src = fs.readFileSync(new URL('../blackline_scanner.pine', import.meta.url), 'utf8').replaceAll('syminfo.mintick', D.tick)
  for (const k of ['M1', 'M2', 'M4', 'M5']) for (const s of ['Long', 'Short']) src += `\nplot(${k.toLowerCase()}${s} ? 1 : 0, "${k}${s[0]}")`
  const {plots} = await new PineTS(D.bars, m, '5', D.bars.length).run(src + '\n'), val = k => plots[k].data.map(x => x.value)
  for (const k in D.marks) {
    const a = new Set(D.marks[k]), b = new Set(val(k).flatMap((v, i) => v === 1 && i >= 30 ? [i] : []))
    const diff = [...a].filter(i => !b.has(i)).length + [...b].filter(i => !a.has(i)).length
    total += a.size; wrong += diff
    console.log(m, k, 'engine', a.size, 'scanner', b.size, 'different', diff)
  }
  for (const k in D.lines) {
    const v = val(k), diff = D.lines[k].filter((x, i) => { const none = v[i] == null || Number.isNaN(v[i]); return x == null ? !none : none || Math.abs(x - v[i]) > 1e-6 * Math.abs(x) }).length
    wrong += diff
    console.log(m, k, 'bars that differ', diff)
  }
}
console.log(wrong ? `MISMATCH: ${wrong}` : `Match: ${total} markers and every level compared`)
process.exit(wrong ? 1 : 0)
