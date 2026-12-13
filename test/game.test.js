import test from 'node:test';
import assert from 'node:assert/strict';
import { content, makeGame, addPlayer, makeCombat, reveal, HOUR } from './helpers.js';
import { makeItem, addToInventory } from '../src/inventory.js';
import { advance } from '../src/combat/engine.js';
import { applyCombatConsequences } from '../src/consequences.js';
import { settleCharacter, maxHp, effectiveAttrs } from '../src/characters.js';
import { mulberry32 } from '../src/util.js';

function party(game, n, mode) {
  const ps = Array.from({ length: n }, (_, i) => addPlayer(game, 'Hero' + i, ['salvager', 'tunnel_rat', 'lamplighter'][i % 3]));
  const exp = game.createExpedition(ps[0].id, { mode });
  for (const p of ps.slice(1)) game.joinExpedition(p.id, exp.id);
  game.startExpedition(ps[0].id, exp.id);
  return { ps, exp };
}
const goTo = (game, clock, p, exp, tile) => { exp.tileId = tile; game.known(exp); void clock; void p; };

test('mode is chosen when organising the expedition; only the leader directs travel', () => {
  const { game } = makeGame();
  const { ps, exp } = party(game, 2, 'cooperative');
  assert.equal(exp.mode, 'cooperative');
  assert.throws(() => game.search(ps[1].id, exp.id), /leader/);
  assert.throws(() => game.createExpedition(ps[0].id, { mode: 'chaos' }), /already out|control mode/i);
});

test('cooperative combat inside a real expedition: owners act for themselves, a stranger cannot', () => {
  const { game, clock } = makeGame(5);
  const { ps, exp } = party(game, 2, 'cooperative');
  for (const p of ps) game.world.players[p.id].lastSeen = clock.now();
  game.startCombat(exp, 'glassjaw_single', { now: clock.now() });
  const cb = game.world.combats[exp.combatId];
  const [a, b] = cb.partyIds;
  assert.throws(() => game.combatAction(ps[1].id, cb.id, a, { type: 'defend' }), /not your character/);
  game.combatAction(ps[0].id, cb.id, a, { type: 'defend' });
  game.combatAction(ps[1].id, cb.id, b, { type: 'defend' });
  assert.equal(cb.round, 2);
});

test('leader mode: leader drives everyone while the others are offline; loot still goes to each owner', () => {
  const { game, clock } = makeGame(5);
  const { ps, exp } = party(game, 2, 'leader');
  game.world.players[ps[0].id].lastSeen = clock.now();
  game.world.players[ps[1].id].lastSeen = clock.now() - 10 * HOUR; // offline
  game.startCombat(exp, 'midge_swarm', { now: clock.now() });
  const cb = game.world.combats[exp.combatId];
  const [a, b] = cb.partyIds;
  assert.equal(cb.combatants[b].action, null, 'leader mode waits for the leader, not for the absent member');
  assert.throws(() => game.combatAction(ps[1].id, cb.id, b, { type: 'defend' }), /leader/);
  let guard = 0;
  while (exp.combatId && guard++ < 20) {
    for (const id of [a, b]) { const c = cb.combatants[id]; if (!c.downed && !c.action && !cb.outcome) game.combatAction(ps[0].id, cb.id, id, { type: 'attack' }); }
  }
  assert.ok(cb.outcome);
  game.tick();
  const finds = exp.pendingFinds.filter((f) => !f.claimedBy);
  if (finds.length) {
    const before = game.charOf(ps[0].id).inventory.length;
    game.claimFind(ps[1].id, exp.id, finds[0].fid);
    assert.equal(game.charOf(ps[0].id).inventory.length, before, 'leader gets nothing when a member claims');
    assert.ok(game.charOf(ps[1].id).inventory.some((i) => i.iid === finds[0].item.iid));
  }
});

test('fully asynchronous: an encounter on a search is resolved server-side while every player is offline', () => {
  const { game, clock } = makeGame(2);
  const { ps, exp } = party(game, 1, 'leader');
  game.world.players[ps[0].id].lastSeen = clock.now() - 100 * HOUR;
  let tries = 0, hit = false;
  while (!hit && tries++ < 40) {
    goTo(game, clock, ps[0], exp, '3,4');
    exp.task = { kind: 'search', startedAt: clock.now(), endsAt: clock.now() + 1, tileId: '3,4' };
    clock.advance(10); game.tick();
    hit = Object.values(game.world.combats).length > 0;
    if (exp.state !== 'active') break;
  }
  assert.ok(hit, 'an encounter happened');
  const cb = Object.values(game.world.combats)[0];
  assert.ok(cb.outcome, 'and it finished with nobody present (fallback behaviour)');
  assert.equal(exp.combatId, null);
});

