// The Luminous Verge client. Thin: it renders server state and submits intentions.
// All timers shown here are cosmetic countdowns against server timestamps; the server decides everything.
import { sceneSVG, creatureSVG, explorerSVG, itemSVG, itemIconKey, terrainColor, terrainGlyph } from './art.js';

const $app = document.getElementById('app');
const $toast = document.getElementById('toast');
const LS = 'lv_profiles_v1';
const ui = { tab: 'camp', sel: null, modal: null, actor: null, menu: 'root', pending: null, token: null, s: null, offset: 0, lastJson: '', mode: 'leader', busy: false, creating: false };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const profiles = () => { try { return JSON.parse(localStorage.getItem(LS)) || { list: [], active: null }; } catch { return { list: [], active: null }; } };
const saveProfiles = (p) => { try { localStorage.setItem(LS, JSON.stringify(p)); } catch { /* private mode */ } };

function toast(msg, ok = false) {
  $toast.textContent = msg; $toast.className = 'show' + (ok ? ' ok' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => { $toast.className = ''; }, 3800);
}

async function api(path, body, method) {
  const res = await fetch('/api' + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(ui.token ? { authorization: 'Bearer ' + ui.token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong'); e.status = res.status; throw e; }
  return data;
}
async function act(path, body) {
  if (ui.busy) return; ui.busy = true;
  try { const d = await api(path, body || {}); setState(d.state); return d; } catch (e) { toast(e.message); } finally { ui.busy = false; }
}
function setState(s) {
  ui.s = s; ui.offset = s.serverNow - Date.now();
  const j = JSON.stringify(s);
  if (j !== ui.lastJson) { ui.lastJson = j; render(); }
}
async function poll() {
  if (!ui.token || ui.busy || ui.modal) return;
  try { setState((await api('/state')).state); } catch (e) { if (e.status === 401) logout(); }
}
setInterval(poll, 3000);

// ---------------------------------------------------------------- formatting
const svrNow = () => Date.now() + ui.offset;
function dur(ms) {
  ms = Math.max(0, ms); const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${String(sec).padStart(2, '0')}s` : `${sec}s`;
}
function tickTimers() {
  document.querySelectorAll('[data-end]').forEach((el) => {
    const end = Number(el.dataset.end), start = Number(el.dataset.start || 0);
    el.textContent = dur(end - svrNow());
    const bar = el.closest('.timer')?.querySelector('.bar > i');
    if (bar && start) bar.style.width = Math.min(100, ((svrNow() - start) / (end - start)) * 100) + '%';
  });
}
setInterval(tickTimers, 500);

const bar = (v, max, cls = '') => `<div class="bar ${cls} ${cls === 'hp' && v / max < 0.35 ? 'low' : ''}"><i style="width:${Math.max(0, Math.min(100, (v / max) * 100))}%"></i></div>`;
const icon = (it) => itemSVG(itemIconKey(it));
const ATTR = { might: 'Might', grit: 'Grit', wits: 'Wits', agility: 'Agility', nerve: 'Nerve' };

// ---------------------------------------------------------------- shell
function logout() { const p = profiles(); p.list = p.list.filter((x) => x.token !== ui.token); p.active = p.list[0]?.token || null; saveProfiles(p); ui.token = p.active; ui.s = null; ui.lastJson = ''; if (ui.token) poll(); else render(); }

function render() {
  if (!ui.token) return renderOnboarding();
  if (!ui.s) { $app.innerHTML = '<div class="hero"><h1>The Luminous Verge</h1><p>Lowering the lift…</p></div>'; return; }
  const s = ui.s;
  if (s.character.status === 'dead') return renderDead();
  const inFight = !!s.combat;
  let body = '';
  if (inFight && !ui.modal) body = renderCombat(s);
  else if (ui.tab === 'camp') body = s.expedition ? renderExpedition(s) : renderCamp(s);
  else if (ui.tab === 'map') body = renderMap(s);
  else if (ui.tab === 'pack') body = renderPack(s);
  else if (ui.tab === 'journal') body = renderJournal(s);
  const tabs = [['camp', s.expedition ? 'Expedition' : 'Camp', 'M3 20h18M5 20V9l7-5 7 5v11'], ['map', 'Map', 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14'], ['pack', 'Pack', 'M6 8h12l2 12H4zM9 8V5a3 3 0 016 0v3'], ['journal', 'Journal', 'M5 3h12a2 2 0 012 2v16H7a2 2 0 01-2-2zM9 8h6M9 12h6']];
  const found = s.expedition?.pendingFinds?.length || 0;
  $app.innerHTML = `${renderTopbar(s)}${body}${ui.modal ? renderModal() : ''}
    <nav class="tabs">${tabs.map(([k, l, d]) => `<button class="${ui.tab === k && !inFight ? 'on' : ''}" data-tab="${k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>${l}${k === 'camp' && found ? ` <span class="badge">${found}</span>` : ''}</button>`).join('')}</nav>`;
  bind();
  tickTimers();
}

function renderTopbar(s) {
  const p = profiles();
  return `<div class="row between" style="margin-bottom:10px"><div class="row"><b style="font-family:var(--serif);color:var(--warm)">The Luminous Verge</b></div>
  <div class="row">${p.list.length > 1 ? `<select id="switch" style="width:auto;min-height:36px;padding:4px 8px">${p.list.map((x) => `<option value="${x.token}" ${x.token === ui.token ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}
  <button class="ghost" id="addprof" style="min-height:36px;padding:4px 10px" title="Add another explorer (to try co-op on one device)">+ explorer</button></div></div>
  ${s.dev ? `<div class="hint small row wrap">Dev clock (server x${s.timeScale}): <button data-adv="3600000">+1h</button><button data-adv="43200000">+12h</button><button data-adv="86400000">+1 day</button></div>` : ''}`;
}

function bind() {
  $app.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { ui.tab = b.dataset.tab; ui.modal = null; render(); }));
  $app.querySelectorAll('[data-adv]').forEach((b) => (b.onclick = () => act('/dev/advance', { ms: Number(b.dataset.adv) })));
  const sw = document.getElementById('switch'); if (sw) sw.onchange = () => switchProfile(sw.value);
  const ap = document.getElementById('addprof'); if (ap) ap.onclick = () => { ui.creating = true; const t = ui.token; ui.token = null; ui.prevToken = t; ui.s = null; render(); };
  $app.querySelectorAll('[data-do]').forEach((b) => (b.onclick = () => handlers[b.dataset.do]?.(b.dataset)));
}
function switchProfile(token) { const p = profiles(); p.active = token; saveProfiles(p); ui.token = token; ui.s = null; ui.lastJson = ''; ui.actor = null; ui.menu = 'root'; ui.pending = null; poll(); }

// ---------------------------------------------------------------- onboarding
let onboardBg = 'salvager';
const BG = { tunnel_rat: ['Tunnel Rat', 'Small, quick, good at not being where the bite lands.', '+Agility +Nerve −Might'], salvager: ['Salvager', 'Hauls things out of places that did not want them hauled.', '+Might +Grit −Wits'], lamplighter: ['Lamplighter', 'Keeps the light on. Notices when it flickers.', '+Wits +Nerve −Grit'] };
function renderOnboarding() {
  const resume = ui.prevToken;
  $app.innerHTML = `<div class="hero"><h1>The Luminous Verge</h1><p>The first accessible region of the Pit. Something down here keeps the lights on.</p></div>
  <div class="card brass"><h2>${resume ? 'Add another explorer' : 'Who goes down?'}</h2>
    <label for="nm">Name</label><input id="nm" maxlength="24" placeholder="Mira Thistle" autocomplete="off">
    <label>Background</label><div class="grid">${Object.entries(BG).map(([k, [n, d, m]]) => `<div class="card" data-bg="${k}" style="display:flex;gap:10px;align-items:center;margin:0;cursor:pointer;${onboardBg === k ? 'border-color:var(--brass);background:#1d2620' : ''}">${explorerSVG(k).replace('class="portrait"', 'class="portrait"')}<div><b>${n}</b><div class="small dim">${d}</div><div class="tiny" style="color:var(--glow)">${m}</div></div></div>`).join('')}</div>
    <button class="primary full" id="go" style="margin-top:14px">Descend</button>${resume ? '<button class="ghost full" id="back" style="margin-top:8px">Cancel</button>' : ''}</div>
  <p class="small dim" style="text-align:center">Cute things. Unwise things. The lamp stays lit while you are away: the server keeps time.</p>`;
  $app.querySelectorAll('[data-bg]').forEach((c) => (c.onclick = () => { onboardBg = c.dataset.bg; const v = document.getElementById('nm').value; renderOnboarding(); document.getElementById('nm').value = v; }));
  document.getElementById('go').onclick = async () => {
    try {
      const d = await api('/players', { name: document.getElementById('nm').value, background: onboardBg });
      const p = profiles(); p.list.push({ name: d.state.player.name, token: d.token }); p.active = d.token; saveProfiles(p);
      ui.token = d.token; ui.prevToken = null; ui.tab = 'camp'; setState(d.state); ui.lastJson = ''; render();
    } catch (e) { toast(e.message); }
  };
  const back = document.getElementById('back'); if (back) back.onclick = () => { ui.token = ui.prevToken; ui.prevToken = null; poll(); };
}
function renderDead() {
  $app.innerHTML = `<div class="hero"><h1>${esc(ui.s.character.name)} did not come back.</h1><p>The Verge keeps what it takes.</p></div>
  <div class="card"><label>New explorer name</label><input id="nm" maxlength="24">
  <label>Background</label><select id="bg">${Object.entries(BG).map(([k, [n]]) => `<option value="${k}">${n}</option>`).join('')}</select>
  <button class="primary full" id="go" style="margin-top:12px">Try again</button></div>`;
  document.getElementById('go').onclick = () => act('/character/replace', { name: document.getElementById('nm').value, background: document.getElementById('bg').value });
}

// ---------------------------------------------------------------- camp
function charCard(c) {
  return `<div class="row"><div>${explorerSVG(c.background).replace('class="portrait"', 'class="portrait big"')}</div><div class="grow"><h2 style="margin:0">${esc(c.name)}</h2><div class="small dim">${esc(BG[c.background]?.[0] || '')} · ${c.slots.used}/${c.slots.capacity} pack slots</div>
  <div class="row wrap" style="margin-top:6px">${Object.entries(ATTR).map(([k, n]) => { const d = c.attrs[k] - c.baseAttrs[k]; return `<span class="chip ${d < 0 ? 'bad' : ''}">${n} ${c.attrs[k]}${d ? ` (${d > 0 ? '+' : ''}${d})` : ''}</span>`; }).join('')}</div>
  <div class="small dim">Max HP ${c.maxHp} · Defence ${c.defence} · Weapon: ${esc(c.weapon.name)} (${c.weapon.damageType})</div></div></div>`;
}

function renderCamp(s) {
  const c = s.character;
  const open = s.open;
  return `<div class="card brass">${charCard(c)}</div>
  ${c.injuries.length ? `<div class="card"><h2>Injuries</h2>${c.injuries.map((i) => `<div class="row between" style="margin-bottom:8px"><div class="grow"><b>${esc(i.name)}</b> <span class="chip ${i.kind === 'long' ? 'bad' : 'warm'}">${i.kind === 'long' ? 'long-lasting' : 'temporary'}</span><div class="small dim">${esc(i.text)} ${Object.entries(i.mods).map(([k, v]) => `${ATTR[k]} ${v}`).join(', ')}</div>${i.healsAt ? `<div class="tiny dim">Heals in <span data-end="${i.healsAt}"></span></div>` : '<div class="tiny dim">Will not heal on its own.</div>'}</div>${c.treatment?.injuryIid === i.iid ? `<span class="chip good">Treating <span data-end="${c.treatment.endsAt}"></span></span>` : `<button data-do="treat" data-iid="${i.iid}" ${c.treatment ? 'disabled' : ''}>Treat</button>`}</div>`).join('')}</div>` : ''}
  <div class="card"><h2>Gear</h2><div class="grid g5">${['weapon', 'tool', 'armor', 'relic1', 'relic2'].map((sl) => slotHtml(c.equipment[sl], sl)).join('')}</div>
  ${['weapon', 'tool', 'armor'].map((sl) => { const it = c.equipment[sl]; const rep = c.repairs.find((r) => it && r.itemIid === it.iid); return it && (it.durability < it.maxDurability) ? `<div class="row between small" style="margin-top:8px"><span>${esc(it.name)}: ${it.durability}/${it.maxDurability}${it.broken ? ' <span class="chip bad">broken</span>' : ''}</span>${rep ? `<span class="chip good">Repairing <span data-end="${rep.endsAt}"></span></span>` : `<button data-do="repair" data-slot="${sl}">Repair</button>`}</div>` : ''; }).join('')}
  <details style="margin-top:8px"><summary>Armoury (free; swap gear)</summary>${s.camp.armoury.map((a) => `<div class="row between small" style="margin:6px 0"><div class="grow"><b>${esc(a.name)}</b> <span class="dim">(${a.slot})</span><div class="dim tiny">${esc(a.description)}</div></div><button data-do="armoury" data-id="${a.defId}">Take</button></div>`).join('')}</details>
  <details><summary>Camp stores (each item takes a pack slot)</summary>${s.camp.stores.map((a) => `<div class="row between small" style="margin:6px 0"><div class="grow"><b>${esc(a.name)}</b><div class="dim tiny">${esc(a.description)}</div></div><button data-do="stores" data-id="${a.defId}" ${c.slots.used >= c.slots.capacity ? 'disabled' : ''}>Take</button></div>`).join('')}</details></div>
  <div class="card"><h2>Organise an expedition</h2>${c.treatment ? '<div class="banner">Under treatment. Not fit to travel until it is done.</div>' : ''}
    <label>How are fights controlled?</label>
    <div class="seg"><label class="${ui.mode === 'leader' ? 'on' : ''}" data-mode="leader"><b>Expedition leader</b><div class="tiny dim">The leader picks every character's actions. Others needn't be online.</div></label><label class="${ui.mode === 'cooperative' ? 'on' : ''}" data-mode="cooperative"><b>Cooperative</b><div class="tiny dim">Each player controls their own character on a ${Math.round(s.camp.decisionTimerMs / 1000)}s timer.</div></label></div>
    <button class="primary full" style="margin-top:12px" data-do="organise" ${c.treatment ? 'disabled' : ''}>Organise expedition</button>
    ${open.length ? `<h3 style="margin-top:14px">Parties forming</h3>${open.map((o) => `<div class="row between small" style="margin:6px 0"><span>${esc(o.leader)}'s party · ${o.mode} · ${o.size}/${o.max}</span><button data-do="join" data-id="${o.id}">Join</button></div>`).join('')}` : ''}</div>
  <div class="card"><h3>When you are away</h3><p class="small dim">Searches and fights keep resolving on the server. If you are absent in a fight, your explorer acts on this fallback:</p>
  <select id="fb">${s.camp.fallbackModes.map((m) => `<option value="${m}" ${c.settings.fallback === m ? 'selected' : ''}>${({ auto: 'Careful: leave quiet things alone, fight what attacks, heal when low', defend: 'Always defend', attack: 'Always attack', escape: 'Always try to escape' })[m]}</option>`).join('')}</select></div>
  ${s.lastExpedition ? `<div class="card"><h3>Last expedition</h3><div class="log">${s.lastExpedition.reports.map((r) => `<p class="${r.kind}">${esc(r.text)}</p>`).join('')}</div></div>` : ''}`;
}

function slotHtml(it, label) {
  if (!it) return `<div class="slot empty" title="${label}"><span class="tiny dim">${label.replace('relic', 'relic ')}</span></div>`;
  const r = it.rarity ? ' r-' + it.rarity : '';
  return `<div class="slot${r}${it.broken ? ' broken' : ''}" data-do="item" data-iid="${it.iid}" title="${esc(it.name)}">${icon(it)}${it.durability != null ? `<span class="dur">${it.durability}</span>` : ''}</div>`;
}

// ---------------------------------------------------------------- expedition
function renderExpedition(s) {
  const e = s.expedition;
  if (e.state === 'forming') return renderForming(s);
  const idle = !e.task && !e.combatId;
  const L = e.location;
  const partyRow = `<div class="row wrap">${e.members.map((m) => `<div style="flex:1;min-width:120px"><div class="small"><b>${esc(m.name)}</b>${m.isLeader ? ' ★' : ''} ${m.online ? '' : '<span class="tiny dim">(away)</span>'}</div>${bar(m.hp ?? 0, m.maxHp, 'hp')}<div class="tiny dim">${m.hp}/${m.maxHp}</div></div>`).join('')}</div>`;
  let html = `<div class="card brass"><div class="row between"><div><h2 style="margin:0">${esc(L ? L.name : e.tileName)}</h2><div class="small dim">${esc(L ? L.scene.title : e.terrain)} · ${e.mode === 'leader' ? 'leader-controlled' : 'cooperative'}</div></div>${L ? `<span class="vib ${L.vibration}">hum: ${L.vibration}</span>` : ''}</div>
  <p class="small dim" style="margin-top:8px">${esc(L ? '' : e.terrainBlurb || '')}</p>${partyRow}</div>`;
  if (e.task) html += `<div class="card timer"><div class="row between"><b>${esc(e.task.label)}…</b><span class="chip warm" data-end="${e.task.endsAt}" data-start="${e.task.startedAt}"></span></div><div class="bar time" style="margin:8px 0"><i style="width:${Math.min(100, ((svrNow() - e.task.startedAt) / (e.task.endsAt - e.task.startedAt)) * 100)}%"></i></div><div class="tiny dim">This runs on the server clock. You can close the app; the party keeps going.</div></div>`;
  if (L) {
    const sc = L.scene;
    html += `<div class="card">${sceneSVG(sc.art, L.flags)}<h2 style="margin-top:10px">${esc(sc.title)}</h2>${sc.text.map((t) => `<p style="font-family:var(--serif)">${esc(t)}</p>`).join('')}
    ${e.isLeader ? sc.choices.map((c) => `<button class="choice" data-do="choice" data-id="${c.id}" ${idle ? '' : 'disabled'}>${esc(c.label)}<small>~${dur(c.ms / (s.timeScale || 1))}</small></button>`).join('') : '<p class="small dim">The leader chooses what the party does here.</p>'}</div>`;
  } else if (e.isLeader) {
    html += `<div class="card"><h3>Actions</h3><div class="grid g2">
      <button class="primary" data-do="search" ${idle && e.searchable ? '' : 'disabled'}>Search here<span class="tiny" style="display:block">2 hours</span></button>
      <button data-do="goMap" ${idle ? '' : 'disabled'}>Move (Map tab)</button>
      ${e.locationAvailable ? `<button class="primary" style="grid-column:1/-1" data-do="enter" ${idle ? '' : 'disabled'}>Enter ${esc(e.locationAvailable.name)}</button>` : ''}
      <button class="danger" style="grid-column:1/-1" data-do="return" ${idle ? '' : 'disabled'}>${e.tileId === s.map.tiles.find((t) => t.safe)?.id ? 'Return to camp' : 'Head back to camp'}</button></div>
      ${!e.searchable ? '<p class="small dim">Nothing to search here. Landing Shelf is safe, and empty.</p>' : ''}</div>`;
  } else html += `<div class="hint">Only the leader decides where the party goes. You can still rearrange your pack and claim finds.</div>`;
  if (e.pendingFinds.length) html += `<div class="card"><h2>Finds</h2><p class="small dim">Each takes one pack slot (${s.character.slots.used}/${s.character.slots.capacity} used). Unclaimed finds are left behind when the expedition ends.</p>${e.pendingFinds.map((f) => `<div class="row" style="margin-bottom:8px">${icon(f)}<div class="grow"><b>${esc(f.name)}</b><div class="tiny dim">${esc(f.description)}</div></div><button data-do="claim" data-fid="${f.fid}">Take</button></div>`).join('')}${s.character.slots.used >= s.character.slots.capacity ? '<div class="banner">Pack full. Drop something in the Pack tab to make room.</div>' : ''}</div>`;
  html += `<div class="card"><h3>Reports</h3><div class="log">${[...e.reports].reverse().map((r) => `<p class="${r.kind}">${esc(r.text)}</p>`).join('')}</div></div>`;
  return html;
}

function renderForming(s) {
  const e = s.expedition;
  return `<div class="card brass"><h2>Expedition forming</h2><p class="small dim">Mode: <b>${e.mode === 'leader' ? 'Expedition leader' : 'Cooperative'}</b>. ${e.mode === 'leader' ? 'The leader will control every character in fights. Other members need not be online.' : 'Each player controls their own character in fights.'}</p>
  ${e.members.map((m) => `<div class="row" style="margin:6px 0"><b>${esc(m.name)}</b>${m.isLeader ? '<span class="chip warm">leader</span>' : ''}</div>`).join('')}
  <p class="tiny dim">Up to ${s.constants.maxParty} explorers. Others join from the Camp screen.</p>
  ${e.isLeader ? '<button class="primary full" data-do="start">Take the lift down</button><button class="ghost full danger" style="margin-top:8px" data-do="leave">Cancel expedition</button>' : '<button class="full" data-do="leave">Leave party</button>'}</div>`;
}

// ---------------------------------------------------------------- map
function renderMap(s) {
  const m = s.map; const e = s.expedition;
  const here = e?.tileId; const canMove = e && e.isLeader && !e.task && !e.combatId && !e.location && e.state === 'active';
  const sel = ui.sel && m.tiles.find((t) => t.id === ui.sel);
  const adj = e ? e.neighbours : [];
  let html = `<div class="card"><div class="mapgrid" style="grid-template-columns:repeat(${m.w},1fr)">${m.tiles.map((t) => {
    if (!t.passable) return `<div class="tile block"></div>`;
    if (!t.known) return `<div class="tile fog"></div>`;
    return `<button class="tile ${here === t.id ? 'here' : ''} ${ui.sel === t.id ? 'sel' : ''}" style="background:${terrainColor(t.terrain)}" data-do="tile" data-id="${t.id}"><svg viewBox="-12 -12 24 24">${terrainGlyph(t.terrain)}</svg>${t.location ? '<span class="pin">◆</span>' : ''}</button>`;
  }).join('')}</div><p class="tiny dim" style="margin-bottom:0">Dark squares are unexplored. ◆ marks a place you have learned of.${m.survey ? ' Your survey instrument lets you read the ground.' : ''}</p></div>`;
  if (sel) {
    html += `<div class="card"><h2>${esc(sel.name)}</h2><div class="small dim">${esc(sel.terrainName)}</div>${sel.band ? `<div class="chip warm">ground: ${sel.band}</div>` : ''}${sel.location ? `<div class="chip good">${esc(sel.location.name)}</div>` : ''}
    ${canMove && adj.includes(sel.id) ? `<button class="primary full" data-do="move" data-id="${sel.id}" style="margin-top:8px">Travel here (30 min)</button>` : ''}
    ${e && sel.id !== here && !adj.includes(sel.id) ? '<p class="small dim">Only adjacent tiles can be reached directly.</p>' : ''}
    ${!e ? '<p class="small dim">Organise an expedition at camp to go there.</p>' : ''}</div>`;
  }
  return html;
}

// ---------------------------------------------------------------- pack
function renderPack(s) {
  const c = s.character;
  const slots = Array.from({ length: c.slots.capacity }, (_, i) => c.inventory[i] || null);
  return `<div class="card"><h2>Pack <span class="small dim">${c.slots.used}/${c.slots.capacity}</span></h2><p class="small dim">One object per slot. Nothing stacks. Relics, specimens and consumables all compete for room.</p>
  <div class="grid g5">${slots.map((it) => (it ? slotHtml(it) : '<div class="slot empty"></div>')).join('')}</div></div>
  <div class="card"><h2>Equipped</h2><div class="grid g5">${['weapon', 'tool', 'armor', 'relic1', 'relic2'].map((sl) => slotHtml(c.equipment[sl], sl)).join('')}</div>
  <p class="tiny dim">Gear has its own slots. Relics equipped here free up a pack slot and, once understood, grant abilities in fights.</p></div>`;
}

function itemModal(s) {
  const c = s.character;
  const it = [...c.inventory, ...Object.values(c.equipment).filter(Boolean)].find((x) => x.iid === ui.modal.iid);
  if (!it) return '<p>Gone.</p>';
  const equippedSlot = Object.entries(c.equipment).find(([, v]) => v && v.iid === it.iid)?.[0];
  const inField = !!s.expedition && s.expedition.state === 'active';
  let body = `<div class="row">${icon(it)}<div><h2 style="margin:0">${esc(it.name)}</h2><div class="small dim">${esc(it.kind)}${it.rarity ? ' · ' + it.rarity : ''}${equippedSlot ? ' · equipped' : ''}</div></div></div><p style="font-family:var(--serif)">${esc(it.description)}</p>`;
  if (it.kind === 'relic') {
    body += `<h3>What you know</h3>${it.lore.length ? it.lore.map((l) => `<p class="small">${esc(l)}</p>`).join('') : '<p class="small dim">Nothing yet. You could examine it.</p>'}`;
    if (it.unknownRemaining) body += `<p class="tiny dim">${'?'.repeat(it.unknownRemaining)} There is more to learn. Documents, clues and research may reveal it.</p>`;
    if (it.abilities.length) body += it.abilities.map((a) => `<div class="hint"><b>${esc(a.name)}</b>${a.instant ? ' (free action)' : ''}<br>${esc(a.text)}</div>`).join('');
    if (it.passive) body += `<div class="hint"><b>${esc(it.passive.name)}</b> (passive)<br>${esc(it.passive.text)}</div>`;
    if (!it.abilities.length && !it.passive && it.knowledge > 0) body += '<p class="tiny dim">So far, it does nothing you can find.</p>';
  }
  if (it.kind === 'equipment') body += `<p class="small">Durability ${it.durability}/${it.maxDurability}${it.broken ? ' (broken)' : ''}. ${it.stats.skills?.length ? 'Skills: ' + it.stats.skills.join(', ') : ''}</p>`;
  if (it.kind === 'consumable') body += `<p class="small">Used in fights: ${esc(it.effect)}.</p>`;
  body += `<div class="grid g2" style="margin-top:10px">`;
  if (it.kind === 'relic') {
    body += `<button data-do="examine" data-iid="${it.iid}">Examine</button>`;
    if (equippedSlot) body += `<button data-do="unequip" data-slot="${equippedSlot}">Put in pack</button>`;
    else body += ['relic1', 'relic2'].map((sl, i) => `<button data-do="equip" data-iid="${it.iid}" data-slot="${sl}">Equip (${i + 1})${c.equipment[sl] ? ' swap' : ''}</button>`).join('');
  }
  if (!equippedSlot) body += `<button class="danger" data-do="discard" data-iid="${it.iid}">Drop it</button>`;
  body += `<button class="ghost" data-do="closeModal">Close</button></div>`;
  void inField;
  return body;
}
function renderModal() { return `<div class="modal-bg" data-do="closeModalBg"><div class="modal" onclick="event.stopPropagation()">${ui.modal.kind === 'item' ? itemModal(ui.s) : ''}</div></div>`; }

// ---------------------------------------------------------------- journal
function renderJournal(s) {
  const b = Object.values(s.bestiary);
  const j = s.journal;
  return `<div class="card"><h2>Bestiary</h2>${b.map((x) => x.known ? `<div class="row" style="align-items:flex-start;margin-bottom:12px">${creatureSVG(x.portrait)}<div class="grow"><b>${esc(x.name)}</b> <span class="chip">${esc(x.threat.replace('_', ' '))}</span><div class="small dim">${esc(x.tagline)}</div><div class="tiny dim">Met ${x.seen}× · defeated ${x.defeated} · fled ${x.fled}</div>${x.notes.map((n) => `<p class="small" style="margin:4px 0">• ${esc(n)}</p>`).join('')}<div>${Object.entries(x.resist).map(([t, v]) => `<span class="chip ${v === 'weak' ? 'good' : v === 'normal' ? '' : 'bad'}">${t}: ${v}</span>`).join('')}</div></div></div>` : `<div class="row" style="margin-bottom:8px;opacity:.5"><div class="portrait" style="width:64px;height:64px;border-radius:12px;border:1px dashed var(--line);display:flex;align-items:center;justify-content:center">?</div><div class="small dim">Not yet encountered.</div></div>`).join('')}</div>
  <div class="card"><h2>Clues & traces</h2>${j.clues.length ? j.clues.map((c) => `<p><b>${esc(c.title)}</b><br><span class="small" style="font-family:var(--serif)">${esc(c.text)}</span></p>`).join('') : '<p class="small dim">Nothing yet. Some searches turn up traces rather than things.</p>'}</div>
  <div class="card"><h2>Documents</h2>${j.documents.length ? j.documents.map((c) => `<p><b>${esc(c.title)}</b> <span class="tiny dim">${esc(c.place)}</span><br><span class="small" style="font-family:var(--serif)">${esc(c.text)}</span></p>`).join('') : '<p class="small dim">None.</p>'}</div>
  <div class="card"><h2>Places</h2>${j.locations.length ? j.locations.map((l) => `<p>◆ ${esc(l.name)}</p>`).join('') : '<p class="small dim">No special places known. Clues point the way.</p>'}</div>`;
}

// ---------------------------------------------------------------- combat
function renderCombat(s) {
  const cb = s.combat; const me = s.player.id;
  const mine = cb.party.filter((p) => p.controlledByYou && p.canAct && !p.downed);
  if (!mine.find((p) => p.id === ui.actor)) ui.actor = (mine.find((p) => !p.ready) || mine[0])?.id || null;
  const actor = cb.party.find((p) => p.id === ui.actor);
  const live = cb.enemies.filter((e) => e.alive && !e.fled);
  const tgtMode = ui.pending?.target;
  let html = '';
  if (cb.outcome) {
    const r = { victory: 'The way is clear.', fled: 'Whatever it was has gone.', escaped: 'You got away.', defeat: 'The party is down.' }[cb.outcome];
    return `<div class="card brass"><h1>${r}</h1><div class="log">${cb.log.slice(-14).map((l) => `<p class="${l.k}">${esc(l.t)}</p>`).join('')}</div><button class="primary full" data-do="afterFight" style="margin-top:10px">Continue</button></div>`;
  }
  html += `<div class="card brass"><div class="row between"><b>Round ${cb.round}</b>${cb.objective ? `<span class="chip bad">Escape ${cb.objective.progress}/${cb.objective.required}</span>` : ''}<span class="chip warm">${cb.mode === 'leader' ? 'Leader commands' : 'Co-op'} · <span data-end="${cb.deadline}"></span></span></div>
  <div class="tiny dim">Server resolves actions in initiative order. Absent players act on their fallback.${cb.intel ? ' <b style="color:var(--glow)">You are listening: intentions revealed.</b>' : ''}</div></div>`;
  html += `<div class="card">${cb.enemies.map((e) => `<div class="enemy ${e.alive && !e.fled ? '' : 'dead'} ${tgtMode === 'enemy' && e.alive && !e.fled ? 'tgt' : ''}" ${tgtMode === 'enemy' && e.alive && !e.fled ? `data-do="target" data-id="${e.id}"` : ''}>${creatureSVG(e.portrait)}<div class="grow"><b>${esc(e.name)}</b>${e.invulnerable ? ' <span class="chip bad">cannot be hurt</span>' : ''}${e.fled ? ' <span class="chip">fled</span>' : ''}
    ${e.invulnerable ? '' : bar(e.hpFraction, 1, 'hp')}<div>${e.statuses.map((x) => `<span class="chip">${esc(x.name)}</span>`).join('')}${Object.entries(e.knownResist).filter(([, v]) => v !== 'normal').map(([t, v]) => `<span class="chip ${v === 'weak' ? 'good' : 'bad'}">${t}: ${v}</span>`).join('')}${e.cornered ? '<span class="chip bad">cornered</span>' : ''}</div>
    ${e.intent ? `<div class="small" style="color:#e6c887">${e.intent.known ? 'Intends: <b>' + esc(e.intent.known) + '</b>' : ''} ${e.intent.text ? '<i>' + esc(e.intent.text) + '</i>' : ''}</div>` : ''}</div></div>`).join('')}</div>`;
  html += `<div class="card"><div class="log" id="clog">${cb.log.slice(-24).map((l) => `<p class="${l.k}">${esc(l.t)}</p>`).join('')}</div></div>`;
  html += `<div class="card">${cb.party.map((p) => `<div style="margin-bottom:8px" class="${tgtMode === 'ally' ? '' : ''}"><div class="row between small"><b>${esc(p.name)}</b><span>${p.hp}/${p.maxHp} HP · ${p.focus}/${p.maxFocus} focus ${p.downed ? '<span class="chip bad">down</span>' : p.pending ? '<span class="chip good">ready</span>' : p.canAct ? '<span class="chip warm">deciding</span>' : ''}</span></div>${bar(p.hp, p.maxHp, 'hp')}<div class="row wrap">${p.statuses.map((x) => `<span class="chip bad">${esc(x.name)}</span>`).join('')}${p.guard ? '<span class="chip good">guarding</span>' : ''}${tgtMode === 'ally' ? `<button data-do="target" data-id="${p.id}" style="margin-top:4px">Target ${esc(p.name)}</button>` : ''}</div></div>`).join('')}</div>`;
  if (!mine.length) {
    html += `<div class="hint">${cb.mode === 'leader' && cb.leaderId !== me ? 'The expedition leader is choosing your actions. If they are away, your fallback behaviour plays.' : 'Waiting for the others. They will act on their fallback if the timer runs out.'}</div>`;
    return html;
  }
  if (mine.length > 1) html += `<div class="row wrap" style="margin-bottom:8px">${mine.map((p) => `<button class="${p.id === ui.actor ? 'primary' : ''}" data-do="actor" data-id="${p.id}">${esc(p.name)}${p.pending ? ' ✓' : ''}</button>`).join('')}</div>`;
  if (!actor) return html;
  if (actor.pending && actor.pending !== 'acted') html += `<div class="hint">${esc(actor.name)} is set to: <b>${esc(actor.pending)}</b>. You can change it until the round resolves.</div>`;
  const menu = actor.menu;
  const back = ui.menu !== 'root' || ui.pending ? '<button class="ghost" data-do="menuBack">← Back</button>' : '';
  let inner = '';
  if (ui.pending) inner = `<p class="small"><b>Choose a target.</b> ${ui.pending.target === 'enemy' ? 'Tap an enemy above.' : 'Tap an ally above.'}</p>${back}`;
  else if (ui.menu === 'root') inner = `<div class="grid g2 menu"><button data-do="cmd" data-type="attack">Attack<span class="sub">${esc(actor.name)} strikes</span></button><button data-do="menu" data-m="skills">Skills</button><button data-do="menu" data-m="relics" ${menu.relics.length ? '' : 'disabled'}>Relics</button><button data-do="menu" data-m="items" ${menu.items.length ? '' : 'disabled'}>Items (${menu.items.length})</button><button data-do="cmd" data-type="defend">Defend<span class="sub">halve damage, +focus</span></button><button data-do="cmd" data-type="escape" ${actor.cannotEscape ? 'disabled' : ''}>Escape${actor.cannotEscape ? '<span class="sub">held fast</span>' : ''}</button></div>`;
  else if (ui.menu === 'skills') inner = `<div class="grid menu">${menu.skills.filter((x) => x.id !== 'attack').map((x) => `<button data-do="cmd" data-type="skill" data-id="${x.id}" data-target="${x.target}" ${x.ok ? '' : 'disabled'}>${esc(x.name)} <span class="chip">${x.cost} focus</span><span class="sub">${esc(x.text)}</span></button>`).join('')}${back}</div>`;
  else if (ui.menu === 'relics') inner = `<div class="grid menu">${menu.relics.map((x) => `<button data-do="cmd" data-type="relic" data-id="${x.abilityId}" data-iid="${x.relicIid}" data-target="${x.target}" data-instant="${x.instant}" ${x.ok ? '' : 'disabled'}>${esc(x.name)} <span class="chip">${x.usesLeft} left</span>${x.instant ? '<span class="chip good">free</span>' : ''}<span class="sub">${esc(x.relic)}: ${esc(x.text)}</span></button>`).join('')}${back}</div>`;
  else if (ui.menu === 'items') inner = `<div class="grid menu">${menu.items.map((x) => `<button data-do="cmd" data-type="item" data-iid="${x.iid}" data-target="${x.target}">${esc(x.name)}<span class="sub">${esc(x.text)}</span></button>`).join('')}${back}</div>`;
  html += `<div class="card brass"><h3>${esc(actor.name)}: choose an action</h3>${inner}</div>`;
  return html;
}

// ---------------------------------------------------------------- handlers
function oneEnemyTarget() { const l = ui.s.combat.enemies.filter((e) => e.alive && !e.fled); return l.length === 1 ? l[0].id : null; }
async function submitCombat(action) {
  const d = await act(`/combat/${ui.s.combat.id}/action`, { actorId: ui.actor, action });
  ui.pending = null; ui.menu = 'root';
  if (d) render();
}
const handlers = {
  async organise() { await act('/expeditions', { mode: ui.mode }); ui.tab = 'camp'; },
  join: (d) => act(`/expeditions/${d.id}/join`),
  start: () => act(`/expeditions/${ui.s.expedition.id}/start`),
  leave: () => act(`/expeditions/${ui.s.expedition.id}/leave`),
  search: () => act(`/expeditions/${ui.s.expedition.id}/search`),
  enter: () => act(`/expeditions/${ui.s.expedition.id}/enter`),
  return: () => act(`/expeditions/${ui.s.expedition.id}/return`),
  goMap: () => { ui.tab = 'map'; render(); },
  choice: (d) => act(`/expeditions/${ui.s.expedition.id}/choice`, { choiceId: d.id }),
  claim: (d) => act(`/expeditions/${ui.s.expedition.id}/claim`, { fid: d.fid }),
  move: async (d) => { await act(`/expeditions/${ui.s.expedition.id}/move`, { tileId: d.id }); ui.tab = 'camp'; render(); },
  tile: (d) => { ui.sel = d.id; render(); },
  treat: (d) => act('/camp/treat', { iid: d.iid }), repair: (d) => act('/camp/repair', { slot: d.slot }),
  armoury: (d) => act('/camp/armoury', { defId: d.id }), stores: (d) => act('/camp/stores', { defId: d.id }),
  item: (d) => { ui.modal = { kind: 'item', iid: d.iid }; render(); },
  closeModal: () => { ui.modal = null; render(); },
  closeModalBg: (d, ev) => { void ev; },
  async examine(d) { const r = await act('/camp/examine', { iid: d.iid }); if (r?.examine) toast(r.examine.after > r.examine.before ? 'You learn something.' : 'Nothing more to learn by looking.', true); },
  async equip(d) { await act('/camp/equip', { iid: d.iid, slot: d.slot }); ui.modal = null; render(); },
  async unequip(d) { await act('/camp/unequip', { slot: d.slot }); ui.modal = null; render(); },
  async discard(d) { await act('/camp/discard', { iid: d.iid }); ui.modal = null; render(); },
  actor: (d) => { ui.actor = d.id; ui.menu = 'root'; ui.pending = null; render(); },
  menu: (d) => { ui.menu = d.m; render(); },
  menuBack: () => { ui.menu = 'root'; ui.pending = null; render(); },
  cmd(d) {
    const type = d.type;
    if (type === 'attack') { const t = oneEnemyTarget(); if (t) return submitCombat({ type, targetId: t }); ui.pending = { action: { type }, target: 'enemy' }; return render(); }
    if (type === 'defend' || type === 'escape') return submitCombat({ type });
    const action = type === 'skill' ? { type, skillId: d.id } : type === 'relic' ? { type, relicIid: d.iid, abilityId: d.id } : { type, itemIid: d.iid };
    if (d.target === 'enemy') { const t = oneEnemyTarget(); if (t) return submitCombat({ ...action, targetId: t }); ui.pending = { action, target: 'enemy' }; return render(); }
    if (d.target === 'ally') { ui.pending = { action, target: 'ally' }; return render(); }
    return submitCombat(action);
  },
  target: (d) => { const a = ui.pending.action; return submitCombat({ ...a, targetId: d.id }); },
  afterFight: () => { poll(); },
};

// Event delegation for items not covered by bind (seg buttons, selects)
document.addEventListener('click', (ev) => {
  const m = ev.target.closest('[data-mode]'); if (m) { ui.mode = m.dataset.mode; render(); }
  const bg = ev.target.closest('.modal-bg'); if (bg && ev.target === bg) { ui.modal = null; render(); }
});
document.addEventListener('change', (ev) => { if (ev.target.id === 'fb') act('/camp/fallback', { mode: ev.target.value }); });

// ---------------------------------------------------------------- boot
(function boot() {
  const p = profiles();
  ui.token = p.active || p.list[0]?.token || null;
  if (ui.token) poll(); else render();
})();
