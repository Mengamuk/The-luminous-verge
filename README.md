# The Luminous Verge: first zone

A playable, server-authoritative first exploration zone. Zero runtime dependencies (Node 22+).

```
npm start            # http://localhost:3000, real time (a search takes 2 real hours)
npm run dev          # same, but x60 time (a search takes 2 minutes) plus +1h/+12h/+1 day dev buttons
npm test             # 65 tests: unit, simulation and HTTP end-to-end
```

Open it on a phone-sized screen. To try co-op on one device, use **+ explorer** to add more explorers, then organise an
expedition with one and **Join** with the others.

## The cycle

Camp (gear, stores, treatment, repair) -> organise expedition (choose control mode) -> travel the tile map -> search
(2h, server-side) -> maybe a fight -> claim finds into a 10-slot pack -> clues reveal **Station Vesper** -> explore it over
several expeditions -> return to camp -> recover, repair, go again.

## Architecture (all under `src/`, each concern in its own module)

| Concern | Module | Notes |
|---|---|---|
| Content loading + validation | `content.js` | Fails at startup on any bad cross-reference. Time scaling lives here. |
| Tile data, hidden availability, daily regen | `tiles.js` | Pure functions over `world.tiles`. |
| Discovery tables | `discovery.js` | Category probabilities derived from config + terrain mods. |
| Inventory | `inventory.js` | 10 slots, one object each, no stacking, separate equipment slots. |
| Characters, injuries, knowledge, bestiary | `characters.js` | |
| Bestiary / creature AI | `data/creatures.json`, `combat/ai.js` | Behaviour is data: AI rule lists. |
| Combat | `combat/engine.js` | One engine for both control modes. |
| Consequences | `consequences.js` | Injuries, death, wear, loot. |
| Special locations | `locations.js` + `data/locations/*.json` | Scene graph interpreter. |
| Orchestration | `game.js` | Expeditions, async tasks, combat lifecycle. |
| Persistence / HTTP | `store.js`, `server.js` | Atomic JSON save; plain `node:http`. |

**Server authority.** The client only submits intentions and renders state. Searches, travel and location actions are
"tasks" with a server `endsAt`; they resolve lazily on any access *and* from a 5-second server sweep, so everything
progresses with nobody connected. The countdowns in the UI are cosmetic. Tests use an injected clock, and the save file
round-trips mid-search.

**All balance values are data**: `data/config.json` (times, discovery weights, combat formulas, consequences, timers),
`zone.json` (terrain tables, regen, encounter chances), `creatures.json`, `relics.json`, `items.json`, `injuries.json`.
`LV_TIME_SCALE=60` shrinks every world-time duration (search, regen day, healing, respawns) but not combat decision timers.

## Design decisions where the brief was silent

* **Availability.** Each tile has a hidden `available` (capacity ~6-8, slightly varied per tile). Every search costs 1.
  Non-"nothing" probabilities scale by `floor + (1 - floor) * fraction` (floor 0.15), so depleted tiles trickle rather than
  die; regen is `regenPerDay` per server day (never 0). At full availability on a neutral terrain the odds are exactly
  50/30/10/7/3; terrains apply multipliers on top (stations are relic-rich, forests specimen-rich).
  An equipped Old Survey Instrument shows a qualitative "untouched ... stripped bare" band. The number stays hidden.
* **The Pit is not a resource area.** Nothing but relics, specimens, clues, creature drops and documents exists. A test
  checks that no wood/stone/ore/food ids appear in any table.
* **Search ordering.** The search happens, an encounter may interrupt it, and finds are only secured if you win, or the
  creature leaves. Escaping or being beaten leaves them behind. Clues apply immediately once secured.
* **Inventory.** Consumables and specimens never stack either. Relics can be equipped into 2 relic slots (this frees a pack
  slot: deliberate). Finds go to a shared pending list; **each member claims for themselves**, so a leader never takes
  ownership of anyone else's loot. Unclaimed finds are lost when the expedition ends.
