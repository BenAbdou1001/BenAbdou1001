// Draws every profile card as an animated SVG (light + dark) into profile/cards/ and writes README.md.
// Edit profile/config.json, not this file, to change what the cards say.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import * as si from 'simple-icons';
import subsetFont from 'subset-font';

const DIR = new URL('.', import.meta.url);
const ROOT = new URL('../', DIR);
const config = JSON.parse(await readFile(new URL('config.json', DIR), 'utf8'));
const dataFile = new URL('data/github.json', DIR);
const SAMPLE = !existsSync(dataFile);
const data = SAMPLE ? sampleData() : JSON.parse(await readFile(dataFile, 'utf8'));

const fontDir = createRequire(import.meta.url).resolve('@fontsource/jetbrains-mono/package.json').replace(/package\.json$/, 'files/');
const FONTS = {
  400: await readFile(fontDir + 'jetbrains-mono-latin-400-normal.woff2'),
  700: await readFile(fontDir + 'jetbrains-mono-latin-700-normal.woff2'),
};

const THEMES = {
  light: {
    card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', muted: '#7A5E5A', tile: '#F6E8E2',
    sq: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'], accent: '#E1141A', hi: '#E1141A', sweep: '#FFFFFF',
    face: ['#4A0407', '#7A090D', '#9A0B10', '#C21017', '#E1141A', '#F08A80', '#F7C6BF'],
    langs: ['#9A0B10', '#E1141A', '#F08A80', '#F7C6BF', '#7A5E5A', '#DCC8C2'],
  },
  dark: {
    card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', muted: '#A98F8B', tile: '#1C0F10',
    sq: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'], accent: '#E1141A', hi: '#FF5A5E', sweep: '#FFE3E3',
    face: ['#3A0C0E', '#5A0D12', '#7A1015', '#9A1218', '#E1141A', '#FF5A5E', '#FFA3A3'],
    langs: ['#FF5A5E', '#E1141A', '#9A1218', '#5A0D12', '#A98F8B', '#4A3533'],
  },
};

