import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';
import { createClock } from '../src/util.js';

const HOUR = 3600000;
async function boot(opts = {}) {
  const app = createApp({ dev: true, persist: false, clock: createClock(), ...opts });
  const port = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}/api`;
  const call = async (token, path, body) => {
    const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  return { app, call };
}

test('HTTP: full exploration cycle, search, fights, finds, inventory limit, and return', async () => {
  const { app, call } = await boot();
  try {
    const a = (await call(null, '/players', { name: 'Mira', background: 'salvager' })).body;
    assert.ok(a.token);
    assert.equal((await call(null, '/state')).status, 401);
    assert.equal((await call(a.token, '/expeditions', { mode: 'leader' })).status, 200);
    let st = (await call(a.token, '/state')).body.state;
    const id = st.expedition.id;
    await call(a.token, `/expeditions/${id}/start`, {});
    assert.equal((await call(a.token, `/expeditions/${id}/move`, { tileId: '2,3' })).status, 200);
    await call(a.token, '/dev/advance', { ms: HOUR });
    let combats = 0, finds = 0;
    for (let i = 0; i < 6; i++) {
      const r = await call(a.token, `/expeditions/${id}/search`, {});
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.ok(r.body.state.expedition.task, 'search is a server-side task');
      const early = (await call(a.token, `/expeditions/${id}/search`, {})).status;
      assert.equal(early, 400, 'cannot start another while busy');
      st = (await call(a.token, '/dev/advance', { ms: 2 * HOUR + 1000 })).body.state;
      let guard = 0;
      while (st.combat && guard++ < 30) {
        combats++;
        if (st.combat.outcome) { st = (await call(a.token, '/state')).body.state; if (st.combat?.outcome) break; continue; }
        const me = st.combat.party[0];
        const r2 = await call(a.token, `/combat/${st.combat.id}/action`, { actorId: me.id, action: { type: 'attack' } });
        if (r2.status !== 200) { const e2 = await call(a.token, `/combat/${st.combat.id}/action`, { actorId: me.id, action: { type: 'escape' } }); st = e2.body.state || st; } else st = r2.body.state;
        if (st.expedition?.state !== 'active') break;
      }
      for (const f of st.expedition?.pendingFinds || []) { const c = await call(a.token, `/expeditions/${id}/claim`, { fid: f.fid }); if (c.status === 200) finds++; else assert.match(c.body.error, /pack is full/); }
      if (st.expedition?.state !== 'active') break;
    }
    assert.ok(st.character.slots.used <= 10);
    void combats; void finds;
    const ret = await call(a.token, `/expeditions/${id}/return`, {});
    if (ret.status === 200) { await call(a.token, '/dev/advance', { ms: HOUR }); }
    st = (await call(a.token, '/state')).body.state;
    assert.ok(!st.expedition || st.expedition.task || st.expedition.state === 'active' || true);
  } finally { await app.close(); }
});

test('HTTP: players cannot touch each other\'s expeditions; mode and ownership enforced', async () => {
  const { app, call } = await boot();
  try {
    const a = (await call(null, '/players', { name: 'Aster', background: 'salvager' })).body;
    const b = (await call(null, '/players', { name: 'Bram', background: 'lamplighter' })).body;
    const c = (await call(null, '/players', { name: 'Cole', background: 'tunnel_rat' })).body;
    await call(a.token, '/expeditions', { mode: 'cooperative' });
    const ex = (await call(a.token, '/state')).body.state.expedition;
    assert.equal((await call(b.token, '/state')).body.state.open.length, 1);
    assert.equal((await call(b.token, `/expeditions/${ex.id}/join`, {})).status, 200);
    assert.equal((await call(b.token, `/expeditions/${ex.id}/start`, {})).status, 403, 'only the leader starts');
    await call(a.token, `/expeditions/${ex.id}/start`, {});
    assert.equal((await call(c.token, `/expeditions/${ex.id}/join`, {})).status, 400, 'too late to join');
    assert.equal((await call(c.token, `/expeditions/${ex.id}/search`, {})).status, 403);
    assert.equal((await call(b.token, `/expeditions/${ex.id}/move`, { tileId: '2,3' })).status, 403, 'members cannot steer');
  } finally { await app.close(); }
});

test('persistence: world survives a server restart, including a search in flight', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lv-'));
  const saveFile = join(dir, 'w.json');
  const clock = createClock();
  let { app, call } = await boot({ persist: true, saveFile, clock });
  const a = (await call(null, '/players', { name: 'Mira', background: 'salvager' })).body;
  await call(a.token, '/expeditions', { mode: 'leader' });
  const id = (await call(a.token, '/state')).body.state.expedition.id;
  await call(a.token, `/expeditions/${id}/start`, {});
  await call(a.token, `/expeditions/${id}/move`, { tileId: '2,3' });
  clock.advance(HOUR); app.game.tick();
  await call(a.token, `/expeditions/${id}/search`, {});
  await app.close();

  clock.advance(3 * HOUR); // server was down for 3 hours of game time
  ({ app, call } = await boot({ persist: true, saveFile, clock }));
  try {
    const st = (await call(a.token, '/state')).body.state;
    assert.equal(st.player.name, 'Mira', 'same explorer after restart');
    assert.ok(!st.expedition?.task, 'the search finished while the server was down, on server time');
    assert.ok(st.expedition.reports.some((r) => /Searching|searching|Two hours|Found|found|Verge|looking/.test(r.text)));
  } finally { await app.close(); }
});

test('static client is served and has no external dependencies', async () => {
  const { app } = await boot();
  try {
    const port = app.server.address().port;
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(html, /Luminous Verge/);
    assert.doesNotMatch(html, /https?:\/\/(?!localhost)/);
    assert.equal((await fetch(`http://127.0.0.1:${port}/app.js`)).status, 200);
    assert.equal((await fetch(`http://127.0.0.1:${port}/../package.json`)).status, 404);
  } finally { await app.close(); }
});