* **Relic knowledge** is per character per relic type: description is always visible, `lore[]` and abilities unlock with
  knowledge. Examining gives tier 1. Documents/clues can raise it (e.g. the Resonance Stone's counter-tone appears only
  after reading the calibration memo). Some relics (Fossilized Seed) are inert on purpose; the Memory Capsule and the
  Metallic Organ are placeholders for the future research mechanic (`future` field in `relics.json`).
* **Combat.** Rounds: enemies decide intents at round start (some are telegraphed in text), players submit, the server
  resolves everything in initiative order (agility + roll + skill priority). Free "reveal" relic abilities don't consume the
  turn. Status effects have a *deferred* form so e.g. the Skitter's recovery starts the round after its lunge.
  Creature differences are behavioural, not numeric:
  Mossback flees/curls; Midge targets light-bearers and disorients; Rootling is dormant until hurt and roots people;
  Skitter lunges then is helpless and vulnerable on a 3-round cycle; Grazer is peaceful and only fights when cornered
  (confined terrain, low HP or blocked flight); Bloom entrances then punishes the entranced; the Sleeper is invulnerable,
  and its encounter is an *escape objective* (needs N successful escapes).
  Resistances/weaknesses are hidden until discovered by hitting or the Cracked Lens.
* **Control modes.** Same engine, different `controllers` map. Cooperative: each owner submits for their character, with a
  decision timer (default 120s) and, for absent players, an immediate fallback. Leader: only the leader submits for
  all. Per-character fallback (`auto`, `defend`, `attack`, `escape`) is configurable; `auto` walks away from peaceful or
  dormant creatures so an absent player never wakes something up.
* **Consequences.** HP is per expedition; knocked-out characters always get an injury (temporary heals with time; long
  needs timed treatment, which downgrades it to temporary). Equipment wears and can break (no bonuses until repaired at camp,
  which takes time). Death exists but is gated per creature: only Whisper Bloom (2%) and the Sleeper (8%) can kill, and only if
  you were knocked out. A simulation test requires <0.5% death and <5% knockout rate for a prepared solo beginner.
* **Station Vesper** is shared world state (switchable to per-leader via `stateScope`): flags such as `power_on` persist
  between expeditions, objects respawn after `respawnHours`, vibration decays with server time. Documents are read per
  character. Noise raises vibration; at threshold the Sleeper wakes and the party must escape, after which the gallery is
  sealed for a day (`sleeper_stirred`). The facility only appears on the map after a clue reveals it.
* **Time while away.** If a fight begins when nobody is online, offline fallbacks play it through immediately at the next
  settle. Online players always get their decision timer.

## Extension points

Relic `future` fields and the `knowledge` model (research); `injuries.json` kinds (diseases/prosthetics); `ai.rules`
conditions in `combat/ai.js`; new location files in `data/locations/`; `rollsPerSearch` and party scaling in config;
`/api/dev/*` only exists when `LV_DEV=1`.

## Known limitations (first implementation)

* Accounts are a bearer token in localStorage (no passwords); one character per player; no trading or settlement.
* Parties are formed from open expeditions listed on the Camp screen; no friends list or invitations.
* The client polls every 3s rather than using websockets.
* Art is procedural SVG, intended as a consistent placeholder style rather than final illustration.
* Balance numbers are a first pass; the simulation harness pattern in `test/game.test.js` is the place to retune.

## Deploying

Any host that runs Node 22 or Docker works. It must be a **single long-running instance with a persistent disk** (the world is one JSON file, and the server sweep must keep running). Serverless hosts will not work.

* Docker: `docker build -t verge . && docker run -p 8080:8080 -v verge-data:/data verge`
* Render: push this folder to a Git repo, create a Blueprint from `render.yaml`.
* Plain Node: `PORT=8080 LV_SAVE_FILE=/var/lib/verge/world.json node src/server.js` behind HTTPS (e.g. Caddy/nginx).

Never set `LV_DEV=1` on a public server.
