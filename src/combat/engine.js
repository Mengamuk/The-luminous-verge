// Shared turn-based combat engine. Both control modes (cooperative / expedition leader) use exactly this code;
// the only difference is who is allowed to submit an action for which combatant (combat.controllers).
// Everything here is deterministic given the RNG and is server-authoritative: the client only submits intentions.
import { clamp } from '../util.js';
import {
  effectiveAttrs, maxHp, maxFocus, weaponStats, defenceOf, hasLight, availableSkills, relicAbilities, knowledgeLevel,
} from '../characters.js';
import { chooseIntent, pickTarget, fallbackAction, present, hasStatus, statusFlags, isCornered } from './ai.js';

const MODES = ['cooperative', 'leader'];

// ============================================================================================================
// Creation
// ============================================================================================================
export function createCombat(ctx, p) {
  const { content } = ctx;
  assert(MODES.includes(p.mode), 'Unknown control mode');
  const cfg = content.config.combat;
  const combat = {
    id: p.id, expeditionId: p.expeditionId, mode: p.mode, leaderId: p.leaderId,
    round: 0, phase: 'input', deadline: null, timerMs: p.timerMs ?? cfg.decisionTimerMs,
    combatants: {}, partyIds: [], enemyIds: [], controllers: {},
    log: [], outcome: null, createdAt: p.now, endedAt: null,
    objective: p.objective ? { ...p.objective, progress: 0 } : null,
    terrain: { id: p.terrain?.id || null, confined: !!p.terrain?.confined },
    groupId: p.groupId, decoy: null, intelRound: 0, noise: 0, escapeFailures: 0,
    discovered: {}, killed: [], fledEnemies: [], usedItems: [], result: null, afterCombat: p.afterCombat || null,
    lastResolvedAt: null,
  };

  for (const m of p.party) {
    const c = buildPartyCombatant(content, m.char, m.hp, m.playerId);
    combat.combatants[c.id] = c; combat.partyIds.push(c.id);
    combat.controllers[c.id] = p.mode === 'leader' ? p.leaderId : m.playerId;
  }

  const group = content.zone.encounterGroups[p.groupId];
  const scale = 1 + cfg.partyHpScalePerExtraMember * (p.party.length - 1);
  let n = 0;
  const specs = [];
  for (const m of group.members) {
    const id = typeof m === 'string' ? m : m.id;
    const count = typeof m === 'string' ? 1 : ctx.rng.int(m.count[0], m.count[1]);
    for (let i = 0; i < count; i++) specs.push(id);
  }
  const counts = specs.reduce((a, id) => ((a[id] = (a[id] || 0) + 1), a), {});
  const seen = {};
  for (const creatureId of specs) {
    seen[creatureId] = (seen[creatureId] || 0) + 1;
    const e = buildEnemy(content, creatureId, `e${++n}`, scale, counts[creatureId] > 1 ? String.fromCharCode(64 + seen[creatureId]) : null, !!group.awake);
    combat.combatants[e.id] = e; combat.enemyIds.push(e.id);
  }

  // what the party already knows
  for (const m of p.party) for (const [cid, entry] of Object.entries(m.char.bestiary)) {
    const d = (combat.discovered[cid] ??= { resist: {} });
    Object.assign(d.resist, entry.discovered?.resist || {});
  }
  for (const id of new Set(specs)) combat.discovered[id] ??= { resist: {} };

  const first = content.creatures[specs[0]];
  log(combat, first.intro, 'intro');
  return combat;
}

function assert(c, m) { if (!c) throw new Error(m); }

export function buildPartyCombatant(content, char, hp, playerId) {
  const attrs = effectiveAttrs(content, char);
  const mh = maxHp(content, char);
  const mf = maxFocus(content, char);
  const w = weaponStats(content, char);
  const relics = relicAbilities(content, char);
  const relicUses = {};
  for (const r of relics) relicUses[r.ability.id] = r.ability.usesPerCombat;
  return {
    id: `p_${char.id}`, side: 'party', name: char.name, charId: char.id, playerId,
    hp: clamp(hp ?? mh, 0, mh), maxHp: mh, focus: Math.min(mf, 2), maxFocus: mf,
    attrs, accuracy: 0, evasion: 0.02 * Math.max(0, attrs.agility - 5), defence: defenceOf(content, char), basePower: 0,
    weapon: { power: w.power, type: w.damageType, accuracy: w.accuracy },
    skills: availableSkills(content, char),
    relics: relics.map((r) => ({ relicIid: r.relicIid, relicId: r.relicId, abilityId: r.ability.id })),
    relicUses,
    items: char.inventory.filter((i) => i.kind === 'consumable').map((i) => ({ iid: i.iid, defId: i.defId })),
    light: hasLight(content, char),
    statuses: [], alive: true, downed: hp === 0, fled: false, acted: false, guard: false, counterTone: false,
    fallback: char.settings?.fallback || content.config.combat.defaultFallback,
    action: null, wear: { weapon: 0, armor: 0 }, damageTaken: 0,
    escapeFailures: 0,
  };
}

