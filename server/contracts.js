// Contract specs follow CME micro and E-mini futures (tick size, $ per tick).
// Prices are synthetic: `p` is only the level the simulated market starts near.
export const MARKETS = {
  ES: { name: 'S&P 500', p: 6850, tick: 0.25, vol: 0.00004 },
  NQ: { name: 'Nasdaq-100', p: 25400, tick: 0.25, vol: 0.00005 },
  CL: { name: 'WTI Crude Oil', p: 64.2, tick: 0.01, vol: 0.00012 },
  GC: { name: 'Gold', p: 4210, tick: 0.1, vol: 0.00005 },
};

export const CONTRACTS = [
  { s: 'ES', m: 'ES', n: 'E-mini S&P 500', tv: 12.5, comm: 2.25, max: 5 },
  { s: 'MES', m: 'ES', n: 'Micro E-mini S&P 500', tv: 1.25, comm: 0.62, max: 50 },
  { s: 'NQ', m: 'NQ', n: 'E-mini Nasdaq-100', tv: 5, comm: 2.25, max: 5 },
  { s: 'MNQ', m: 'NQ', n: 'Micro E-mini Nasdaq-100', tv: 0.5, comm: 0.62, max: 50 },
  { s: 'MCL', m: 'CL', n: 'Micro WTI Crude Oil', tv: 1, comm: 0.62, max: 50 },
  { s: 'MGC', m: 'GC', n: 'Micro Gold', tv: 1, comm: 0.62, max: 50 },
];

export const CB = Object.fromEntries(CONTRACTS.map((c) => [c.s, c]));
export const tickOf = (c) => MARKETS[c.m].tick;
export const pv = (c) => c.tv / tickOf(c); // dollars per 1.0 price move
export const rt = (c, v) => +(Math.round(v / tickOf(c)) * tickOf(c)).toFixed(2);

export const DIVISIONS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'];
// League points for 1st, 2nd, 3rd... within a division each week. Lower finishes score 0.
export const POINTS = [25, 20, 16, 13, 11, 9, 8, 7, 6, 5, 4, 3, 2, 1];
export const MOVE = 3; // promoted / relegated per division at season end

export const RULES = { start: 50000, dll: 2000, tdd: 2500 };

export const dayKey = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
