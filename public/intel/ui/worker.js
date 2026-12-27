// Validation runs here so the hall keeps moving.
import { simulate } from '../core/tape.js';
import { walkForward } from '../core/validate.js';
onmessage = ({ data }) => { try { const tape = data.tape || simulate({ seed: data.seed, date: data.date, days: data.days, trend: data.trend || 0 }), v = walkForward(tape, { onProgress: (p) => postMessage({ p }) }); delete v.track; delete v.rows; postMessage({ v }); } catch (e) { postMessage({ error: String(e.message || e) }); } };