function buildEnemy(content, creatureId, id, scale, suffix, awake = false) {
  const cr = content.creatures[creatureId];
  const s = cr.stats;
  const hp = cr.invulnerable ? s.hp : Math.max(1, Math.round(s.hp * scale));
  const e = {
    id, side: 'enemy', creatureId, name: suffix ? `${cr.name} ${suffix}` : cr.name,
    hp, maxHp: hp, focus: 0, maxFocus: 0,
    attrs: { might: s.might, grit: s.grit, wits: s.wits, agility: s.agility, nerve: s.nerve },
    accuracy: s.accuracy || 0, evasion: s.evasion || 0, defence: s.defence || 0, basePower: s.basePower,
    resist: cr.resist, statusResist: cr.statusResist || {},
    statuses: [], alive: true, fled: false, acted: false, provoked: false, failedFlees: 0,
    intent: null, guard: false, light: false, counterTone: false,
  };
  if (awake) e.provoked = true;
  if (cr.disposition === 'dormant' && !awake) e.statuses.push({ id: 'dormant', turns: -1, skipTick: false });
  return e;
}

// ============================================================================================================
// Round flow
// ============================================================================================================
const partyOf = (combat) => combat.partyIds.map((id) => combat.combatants[id]);
const enemiesOf = (combat) => combat.enemyIds.map((id) => combat.combatants[id]);

function log(combat, text, kind = 'info') {
  combat.log.push({ r: combat.round, t: text, k: kind });
  if (combat.log.length > 200) combat.log.splice(0, combat.log.length - 200);
}

function canAct(ctx, c) {
  if (!present(c) || c.downed) return false;
  return !statusFlags(ctx, c).has('cannotAct');
}

export function requiredActors(ctx, combat) {
  return partyOf(combat).filter((c) => canAct(ctx, c));
}

function startRound(ctx, combat, now) {
  const cfg = ctx.content.config.combat;
  combat.round++;
  combat.phase = 'input';
  log(combat, `Round ${combat.round}`, 'round');
  for (const c of Object.values(combat.combatants)) {
    c.acted = false; c.guard = false; c.action = null;
    if (c.side === 'party' && present(c) && combat.round > 1 && !c.downed) c.focus = Math.min(c.maxFocus, c.focus + cfg.focusRegenPerRound);
  }
  for (const e of enemiesOf(combat)) {
    e.intent = present(e) ? chooseIntent(ctx, combat, e) : null;
    if (present(e) && statusFlags(ctx, e).has('cannotAct')) log(combat, `${e.name} cannot act (${statusNames(ctx, e)}).`, 'status');
  }
  combat.deadline = now + combat.timerMs;
}

export function advance(ctx, combat, now) {
  let changed = false;
  for (let guard = 0; guard < 60 && !combat.outcome; guard++) {
    if (combat.round === 0) { startRound(ctx, combat, now); changed = true; }
    const needed = requiredActors(ctx, combat);
    const expired = now >= combat.deadline;
    for (const actor of needed) {
      if (actor.action) continue;
      const controller = combat.controllers[actor.id];
      const absent = ctx.content.config.combat.autoPlayOfflineImmediately && !ctx.isOnline(controller, now);
      if (expired || absent) {
        actor.action = fallbackAction(ctx, combat, actor, actor.fallback);
        actor.action.fallback = expired ? 'timeout' : 'offline';
        changed = true;
      }
    }
    if (needed.every((a) => a.action)) {
      resolveRound(ctx, combat, now);
      changed = true;
      if (!combat.outcome) startRound(ctx, combat, now);
      continue;
    }
    break;
  }
  return changed;
}

function actionPriority(ctx, actor, entry) {
  if (entry.kind === 'enemy') return ctx.content.creatures[actor.creatureId].actions[entry.actionId]?.priority || 0;
  const a = entry.action;
  if (a.type === 'skill') return ctx.content.skills[a.skillId].priority || 0;
  if (a.type === 'relic') return findAbility(ctx, actor, a)?.priority || 0;
  if (a.type === 'defend') return 5;
  if (a.type === 'item') return 1;
  if (a.type === 'escape') return -2;
  return 0;
}

