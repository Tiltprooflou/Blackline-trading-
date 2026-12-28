// Builds the three TradingView scripts from one engine source.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(root, 'src', f), 'utf8').trimEnd() + '\n';
export const ENGINE = ['10_inputs', '20_types', '30_flow', '40_levels', '50_regime', '60_setups', '70_engine'].map(f => `engine/${f}.pine`);
export const TARGETS = {
  'BLACKLINE_APEX_FLOW_1.1_Indicator.pine': ['shell/ind_00_header.pine', ...ENGINE, 'shell/feed_chart.pine', 'shell/risk.pine', 'shell/text.pine', 'shell/ind_levels.pine', 'shell/ind_visual.pine', 'shell/ind_alerts.pine'],
  'BLACKLINE_APEX_FLOW_1.1_Strategy.pine': ['shell/str_00_header.pine', ...ENGINE, 'shell/feed_chart.pine', 'shell/str_ledger.pine'],
  'BLACKLINE_APEX_FLOW_1.1_Scanner.pine': ['shell/scn_00_header.pine', ...ENGINE, 'shell/scn_body.pine'],
};
export const engineText = () => ENGINE.map(read).join('\n');
export const engineHash = () => crypto.createHash('sha256').update(engineText()).digest('hex').slice(0, 12);

export function build() {
  const out = {};
  for (const [name, parts] of Object.entries(TARGETS)) {
    out[name] = parts.map(read).join('\n');
    fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', name), out[name]);
  }
  return out;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = build();
  console.log(`engine ${engineHash()}`);
  for (const [n, s] of Object.entries(out)) console.log(`${n}  ${s.split('\n').length} lines  ${(s.length / 1024).toFixed(1)} KB`);
}
