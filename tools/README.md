# Tools

| Command | Does |
|---|---|
| `npm run intel:docs` | Rewrites the role, skill, tool and recipe documents from `public/intel/core/org.js` |
| `npm run intel:study` | Reruns the comparison of ways to choose trades. About a minute. Arguments: tapes, days |
| `node tools/build-stress.mjs <folder>` | Rebuilds the stress and MIRROR data from daily closes you supply |

`build-stress.mjs` reads JSON files that hold arrays of `{symbol, date, price}` for `^GSPC`, `^VIX`, `^RUT` and `GCUSD`. The original run used Financial Modeling Prep. Only derived values are stored here, not the prices.

## three.js

`public/intel/vendor/three.js` is a bundled subset of three.js 0.188.0 (MIT License). To rebuild it, export the names that `public/intel/ui/floor.js` imports, plus `OrbitControls`, `RoomEnvironment` and `mergeGeometries` from the examples folder, in one entry file. Then run:

```bash
npx esbuild entry.js --bundle --format=esm --minify --outfile=public/intel/vendor/three.js
```

Keep the license comment at the top of the file.
