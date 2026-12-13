// Special locations: persistent, shared scene graphs with branching choices, hazards, documents, objects and noise.
// Everything is data (data/locations/*.json); this file is the interpreter.
import { clamp } from './util.js';
import { ATTRS, effectiveAttrs, bestiaryEntry, raiseKnowledge, addInjury } from './characters.js';
import { makeItem } from './inventory.js';

export const stateKey = (content, loc, exp) => (loc.stateScope === 'leader' ? `${loc.id}:${exp.leaderId}` : loc.id);

export function getLocState(world, content, loc, exp, now) {
  const key = stateKey(content, loc, exp);
  const st = (world.locations[key] ??= { flags: {}, vibration: 0, vibrationAt: now, taken: {}, visits: 0 });
  decayVibration(content, st, now);
  // expire timed flags and respawn objects lazily
  for (const [f, v] of Object.entries(st.flags)) if (v && typeof v === 'object' && v.until != null && now >= v.until) delete st.flags[f];
  return st;
}

export function decayVibration(content, st, now) {
  const unit = content.ms(content.config.sleeper.vibrationDecayPerHourMs);
  const dec = (now - st.vibrationAt) / unit;
  if (dec > 0) { st.vibration = Math.max(0, st.vibration - dec); }
  st.vibrationAt = now;
}

export const flagOn = (st, f) => !!st.flags[f];

export function vibrationBand(content, loc, vib) {
  const w = loc.wake;
  if (vib >= w.threshold - 2) return 'violent';
  if (vib >= w.tremorAt) return 'shaking';
  if (vib >= w.stirringAt) return 'restless';
  if (vib >= 1) return 'humming';
  return 'quiet';
}

const partyDocs = (env) => { const s = new Set(); for (const c of env.chars) for (const d of Object.keys(c.journal.documents)) s.add(d); return s; };
const partyRelics = (env) => new Set(env.chars.flatMap((c) => [...c.inventory, ...Object.values(c.equipment)].filter((i) => i && i.kind === 'relic').map((i) => i.defId)));

export function conditionsMet(env, when = {}) {
  const { st, loc } = env;
  for (const f of when.flags || []) if (!flagOn(st, f)) return false;
  for (const f of when.notFlags || []) if (flagOn(st, f)) return false;
  const docs = partyDocs(env);
  for (const d of when.docs || []) if (!docs.has(d)) return false;
  for (const d of when.notDocs || []) if (docs.has(d)) return false;
  if (when.vibrationAtLeast != null && st.vibration < when.vibrationAtLeast) return false;
  if (when.vibrationBelow != null && st.vibration >= when.vibrationBelow) return false;
  for (const r of when.hasRelic ? [].concat(when.hasRelic) : []) if (!partyRelics(env).has(r)) return false;
  void loc;
  return true;
}

export function sceneView(env, sceneId) {
  const scene = env.loc.scenes[sceneId];
  const text = scene.text.filter((t) => conditionsMet(env, t.when || {})).map((t) => t.t);
  const choices = scene.choices.filter((c) => conditionsMet(env, c.when || {})).map((c) => ({ id: c.id, label: c.label, ms: c.ms ?? env.loc.defaultActionMs }));
  return { id: sceneId, title: scene.title, art: scene.art, text, choices };
}

export function findChoice(env, sceneId, choiceId) {
  const scene = env.loc.scenes[sceneId];
  const ch = scene.choices.find((c) => c.id === choiceId);
  if (!ch || !conditionsMet(env, ch.when || {})) return null;
  return ch;
}

// ---- effects ------------------------------------------------------------------------------------------

// env: { content, rng, now, loc, st, exp, chars[], report(text, kind), addFind(item), hurt(charId, amount), pendingEncounter }
export function runEffects(env, effects) {
  for (const e of effects || []) {
    if (env.stop) return;
    runEffect(env, e);
  }
}

function runEffect(env, e) {
  const { content, rng, now, st } = env;
  switch (e.type) {
    case 'text': env.report(e.text, 'story'); break;
    case 'goto': env.exp.sceneId = e.scene; break;
    case 'leave': env.exp.locationId = null; env.exp.sceneId = null; env.report('You step back out onto the shore.', 'story'); env.stop = true; break;
    case 'setFlag': st.flags[e.flag] = e.forHours ? { until: now + content.hoursMs(e.forHours) } : true; break;
    case 'clearFlag': delete st.flags[e.flag]; break;
    case 'noise': addNoise(env, e.amount); break;
    case 'document': readDocument(env, e.id); break;
    case 'object': takeObject(env, e.id); break;
    case 'hurt': hurt(env, e); break;
    case 'check': {
      const ok = attributeCheck(env, e);
      runEffects(env, ok ? e.success : e.failure);
      break;
    }
    case 'sleeperWoke': sleeperAftermath(env); break;
    case 'encounter':
      env.pendingEncounter = { group: e.group, afterCombat: { onVictory: e.onVictory || [], onEscape: e.onEscape || [], onDefeat: e.onDefeat || [] } };
      env.stop = true;
      break;
    default: throw new Error(`Unknown location effect ${e.type}`);
  }
}

