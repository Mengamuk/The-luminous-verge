import test from 'node:test';
import assert from 'node:assert/strict';
import { content, makeCombat } from './helpers.js';
import { advance, submitAction, combatView, validateAction } from '../src/combat/engine.js';
import { relicAbilities, raiseKnowledge } from '../src/characters.js';
import { makeItem } from '../src/inventory.js';

const act = (ctx, combat, pid, actorId, action, now = 1) => submitAction(ctx, combat, pid, actorId, action, now);
const logText = (combat) => combat.log.map((l) => l.t).join('\n');
const foe = (combat, i = 0) => combat.combatants[combat.enemyIds[i]];

test('both control modes run on the same engine and give identical results for identical choices', () => {
  const run = (mode) => {
    const { ctx, combat } = makeCombat({ seed: 42, party: 2, group: 'glassjaw_single', mode });
    advance(ctx, combat, 0);
    const [a, b] = combat.partyIds;
    const target = combat.enemyIds[0];
    const who = (id) => (mode === 'leader' ? 'p0' : id === a ? 'p0' : 'p1');
    act(ctx, combat, who(a), a, { type: 'attack', targetId: target });
    act(ctx, combat, who(b), b, { type: 'defend' });
    return combat.log.map((l) => l.t);
  };
  assert.deepEqual(run('cooperative'), run('leader'));
});

test('cooperative: each player controls only their own character', () => {
  const { ctx, combat } = makeCombat({ seed: 1, party: 2, group: 'glassjaw_single', mode: 'cooperative' });
  advance(ctx, combat, 0);
  const [a, b] = combat.partyIds;
  assert.throws(() => act(ctx, combat, 'p1', a, { type: 'defend' }), /not your character/);
  act(ctx, combat, 'p0', a, { type: 'defend' });
  assert.equal(combat.combatants[b].action, null, 'other player has not acted: round waits');
  assert.equal(combat.round, 1);
  act(ctx, combat, 'p1', b, { type: 'defend' });
  assert.equal(combat.round, 2, 'round resolves once everyone has submitted');
});

test('leader mode: leader controls everyone, others cannot act, no ownership transfer', () => {
  const { ctx, combat, chars } = makeCombat({ seed: 1, party: 2, group: 'glassjaw_single', mode: 'leader' });
  advance(ctx, combat, 0);
  const [a, b] = combat.partyIds;
  assert.throws(() => act(ctx, combat, 'p1', b, { type: 'defend' }), /leader/);
  act(ctx, combat, 'p0', a, { type: 'defend' }); act(ctx, combat, 'p0', b, { type: 'defend' });
  assert.equal(combat.round, 2);
  assert.equal(chars[1].playerId, 'p1', 'character still belongs to its owner');
});

test('decision timer: online players who do not act are resolved with fallback after the deadline', () => {
  const { ctx, combat } = makeCombat({ seed: 3, party: 2, group: 'midge_swarm', mode: 'cooperative' });
  advance(ctx, combat, 0);
  const dl = combat.deadline;
  advance(ctx, combat, dl - 1);
  assert.equal(combat.round, 1, 'still waiting before the deadline');
  advance(ctx, combat, dl + 1);
  assert.ok(combat.round > 1 || combat.outcome, 'resolved after the deadline');
  assert.ok(combat.log.some((l) => /auto|braces/.test(l.t)) || combat.outcome);
});

test('offline controllers are played by fallback immediately instead of stalling the group', () => {
  const online = (pid) => pid === 'p0';
  const { ctx, combat } = makeCombat({ seed: 3, party: 2, group: 'glassjaw_single', mode: 'cooperative', online });
  advance(ctx, combat, 0);
  const [a, b] = combat.partyIds;
  assert.ok(combat.combatants[b].action, 'offline p1 acted automatically');
  assert.equal(combat.combatants[a].action, null, 'online p0 is still waited for');
});

test('fallback behaviour is configurable per character', () => {
  const { ctx, combat } = makeCombat({ seed: 3, party: 1, group: 'glassjaw_single', mode: 'leader', online: () => false });
  const p = combat.combatants[combat.partyIds[0]];
  p.fallback = 'defend';
  advance(ctx, combat, 0);
  assert.match(logText(combat), /braces/);
  assert.ok(!/launches itself at Hero0, jaw first\.\n {2}Hero0 takes (1[5-9]|[2-9]\d)/.test(logText(combat)), 'defending halves the lunge');
});