function resolveRound(ctx, combat, now) {
  const cfg = ctx.content.config.combat;
  const entries = [];
  for (const p of partyOf(combat)) if (present(p) && !p.downed && p.action && p.action.type !== 'done') entries.push({ actor: p, kind: 'party', action: p.action });
  for (const p of partyOf(combat)) if (p.action?.type === 'done') p.acted = true;
  for (const e of enemiesOf(combat)) if (present(e) && e.intent) entries.push({ actor: e, kind: 'enemy', ...e.intent });
  for (const en of entries) {
    const status = [...en.actor.statuses].reduce((a, s) => a + (ctx.content.statuses[s.id].mods?.initiative || 0), 0);
    en.init = en.actor.attrs.agility + ctx.rng.int(0, cfg.initiativeRoll) + actionPriority(ctx, en.actor, en) * cfg.priorityStep + status;
  }
  entries.sort((a, b) => b.init - a.init || b.actor.attrs.agility - a.actor.attrs.agility || (a.actor.id < b.actor.id ? -1 : 1));

  for (const en of entries) {
    if (combat.outcome) break;
    const actor = en.actor;
    if (!present(actor) || (actor.side === 'party' && actor.downed)) continue;
    actor.acted = true;
    const flags = statusFlags(ctx, actor);
    if (flags.has('cannotAct')) { log(combat, `${actor.name} cannot act (${statusNames(ctx, actor)}).`, 'status'); continue; }
    let skip = 0;
    for (const s of actor.statuses) skip = Math.max(skip, ctx.content.statuses[s.id].skipChance || 0);
    if (skip && ctx.rng.chance(skip)) { log(combat, `${actor.name} loses the turn: ${statusNames(ctx, actor)}.`, 'status'); continue; }
    if (en.kind === 'enemy') runEnemy(ctx, combat, actor, en);
    else runParty(ctx, combat, actor, en.action);
    checkEnd(ctx, combat, now);
  }

  if (!combat.outcome) endOfRound(ctx, combat, now);
  combat.lastResolvedAt = now;
  if (combat.outcome) finish(ctx, combat, now);
}

function statusNames(ctx, c) { return c.statuses.map((s) => ctx.content.statuses[s.id].text || ctx.content.statuses[s.id].name).join(', ') || 'nothing'; }

function endOfRound(ctx, combat, now) {
  for (const c of Object.values(combat.combatants)) {
    if (!present(c)) continue;
    for (const s of c.statuses) {
      const def = ctx.content.statuses[s.id];
      if (def.tick && !(c.side === 'party' && c.downed)) {
        const dmg = def.tick.damage;
        log(combat, `${c.name} suffers from ${def.name.toLowerCase()} (${dmg} ${def.tick.type}).`, 'dot');
        damage(ctx, combat, c, dmg, def.tick.type, null, { dot: true });
      }
    }
    const next = [];
    for (const s of c.statuses) {
      if (s.pending) { s.pending = false; next.push(s); continue; }
      if (s.turns < 0) { next.push(s); continue; }
      if (s.skipTick) { s.skipTick = false; next.push(s); continue; }
      s.turns--;
      if (s.turns > 0) next.push(s);
      else log(combat, `${c.name} is no longer ${ctx.content.statuses[s.id].text || ctx.content.statuses[s.id].name.toLowerCase()}.`, 'status');
    }
    c.statuses = next;
    c.guard = false; c.counterTone = false;
  }
  if (combat.decoy && combat.round >= combat.decoy.until) { log(combat, 'The beetle winds down and stops.', 'info'); combat.decoy = null; }
  checkEnd(ctx, combat, now);
}

function checkEnd(ctx, combat, now) {
  if (combat.outcome) return;
  const party = partyOf(combat).filter((c) => !c.downed && present(c));
  if (!party.length) return setOutcome(combat, 'defeat', 'The party is down.');
  if (combat.objective?.type === 'escape') return;
  const foes = enemiesOf(combat).filter(present);
  if (!foes.length) setOutcome(combat, combat.killed.length ? 'victory' : 'fled', combat.killed.length ? 'The way is clear.' : 'Nothing is left to fight.');
}

function setOutcome(combat, outcome, text) { combat.outcome = outcome; log(combat, text, 'end'); }

function finish(ctx, combat, now) {
  combat.phase = 'done';
  combat.endedAt = now;
  const wear = {};
  const hp = {};
  const downed = [];
  for (const p of partyOf(combat)) {
    hp[p.charId] = p.hp;
    wear[p.charId] = p.wear;
    if (p.downed) downed.push(p.charId);
  }
  combat.result = {
    outcome: combat.outcome, killed: [...combat.killed], fled: [...combat.fledEnemies],
    usedItems: [...combat.usedItems], wear, hp, downed, noise: combat.noise, discovered: combat.discovered,
    carryDrops: combat.carryDrops || [],
  };
}

// ============================================================================================================
// Submission
// ============================================================================================================
function findAbility(ctx, actor, a) {
  const rel = actor.relics.find((r) => r.relicIid === a.relicIid && r.abilityId === a.abilityId);
  if (!rel) return null;
  const def = ctx.content.relics[rel.relicId];
  return [def.ability, def.secondAbility].filter(Boolean).find((x) => x.id === a.abilityId) || null;
}

export function canControl(combat, playerId, actorId) { return combat.controllers[actorId] === playerId; }

