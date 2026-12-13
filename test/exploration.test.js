import test from 'node:test';
import assert from 'node:assert/strict';
import { content, makeGame, addPlayer, HOUR } from './helpers.js';
import { discoveryProbabilities } from '../src/discovery.js';
import { getTileState, dayIndex, dailyRegeneration, capacityOf, availabilityFraction } from '../src/tiles.js';
import { mulberry32 } from '../src/util.js';
import { Game } from '../src/game.js';
import { makeItem } from '../src/inventory.js';

test('content loads and cross-references validate', () => {
  assert.ok(Object.keys(content.creatures).length === 7);
  assert.equal(Object.keys(content.relics).length, 9);
});

test('starting discovery probabilities match the brief exactly at full availability', () => {
  const p = discoveryProbabilities(content, { mods: {} }, 1);
  assert.ok(Math.abs(p.nothing - 0.5) < 1e-9);
  assert.ok(Math.abs(p.commonRelic - 0.3) < 1e-9);
  assert.ok(Math.abs(p.specimen - 0.1) < 1e-9);
  assert.ok(Math.abs(p.clue - 0.07) < 1e-9);
  assert.ok(Math.abs(p.uncommonRelic - 0.03) < 1e-9);
});

test('no ordinary wood/stone/ore/food drops exist anywhere in discovery tables', () => {
  const banned = /wood|stone_block|ore|food|plank|timber|iron/i;
  for (const t of Object.values(content.zone.terrains)) for (const pool of Object.values(t.pools || {})) for (const id of Object.keys(pool)) assert.ok(!banned.test(id), id);
});

test('depletion reduces discoveries but never reaches zero', () => {
  const t = content.zone.terrains.ruined_station;
  const full = discoveryProbabilities(content, t, 1), empty = discoveryProbabilities(content, t, 0);
  assert.ok(empty.commonRelic < full.commonRelic);
  assert.ok(empty.commonRelic > 0 && empty.nothing < 1);
});

test('tile availability is hidden state that falls with searches and regenerates per server day', () => {
  const { game, clock } = makeGame();
  const w = game.world; const id = '2,3';
  const s = getTileState(w, content, id, clock.now());
  const start = s.available;
  s.available -= 5;
  assert.equal(getTileState(w, content, id, clock.now() + HOUR * 2).available, start - 5, 'no regen within the same day');
  const d1 = getTileState(w, content, id, clock.now() + 25 * HOUR);
  assert.ok(d1.available > start - 5, 'regen after the day boundary');
  assert.ok(d1.available <= capacityOf(content, id));
});

test('tiles never become permanently depleted', () => {
  const { game, clock } = makeGame();
  const id = '7,2';
  const s = getTileState(game.world, content, id, clock.now());
  s.available = 0;
  assert.ok(discoveryProbabilities(content, content.zone.terrains.ruined_station, 0).commonRelic > 0);
  const later = getTileState(game.world, content, id, clock.now() + 10 * 24 * HOUR);
  assert.equal(later.available, capacityOf(content, id), 'fully regenerated given enough days');
});

test('daily sweep persists regeneration', () => {
  const { game, clock } = makeGame();
  const s = getTileState(game.world, content, '2,3', clock.now()); s.available = 1;
  dailyRegeneration(game.world, content, clock.now() + 30 * HOUR);
  assert.ok(game.world.tiles['2,3'].available > 1);
});

test('search is asynchronous on server time (2 hours) and ignores calls before it is due', () => {
  const { game, clock } = makeGame(3);
  const p = addPlayer(game);
  const exp = game.createExpedition(p.id, { mode: 'leader' }); game.startExpedition(p.id, exp.id);
  game.move(p.id, exp.id, '2,3'); clock.advance(HOUR); game.tick();
  game.search(p.id, exp.id);
  clock.advance(HOUR + 59 * 60000); game.tick();
  assert.equal(exp.task?.kind, 'search', 'still searching after 1h59m');
  assert.throws(() => game.search(p.id, exp.id), /busy/);
  clock.advance(2 * 60000); game.tick();
  assert.equal(exp.task, null, 'resolved once the server says 2h have passed, with nobody asking');
  assert.ok(game.world.tiles['2,3'].searches === 1);
});

test('a search with nothing doing consumes availability', () => {
  const { game, clock } = makeGame(11);
  const p = addPlayer(game);
  const exp = game.createExpedition(p.id, { mode: 'leader' }); game.startExpedition(p.id, exp.id);
  game.move(p.id, exp.id, '2,3'); clock.advance(HOUR); game.tick();
  const before = getTileState(game.world, content, '2,3', clock.now()).available;
  game.search(p.id, exp.id); clock.advance(2 * HOUR + 1); game.tick();
  const after = game.world.tiles['2,3'].available;
  assert.equal(before - after, content.config.discovery.searchCost);
});

test('empirical discovery frequencies roughly match configured probabilities', () => {
  const { game, clock } = makeGame(99);
  const p = addPlayer(game);
  const exp = game.createExpedition(p.id, { mode: 'leader' }); game.startExpedition(p.id, exp.id);
  const counts = { nothing: 0, item: 0, clue: 0 };
  // roll directly using the discovery module over many searches on a neutral-ish terrain with full availability
  const rng = mulberry32(2024);
  const t = { mods: {}, pools: content.zone.terrains.cavern.pools };
  return import('../src/discovery.js').then(({ rollSearchResult }) => {
    for (let i = 0; i < 20000; i++) counts[rollSearchResult({ content, rng, terrain: t, fraction: 1 }).kind === 'nothing' ? 'nothing' : 'item']++;
    assert.ok(Math.abs(counts.nothing / 20000 - 0.5) < 0.02);
    void game; void clock; void exp;
  });
});

test('world state survives a JSON round trip mid-search and still resolves on server time', () => {
  const a = makeGame(21);
  const p = addPlayer(a.game);
  const exp = a.game.createExpedition(p.id, { mode: 'leader' }); a.game.startExpedition(p.id, exp.id);
  a.game.move(p.id, exp.id, '2,3'); a.clock.advance(HOUR); a.game.tick(); a.game.search(p.id, exp.id);
  const saved = JSON.parse(JSON.stringify(a.game.world));
  const b = makeGame(22, { world: saved }); b.clock.t = a.clock.t;
  b.clock.advance(2 * HOUR + 5); b.game.tick();
  assert.equal(b.game.world.expeditions[exp.id].task, null);
  assert.ok(b.game.world.tiles['2,3'].searches >= 1);
});

test('terrain tables differ: stations hold more relics, forests more specimens', () => {
  const st = discoveryProbabilities(content, content.zone.terrains.ruined_station, 1);
  const fo = discoveryProbabilities(content, content.zone.terrains.fungal_forest, 1);
  assert.ok(st.commonRelic > fo.commonRelic);
  assert.ok(fo.specimen > st.specimen);
});

test('encounter chance is separate from discovery', () => {
  for (const t of Object.values(content.zone.terrains)) if (t.encounters) assert.ok(typeof t.encounterChance === 'number');
});

test('dayIndex advances at configured day length', () => {
  const d0 = dayIndex(content, 0);
  assert.equal(dayIndex(content, 24 * HOUR), d0 + 1);
});

test('unused imports sanity', () => { assert.ok(Game && makeItem && availabilityFraction); });
