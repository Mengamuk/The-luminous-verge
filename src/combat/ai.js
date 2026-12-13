// Data-driven enemy behaviour + fallback behaviour for absent players.
export const present = (c) => c.alive && !c.fled;
export const hasStatus = (c, id) => c.statuses.some((s) => s.id === id && !s.pending);

export function statusFlags(ctx, c) {
  const flags = new Set();
  for (const s of c.statuses) if (!s.pending) for (const f of ctx.content.statuses[s.id].flags || []) flags.add(f);
  return flags;
}

export function isCornered(ctx, combat, enemy) {
  const cr = ctx.content.creatures[enemy.creatureId];
  const rules = cr.cornerRules;
  if (!rules || !enemy.provoked) return false;
  if (rules.confinedTerrain && combat.terrain.confined) return true;
  if (rules.hpBelow != null && enemy.hp / enemy.maxHp < rules.hpBelow) return true;
  if (rules.failedFlees != null && enemy.failedFlees >= rules.failedFlees) return true;
  return false;
}

function matches(ctx, combat, enemy, when) {
  const party = combat.partyIds.map((id) => combat.combatants[id]).filter(present);
  const foes = combat.enemyIds.map((id) => combat.combatants[id]).filter(present);
  for (const [k, v] of Object.entries(when)) {
    switch (k) {
      case 'round': if (Array.isArray(v) ? !(combat.round >= v[0] && combat.round <= v[1]) : combat.round !== v) return false; break;
      case 'cycle': if ((combat.round - 1) % v[0] !== v[1]) return false; break;
      case 'hpBelow': if (!(enemy.hp / enemy.maxHp < v)) return false; break;
      case 'hpAbove': if (!(enemy.hp / enemy.maxHp > v)) return false; break;
      case 'provoked': if (!!enemy.provoked !== v) return false; break;
      case 'notProvoked': if (!!enemy.provoked === v) return false; break;
      case 'cornered': if (isCornered(ctx, combat, enemy) !== v) return false; break;
      case 'selfStatus': if (!hasStatus(enemy, v)) return false; break;
      case 'notSelfStatus': if (hasStatus(enemy, v)) return false; break;
      case 'anyPartyStatus': if (!party.some((p) => hasStatus(p, v))) return false; break;
      case 'anyNotRooted': if (!party.some((p) => !hasStatus(p, 'rooted')) === v) return false; break;
      case 'partyHasLight': if (party.some((p) => p.light) !== v) return false; break;
      case 'alone': if ((foes.length === 1) !== v) return false; break;
      case 'chance': if (!ctx.rng.chance(v)) return false; break;
      default: throw new Error(`Unknown AI condition ${k}`);
    }
  }
  return true;
}

// Returns { actionId?, flee?, idle?, targetPref? } or null when the creature cannot act.
export function chooseIntent(ctx, combat, enemy) {
  const flags = statusFlags(ctx, enemy);
  if (flags.has('cannotAct')) return null;
  if (flags.has('passive')) return { idle: true, reason: hasStatus(enemy, 'dormant') ? 'dormant' : 'calm' };
  const cr = ctx.content.creatures[enemy.creatureId];
  for (const rule of cr.ai.rules) {
    if (!matches(ctx, combat, enemy, rule.when)) continue;
    let choice = rule.do;
    if (rule.do.pick) {
      const weights = Object.fromEntries(rule.do.pick.map((o, i) => [i, o.w ?? 1]));
      choice = rule.do.pick[Number(ctx.rng.weighted(weights))];
    }
    if (choice.flee) return cr.cannotFlee ? { idle: true } : { flee: true };
    if (choice.idle) return { idle: true };
    return { actionId: choice.action, targetPref: choice.target || 'random' };
  }
  return { idle: true };
}

export function pickTarget(ctx, combat, actor, pref, pool) {
  if (!pool.length) return null;
  const rng = ctx.rng;
  if (pref === 'lowestHp') return pool.reduce((a, b) => (b.hp < a.hp ? b : a));
  if (pref === 'light') { const lit = pool.filter((p) => p.light); if (lit.length) return rng.pick(lit); }
  if (pref?.startsWith('status:')) { const s = pref.slice(7); const w = pool.filter((p) => hasStatus(p, s)); if (w.length) return rng.pick(w); }
  if (pref?.startsWith('noStatus:')) { const s = pref.slice(9); const w = pool.filter((p) => !hasStatus(p, s)); if (w.length) return rng.pick(w); }
  return rng.pick(pool);
}

// ---------------------------------------------------------------------------------------------------------
// Fallback behaviour for a party member whose controller is absent or out of time.
// ---------------------------------------------------------------------------------------------------------
export function fallbackAction(ctx, combat, actor, mode) {
  const { content } = ctx;
  const foes = combat.enemyIds.map((id) => combat.combatants[id]).filter(present);
  const flags = statusFlags(ctx, actor);
  const canEscape = !flags.has('cannotEscape');
  const defend = { type: 'defend', auto: true };
  if (!foes.length) return defend;
  if (mode === 'defend') return defend;
  if (mode === 'escape') return canEscape ? { type: 'escape', auto: true } : defend;

  if (mode === 'attack') return { type: 'attack', targetId: pickWeakest(foes).id, auto: true };

  // 'auto': sensible, cautious play. Never wakes things that are not hostile.
  if (combat.objective?.type === 'escape') return canEscape ? { type: 'escape', auto: true } : specialRescue(ctx, combat, actor) || defend;
  const hostile = foes.some((e) => e.provoked || ctx.content.creatures[e.creatureId].disposition === 'hostile');
  if (!hostile) return canEscape ? { type: 'escape', auto: true } : defend;

  const frac = actor.hp / actor.maxHp;
  if (frac < content.config.combat.autoUseHealBelow) {
    const bandage = actor.items.find((i) => { const a = content.consumables[i.defId].action; return a.kind === 'heal' && a.amount > 0; });
    if (bandage) return { type: 'item', itemIid: bandage.iid, targetId: actor.id, auto: true };
    if (actor.skills.includes('steady_breath') && actor.focus >= content.skills.steady_breath.cost) return { type: 'skill', skillId: 'steady_breath', targetId: actor.id, auto: true };
  }
  const rescue = specialRescue(ctx, combat, actor);
  if (rescue) return rescue;

  const target = pickWeakest(foes);
  // prefer a heavy skill against an exposed target
  if (actor.skills.includes('heavy_blow') && actor.focus >= content.skills.heavy_blow.cost && hasStatus(target, 'recovering'))
    return { type: 'skill', skillId: 'heavy_blow', targetId: target.id, auto: true };
  if (actor.skills.includes('lantern_flare') && actor.focus >= content.skills.lantern_flare.cost && foes.length >= 2)
    return { type: 'skill', skillId: 'lantern_flare', targetId: target.id, auto: true };
  return { type: 'attack', targetId: target.id, auto: true };
}

function specialRescue(ctx, combat, actor) {
  const { content } = ctx;
  const allies = combat.partyIds.map((id) => combat.combatants[id]).filter(present);
  for (const skill of ['cut_free', 'pry_loose']) {
    if (!actor.skills.includes(skill) || actor.focus < content.skills[skill].cost) continue;
    const stuck = allies.find((a) => hasStatus(a, 'rooted') || hasStatus(a, 'pinned'));
    if (stuck) return { type: 'skill', skillId: skill, targetId: stuck.id, auto: true };
  }
  return null;
}

function pickWeakest(foes) { return foes.reduce((a, b) => (b.hp / b.maxHp < a.hp / a.maxHp ? b : a)); }
