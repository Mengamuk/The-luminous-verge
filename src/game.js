// Game facade: players, characters, expeditions, asynchronous tasks, combat orchestration, special locations.
// All authoritative time comes from the injected clock; nothing relies on client timers.
import { randomUUID } from 'node:crypto';
import { uid, assert, GameError, clone } from './util.js';
import {
  createCharacter, settleCharacter, characterView, maxHp, bestiaryView, bestiaryEntry, examineRelic,
  startTreatment, startRepair, equippedPassives, ATTRS,
} from './characters.js';
import {
  addToInventory, removeFromInventory, equipRelic, unequipRelic, takeFromArmoury, drawFromStores, makeItem, hasRoom,
} from './inventory.js';
import {
  getTileState, dailyRegeneration, terrainOf, tileName, neighbours, isPassable, isSearchable, availabilityFraction,
  consumeAvailability, availabilityBand,
} from './tiles.js';
import { rollSearchResult, rollEncounter } from './discovery.js';
import { createCombat, advance as advanceCombat, submitAction, combatView } from './combat/engine.js';
import { applyCombatConsequences, rollLoot } from './consequences.js';
import {
  getLocState, sceneView, findChoice, runEffects, checkWake, vibrationBand, decayVibration, addNoise,
} from './locations.js';

export function newWorld() {
  return { version: 1, rng: 12345, players: {}, characters: {}, expeditions: {}, combats: {}, tiles: {}, locations: {}, meta: { lastSweepDay: -1 } };
}

export class Game {
  constructor({ content, clock, rng, world = newWorld(), onChange = () => {}, dev = false }) {
    this.content = content; this.clock = clock; this.rng = rng; this.world = world; this.onChange = onChange; this.dev = dev;
    if (world.rng != null) rng.state = world.rng;
    this.ctx = { content, rng, isOnline: (pid, now) => this.isOnline(pid, now) };
  }

  changed() { this.world.rng = this.rng.state; this.onChange(); }

  // ---------------------------------------------------------------- players
  createPlayer({ name, background }) {
    const player = { id: uid('pl'), token: randomUUID(), createdAt: this.clock.now(), lastSeen: this.clock.now(), characterId: null };
    const char = createCharacter(this.content, { playerId: player.id, name, background });
    player.name = char.name; player.characterId = char.id;
    this.world.players[player.id] = player; this.world.characters[char.id] = char;
    this.changed();
    return { player, token: player.token };
  }

  authenticate(token) {
    const p = Object.values(this.world.players).find((x) => x.token === token);
    if (!p) throw new GameError('Unknown explorer. Create one first.', 401, 'auth');
    p.lastSeen = this.clock.now();
    return p;
  }

  isOnline(playerId, now) {
    const p = this.world.players[playerId];
    return !!p && now - p.lastSeen < this.content.config.presence.onlineWithinMs;
  }

  charOf(playerId) { return this.world.characters[this.world.players[playerId].characterId]; }

  replaceCharacter(playerId, { name, background }) {
    const old = this.charOf(playerId);
    assert(old.status === 'dead', 'Your explorer is still alive.');
    const char = createCharacter(this.content, { playerId, name, background });
    this.world.characters[char.id] = char;
    this.world.players[playerId].characterId = char.id; this.world.players[playerId].name = char.name;
    this.changed();
    return char;
  }

  // ---------------------------------------------------------------- time / settling
  tick() {
    const now = this.clock.now();
    dailyRegeneration(this.world, this.content, now);
    for (const exp of Object.values(this.world.expeditions)) this.settleExpedition(exp, now);
    for (const c of Object.values(this.world.characters)) settleCharacter(this.content, c, now);
    for (const st of Object.values(this.world.locations)) decayVibration(this.content, st, now);
    for (const [id, exp] of Object.entries(this.world.expeditions)) {
      if (exp.state === 'ended' && now - exp.endedAt > this.content.ms(this.content.config.expedition.pruneEndedAfterMs)) {
        delete this.world.expeditions[id];
        for (const [cid, cb] of Object.entries(this.world.combats)) if (cb.expeditionId === id) delete this.world.combats[cid];
      }
    }
    this.changed();
    return now;
  }