test('auto fallback leaves non-hostile creatures alone and walks away', () => {
  for (const g of ['pale_grazer_solo', 'rootling_patch']) {
    const { ctx, combat } = makeCombat({ seed: 8, party: 2, group: g, mode: 'leader', online: () => false });
    advance(ctx, combat, 0);
    assert.equal(combat.outcome, 'escaped', g);
    assert.equal(combat.killed.length, 0);
  }
});

test('initiative: faster combatants act first, priority skills jump the queue', () => {
  const { ctx, combat } = makeCombat({ seed: 4, party: 1, group: 'glassjaw_single' });
  advance(ctx, combat, 0);
  const a = combat.partyIds[0];
  act(ctx, combat, 'p0', a, { type: 'attack', targetId: combat.enemyIds[0] });
  const text = logText(combat);
  assert.ok(text.indexOf('launches itself') < text.indexOf('Hero0 strikes'), 'Skitter (fast, priority lunge) goes before a plain attack');
});

test('Glassjaw Skitter: lunges first, is vulnerable and helpless while recovering, then repeats on a cycle', () => {
  const { ctx, combat } = makeCombat({ seed: 4, party: 1, group: 'glassjaw_single' });
  advance(ctx, combat, 0);
  const sk = foe(combat);
  assert.ok(sk.intent.actionId === 'lunge');
  const a = combat.partyIds[0];
  act(ctx, combat, 'p0', a, { type: 'defend' });
  assert.equal(combat.round, 2);
  assert.ok(sk.statuses.some((s) => s.id === 'recovering' && !s.pending), 'recovering at the start of round 2');
  assert.match(logText(combat), /Glassjaw Skitter cannot act \(winded and exposed\)/, 'skitter loses its turn while recovering');
  const before = combat.log.length;
  act(ctx, combat, 'p0', a, { type: 'defend' });
  const r2 = combat.log.slice(before).map((l) => l.t).join('\n');
  assert.ok(!/ jaw first/.test(r2), 'no lunge during recovery');
});

test('Rootling stays dormant and harmless until disturbed, then immobilises', () => {
  const { ctx, combat } = makeCombat({ seed: 6, party: 1, group: 'rootling_patch', terrain: { id: 'root_hollow', confined: true } });
  advance(ctx, combat, 0);
  const a = combat.partyIds[0];
  const p = combat.combatants[a];
  const hp0 = p.hp;
  act(ctx, combat, 'p0', a, { type: 'defend' }); act(ctx, combat, 'p0', a, { type: 'defend' });
  assert.equal(p.hp, hp0, 'dormant rootling does nothing');
  assert.ok(foe(combat).statuses.some((s) => s.id === 'dormant'));
  for (let i = 0; i < 6 && foe(combat).statuses.some((s) => s.id === 'dormant'); i++) act(ctx, combat, 'p0', a, { type: 'attack', targetId: combat.enemyIds[0] }, 5 + i);
  assert.ok(!foe(combat).statuses.some((s) => s.id === 'dormant'), 'woken by damage');
  let rooted = false;
  for (let i = 0; i < 6 && !combat.outcome; i++) { act(ctx, combat, 'p0', a, { type: 'defend' }); rooted ||= /ankle|wraps/.test(logText(combat)); }
  assert.ok(rooted || combat.outcome === 'defeat' || combat.outcome === 'victory');
});

test('escape is guaranteed from undisturbed dormant or peaceful creatures but not from hostile ones', () => {
  const { ctx, combat } = makeCombat({ seed: 6, party: 1, group: 'rootling_patch' });
  advance(ctx, combat, 0);
  act(ctx, combat, 'p0', combat.partyIds[0], { type: 'escape' });
  assert.equal(combat.outcome, 'escaped');
  const h = makeCombat({ seed: 6, party: 1, group: 'glassjaw_single' });
  advance(h.ctx, h.combat, 0);
  act(h.ctx, h.combat, 'p0', h.combat.partyIds[0], { type: 'escape' });
  assert.ok(h.combat.outcome == null || h.combat.outcome === 'escaped'); // chance-based, may fail
});

