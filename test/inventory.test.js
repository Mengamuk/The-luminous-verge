import test from 'node:test';
import assert from 'node:assert/strict';
import { content, makeGame, addPlayer } from './helpers.js';
import { makeItem, addToInventory, equipRelic, unequipRelic, freeSlots } from '../src/inventory.js';

test('inventory holds exactly 10 ordinary slots; starting kit uses 3', () => {
  const { game } = makeGame(); const p = addPlayer(game); const c = game.charOf(p.id);
  assert.equal(content.config.inventory.slots, 10);
  assert.equal(c.inventory.length, 3);
  for (let i = 0; i < 7; i++) addToInventory(content, c, makeItem(content, 'fossilized_seed'));
  assert.equal(freeSlots(content, c), 0);
  assert.throws(() => addToInventory(content, c, makeItem(content, 'mechanical_beetle')), /pack is full/);
});

test('identical relics and consumables never stack: each takes its own slot', () => {
  const { game } = makeGame(); const p = addPlayer(game); const c = game.charOf(p.id);
  const before = c.inventory.length;
  addToInventory(content, c, makeItem(content, 'fossilized_seed'));
  addToInventory(content, c, makeItem(content, 'fossilized_seed'));
  assert.equal(c.inventory.length, before + 2);
  assert.equal(new Set(c.inventory.map((i) => i.iid)).size, c.inventory.length);
});

test('equipment lives in separate slots and does not use pack space', () => {
  const { game } = makeGame(); const p = addPlayer(game); const c = game.charOf(p.id);
  assert.ok(c.equipment.weapon && c.equipment.tool && c.equipment.armor);
  assert.equal(c.inventory.filter((i) => i.kind === 'equipment').length, 0);
});

test('relics can be equipped (freeing a pack slot) and un-equipped only if there is room', () => {
  const { game } = makeGame(); const p = addPlayer(game); const c = game.charOf(p.id);
  const r = addToInventory(content, c, makeItem(content, 'copper_listening_cone'));
  const used = c.inventory.length;
  equipRelic(content, c, r.iid, 'relic1');
  assert.equal(c.inventory.length, used - 1);
  while (c.inventory.length < 10) addToInventory(content, c, makeItem(content, 'fossilized_seed'));
  assert.throws(() => unequipRelic(content, c, 'relic1'), /pack is full/);
});

test('inventory limits shape expedition outcomes: a full pack cannot claim a find', () => {
  const { game, clock } = makeGame(5); const p = addPlayer(game); const c = game.charOf(p.id);
  while (c.inventory.length < 10) addToInventory(content, c, makeItem(content, 'fossilized_seed'));
  const exp = game.createExpedition(p.id, { mode: 'leader' }); game.startExpedition(p.id, exp.id);
  exp.pendingFinds.push({ fid: 'f1', item: makeItem(content, 'mechanical_beetle'), claimedBy: null });
  assert.throws(() => game.claimFind(p.id, exp.id, 'f1'), /pack is full/);
  game.discard(p.id, c.inventory[0].iid);
  game.claimFind(p.id, exp.id, 'f1');
  assert.equal(c.inventory.length, 10);
  void clock;
});

test('unclaimed finds are lost when the expedition ends', () => {
  const { game } = makeGame(5); const p = addPlayer(game); const c = game.charOf(p.id);
  const exp = game.createExpedition(p.id, { mode: 'leader' }); game.startExpedition(p.id, exp.id);
  exp.pendingFinds.push({ fid: 'f1', item: makeItem(content, 'mechanical_beetle'), claimedBy: null });
  game.returnToCamp(p.id, exp.id);
  assert.equal(exp.state, 'ended');
  assert.ok(!c.inventory.some((i) => i.defId === 'mechanical_beetle'));
});

test('relic knowledge is hidden until learned; examining reveals tier 1; documents unlock more', () => {
  const { game } = makeGame(); const p = addPlayer(game); const c = game.charOf(p.id);
  return import('../src/characters.js').then(({ relicView, examineRelic, raiseKnowledge }) => {
    const cap = addToInventory(content, c, makeItem(content, 'ceramic_memory_capsule'));
    let v = relicView(content, c, cap);
    assert.equal(v.knowledge, 0); assert.equal(v.lore.length, 0); assert.equal(v.abilities.length, 0);
    examineRelic(content, c, cap.iid);
    v = relicView(content, c, cap); assert.equal(v.lore.length, 1);

    const stone = addToInventory(content, c, makeItem(content, 'resonance_stone'));
    assert.equal(relicView(content, c, stone).abilities.length, 1, 'known function');
    raiseKnowledge(content, c, 'resonance_stone', 2);
    assert.equal(relicView(content, c, stone).abilities.length, 2, 'second function appears after research');

    const seed = addToInventory(content, c, makeItem(content, 'fossilized_seed'));
    examineRelic(content, c, seed.iid);
    assert.equal(relicView(content, c, seed).abilities.length, 0, 'some relics simply do nothing');
  });
});