test('a defeat ends the expedition, applies consequences and loses held finds', () => {
  const { game, clock } = makeGame(2);
  const { ps, exp } = party(game, 1, 'leader');
  game.world.players[ps[0].id].lastSeen = 0;
  const c = game.charOf(ps[0].id); c.settings.fallback = 'defend';
  exp.hp[c.id] = 1;
  exp.heldFinds = [{ kind: 'item', item: makeItem(content, 'mechanical_beetle'), text: '' }];
  game.startCombat(exp, 'glassjaw_single', { now: clock.now(), afterCombat: { kind: 'search' } });
  game.tick();
  assert.equal(exp.state, 'ended');
  assert.ok(c.injuries.length >= 1, 'knocked-out characters wake with an injury');
  assert.ok(!exp.pendingFinds.length, 'finds were lost with the defeat');
  assert.equal(c.expeditionId, null);
});

test('long-lasting injuries need medical treatment; temporary ones heal on their own', () => {
  const { game, clock } = makeGame(2);
  const p = addPlayer(game); const c = game.charOf(p.id);
  return import('../src/characters.js').then(({ addInjury }) => {
    const t = addInjury(content, c, 'bruised_ribs', clock.now());
    const l = addInjury(content, c, 'cracked_ribs', clock.now());
    assert.ok(maxHp(content, c) < 24 + 5 * 3 + 3, 'long injury reduces max HP');
    clock.advance(9 * HOUR); settleCharacter(content, c, clock.now());
    assert.ok(!c.injuries.some((i) => i.iid === t.iid), 'temporary injury healed by time');
    assert.ok(c.injuries.some((i) => i.iid === l.iid), 'long injury persists on its own');
    clock.advance(100 * HOUR); settleCharacter(content, c, clock.now());
    assert.ok(c.injuries.some((i) => i.iid === l.iid), 'still there days later');
    game.treat(p.id, l.iid);
    assert.throws(() => game.createExpedition(p.id, { mode: 'leader' }), /treatment/);
    clock.advance(content.config.time.treatmentMs + 1); settleCharacter(content, c, clock.now());
    const after = c.injuries.find((i) => i.iid === l.iid);
    assert.equal(after.kind, 'temporary', 'treatment downgrades long to temporary');
    clock.advance(9 * HOUR); settleCharacter(content, c, clock.now());
    assert.equal(c.injuries.length, 0);
    assert.ok(effectiveAttrs(content, c).grit === c.baseAttrs.grit);
  });
});

test('injuries change attributes (equipment and attribute interactions)', () => {
  const { game, clock } = makeGame();
  const p = addPlayer(game); const c = game.charOf(p.id);
  const before = effectiveAttrs(content, c).might;
  return import('../src/characters.js').then(({ addInjury }) => {
    addInjury(content, c, 'sprained_wrist', clock.now());
    assert.equal(effectiveAttrs(content, c).might, before - 1);
  });
});

test('equipment wears in combat, breaks, stops working, and can be repaired at camp over time', () => {
  const { game, clock } = makeGame(3);
  const p = addPlayer(game); const c = game.charOf(p.id);
  c.equipment.armor.durability = 1;
  const { ctx, combat, chars } = makeCombat({ seed: 3, party: 1, group: 'glassjaw_single', online: () => false });
  chars[0].equipment.armor.durability = 1;
  combat.combatants[combat.partyIds[0]].wear.armor = 3;
  advance(ctx, combat, 0);
  const out = applyCombatConsequences({ content, rng: mulberry32(1), now: 0, combat, chars: { [chars[0].id]: chars[0] } });
  assert.equal(chars[0].equipment.armor.durability, 0);
  assert.ok(out.lines.some((l) => /breaks/.test(l)));
  assert.equal(effectiveAttrs(content, chars[0]).agility, chars[0].baseAttrs.agility);
  c.equipment.armor.durability = 0;
  game.repair(p.id, 'armor');
  clock.advance(content.config.time.repairMsPerPoint * 16 + 1); settleCharacter(content, c, clock.now());
  assert.equal(c.equipment.armor.durability, content.equipment.oilcloth_coat.durability);
});

