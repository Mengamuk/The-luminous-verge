// Terrain-specific discovery tables. All numbers come from config + zone data.
import { availabilityFraction } from './tiles.js';

const CATS = ['nothing', 'commonRelic', 'specimen', 'clue', 'uncommonRelic'];

// Effective probabilities for a search on a tile at a given availability fraction (0..1).
// Each non-"nothing" weight = base * terrain mod, normalised against the undepleted total, then
// scaled by a depletion multiplier (floor + (1-floor) * fraction). "nothing" absorbs the rest.
// At full availability on a mod=1 terrain these equal the configured base weights exactly (50/30/10/7/3).
export function discoveryProbabilities(content, terrain, fraction) {
  const { baseWeights, availabilityFloor } = content.config.discovery;
  const mult = availabilityFloor + (1 - availabilityFloor) * fraction;
  const modded = {};
  for (const c of CATS) if (c !== 'nothing') modded[c] = baseWeights[c] * (terrain.mods?.[c] ?? 1);
  const undepleted = baseWeights.nothing + Object.values(modded).reduce((a, b) => a + b, 0);
  const p = {};
  let sum = 0;
  for (const [c, w] of Object.entries(modded)) { p[c] = (w * mult) / undepleted; sum += p[c]; }
  p.nothing = 1 - sum;
  return p;
}

export function rollCategory(content, rng, terrain, fraction) {
  return rng.weighted(discoveryProbabilities(content, terrain, fraction)) ?? 'nothing';
}

// Returns {category, kind, defId?, clueId?, text}
export function rollSearchResult({ content, rng, terrain, fraction, knownClues = new Set() }) {
  const category = rollCategory(content, rng, terrain, fraction);
  const flavour = (cat) => rng.pick(content.zone.searchText[cat] || ['']);
  if (category === 'nothing') return { category, kind: 'nothing', text: flavour('nothing') };
  const pool = terrain.pools[category];
  if (category === 'clue') {
    const unknown = Object.fromEntries(Object.entries(pool).filter(([id]) => !knownClues.has(id)));
    const choices = Object.keys(unknown).length ? unknown : pool;
    const clueId = rng.weighted(choices);
    return { category, kind: 'clue', clueId, repeat: knownClues.has(clueId), text: flavour('clue') };
  }
  const defId = rng.weighted(pool);
  return { category, kind: category === 'specimen' ? 'specimen' : 'relic', defId, text: flavour(category) };
}

export function rollEncounter({ content, rng, terrain }) {
  if (!terrain.encounters || !rng.chance(terrain.encounterChance ?? 0)) return null;
  return rng.weighted(terrain.encounters);
}

export { availabilityFraction };