export function validateAction(ctx, combat, actor, a) {
  const { content } = ctx;
  const foes = enemiesOf(combat).filter(present);
  const need = (cond, msg) => { if (!cond) throw new CombatError(msg); };
  const targetEnemy = () => { const t = a.targetId ? combat.combatants[a.targetId] : null; need(t && t.side === 'enemy' && present(t), 'Pick a target that is still standing.'); };
  const targetAlly = (allowDowned) => { const t = combat.combatants[a.targetId || actor.id]; need(t && t.side === 'party' && (allowDowned || !t.downed), 'Pick an ally.'); };
  need(['attack', 'skill', 'relic', 'item', 'defend', 'escape'].includes(a.type), 'Unknown action.');
  if (a.type === 'attack') { a.targetId ??= foes[0]?.id; targetEnemy(); }
  if (a.type === 'skill') {
    need(actor.skills.includes(a.skillId), 'You cannot use that skill.');
    const s = content.skills[a.skillId];
    need(actor.focus >= (s.cost || 0), 'Not enough focus.');
    if (s.requiresTool) need(actor.light, 'That needs a working lamp.');
    if (s.target === 'enemy') { a.targetId ??= foes[0]?.id; targetEnemy(); }
    if (s.target === 'ally') targetAlly(true);
  }
  if (a.type === 'relic') {
    const ab = findAbility(ctx, actor, a);
    need(ab, 'You cannot use that relic ability.');
    need((actor.relicUses[ab.id] ?? 0) > 0, 'That relic has nothing left this fight.');
    if (ab.target === 'enemy') { a.targetId ??= foes[0]?.id; targetEnemy(); }
  }
  if (a.type === 'item') {
    const it = actor.items.find((i) => i.iid === a.itemIid);
    need(it, 'You are not carrying that.');
    const def = content.consumables[it.defId].action;
    if (def.target === 'ally') targetAlly(true);
    if (def.target === 'enemy') { a.targetId ??= foes[0]?.id; targetEnemy(); }
  }
  if (a.type === 'escape') {
    need(!statusFlags(ctx, actor).has('cannotEscape'), `${actor.name} cannot get away (${statusNames(ctx, actor)}).`);
  }
  return a;
}

export class CombatError extends Error { constructor(m) { super(m); this.status = 409; this.code = 'combat_rule'; } }

export function submitAction(ctx, combat, playerId, actorId, action, now) {
  if (combat.outcome) throw new CombatError('This fight is over.');
  advance(ctx, combat, now);
  if (combat.outcome) throw new CombatError('This fight is over.');
  const actor = combat.combatants[actorId];
  if (!actor || actor.side !== 'party') throw new CombatError('No such party member.');
  if (!canControl(combat, playerId, actorId)) throw new CombatError(combat.mode === 'leader' ? 'Only the expedition leader chooses actions in this fight.' : 'That is not your character.');
  if (!canAct(ctx, actor)) throw new CombatError(`${actor.name} cannot act this round.`);
  if (actor.action?.type === 'done') throw new CombatError(`${actor.name} has already acted this round.`);
  const a = validateAction(ctx, combat, actor, { ...action });
  // instant relic abilities resolve right now and consume the turn
  if (a.type === 'relic') {
    const ab = findAbility(ctx, actor, a);
    if (ab.instant) {
      // instant abilities are free actions: they resolve immediately and the character still chooses what to do this round
      applyRelic(ctx, combat, actor, ab, a);
      return { type: 'free' };
    }
  }
  actor.action = a;
  advance(ctx, combat, now);
  return a;
}

// ============================================================================================================
// Executing party actions
// ============================================================================================================
function runParty(ctx, combat, actor, a) {
  const { content } = ctx;
  // actions may have become invalid since submission (focus spent, target dead)
  try { validateAction(ctx, combat, actor, a); } catch (e) {
    if (a.type === 'attack' || a.type === 'skill' || a.type === 'relic') {
      const foes = enemiesOf(combat).filter(present);
      if (!foes.length) return;
      log(combat, `${actor.name} changes plans: ${e.message}`, 'info');
      a = { type: 'attack', targetId: ctx.rng.pick(foes).id };
    } else return;
  }
  switch (a.type) {
    case 'defend':
      actor.guard = true; actor.focus = Math.min(actor.maxFocus, actor.focus + content.config.combat.defendFocusGain);
      log(combat, `${actor.name} braces${a.auto ? ' (auto)' : ''}.`, 'action');
      return;
    case 'escape': return doEscape(ctx, combat, actor);
    case 'attack': return runDef(ctx, combat, actor, content.skills.attack, a.targetId, { tag: a.auto ? ' (auto)' : '' });
    case 'skill': {
      const s = content.skills[a.skillId];
      actor.focus -= s.cost || 0;
      return runDef(ctx, combat, actor, s, a.targetId, { tag: a.auto ? ' (auto)' : '' });
    }
    case 'item': {
      const it = actor.items.find((i) => i.iid === a.itemIid);
      actor.items = actor.items.filter((i) => i.iid !== a.itemIid);
      combat.usedItems.push({ charId: actor.charId, iid: it.iid });
      return runDef(ctx, combat, actor, content.consumables[it.defId].action, a.targetId || actor.id, { item: true });
    }
    case 'relic': {
      const ab = findAbility(ctx, actor, a);
      return applyRelic(ctx, combat, actor, ab, a);
    }
  }
}

