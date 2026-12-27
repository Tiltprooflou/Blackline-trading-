// TradingView's orange warnings that a type checker does not see.
// CW10026 is documented at tradingview.com/pine-script-docs/errors/CW10026.
// The short-title rule is a precaution: TradingView marked our declaration line
// when the short title was 13 characters long.
import { numFmt } from './runtime.mjs';
export function lint(src) {
  const L = src.split('\n'), w = [], rows = new Map(); let decl = 0;
  const str = '"((?:[^"\\\\]|\\\\.)*)"';
  L.forEach((l, i) => {
    if (/^\s*\/\//.test(l)) return;
    for (const m of l.matchAll(/str\.tostring\((?:[^()"]|\([^()]*\))*,\s*"([^"]*)"\)/g)) if (!numFmt(m[1])) w.push(`line ${i + 1}: RE10050, TradingView rejects the number format "${m[1]}"`);
    if (/^(indicator|strategy|library)\(/.test(l)) {
      if (++decl > 1) w.push(`line ${i + 1}: second declaration. Starter code is still in the file`);
      const m = l.match(new RegExp(`^\\w+\\(\\s*${str}\\s*,\\s*(?:shorttitle\\s*=\\s*)?${str}`)); const t = m ? m[2] : (l.match(new RegExp(str)) ?? [])[1] ?? '';
      if (t.length > 10) w.push(`line ${i + 1}: short title "${t}" has ${t.length} characters, more than 10`);
    }
    const c = l.match(/input(?:\.\w+)?\((.*)\)\s*$/), inl = c && c[1].match(new RegExp(`inline\\s*=\\s*${str}`)); if (!inl) return;
    const grp = (c[1].match(/group\s*=\s*([\w"][^,)]*)/) ?? [])[1] ?? '', key = grp + '|' + inl[1];
    const head = c[1].match(new RegExp(`^(?:"(?:[^"\\\\]|\\\\.)*"|[^,"])*,\\s*(?:title\\s*=\\s*)?${str}`)); const title = head ? head[1] : '';
    if (rows.get(key) && title) w.push(`line ${i + 1}: CW10026, second title "${title}" on input row "${inl[1]}"`);
    rows.set(key, true);
  });
  return w;
}
