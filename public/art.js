// Procedural SVG art: scenes, creature portraits, relic icons. One shared, desaturated palette.
// Cute faces on unsettling things; brass and bakelite; fungus growing over everything.

export const C = {
  bg0: '#0c1115', bg1: '#161f25', bg2: '#22313a', teal: '#2f5258', moss: '#6f8f6a', mossDark: '#3f5a44',
  fungus: '#b88fa6', fungusDark: '#7a5a73', brass: '#b8955a', brassDark: '#7d6439', glow: '#a8e0b4', glowWarm: '#e6c887',
  rust: '#a85d48', bone: '#d9d0b8', ink: '#141b20', lav: '#7d7aa6', water: '#3d6f78', pale: '#cfc8b4',
};

const svg = (vb, inner, cls = '') => `<svg class="${cls}" viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" role="img" aria-hidden="true">${inner}</svg>`;

function eyes(cx, cy, gap = 10, r = 5, look = 0) {
  const one = (x) => `<circle cx="${x}" cy="${cy}" r="${r}" fill="#f3efe2"/><circle cx="${x + look}" cy="${cy + 0.5}" r="${r * 0.55}" fill="${C.ink}"/><circle cx="${x + look - r * 0.2}" cy="${cy - r * 0.25}" r="${r * 0.2}" fill="#fff"/>`;
  return one(cx - gap) + one(cx + gap);
}
const glow = (cx, cy, r, color = C.glow, o = 0.5) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#g_${color.slice(1)})" opacity="${o}"/>`;
const defs = (...colors) => `<defs>${colors.map((c) => `<radialGradient id="g_${c.slice(1)}"><stop offset="0" stop-color="${c}" stop-opacity="1"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`).join('')}<linearGradient id="bgGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.bg2}"/><stop offset="1" stop-color="${C.bg0}"/></linearGradient></defs>`;
const mushroom = (x, y, s, col = C.fungus, stem = C.bone) => `<g transform="translate(${x} ${y}) scale(${s})"><rect x="-2.5" y="-14" width="5" height="14" rx="2" fill="${stem}" opacity=".85"/><path d="M-14 -13 Q0 -34 14 -13 Z" fill="${col}"/><circle cx="-5" cy="-19" r="1.6" fill="${stem}" opacity=".7"/><circle cx="4" cy="-22" r="1.3" fill="${stem}" opacity=".7"/></g>`;
const lamp = (x, y, on = false, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><line x1="0" y1="-30" x2="0" y2="-12" stroke="${C.brassDark}" stroke-width="1.5"/><path d="M-6 -12 L6 -12 L4 0 L-4 0 Z" fill="${C.brass}"/><rect x="-3" y="-4" width="6" height="8" rx="2" fill="${on ? C.glowWarm : '#3a3a34'}"/>${on ? glow(0, 0, 26, C.glowWarm, 0.45) : ''}</g>`;
const pipe = (x1, y1, x2, y2, w = 5) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${C.brassDark}" stroke-width="${w}" stroke-linecap="round"/><line x1="${x1}" y1="${y1 - 1}" x2="${x2}" y2="${y2 - 1}" stroke="${C.brass}" stroke-width="${w * 0.3}" stroke-linecap="round" opacity=".6"/>`;
const spores = (n, w, h, seed = 1) => Array.from({ length: n }, (_, i) => { const x = ((i * 53 + seed * 31) % w), y = ((i * 37 + seed * 17) % h); return `<circle cx="${x}" cy="${y}" r="${0.8 + (i % 3) * 0.5}" fill="${C.glow}" opacity="${0.25 + (i % 4) * 0.1}"/>`; }).join('');
const floor = (y, col = C.bg1) => `<path d="M0 ${y} Q80 ${y - 6} 160 ${y} T320 ${y} V180 H0Z" fill="${col}"/><path d="M0 ${y + 8} Q80 ${y + 2} 160 ${y + 8} T320 ${y + 8}" stroke="${C.bg2}" stroke-width="1" fill="none" opacity=".7"/>`;
const roots = (flip = 1) => `<path d="M${flip > 0 ? 0 : 320} 0 C${flip > 0 ? 40 : 280} 30 ${flip > 0 ? 20 : 300} 80 ${flip > 0 ? 60 : 260} 120" stroke="${C.mossDark}" stroke-width="9" fill="none" stroke-linecap="round" opacity=".8"/><path d="M${flip > 0 ? 0 : 320} 20 C${flip > 0 ? 30 : 290} 50 ${flip > 0 ? 10 : 310} 90 ${flip > 0 ? 40 : 280} 130" stroke="${C.mossDark}" stroke-width="5" fill="none" stroke-linecap="round" opacity=".6"/>`;
const backdrop = () => `<rect width="320" height="180" fill="url(#bgGrad)"/>`;
const vignette = (stir) => `<rect width="320" height="180" fill="${stir ? C.rust : C.ink}" opacity="${stir ? 0.12 : 0.25}"/>`;

const SCENES = {
  airlock: (f) => `${backdrop()}${roots(1)}${roots(-1)}${floor(135)}
    <g transform="translate(160 92) rotate(-8)"><circle r="52" fill="${C.brassDark}"/><circle r="44" fill="${C.bg0}"/><circle r="52" fill="none" stroke="${C.brass}" stroke-width="4"/>${Array.from({ length: 12 }, (_, i) => `<circle cx="${Math.cos(i * 0.5236) * 48}" cy="${Math.sin(i * 0.5236) * 48}" r="2" fill="${C.brass}"/>`).join('')}<path d="M0 -44 A44 44 0 0 1 0 44 Z" fill="${C.bg1}"/><path d="M0 -44 L-18 0 L0 44" fill="none" stroke="${C.brass}" stroke-width="3" opacity=".7"/></g>
    ${glow(160, 100, 60, C.glow, 0.15)}${lamp(246, 70, false, 1.2)}${mushroom(60, 150, 1.4)}${mushroom(80, 152, 0.9, C.moss)}${mushroom(262, 150, 1.1)}${spores(24, 320, 180, 2)}${vignette(f.sleeper_stirred)}`,
  lobby: (f) => `${backdrop()}${floor(138)}
    <rect x="30" y="100" width="130" height="38" rx="3" fill="${C.teal}"/><rect x="30" y="100" width="130" height="6" fill="${C.brass}"/>
    <rect x="60" y="86" width="10" height="14" rx="2" fill="${C.bone}"/><rect x="90" y="88" width="10" height="12" rx="2" fill="${C.pale}"/>
    <g>${[200, 224, 248, 272].map((x) => `<line x1="${x}" y1="60" x2="${x}" y2="74" stroke="${C.brassDark}" stroke-width="2"/><path d="M${x - 8} 74 Q${x} 118 ${x + 8} 74 Z" fill="${[C.lav, C.rust, C.moss, C.fungusDark][(x / 24) % 4 | 0]}" opacity=".85"/>`).join('')}</g>
    ${lamp(60, 50, f.power_on, 1.3)}${lamp(180, 40, f.power_on, 1.3)}${lamp(290, 44, f.power_on, 1.1)}
    ${f.power_on ? glow(160, 100, 140, C.glowWarm, 0.18) : ''}
    ${mushroom(176, 142, 1.2)}${mushroom(300, 144, 0.8, C.moss)}${spores(18, 320, 180, 3)}${vignette(f.sleeper_stirred)}`,
  records: (f) => `${backdrop()}${floor(142)}
    ${[24, 112, 200].map((x, i) => `<g transform="translate(${x} 20) rotate(${[-3, 2, -5][i]} 40 60)"><rect width="88" height="124" fill="${C.teal}" rx="2"/>${[0, 1, 2, 3].map((r) => `<rect x="2" y="${6 + r * 30}" width="84" height="3" fill="${C.brassDark}"/>${Array.from({ length: 9 }, (_, k) => `<rect x="${4 + k * 9}" y="${r * 30 + 11}" width="7" height="${16 + ((k * 7 + r * 3) % 5)}" fill="${[C.rust, C.lav, C.moss, C.bone, C.fungusDark][(k + r) % 5]}" opacity=".85"/>`).join('')}`).join('')}</g>`).join('')}
    ${lamp(160, 34, f.power_on, 1)}${glow(160, 100, 90, C.glowWarm, f.power_on ? 0.12 : 0.04)}${mushroom(60, 148, 1)}${spores(14, 320, 180, 5)}${vignette(f.sleeper_stirred)}`,
  specimen_hall: (f) => `${backdrop()}<rect x="0" y="130" width="320" height="50" fill="${C.water}" opacity=".5"/>${floor(140, C.bg1)}
    ${[30, 80, 130, 190, 240, 285].map((x, i) => `<g transform="translate(${x} ${40 + (i % 2) * 8})"><rect width="28" height="84" rx="6" fill="${C.glow}" opacity=".08" stroke="${C.bone}" stroke-opacity=".5"/>${i % 2 ? `<ellipse cx="14" cy="56" rx="7" ry="11" fill="${C.fungus}" opacity=".75"/>${eyes(14, 52, 3, 2)}` : `<path d="M4 84 L8 56 L20 62 L24 84Z" fill="${C.moss}" opacity=".6"/>`}</g>`).join('')}
    ${!f.rootlings_cleared ? `<g transform="translate(170 132)"><path d="M-12 0 Q-14 -18 0 -22 Q14 -18 12 0Z" fill="${C.mossDark}"/><path d="M-12 0 L-20 8 M12 0 L22 6 M0 0 L-4 10" stroke="${C.mossDark}" stroke-width="3" stroke-linecap="round"/>${eyes(0, -10, 4, 2.4)}</g>` : ''}
    <path d="M0 150 Q80 145 160 152 T320 148" stroke="${C.glow}" stroke-opacity=".3" fill="none"/>${spores(20, 320, 180, 7)}${vignette(f.sleeper_stirred)}`,
  greenhouse: (f) => `${backdrop()}${floor(142)}
    <path d="M10 150 V60 Q160 -10 310 60 V150" fill="${C.glow}" opacity=".06" stroke="${C.bone}" stroke-opacity=".4" stroke-width="2"/>
    ${[60, 100, 140].map((x) => `<line x1="${x}" y1="22" x2="${x}" y2="146" stroke="${C.bone}" stroke-opacity=".18"/>`).join('')}
    ${[40, 70, 100, 130].map((x, i) => mushroom(x, 142, 1 + (i % 2) * 0.4, C.glowWarm)).join('')}
    ${f.bloom_cleared ? `<g transform="translate(252 142)"><path d="M0 0 V-50" stroke="${C.mossDark}" stroke-width="4"/><path d="M-18 -56 Q0 -40 18 -56 Q0 -72 -18 -56Z" fill="${C.pale}" opacity=".6"/></g>`
      : `<g transform="translate(252 142)"><path d="M0 0 V-62" stroke="${C.moss}" stroke-width="4"/><g transform="translate(0 -66)">${[0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="0" cy="-17" rx="8" ry="17" fill="${C.pale}" transform="rotate(${a})" opacity=".92"/>`).join('')}<circle r="11" fill="${C.fungusDark}"/>${eyes(0, -2, 4, 2.6, 0)}<ellipse cx="0" cy="6" rx="3" ry="2" fill="${C.ink}"/></g><path d="M18 -90 q8 -6 14 0 M24 -100 q10 -8 18 0" stroke="${C.glow}" fill="none" opacity=".5"/></g>`}
    ${glow(160, 90, 130, C.glow, 0.12)}${spores(26, 320, 180, 9)}${vignette(f.sleeper_stirred)}`,
  generator: (f) => `${backdrop()}${floor(140)}
    <rect x="70" y="50" width="180" height="90" rx="10" fill="${C.brassDark}"/><rect x="78" y="58" width="164" height="74" rx="6" fill="${C.teal}"/>
    <circle cx="120" cy="95" r="26" fill="${C.bg0}" stroke="${C.brass}" stroke-width="4"/><path d="M120 95 L${f.power_on ? 136 : 104} ${f.power_on ? 80 : 108}" stroke="${f.power_on ? C.glowWarm : C.rust}" stroke-width="3"/>
    ${[180, 205, 228].map((x) => `<circle cx="${x}" cy="76" r="7" fill="${f.power_on ? C.glowWarm : '#3a3a34'}"/>`).join('')}
    <rect x="170" y="98" width="62" height="16" rx="3" fill="${C.bg0}"/>
    ${pipe(250, 60, 300, 20)}${pipe(70, 90, 20, 120)}${pipe(20, 120, 20, 10)}${pipe(250, 120, 300, 150)}
    ${f.power_on ? glow(160, 95, 110, C.glowWarm, 0.2) : ''}${mushroom(40, 150, 1)}${spores(12, 320, 180, 11)}${vignette(f.sleeper_stirred)}`,
  stairs: (f) => `${backdrop()}
    <path d="M0 0 H320 V180 H0Z" fill="${C.bg0}"/>
    ${Array.from({ length: 9 }, (_, i) => `<path d="M${30 + i * 22} ${30 + i * 14} H${160 + i * 18} V${44 + i * 14} H${30 + i * 22}Z" fill="${C.teal}" opacity="${1 - i * 0.07}"/><rect x="${30 + i * 22}" y="${30 + i * 14}" width="${130 - i * 4}" height="4" fill="${C.brass}" opacity="${0.8 - i * 0.06}"/>`).join('')}
    <path d="M20 30 L20 160" stroke="${C.glowWarm}" stroke-width="3" opacity=".7"/>${glow(20, 90, 80, C.glowWarm, 0.22)}<path d="M300 20 L300 170" stroke="${C.glowWarm}" stroke-width="3" opacity=".7"/>
    ${glow(250, 150, 90, C.fungus, 0.18)}${spores(16, 320, 180, 13)}${vignette(true)}`,
  collapsed_wing: (f) => `${backdrop()}
    <path d="M0 30 L120 70 L120 100 L0 80Z" fill="${C.teal}"/><path d="M320 20 L180 76 L180 110 L320 70Z" fill="${C.teal}"/>
    <path d="M120 70 L180 76 L180 110 L120 100Z" fill="${C.bg0}"/><path d="M0 120 L140 104 L190 128 L320 110 V180 H0Z" fill="${C.bg1}"/>
    <g transform="translate(240 130)"><line x1="0" y1="0" x2="-10" y2="-30" stroke="${C.brass}" stroke-width="3"/><line x1="0" y1="0" x2="12" y2="-28" stroke="${C.brass}" stroke-width="3"/><circle cx="0" cy="-34" r="5" fill="${C.brass}"/></g>
    ${mushroom(100, 140, 1.4, C.fungusDark)}${mushroom(130, 144, 0.9)}${glow(150, 90, 40, C.glow, 0.16)}${spores(20, 320, 180, 17)}${vignette(f.sleeper_stirred)}`,
  gallery: (f) => `${backdrop()}
    <path d="M0 120 H320 V180 H0Z" fill="${C.bg1}"/>
    <g opacity="${f.sleeper_stirred ? 1 : 0.95}"><path d="M0 0 H320 V114 Q160 ${f.sleeper_stirred ? 80 : 94} 0 114Z" fill="${C.fungusDark}"/><path d="M0 30 Q80 ${f.sleeper_stirred ? 14 : 24} 160 30 T320 30" stroke="${C.fungus}" stroke-width="2" fill="none" opacity=".7"/><path d="M0 62 Q80 52 160 62 T320 62" stroke="${C.fungus}" stroke-width="2" fill="none" opacity=".5"/>
    <g transform="translate(160 56)"><path d="M-46 0 Q0 -30 46 0 Q0 ${f.sleeper_stirred ? 8 : 24} -46 0Z" fill="${C.ink}"/>${f.sleeper_stirred ? `<circle r="10" fill="${C.glowWarm}"/><ellipse rx="3" ry="9" fill="${C.ink}"/>` : `<path d="M-40 2 Q0 20 40 2" stroke="${C.fungus}" stroke-width="3" fill="none"/>`}</g></g>
    ${pipe(40, 0, 40, 110, 6)}${pipe(280, 0, 280, 108, 6)}${pipe(40, 60, 120, 76, 4)}${pipe(280, 70, 200, 80, 4)}
    <rect x="10" y="100" width="300" height="3" fill="${C.glass || C.bone}" opacity=".25"/>
    ${lamp(100, 30, true, 1)}${lamp(220, 30, true, 1)}${glow(160, 56, 120, f.sleeper_stirred ? C.rust : C.fungus, 0.2)}${spores(22, 320, 180, 19)}${vignette(true)}`,
  alcove: (f) => `${backdrop()}${floor(146, C.bg1)}
    <rect x="124" y="92" width="72" height="54" rx="3" fill="${C.teal}"/><rect x="132" y="50" width="56" height="48" rx="6" fill="${C.glow}" opacity=".12" stroke="${C.bone}" stroke-opacity=".7" stroke-width="2"/>
    ${f.organ_taken ? '' : `<g transform="translate(160 74)"><path d="M-14 6 Q-18 -14 -4 -16 Q4 -22 12 -14 Q20 -4 12 8 Q0 14 -14 6Z" fill="${C.brass}"/><path d="M-6 -10 Q0 0 -4 8 M4 -10 Q8 0 6 8" stroke="${C.brassDark}" fill="none" stroke-width="1.5"/></g>${glow(160, 74, 40, C.glowWarm, 0.3)}`}
    ${pipe(30, 0, 30, 130, 5)}${pipe(290, 0, 290, 130, 5)}${lamp(80, 40, true, 1)}${lamp(240, 40, true, 1)}${spores(14, 320, 180, 23)}${vignette(true)}`,
};

export function sceneSVG(key, flags = {}) {
  const fn = SCENES[key] || SCENES.airlock;
  return svg('0 0 320 180', defs(C.glow, C.glowWarm, C.fungus, C.rust) + fn(flags), 'scene');
}

// ---------------------------------------------------------------- creatures (120x120)
const CREATURES = {
  mossback: () => `<ellipse cx="60" cy="92" rx="40" ry="8" fill="${C.ink}" opacity=".4"/><path d="M18 88 Q16 40 60 36 Q104 40 102 88 Z" fill="${C.moss}"/>${Array.from({ length: 14 }, (_, i) => `<path d="M${24 + i * 5.2} ${60 - Math.sin(i) * 14} q-3 -9 2 -13" stroke="${C.mossDark}" stroke-width="2.5" fill="none" stroke-linecap="round"/>`).join('')}<path d="M36 52 Q60 30 84 52" stroke="${C.bone}" stroke-width="3" fill="none" opacity=".5"/>${mushroom(78, 46, 0.7, C.fungus)}<ellipse cx="60" cy="76" rx="20" ry="14" fill="${C.mossDark}"/>${eyes(60, 74, 9, 6, 1)}<ellipse cx="60" cy="83" rx="3" ry="2" fill="${C.ink}"/><rect x="34" y="88" width="10" height="8" rx="3" fill="${C.mossDark}"/><rect x="76" y="88" width="10" height="8" rx="3" fill="${C.mossDark}"/>`,
  lantern_midge: () => [[30, 40, 0.8], [78, 30, 1], [60, 78, 1.2]].map(([x, y, s]) => `<g transform="translate(${x} ${y}) scale(${s})">${glow(0, 4, 22, C.glowWarm, 0.5)}<ellipse cx="-12" cy="-4" rx="14" ry="6" fill="${C.bone}" opacity=".5" transform="rotate(-20 -12 -4)"/><ellipse cx="12" cy="-4" rx="14" ry="6" fill="${C.bone}" opacity=".5" transform="rotate(20 12 -4)"/><ellipse cx="0" cy="0" rx="9" ry="11" fill="${C.fungusDark}"/><ellipse cx="0" cy="7" rx="6" ry="6" fill="${C.glowWarm}"/>${eyes(0, -3, 4, 3.4)}</g>`).join(''),
  rootling: () => `<ellipse cx="60" cy="96" rx="34" ry="7" fill="${C.ink}" opacity=".4"/><path d="M30 96 Q26 60 46 52 Q60 40 74 52 Q94 60 90 96 Z" fill="${C.mossDark}"/><path d="M34 96 L18 108 M54 98 L50 112 M72 98 L80 112 M88 94 L104 106" stroke="${C.mossDark}" stroke-width="6" stroke-linecap="round"/><path d="M60 44 Q54 24 66 16 Q70 30 60 44Z" fill="${C.moss}"/><path d="M50 60 Q60 54 70 60" stroke="${C.moss}" stroke-width="3" fill="none" opacity=".5"/>${eyes(60, 72, 9, 4.6)}<path d="M54 84 Q60 88 66 84" stroke="${C.ink}" stroke-width="2" fill="none"/>`,
  glassjaw_skitter: () => `<ellipse cx="60" cy="100" rx="40" ry="6" fill="${C.ink}" opacity=".4"/>${[[-1, 0], [1, 0]].map(([s]) => [0, 1, 2].map((i) => `<path d="M${60 + s * 14} ${64 + i * 6} L${60 + s * (36 + i * 6)} ${40 + i * 14} L${60 + s * (46 + i * 8)} ${100}" stroke="${C.lav}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`).join('')).join('')}<ellipse cx="60" cy="62" rx="22" ry="17" fill="${C.lav}"/><ellipse cx="60" cy="56" rx="18" ry="12" fill="#9b98c4" opacity=".7"/><path d="M42 68 Q60 96 78 68 Q60 84 42 68Z" fill="${C.glow}" opacity=".35" stroke="${C.bone}" stroke-width="1.5"/>${[48, 54, 60, 66, 72].map((x) => `<path d="M${x} 74 l2 8 l2 -8" fill="${C.bone}"/>`).join('')}${eyes(60, 54, 9, 6.2, 0)}`,
  pale_grazer: () => `<ellipse cx="60" cy="100" rx="46" ry="7" fill="${C.ink}" opacity=".4"/><path d="M14 98 Q10 50 50 42 Q96 36 106 70 Q110 98 96 98Z" fill="${C.pale}"/><path d="M24 62 Q50 50 90 56" stroke="${C.bone}" stroke-width="3" fill="none" opacity=".6"/><rect x="26" y="92" width="12" height="14" rx="4" fill="${C.bone}"/><rect x="72" y="92" width="12" height="14" rx="4" fill="${C.bone}"/><path d="M20 50 Q8 30 22 24 Q24 38 32 46Z" fill="${C.bone}" stroke="${C.fungusDark}" stroke-width="1.5"/><ellipse cx="34" cy="68" rx="18" ry="15" fill="${C.bone}"/><path d="M26 66 Q31 62 36 66 M44 66 Q49 62 54 66" stroke="${C.ink}" stroke-width="2.4" fill="none" stroke-linecap="round"/><ellipse cx="34" cy="78" rx="4" ry="3" fill="${C.fungusDark}"/>${mushroom(84, 50, 0.6, C.moss)}`,
  whisper_bloom: () => `<path d="M60 112 V54" stroke="${C.moss}" stroke-width="6" stroke-linecap="round"/><path d="M60 94 Q40 90 34 76 Q52 78 60 90Z M60 86 Q80 82 88 66 Q68 70 60 82Z" fill="${C.moss}"/>${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<ellipse cx="60" cy="24" rx="9" ry="22" fill="${C.pale}" transform="rotate(${a} 60 46)" opacity=".92"/>`).join('')}<circle cx="60" cy="46" r="16" fill="${C.fungusDark}"/>${eyes(60, 43, 6, 3.4, 0)}<ellipse cx="60" cy="53" rx="4" ry="3" fill="${C.ink}"/><path d="M96 28 q8 -6 14 0 M92 18 q10 -8 18 0 M14 30 q-8 -6 -14 0" stroke="${C.glow}" fill="none" opacity=".6" stroke-width="2"/>`,
  the_sleeper: () => `<rect width="120" height="120" fill="${C.fungusDark}" opacity=".35"/><path d="M0 40 Q60 8 120 40 V120 H0Z" fill="${C.fungusDark}"/><path d="M0 70 Q60 52 120 70" stroke="${C.fungus}" stroke-width="2" fill="none" opacity=".6"/><g transform="translate(60 56)"><path d="M-40 0 Q0 -24 40 0 Q0 24 -40 0Z" fill="${C.ink}"/><path d="M-34 2 Q0 20 34 2" stroke="${C.fungus}" stroke-width="3" fill="none"/>${[-24, -10, 6, 20].map((x) => `<line x1="${x}" y1="6" x2="${x - 2}" y2="12" stroke="${C.fungus}" stroke-width="1.5"/>`).join('')}</g>${pipe(14, 0, 14, 120, 5)}${pipe(106, 0, 106, 120, 5)}${pipe(14, 90, 50, 80, 3)}`,
};
export function creatureSVG(key) { return svg('0 0 120 120', defs(C.glowWarm, C.glow) + (CREATURES[key] || CREATURES.mossback)(), 'portrait'); }

// ---------------------------------------------------------------- explorers
export function explorerSVG(bg = 'tunnel_rat', name = '') {
  const skin = '#d7b79a'; const hair = { tunnel_rat: C.rust, salvager: '#5b4a3a', lamplighter: '#cdbf9a' }[bg] || '#5b4a3a';
  const coat = { tunnel_rat: C.moss, salvager: C.brassDark, lamplighter: C.lav }[bg] || C.teal;
  return svg('0 0 120 120', `<ellipse cx="60" cy="108" rx="30" ry="5" fill="${C.ink}" opacity=".4"/><path d="M30 108 Q30 74 60 70 Q90 74 90 108Z" fill="${coat}"/><rect x="52" y="64" width="16" height="10" fill="${skin}"/><circle cx="60" cy="48" r="22" fill="${skin}"/><path d="M38 46 Q40 22 60 24 Q82 22 82 46 Q70 34 60 38 Q48 34 38 46Z" fill="${hair}"/>${bg === 'lamplighter' ? `<g transform="translate(84 76)"><rect x="-5" y="-8" width="10" height="14" rx="2" fill="${C.brass}"/><rect x="-3" y="-4" width="6" height="8" fill="${C.glowWarm}"/></g>${glow(84, 76, 20, C.glowWarm, 0.4)}` : bg === 'salvager' ? `<line x1="86" y1="40" x2="92" y2="100" stroke="${C.brassDark}" stroke-width="5" stroke-linecap="round"/>` : `<circle cx="42" cy="34" r="6" fill="${C.pale}" opacity=".7"/>`}${eyes(60, 50, 8, 5.6, 0)}<path d="M54 62 Q60 66 66 62" stroke="${C.ink}" stroke-width="2" fill="none"/>`.replace('<title>', ''), 'portrait');
}

// ---------------------------------------------------------------- items (48x48)
const ITEMS = {
  cone: () => `<path d="M10 30 L34 14 L40 24 L16 40Z" fill="${C.brass}"/><path d="M34 14 L40 24" stroke="${C.brassDark}" stroke-width="3"/><rect x="6" y="32" width="12" height="6" rx="3" fill="#7a5a3a" transform="rotate(-30 12 35)"/><path d="M38 12 q6 -2 6 4 M36 6 q10 -2 10 8" stroke="${C.glow}" fill="none" opacity=".7"/>`,
  lens: () => `<circle cx="22" cy="22" r="14" fill="${C.glow}" opacity=".3" stroke="${C.brass}" stroke-width="4"/><path d="M12 14 L30 36 M24 10 L16 20" stroke="${C.bone}" stroke-width="1.5"/><rect x="31" y="31" width="12" height="5" rx="2" fill="${C.brassDark}" transform="rotate(45 37 33)"/>`,
  beetle: () => `<ellipse cx="24" cy="26" rx="14" ry="10" fill="${C.brass}"/><path d="M24 16 V36" stroke="${C.brassDark}" stroke-width="2"/><circle cx="36" cy="22" r="5" fill="${C.brassDark}"/><circle cx="37" cy="21" r="1.5" fill="${C.glowWarm}"/>${[14, 24, 34].map((x) => `<path d="M${x} 34 l-3 8 M${x} 18 l-3 -8" stroke="${C.brassDark}" stroke-width="2"/>`).join('')}<circle cx="20" cy="24" r="3" fill="none" stroke="${C.bg0}" stroke-width="1.5"/>`,
  capsule: () => `<rect x="14" y="6" width="20" height="36" rx="9" fill="${C.pale}"/><path d="M14 20 H34" stroke="${C.fungusDark}" stroke-width="2"/><path d="M20 38 L26 28 L24 22" stroke="${C.ink}" stroke-width="1.4" fill="none"/><circle cx="24" cy="14" r="3" fill="${C.fungusDark}"/>`,
  seed: () => `<path d="M24 6 Q40 18 34 34 Q24 46 14 34 Q8 18 24 6Z" fill="#4c4a50"/><path d="M24 12 Q30 22 24 40 M18 18 Q22 28 20 38" stroke="#6b686f" stroke-width="1.5" fill="none"/>`,
  survey: () => `<circle cx="24" cy="16" r="8" fill="${C.brass}"/><rect x="21" y="10" width="6" height="12" fill="${C.brassDark}"/><path d="M24 24 L10 42 M24 24 L38 42 M24 24 V42" stroke="${C.brassDark}" stroke-width="3"/><circle cx="24" cy="16" r="3" fill="${C.glow}" opacity=".7"/>`,
  pendant: () => `<path d="M14 6 Q24 18 34 6" stroke="${C.brassDark}" stroke-width="2" fill="none"/><path d="M24 16 Q8 20 6 34 Q20 36 24 28 Q28 36 42 34 Q40 20 24 16Z" fill="${C.lav}" opacity=".7" stroke="${C.bone}" stroke-width="1.5"/>${glow(24, 28, 18, C.glow, 0.3)}`,
  stone: () => `<path d="M6 32 Q8 18 22 16 Q36 14 42 28 Q42 38 30 38 H12Z" fill="#7b7e85"/><path d="M12 24 Q22 20 34 24" stroke="#9fa2aa" stroke-width="2" fill="none"/><path d="M36 10 q6 4 0 8 M40 6 q10 8 0 16" stroke="${C.glow}" fill="none" opacity=".7"/>`,
  organ: () => `<path d="M10 28 Q8 12 22 12 Q28 6 36 14 Q44 24 36 34 Q24 42 10 28Z" fill="${C.brass}"/><path d="M18 14 Q22 24 16 34 M28 12 Q32 24 28 36" stroke="${C.brassDark}" stroke-width="2" fill="none"/>${glow(24, 26, 22, C.glowWarm, 0.3)}`,
  specimen: () => `<rect x="14" y="10" width="20" height="30" rx="5" fill="${C.glow}" opacity=".15" stroke="${C.bone}" stroke-width="2"/><rect x="18" y="5" width="12" height="6" rx="2" fill="${C.brassDark}"/><ellipse cx="24" cy="30" rx="6" ry="7" fill="${C.fungus}" opacity=".85"/>${eyes(24, 28, 2.5, 1.5)}`,
  consumable: () => `<rect x="14" y="14" width="20" height="26" rx="5" fill="${C.rust}" opacity=".85"/><rect x="19" y="8" width="10" height="8" rx="2" fill="${C.brassDark}"/><path d="M19 28 H29 M24 23 V33" stroke="${C.bone}" stroke-width="2.4"/>`,
  weapon: () => `<path d="M10 40 L36 10" stroke="${C.brassDark}" stroke-width="5" stroke-linecap="round"/><path d="M34 6 q8 2 8 10" stroke="${C.brass}" stroke-width="4" fill="none" stroke-linecap="round"/>`,
  tool: () => `<path d="M18 12 H30 L34 36 H14Z" fill="${C.brass}"/><rect x="18" y="20" width="12" height="12" rx="3" fill="${C.glowWarm}"/>${glow(24, 26, 24, C.glowWarm, 0.35)}<path d="M20 12 q4 -8 8 0" stroke="${C.brassDark}" stroke-width="3" fill="none"/>`,
  armor: () => `<path d="M10 14 L20 8 L28 8 L38 14 L34 40 H14Z" fill="${C.moss}" /><path d="M24 8 V40" stroke="${C.mossDark}" stroke-width="2"/>${[18, 26, 34].map((y) => `<circle cx="22" cy="${y}" r="1.4" fill="${C.brass}"/>`).join('')}`,
  empty: () => `<circle cx="24" cy="24" r="3" fill="${C.bg2}"/>`,
};
export function itemSVG(key = 'specimen') { return svg('0 0 48 48', defs(C.glow, C.glowWarm) + (ITEMS[key] || ITEMS.specimen)(), 'icon'); }
export const itemIconKey = (it) => (it.kind === 'relic' ? it.art : it.kind === 'equipment' ? ({ weapon: 'weapon', tool: 'tool', armor: 'armor' }[it.slot] || 'tool') : it.kind);

// ---------------------------------------------------------------- map tiles
const TERRAIN_COLOR = {
  landing: C.brassDark, fungal_forest: '#6a5a72', root_hollow: '#5a4a3a', lake_shore: '#3d6f78', ruined_station: '#7a7a62',
  cavern: '#4a5560', collapsed_install: '#6a4f47', bio_growth: '#7a5a73', deep_water: '#1c3a42', rock: '#12181c',
};
export const terrainColor = (t) => TERRAIN_COLOR[t] || '#222';
export function terrainGlyph(t) {
  const g = {
    landing: `<path d="M-6 6 V-6 L0 -10 L6 -6 V6Z" fill="${C.glowWarm}"/>`, fungal_forest: `<path d="M-8 6 Q0 -10 8 6Z" fill="${C.fungus}"/>`,
    root_hollow: `<path d="M-8 -6 Q0 0 -6 8 M8 -6 Q0 2 6 8" stroke="${C.moss}" stroke-width="2.5" fill="none"/>`, lake_shore: `<path d="M-9 -2 q4 -4 9 0 t9 0 M-9 4 q4 -4 9 0 t9 0" stroke="${C.glow}" stroke-width="1.8" fill="none"/>`,
    ruined_station: `<rect x="-7" y="-5" width="14" height="11" fill="none" stroke="${C.brass}" stroke-width="2"/><circle r="2" fill="${C.brass}"/>`, cavern: `<path d="M-8 6 L-3 -6 L2 2 L8 -8" stroke="${C.bone}" stroke-width="2" fill="none"/>`,
    collapsed_install: `<path d="M-8 -6 L8 2 M-8 4 L6 -8" stroke="${C.rust}" stroke-width="2.5"/>`, bio_growth: `<circle r="6" fill="none" stroke="${C.fungus}" stroke-width="2"/><circle r="2" fill="${C.fungus}"/>`,
  };
  return g[t] || '';
}