test('first zone is forgiving: prepared beginners rarely die across every ordinary encounter', () => {
  let deaths = 0, downs = 0, runs = 0;
  for (const g of Object.keys(content.zone.encounterGroups).filter((x) => !content.zone.encounterGroups[x].special)) {
    for (let i = 0; i < 120; i++) {
      const { ctx, combat, chars } = makeCombat({ seed: 500 + i, party: 1, group: g, online: () => false, terrain: { id: 'cavern', confined: g.startsWith('rootling') } });
      advance(ctx, combat, 1);
      const res = applyCombatConsequences({ content, rng: mulberry32(i), now: 0, combat, chars: { [chars[0].id]: chars[0] } });
      deaths += res.died.length; downs += combat.result.downed.length; runs++;
    }
  }
  assert.ok(deaths / runs < 0.005, `death rate ${deaths}/${runs}`);
  assert.ok(downs / runs < 0.05, `knockout rate ${downs}/${runs}`);
});

// ---------------------------------------------------------------- special location
function atFacility(game, seed = 1) {
  const { ps, exp } = party(game, 1, 'leader');
  reveal(game, ps[0]);
  exp.tileId = '7,2'; game.known(exp);
  return { p: ps[0], exp };
}
const doChoice = (game, clock, p, exp, id) => { game.locationChoice(p.id, exp.id, id); clock.advance(2 * HOUR); game.tick(); };

test('special locations are not ordinary tiles: unknown until a clue reveals them', () => {
  const { game } = makeGame();
  const { ps, exp } = party(game, 1, 'leader');
  exp.tileId = '7,2';
  assert.throws(() => game.enterLocation(ps[0].id, exp.id), /nothing special/);
  reveal(game, ps[0]);
  game.enterLocation(ps[0].id, exp.id);
  assert.equal(exp.locationId, 'station_vesper');
  assert.ok(game.getState(ps[0].id).expedition.location.scene.choices.length > 2);
});

test('the clue that reveals the facility can be found by ordinary searching', () => {
  const clues = Object.entries(content.zone.clues).filter(([, c]) => c.reveals?.location === 'station_vesper').map(([id]) => id);
  const placed = Object.values(content.zone.terrains).filter((t) => Object.keys(t.pools?.clue || {}).some((id) => clues.includes(id)));
  assert.ok(placed.length >= 3);
});

test('location actions take server time, show branching, and persist state across expeditions', () => {
  const { game, clock } = makeGame(8);
  const { p, exp } = atFacility(game);
  game.enterLocation(p.id, exp.id);
  doChoice(game, clock, p, exp, 'force_door');
  const sceneNow = () => game.getState(p.id).expedition.location?.scene;
  // whichever way the door went, we are either in the lobby or still in the airlock
  if (sceneNow().id !== 'lobby') doChoice(game, clock, p, exp, 'squeeze');
  assert.equal(sceneNow().id, 'lobby');
  doChoice(game, clock, p, exp, 'to_records');
  doChoice(game, clock, p, exp, 'read_valves');
  assert.ok(game.charOf(p.id).journal.documents.valve_sequence, 'document discovered');
  doChoice(game, clock, p, exp, 'back');
  doChoice(game, clock, p, exp, 'to_generator');
  assert.ok(sceneNow().choices.some((c) => c.id === 'cold_start'), 'the safe option only exists because the document was read');
  doChoice(game, clock, p, exp, 'cold_start');
  const st = game.world.locations.station_vesper;
  assert.ok(st.flags.power_on, 'world state changed');
  assert.ok(st.vibration < 4, 'quiet start');
  // leave and come back with a different expedition: the location remembers
  game.returnToCamp(p.id, exp.id); clock.advance(10 * HOUR); game.tick();
  const exp2 = game.createExpedition(p.id, { mode: 'leader' }); game.startExpedition(p.id, exp2.id);
  exp2.tileId = '7,2'; game.known(exp2);
  game.enterLocation(p.id, exp2.id);
  doChoice(game, clock, p, exp2, 'force_door'); // idempotent-ish: still need to get inside
  if (game.getState(p.id).expedition.location.scene.id !== 'lobby') doChoice(game, clock, p, exp2, 'squeeze');
  const ids = game.getState(p.id).expedition.location.scene.choices.map((c) => c.id);
  assert.ok(ids.includes('to_stairs'), 'power is still on: the stairwell is available');
});

