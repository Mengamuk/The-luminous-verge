// HTTP API + static client. Zero dependencies.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContent } from './content.js';
import { Game, newWorld } from './game.js';
import { loadWorld, createSaver } from './store.js';
import { mulberry32, createClock, GameError } from './util.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

export function createApp({ saveFile = join(ROOT, 'save', 'world.json'), timeScale = 1, dev = false, clock = createClock(), persist = true } = {}) {
  const content = loadContent({ timeScale });
  const world = (persist && loadWorld(saveFile)) || newWorld();
  const rng = mulberry32(Date.now() & 0xffffffff);
  const saver = persist ? createSaver(saveFile, () => game.world) : { schedule() {}, flush() {} };
  const game = new Game({ content, clock, rng, world, dev, onChange: () => saver.schedule() });

  const send = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  const readBody = (req) => new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) { reject(new GameError('Body too large', 413)); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new GameError('Invalid JSON')); } });
  });

  async function api(req, res, url) {
    const body = req.method === 'POST' ? await readBody(req) : {};
    const path = url.pathname.replace(/^\/api/, '');
    if (req.method === 'POST' && path === '/players') {
      const { player, token } = game.createPlayer(body);
      return send(res, 200, { token, state: game.getState(player.id) });
    }
    const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
    const player = game.authenticate(auth);
    const pid = player.id;
    let m;
    const state = () => send(res, 200, { ok: true, state: game.getState(pid) });
    if (req.method === 'GET' && path === '/state') return state();
    if (req.method === 'POST') {
      if (path === '/character/replace') { game.replaceCharacter(pid, body); return state(); }
      if (path === '/camp/equip') { game.equip(pid, body.iid, body.slot); return state(); }
      if (path === '/camp/unequip') { game.unequip(pid, body.slot); return state(); }
      if (path === '/camp/discard') { game.discard(pid, body.iid); return state(); }
      if (path === '/camp/examine') { const r = game.examine(pid, body.iid); return send(res, 200, { ok: true, examine: r, state: game.getState(pid) }); }
      if (path === '/camp/armoury') { game.armoury(pid, body.defId); return state(); }
      if (path === '/camp/stores') { game.stores(pid, body.defId); return state(); }
      if (path === '/camp/treat') { game.treat(pid, body.iid); return state(); }
      if (path === '/camp/repair') { game.repair(pid, body.slot); return state(); }
      if (path === '/camp/fallback') { game.setFallback(pid, body.mode); return state(); }
      if (path === '/expeditions') { game.createExpedition(pid, body); return state(); }
      if ((m = path.match(/^\/expeditions\/([^/]+)\/(\w+)$/))) {
        const [, id, action] = m;
        const actions = {
          join: () => game.joinExpedition(pid, id), leave: () => game.leaveExpedition(pid, id), start: () => game.startExpedition(pid, id),
          search: () => game.search(pid, id), move: () => game.move(pid, id, body.tileId), return: () => game.returnToCamp(pid, id),
          enter: () => game.enterLocation(pid, id), choice: () => game.locationChoice(pid, id, body.choiceId), claim: () => game.claimFind(pid, id, body.fid),
        };
        if (!actions[action]) throw new GameError('Unknown action', 404);
        actions[action]();
        return state();
      }
      if ((m = path.match(/^\/combat\/([^/]+)\/action$/))) { game.combatAction(pid, m[1], body.actorId, body.action); return state(); }
      if (path === '/dev/advance') { game.advanceClock(Number(body.ms) || 0); return state(); }
    }
    throw new GameError('Not found', 404);
  }

  async function staticFile(req, res, url) {
    let p = normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
    if (p === '/' || p === '') p = '/index.html';
    try {
      const data = await readFile(join(ROOT, 'public', p));
      res.writeHead(200, { 'content-type': MIME[extname(p)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(data);
    } catch { res.writeHead(404); res.end('Not found'); }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else await staticFile(req, res, url);
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) console.error(e);
      send(res, status, { error: e.message, code: e.code || 'error' });
    }
  });

  let sweep = null;
  return {
    game, server, content, saver,
    listen(port, host = '0.0.0.0') {
      return new Promise((resolve) => {
        server.listen(port, host, () => { sweep = setInterval(() => { try { game.tick(); } catch (e) { console.error('sweep', e); } }, 5000); resolve(server.address().port); });
      });
    },
    close() { clearInterval(sweep); saver.flush(); return new Promise((r) => server.close(r)); },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const timeScale = Number(process.env.LV_TIME_SCALE || 1);
  const dev = process.env.LV_DEV === '1';
  const app = createApp({ timeScale, dev, saveFile: process.env.LV_SAVE_FILE || join(ROOT, 'save', 'world.json') });
  const port = Number(process.env.PORT || 3000);
  app.listen(port).then((p) => console.log(`The Luminous Verge on http://localhost:${p}  (timeScale x${timeScale}${dev ? ', dev tools on' : ''})`));
  const bye = () => { app.close().then(() => process.exit(0)); };
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
}
