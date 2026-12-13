// Small shared helpers: seeded RNG (serialisable), clock, id generation.

export function mulberry32(seed) {
  let s = seed >>> 0;
  const rng = {
    get state() { return s; },
    set state(v) { s = v >>> 0; },
    next() {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    chance(p) { return rng.next() < p; },
    int(min, max) { return min + Math.floor(rng.next() * (max - min + 1)); },
    range(min, max) { return min + rng.next() * (max - min); },
    pick(arr) { return arr[Math.floor(rng.next() * arr.length)]; },
    // weights: { key: weight } -> key (or null if all zero)
    weighted(weights) {
      const entries = Object.entries(weights).filter(([, w]) => w > 0);
      const total = entries.reduce((a, [, w]) => a + w, 0);
      if (total <= 0) return null;
      let r = rng.next() * total;
      for (const [k, w] of entries) { r -= w; if (r <= 0) return k; }
      return entries[entries.length - 1][0];
    },
  };
  return rng;
}

export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function createClock(offsetMs = 0) {
  return {
    offset: offsetMs,
    now() { return Date.now() + this.offset; },
    advance(ms) { this.offset += ms; },
  };
}

export function manualClock(start = Math.floor(1_700_000_000_000 / 86400000) * 86400000 + 3600000) {
  return { t: start, now() { return this.t; }, advance(ms) { this.t += ms; }, offset: 0 };
}

let counter = 0;
export function uid(prefix = 'id') {
  counter++;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const clone = (o) => JSON.parse(JSON.stringify(o));
export class GameError extends Error {
  constructor(message, status = 400, code = 'bad_request') { super(message); this.status = status; this.code = code; }
}
export function assert(cond, message, status = 400, code) { if (!cond) throw new GameError(message, status, code); }
