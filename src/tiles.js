// Tile data + hidden availability + daily regeneration. Server-time only.
import { hashString, clamp } from './util.js';

export const dayIndex = (content, now) =>
  Math.floor((now + content.ms(content.config.time.dayStartOffsetMs)) / content.ms(content.config.time.dayLengthMs));

export function terrainOf(content, tileId) {
  const tile = content.tiles[tileId];
  if (!tile) return null;
  return { id: tile.terrain, ...content.zone.terrains[tile.terrain] };
}

export function tileName(content, tileId) {
  const named = content.zone.map.names?.[tileId];
  if (named) return named;
  const t = terrainOf(content, tileId);
  if (!t) return tileId;
  if (t.names?.length) return t.names[hashString(tileId) % t.names.length];
  return t.name;
}

export const isPassable = (content, tileId) => !!content.tiles[tileId] && terrainOf(content, tileId).passable !== false;
export const isSearchable = (content, tileId) => isPassable(content, tileId) && terrainOf(content, tileId).searchable !== false && !terrainOf(content, tileId).safe;

export function neighbours(content, tileId) {
  const { x, y } = content.tiles[tileId];
  return [[0, -1], [1, 0], [0, 1], [-1, 0]]
    .map(([dx, dy]) => `${x + dx},${y + dy}`)
    .filter((id) => isPassable(content, id));
}

export function capacityOf(content, tileId) {
  const t = terrainOf(content, tileId);
  return t.capacity ?? content.config.discovery.defaultCapacity;
}
export function regenOf(content, tileId) {
  const t = terrainOf(content, tileId);
  return Math.max(t.regenPerDay ?? content.config.discovery.defaultRegenPerDay, 0.01); // never zero: tiles never permanently deplete
}

// Initial hidden availability: deterministic per tile, slightly below capacity so tiles are not all identical.
function initialAvailability(content, tileId) {
  const cap = capacityOf(content, tileId);
  const v = content.config.discovery.capacityVariance;
  const r = (hashString('avail:' + tileId) % 1000) / 1000;
  return cap * (1 - v * r);
}

// Returns the persisted state for a tile after applying any pending daily regeneration.
export function getTileState(world, content, tileId, now) {
  const today = dayIndex(content, now);
  let s = world.tiles[tileId];
  if (!s) {
    s = { available: initialAvailability(content, tileId), lastRegenDay: today, searches: 0 };
    world.tiles[tileId] = s;
    return s;
  }
  regenerate(content, tileId, s, today);
  return s;
}

export function regenerate(content, tileId, s, today) {
  const days = today - s.lastRegenDay;
  if (days > 0) {
    s.available = Math.min(capacityOf(content, tileId), s.available + regenOf(content, tileId) * days);
    s.lastRegenDay = today;
  }
  return s;
}

// Daily sweep (persisting regeneration for every touched tile). Lazy regen in getTileState is equivalent;
// this just keeps stored values current and is called by the server loop when the day changes.
export function dailyRegeneration(world, content, now) {
  const today = dayIndex(content, now);
  if (world.meta.lastSweepDay === today) return 0;
  let n = 0;
  for (const [id, s] of Object.entries(world.tiles)) { regenerate(content, id, s, today); n++; }
  world.meta.lastSweepDay = today;
  return n;
}

export const availabilityFraction = (content, tileId, s) => clamp(s.available / capacityOf(content, tileId), 0, 1);

export function consumeAvailability(content, tileId, s) {
  s.available = Math.max(0, s.available - content.config.discovery.searchCost);
  s.searches++;
}

// Qualitative reading only; the number stays hidden. Needs a survey instrument to be shown.
export function availabilityBand(fraction) {
  if (fraction > 0.8) return 'untouched';
  if (fraction > 0.55) return 'lightly searched';
  if (fraction > 0.3) return 'picked over';
  return 'stripped bare';
}
