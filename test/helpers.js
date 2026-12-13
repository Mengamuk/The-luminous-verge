import { loadContent } from '../src/content.js';
import { Game } from '../src/game.js';
import { createCharacter, maxHp } from '../src/characters.js';
import { createCombat } from '../src/combat/engine.js';
import { mulberry32, manualClock } from '../src/util.js';

export const content = loadContent();
export const HOUR = 3600000;

export function makeGame(seed = 1, opts = {}) {
  const clock = manualClock();
  const game = new Game({ content: opts.content || content, clock, rng: mulberry32(seed), world: opts.world });
  return { game, clock };
}
export function addPlayer(game, name = 'Mira', background = 'salvager') { return game.createPlayer({ name, background }).player; }

export function makeCombat({ seed = 5, party = 1, group, mode = 'leader', online = () => true, terrain = { id: 'cavern', confined: false }, background = 'salvager', objective = null } = {}) {
  const rng = mulberry32(seed);
  const ctx = { content, rng, isOnline: online };
  const chars = Array.from({ length: party }, (_, k) => createCharacter(content, { playerId: 'p' + k, name: 'Hero' + k, background }));
  const combat = createCombat(ctx, {
    id: 'c', expeditionId: 'x', mode, leaderId: 'p0', groupId: group, terrain, objective, now: 0,
    party: chars.map((c) => ({ char: c, hp: maxHp(content, c), playerId: c.playerId })),
  });
  return { ctx, combat, chars };
}

// Give the player knowledge of the facility and fast-forward them to its anchor tile.
export function reveal(game, player) {
  const c = game.charOf(player.id);
  c.journal.locations.station_vesper = true;
}