// ---------- helpers ----------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (n) => n.toLocaleString('en-US');
const hash7 = (s) => createHash('sha1').update(s).digest('hex').slice(0, 7);
function rng(seed) { // mulberry32: same seed, same squares, so daily runs don't churn the SVGs
  if (typeof seed === 'string') seed = [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function lum(hex) {
  const c = hex.match(/\w\w/g).map((x) => parseInt(x, 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function wrap(text, max) {
  const lines = [''];
  for (const w of text.split(' ')) {
    const cur = lines[lines.length - 1];
    if ((cur + ' ' + w).trim().length > max) lines.push(w); else lines[lines.length - 1] = (cur + ' ' + w).trim();
  }
  return lines;
}

// Every animated element appears at tIn and clears at tOut, in seconds of one loop of T.
// Absolute times (not animation-delay) keep the whole card in step on every loop.
const STATES = {
  pop: ['opacity:0;transform:scale(.2)', 'opacity:1;transform:scale(1)'],
  fade: ['opacity:0', 'opacity:1'],
  rise: ['opacity:0;transform:translateY(8px)', 'opacity:1;transform:translateY(0)'],
  slide: ['opacity:0;transform:translateX(-10px)', 'opacity:1;transform:translateX(0)'],
  drop: ['opacity:0;transform:translateY(-70px)', 'opacity:1;transform:translateY(0)'],
  flip: ['opacity:0;transform:scaleX(0)', 'opacity:1;transform:scaleX(1)'],
};
class Anim {
  constructor(T) { this.T = T; this.rules = new Map(); }
  pct(t) { return +Math.min(100, Math.max(0, (t / this.T) * 100)).toFixed(2); }
  cls(type, tIn, tOut) {
    const q = (t) => Math.round(t * 20);
    const name = `${type}${q(tIn)}_${q(tOut)}`;
    if (!this.rules.has(name)) {
      const [h, s] = STATES[type];
      const a = this.pct(q(tIn) / 20), b = this.pct(q(tIn) / 20 + 0.4), c = this.pct(q(tOut) / 20), d = this.pct(q(tOut) / 20 + 0.35);
      this.rules.set(name, `@keyframes ${name}{0%,${a}%{${h}}${b}%,${c}%{${s}}${d}%,100%{${h}}}` +
        `.${name}{animation:${name} ${this.T}s cubic-bezier(.2,.7,.3,1) infinite}`);
    }
    return type === 'fade' ? name : `${name} p`;
  }
  raw(name, css) { this.rules.set(name, css); return name; }
  css() { return [...this.rules.values()].join(''); }
}

function textOf(svg) {
  let s = ' 0123456789';
  for (const m of svg.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/g)) s += m[1].replace(/<[^>]+>/g, '');
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

async function card({ w, h, t, label, body, anim, sample = false, defs = '' }) {
  if (sample) body += `<rect x="${w - 132}" y="20" width="108" height="24" rx="5" fill="none" stroke="${t.border}"/>` +
    `<text x="${w - 78}" y="36" text-anchor="middle" font-size="12" class="m">Sample data</text>`;
  const chars = textOf(body);
  const [f4, f7] = await Promise.all([400, 700].map((wt) => subsetFont(FONTS[wt], chars, { targetFormat: 'woff2' })));
  const face = (f, wt) => `@font-face{font-family:J;font-weight:${wt};src:url(data:font/woff2;base64,${f.toString('base64')}) format("woff2")}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">` +
    `<title>${esc(label)}</title><style>${face(f4, 400)}${face(f7, 700)}` +
    `text{font-family:J,ui-monospace,SFMono-Regular,Menlo,monospace;fill:${t.text}}.m{fill:${t.muted}}.b{font-weight:700}` +
    `.p{transform-box:fill-box;transform-origin:center}${anim ? anim.css() : ''}` +
    `@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>${defs}` +
    `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="12" fill="${t.card}" stroke="${t.border}"/>${body}</svg>`;
}

const heading = (t, x, y, name, cmd) =>
  `<rect x="${x}" y="${y - 11}" width="11" height="11" rx="2" fill="${t.accent}"/>` +
  `<text x="${x + 20}" y="${y}" font-size="15" class="b">${esc(name)}</text>` +
  `<text x="${x + 20 + name.length * 9 + 12}" y="${y}" font-size="12" class="m">${esc(cmd)}</text>`;

// ---------- icons ----------
const LINE_ICONS = {
  globe: '<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2.5 12h19M4 7h16M4 17h16"/>',
  linkedin: '<rect x="2.5" y="2.5" width="19" height="19" rx="3"/><path d="M7.5 10.5v6M7.5 7.3v.2M11.5 16.5v-6M11.5 13c0-1.7 1-2.7 2.4-2.7 1.4 0 2.1.9 2.1 2.6v3.6"/>',
  code: '<rect x="2.5" y="2.5" width="19" height="19" rx="3"/><path d="M9 9l-3 3 3 3M15 9l3 3-3 3M13 7.5l-2 9"/>',
};
function icon(key, t, bg, size, x, y) {
  const s = size / 24;
  const brand = si[key];
  if (brand) {
    const color = contrast('#' + brand.hex, bg) < 1.6 ? t.text : '#' + brand.hex;
    return `<g transform="translate(${x} ${y}) scale(${s})"><path d="${brand.path}" fill="${color}"/></g>`;
  }
  return `<g transform="translate(${x} ${y}) scale(${s})" fill="none" stroke="${t.text}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${LINE_ICONS[key] ?? LINE_ICONS.code}</g>`;
}

// ---------- 5x7 pixel font ----------
const GLYPHS = {
  A: '.###.|#...#|#...#|#####|#...#|#...#|#...#', B: '####.|#...#|#...#|####.|#...#|#...#|####.',
  C: '.####|#....|#....|#....|#....|#....|.####', D: '####.|#...#|#...#|#...#|#...#|#...#|####.',
  E: '#####|#....|#....|####.|#....|#....|#####', F: '#####|#....|#....|####.|#....|#....|#....',
  G: '.####|#....|#....|#.###|#...#|#...#|.####', H: '#...#|#...#|#...#|#####|#...#|#...#|#...#',
  I: '#####|..#..|..#..|..#..|..#..|..#..|#####', J: '..###|...#.|...#.|...#.|...#.|#..#.|.##..',
  K: '#...#|#..#.|#.#..|##...|#.#..|#..#.|#...#', L: '#....|#....|#....|#....|#....|#....|#####',
  M: '#...#|##.##|#.#.#|#.#.#|#...#|#...#|#...#', N: '#...#|##..#|#.#.#|#..##|#...#|#...#|#...#',
  O: '.###.|#...#|#...#|#...#|#...#|#...#|.###.', P: '####.|#...#|#...#|####.|#....|#....|#....',
  Q: '.###.|#...#|#...#|#...#|#.#.#|#..#.|.##.#', R: '####.|#...#|#...#|####.|#.#..|#..#.|#...#',
  S: '.####|#....|#....|.###.|....#|....#|####.', T: '#####|..#..|..#..|..#..|..#..|..#..|..#..',
  U: '#...#|#...#|#...#|#...#|#...#|#...#|.###.', V: '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..',
  W: '#...#|#...#|#...#|#.#.#|#.#.#|##.##|#...#', X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
  Y: '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..', Z: '#####|....#|...#.|..#..|.#...|#....|#####',
  ' ': '.....|.....|.....|.....|.....|.....|.....',
};

// ---------- cards ----------
async function facePixels() {
  const { left, top, size } = config.photo.crop;
  const { data: px } = await sharp(fileURLToPath(new URL(config.photo.file, DIR)))
    .extract({ left, top, width: size, height: size }).resize(40, 40, { fit: 'fill' })
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const l = [];
  for (let i = 0; i < 1600; i++) l.push(px[i * 4 + 3] < 128 ? -1 : 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]);
  const sorted = l.filter((v) => v >= 0).sort((a, b) => a - b);
  // Rank-based levels spread the face evenly over the 7 shades whatever the lighting.
  return l.map((v) => (v < 0 ? -1 : Math.min(6, Math.floor((sorted.indexOf(v) / sorted.length) * 7))));
}

async function header(t, px) {
  const A = new Anim(12);
  let b = '';
  const r = rng(config.username);
  px.forEach((lv, i) => {
    const c = i % 40, row = Math.floor(i / 40), x = 40 + c * 9, y = 30 + row * 9;
    if (lv < 0) b += `<rect x="${x}" y="${y}" width="8" height="8" rx="1.5" fill="${t.sq[0]}"/>`;
    else {
      const tIn = 0.2 + row * 0.035 + Math.round(r() * 4) * 0.05;
      b += `<rect x="${x}" y="${y}" width="8" height="8" rx="1.5" fill="${t.face[lv]}" class="${A.cls('pop', tIn, 10.3 + row * 0.02)}"/>`;
    }
  });

  const name = config.name.toUpperCase().slice(0, 8);
  const cols = name.length * 6 + 1, P = 16, S = 13;
  const NX = 440 + Math.floor((800 - cols * P) / 2), NY = 52;
  const on = new Set();
  [...name].forEach((ch, li) => (GLYPHS[ch] ?? GLYPHS[' ']).split('|').forEach((line, ry) =>
    [...line].forEach((v, rx) => v === '#' && on.add(`${1 + li * 6 + rx},${1 + ry}`))));
  let clip = '';
  for (let c = 0; c < cols; c++) {
    const tName = 2.4 + c * 0.045;
    const nz = A.raw(`nz${c}`, `@keyframes nz${c}{0%,${A.pct(tName - 0.2)}%{opacity:1}${A.pct(tName + 0.2)}%,${A.pct(10.6 + c * 0.015)}%{opacity:0}${A.pct(11.1 + c * 0.015)}%,100%{opacity:1}}.nz${c}{animation:nz${c} 12s infinite}`);
    for (let row = 0; row < 9; row++) {
      const x = NX + c * P, y = NY + row * P, rect = `x="${x}" y="${y}" width="${S}" height="${S}" rx="2.5"`;
      b += `<rect ${rect} fill="${t.sq[0]}"/>`;
      if (r() < 0.55) b += `<rect ${rect} fill="${t.sq[1 + Math.floor(r() * 3)]}" opacity="0" class="${nz}"/>`;
      if (on.has(`${c},${row}`)) {
        b += `<rect ${rect} fill="${t.accent}" class="${A.cls('pop', tName, 10.4 + c * 0.015)}"/>`;
        clip += `<rect ${rect}/>`;
      }
    }
  }
  const W = cols * P;
  A.raw('sw', `@keyframes sw{0%,40%{opacity:0;transform:translateX(0)}41%{opacity:.7}60%{opacity:.7;transform:translateX(${W + 200}px)}61%,100%{opacity:0;transform:translateX(${W + 200}px)}}.sw{animation:sw 12s ease-in-out infinite}`);
  const defs = `<defs><clipPath id="nc">${clip}</clipPath><linearGradient id="sg" x1="0" x2="1"><stop offset="0" stop-color="${t.sweep}" stop-opacity="0"/><stop offset=".5" stop-color="${t.sweep}" stop-opacity=".8"/><stop offset="1" stop-color="${t.sweep}" stop-opacity="0"/></linearGradient></defs>`;
  b += `<g clip-path="url(#nc)"><rect x="${NX - 200}" y="${NY}" width="200" height="${9 * P}" fill="url(#sg)" opacity="0" class="sw"/></g>`;

  const tx = NX + P, ty = NY + 9 * P;
  b += `<text x="${tx}" y="${ty + 64}" font-size="20" class="b ${A.cls('rise', 3.6, 10.6)}">${esc(config.role)}</text>`;
  b += `<g class="${A.cls('rise', 3.9, 10.6)}"><rect x="${tx}" y="${ty + 92}" width="10" height="10" rx="2" fill="${t.accent}"/>` +
    `<text x="${tx + 18}" y="${ty + 102}" font-size="14" class="m">${esc(config.location)}</text></g>`;
  b += `<text x="${tx}" y="${ty + 132}" font-size="14" class="m ${A.cls('rise', 4.1, 10.6)}">${esc(config.fullName)}  ·  github.com/${esc(config.username)}</text>`;
  return card({ w: 1280, h: 420, t, label: `${config.fullName}: ${config.role}, ${config.location}`, body: b, anim: A, defs });
}

async function about(t) {
  const A = new Anim(12), items = config.about, RH = 36, Y0 = 82, h = Y0 + (items.length - 1) * RH + 40;
  let b = heading(t, 32, 44, 'about', 'git log --graph');
  A.raw('dr', `@keyframes dr{0%,3%{stroke-dashoffset:1}28%,90%{stroke-dashoffset:0}96%,100%{stroke-dashoffset:1}}.dr{animation:dr 12s ease-in-out infinite}`);
  b += `<path d="M48 ${Y0} V${Y0 + (items.length - 1) * RH}" pathLength="1" stroke-dasharray="1" stroke-dashoffset="0" stroke="${t.accent}" stroke-width="2.5" class="dr"/>`;
  items.forEach((it, i) => {
    const y = Y0 + i * RH, tIn = 0.3 + i * 0.42, tOut = 10.5 + i * 0.05;
    b += `<rect x="42" y="${y - 6}" width="12" height="12" rx="3" ${i === 0 ? `fill="${t.card}" stroke="${t.accent}" stroke-width="2.5"` : `fill="${t.accent}"`} class="${A.cls('pop', tIn, tOut)}"/>`;
    const headRef = i === 0 ? `<tspan fill="${t.hi}">(HEAD -&gt; main)</tspan> ` : '';
    b += `<g class="${A.cls('slide', tIn + 0.1, tOut)}"><text x="72" y="${y + 5}" font-size="14"><tspan class="m">${hash7(it.message)}</tspan> ${headRef}${esc(it.message)}</text>` +
      `<text x="1248" y="${y + 5}" font-size="12" text-anchor="end" class="m">${esc(it.date)}</text></g>`;
  });
  return card({ w: 1280, h, t, label: 'About: ' + items.map((i) => i.message).join('; '), body: b, anim: A });
}

async function stack(t) {
  const A = new Anim(12), items = config.stack, T = 128, G = 22, X0 = (1280 - (8 * T + 7 * G)) / 2, Y0 = 72;
  const rows = Math.ceil(items.length / 8), h = Y0 + rows * T + (rows - 1) * G + 34;
  let b = heading(t, 32, 44, 'stack', `ls ~/stack | wc -l  ${items.length}`);
  items.forEach((it, i) => {
    const x = X0 + (i % 8) * (T + G), y = Y0 + Math.floor(i / 8) * (T + G);
    b += `<g class="${A.cls('flip', 0.2 + i * 0.14, 10.4 + i * 0.03)}"><rect x="${x}" y="${y}" width="${T}" height="${T}" rx="10" fill="${t.tile}" stroke="${t.border}"/>` +
      icon(it.icon, t, t.tile, 44, x + 42, y + 26) +
      `<text x="${x + T / 2}" y="${y + 104}" font-size="13" text-anchor="middle" class="b">${esc(it.name)}</text></g>`;
  });
  return card({ w: 1280, h, t, label: 'Stack: ' + items.map((i) => i.name).join(', '), body: b, anim: A });
}

async function stats(t) {
  const A = new Anim(12), s = data.stats;
  const items = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  let b = heading(t, 32, 44, 'stats', 'gh api user');
  const colW = (630 - 64) / 5, base = 312, BW = 60, BH = 16;
  items.forEach(([label, v], k) => {
    const n = Math.max(1, Math.min(11, Math.round(Math.log10(v + 1) * 3.2))), cx = 32 + colW * k + colW / 2;
    for (let j = 0; j < n; j++) {
      const color = t.sq[j < n / 3 ? 2 : j < (2 * n) / 3 ? 3 : 4];
      b += `<rect x="${cx - BW / 2}" y="${base - (j + 1) * (BH + 4)}" width="${BW}" height="${BH}" rx="3" fill="${color}" class="${A.cls('drop', 0.3 + k * 0.25 + j * 0.08, 10.3 + k * 0.08)}"/>`;
    }
    const top = base - n * (BH + 4);
    b += `<text x="${cx}" y="${top - 12}" font-size="20" text-anchor="middle" class="b ${A.cls('rise', 0.5 + k * 0.25 + n * 0.08, 10.3 + k * 0.08)}">${fmt(v)}</text>`;
    b += `<text x="${cx}" y="${base + 26}" font-size="13" text-anchor="middle" class="m">${label}</text>`;
  });
  const note = `commits: last 12 months, public${s.private ? `  ·  +${fmt(s.private)} private contributions` : ''}`;
  b += `<text x="32" y="378" font-size="11" class="m">${esc(note)}</text>`;
  return card({ w: 630, h: 400, t, label: 'GitHub stats: ' + items.map(([l, v]) => `${fmt(v)} ${l}`).join(', '), body: b, anim: A, sample: SAMPLE });
}

function languageShares() {
  const total = Object.values(data.languages).reduce((a, b) => a + b, 0);
  const all = Object.entries(data.languages).map(([k, v]) => [k, (v / total) * 100]).sort((a, b) => b[1] - a[1]);
  const top = all.slice(0, 5).filter(([, p]) => p >= 1);
  const rest = 100 - top.reduce((a, [, p]) => a + p, 0);
  const list = rest > 0.5 ? [...top, ['Other', rest]] : top;
  // Largest remainder, so the squares add up to exactly 100.
  const cells = list.map(([k, p]) => ({ k, n: Math.floor(p), f: p % 1 }));
  [...cells].sort((a, b) => b.f - a.f).slice(0, 100 - cells.reduce((a, c) => a + c.n, 0)).forEach((c) => c.n++);
  return cells;
}

async function languages(t) {
  const A = new Anim(12), cells = languageShares();
  let b = heading(t, 32, 44, 'languages', 'linguist --breakdown');
  const colors = cells.map((c, i) => (c.k === 'Other' ? t.langs[5] : t.langs[i]));
  const flat = cells.flatMap((c, i) => Array(c.n).fill(colors[i]));
  flat.forEach((color, i) => {
    const x = 36 + (i % 10) * 26, y = 76 + Math.floor(i / 10) * 26;
    b += `<rect x="${x}" y="${y}" width="22" height="22" rx="4" fill="${t.sq[0]}"/>` +
      `<rect x="${x}" y="${y}" width="22" height="22" rx="4" fill="${color}" class="${A.cls('pop', 0.4 + i * 0.03, 10.4 + Math.floor(i / 10) * 0.05)}"/>`;
  });
  cells.forEach((c, i) => {
    const y = 96 + i * 36;
    b += `<g class="${A.cls('slide', 0.8 + i * 0.3, 10.6)}"><rect x="330" y="${y - 12}" width="14" height="14" rx="3" fill="${colors[i]}"/>` +
      `<text x="354" y="${y}" font-size="14">${esc(c.k)}</text><text x="594" y="${y}" font-size="14" text-anchor="end" class="m">${c.n}%</text></g>`;
  });
  b += `<text x="32" y="378" font-size="11" class="m">each square is 1% of code across repos I committed to</text>`;
  return card({ w: 630, h: 400, t, label: 'Languages: ' + cells.map((c) => `${c.k} ${c.n}%`).join(', '), body: b, anim: A, sample: SAMPLE });
}

function streaks(days) {
  let longest = { n: 0 }, run = { n: 0 };
  for (const [d, c] of days) {
    if (c > 0) { run = run.n ? { ...run, n: run.n + 1, end: d } : { n: 1, start: d, end: d }; if (run.n > longest.n) longest = run; }
    else run = { n: 0 };
  }
  let i = days.length - 1;
  if (days[i]?.[1] === 0) i--; // today not counted yet: streak still alive
  let cur = { n: 0 };
  for (; i >= 0 && days[i][1] > 0; i--) cur = { n: cur.n + 1, start: days[i][0], end: cur.end ?? days[i][0] };
  return { longest, cur };
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d) => { const [y, m, dd] = d.split('-').map(Number); return { y, m: m - 1, d: dd, s: `${MONTHS[m - 1]} ${dd}` }; };
const range = (r) => (r.n ? `${day(r.start).s} - ${day(r.end).s}, ${day(r.end).y}` : 'no streak yet');

async function streak(t) {
  const A = new Anim(14), days = data.calendar.days;
  const counts = days.map(([, c]) => c).filter((c) => c > 0).sort((a, b) => a - b);
  const q = [0.25, 0.5, 0.75].map((p) => counts[Math.floor(p * (counts.length - 1))] ?? 0);
  const level = (c) => (c === 0 ? 0 : c <= q[0] ? 1 : c <= q[1] ? 2 : c <= q[2] ? 3 : 4);
  const { longest, cur } = streaks(days);
  let b = heading(t, 32, 44, 'streak', `git log --since="1 year ago"`);
  const X0 = 40, Y0 = 88, P = 17, off = new Date(days[0][0] + 'T00:00:00Z').getUTCDay();
  const inLongest = new Set();
  if (longest.n) { let on = false; for (const [d] of days) { if (d === longest.start) on = true; if (on) inLongest.add(d); if (d === longest.end) break; } }
  let k = 0, lastMonth = -1;
  const step = Math.min(0.15, 3.5 / Math.max(1, longest.n));
  days.forEach(([d, c], i) => {
    const col = Math.floor((i + off) / 7), row = (i + off) % 7, x = X0 + col * P, y = Y0 + row * P;
    const { m } = day(d);
    if (row === 0 && m !== lastMonth && col < 52) { b += `<text x="${x}" y="${Y0 - 9}" font-size="11" class="m">${MONTHS[m]}</text>`; lastMonth = m; }
    b += `<rect x="${x}" y="${y}" width="14" height="14" rx="3" fill="${t.sq[0]}"/>`;
    const lv = level(c);
    if (lv) b += `<rect x="${x}" y="${y}" width="14" height="14" rx="3" fill="${t.sq[lv]}" class="${A.cls('pop', 0.2 + col * 0.025, 12.3 + col * 0.01)}"/>`;
    if (inLongest.has(d)) b += `<rect x="${x - 1}" y="${y - 1}" width="16" height="16" rx="4" fill="${t.hi}" stroke="${t.text}" stroke-opacity=".5" class="${A.cls('pop', 2.0 + k++ * step, 12.2)}"/>`;
  });
  const ly = Y0 + 7 * P + 24;
  b += `<text x="${X0}" y="${ly}" font-size="11" class="m">Less</text>` +
    t.sq.map((c, i) => `<rect x="${X0 + 38 + i * 17}" y="${ly - 11}" width="14" height="14" rx="3" fill="${c}"/>`).join('') +
    `<text x="${X0 + 38 + 5 * 17 + 6}" y="${ly}" font-size="11" class="m">More</text>`;
  const RX = 990;
  b += `<g class="${A.cls('rise', 1.0, 12.4)}"><text x="${RX}" y="104" font-size="32" class="b">${fmt(data.calendar.total)}</text>` +
    `<text x="${RX}" y="126" font-size="12" class="m">contributions in the last year</text></g>`;
  b += `<g class="${A.cls('rise', 1.4, 12.4)}"><text x="${RX}" y="174" font-size="22" class="b">${cur.n} day${cur.n === 1 ? '' : 's'}</text>` +
    `<text x="${RX}" y="194" font-size="12" class="m">current streak  ·  ${esc(range(cur))}</text></g>`;
  b += `<g class="${A.cls('rise', 2.0, 12.4)}"><text x="${RX}" y="242" font-size="22" class="b" fill="${t.hi}" style="fill:${t.hi}">${longest.n} day${longest.n === 1 ? '' : 's'}</text>` +
    `<text x="${RX}" y="262" font-size="12" class="m">longest streak  ·  ${esc(range(longest))}</text></g>`;
  return card({
    w: 1280, h: 300, t, anim: A, body: b, sample: SAMPLE,
    label: `${fmt(data.calendar.total)} contributions in the last year. Current streak ${cur.n} days, longest ${longest.n} days (${range(longest)}).`,
  });
}

async function projectsHeading(t) {
  const A = new Anim(12), orgs = new Set(config.projects.map((p) => p.repo.split('/')[0]));
  let b = heading(t, 32, 54, 'projects', 'gh repo list --sort=interesting');
  b += `<text x="1248" y="54" font-size="12" text-anchor="end" class="m ${A.cls('fade', 0.4, 10.6)}">${config.projects.length} repos across ${orgs.size} orgs</text>`;
  return card({ w: 1280, h: 84, t, label: 'Projects', body: b, anim: A });
}

async function project(t, p) {
  const A = new Anim(12), r = rng(p.repo);
  let b = '';
  for (let i = 0; i < 7; i++) b += `<rect x="${630 - 32 - (7 - i) * 15}" y="28" width="11" height="11" rx="2.5" fill="${t.sq[1 + Math.floor(r() * 4)]}" class="${A.cls('pop', 0.2 + i * 0.08, 10.5)}"/>`;
  b += `<g class="${A.cls('rise', 0.4, 10.6)}"><text x="32" y="54" font-size="22" class="b">${esc(p.name)}</text>` +
    `<text x="32" y="78" font-size="12" class="m">${esc(p.repo)}</text></g>`;
  wrap(p.description, 72).slice(0, 4).forEach((line, i) =>
    (b += `<text x="32" y="${112 + i * 20}" font-size="13" class="${A.cls('fade', 0.7 + i * 0.12, 10.6)}">${esc(line)}</text>`));
  let x = 32;
  const y = 204;
  b += `<g class="${A.cls('fade', 1.2, 10.6)}"><rect x="${x}" y="${y - 11}" width="12" height="12" rx="3" fill="${t.accent}"/><text x="${x + 20}" y="${y}" font-size="13">${esc(p.language)}</text></g>`;
  x += 20 + p.language.length * 7.8 + 18;
  p.tags.forEach((tag, i) => {
    const w = tag.length * 7.2 + 20;
    b += `<g class="${A.cls('pop', 1.4 + i * 0.12, 10.6)}"><rect x="${x}" y="${y - 17}" width="${w}" height="24" rx="5" fill="${t.tile}" stroke="${t.border}"/>` +
      `<text x="${x + w / 2}" y="${y - 1}" font-size="12" text-anchor="middle" class="m">${esc(tag)}</text></g>`;
    x += w + 8;
  });
  return card({ w: 630, h: 236, t, label: `${p.name} (${p.repo}): ${p.description}`, body: b, anim: A });
}

async function link(t, l) {
  const A = new Anim(10);
  let b = `<g class="${A.cls('pop', 0.2, 8.6)}">${icon(l.icon, t, t.card, 36, 28, 32)}</g>`;
  b += `<text x="84" y="50" font-size="18" class="b ${A.cls('slide', 0.4, 8.7)}">${esc(l.label)}</text>`;
  b += `<text x="84" y="74" font-size="12" class="m ${A.cls('slide', 0.5, 8.7)}">${esc(l.handle)}</text>`;
  for (let i = 0; i < 3; i++) b += `<rect x="${410 - 76 + i * 14}" y="45" width="10" height="10" rx="2" fill="${t.sq[2 + i]}" class="${A.cls('pop', 0.7 + i * 0.1, 8.8)}"/>`;
  return card({ w: 410, h: 100, t, label: `${l.label}: ${l.handle}`, body: b, anim: A });
}

async function footer(t) {
  const A = new Anim(10), cmd = 'git push origin main', N = 48;
  let b = `<text x="40" y="52" font-size="16" class="b" style="fill:${t.hi}">$</text>`;
  [...cmd].forEach((ch, i) => ch !== ' ' && (b += `<text x="${58 + i * 9.6}" y="52" font-size="16" class="${A.cls('fade', 0.3 + i * 0.06, 8.6)}">${esc(ch)}</text>`));
  for (let k = 0; k < N; k++) {
    const x = 40 + k * 22;
    b += `<rect x="${x}" y="76" width="18" height="18" rx="4" fill="${t.sq[0]}"/>` +
      `<rect x="${x}" y="76" width="18" height="18" rx="4" fill="${t.sq[k < N / 2 ? 3 : 4]}" class="${A.cls('pop', 1.9 + k * 0.045, 8.6)}"/>`;
  }
  for (let p = 0; p <= 10; p++) {
    const tIn = 1.9 + (p / 10) * N * 0.045;
    b += `<text x="1100" y="91" font-size="14" class="m ${A.cls('fade', tIn, p === 10 ? 8.6 : tIn + 0.2)}">${p * 10}%</text>`;
  }
  b += `<text x="40" y="136" font-size="16" class="b ${A.cls('rise', 4.4, 8.6)}" style="fill:${t.hi}">Everything up-to-date</text>`;
  return card({ w: 1280, h: 172, t, label: 'git push origin main: Everything up-to-date', body: b, anim: A });
}

function sampleData() {
  const r = rng(42), days = [], start = new Date(Date.UTC(new Date().getUTCFullYear() - 1, new Date().getUTCMonth(), new Date().getUTCDate()));
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  for (let d = new Date(start); d <= new Date(); d.setUTCDate(d.getUTCDate() + 1)) days.push([d.toISOString().slice(0, 10), r() < 0.3 ? 0 : Math.floor(r() * 12)]);
  return {
    stats: { commits: 640, prs: 85, issues: 24, stars: 31, repos: 22 },
    languages: { TypeScript: 6200, Python: 1700, Go: 900, PHP: 500, JavaScript: 400, CSS: 300 },
    calendar: { total: days.reduce((a, [, c]) => a + c, 0), days },
  };
}

// ---------- write ----------
const CARDS = new URL('cards/', DIR);
await mkdir(CARDS, { recursive: true });
const px = await facePixels();
const jobs = [
  ['header', (t) => header(t, px)], ['about', about], ['stack', stack], ['stats', stats], ['languages', languages],
  ['streak', streak], ['projects', projectsHeading], ['footer', footer],
  ...config.projects.map((p, i) => [`project-${i + 1}`, (t) => project(t, p)]),
  ...config.links.map((l, i) => [`link-${i + 1}`, (t) => link(t, l)]),
];
for (const [name, fn] of jobs)
  for (const mode of ['light', 'dark']) await writeFile(new URL(`${name}-${mode}.svg`, CARDS), await fn(THEMES[mode]));

const pic = (name, alt, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}"></picture>`;
const linked = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;
const pairs = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

const readme = [
  '<!-- Generated by profile/render.mjs. Edit profile/config.json, then push: the cards redraw themselves. -->',
  '<div align="center">',
  '',
  pic('header', `${config.fullName}: ${config.role}`, '100%'),
  pic('about', 'About me, as a git log', '100%'),
  '',
  `<img src="${config.lainGif}" width="300" alt="Lain at her PC">`,
  '<br><sub>present day, present time</sub>',
  '',
  pic('stack', 'My stack: ' + config.stack.map((s) => s.name).join(', '), '100%'),
  pic('stats', 'GitHub stats', '49%') + ' ' + pic('languages', 'Languages', '49%'),
  pic('streak', 'Contribution streak', '100%'),
  pic('projects', 'Projects', '100%'),
  ...pairs(config.projects.map((p, i) => linked(p.url, pic(`project-${i + 1}`, `${p.name}: ${p.description}`, '49%'))), 2).map((r) => r.join(' ')),
  '',
  ...pairs(config.links.map((l, i) => linked(l.url, pic(`link-${i + 1}`, `${l.label}: ${l.handle}`, '32%'))), 3).map((r) => r.join(' ')),
  '',
  pic('footer', 'git push origin main: Everything up-to-date', '100%'),
  '',
  '</div>',
  '',
].join('\n');
await writeFile(new URL('README.md', ROOT), readme);

// Local preview at GitHub's README width, light and dark side by side (not committed).
const side = (mode, bg, fg) => `<div style="background:${bg};color:${fg};padding:24px;width:830px">${readme.replaceAll('profile/', '').replace(/<source[^>]*>/g, '').replaceAll('-light.svg', `-${mode}.svg`).replace(/^<!--.*-->$/m, '')}</div>`;
await writeFile(new URL('preview.html', DIR), `<!doctype html><meta charset="utf-8"><title>Profile preview</title><body style="margin:0;display:flex;gap:16px;background:#888;font-family:sans-serif"><style>img{vertical-align:top;margin:2px 0}a{text-decoration:none}</style>${side("light", "#ffffff", "#1f2328")}${side("dark", "#0d1117", "#e6edf3")}</body>`);
console.log(`render: ${jobs.length * 2} cards${SAMPLE ? ' (sample data)' : ''}, README.md, profile/preview.html`);
