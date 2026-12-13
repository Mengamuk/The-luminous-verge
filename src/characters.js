// Characters: attributes, injuries, knowledge, equipment effects, bestiary, recovery over time.
import { uid, assert, GameError, clamp } from './util.js';
import { makeItem } from './inventory.js';

const ATTRS = ['might', 'grit', 'wits', 'agility', 'nerve'];
export { ATTRS };

export function createCharacter(content, { playerId, name, background }) {
  const bg = content.config.characters.backgrounds[background];
  assert(bg, 'Choose a background.');
  assert(typeof name === 'string' && name.trim().length >= 2 && name.trim().length <= 24, 'Name must be 2-24 characters.');
  const base = { ...content.config.characters.baseAttributes };
  for (const [k, v] of Object.entries(bg.mods)) base[k] += v;
  const char = {
    id: uid('ch'), playerId, name: name.trim(), background,
    baseAttrs: base,
    inventory: [], equipment: { weapon: null, tool: null, armor: null, relic1: null, relic2: null },
    injuries: [], treatment: null, repairs: [],
    knowledge: {}, bestiary: {}, journal: { clues: {}, documents: {}, locations: {} },
    knownTiles: { [content.zone.map.start]: true },
    expeditionId: null, status: 'ok',
    settings: { fallback: content.config.combat.defaultFallback },
    stats: { searches: 0, victories: 0, escapes: 0, downed: 0 },
  };
  for (const [slot, defId] of Object.entries(content.config.characters.startingKit.equipment)) char.equipment[slot] = makeItem(content, defId);
  for (const defId of content.config.characters.startingKit.inventory) char.inventory.push(makeItem(content, defId));
  return char;
}

// ---- injuries and recovery ----------------------------------------------------------------------------

export function settleCharacter(content, char, now) {
  // temporary injuries heal on their own
  char.injuries = char.injuries.filter((inj) => !(inj.kind === 'temporary' && inj.healsAt != null && now >= inj.healsAt));
  // treatment completes
  if (char.treatment && now >= char.treatment.endsAt) {
    const inj = char.injuries.find((i) => i.iid === char.treatment.injuryIid);
    if (inj) {
      if (inj.kind === 'long') {
        inj.kind = 'temporary';
        inj.healsAt = now + content.ms(content.config.consequences.temporaryInjuryMs);
        inj.treated = true;
      } else char.injuries = char.injuries.filter((i) => i.iid !== inj.iid);
    }
    char.treatment = null;
  }
  // gear repairs complete
  const done = char.repairs.filter((r) => now >= r.endsAt);
  for (const r of done) {
    const item = Object.values(char.equipment).find((e) => e && e.iid === r.itemIid);
    if (item) item.durability = r.toDurability;
  }
  char.repairs = char.repairs.filter((r) => now < r.endsAt);
  return char;
}

export function addInjury(content, char, injuryId, now) {
  const def = content.injuries[injuryId];
  assert(def, `Unknown injury ${injuryId}`, 500);
  const inj = { iid: uid('inj'), id: injuryId, kind: def.kind, since: now };
  if (def.kind === 'temporary') inj.healsAt = now + content.ms(def.durationMs ?? content.config.consequences.temporaryInjuryMs);
  char.injuries.push(inj);
  return inj;
}

export function startTreatment(content, char, injuryIid, now) {
  assert(!char.treatment, 'A treatment is already in progress.');
  assert(!char.expeditionId, 'Medics cannot treat someone who is out in the Verge.');
  const inj = char.injuries.find((i) => i.iid === injuryIid);
  assert(inj, 'No such injury.');
  char.treatment = { injuryIid, startedAt: now, endsAt: now + content.ms(content.config.time.treatmentMs) };
  return char.treatment;
}

export function startRepair(content, char, slot, now) {
  const item = char.equipment[slot];
  assert(item && item.kind === 'equipment', 'Nothing to repair there.');
  const max = content.equipment[item.defId].durability;
  assert(item.durability < max, 'That is already in good order.');
  assert(!char.expeditionId, 'Repairs happen at camp.');
  assert(!char.repairs.some((r) => r.itemIid === item.iid), 'Already being repaired.');
  const points = max - item.durability;
  const endsAt = now + content.ms(content.config.time.repairMsPerPoint) * points;
  char.repairs.push({ itemIid: item.iid, startedAt: now, endsAt, toDurability: max });
  return endsAt;
}