function applyRelic(ctx, combat, actor, ab, a) {
  const { content } = ctx;
  actor.relicUses[ab.id]--;
  const eff = ab.effect;
  if (ab.noise) { combat.noise += ab.noise; }
  switch (eff.type) {
    case 'reveal_intent':
      combat.intelRound = combat.round;
      log(combat, `${actor.name} puts the cone to the ground and listens. The enemy's intentions become clear.`, 'relic');
      break;
    case 'reveal_property': {
      const t = combat.combatants[a.targetId];
      const cr = content.creatures[t.creatureId];
      const d = (combat.discovered[t.creatureId] ??= { resist: {} });
      const hidden = Object.keys(cr.resist).filter((k) => !(k in d.resist));
      if (hidden.length) {
        const k = ctx.rng.pick(hidden);
        d.resist[k] = resistCategory(cr.resist[k]);
        log(combat, `${actor.name} peers through the cracked lens at ${t.name}. Reading: ${k} is ${resistLabel(d.resist[k])}.`, 'relic');
      } else log(combat, `${actor.name} peers through the lens. There is nothing more to learn.`, 'relic');
      break;
    }
    case 'decoy':
      combat.decoy = { until: combat.round + eff.rounds - 1, pull: eff.pull };
      log(combat, `${actor.name} winds the beetle and sets it down. It scuttles off, loudly.`, 'relic');
      break;
    case 'status': {
      log(combat, `${actor.name} raises the ${content.relics[a.relicId || actor.relics.find((r) => r.abilityId === ab.id).relicId].name}. ${ab.name}.`, 'relic');
      const targets = resolveTargets(combat, actor, eff.target, a.targetId);
      for (const t of targets) for (const s of eff.statuses) tryStatus(ctx, combat, actor, t, s, ab.name);
      break;
    }
    case 'damage': {
      const def = { name: ab.name, kind: 'attack', target: eff.target, damageType: eff.damageType, flatPower: Math.round(eff.power * content.config.combat.relicPowerBase), accuracy: 0.2, statuses: eff.statuses, text: `${actor.name} strikes the stone. ${ab.name}!` };
      runDef(ctx, combat, actor, def, a.targetId);
      break;
    }
    case 'counter_tone':
      actor.counterTone = true;
      log(combat, `${actor.name} hums the stone's opposite note, low and steady.`, 'relic');
      break;
  }
  if (ab.noise) log(combat, 'The sound goes a long way.', 'noise');
}

const resistCategory = (m) => (m <= 0 ? 'immune' : m < 0.85 ? 'resists' : m > 1.15 ? 'weak' : 'normal');
const resistLabel = (c) => ({ immune: 'useless', resists: 'resisted', weak: 'a weakness', normal: 'ordinary' }[c]);
export { resistCategory, resistLabel };

// ============================================================================================================
// Escape
// ============================================================================================================
function doEscape(ctx, combat, actor) {
  const cfg = ctx.content.config.combat.escape;
  const foes = enemiesOf(combat).filter(present);
  const friends = partyOf(combat).filter((c) => present(c) && !c.downed);
  const effort = combat.objective?.type === 'escape';
  const calm = !effort && foes.every((e) => !e.provoked && ['dormant', 'peaceful', 'wary'].includes(ctx.content.creatures[e.creatureId].disposition));
  if (calm) { setOutcome(combat, 'escaped', `${actor.name} signals the party to slip away. Nobody notices.`); return; }
  const avg = (arr, f) => arr.reduce((a, c) => a + f(c), 0) / Math.max(1, arr.length);
  let chance = cfg.base + (avg(friends, (c) => c.attrs.agility) - avg(foes, (c) => c.attrs.agility)) * cfg.perAgilityDiff
    + combat.escapeFailures * cfg.perFailure
    + avg(foes, (e) => ctx.content.creatures[e.creatureId].escapeMod || 0)
    + friends.filter((c) => hasStatus(c, 'rooted') || hasStatus(c, 'pinned') || hasStatus(c, 'entranced')).length * cfg.perRootedMember;
  chance = clamp(chance, cfg.min, cfg.max);
  if (ctx.rng.chance(chance)) {
    if (effort) {
      combat.objective.progress++;
      log(combat, `${actor.name} finds a way out. (${combat.objective.progress}/${combat.objective.required})`, 'action');
      if (combat.objective.progress >= combat.objective.required) setOutcome(combat, 'escaped', 'The party scrambles clear and the door slams behind it.');
    } else setOutcome(combat, 'escaped', `${actor.name} leads the party out of reach.`);
  } else {
    combat.escapeFailures++;
    log(combat, `${actor.name} tries to get away and is blocked.`, 'action');
  }
}

// ============================================================================================================
// Executing enemy intents
// ============================================================================================================
function runEnemy(ctx, combat, enemy, intent) {
  const cr = ctx.content.creatures[enemy.creatureId];
  if (intent.idle) {
    if (intent.reason === 'dormant') return; // silent
    if (intent.reason === 'calm') log(combat, `${enemy.name} is too calm to act.`, 'info');
    return;
  }
  if (intent.flee) {
    if (combat.terrain.confined) {
      enemy.failedFlees++;
      log(combat, `${enemy.name} looks for a way out, and finds only walls.`, 'info');
      return;
    }
    enemy.fled = true;
    combat.fledEnemies.push(enemy.creatureId);
    log(combat, `${enemy.name} bolts away.`, 'info');
    if (cr.onFlee && ctx.rng.chance(cr.onFlee.chance)) { combat.carryDrops = combat.carryDrops || []; combat.carryDrops.push({ pool: cr.onFlee.pool, text: cr.onFlee.text }); log(combat, cr.onFlee.text, 'loot'); }
    return;
  }
  const def = cr.actions[intent.actionId];
  const pool = partyOf(combat).filter((p) => present(p) && !p.downed);
  let targetId = null;
  if (def.target === 'enemy' || def.target === 'randomEnemy') {
    const t = pickTarget(ctx, combat, enemy, def.target === 'randomEnemy' ? 'random' : intent.targetPref, pool);
    if (!t) return;
    targetId = t.id;
  }
  runDef(ctx, combat, enemy, def, targetId);
}