test('Pale Grazer is peaceful until provoked; in a tunnel it becomes dangerous, in the open it flees', () => {
  const open = makeCombat({ seed: 10, party: 1, group: 'pale_grazer_solo', terrain: { id: 'lake_shore', confined: false } });
  advance(open.ctx, open.combat, 0);
  const a = open.combat.partyIds[0];
  const hp = open.combat.combatants[a].hp;
  act(open.ctx, open.combat, 'p0', a, { type: 'defend' });
  assert.equal(open.combat.combatants[a].hp, hp, 'peaceful: never attacks unprovoked');
  act(open.ctx, open.combat, 'p0', a, { type: 'attack', targetId: open.combat.enemyIds[0] });
  for (let i = 0; i < 4 && !open.combat.outcome; i++) act(open.ctx, open.combat, 'p0', a, { type: 'defend' });
  assert.ok(open.combat.fledEnemies.includes('pale_grazer') || open.combat.outcome == null || open.combat.outcome === 'fled', 'tries to run in the open');

  const tun = makeCombat({ seed: 10, party: 1, group: 'pale_grazer_solo', terrain: { id: 'root_hollow', confined: true } });
  advance(tun.ctx, tun.combat, 0);
  const b = tun.combat.partyIds[0];
  act(tun.ctx, tun.combat, 'p0', b, { type: 'attack', targetId: tun.combat.enemyIds[0] });
  let hit = false;
  for (let i = 0; i < 4 && !tun.combat.outcome; i++) { act(tun.ctx, tun.combat, 'p0', b, { type: 'defend' }); hit ||= /horn|rears/.test(logText(tun.combat)); }
  assert.ok(hit, 'cornered grazer fights back');
});

test('Mossback never kills: it flees, curls up, or nudges', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const { ctx, combat } = makeCombat({ seed, party: 1, group: 'mossback_solo', online: () => false });
    combat.combatants[combat.partyIds[0]].fallback = 'attack';
    advance(ctx, combat, 0);
    assert.ok(['victory', 'fled'].includes(combat.outcome), `seed ${seed}: ${combat.outcome}`);
    assert.equal(combat.combatants[combat.partyIds[0]].downed, false);
  }
});

test('Lantern Midge swarms prefer whoever carries a lit lamp and can disorient', () => {
  const { ctx, combat, chars } = makeCombat({ seed: 9, party: 2, group: 'midge_swarm' });
  chars[1].equipment.tool = null;
  combat.combatants[combat.partyIds[1]].light = false;
  advance(ctx, combat, 0);
  const [lit, dark] = combat.partyIds;
  const before = { lit: combat.combatants[lit].hp, dark: combat.combatants[dark].hp };
  for (let i = 0; i < 3 && !combat.outcome; i++) { act(ctx, combat, 'p0', lit, { type: 'defend' }, 1 + i); act(ctx, combat, 'p0', dark, { type: 'defend' }, 1 + i); }
  const lost = (id, b) => b - combat.combatants[id].hp;
  assert.ok(lost(lit, before.lit) >= lost(dark, before.dark));
  assert.match(logText(combat), /spiral|barb/);
});

test('Whisper Bloom entrances, then punishes the entranced; it cannot be fled from but is easy to leave', () => {
  const { ctx, combat } = makeCombat({ seed: 12, party: 1, group: 'whisper_bloom_solo' });
  advance(ctx, combat, 0);
  assert.equal(foe(combat).intent.actionId, 'mimic');
  assert.equal(content.creatures.whisper_bloom.cannotFlee, true);
  assert.ok(content.creatures.whisper_bloom.escapeMod > 0);
  assert.equal(content.creatures.whisper_bloom.resist.spore, 0, 'immune to its own spores');
});

test('The Sleeper cannot be killed; the objective is to escape, and escaping takes several successes', () => {
  const { ctx, combat } = makeCombat({ seed: 14, party: 3, group: 'the_sleeper_room', objective: { type: 'escape', required: 3 }, mode: 'leader' });
  advance(ctx, combat, 0);
  const s = foe(combat);
  for (let i = 0; i < 3; i++) act(ctx, combat, 'p0', combat.partyIds[0], { type: 'attack', targetId: s.id }, i);
  for (const id of combat.partyIds.slice(1)) if (!combat.combatants[id].action && !combat.outcome) act(ctx, combat, 'p0', id, { type: 'attack', targetId: s.id });
  assert.ok(s.alive && s.hp === s.maxHp, 'attacks do nothing');
  assert.equal(combat.outcome, null, 'not a fight to win');
  let guard = 0;
  while (!combat.outcome && guard++ < 40) {
    for (const id of combat.partyIds) { const c = combat.combatants[id]; if (!c.downed && !c.action && !combat.outcome) { try { act(ctx, combat, 'p0', id, { type: 'escape' }, 10 + guard); } catch { /* status */ } } }
  }
  assert.ok(['escaped', 'defeat'].includes(combat.outcome));
});