// ---- derived stats ------------------------------------------------------------------------------------

const isBroken = (item) => item && item.kind === 'equipment' && item.durability <= 0;
const activeGear = (char, slot) => { const i = char.equipment[slot]; return i && !isBroken(i) && !char.repairs.some((r) => r.itemIid === i.iid) ? i : null; };

export function effectiveAttrs(content, char) {
  const a = { ...char.baseAttrs };
  for (const inj of char.injuries) for (const [k, v] of Object.entries(content.injuries[inj.id].mods || {})) a[k] = (a[k] ?? 0) + v;
  const armor = activeGear(char, 'armor');
  if (armor) for (const [k, v] of Object.entries(content.equipment[armor.defId].attrMods || {})) a[k] = (a[k] ?? 0) + v;
  for (const k of ATTRS) a[k] = Math.max(1, a[k]);
  return a;
}

export function maxHp(content, char) {
  const a = effectiveAttrs(content, char);
  const c = content.config.combat;
  let hp = c.hpBase + a.grit * c.hpPerGrit;
  for (const inj of char.injuries) hp += content.injuries[inj.id].maxHp || 0;
  return Math.max(10, Math.round(hp));
}

export function maxFocus(content, char) {
  const a = effectiveAttrs(content, char);
  return Math.max(1, Math.round(content.config.combat.focusBase + a.wits * content.config.combat.focusPerWits));
}

export function weaponStats(content, char) {
  const w = activeGear(char, 'weapon');
  if (!w) return { power: 2, damageType: 'blunt', accuracy: -0.05, name: 'bare hands', iid: null };
  const d = content.equipment[w.defId];
  return { power: d.power, damageType: d.damageType, accuracy: d.accuracy || 0, name: d.name, iid: w.iid };
}

export function defenceOf(content, char) {
  const a = activeGear(char, 'armor');
  return a ? content.equipment[a.defId].defence : 0;
}
export const hasLight = (content, char) => { const t = activeGear(char, 'tool'); return !!(t && content.equipment[t.defId].light); };

export function knowledgeLevel(content, char, relicId) {
  return char.knowledge[relicId] ?? content.relics[relicId].knowledge.initial;
}

export function raiseKnowledge(content, char, relicId, level) {
  const max = content.relics[relicId].knowledge.max;
  const cur = knowledgeLevel(content, char, relicId);
  if (level > cur) char.knowledge[relicId] = Math.min(level, max);
  return char.knowledge[relicId] ?? cur;
}

// Examining is the only knowledge source available to every character at any time: it reveals tier 1 only.
export function examineRelic(content, char, iid) {
  const item = char.inventory.find((i) => i.iid === iid) || Object.values(char.equipment).find((e) => e && e.iid === iid);
  assert(item && item.kind === 'relic', 'That is not a relic.');
  const before = knowledgeLevel(content, char, item.defId);
  const after = Math.max(before, Math.min(1, content.relics[item.defId].knowledge.max));
  char.knowledge[item.defId] = after;
  return { before, after, needsResearch: after < content.relics[item.defId].knowledge.max };
}

// What the player is allowed to see about a relic, given their knowledge.
export function relicView(content, char, item) {
  const def = content.relics[item.defId];
  const k = knowledgeLevel(content, char, item.defId);
  const view = {
    iid: item.iid, defId: item.defId, kind: 'relic', name: def.name, rarity: def.rarity, art: def.art,
    description: def.description, knowledge: k, maxKnowledge: def.knowledge.max,
    lore: def.lore.slice(0, k), abilities: [], passive: null, unknownRemaining: Math.max(0, def.lore.length - k),
    inert: def.inert && k >= 2 ? true : undefined,
  };
  const abilities = [def.ability, def.secondAbility].filter(Boolean);
  for (const ab of abilities) if (k >= ab.minKnowledge) view.abilities.push({ id: ab.id, name: ab.name, text: ab.text, uses: ab.usesPerCombat, instant: !!ab.instant });
  if (def.passive && k >= def.passive.minKnowledge) view.passive = { id: def.passive.id, name: def.passive.name, text: def.passive.text };
  return view;
}