test('documents grant relic knowledge and bestiary notes', () => {
  const { game, clock } = makeGame(8);
  const { p, exp } = atFacility(game);
  const c = game.charOf(p.id);
  c.equipment.relic1 = makeItem(content, 'resonance_stone');
  game.enterLocation(p.id, exp.id);
  exp.sceneId = 'records';
  // force the shelf search to succeed
  const env = game.locEnv(exp, content.locations.station_vesper, clock.now());
  return import('../src/locations.js').then(({ runEffects }) => {
    runEffects(env, [{ type: 'document', id: 'resonance_memo' }, { type: 'document', id: 'observation_log' }]);
    assert.equal(c.knowledge.resonance_stone, 2);
    assert.ok(c.bestiary.the_sleeper.notes.length >= 1);
  });
});

test('noise builds vibration, decays with server time, and waking the Sleeper triggers an escape, not a fight', () => {
  const { game, clock } = makeGame(4);
  const { p, exp } = atFacility(game);
  game.enterLocation(p.id, exp.id);
  exp.sceneId = 'lower_gallery';
  doChoice(game, clock, p, exp, 'tap_wall');
  const st = game.world.locations.station_vesper;
  assert.ok(st.vibration >= 5);
  const v0 = st.vibration;
  clock.advance(3 * HOUR); game.tick();
  assert.ok(game.world.locations.station_vesper.vibration < v0 - 1.5, 'vibration decays with server time');
  // push over the threshold
  st.vibration = 9.5; st.vibrationAt = clock.now();
  game.world.players[p.id].lastSeen = 0;
  doChoice(game, clock, p, exp, 'tap_wall');
  const cb = Object.values(game.world.combats).find((c) => c.groupId === 'the_sleeper_room');
  assert.ok(cb, 'the Sleeper woke');
  assert.equal(cb.objective.type, 'escape');
  game.tick();
  assert.ok(cb.outcome === 'escaped' || cb.outcome === 'defeat');
  const after = game.world.locations.station_vesper;
  assert.ok(after.flags.sleeper_stirred, 'the location has changed');
  assert.ok(after.vibration <= content.config.sleeper.vibrationAfterWake + 1);
});

test('objects respawn only after their configured time; world state persists through a save/load', () => {
  const { game, clock } = makeGame(8);
  const { p, exp } = atFacility(game);
  game.enterLocation(p.id, exp.id);
  const loc = content.locations.station_vesper;
  const env = game.locEnv(exp, loc, clock.now());
  return import('../src/locations.js').then(({ runEffects }) => {
    runEffects(env, [{ type: 'object', id: 'organ_case' }]);
    assert.equal(exp.pendingFinds.length, 1);
    runEffects(env, [{ type: 'object', id: 'organ_case' }]);
    assert.equal(exp.pendingFinds.length, 1, 'cannot take it twice');
    const saved = JSON.parse(JSON.stringify(game.world));
    assert.ok(saved.locations.station_vesper.taken.organ_case);
    clock.advance(loc.objects.organ_case.respawnHours * HOUR + 1);
    runEffects(game.locEnv(exp, loc, clock.now()), [{ type: 'object', id: 'organ_case' }]);
    assert.equal(exp.pendingFinds.length, 2, 'respawned after 14 days');
  });
});

test('travel and return take time; ordinary tiles are never special locations', () => {
  const { game, clock } = makeGame(1);
  const { ps, exp } = party(game, 1, 'leader');
  game.move(ps[0].id, exp.id, '2,3');
  assert.equal(exp.tileId, '1,3');
  clock.advance(content.config.time.travelMs + 1); game.tick();
  assert.equal(exp.tileId, '2,3');
  game.returnToCamp(ps[0].id, exp.id);
  assert.equal(exp.state, 'active');
  clock.advance(content.config.time.travelMs + 1); game.tick();
  assert.equal(exp.state, 'ended');
  for (const t of Object.values(content.tiles)) if (t.id !== '7,2') assert.ok(!Object.values(content.locations).some((l) => l.anchorTile === t.id));
});

test('addToInventory import used', () => { assert.ok(addToInventory); });
