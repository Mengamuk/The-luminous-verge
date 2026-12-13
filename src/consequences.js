// What a fight costs you: injuries (temporary / long-lasting), possible death, equipment wear, loot.
// Tuned in config.consequences and data/injuries.json. Deliberately forgiving in the first zone.
import { addInjury, bestiaryEntry } from './characters.js';
import { makeItem } from './inventory.js';

export function rollInjury(content, rng, char, tags, longChance, now) {
  const kind = rng.chance(longChance) ? 'long' : 'temporary';
  let options = Object.entries(content.injuries).filter(([, d]) => d.kind === kind && d.tags.some((t) => tags.includes(t)));
  if (!options.length) options = Object.entries(content.injuries).filter(([, d]) => d.kind === 'temporary');
  // avoid stacking the same injury twice
  const fresh = options.filter(([id]) => !char.injuries.some((i) => i.id === id));
  const [id] = rng.pick(fresh.length ? fresh : options);
  return addInjury(content, char, id, now);
}

// Aggregate injury profile of everything that was fighting.
function profile(content, combat) {
  const ids = [...new Set(combat.enemyIds.map((id) => combat.combatants[id].creatureId))];
  const tags = new Set(); let longChance = 0; let deathChance = 0;
  for (const id of ids) {
    const inj = content.creatures[id].injury || {};
    (inj.tags || []).forEach((t) => tags.add(t));
    longChance = Math.max(longChance, inj.longChance || 0);
    deathChance = Math.max(deathChance, inj.deathChance || 0);
  }
  return { tags: [...tags], longChance, deathChance };
}

// Returns report lines. `chars` maps charId -> character.
export function applyCombatConsequences({ content, rng, now, combat, chars }) {
  const cfg = content.config.consequences;
  const result = combat.result;
  const out = [];
  const prof = profile(content, combat);
  const died = [];

  for (const [charId, ch] of Object.entries(chars)) {
    const used = result.usedItems.filter((u) => u.charId === charId).map((u) => u.iid);
    ch.inventory = ch.inventory.filter((i) => !used.includes(i.iid));
    if (used.length) out.push(`${ch.name} used ${used.length} consumable${used.length > 1 ? 's' : ''}.`);

    // equipment wear
    const wear = result.wear[charId] || { weapon: 0, armor: 0 };
    for (const slot of ['weapon', 'armor']) {
      const item = ch.equipment[slot];
      const n = wear[slot] || 0;
      if (item && n > 0) {
        const was = item.durability;
        item.durability = Math.max(0, item.durability - n);
        out.push(item.durability === 0 && was > 0
          ? `${content.equipment[item.defId].name} breaks! It needs repair before it is any use.`
          : `${content.equipment[item.defId].name} is worn (${item.durability}/${content.equipment[item.defId].durability}).`);
      }
    }

    // bestiary
    for (const cid of new Set(combat.enemyIds.map((id) => combat.combatants[id].creatureId))) {
      const e = bestiaryEntry(ch, cid);
      e.seen++;
      e.defeated += result.killed.filter((k) => k === cid).length;
      e.fled += result.fled.filter((k) => k === cid).length;
      Object.assign(e.discovered.resist, result.discovered[cid]?.resist || {});
    }

    // injuries
    const hp = result.hp[charId];
    const wasDowned = result.downed.includes(charId);
    const frac = hp / combat.combatants[`p_${charId}`].maxHp;
    if (wasDowned) {
      ch.stats.downed++;
      if (rng.chance(cfg.downedInjuryChance)) {
        const inj = rollInjury(content, rng, ch, prof.tags, prof.longChance, now);
        out.push(`${ch.name} was knocked out and wakes with: ${content.injuries[inj.id].name}${inj.kind === 'long' ? ' (long-lasting: needs treatment)' : ''}.`);
      }
      if (cfg.deathEnabled && prof.deathChance > 0 && rng.chance(prof.deathChance * cfg.deathChanceScale)) {
        ch.status = 'dead'; died.push(charId);
        out.push(`${ch.name} did not wake up.`);
      }
    } else if (frac < cfg.woundedThreshold && rng.chance(cfg.woundedInjuryChance)) {
      const inj = rollInjury(content, rng, ch, prof.tags, 0, now);
      out.push(`${ch.name} limps away with: ${content.injuries[inj.id].name}.`);
    }
    if (result.outcome === 'victory' || result.outcome === 'fled') ch.stats.victories++;
    if (result.outcome === 'escaped') ch.stats.escapes++;
  }
  return { lines: out, died };
}

// Loot from kills, plus things caught in a Mossback's moss.
export function rollLoot({ content, rng, combat, terrain }) {
  const items = [];
  const lines = [];
  for (const cid of combat.result.killed) {
    const cr = content.creatures[cid];
    for (const l of cr.loot) if (rng.chance(l.chance)) items.push(makeItem(content, l.item));
    if (cr.carry && rng.chance(cr.carry.chance)) {
      const pool = terrain?.pools?.[cr.carry.pool] || content.zone.terrains.ruined_station.pools[cr.carry.pool];
      items.push(makeItem(content, rng.weighted(pool)));
      lines.push(cr.carry.text);
    }
  }
  for (const d of combat.result.carryDrops) {
    const pool = terrain?.pools?.[d.pool] || content.zone.terrains.ruined_station.pools[d.pool];
    items.push(makeItem(content, rng.weighted(pool)));
  }
  return { items, lines };
}
