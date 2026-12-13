// Loads and validates all data-driven content. Fails loudly at startup on bad cross-references.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clone } from './util.js';

const DEFAULT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const stripDoc = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));

export function loadContent({ dir = DEFAULT_DIR, timeScale = 1, overrides = {} } = {}) {
  const config = readJson(join(dir, 'config.json'));
  const zone = readJson(join(dir, 'zone.json'));
  const relics = stripDoc(readJson(join(dir, 'relics.json')));
  const items = readJson(join(dir, 'items.json'));
  const creatures = stripDoc(readJson(join(dir, 'creatures.json')));
  const statuses = stripDoc(readJson(join(dir, 'statuses.json')));
  const skills = stripDoc(readJson(join(dir, 'skills.json')));
  const injuries = stripDoc(readJson(join(dir, 'injuries.json')));
  const locations = {};
  for (const f of readdirSync(join(dir, 'locations')).filter((f) => f.endsWith('.json'))) {
    const loc = readJson(join(dir, 'locations', f));
    locations[loc.id] = loc;
  }

  deepMerge(config, overrides);

  const content = {
    config, zone, relics, creatures, statuses, skills, injuries, locations,
    specimens: stripDoc(items.specimens),
    equipment: stripDoc(items.equipment),
    consumables: stripDoc(items.consumables),
    timeScale,
  };

  // Time scaling for dev/demo play: every duration shrinks, "a day" shrinks with it.
  // Combat decision timers are NOT scaled (they are human-reaction-time, not world time).
  content.ms = (ms) => Math.max(1, Math.round(ms / timeScale));
  content.hoursMs = (h) => content.ms(h * 3600000);

  content.itemDef = (defId) =>
    content.relics[defId] ? { ...content.relics[defId], kind: 'relic' }
      : content.specimens[defId] ? { ...content.specimens[defId], kind: 'specimen' }
        : content.equipment[defId] ? { ...content.equipment[defId], kind: 'equipment' }
          : content.consumables[defId] ? { ...content.consumables[defId], kind: 'consumable' }
            : null;

  buildMap(content);
  validate(content);
  return content;
}

function deepMerge(target, src) {
  for (const [k, v] of Object.entries(src || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) { target[k] ??= {}; deepMerge(target[k], v); } else target[k] = v;
  }
}

function buildMap(content) {
  const { zone } = content;
  const rows = zone.map.rows;
  const tiles = {};
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      const terrainId = zone.map.legend[rows[y][x]];
      const id = `${x},${y}`;
      tiles[id] = { id, x, y, terrain: terrainId };
    }
  }
  content.tiles = tiles;
  content.mapSize = { w: rows[0].length, h: rows.length };
}