// ============================================================================================================
// Generic action resolution
// ============================================================================================================
function resolveTargets(combat, actor, spec, targetId) {
  const friends = actor.side === 'party' ? partyOf(combat) : enemiesOf(combat);
  const foes = actor.side === 'party' ? enemiesOf(combat) : partyOf(combat);
  const live = (arr) => arr.filter((c) => present(c) && !(c.side === 'party' && c.downed));
  switch (spec) {
    case 'self': return [actor];
    case 'allEnemies': return live(foes);
    case 'allAllies': return live(friends);
    case 'ally': { const t = combat.combatants[targetId] || actor; return [t]; }
    case 'enemy': case 'randomEnemy': {
      let t = combat.combatants[targetId];
      if (!t || !present(t) || (t.side === 'party' && t.downed)) t = null;
      if (!t) return live(foes).slice(0, 1);
      return [t];
    }
    default: return [];
  }
}

function fmt(text, actor, target) { return (text || '').replace(/\{actor\}/g, actor.name).replace(/\{target\}/g, target ? target.name : 'the air'); }

function runDef(ctx, combat, actor, def, targetId, opts = {}) {
  const { content } = ctx;
  let targets = resolveTargets(combat, actor, def.target, targetId);
  if (!targets.length) return;
  const single = def.target === 'enemy' || def.target === 'randomEnemy';

  // disorientation: single-target attacks may go astray
  if (single && actor.side === 'party' || single && actor.side === 'enemy') {
    const redirect = actor.statuses.reduce((a, s) => Math.max(a, content.statuses[s.id].redirectChance || 0), 0);
    if (redirect && ctx.rng.chance(redirect)) {
      const everyone = Object.values(combat.combatants).filter((c) => present(c) && !(c.side === 'party' && c.downed) && c.id !== actor.id);
      targets = [ctx.rng.pick(everyone)];
      log(combat, `${actor.name} is ${content.statuses.disoriented.text} and swings at the wrong thing.`, 'status');
    }
  }
  // decoy pulls single-target attacks aimed at the party
  if (single && actor.side === 'enemy' && combat.decoy && def.kind === 'attack' && ctx.rng.chance(combat.decoy.pull)) {
    log(combat, `${fmt(def.text, actor, targets[0]) || actor.name + ' lunges'} It chases the clockwork beetle instead.`, 'relic');
    return;
  }

  const raw = def.log ?? (def.text && (actor.side === 'enemy' || def.text.includes('{actor}')) ? def.text : null);
  const head = raw ? fmt(raw, actor, targets[0]) : `${actor.name} uses ${def.name}${single ? ` on ${targets[0].name}` : ''}.`;
  log(combat, head + (opts.tag || ''), def.kind === 'attack' ? 'attack' : 'action');

  for (const t of targets) {
    if (def.kind === 'attack') attackTarget(ctx, combat, actor, t, def);
    else if (def.kind === 'heal') healTarget(ctx, combat, actor, t, def);
    else if (def.kind === 'status') for (const s of def.statuses || []) tryStatus(ctx, combat, actor, t, s, def.name);
  }
  for (const s of def.selfStatus || []) applyStatus(ctx, combat, actor, s.id, s.duration, !!s.deferred);
}

function statMod(ctx, c, key) {
  let v = 0;
  for (const s of c.statuses) if (!s.pending) v += ctx.content.statuses[s.id].mods?.[key] || 0;
  return v;
}