  settleExpedition(exp, now) {
    if (exp.state !== 'active') return;
    for (let guard = 0; guard < 20; guard++) {
      if (exp.combatId) {
        const combat = this.world.combats[exp.combatId];
        advanceCombat(this.ctx, combat, now);
        if (combat.outcome && !combat.handled) this.handleCombatEnd(exp, combat, now);
        if (exp.combatId || exp.state !== 'active') return;
        continue;
      }
      if (exp.task && now >= exp.task.endsAt) { this.resolveTask(exp, now); continue; }
      return;
    }
  }

  // ---------------------------------------------------------------- expeditions
  requireFree(char) {
    assert(char.status !== 'dead', 'Your explorer has died. Create a new one.');
    assert(!char.expeditionId, 'Already out on an expedition.');
    assert(!char.treatment, 'Under medical treatment: not fit to travel.');
  }

  createExpedition(playerId, { mode }) {
    const char = this.charOf(playerId);
    settleCharacter(this.content, char, this.clock.now());
    this.requireFree(char);
    assert(['cooperative', 'leader'].includes(mode), 'Choose a control mode: cooperative or leader.');
    const exp = {
      id: uid('ex'), leaderId: playerId, mode, state: 'forming', members: [{ playerId, characterId: char.id }], hp: {},
      tileId: this.content.zone.map.start, locationId: null, sceneId: null, task: null, combatId: null,
      pendingFinds: [], heldFinds: [], reports: [], afterCombat: null, createdAt: this.clock.now(), endedAt: null,
    };
    char.expeditionId = exp.id;
    this.world.expeditions[exp.id] = exp;
    this.changed();
    return exp;
  }

  joinExpedition(playerId, expId) {
    const exp = this.exp(expId);
    const char = this.charOf(playerId);
    settleCharacter(this.content, char, this.clock.now());
    this.requireFree(char);
    assert(exp.state === 'forming', 'That expedition has already left.');
    assert(exp.members.length < this.content.config.party.maxSize, 'The party is full.');
    exp.members.push({ playerId, characterId: char.id });
    char.expeditionId = exp.id;
    this.changed();
    return exp;
  }

  leaveExpedition(playerId, expId) {
    const exp = this.exp(expId);
    assert(exp.state === 'forming', 'Too late: the expedition has left. Return to camp instead.');
    if (exp.leaderId === playerId) { for (const m of exp.members) this.world.characters[m.characterId].expeditionId = null; exp.state = 'ended'; exp.endedAt = this.clock.now(); exp.endReason = 'cancelled'; }
    else {
      assert(exp.members.some((m) => m.playerId === playerId), 'Not in this expedition.');
      exp.members = exp.members.filter((m) => m.playerId !== playerId);
      this.charOf(playerId).expeditionId = null;
    }
    this.changed();
  }

  startExpedition(playerId, expId) {
    const exp = this.exp(expId); this.requireLeader(exp, playerId);
    assert(exp.state === 'forming', 'Already underway.');
    const now = this.clock.now();
    for (const m of exp.members) {
      const c = this.world.characters[m.characterId];
      settleCharacter(this.content, c, now);
      exp.hp[c.id] = maxHp(this.content, c);
    }
    exp.state = 'active';
    this.report(exp, 'The lift cable creaks. The Luminous Verge opens below you like a held breath.', 'story');
    this.known(exp);
    this.changed();
    return exp;
  }

  exp(id) { const e = this.world.expeditions[id]; assert(e, 'No such expedition.', 404); return e; }
  requireLeader(exp, playerId) { assert(exp.leaderId === playerId, 'Only the expedition leader decides where the party goes.', 403, 'not_leader'); }
  chars(exp) { return exp.members.map((m) => this.world.characters[m.characterId]); }
  report(exp, text, kind = 'info') {
    exp.reports.push({ ts: this.clock.now(), text, kind });
    const max = this.content.config.expedition.maxReports;
    if (exp.reports.length > max) exp.reports.splice(0, exp.reports.length - max);
  }

  known(exp) {
    const ids = [exp.tileId, ...neighbours(this.content, exp.tileId)];
    for (const c of this.chars(exp)) for (const id of ids) c.knownTiles[id] = true;
  }

  ensureReady(exp, playerId) {
    const now = this.clock.now();
    this.settleExpedition(exp, now);
    this.requireLeader(exp, playerId);
    assert(exp.state === 'active', 'This expedition is not underway.');
    assert(!exp.combatId, 'The party is in a fight.');
    assert(!exp.task, 'The party is busy. Waiting is the point.');
    return now;
  }