function validate(c) {
  const errs = [];
  const need = (cond, msg) => { if (!cond) errs.push(msg); };
  const w = c.config.discovery.baseWeights;
  need(Object.keys(w).sort().join() === ['clue', 'commonRelic', 'nothing', 'specimen', 'uncommonRelic'].sort().join(), 'discovery.baseWeights keys');

  for (const [tid, t] of Object.entries(c.zone.terrains)) {
    if (t.passable === false || t.searchable === false) continue;
    for (const [cat, pool] of Object.entries(t.pools || {})) {
      for (const id of Object.keys(pool)) {
        if (cat === 'clue') need(c.zone.clues[id], `terrain ${tid} clue ${id} missing`);
        else need(c.itemDef(id), `terrain ${tid} pool ${cat} item ${id} missing`);
      }
    }
    for (const g of Object.keys(t.encounters || {})) need(c.zone.encounterGroups[g], `terrain ${tid} encounter ${g} missing`);
    for (const cat of Object.keys(w)) if (cat !== 'nothing') need(t.pools?.[cat], `terrain ${tid} lacks pool ${cat}`);
  }
  for (const [id, tile] of Object.entries(c.tiles)) need(c.zone.terrains[tile.terrain], `tile ${id} unknown terrain ${tile.terrain}`);
  need(c.tiles[c.zone.map.start]?.terrain === 'landing', 'start tile must be landing');

  for (const [gid, g] of Object.entries(c.zone.encounterGroups))
    for (const m of g.members) need(c.creatures[typeof m === 'string' ? m : m.id], `group ${gid} unknown creature`);

  for (const [cid, cr] of Object.entries(c.creatures)) {
    for (const a of Object.keys(cr.actions)) {
      for (const s of cr.actions[a].statuses || []) need(c.statuses[s.id], `creature ${cid} action ${a} status ${s.id}`);
    }
    for (const l of cr.loot) need(c.specimens[l.item], `creature ${cid} loot ${l.item} missing`);
    for (const rule of cr.ai.rules) {
      const opts = rule.do.pick || [rule.do];
      for (const o of opts) if (o.action) need(cr.actions[o.action], `creature ${cid} ai action ${o.action} missing`);
    }
    for (const [sid] of Object.entries(cr.statusResist || {})) need(c.statuses[sid], `creature ${cid} statusResist ${sid}`);
  }
  for (const [id, e] of Object.entries(c.equipment)) for (const s of e.skills || []) need(c.skills[s], `equipment ${id} skill ${s}`);
  for (const [id, r] of Object.entries(c.relics)) {
    need(r.knowledge && r.lore, `relic ${id} knowledge/lore`);
    for (const st of r.ability?.effect?.statuses || []) need(c.statuses[st.id], `relic ${id} status ${st.id}`);
  }
  for (const k of ['weapon', 'tool', 'armor']) need(c.config.characters.startingKit.equipment[k], `starting ${k}`);
  for (const id of Object.values(c.config.characters.startingKit.equipment)) need(c.equipment[id], `starting kit ${id}`);
  for (const id of c.config.characters.startingKit.inventory) need(c.consumables[id], `starting inv ${id}`);

  for (const [lid, loc] of Object.entries(c.locations)) {
    need(c.tiles[loc.anchorTile], `location ${lid} anchorTile`);
    need(loc.scenes[loc.startScene], `location ${lid} startScene`);
    const checkEffects = (list, where) => {
      for (const e of list || []) {
        if (e.type === 'goto') need(loc.scenes[e.scene], `${where}: goto ${e.scene}`);
        if (e.type === 'document') need(loc.documents[e.id], `${where}: document ${e.id}`);
        if (e.type === 'object') need(loc.objects[e.id], `${where}: object ${e.id}`);
        if (e.type === 'encounter') need(c.zone.encounterGroups[e.group], `${where}: encounter ${e.group}`);
        if (e.type === 'check') { checkEffects(e.success, where); checkEffects(e.failure, where); }
        if (e.onVictory) checkEffects(e.onVictory, where);
        if (e.onEscape) checkEffects(e.onEscape, where);
      }
    };
    for (const [sid, s] of Object.entries(loc.scenes)) for (const ch of s.choices) checkEffects(ch.effects, `${lid}/${sid}/${ch.id}`);
    for (const [oid, o] of Object.entries(loc.objects)) need(c.itemDef(o.def), `location ${lid} object ${oid}`);
    for (const [did, d] of Object.entries(loc.documents)) {
      if (d.grantsKnowledge) need(c.relics[d.grantsKnowledge.relic], `document ${did} grants unknown relic`);
      if (d.bestiary) need(c.creatures[d.bestiary.creature], `document ${did} bestiary creature`);
    }
    need(c.zone.encounterGroups[loc.wake.group], `location ${lid} wake group`);
  }
  for (const [id, cl] of Object.entries(c.zone.clues)) {
    if (cl.bestiary) need(c.creatures[cl.bestiary.creature], `clue ${id} bestiary creature`);
    if (cl.reveals?.location) need(c.locations[cl.reveals.location], `clue ${id} reveals unknown location`);
  }
  if (errs.length) throw new Error('Content validation failed:\n - ' + errs.join('\n - '));
}

export { clone };
