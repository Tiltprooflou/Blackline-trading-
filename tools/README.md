# Tools

| Command | Does |
|---|---|
| `npm run intel:docs` | Rewrites the role, skill, tool and recipe documents from `public/intel/core/org.js` |
| `npm run intel:study` | Reruns the comparison of ways to choose trades. About a minute. Arguments: tapes, days |
| `node tools/test-playbook.mjs <folder> [last date] [result file] [first date]` | Scores your own strategies on those files, by their own entries, stops and exits. About 15 seconds for four years of one market |
| `node tools/build-bars.mjs <out folder> <files>` | Turns Databento 1-minute files into the 5-minute files the War Room reads. One market per file |
| `node tools/test-bars.mjs <folder> [last date] [result file]` | Runs the league on those files. About 25 seconds for four years of one market |
| `node tools/build-stress.mjs <folder>` | Rebuilds the stress and MIRROR data from daily closes you supply |

`build-stress.mjs` reads JSON files that hold arrays of `{symbol, date, price}` for `^GSPC`, `^VIX`, `^RUT` and `GCUSD`. The original run used Financial Modeling Prep. Only derived values are stored here, not the prices.

## three.js

`public/intel/vendor/three.js` is a bundled subset of three.js 0.188.0 (MIT License). To rebuild it, export the names that `public/intel/ui/floor.js` imports, plus `OrbitControls`, `RoomEnvironment` and `mergeGeometries` from the examples folder, in one entry file. Then run:

```bash
npx esbuild entry.js --bundle --format=esm --minify --outfile=public/intel/vendor/three.js
```

Keep the license comment at the top of the file.

Keep price files out of the repository. Only averages from them are stored, in `public/intel/data/real.json`.