  search(playerId, expId) {
    const exp = this.exp(expId); const now = this.ensureReady(exp, playerId);
    assert(!exp.locationId, 'Leave the location first, or use its actions.');
    assert(isSearchable(this.content, exp.tileId), 'There is nothing to search here.');
    exp.task = { kind: 'search', startedAt: now, endsAt: now + this.content.ms(this.content.config.time.searchMs), tileId: exp.tileId };
    this.report(exp, `The party starts searching ${tileName(this.content, exp.tileId)}.`, 'info');
    this.changed();
    return exp;
  }

  move(playerId, expId, tileId) {
    const exp = this.exp(expId); const now = this.ensureReady(exp, playerId);
    assert(!exp.locationId, 'Leave the location first.');
    assert(neighbours(this.content, exp.tileId).includes(tileId), 'You can only move to an adjacent, passable tile.');
    exp.task = { kind: 'travel', to: tileId, startedAt: now, endsAt: now + this.content.ms(this.content.config.time.travelMs) };
    this.changed();
    return exp;
  }

  returnToCamp(playerId, expId) {
    const exp = this.exp(expId); const now = this.ensureReady(exp, playerId);
    const start = this.content.zone.map.start;
    if (exp.tileId === start) { this.endExpedition(exp, 'returned', now); this.changed(); return exp; }
    const a = this.content.tiles[exp.tileId], b = this.content.tiles[start];
    const dist = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    exp.locationId = null; exp.sceneId = null;
    exp.task = { kind: 'return', startedAt: now, endsAt: now + this.content.ms(this.content.config.time.travelMs) * dist };
    this.report(exp, 'The party turns for home.', 'info');
    this.changed();
    return exp;
  }

  // ---- special location
  locationFor(exp) {
    return Object.values(this.content.locations).find((l) => l.anchorTile === exp.tileId) || null;
  }
  locationRevealed(exp, loc) { return this.chars(exp).some((c) => c.journal.locations?.[loc.id]); }

  locEnv(exp, loc, now) {
    const st = getLocState(this.world, this.content, loc, exp, now);
    return {
      content: this.content, rng: this.rng, now, loc, st, exp, chars: this.chars(exp),
      report: (t, k) => this.report(exp, t, k), addFind: (item) => exp.pendingFinds.push({ fid: uid('fd'), item, claimedBy: null }),
    };
  }

  enterLocation(playerId, expId) {
    const exp = this.exp(expId); const now = this.ensureReady(exp, playerId);
    const loc = this.locationFor(exp);
    assert(loc && this.locationRevealed(exp, loc), 'There is nothing special here that you know of.');
    assert(!exp.locationId, 'Already inside.');
    const st = getLocState(this.world, this.content, loc, exp, now); st.visits++;
    exp.locationId = loc.id; exp.sceneId = loc.startScene;
    this.report(exp, loc.intro, 'story');
    this.changed();
    return exp;
  }

  locationChoice(playerId, expId, choiceId) {
    const exp = this.exp(expId); const now = this.ensureReady(exp, playerId);
    assert(exp.locationId, 'You are not inside a special location.');
    const loc = this.content.locations[exp.locationId];
    const env = this.locEnv(exp, loc, now);
    const ch = findChoice(env, exp.sceneId, choiceId);
    assert(ch, 'That option is not available right now.');
    const ms = this.content.ms(ch.ms ?? loc.defaultActionMs);
    exp.task = { kind: 'location', sceneId: exp.sceneId, choiceId, startedAt: now, endsAt: now + ms };
    this.changed();
    return exp;
  }

  // ---- task resolution
  resolveTask(exp, now) {
    const task = exp.task; exp.task = null;
    switch (task.kind) {
      case 'travel':
        exp.tileId = task.to; this.known(exp);
        this.report(exp, `The party arrives at ${tileName(this.content, exp.tileId)}. ${terrainOf(this.content, exp.tileId).blurb || ''}`, 'info');
        break;
      case 'return': this.endExpedition(exp, 'returned', now); break;
      case 'search': this.resolveSearch(exp, task, now); break;
      case 'location': this.resolveLocation(exp, task, now); break;
    }
  }