export function addNoise(env, amount) {
  env.st.vibration = clamp(env.st.vibration + amount, 0, env.loc.wake.threshold + 5);
  env.st.vibrationAt = env.now;
}

export function attributeCheck(env, e) {
  const cfg = env.content.config.locations;
  const attrs = env.chars.map((c) => effectiveAttrs(env.content, c)[e.attribute]);
  let value;
  if (e.who === 'party') value = attrs.reduce((a, b) => a + b, 0) / attrs.length;
  else if (e.who === 'random') value = env.rng.pick(attrs);
  else value = Math.max(...attrs);
  const chance = clamp(cfg.checkBase + (value - e.difficulty) * cfg.checkPerPoint, cfg.checkMin, cfg.checkMax);
  return env.rng.chance(chance);
}

function hurt(env, e) {
  const { content, rng, now } = env;
  const members = env.chars.filter((c) => (env.exp.hp[c.id] ?? 0) > 0);
  let targets = [];
  if (e.target === 'each') targets = members;
  else if (members.length) targets = [rng.pick(members)];
  for (const c of targets) {
    const before = env.exp.hp[c.id];
    // environmental hazards hurt but never kill outright; they can leave injuries
    env.exp.hp[c.id] = Math.max(1, before - e.amount);
    env.report(`${c.name} takes ${before - env.exp.hp[c.id]} ${e.damageType || ''} damage.`, 'hurt');
    if (e.injuryChance && rng.chance(e.injuryChance)) {
      const options = Object.entries(content.injuries).filter(([, d]) => d.kind === 'temporary' && d.tags.includes(e.damageType));
      if (options.length) {
        const [id] = rng.pick(options);
        addInjury(content, c, id, now);
        env.report(`${c.name} is left with: ${content.injuries[id].name}.`, 'injury');
      }
    }
  }
}

function readDocument(env, id) {
  const d = env.loc.documents[id];
  const fresh = env.chars.filter((c) => !c.journal.documents[id]);
  env.report(`${d.title}: ${d.text}`, 'document');
  for (const c of env.chars) {
    c.journal.documents[id] ??= { at: env.now, loc: env.loc.id };
    if (d.grantsKnowledge) {
      const before = c.knowledge[d.grantsKnowledge.relic];
      raiseKnowledge(env.content, c, d.grantsKnowledge.relic, d.grantsKnowledge.level);
      const owns = [...c.inventory, ...Object.values(c.equipment)].some((i) => i && i.defId === d.grantsKnowledge.relic);
      if ((before ?? 0) < d.grantsKnowledge.level && owns) env.report(`${c.name} now understands the ${env.content.relics[d.grantsKnowledge.relic].name} better.`, 'knowledge');
    }
    if (d.bestiary) {
      const entry = bestiaryEntry(c, d.bestiary.creature);
      if (!entry.notes.includes(d.bestiary.note)) entry.notes.push(d.bestiary.note);
    }
  }
  void fresh;
}

function takeObject(env, id) {
  const { content, st, now } = env;
  const o = env.loc.objects[id];
  const takenAt = st.taken[id];
  if (takenAt != null && now < takenAt + content.hoursMs(o.respawnHours)) {
    env.report('Someone has already been here. There is nothing left but a clean rectangle in the dust.', 'story');
    return;
  }
  st.taken[id] = now;
  env.addFind(makeItem(content, o.def));
  env.report(o.text, 'find');
}

// ---- wake threshold -----------------------------------------------------------------------------------

export function checkWake(env) {
  const { loc, st, rng } = env;
  const w = loc.wake;
  if (st.vibration >= w.threshold) {
    env.pendingEncounter = {
      group: w.group, objective: { type: 'escape', required: w.escapeRequired },
      afterCombat: { onVictory: [], onEscape: [{ type: 'sleeperWoke' }], onDefeat: [{ type: 'sleeperWoke' }] },
    };
    env.report('The wall opens an eye the size of a doorway.', 'horror');
    return;
  }
  if (st.vibration >= w.tremorAt && rng.chance(w.tremorChance)) {
    env.report('The whole gallery shudders. Plaster rains down.', 'horror');
    hurt(env, { amount: w.tremorHurt, damageType: 'blunt', target: 'random' });
  } else if (st.vibration >= w.stirringAt) env.report('Somewhere below, a very large thing shifts its weight.', 'horror');
}

export function sleeperAftermath(env) {
  const { st, now, content } = env;
  st.flags.sleeper_stirred = { until: now + content.ms(content.config.sleeper.settleAfterWakeMs) };
  st.vibration = content.config.sleeper.vibrationAfterWake;
  st.vibrationAt = now;
  env.exp.locationId = null; env.exp.sceneId = null;
  env.report('The station seals itself behind you, hissing. The lower gallery will need time to settle.', 'horror');
}

export { ATTRS };