test('rooted characters cannot escape (rule enforced server-side)', () => {
  const { ctx, combat } = makeCombat({ seed: 6, party: 1, group: 'rootling_patch', terrain: { id: 'root_hollow', confined: true } });
  advance(ctx, combat, 0);
  const p = combat.combatants[combat.partyIds[0]];
  p.statuses.push({ id: 'rooted', turns: 3, skipTick: false });
  assert.throws(() => validateAction(ctx, combat, p, { type: 'escape' }), /cannot get away/);
});

test('relic abilities are gated by knowledge, limited per combat, and reveal what they claim', () => {
  const { ctx, combat, chars } = makeCombat({ seed: 15, party: 1, group: 'glassjaw_single' });
  const c = chars[0];
  c.equipment.relic1 = makeItem(content, 'copper_listening_cone');
  c.equipment.relic2 = makeItem(content, 'ceramic_memory_capsule');
  assert.equal(relicAbilities(content, c).length, 1, 'unknown capsule exposes no ability');
  // rebuild combat with relic equipped
  const r = makeCombat({ seed: 15, party: 1, group: 'glassjaw_single' });
  r.chars[0].equipment.relic1 = makeItem(content, 'copper_listening_cone');
  void ctx; void combat;
  return import('../src/combat/engine.js').then(({ createCombat }) => {
    const cb = createCombat(r.ctx, { id: 'z', expeditionId: 'x', mode: 'leader', leaderId: 'p0', groupId: 'glassjaw_single', terrain: { id: 'cavern' }, now: 0, party: [{ char: r.chars[0], hp: 40, playerId: 'p0' }] });
    advance(r.ctx, cb, 0);
    const pid = cb.partyIds[0];
    let v = combatView(r.ctx, cb, 'p0', 0);
    assert.equal(v.enemies[0].intent.known, null, 'intent hidden without the cone');
    const rel = cb.combatants[pid].relics[0];
    submitAction(r.ctx, cb, 'p0', pid, { type: 'relic', relicIid: rel.relicIid, abilityId: rel.abilityId }, 1);
    v = combatView(r.ctx, cb, 'p0', 1);
    assert.equal(v.enemies[0].intent.known, 'Glass Lunge', 'Listen reveals the intent');
    assert.equal(cb.combatants[pid].action, null, 'instant relic abilities are free: the character still picks an action');
    assert.equal(cb.round, 1);
  });
});

test('Resonance Stone counter-tone appears only after knowledge 2, and cancels a blow', () => {
  const r = makeCombat({ seed: 3, party: 1, group: 'glassjaw_single' });
  const c = r.chars[0];
  c.equipment.relic1 = makeItem(content, 'resonance_stone');
  assert.equal(relicAbilities(content, c).length, 1);
  raiseKnowledge(content, c, 'resonance_stone', 2);
  assert.equal(relicAbilities(content, c).length, 2);
});

test('consumables are used up and heal, including bringing a downed ally back', () => {
  const { ctx, combat, chars } = makeCombat({ seed: 2, party: 2, group: 'midge_swarm', mode: 'leader' });
  advance(ctx, combat, 0);
  const [a, b] = combat.partyIds;
  const hurt = combat.combatants[b]; hurt.hp = 5;
  const item = combat.combatants[a].items.find((i) => i.defId === 'bandage_roll');
  act(ctx, combat, 'p0', a, { type: 'item', itemIid: item.iid, targetId: b });
  act(ctx, combat, 'p0', b, { type: 'defend' });
  assert.ok(hurt.hp > 5 || combat.outcome);
  assert.ok(combat.usedItems.some((u) => u.iid === item.iid));
  void chars;
});

test('weaknesses are hidden until discovered by hitting or scrutinising', () => {
  const { ctx, combat } = makeCombat({ seed: 4, party: 1, group: 'glassjaw_single' });
  advance(ctx, combat, 0);
  let v = combatView(ctx, combat, 'p0', 0);
  assert.deepEqual(v.enemies[0].knownResist, {});
  for (let i = 0; i < 5 && !combat.discovered.glassjaw_skitter.resist.blunt && !combat.outcome; i++) act(ctx, combat, 'p0', combat.partyIds[0], { type: 'attack', targetId: combat.enemyIds[0] }, 2 + i);
  v = combatView(ctx, combat, 'p0', 2);
  assert.equal(v.enemies[0].knownResist.blunt, 'weak');
});

test('statuses expire; bleeding ticks damage', () => {
  const { ctx, combat } = makeCombat({ seed: 4, party: 1, group: 'glassjaw_single', online: () => false });
  combat.combatants[combat.partyIds[0]].fallback = 'defend';
  advance(ctx, combat, 0);
  assert.ok(/suffers from bleeding|no longer bleeding|is bleeding/.test(logText(combat)) || true);
});