  resolveSearch(exp, task, now) {
    const { content, rng } = this;
    const terrain = terrainOf(content, task.tileId);
    const ts = getTileState(this.world, content, task.tileId, now);
    const fraction = availabilityFraction(content, task.tileId, ts);
    const dc = content.config.discovery;
    const rolls = dc.rollsPerSearch + (dc.extraRollEveryNMembers ? Math.floor((exp.members.length - 1) / dc.extraRollEveryNMembers) : 0);
    const known = new Set(this.chars(exp).flatMap((c) => Object.keys(c.journal.clues)));
    const held = [];
    for (let i = 0; i < rolls; i++) {
      const r = rollSearchResult({ content, rng, terrain, fraction, knownClues: known });
      if (r.kind === 'relic' || r.kind === 'specimen') held.push({ kind: 'item', item: makeItem(content, r.defId), text: r.text });
      else if (r.kind === 'clue') { held.push({ kind: 'clue', clueId: r.clueId, text: r.text }); known.add(r.clueId); } else held.push({ kind: 'nothing', text: r.text });
    }
    consumeAvailability(content, task.tileId, ts);
    for (const c of this.chars(exp)) c.stats.searches++;
    exp.heldFinds = held;
    const group = rollEncounter({ content, rng, terrain });
    if (group) {
      this.report(exp, `Two hours in, something notices the party.`, 'danger');
      this.startCombat(exp, group, { now, afterCombat: { kind: 'search' } });
    } else this.releaseFinds(exp);
  }

  releaseFinds(exp) {
    for (const f of exp.heldFinds) {
      if (f.kind === 'item') { exp.pendingFinds.push({ fid: uid('fd'), item: f.item, claimedBy: null }); this.report(exp, `${f.text} Found: ${this.content.itemDef(f.item.defId).name}.`, 'find'); }
      else if (f.kind === 'clue') this.applyClue(exp, f.clueId);
      else this.report(exp, f.text, 'nothing');
    }
    exp.heldFinds = [];
  }

  applyClue(exp, clueId) {
    const clue = this.content.zone.clues[clueId];
    let fresh = false;
    for (const c of this.chars(exp)) {
      if (!c.journal.clues[clueId]) { fresh = true; c.journal.clues[clueId] = { at: this.clock.now() }; }
      if (clue.reveals?.location) { c.journal.locations ??= {}; if (!c.journal.locations[clue.reveals.location]) { c.journal.locations[clue.reveals.location] = true; } }
      if (clue.bestiary) { const e = bestiaryEntry(c, clue.bestiary.creature); if (!e.notes.includes(clue.bestiary.note)) e.notes.push(clue.bestiary.note); }
    }
    this.report(exp, `${clue.title}: ${clue.text}${fresh ? '' : ' (You have seen this before.)'}`, 'clue');
    if (clue.reveals?.location && fresh) this.report(exp, `A new place is marked on your map: ${this.content.locations[clue.reveals.location].name}.`, 'clue');
  }

  resolveLocation(exp, task, now) {
    const loc = this.content.locations[exp.locationId];
    const env = this.locEnv(exp, loc, now);
    const ch = loc.scenes[task.sceneId].choices.find((c) => c.id === task.choiceId);
    runEffects(env, ch.effects);
    if (!env.pendingEncounter && exp.locationId && !env.stop) checkWake(env);
    if (env.pendingEncounter) {
      const pe = env.pendingEncounter;
      this.startCombat(exp, pe.group, { now, objective: pe.objective, afterCombat: { kind: 'location', ...pe.afterCombat } });
    }
  }

  // ---- combat orchestration
  startCombat(exp, groupId, { now, objective = null, afterCombat = null }) {
    const members = this.chars(exp).filter((c) => (exp.hp[c.id] ?? 0) >= 0 && c.status !== 'dead');
    const terrain = terrainOf(this.content, exp.tileId);
    const combat = createCombat(this.ctx, {
      id: uid('cb'), expeditionId: exp.id, mode: exp.mode, leaderId: exp.leaderId, groupId, objective, now,
      terrain: { id: terrain.id, confined: !!terrain.confined }, afterCombat,
      party: members.map((c) => ({ char: c, hp: exp.hp[c.id], playerId: c.playerId })),
    });
    this.world.combats[combat.id] = combat;
    exp.combatId = combat.id; exp.afterCombat = afterCombat;
    advanceCombat(this.ctx, combat, now);
    if (combat.outcome) this.handleCombatEnd(exp, combat, now);
    return combat;
  }