function attackTarget(ctx, combat, actor, target, def) {
  const { content } = ctx;
  const cfg = content.config.combat;
  const typeId = def.damageType === 'weapon' ? (actor.weapon?.type || 'blunt') : def.damageType;
  const targetCr = target.side === 'enemy' ? content.creatures[target.creatureId] : null;

  if (target.counterTone) {
    target.counterTone = false;
    log(combat, `The counter-tone cancels the blow aimed at ${target.name}.`, 'relic');
    return;
  }
  if (targetCr?.invulnerable && actor.side === 'party') {
    log(combat, `${target.name} does not so much as shift. Nothing here can hurt it.`, 'info');
    markProvoke(ctx, combat, target);
    return;
  }

  // accuracy
  let hit = cfg.baseAccuracy + actor.accuracy + (def.accuracy || 0) + (actor.weapon && def.damageType === 'weapon' ? actor.weapon.accuracy : 0)
    + statMod(ctx, actor, 'accuracy') - target.evasion - statMod(ctx, target, 'evasion')
    + (actor.attrs.agility - target.attrs.agility) * cfg.accuracyPerPoint * 0.5;
  if (def.kind === 'attack' && def.target === 'allEnemies' && def.flatPower && def.accuracy) hit += 0; // area skills use their own listed accuracy
  hit = clamp(hit, cfg.minHit, cfg.maxHit);
  if (!ctx.rng.chance(hit)) { log(combat, `  ${actor.name} misses ${target.name}.`, 'miss'); return; }

  // damage
  let base;
  if (def.flatPower != null) base = def.flatPower;
  else {
    const power = actor.side === 'party' ? actor.weapon.power : actor.basePower;
    base = (power + actor.attrs.might * cfg.damageAttrScale) * (def.power ?? 1);
  }
  const typeMult = target.side === 'enemy' ? (target.resist?.[typeId] ?? 1) : 1;
  const defMult = 1 / (1 + target.defence * cfg.defenceScale);
  let statusMult = 1 + statMod(ctx, target, 'damageTaken') + (target.guard ? -cfg.defendReduction : 0);
  if (def.bonusVsStatus) for (const [sid, m] of Object.entries(def.bonusVsStatus)) if (hasStatus(target, sid)) statusMult *= m;
  statusMult = Math.max(0.05, statusMult);
  const [vl, vh] = cfg.variance;
  const variance = vl + ctx.rng.next() * (vh - vl);
  const critChance = cfg.critBase + actor.attrs.wits * cfg.critPerWits + (def.critBonus || 0);
  const crit = actor.side === 'party' && ctx.rng.chance(critChance);
  let dmg = base * typeMult * defMult * statusMult * variance * (crit ? cfg.critMult : 1);
  dmg = typeMult <= 0 ? 0 : Math.max(1, Math.round(dmg));

  if (actor.side === 'party' && target.side === 'enemy') {
    const d = (combat.discovered[target.creatureId] ??= { resist: {} });
    d.resist[typeId] = resistCategory(typeMult);
    if (actor.weapon && def.damageType === 'weapon' && ctx.rng.chance(cfg.weaponWear ?? content.config.consequences.weaponWearChance * (0.5 + target.defence * 0.1))) actor.wear.weapon++;
  }
  const tag = typeMult > 1.15 ? ' It is weak to this!' : typeMult < 0.85 ? (typeMult <= 0 ? ' It is unaffected.' : ' It resists.') : '';
  log(combat, `  ${target.name} takes ${dmg} ${typeId} damage${crit ? ' (critical!)' : ''}.${tag}`, 'hit');
  damage(ctx, combat, target, dmg, typeId, actor);
  if (present(target) && !(target.side === 'party' && target.downed)) for (const s of def.statuses || []) tryStatus(ctx, combat, actor, target, s, def.name);
}

function markProvoke(ctx, combat, enemy) {
  if (enemy.side !== 'enemy') return;
  enemy.provoked = true;
  for (const e of enemiesOf(combat)) {
    if (!present(e)) continue;
    if (hasStatus(e, 'dormant') && (e === enemy || e.creatureId === enemy.creatureId)) {
      e.statuses = e.statuses.filter((s) => s.id !== 'dormant');
      log(combat, `${e.name} stirs, and wakes.`, 'status');
    }
  }
}

function damage(ctx, combat, target, amount, typeId, source, opts = {}) {
  if (amount <= 0) return;
  target.hp = Math.max(0, target.hp - amount);
  target.damageTaken = (target.damageTaken || 0) + amount;
  if (target.side === 'enemy') { if (source) markProvoke(ctx, combat, target); }
  else {
    const cfg = ctx.content.config.consequences;
    if (amount >= cfg.armorWearMinDamage && ctx.rng.chance(cfg.armorWearChance)) target.wear.armor++;
  }
  if (target.hp > 0) return;
  if (target.side === 'enemy') {
    target.alive = false;
    combat.killed.push(target.creatureId);
    log(combat, `${target.name} is defeated.`, 'defeat');
  } else {
    target.downed = true; target.statuses = [];
    log(combat, `${target.name} goes down.`, 'defeat');
  }
}

function healTarget(ctx, combat, actor, t, def) {
  const amount = def.amount || 0;
  if (amount > 0) {
    if (t.downed) { t.downed = false; t.hp = Math.min(t.maxHp, Math.max(1, amount)); log(combat, `  ${t.name} is back on their feet (${t.hp}).`, 'heal'); }
    else {
      const before = t.hp;
      t.hp = Math.min(t.maxHp, t.hp + amount);
      log(combat, `  ${t.name} recovers ${t.hp - before} HP.`, 'heal');
    }
  }
  for (const sid of def.cure || []) {
    if (hasStatus(t, sid)) { t.statuses = t.statuses.filter((s) => s.id !== sid); log(combat, `  ${t.name} is no longer ${ctx.content.statuses[sid].text || sid}.`, 'status'); }
  }
}