export function equippedPassives(content, char) {
  const out = [];
  for (const slot of ['relic1', 'relic2']) {
    const it = char.equipment[slot];
    if (!it) continue;
    const def = content.relics[it.defId];
    if (def.passive && knowledgeLevel(content, char, it.defId) >= def.passive.minKnowledge) out.push(def.passive.effect.type);
  }
  return out;
}

// Combat-usable skills: base + weapon + tool, only from gear that is not broken/under repair.
export function availableSkills(content, char) {
  const ids = ['attack', 'steady_breath'];
  for (const slot of ['weapon', 'tool']) {
    const g = activeGear(char, slot);
    if (g) for (const s of content.equipment[g.defId].skills || []) if (!ids.includes(s)) ids.push(s);
  }
  return ids;
}

export function relicAbilities(content, char) {
  const out = [];
  for (const slot of ['relic1', 'relic2']) {
    const it = char.equipment[slot];
    if (!it) continue;
    const def = content.relics[it.defId];
    const k = knowledgeLevel(content, char, it.defId);
    for (const ab of [def.ability, def.secondAbility].filter(Boolean)) if (k >= ab.minKnowledge) out.push({ relicIid: it.iid, relicId: it.defId, ability: ab });
  }
  return out;
}

// ---- bestiary -----------------------------------------------------------------------------------------

export function bestiaryEntry(char, creatureId) {
  return (char.bestiary[creatureId] ??= { seen: 0, defeated: 0, fled: 0, discovered: { resist: {} }, notes: [] });
}

export function bestiaryView(content, char) {
  const out = {};
  for (const [id, cr] of Object.entries(content.creatures)) {
    const e = char.bestiary[id];
    if (!e) { out[id] = { id, known: false }; continue; }
    const unlocked = cr.notes.filter((n) => (n.unlock === 'seen' && e.seen > 0) || (n.unlock === 'defeated' && (e.defeated > 0)));
    out[id] = {
      id, known: true, name: cr.name, tagline: cr.tagline, threat: cr.threat, portrait: cr.portrait,
      seen: e.seen, defeated: e.defeated, fled: e.fled,
      notes: [...unlocked.map((n) => n.text), ...e.notes],
      resist: e.discovered.resist,
    };
  }
  return out;
}

export function characterView(content, char, now) {
  settleCharacter(content, char, now);
  const attrs = effectiveAttrs(content, char);
  const inv = char.inventory.map((it) => itemView(content, char, it));
  return {
    id: char.id, name: char.name, background: char.background, status: char.status,
    attrs, baseAttrs: char.baseAttrs, maxHp: maxHp(content, char), maxFocus: maxFocus(content, char),
    defence: defenceOf(content, char), weapon: weaponStats(content, char),
    inventory: inv, slots: { used: char.inventory.length, capacity: content.config.inventory.slots },
    equipment: Object.fromEntries(Object.entries(char.equipment).map(([s, it]) => [s, it ? itemView(content, char, it) : null])),
    injuries: char.injuries.map((i) => ({ iid: i.iid, id: i.id, name: content.injuries[i.id].name, kind: i.kind, text: content.injuries[i.id].text, healsAt: i.healsAt ?? null, treated: !!i.treated, mods: content.injuries[i.id].mods })),
    treatment: char.treatment, repairs: char.repairs,
    expeditionId: char.expeditionId, settings: char.settings,
    skills: availableSkills(content, char).map((id) => ({ id, ...pickSkill(content.skills[id]) })),
    journal: char.journal, stats: char.stats,
  };
}
const pickSkill = (s) => ({ name: s.name, text: s.text, cost: s.cost || 0 });

export function itemView(content, char, it) {
  if (it.kind === 'relic') return relicView(content, char, it);
  const def = content.itemDef(it.defId);
  const v = { iid: it.iid, defId: it.defId, kind: it.kind, name: def.name, description: def.description };
  if (it.kind === 'equipment') { v.durability = it.durability; v.maxDurability = def.durability; v.slot = def.slot || 'tool'; v.broken = it.durability <= 0; v.stats = { power: def.power, defence: def.defence, damageType: def.damageType, skills: (def.skills || []).map((s) => content.skills[s].name) }; }
  if (it.kind === 'consumable') v.effect = def.action.name;
  if (it.kind === 'specimen') v.perishable = !!def.perishable;
  return v;
}

export { GameError, clamp };