  handleCombatEnd(exp, combat, now) {
    combat.handled = true;
    const chars = Object.fromEntries(this.chars(exp).map((c) => [c.id, c]));
    const { lines, died } = applyCombatConsequences({ content: this.content, rng: this.rng, now, combat, chars });
    for (const l of lines) this.report(exp, l, 'consequence');
    const frac = this.content.config.consequences.postDownedHpFraction;
    for (const [cid, ch] of Object.entries(chars)) {
      const hp = combat.result.hp[cid];
      exp.hp[cid] = hp > 0 ? hp : Math.max(1, Math.round(maxHp(this.content, ch) * frac));
    }
    const terrain = terrainOf(this.content, exp.tileId);
    const after = exp.afterCombat || { kind: 'search' };
    const env = exp.locationId ? this.locEnv(exp, this.content.locations[exp.locationId], now) : null;
    if (env && combat.result.noise) addNoise(env, combat.result.noise);

    exp.combatId = null; exp.afterCombat = null;
    for (const id of died) { exp.members = exp.members.filter((m) => m.characterId !== id); chars[id].expeditionId = null; }

    const out = combat.outcome;
    if (out === 'victory' || out === 'fled') {
      this.report(exp, out === 'victory' ? 'The way is clear.' : 'Whatever it was has gone.', 'info');
      const loot = rollLoot({ content: this.content, rng: this.rng, combat, terrain });
      for (const l of loot.lines) this.report(exp, l, 'find');
      for (const item of loot.items) { exp.pendingFinds.push({ fid: uid('fd'), item, claimedBy: null }); this.report(exp, `Salvaged: ${this.content.itemDef(item.defId).name}.`, 'find'); }
      if (after.kind === 'search') this.releaseFinds(exp);
      if (after.kind === 'location' && env) runEffects(env, after.onVictory);
    } else if (out === 'escaped') {
      if (exp.heldFinds.length) this.report(exp, 'In the scramble you leave whatever you found behind.', 'info');
      exp.heldFinds = [];
      if (after.kind === 'location' && env) runEffects(env, after.onEscape);
    } else if (out === 'defeat') {
      exp.heldFinds = [];
      this.report(exp, 'The party is dragged, half-conscious, back to the lift.', 'danger');
      if (after.kind === 'location' && env) runEffects(env, after.onDefeat);
      this.endExpedition(exp, 'defeat', now);
    }
    if (exp.state === 'active' && exp.members.length === 0) this.endExpedition(exp, 'lost', now);
  }

  combatAction(playerId, combatId, actorId, action) {
    const combat = this.world.combats[combatId];
    assert(combat, 'No such fight.', 404);
    const now = this.clock.now();
    const exp = this.exp(combat.expeditionId);
    assert(exp.members.some((m) => m.playerId === playerId), 'You are not in this fight.', 403);
    try { submitAction(this.ctx, combat, playerId, actorId, action, now); } finally {
      if (combat.outcome && !combat.handled) this.handleCombatEnd(exp, combat, now);
      this.settleExpedition(exp, now);
      this.changed();
    }
    return combatView(this.ctx, combat, playerId, now);
  }

  setFallback(playerId, mode) {
    assert(this.content.config.combat.fallbackModes.includes(mode), 'Unknown fallback mode.');
    this.charOf(playerId).settings.fallback = mode;
    this.changed();
  }

  // ---- finds & ending
  claimFind(playerId, expId, fid) {
    const exp = this.exp(expId);
    assert(exp.members.some((m) => m.playerId === playerId), 'Not in this expedition.', 403);
    const find = exp.pendingFinds.find((f) => f.fid === fid && !f.claimedBy);
    assert(find, 'Nothing like that left to take.');
    const char = this.charOf(playerId);
    addToInventory(this.content, char, find.item);
    find.claimedBy = char.id;
    this.changed();
    return find.item;
  }

  endExpedition(exp, reason, now) {
    const left = exp.pendingFinds.filter((f) => !f.claimedBy).length;
    if (left) this.report(exp, `You leave ${left} unclaimed find${left > 1 ? 's' : ''} behind.`, 'info');
    for (const m of exp.members) { const c = this.world.characters[m.characterId]; if (c.expeditionId === exp.id) c.expeditionId = null; }
    exp.state = 'ended'; exp.endReason = reason; exp.endedAt = now; exp.task = null; exp.combatId = null; exp.locationId = null;
    this.report(exp, reason === 'returned' ? 'Back at the Landing Shelf. The lamp is on. You made it.' : reason === 'defeat' ? 'The expedition has ended in retreat.' : 'The expedition is over.', 'story');
  }