function tryStatus(ctx, combat, actor, target, s, source) {
  const def = ctx.content.statuses[s.id];
  const cfg = ctx.content.config.combat;
  let chance = s.chance ?? 1;
  const mult = target.side === 'enemy' ? (target.statusResist[s.id] ?? 1) : 1;
  const nerveResist = clamp(target.attrs.nerve * cfg.statusResistPerNerve * (def.resist ?? 0), 0, cfg.statusResistCap);
  chance = chance * mult * (1 - nerveResist);
  if (hasStatus(target, 'curled') && def.kind === 'debuff') chance *= 0.3;
  if (!ctx.rng.chance(chance)) { if (s.chance && s.chance < 1) log(combat, `  ${target.name} shrugs off ${def.name.toLowerCase()}.`, 'resist'); return false; }
  applyStatus(ctx, combat, target, s.id, s.duration ?? def.duration);
  log(combat, `  ${target.name} is ${def.text || def.name.toLowerCase()}.`, 'status');
  return true;
}

// pending (deferred) statuses exist but have no effect until the next round starts (e.g. a predator's recovery after its lunge).
function applyStatus(ctx, combat, target, id, duration, pending = false) {
  const existing = target.statuses.find((s) => s.id === id);
  if (existing) { existing.turns = Math.max(existing.turns, duration); existing.skipTick = target.acted && !pending; if (pending) existing.pending = true; return; }
  target.statuses.push({ id, turns: duration, skipTick: target.acted && !pending, pending });
}

// ============================================================================================================
// Presentation (sanitised: hidden resist values stay hidden until discovered)
// ============================================================================================================
export function combatView(ctx, combat, viewerPlayerId, now) {
  const { content } = ctx;
  const intelNow = combat.intelRound === combat.round;
  const view = {
    id: combat.id, expeditionId: combat.expeditionId, mode: combat.mode, leaderId: combat.leaderId,
    round: combat.round, phase: combat.phase, outcome: combat.outcome, deadline: combat.deadline, serverNow: now,
    objective: combat.objective, terrain: combat.terrain, log: combat.log.slice(-80), controllers: combat.controllers,
    decoy: !!combat.decoy, intel: intelNow, result: combat.result,
    party: [], enemies: [],
  };
  for (const p of partyOf(combat)) {
    const flagged = statusFlags(ctx, p);
    view.party.push({
      id: p.id, name: p.name, charId: p.charId, hp: p.hp, maxHp: p.maxHp, focus: p.focus, maxFocus: p.maxFocus, downed: p.downed,
      statuses: p.statuses.map((s) => ({ id: s.id, name: content.statuses[s.id].name, turns: s.turns })),
      guard: p.guard, controlledByYou: combat.controllers[p.id] === viewerPlayerId, ready: !!p.action || p.downed,
      canAct: canAct(ctx, p), cannotEscape: flagged.has('cannotEscape'),
      pending: p.action ? (p.action.type === 'done' ? 'acted' : p.action.type) : null, fallback: p.fallback,
      menu: canAct(ctx, p) ? actionMenu(ctx, combat, p) : null,
    });
  }
  for (const e of enemiesOf(combat)) {
    const cr = content.creatures[e.creatureId];
    const disc = combat.discovered[e.creatureId]?.resist || {};
    let intent = null;
    if (present(e) && e.intent) {
      if (e.intent.idle) intent = { text: e.intent.reason === 'dormant' ? 'perfectly still' : 'calm' };
      else if (e.intent.flee) intent = { text: 'looks ready to run', known: intelNow ? 'Flee' : null };
      else {
        const def = cr.actions[e.intent.actionId];
        intent = { text: def.telegraph ? `${def.telegraph}` : null, known: intelNow ? def.name : null };
      }
    }
    view.enemies.push({
      id: e.id, name: e.name, creatureId: e.creatureId, portrait: cr.portrait, alive: e.alive, fled: e.fled,
      hpFraction: e.hp / e.maxHp, hp: e.alive ? undefined : 0, provoked: e.provoked, invulnerable: !!cr.invulnerable,
      statuses: e.statuses.map((s) => ({ id: s.id, name: content.statuses[s.id].name, turns: s.turns })),
      knownResist: disc, intent, cornered: isCornered(ctx, combat, e),
    });
  }
  return view;
}

function actionMenu(ctx, combat, p) {
  const { content } = ctx;
  const skills = p.skills.map((id) => ({ id, name: content.skills[id].name, text: content.skills[id].text, cost: content.skills[id].cost || 0, target: content.skills[id].target, ok: p.focus >= (content.skills[id].cost || 0) && (!content.skills[id].requiresTool || p.light) }));
  const relics = p.relics.map((r) => {
    const def = content.relics[r.relicId];
    const ab = [def.ability, def.secondAbility].filter(Boolean).find((x) => x.id === r.abilityId);
    return { relicIid: r.relicIid, abilityId: ab.id, name: ab.name, relic: def.name, text: ab.text, usesLeft: p.relicUses[ab.id], target: ab.target || (ab.effect.target) || 'none', instant: !!ab.instant, ok: p.relicUses[ab.id] > 0 };
  });
  const items = p.items.map((i) => ({ iid: i.iid, name: content.consumables[i.defId].name, text: content.consumables[i.defId].description, target: content.consumables[i.defId].action.target }));
  return { skills, relics, items };
}
