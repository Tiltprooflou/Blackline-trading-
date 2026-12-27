// The four desks. Contract maths follow CME specifications; `start` is only where the simulated tape begins.
// `k` holds the thresholds each specialist uses on this instrument, so NQ and gold are not judged by YM's rules.
export const DESKS = {
  YM: {
    key: 'YM', micro: 'MYM', name: 'Dow Jones futures', director: 'KING', jacket: '#3b7bff', tick: 1, tv: 0.5, tvFull: 5, comm: 0.62, start: 50540, barVol: 0.00042, beta: 0.86, idio: 0.45, volScale: 1, dec: 0,
    k: { noise: 0.9, gapMin: 0.35, dispBody: 0.6, volZ: 1.0, sweepMax: 0.7, chase: 1.8, squeeze: 0.3, hold: 48 },
    character: 'Thirty price-weighted stocks. A single high-priced component can move the index, breadth is thin and pushes are slower but hold their levels better than NQ.',
    drivers: ['High-priced components such as financials and health care', 'Value-versus-growth rotation', 'Treasury yields through the banks', 'Dow component earnings'],
    weights: { structure: 1.15, value: 1.15, liquidity: 1.0, flow: 0.85, imbalance: 0.9, momentum: 0.8, intermarket: 1.1, macro: 1.0 },
    temper: 'Patient. Trusts structure and accepted value over speed, and wants NQ and ES to explain any Dow move that they do not share.',
  },
  NQ: {
    key: 'NQ', micro: 'MNQ', name: 'Nasdaq-100 futures', director: 'PHANTOM', jacket: '#d6459b', tick: 0.25, tv: 0.5, tvFull: 5, comm: 0.62, start: 27500, barVol: 0.00068, beta: 1.22, idio: 0.5, volScale: 3.2, dec: 2,
    k: { noise: 1.1, gapMin: 0.45, dispBody: 0.65, volZ: 1.2, sweepMax: 0.9, chase: 2.4, squeeze: 0.25, hold: 36 },
    character: 'Concentrated in a handful of mega-cap growth stocks. Fast, deep wicks through obvious levels, and the most sensitive of the four to a move in real yields.',
    drivers: ['Mega-cap technology and semiconductors', 'Real yields and duration', 'Options hedging flows around round strikes', 'Technology earnings'],
    weights: { structure: 0.95, value: 0.85, liquidity: 1.1, flow: 1.15, imbalance: 1.05, momentum: 1.15, intermarket: 1.0, macro: 1.0 },
    temper: 'Fast. Trusts order flow and displacement, distrusts any stop that sits inside one normal five-minute bar.',
  },
  ES: {
    key: 'ES', micro: 'MES', name: 'S&P 500 futures', director: 'VANGUARD', jacket: '#d5dbe1', tick: 0.25, tv: 1.25, tvFull: 12.5, comm: 0.62, start: 7490, barVol: 0.00046, beta: 1.0, idio: 0.28, volScale: 5, dec: 2,
    k: { noise: 0.9, gapMin: 0.35, dispBody: 0.6, volZ: 1.0, sweepMax: 0.7, chase: 2.0, squeeze: 0.3, hold: 48 },
    character: 'The deepest equity index market. Rotational: it returns to value more often than it runs, and false breaks at the prior day\u2019s extremes are common.',
    drivers: ['Breadth across eleven sectors', 'Volatility index and dealer hedging', 'Federal Reserve expectations', 'Month-end and quarter-end rebalancing'],
    weights: { structure: 1.0, value: 1.2, liquidity: 1.1, flow: 1.05, imbalance: 0.9, momentum: 0.85, intermarket: 1.05, macro: 1.05 },
    temper: 'Sceptical. Assumes rotation until value itself migrates, and treats every breakout as unproven until price is accepted beyond it.',
  },
  GC: {
    key: 'GC', micro: 'MGC', name: 'Gold futures', director: 'MIDAS', jacket: '#d99a1c', tick: 0.1, tv: 1, tvFull: 10, comm: 0.62, start: 3651, barVol: 0.00055, beta: -0.12, idio: 1, volScale: 0.8, dec: 1,
    k: { noise: 1.0, gapMin: 0.4, dispBody: 0.62, volZ: 1.1, sweepMax: 0.8, chase: 2.2, squeeze: 0.28, hold: 42 },
    character: 'Trades around the clock with real Asia and London participation. Driven by real yields and the dollar, not by equity breadth, and prone to sharp stop runs around 08:20 and 10:00 New York time.',
    drivers: ['Real yields and Federal Reserve path', 'US dollar', 'Central-bank and Asian physical demand', 'Geopolitical risk'],
    weights: { structure: 1.05, value: 0.95, liquidity: 1.15, flow: 0.9, imbalance: 1.05, momentum: 1.0, intermarket: 0.7, macro: 1.3 },
    temper: 'Macro first. Wants to know who is trading: Asia, London or New York, and gives no weight to equity-index peers as confirmation.',
  },
};
export const DESK_KEYS = ['YM', 'NQ', 'ES', 'GC'];
// Every printed price is one the contract can trade at.
export const px = (d, v) => (Math.round(v / d.tick) * d.tick).toLocaleString('en-US', { minimumFractionDigits: d.dec, maximumFractionDigits: d.dec });