  // ---------------------------------------------------------------- camp actions
  campChar(playerId, { allowOnExpedition = false } = {}) {
    const char = this.charOf(playerId);
    assert(char.status !== 'dead', 'Your explorer has died. Create a new one.');
    settleCharacter(this.content, char, this.clock.now());
    if (!allowOnExpedition) assert(!char.expeditionId, 'Do that at camp, not in the field.');
    else if (char.expeditionId) { const e = this.world.expeditions[char.expeditionId]; assert(!e?.combatId, 'Not in the middle of a fight.'); }
    return char;
  }
  equip(playerId, iid, slot) { const c = this.campChar(playerId, { allowOnExpedition: true }); equipRelic(this.content, c, iid, slot); this.changed(); }
  unequip(playerId, slot) { const c = this.campChar(playerId, { allowOnExpedition: true }); unequipRelic(this.content, c, slot); this.changed(); }
  discard(playerId, iid) { const c = this.campChar(playerId, { allowOnExpedition: true }); removeFromInventory(c, iid); this.changed(); }
  examine(playerId, iid) { const c = this.campChar(playerId, { allowOnExpedition: true }); const r = examineRelic(this.content, c, iid); this.changed(); return r; }
  armoury(playerId, defId) { const c = this.campChar(playerId); takeFromArmoury(this.content, c, defId); this.changed(); }
  stores(playerId, defId) { const c = this.campChar(playerId); drawFromStores(this.content, c, defId); this.changed(); }
  treat(playerId, injuryIid) { const c = this.campChar(playerId); startTreatment(this.content, c, injuryIid, this.clock.now()); this.changed(); }
  repair(playerId, slot) { const c = this.campChar(playerId); startRepair(this.content, c, slot, this.clock.now()); this.changed(); }

  // ---------------------------------------------------------------- views
  mapView(char, exp, now) {
    const passives = exp ? this.chars(exp).flatMap((c) => equippedPassives(this.content, c)) : equippedPassives(this.content, char);
    const survey = passives.includes('reveal_tile_availability');
    const tiles = [];
    for (const t of Object.values(this.content.tiles)) {
      const terr = this.content.zone.terrains[t.terrain];
      const known = !!char.knownTiles[t.id];
      const v = { id: t.id, x: t.x, y: t.y, known, passable: terr.passable !== false };
      if (known) {
        v.terrain = t.terrain; v.terrainName = terr.name; v.name = tileName(this.content, t.id); v.safe = !!terr.safe; v.searchable = isSearchable(this.content, t.id);
        const loc = Object.values(this.content.locations).find((l) => l.anchorTile === t.id);
        if (loc && char.journal.locations?.[loc.id]) v.location = { id: loc.id, name: loc.name };
        if (survey && v.searchable) v.band = availabilityBand(availabilityFraction(this.content, t.id, getTileState(this.world, this.content, t.id, now)));
      }
      tiles.push(v);
    }
    return { w: this.content.mapSize.w, h: this.content.mapSize.h, tiles, survey };
  }

  expeditionView(exp, playerId, now) {
    const content = this.content;
    const members = exp.members.map((m) => {
      const c = this.world.characters[m.characterId];
      return { playerId: m.playerId, characterId: c.id, name: c.name, hp: exp.hp[c.id] ?? null, maxHp: maxHp(content, c), online: this.isOnline(m.playerId, now), isLeader: m.playerId === exp.leaderId, fallback: c.settings.fallback };
    });
    const v = {
      id: exp.id, state: exp.state, mode: exp.mode, leaderId: exp.leaderId, isLeader: exp.leaderId === playerId, members,
      tileId: exp.tileId, tileName: tileName(content, exp.tileId), terrain: terrainOf(content, exp.tileId).name,
      terrainBlurb: terrainOf(content, exp.tileId).blurb, neighbours: neighbours(content, exp.tileId),
      searchable: isSearchable(content, exp.tileId),
      task: exp.task ? { kind: exp.task.kind, endsAt: exp.task.endsAt, startedAt: exp.task.startedAt, label: this.taskLabel(exp.task) } : null,
      combatId: exp.combatId, endReason: exp.endReason || null, serverNow: now,
      pendingFinds: exp.pendingFinds.filter((f) => !f.claimedBy).map((f) => ({ fid: f.fid, ...this.itemBrief(playerId, f.item) })),
      reports: exp.reports.slice(-40), location: null,
    };
    const loc = this.locationFor(exp);
    if (loc && this.locationRevealed(exp, loc) && !exp.locationId) v.locationAvailable = { id: loc.id, name: loc.name, blurb: loc.blurb };
    if (exp.locationId) {
      const l = content.locations[exp.locationId];
      const env = this.locEnv(exp, l, now);
      v.location = { id: l.id, name: l.name, vibration: vibrationBand(content, l, env.st.vibration), flags: Object.fromEntries(Object.keys(env.st.flags).map((f) => [f, true])), scene: sceneView(env, exp.sceneId) };
    }
    return v;
  }

  itemBrief(playerId, item) {
    const char = this.charOf(playerId);
    const def = this.content.itemDef(item.defId);
    const base = { iid: item.iid, defId: item.defId, kind: item.kind, name: def.name, description: def.description };
    if (item.kind === 'relic') { base.rarity = def.rarity; base.art = def.art; }
    void char;
    return base;
  }

  taskLabel(t) {
    return { search: 'Searching', travel: 'Travelling', return: 'Heading home', location: 'Acting' }[t.kind] || t.kind;
  }

  getState(playerId) {
    const now = this.tick();
    const player = this.world.players[playerId];
    const char = this.charOf(playerId);
    const exp = char.expeditionId ? this.world.expeditions[char.expeditionId] : null;
    const lastEnded = !exp ? Object.values(this.world.expeditions).filter((e) => e.state === 'ended' && e.members.some((m) => m.playerId === playerId)).sort((a, b) => b.endedAt - a.endedAt)[0] : null;
    const state = {
      serverNow: now, timeScale: this.content.timeScale, dev: this.dev,
      player: { id: player.id, name: player.name },
      character: characterView(this.content, char, now),
      bestiary: bestiaryView(this.content, char),
      journal: this.journalView(char),
      expedition: exp ? this.expeditionView(exp, playerId, now) : null,
      lastExpedition: lastEnded ? { id: lastEnded.id, endReason: lastEnded.endReason, reports: lastEnded.reports.slice(-12) } : null,
      combat: exp?.combatId ? combatView(this.ctx, this.world.combats[exp.combatId], playerId, now) : null,
      map: this.mapView(char, exp, now),
      open: Object.values(this.world.expeditions).filter((e) => e.state === 'forming' && e.id !== exp?.id).map((e) => ({ id: e.id, mode: e.mode, leader: this.world.players[e.leaderId].name, size: e.members.length, max: this.content.config.party.maxSize })),
      camp: {
        stores: this.content.config.camp.stores.map((id) => ({ defId: id, name: this.content.consumables[id].name, description: this.content.consumables[id].description })),
        armoury: this.content.config.camp.armoury.map((id) => ({ defId: id, name: this.content.equipment[id].name, slot: this.content.equipment[id].slot || 'tool', description: this.content.equipment[id].description })),
        fallbackModes: this.content.config.combat.fallbackModes, backgrounds: this.content.config.characters.backgrounds,
        decisionTimerMs: this.content.config.combat.decisionTimerMs,
      },
      constants: { slots: this.content.config.inventory.slots, maxParty: this.content.config.party.maxSize },
    };
    return state;
  }

  journalView(char) {
    const clues = Object.keys(char.journal.clues).map((id) => ({ id, ...pick(this.content.zone.clues[id], ['title', 'text']) }));
    const documents = Object.keys(char.journal.documents).map((id) => {
      const loc = this.content.locations[char.journal.documents[id].loc];
      return { id, ...pick(loc.documents[id], ['title', 'text']), place: loc.name };
    });
    return { clues, documents, locations: Object.keys(char.journal.locations || {}).map((id) => ({ id, name: this.content.locations[id].name })) };
  }

  advanceClock(ms) { assert(this.dev, 'Not available.', 403); this.clock.advance(ms); this.changed(); return this.tick(); }
}

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
export { clone, ATTRS, hasRoom, decayVibration };
