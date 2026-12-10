(() => {
'use strict';
const CFG = window.CARGACHA_CONFIG || {};
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => Number(n).toLocaleString('ja-JP');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// =====================================================================
// state
// =====================================================================
const KEY = 'cargacha.v1';
const blank = () => ({ own: {}, pulls: 0, order: [], myCar: null, ach: {}, flags: {}, tens: 0, pts: 0, traded: [], settings: { sound: true, fast: false }, ver: 2 });
let S = blank();
try {
  const raw = localStorage.getItem(KEY);
  if (raw) { const o = JSON.parse(raw); S = Object.assign(blank(), o); S.settings = Object.assign(blank().settings, o.settings || {}); S.ach = o.ach || {}; S.flags = o.flags || {}; }
} catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };

// =====================================================================
// data
// =====================================================================
let IDX = [], BYID = new Map(), META = null, ACHV_DATA = { jdm: [] };
const shardCache = new Map();
let filterMaker = '', filterCountry = '', pool = [];
const OWN_MK = new Set(), OWN_C = new Set(); let LEGEND_OF = new Map();

async function loadData() {
  const [meta, idx, achv] = await Promise.all([
    fetch('data/meta.json').then(r => r.json()),
    fetch('data/index.json').then(r => r.json()),
    fetch('data/achv.json').then(r => r.json()).catch(() => ({ jdm: [] })),
  ]);
  META = meta; ACHV_DATA = achv;
  const f = idx.f, at = k => f.indexOf(k);
  const I = { id: at('id'), n: at('n'), ne: at('ne'), g: at('g'), mk: at('mk'), c: at('c'), y: at('y'), t: at('t'), k: at('k'), tg: at('tg'), ps: at('ps'), sp: at('sp') };
  IDX = idx.r.map(r => {
    const o = { id: r[I.id], n: r[I.n], ne: r[I.ne], g: r[I.g], mk: r[I.mk], c: r[I.c], y: r[I.y], t: r[I.t], k: r[I.k], tg: I.tg >= 0 ? (r[I.tg] || '') : '', ps: I.ps >= 0 ? (r[I.ps] || 0) : 0, sp: I.sp >= 0 ? (r[I.sp] || '') : '' };
    o.s = norm([o.n, o.ne, o.g, o.mk, o.k].join(' '));
    return o;
  });
  BYID = new Map(IDX.map(o => [o.id, o]));
  LEGEND_OF = new Map(); (ACHV_DATA.jdm || []).forEach(([name, ids]) => ids.forEach(id => LEGEND_OF.set(id, name)));
  for (const id of S.order) { const o = BYID.get(id); if (o) { if (o.mk) OWN_MK.add(o.mk); if (o.c) OWN_C.add(o.c); } }
}
function norm(s) {
  return String(s || '').normalize('NFKC').toLowerCase()
    .replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    .replace(/[\s・･\-‐－_.,'"()（）\[\]「」]/g, '');
}
function shardOf(id) { return (parseInt(id.slice(0, 2), 16) >> 2).toString(16).padStart(2, '0'); }
async function detail(id) {
  const sh = shardOf(id);
  if (!shardCache.has(sh)) shardCache.set(sh, fetch(`data/c/${sh}.json`).then(r => r.json()).catch(() => { shardCache.delete(sh); return {}; }));
  const d = await shardCache.get(sh);
  return d[id] || null;
}
const thumb = t => !t ? '' : t.startsWith('S:') ? 'https://thumb.wikimedia.org/wikipedia/commons/thumb/' + t.slice(2) + '/500px-' + t.slice(2).split('/').pop()
  : t.startsWith('T:') ? 'https://thumb.wikimedia.org/wikipedia/commons/thumb/' + t.slice(2)
  : t.startsWith('U:') ? 'https://upload.wikimedia.org/wikipedia/commons/' + t.slice(2) : t;

// =====================================================================
// sound (Web Audio)
// =====================================================================
const SFX_NAMES = ['ignition', 'rev', 'passby', 'brake', 'launch', 'shift', 'horn', 'headlight', 'newcar', 'achieve', 'fanfare', 'beep', 'go', 'click', 'menu', 'panel', 'idle', 'diesel', 'race', 'pass', 'skid', 'ev', 'pafu'];
const SFX_GAIN = { ignition: .95, rev: .55, passby: .9, brake: .8, launch: .85, shift: .85, horn: .55, headlight: .7, newcar: .65, achieve: .5, fanfare: .8, beep: .55, go: .5, click: .9, menu: .45, panel: .45, race: .75, pass: .8, skid: .62, ev: .7, pafu: .7 };
const AU = { ctx: null, master: null, buf: {}, started: false };
function audioInit() {
  // the context may start suspended; it is resumed on the first tap. Sounds are decoded ahead so the first pull is not silent.
  if (AU.ctx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try { AU.ctx = new AC(); } catch (e) { return; }
  AU.master = AU.ctx.createGain(); AU.master.gain.value = .85; AU.master.connect(AU.ctx.destination);
  SFX_NAMES.forEach(n => fetch(`sfx/${n}.mp3`).then(r => r.arrayBuffer()).then(ab => new Promise((res, rej) => AU.ctx.decodeAudioData(ab, res, rej))).then(b => { AU.buf[n] = b; }).catch(() => {}));
}
function audioUnlock() {
  if (!AU.ctx) audioInit();
  if (AU.ctx && AU.ctx.state !== 'running') AU.ctx.resume().catch(() => {});
}
function sfx(name, { gain = 1, rate = 1, delay = 0 } = {}) {
  if (RUN?.skip) return;                        // skipped: the rest of the show is silent
  if (!S.settings.sound || !AU.ctx || !AU.buf[name]) return;
  try {
    const src = AU.ctx.createBufferSource(); src.buffer = AU.buf[name]; src.playbackRate.value = rate;
    const g = AU.ctx.createGain(); g.gain.value = gain * (SFX_GAIN[name] || 1);
    src.connect(g); g.connect(AU.master); src.start(AU.ctx.currentTime + delay);
  } catch (e) {}
}
const buzz = p => { try { if (S.settings.sound && navigator.vibrate) navigator.vibrate(p); } catch (e) {} };

// ---------------------------------------------------------------------
// engine: real idling recordings, looped and pitched up like a rev
// ---------------------------------------------------------------------
const LOOP = { pad: .15, len: 3.0 };          // the loop files carry .15 s of wrap-around audio at each end
const ENG = { src: null, gain: null };
function engineOn(loop, rate, vol = .42) {
  engineOff(0);
  if (RUN?.skip || !S.settings.sound || !AU.ctx || !loop || !AU.buf[loop]) return;
  try {
    const t = AU.ctx.currentTime;
    const src = AU.ctx.createBufferSource(); src.buffer = AU.buf[loop]; src.loop = true;
    src.loopStart = LOOP.pad; src.loopEnd = LOOP.pad + LOOP.len;
    src.playbackRate.setValueAtTime(rate, t);
    const g = AU.ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .15);
    src.connect(g); g.connect(AU.master); src.start(t, LOOP.pad);
    ENG.src = src; ENG.gain = g;
  } catch (e) {}
}
function engineTo(rate, sec = .2, vol) {
  if (!ENG.src) return;
  try {
    const t = AU.ctx.currentTime, p = ENG.src.playbackRate;
    p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(rate, t + sec);
    if (vol != null) { const g = ENG.gain.gain; g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(vol, t + sec); }
  } catch (e) {}
}
function engineOff(sec = .4) {
  const src = ENG.src, gn = ENG.gain; ENG.src = ENG.gain = null;
  if (!src) return;
  try {
    const t = AU.ctx.currentTime, g = gn.gain, d = Math.max(.03, sec);
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + d); src.stop(t + d + .05);
  } catch (e) {}
}
// each kind of car gets its own engine voice and its own redline on the tachometer
const ENGINE = {
  std:     { loop: 'idle',   base: 1.0,  top: 1.75, red: 6500, ign: 1.0 },
  kei:     { loop: 'idle',   base: 1.18, top: 2.1,  red: 7500, ign: 1.15, passRate: 1.1 },
  sport:   { loop: 'idle',   base: 1.0,  top: 2.05, red: 7800, ign: 1.0,  blip: .84, pass: 'passby', passRate: .92 },
  boxer:   { loop: 'idle',   base: .86,  top: 1.62, red: 7000, ign: .92 },
  v8:      { loop: 'idle',   base: .72,  top: 1.36, red: 6300, ign: .86, passRate: .86 },
  rotary:  { loop: 'idle',   base: 1.26, top: 2.6,  red: 9000, ign: 1.12, blip: 1.22, pass: 'passby', passRate: 1.12 },
  super:   { loop: 'idle',   base: .92,  top: 1.95, red: 8500, ign: .95,  blip: 1.0,  pass: 'passby' },
  diesel:  { loop: 'diesel', base: 1.0,  top: 1.45, red: 4500, ign: .84, passRate: .9 },
  truck:   { loop: 'diesel', base: .88,  top: 1.28, red: 3200, ign: .76, passRate: .8 },
  hybrid:  { loop: 'idle',   base: 1.0,  top: 1.62, red: 6000, ev: true },
  ev:      { loop: null,     red: 0, ev: true, passGain: .35 },
  classic: { loop: 'idle',   base: .78,  top: 1.2,  red: 4200, ign: .8, horn: 'pafu' },
};
const DRAMA = ['ev', 'hybrid', 'std', 'kei', 'diesel', 'truck', 'classic', 'boxer', 'sport', 'v8', 'rotary', 'super'];
function engineType(o) {
  const t = o.tg || '', ps = o.ps || 0, y = o.y || 0;
  if (t.includes('e') && !t.includes('h')) return 'ev';
  if (t.includes('T') || t.includes('B')) return 'truck';
  if (t.includes('d')) return 'diesel';
  if (t.includes('r')) return 'rotary';
  if (/[20WX]/.test(t) || ps >= 500) return 'super';
  if (t.includes('8')) return 'v8';
  if (t.includes('b')) return 'boxer';
  if (t.includes('S') || ps >= 250) return 'sport';
  if (t.includes('h')) return 'hybrid';
  if (t.includes('k')) return 'kei';
  if (y && y < 1950) return 'classic';
  return 'std';
}
function engineLabel(o, ty) {
  const t = o.tg || '';
  if (ty === 'super') return t.includes('2') ? 'V12' : t.includes('0') ? 'V10' : 'SUPERCAR';
  return { rotary: 'ROTARY', v8: 'V8', boxer: 'BOXER', diesel: 'DIESEL', truck: 'DIESEL', ev: 'EV READY', hybrid: 'HYBRID READY', classic: 'CLASSIC' }[ty] || 'IGNITION';
}
const levelOf = r => r.hit ? 3 : /2$/.test(r.o.sp || '') ? 2 : r.o.sp ? 1 : 0;
const rpmAt = (P, rate) => !P.loop ? 0 : 800 + Math.max(0, Math.min(1, (rate - P.base) / (P.top - P.base))) * (P.red - 800);

// =====================================================================
// meter cluster
// =====================================================================
const needle = () => $('#needle');
function buildTacho() {
  const g = $('#tachoTicks'); let h = '';
  for (let v = 0; v <= 9; v += .5) {
    const a = (-120 + v / 9 * 240) * Math.PI / 180;
    const major = v % 1 === 0, red = v >= 7.5;
    const r1 = major ? 76 : 80, r2 = 88;
    const x1 = 100 + r1 * Math.sin(a), y1 = 100 - r1 * Math.cos(a), x2 = 100 + r2 * Math.sin(a), y2 = 100 - r2 * Math.cos(a);
    h += `<line class="t-tick${major ? '' : ' minor'}${red ? ' red' : ''}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
    if (major) { const rn = 64; h += `<text class="t-num${red ? ' red' : ''}" x="${(100 + rn * Math.sin(a)).toFixed(1)}" y="${(104.5 - rn * Math.cos(a)).toFixed(1)}" text-anchor="middle">${v}</text>`; }
  }
  // red zone arc
  const arc = (r, a0, a1) => { const p = a => [100 + r * Math.sin(a * Math.PI / 180), 100 - r * Math.cos(a * Math.PI / 180)]; const [x0, y0] = p(a0), [x1, y1] = p(a1); return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
  h += `<path d="${arc(92, -120 + 7.5 / 9 * 240, 120)}" stroke="#ff3b1f" stroke-width="4" fill="none" opacity=".85"/>`;
  g.innerHTML = h;
}
function setRpm(rpm, ms = 250) {
  const n = needle(); if (!n) return;
  const a = -120 + Math.max(0, Math.min(9200, rpm)) / 9000 * 240;
  n.style.transition = `transform ${ms}ms cubic-bezier(.3,1.25,.5,1)`;
  n.style.transform = `rotate(${a}deg)`;
}
function setLights(k, limit = false) {
  const L = $$('#shiftLights i');
  L.forEach((el, i) => el.classList.toggle('on', i < k));
  $('#shiftLights').classList.toggle('limit', limit);
}
const setGear = g => { $('#gearInd').textContent = g; };
const lcd = m => { $('#lcdMsg').textContent = m; };
function refreshCluster() {
  $('#odo').textContent = String(Math.min(S.pulls, 999999)).padStart(6, '0');
  $('#statOwned').textContent = fmt(ownedCount());
  $('#newRate').textContent = S.pulls ? Math.round(ownedCount() / S.pulls * 100) + '%' : '—';
  $('#statPts').textContent = fmt(S.pts || 0);
}
async function selfTest() { setRpm(9000, 600); setLights(10); await sleep(650); setRpm(0, 700); setLights(0); await sleep(700); setRpm(0, 300); }

// =====================================================================
// helpers
// =====================================================================
function yearsText(y) {
  if (!y || !y[0]) return '';
  if (y[2]) return `${y[0]}年〜現在`;
  if (y[1] && y[1] !== y[0]) return `${y[0]}〜${y[1]}年`;
  return `${y[0]}年`;
}
const ownedCount = () => Object.keys(S.own).length;
const isOwned = id => !!S.own[id];
const NOIMG = `<div class="noimg"><div><svg viewBox="0 0 64 32" fill="currentColor" aria-hidden="true"><path d="M8 22c0-2 1-4 3-5l7-6c2-2 5-3 8-3h12c3 0 5 1 7 3l6 5c3 0 6 1 7 3l1 3v2c0 1-1 2-2 2h-3a5 5 0 0 1-10 0H22a5 5 0 0 1-10 0H9c-1 0-1-1-1-2z"/></svg><p>写真募集中</p></div></div>`;
function photoHTML(t, alt) {
  return t ? `<img src="${esc(thumb(t))}" alt="${esc(alt)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'noimg',textContent:'写真を表示できませんでした'}))">` : NOIMG;
}
function toast(msg, ms = 2200) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms);
}
function flash(kind = '') { const f = $('#flash'); f.className = 'flash'; void f.offsetWidth; f.classList.add('on'); if (kind) f.classList.add(kind); }
const CODE_RE = /(?<![A-Za-z0-9])([A-Z]{1,5}\d{1,3}[A-Z0-9#]{0,4})(?![A-Za-z0-9])/;
function plateCode(o, d) {
  for (const s of [d?.sub, o.g, o.k]) { const m = String(s || '').normalize('NFKC').match(CODE_RE); if (m && !/^(MT|AT|PS|V\d+|W\d+)$/.test(m[1])) return m[1]; }
  return '';
}

// drivetrain top-view diagram
function driveSVG(drive) {
  const d = drive || [];
  const awd = d.includes('4WD');
  const pos = d.includes('MR') ? 'mid' : d.includes('RR') ? 'rear' : 'front';
  const frontDriven = awd || d.includes('FF');
  const rearDriven = awd || d.includes('FR') || d.includes('MR') || d.includes('RR');
  const known = d.length > 0;
  const on = '#ff5a2e', off = '#3a3f52';
  const ey = pos === 'front' ? 14 : pos === 'mid' ? 40 : 52;
  const label = !known ? '?' : awd ? (d.find(x => x !== '4WD') ? d.find(x => x !== '4WD') + '・4WD' : '4WD') : d[0];
  return `<div class="dt"><svg viewBox="0 0 58 78" aria-label="駆動方式 ${esc(label)}">
    <path d="M29 1 L33 6 L25 6 Z" fill="#6b7186"/>
    <rect x="11" y="7" width="36" height="66" rx="11" fill="#1d2130" stroke="#4a5068" stroke-width="1.5"/>
    <rect x="3" y="14" width="8" height="15" rx="2" fill="${known && frontDriven ? on : off}"/>
    <rect x="47" y="14" width="8" height="15" rx="2" fill="${known && frontDriven ? on : off}"/>
    <rect x="3" y="50" width="8" height="15" rx="2" fill="${known && rearDriven ? on : off}"/>
    <rect x="47" y="50" width="8" height="15" rx="2" fill="${known && rearDriven ? on : off}"/>
    ${known ? `<rect x="20" y="${ey}" width="18" height="12" rx="2" fill="#c9cddb"/>` : ''}
    ${known && rearDriven && pos === 'front' ? `<line x1="29" y1="27" x2="29" y2="57" stroke="#8a90a6" stroke-width="2"/>` : ''}
  </svg><span style="color:${known ? 'var(--accent2)' : 'var(--dim)'}">${esc(label)}</span></div>`;
}
function gaugesHTML(o, d) {
  const ps = d?.ps || o.ps || 0;
  const w = d?.wn?.[0] || 0;
  const pw = Math.min(100, ps / 800 * 100), ww = w ? Math.min(100, Math.max(4, (w - 400) / 2400 * 100)) : 0;
  return `<div class="gauges">
    <div class="gauge${ps ? '' : ' na'}"><span>最高出力</span><div class="gb"><i data-w="${pw}"></i></div><b>${ps ? fmt(ps) + 'PS' : '情報募集中'}</b></div>
    <div class="gauge w${w ? '' : ' na'}"><span>車両重量</span><div class="gb"><i data-w="${ww}"></i></div><b>${w ? (d.wn[1] && d.wn[1] !== d.wn[0] ? fmt(w) + 'kg〜' : fmt(w) + 'kg') : '情報募集中'}</b></div>
    ${d?.pwr ? `<div class="gauge"><span>PWR</span><div class="gb"><i data-w="${Math.max(6, Math.min(100, (20 - d.pwr) / 18 * 100))}"></i></div><b>${d.pwr}kg/PS</b></div>` : ''}
  </div>`;
}
function animateGauges(root) { requestAnimationFrame(() => requestAnimationFrame(() => $$('.gb i', root).forEach(i => { i.style.width = (i.dataset.w || 0) + '%'; }))); }

// =====================================================================
// pool / filters
// =====================================================================
function rebuildPool() {
  pool = IDX.filter(o => (!filterMaker || o.mk === filterMaker) && (!filterCountry || (filterCountry === 'その他' ? !META.topCountries.includes(o.c) : o.c === filterCountry)));
  $('#poolNote').textContent = `対象：${fmt(pool.length)}車種` + (filterMaker || filterCountry ? `（${[filterMaker, filterCountry].filter(Boolean).join('・')}）` : '');
  $('#pull1').disabled = $('#pull10').disabled = pool.length === 0;
}
function setupFilters() {
  $('#makerList').innerHTML = META.makers.map(([m, c]) => `<option value="${esc(m)}">${esc(m)}（${c}）</option>`).join('');
  const inp = $('#makerInput');
  const apply = () => {
    const v = inp.value.trim(); const hit = META.makers.find(([m]) => m === v);
    const before = filterMaker; filterMaker = hit ? hit[0] : '';
    $('#makerClear').hidden = !filterMaker;
    if (before !== filterMaker) sfx('menu');
    rebuildPool(); renderMyCarStrip();
  };
  inp.addEventListener('change', apply);
  inp.addEventListener('input', () => { if (META.makers.some(([m]) => m === inp.value.trim())) apply(); });
  $('#makerClear').addEventListener('click', () => { inp.value = ''; apply(); });
  const chips = $('#countryChips');
  chips.innerHTML = ['', ...META.topCountries, 'その他'].map(c => `<button class="chip${c === '' ? ' on' : ''}" data-c="${esc(c)}">${c === '' ? 'すべての国' : esc(c)}</button>`).join('');
  chips.addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    filterCountry = b.dataset.c; sfx('menu');
    $$('.chip', chips).forEach(x => x.classList.toggle('on', x === b));
    rebuildPool(); renderMyCarStrip();
  });
}

// =====================================================================
// gacha
// =====================================================================
const draw = () => pool[Math.floor(Math.random() * pool.length)];
function record(o) {
  const was = S.own[o.id];
  S.own[o.id] = was ? [was[0] + 1, was[1]] : [1, Date.now()];
  if (!was) S.order.push(o.id);
  S.pulls++;
  S.pts = (S.pts || 0) + (was ? 2 : 1);
  let hit = false;
  if (S.myCar && S.myCar.id === o.id && S.myCar.hitAt == null) { S.myCar.hitAt = S.pulls - S.myCar.since; S.myCar.hitDate = Date.now(); hit = true; }
  const firstMaker = !!(o.mk && !OWN_MK.has(o.mk)), firstCountry = !!(o.c && !OWN_C.has(o.c));
  if (o.mk) OWN_MK.add(o.mk); if (o.c) OWN_C.add(o.c);
  return { isNew: !was, hit, dupCount: was ? was[0] + 1 : 1, firstMaker, firstCountry };
}

var RUN = null;              // current animation run {skip:boolean}
// your own car: from here on the show plays in full, even after a skip
function lockForMine() { if (!RUN) return; RUN.skip = false; RUN.lock = true; $('#skipBtn').hidden = true; }
const wait = ms => new Promise(res => { if (RUN?.skip) return res(); const t = setTimeout(res, ms); RUN && RUN.timers.push([t, res]); });
function skipNow() { if (!RUN || RUN.skip || RUN.lock) return; RUN.skip = true; engineOff(.15); RUN.timers.forEach(([t, res]) => { clearTimeout(t); res(); }); RUN.timers = []; }

function resetStage() {
  const st = $('#stage'); st.classList.remove('done');
  $('#garage').classList.remove('open', 'lights', 'gold', 'mine'); $('#startLights').classList.remove('go', 'gold', 'mine');
  $('#resultSingle').hidden = true; $('#resultTen').hidden = true; $('#startLights').hidden = true; $('#speedLines').hidden = true;
  fxClear();
}
// how much of the bottom of the screen is covered (the floating buttons on phones, the menu dock on PC)
function bottomCover() {
  const bar = $('.pull-buttons');
  if (bar && getComputedStyle(bar).position === 'sticky') return bar.offsetHeight + (parseFloat(getComputedStyle(bar).bottom) || 0);
  const t = $('.tabs')?.getBoundingClientRect(); return t ? Math.max(0, innerHeight - t.top) : 0;
}
function revealScroll(el) {
  if (!el) return;
  const r = el.getBoundingClientRect(); const head = $('.top')?.offsetHeight || 0;
  const barH = bottomCover();
  if (r.bottom > window.innerHeight - barH || r.top < head) window.scrollTo({ top: Math.max(0, r.top + window.scrollY - head - 8), behavior: 'smooth' });
}
function bringIntoView(el) {                 // keep a special card's reveal on screen (phones show only part of the grid)
  const r = el.getBoundingClientRect(); const head = $('.top')?.offsetHeight || 0;
  const barH = bottomCover();
  if (r.bottom > window.innerHeight - barH - 8 || r.top < head + 8) {
    window.scrollTo({ top: Math.max(0, window.scrollY + r.top - head - Math.max(12, (window.innerHeight - head - barH - r.height) / 2)), behavior: 'smooth' });
    return true;
  }
  return false;
}
function speedLines() {
  const el = $('#speedLines'); el.innerHTML = '';
  for (let i = 0; i < 16; i++) { const s = document.createElement('i'); s.style.top = (Math.random() * 100) + '%'; s.style.width = (40 + Math.random() * 120) + 'px'; s.style.animationDelay = (Math.random() * .25) + 's'; el.appendChild(s); }
  el.hidden = false; setTimeout(() => { el.hidden = true; }, 900);
}

let pulling = false;
async function pull(n) {
  if (pulling || !pool.length) return;
  if (TOUR || !S.flags.tutored) { if (!TOUR) startTour(); return; }   // first the short guide
  audioUnlock();
  pulling = true;
  const btn1 = $('#pull1'), btn10 = $('#pull10');
  btn1.disabled = btn10.disabled = true; (n === 1 ? btn1 : btn10).classList.add('busy');
  RUN = { skip: false, timers: [] };
  const fast = S.settings.fast;
  const picks = Array.from({ length: n }, () => draw());
  if (CFG.testMyCarFirst && S.myCar && S.myCar.hitAt == null && BYID.get(S.myCar.id)) picks[n === 1 ? 0 : Math.floor(Math.random() * n)] = BYID.get(S.myCar.id);
  const results = picks.map(o => ({ o, ...record(o) }));
  if (n === 10) S.tens = (S.tens || 0) + 1;
  save();
  const detailsP = Promise.all(picks.map(o => detail(o.id)));
  resetStage();
  $('#skipBtn').hidden = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });

  try {
    if (n === 1) await seqSingle(results, detailsP, fast);
    else await seqTen(results, detailsP, fast);
  } catch (e) { console.error(e); }

  $('#skipBtn').hidden = true;
  refreshCluster(); renderMyCarStrip();
  const hit = results.some(r => r.hit);
  if (hit) lcd('MY CAR!!');                       // the celebration itself happens in the burst
  if (n === 10) {
    const nn = results.filter(r => r.isNew).length;
    const mkCount = {}; results.forEach(r => { if (r.o.mk) mkCount[r.o.mk] = (mkCount[r.o.mk] || 0) + 1; });
    if (Object.values(mkCount).some(v => v >= 3)) S.flags.oneMake = true;
    if (results.filter(r => r.o.c === '日本').length >= 4) S.flags.jp4 = true;
    if (new Set(results.map(r => r.o.c).filter(Boolean)).size >= 8) S.flags.ctry8 = true;
    const fm = results.filter(r => r.firstMaker).length;
  } else if (!hit) {
    const r = results[0];
  }
  save();
  checkAchievements();
  btn1.classList.remove('busy'); btn10.classList.remove('busy');
  btn1.disabled = btn10.disabled = pool.length === 0;
  RUN = null; pulling = false;
}

function passBy(P, g = 1) {
  if (P.pass === 'passby') sfx('passby', { gain: g, rate: P.passRate || 1 });
  else sfx('pass', { gain: g * (P.passGain || 1), rate: P.passRate || 1 });
}
async function ignition(P, o, ty) {
  lcd(engineLabel(o, ty)); setGear(P.ev ? 'P' : 'N');
  if (P.ev) {                                    // electric: no starter, the system just wakes up
    sfx('ev'); buzz(20);
    for (let i = 1; i <= 10 && !RUN.skip; i++) { setLights(i); await wait(55); }
    setLights(0); setGear('D'); await wait(220);
    return;
  }
  sfx('ignition', { rate: P.ign }); buzz(30);
  setRpm(9000, 420); setLights(10); await wait(480);
  setRpm(rpmAt(P, P.base), 520); setLights(0);
  await wait(260); engineOn(P.loop, P.base); await wait(260);
}
async function revUp(P, sec) {
  if (P.ev && !P.loop) {                         // EV: power gauge instead of revs
    lcd('⚡ POWER');
    for (let i = 1; i <= 10 && !RUN.skip; i++) { setLights(i); await wait(sec * 100); }
    setLights(10, true); return;
  }
  if (!ENG.src) engineOn(P.loop, P.base);        // hybrids: the engine only joins in here
  if (P.blip) sfx('rev', { rate: P.blip, gain: .75 });
  engineTo(P.top, sec, .56);
  for (let i = 1; i <= 10 && !RUN.skip; i++) {
    setRpm(rpmAt(P, P.base + (P.top - P.base) * i / 10), sec * 100 + 30); setLights(i);
    await wait(sec * 100);
  }
  setLights(10, true);
}
// ---------------------------------------------------------------------
// big moments: charge up (ディディディディ…) and burst (ドン！) for famous / rare cars and your own car
// ---------------------------------------------------------------------
function fxLayer() { let el = $('#fx'); if (!el) { el = document.createElement('div'); el.id = 'fx'; el.className = 'fx'; document.body.appendChild(el); } return el; }
function fxAt(el, target) {
  const r = target?.getBoundingClientRect();
  const cx = r ? r.left + r.width / 2 : innerWidth / 2, cy = r ? r.top + r.height / 2 : innerHeight * .45;
  el.style.setProperty('--cx', cx.toFixed(0) + 'px'); el.style.setProperty('--cy', cy.toFixed(0) + 'px');
}
function fxClear() { clearTimeout(burst._t); clearTimeout(burst._t2); const el = $('#fx'); if (el) { el.className = 'fx'; el.innerHTML = ''; } }
async function chargeUp(lv, P, target, dur) {
  if (RUN.skip) return;
  const fx = fxLayer(); clearTimeout(burst._t);
  fx.className = 'fx ' + (lv === 3 ? 'mine' : 'gold'); fxAt(fx, target);
  const W = Math.max(innerWidth, innerHeight), n = lv >= 2 ? 20 : 14;
  let h = '<div class="dim"></div><div class="swirl"></div><div class="core"></div>';
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, R = W * (.45 + Math.random() * .5);
    h += `<i class="p" style="--x:${(Math.cos(a) * R).toFixed(0)}px;--y:${(Math.sin(a) * R).toFixed(0)}px;--d:${(dur * (.45 + Math.random() * .45)).toFixed(0)}ms;--dl:${(Math.random() * dur * .45).toFixed(0)}ms"></i>`;
  }
  fx.innerHTML = h; fx.style.setProperty('--k', 1); void fx.offsetWidth; fx.classList.add('on');
  $('#cluster').classList.add('rev');
  if (P.loop && !ENG.src) engineOn(P.loop, P.base, .4);
  const steps = dur < 700 ? 6 : lv >= 2 ? 10 : 8;
  const fs = Array.from({ length: steps }, (_, k) => k / (steps - 1));
  const unit = dur / fs.reduce((t, f) => t + (1 - .75 * f), 0);          // ticks get faster and faster
  for (let k = 0; k < steps && !RUN.skip; k++) {
    const f = fs[k];
    sfx('beep', { rate: .85 + f * .9, gain: .18 + f * .27 });
    if (P.loop) { const rt = P.base + (P.top - P.base) * f; engineTo(rt, .05, .4 + f * .25); setRpm(rpmAt(P, rt), 50); }
    setLights(Math.min(10, Math.round(f * 10)));
    fx.style.setProperty('--k', (1 + f * 1.5).toFixed(2)); fxAt(fx, target);
    await wait(unit * (1 - .75 * f));
  }
  setLights(10, true);
}
function burstWave(fx, lv, n, R0, R1) {
  let h = '';
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, R = R0 + Math.random() * R1;
    h += `<i class="s" style="--x:${(Math.cos(a) * R).toFixed(0)}px;--y:${(Math.sin(a) * R).toFixed(0)}px;--r:${(a * 180 / Math.PI + 90).toFixed(0)}deg;--d:${(550 + Math.random() * 600).toFixed(0)}ms"></i>`;
  }
  return h;
}
function burst(lv, P, target) {
  if (RUN?.skip) { fxClear(); return; }          // skipped: no burst
  const fx = fxLayer(); clearTimeout(burst._t); clearTimeout(burst._t2);
  fx.className = 'fx ' + (lv === 3 ? 'mine' : 'gold'); fxAt(fx, target);
  let h = '<div class="dim out"></div><div class="rays"></div>';
  for (let i = 0; i < (lv === 3 ? 3 : lv === 2 ? 2 : 1); i++) h += `<div class="ring" style="animation-delay:${i * 170}ms"></div>`;
  if (lv === 3) {                                  // your own car: light pillar and hearts rising up the screen
    h += '<div class="pillar"></div>';
    for (let i = 0; i < 28; i++) h += `<i class="h" style="--x:${((Math.random() - .5) * innerWidth * .95).toFixed(0)}px;--d:${(1400 + Math.random() * 1100).toFixed(0)}ms;--dl:${(120 + Math.random() * 900).toFixed(0)}ms;--sz:${(15 + Math.random() * 26).toFixed(0)}px">♥</i>`;
  }
  h += burstWave(fx, lv, lv === 3 ? 56 : lv === 2 ? 34 : 24, 140, 320);
  fx.innerHTML = h;
  flash(lv === 3 ? 'mine' : 'gold');
  sfx('headlight', { rate: .8 });                                                     // ドン
  if (P.loop) sfx('rev', { rate: (P.blip || .9) * .78, gain: .75 }); else sfx('ev', { rate: .8, gain: .8 });
  sfx('newcar', { delay: .1 });
  if (lv === 2) sfx('skid', { delay: .05, gain: .7 });
  if (lv === 3) {
    sfx('horn'); sfx('horn', { delay: .26 }); sfx('fanfare', { delay: .35 }); celebrate(200); buzz([60, 40, 60, 40, 200]);
    burst._t2 = setTimeout(() => {               // second wave: ドン、ドーン！
      if (RUN?.skip) return;
      const w = document.createElement('div'); w.className = 'wave2';
      w.innerHTML = '<div class="rays"></div><div class="ring"></div><div class="ring" style="animation-delay:150ms"></div>' + burstWave(fx, lv, 44, 180, 380);
      fx.appendChild(w); flash('mine'); sfx('headlight', { rate: .95, gain: .8 }); celebrate(120);
      const m = $('main'); m.classList.remove('quake'); void m.offsetWidth; m.classList.add('quake');
    }, 650);
  }
  engineOff(.45); $('#cluster').classList.remove('rev'); setLights(0); $('#shiftLights').classList.remove('limit'); setRpm(0, 700);
  const m = $('main'); m.classList.remove('quake'); void m.offsetWidth; m.classList.add('quake');
  burst._t = setTimeout(fxClear, lv === 3 ? 3200 : 1250);
}
function scrollToNow(el) {
  const r = el.getBoundingClientRect(); const head = $('.top')?.offsetHeight || 0;
  const barH = bottomCover();
  if (r.bottom > innerHeight - barH || r.top < head) window.scrollTo({ top: Math.max(0, r.top + scrollY - head - 8), behavior: 'auto' });
}

async function seqSingle(results, detailsP, fast) {
  const r = results[0], o = r.o, ty = engineType(o), P = ENGINE[ty], lv = levelOf(r);
  const cl = $('#cluster'), gar = $('#garage');
  gar.classList.toggle('gold', lv === 1 || lv === 2); gar.classList.toggle('mine', lv === 3);
  if (!fast) {
    await ignition(P, o, ty);
    if (!P.ev || P.loop) lcd('REV');
    setGear(P.ev ? 'D' : '1'); cl.classList.add('rev');
    await revUp(P, .85);
    await wait(160);
    cl.classList.remove('rev'); setLights(0); $('#shiftLights').classList.remove('limit');
    if (P.loop) { sfx('shift'); setGear('2'); const mid = P.base + (P.top - P.base) * .45; engineTo(mid, .18, .45); setRpm(rpmAt(P, mid), 220); }
    gar.classList.add('lights'); sfx('headlight', { gain: lv ? .45 : 1 });
    if (lv === 3) lockForMine();
    if (lv >= 1) { await wait(220); await chargeUp(lv, P, gar, lv === 3 ? 1200 : lv === 2 ? 1000 : 850); }
    else { await wait(260); gar.classList.add('open'); await wait(520); }
  } else {
    if (P.loop) { sfx('rev', { rate: P.blip || 1, gain: .5 }); setRpm(P.red, 200); } else sfx('ev', { gain: .6 });
    setLights(10, true); await wait(230);
    if (P.loop) sfx('shift');
    setRpm(P.loop ? 3000 : 0, 200); setLights(0); setGear(P.ev ? 'D' : '2');
    if (lv === 3) lockForMine();
    if (lv >= 1) await chargeUp(lv, P, gar, 520);
  }
  if (lv === 3) lockForMine();                   // skipped before the charge: still show the burst
  const d = (await detailsP)[0];
  engineOff(fast ? .2 : .6);
  cl.classList.remove('rev'); $('#shiftLights').classList.remove('limit');
  $('#stage').classList.add('done');
  const box = $('#resultSingle');
  box.innerHTML = bigCard(r, d);
  box.hidden = false;
  animateGauges(box);
  $('.more', box)?.addEventListener('click', () => openDetail(r.o.id));
  $('.share-img', box)?.addEventListener('click', () => shareCardImage(r.o, d, r));
  const card = box.firstElementChild;
  if (lv >= 1) {
    scrollToNow(card);
    card.classList.remove('drive-in'); card.classList.add('slam');
    burst(lv, P, card);
  } else {
    setLights(0); flash(); speedLines(); passBy(P, fast ? .55 : 1);
    setTimeout(() => revealScroll(box), fast ? 60 : 380);
    sfx('brake', { delay: .42 });
    if (r.isNew) sfx('newcar', { delay: .55 });
  }
  if (P.horn) sfx('pafu', { delay: .95 });
  lcd(r.hit ? 'MY CAR!!' : lv >= 1 ? (/L/.test(o.sp) ? '名車！' : '希少車！') : r.isNew ? 'NEW CAR!' : `${r.dupCount}枚目`);
  setRpm(0, 600); setGear(P.ev ? 'P' : 'N');
  await wait(fast ? 250 : lv >= 1 ? 900 : 600);
}

async function seqTen(results, detailsP, fast) {
  const cl = $('#cluster'), SL = $('#startLights'), lamps = $$('i', SL);
  const lvs = results.map(levelOf), top = Math.max(...lvs);
  // the most special car in the pull sets the engine you hear (a hint of what is coming)
  const head = results.filter((r, i) => lvs[i] === top).sort((a, b) => DRAMA.indexOf(engineType(b.o)) - DRAMA.indexOf(engineType(a.o)))[0];
  const ty = engineType(head.o), P = ENGINE[ty];
  const order = results.map((_, i) => i).sort((a, b) => lvs[a] - lvs[b] || a - b);   // special cars come last, each with its own build-up
  SL.classList.toggle('gold', top === 2); SL.classList.toggle('mine', top === 3);
  if (!fast) {
    SL.hidden = false; lamps.forEach(l => l.classList.remove('on'));
    await ignition(P, head.o, ty);
    lcd('LAUNCH CONTROL'); setGear(P.ev ? 'D' : '1'); cl.classList.add('rev');
    if (top >= 2) sfx('race', { gain: top === 3 ? .7 : .9 });
    for (let i = 0; i < 3 && !RUN.skip; i++) {
      lamps[i].classList.add('on'); setLights(3 + i * 3);
      if (!P.loop) { sfx('beep', { gain: .5 }); await wait(460); continue; }
      const peak = P.base + (P.top - P.base) * (.5 + i * .18), back = P.base + (P.top - P.base) * .3;
      engineTo(peak, .1, .56); setRpm(rpmAt(P, peak), 110);
      if (P.blip && i === 2) sfx('rev', { rate: P.blip, gain: .55 });
      await wait(170);
      engineTo(back, .25, .46); setRpm(rpmAt(P, back), 250);
      await wait(290);
    }
    SL.classList.add('go'); lamps.forEach(l => l.classList.remove('on'));
    sfx('launch'); if (P.loop) { engineTo(P.top, .25, .6); setRpm(P.red, 200); }
    setLights(10, true); buzz(80);
    lcd('GO!!'); await wait(380);
    SL.hidden = true; cl.classList.remove('rev'); setLights(0);
  } else {
    sfx('launch', { gain: .7 }); setRpm(P.red || 0, 150); setLights(10, true); await wait(200); setLights(0);
  }
  $('#shiftLights').classList.remove('limit');
  const details = await detailsP;
  engineOff(fast ? .2 : .9);
  $('#stage').classList.add('done');
  flash(); speedLines(); passBy(P, fast ? .5 : .85);
  const box = $('#resultTen');
  box.innerHTML = order.map((i, k) => miniCard(results[i], details[i], k)).join('');
  box.hidden = false;
  setTimeout(() => revealScroll($('#stage')), 120);
  $$('.mini', box).forEach(el => el.addEventListener('click', () => { if (!pulling) openDetail(el.dataset.id); }));
  const minis = $$('.mini', box);
  let gear = 1, firstSp = true;
  const nSp = lvs.filter(l => l >= 1).length;
  for (let k = 0; k < minis.length; k++) {
    const i = order[k], r = results[i], lv = lvs[i], el = minis[k];
    if (lv === 3) lockForMine();
    if (lv >= 1 && lv < 3 && RUN.skip) { el.classList.remove('wait'); el.classList.add('slam'); continue; }
    if (lv >= 1) {                               // every famous / rare car gets its own charge-up and burst
      const moved = bringIntoView(el);
      await wait(fast ? 80 : moved ? (nSp >= 5 ? 320 : 450) : 160);
      const P2 = ENGINE[engineType(r.o)];
      const dur = fast ? 480 : firstSp ? (lv === 3 ? 1200 : lv === 2 ? 1000 : 800) : (lv === 3 ? 900 : nSp >= 5 ? 440 : 760);
      firstSp = false;
      await chargeUp(lv, P2, el, dur);
      el.classList.remove('wait'); el.classList.add('slam');
      burst(lv, P2, el);
      if (P2.horn) sfx('pafu', { delay: .6 });
      lcd(lv === 3 ? 'MY CAR!!' : /L/.test(r.o.sp) ? '名車！' : '希少車！');
      await wait(fast ? 260 : nSp >= 5 && lv < 3 ? 400 : 720);
      continue;
    }
    el.classList.remove('wait'); el.classList.add('drive-in');
    if (k % 2 === 1 && gear < 6) { gear++; setGear(String(gear)); sfx('shift', { gain: .5, rate: 1.05 }); setRpm(4000 + Math.random() * 3000, 120); }
    if (r.isNew && !RUN.skip) sfx('click', { gain: .35, rate: 1.4 });
    await wait(fast ? 40 : 150);
  }
  if (top === 0 && results.some(r => r.isNew)) sfx('newcar', { gain: .8 });
  setRpm(0, 600); setGear('N');
  if (top < 1) lcd(`NEW ×${results.filter(r => r.isNew).length}`);
  await wait(fast ? 100 : 300);
}

// ---- shopping links (Rakuten affiliate when an ID is set in config.js) ----
function shopKeyword(o, d) {
  const base = String(o.n || '').replace(/[・･]/g, ' ').replace(/\s*\(.*?\)|（.*?）/g, '').trim();
  const code = plateCode(o, d);
  return code && !base.includes(code) ? `${base} ${code}` : base;
}
function rakutenUrl(keyword) {
  const target = `https://search.rakuten.co.jp/search/mall/${encodeURIComponent(keyword)}/`;
  const id = (CFG.rakutenAffiliateId || '').trim();
  return id ? `https://hb.afl.rakuten.co.jp/hgc/${encodeURIComponent(id)}/?pc=${encodeURIComponent(target)}&m=${encodeURIComponent(target)}` : target;
}
function shopHTML(o, d) {
  const kw = shopKeyword(o, d); if (!kw) return '';
  return `<div class="shop"><span class="pr">PR</span>
    <a href="${esc(rakutenUrl(kw + ' ミニカー'))}" target="_blank" rel="noopener sponsored">🚗 この車のミニカーを探す</a>
    <a href="${esc(rakutenUrl(kw))}" target="_blank" rel="noopener sponsored">🔧 関連グッズを探す</a>
    <small>楽天市場へ移動します</small></div>`;
}
function spName(o) { const sp = o.sp || ''; return sp.includes('L') && sp.includes('R') ? '名車・希少車！' : sp.includes('L') ? '名車！' : '希少車！'; }
function spRibbon(o) {
  const sp = o.sp || ''; if (!sp) return '';
  const L = sp.includes('L'), R = sp.includes('R');
  return `<span class="ribbon ${/2$/.test(sp) ? 'r2' : 'r1'}">${L && R ? '名車・希少車' : L ? '名車' : '希少車'}</span>`;
}
function bigCard(r, d) {
  const o = r.o, lv = levelOf(r);
  const badge = r.hit ? '' : r.isNew ? '<span class="badge stamp">NEW</span>' : `<span class="badge dup">${r.dupCount}枚目</span>`;
  const plate = plateCode(o, d);
  const tags = (d?.tags || []).filter(t => !['FF', 'FR', 'MR', 'RR', '4WD'].includes(t)).slice(0, 6);
  return `<article class="card drive-in${r.hit ? ' mycar-hit' : ''}${lv && lv < 3 ? ' sp' + lv : ''}">
    ${badge}
    <div class="photo">${photoHTML(o.t, o.n)}<div class="shine"></div>${r.hit ? '<span class="ribbon mine">MY CAR</span>' : spRibbon(o)}</div>
    <div class="body">
      <div class="maker-row"><div class="maker">${esc([o.mk, o.c].filter(Boolean).join(' ・ '))}${r.firstMaker ? '<span class="first-badge">初メーカー</span>' : r.firstCountry ? '<span class="first-badge">初の国</span>' : ''}</div>${plate ? `<span class="plate">${esc(plate)}</span>` : ''}</div>
      <div class="name">${esc(o.n)}</div>
      ${o.g ? `<div class="gen">${esc(o.g)}</div>` : ''}
      ${LEGEND_OF.has(o.id) ? `<div class="legend-badge">🏆 名車シリーズ：${esc(LEGEND_OF.get(o.id))}</div>` : ''}
      ${d?.nick?.length ? `<div class="nick">${d.nick.slice(0, 3).map(x => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
      <div class="years">${esc(yearsText(d?.y || [o.y]))}${d?.pn && /R/.test(o.sp || '') ? `<span class="prodcount">総生産 ${fmt(d.pn)}台</span>` : ''}</div>
      <div class="specbox">${gaugesHTML(o, d)}${driveSVG(d?.drive)}</div>
      ${tags.length ? `<div class="tags">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="card-actions"><button class="more">くわしく見る</button><button class="share-img">📷 画像でシェア</button></div>
      ${shopHTML(o, d)}
    </div>
  </article>`;
}
function miniCard(r, d, i) {
  const o = r.o, lv = levelOf(r);
  const badge = r.hit ? '<span class="badge mine">愛車</span>' : r.isNew ? '<span class="badge">NEW</span>' : '';
  return `<button class="mini wait${r.hit ? ' mycar-hit' : ''}${lv && lv < 3 ? ' sp' + lv : ''}" data-id="${esc(o.id)}">
    ${badge}<span class="pos">P${i + 1}</span><div class="photo">${photoHTML(o.t, o.n)}${spRibbon(o)}</div>
    <div class="t"><small>${esc(o.mk || '')}</small><b>${esc(o.n)}</b>${o.g ? `<i>${esc(o.g)}</i>` : ''}</div>
  </button>`;
}
function celebrate(count = 80) {
  const c = document.createElement('div'); c.className = 'confetti';
  const colors = ['#ffc23d', '#ff3b1f', '#3dd6ff', '#4ade80', '#ffffff', '#ff5fa2'];
  for (let i = 0; i < count; i++) {
    const p = document.createElement('i');
    p.style.left = Math.random() * 100 + '%'; p.style.background = colors[i % colors.length];
    p.style.animationDelay = Math.random() * .6 + 's'; p.style.transform = `rotate(${Math.random() * 360}deg)`;
    c.appendChild(p);
  }
  document.body.appendChild(c); setTimeout(() => c.remove(), 2800);
}

// =====================================================================
// achievements
// =====================================================================
const DECADES = [1880, 1890, 1900, 1910, 1920, 1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020];
function aggregate() {
  const A = { owned: 0, pulls: S.pulls, tag: {}, country: {}, decades: new Set(), maker: {}, ps500: 0, ps1000: 0, jp280: 0, nick: 0, legendCars: 0, rareCars: 0, maxDup: 0, pre1920: 0, legends: 0, legendSet: new Set() };
  const legendOf = new Map(); (ACHV_DATA.jdm || []).forEach(([name, ids], gi) => ids.forEach(id => legendOf.set(id, gi)));
  for (const id of S.order) {
    const o = BYID.get(id); if (!o) continue;
    A.owned++;
    for (const ch of o.tg) A.tag[ch] = (A.tag[ch] || 0) + 1;
    if (o.c) A.country[o.c] = (A.country[o.c] || 0) + 1;
    if (o.y) { A.decades.add(Math.floor(o.y / 10) * 10); if (o.y < 1920) A.pre1920++; }
    if (o.mk) A.maker[o.mk] = (A.maker[o.mk] || 0) + 1;
    if (o.ps >= 500) A.ps500++;
    if (o.ps >= 1000) A.ps1000++;
    if (o.ps === 280 && o.c === '日本') A.jp280++;
    if (o.tg.includes('n')) A.nick++;
    if ((o.sp || '').includes('L')) A.legendCars++;
    if ((o.sp || '').includes('R')) A.rareCars++;
    const cnt = S.own[id]?.[0] || 0; if (cnt > A.maxDup) A.maxDup = cnt;
    if (legendOf.has(id)) A.legendSet.add(legendOf.get(id));
  }
  A.legends = A.legendSet.size;
  A.countries = Object.keys(A.country).length;
  A.drives = ['F', 'R', 'M', 'E', '4'].filter(c => A.tag[c]).length;
  return A;
}
const T = (A, ch) => A.tag[ch] || 0;
const ACH = [
  // 走行距離
  ['odo', '🔑', 'イグニッション', 'はじめてガチャを回した', 1, A => A.pulls],
  ['odo', '🛞', '慣らし運転', '10回回した', 10, A => A.pulls],
  ['odo', '🛢️', 'オイル交換の時期', '100回回した', 100, A => A.pulls],
  ['odo', '🔄', 'タイヤローテーション', '500回回した', 500, A => A.pulls],
  ['odo', '📋', '車検の季節', '1,000回回した', 1000, A => A.pulls],
  ['odo', '🛣️', '10万キロの壁', '5,000回回した', 5000, A => A.pulls],
  ['odo', '🌏', '地球一周', '10,000回回した', 10000, A => A.pulls],
  ['odo', '🏁', 'ローンチコントロール', 'はじめて10連を回した', 1, () => S.tens || 0],
  ['odo', '💨', 'フルスロットル', '10連を10回回した', 10, () => S.tens || 0],
  ['odo', '🏎️', 'ワンメイクレース', '10連で同じメーカーが3台以上出た', 1, () => S.flags.oneMake ? 1 : 0],
  ['odo', '🗾', '国産オールスター', '10連で日本車が4台以上出た', 1, () => S.flags.jp4 ? 1 : 0],
  ['odo', '🌐', '世界ラリー選手権', '10連で8か国以上の車が出た', 1, () => S.flags.ctry8 ? 1 : 0],
  // ガレージ
  ['garage', '🏠', 'ガレージ開設', '10車種を集めた', 10, A => A.owned],
  ['garage', '🚗', 'マイガレージ', '50車種を集めた', 50, A => A.owned],
  ['garage', '🏢', '小さな販売店', '100車種を集めた', 100, A => A.owned],
  ['garage', '🎪', 'モーターショー', '500車種を集めた', 500, A => A.owned],
  ['garage', '🏛️', '自動車博物館', '1,000車種を集めた', 1000, A => A.owned],
  ['garage', '👑', '伝説のコレクター', '5,000車種を集めた', 5000, A => A.owned],
  ['garage', '🌌', '全車種制覇', '収録されている全車種を集めた', () => IDX.length, A => A.owned],
  ['garage', '♻️', 'お気に入りの1台', '同じ車を3枚引いた', 3, A => A.maxDup],
  ['garage', '🔥', '熱狂的ファン', '同じ車を10枚引いた', 10, A => A.maxDup],
  // 駆動・エンジン
  ['mech', '⚙️', '駆動方式マスター', 'FF・FR・MR・RR・4WDをすべて集めた', 5, A => A.drives],
  ['mech', '🔺', 'ロータリーの鼓動', 'ロータリーエンジンの車を引いた', 1, A => T(A, 'r')],
  ['mech', '🎻', '12気筒の咆哮', 'V12・W12などの多気筒車を引いた', 1, A => T(A, '2') + T(A, 'W')],
  ['mech', '🥊', 'ボクサーサウンド', '水平対向エンジンの車を3台集めた', 3, A => T(A, 'b')],
  ['mech', '🧵', 'シルキーシックス', '直列6気筒の車を5台集めた', 5, A => T(A, '6')],
  ['mech', '🐎', 'V8の鼓動', 'V8エンジンの車を5台集めた', 5, A => T(A, '8')],
  ['mech', '🌀', '過給機マニア', 'ターボ車を10台集めた', 10, A => T(A, 't')],
  ['mech', '🦶', '三ペダル派', 'MTが選べる車を30台集めた', 30, A => T(A, 'm')],
  ['mech', '⚡', '電動化の波', 'EVを3台集めた', 3, A => T(A, 'e')],
  ['mech', '🚛', 'トルクの塊', 'ディーゼル車を5台集めた', 5, A => T(A, 'd')],
  ['mech', '🌱', 'ハイブリッド世代', 'ハイブリッド車を3台集めた', 3, A => T(A, 'h')],
  // ボディ・カテゴリー
  ['body', '🍙', '軽の底力', '軽自動車を10台集めた', 10, A => T(A, 'k')],
  ['body', '🌬️', '風になれ', 'オープンカーを10台集めた', 10, A => T(A, 'o')],
  ['body', '💑', '二人だけの世界', '2シーターを5台集めた', 5, A => T(A, 'w')],
  ['body', '⛰️', 'どこへでも行ける', 'SUVを10台集めた', 10, A => T(A, 'u')],
  ['body', '👨‍👩‍👧', 'ファミリーカー', 'ミニバンを5台集めた', 5, A => T(A, 'v')],
  ['body', '🦄', 'スーパーカー世代', 'スーパーカーを3台集めた', 3, A => T(A, 'X')],
  // パワー
  ['power', '🤝', '自主規制280馬力', '最高出力280PSの国産車を3台集めた', 3, A => A.jp280],
  ['power', '👹', 'モンスターマシン', '500PS以上の車を3台集めた', 3, A => A.ps500],
  ['power', '🚀', 'ハイパーカー', '1,000PS以上の車を引いた', 1, A => A.ps1000],
  // 国と時代
  ['world', '🇯🇵', '国産魂', '日本車を30台集めた', 30, A => A.country['日本'] || 0],
  ['world', '🇩🇪', 'アウトバーン', 'ドイツ車を15台集めた', 15, A => A.country['ドイツ'] || 0],
  ['world', '🇺🇸', 'ルート66', 'アメリカ車を15台集めた', 15, A => A.country['アメリカ'] || 0],
  ['world', '🇬🇧', 'ブリティッシュ・スピリット', 'イギリス車を15台集めた', 15, A => A.country['イギリス'] || 0],
  ['world', '🇮🇹', 'イタリアの情熱', 'イタリア車を15台集めた', 15, A => A.country['イタリア'] || 0],
  ['world', '🇫🇷', 'フレンチ・エスプリ', 'フランス車を15台集めた', 15, A => A.country['フランス'] || 0],
  ['world', '🗺️', '世界一周', '15か国の車を集めた', 15, A => A.countries],
  ['world', '🕰️', '自動車の黎明期', '1920年より前の車を3台集めた', 3, A => A.pre1920],
  ['world', '⏳', 'タイムマシン', '10の年代の車を集めた', 10, A => A.decades.size],
  // 名車
  ['legend', '🏷️', '通称で呼んで', '愛称のある車を5台集めた', 5, A => A.nick],
  ['legend', '🌟', '名車との出会い', '名車を引いた', 1, A => A.legendCars],
  ['legend', '💎', '希少車ハンター', '希少車を5台集めた', 5, A => A.rareCars],
  ['legend', '🏔️', '国産スポーツの記憶', '下の名車シリーズを3種類集めた', 3, A => A.legends],
  ['legend', '🏆', '伝説の証人', '名車シリーズをすべて集めた', () => (ACHV_DATA.jdm || []).length || 12, A => A.legends],
  // マイカー
  ['mycar', '🤝', '相棒登録', 'マイカーを登録した', 1, () => S.myCar ? 1 : 0],
  ['mycar', '💘', '運命の再会', 'ガチャで愛車を引き当てた', 1, () => (S.myCar && S.myCar.hitAt > 0) || S.flags.myHit ? 1 : 0],
  ['mycar', '✨', '奇跡の再会', '登録から500回以内で愛車を引き当てた', 1, () => (S.myCar && S.myCar.hitAt > 0 && S.myCar.hitAt <= 500) || S.flags.myHitFast ? 1 : 0],
].map(([g, icon, t, d, target, val], i) => ({ id: g + ':' + t, g, icon, t, d, target, val }));
const ACH_GROUPS = { odo: '走行距離', garage: 'ガレージ', mech: 'エンジンと駆動', body: 'ボディとカテゴリー', power: 'パワー', world: '国と時代', legend: '名車', mycar: 'マイカー' };
const tgt = a => typeof a.target === 'function' ? a.target() : a.target;

let popQueue = [], popping = false;
function checkAchievements() {
  if (S.myCar?.hitAt > 0) { S.flags.myHit = true; if (S.myCar.hitAt <= 500) S.flags.myHitFast = true; }
  const A = aggregate(); const now = Date.now(); const fresh = [];
  for (const a of ACH) if (!S.ach[a.id] && a.val(A) >= tgt(a)) { S.ach[a.id] = now; fresh.push(a); }
  if (fresh.length) { save(); popQueue.push(...fresh); $('#achvDot').hidden = false; runPops(); }
}
async function runPops() {
  if (popping) return; popping = true;
  let first = true;
  while (popQueue.length) {
    const a = popQueue.shift(); const p = $('#achvPop');
    p.innerHTML = `<span class="medal">${a.icon}</span><div><small>ACHIEVEMENT UNLOCKED</small><b>${esc(a.t)}</b></div>`;
    p.hidden = false; p.style.animation = 'none'; void p.offsetWidth; p.style.animation = '';
    if (first) sfx('achieve'); first = false;
    await sleep(popQueue.length >= 2 ? 1300 : 2300); p.hidden = true; await sleep(120);
  }
  popping = false;
}
function renderAchievements() {
  const A = aggregate(); const total = ACH.length; const got = ACH.filter(a => S.ach[a.id]).length;
  $('#achvCount').textContent = got; $('#achvTotal').textContent = total; $('#achvBar').style.width = (got / total * 100).toFixed(1) + '%';
  let html = '';
  for (const [g, label] of Object.entries(ACH_GROUPS)) {
    const list = ACH.filter(a => a.g === g); if (!list.length) continue;
    html += `<p class="achv-group">${esc(label)}</p><div class="achv-grid">` + list.map(a => {
      const t = tgt(a), v = Math.min(t, a.val(A)), done = !!S.ach[a.id];
      return `<div class="achv${done ? ' got' : ''}"><span class="medal">${a.icon}</span><div><b>${esc(a.t)}</b><p>${esc(a.d)}</p>
        <div class="ap"><div class="bar"><i style="width:${(done ? 100 : v / t * 100).toFixed(1)}%"></i></div><small>${done ? new Date(S.ach[a.id]).toLocaleDateString('ja-JP') : `${fmt(v)} / ${fmt(t)}`}</small></div></div></div>`;
    }).join('') + '</div>';
    if (g === 'legend' && ACHV_DATA.jdm?.length) {
      html += `<div class="panel" style="margin-top:8px"><p style="margin-bottom:6px">名車シリーズ（どの世代でも1台でOK）</p><div class="tags">` +
        ACHV_DATA.jdm.map(([name], gi) => `<span class="tag" style="${A.legendSet.has(gi) ? 'color:#2a1d00;background:var(--gold);border-color:var(--gold);font-weight:800' : ''}">${A.legendSet.has(gi) ? '✓ ' : ''}${esc(name)}</span>`).join('') + '</div></div>';
    }
  }
  $('#achvList').innerHTML = html;
  $('#achvDot').hidden = true;
}

// =====================================================================
// detail
// =====================================================================
const SRC_LABEL = { ja: '日本語版Wikipedia', en: '英語版Wikipedia', wd: 'Wikidata' };
const srcNote = w => w && w !== 'ja' ? `<span class="src">（${SRC_LABEL[w] || w}より）</span>` : '';
async function openDetail(id) {
  const o = BYID.get(id); if (!o) return;
  const owned = isOwned(id);
  const body = $('#modalBody');
  body.innerHTML = '<p style="padding:40px;text-align:center;color:var(--sub)">読み込み中…</p>';
  $('#modal').hidden = false; sfx('panel');
  const d = await detail(id);
  body.innerHTML = owned ? detailHTML(o, d) : lockedHTML(o, d);
  animateGauges(body);
  bindDetail(o, d);
}
function rowsOf(d) {
  const R = [];
  const add = (k, v, w) => { if (v && String(v).trim()) R.push(`<div class="r"><div class="k">${esc(k)}</div><div class="v">${esc(v)}${srcNote(w)}</div></div>`); };
  add('販売期間', d.period || yearsText(d.y));
  add('型式', d.sub && d.sub !== d.g ? d.sub : '');
  add('ボディ', d.body);
  add('エンジン', d.engine);
  add('モーター', d.motor);
  add('最高出力', d.power, d.powerSrc);
  add('最大トルク', d.torque);
  const dt = d.driveText || '';
  const dtExtra = /[぀-ヿ一-鿿]/.test(dt) && !/^(前輪駆動|後輪駆動|四輪駆動|FF|FR|4WD|[ /・、])+$/.test(dt) ? `（${dt}）` : '';
  add('駆動方式', d.drive?.length ? d.drive.join(' / ') + dtExtra : dt);
  add('変速機', d.trans);
  if (d.pwr) add('パワーウェイトレシオ', `${d.pwr} kg/PS（車両重量÷最高出力）`);
  add('車両重量', d.weight, d.weightSrc);
  const dims = d.dims || [];
  if (dims[0] || dims[1] || dims[2]) add('全長×全幅×全高', [dims[0], dims[1], dims[2]].map(x => x || '—').join(' × '));
  add('ホイールベース', dims[3]);
  add('乗車定員', d.seats);
  if (d.prod) add(d.prod[0], d.prod[1], d.prodSrc);
  if (d.pn) add('総生産台数', `${fmt(d.pn)}台`, 'wd');
  if (d.nick?.length) add('愛称・通称', d.nick.join(' / '));
  add('別名・兄弟車', d.aka);
  add('デザイン', d.designer);
  add('開発責任者', d.chief);
  add('プラットフォーム', d.platform);
  add('製造国・工場', d.madeIn);
  add('燃費', d.fuel);
  add('新車価格', d.price);
  for (const [k, v] of d.other || []) add(k, v);
  add('先代', d.prev);
  add('後継', d.next);
  return R.join('');
}
function creditHTML(img) {
  if (!img) return '';
  const who = img.a || '撮影者・作者の情報はリンク先';
  return `<p class="credit">写真：${img.d ? `<a href="${esc(img.d)}" target="_blank" rel="noopener">${esc(who)}</a>` : esc(who)}${img.l ? ` / ${esc(img.l)}` : ''}（Wikimedia Commons）</p>`;
}
function sourcesHTML(d) {
  const links = (d.src || []).map(s => {
    if (s.w === 'wd') return `<a href="https://www.wikidata.org/wiki/${encodeURIComponent(s.t)}" target="_blank" rel="noopener">Wikidata：${esc(s.t)}</a>`;
    const host = s.w === 'ja' ? 'ja' : 'en';
    return `<a href="https://${host}.wikipedia.org/wiki/${encodeURIComponent(s.t.replace(/ /g, '_'))}" target="_blank" rel="noopener">${SRC_LABEL[s.w]}「${esc(s.t)}」</a>`;
  });
  if (d.q && !(d.src || []).some(s => s.w === 'wd')) links.push(`<a href="https://www.wikidata.org/wiki/${encodeURIComponent(d.q)}" target="_blank" rel="noopener">Wikidata：${esc(d.q)}</a>`);
  return links.join('');
}
function detailHTML(o, d) {
  if (!d) return '<p style="padding:40px">データを読み込めませんでした。</p>';
  const own = S.own[o.id]; const isMine = S.myCar?.id === o.id; const plate = plateCode(o, d);
  return `<div class="detail">
    <div class="photo">${photoHTML(d.img?.t || o.t, o.n)}</div>
    ${creditHTML(d.img)}
    <div class="head">
      <div class="maker-row"><div class="meta" style="margin:0">${esc([o.mk, o.c].filter(Boolean).join(' ・ '))}</div>${plate ? `<span class="plate">${esc(plate)}</span>` : ''}</div>
      <h2 id="mTitle">${esc(d.n || o.n)}</h2>
      ${o.g ? `<div class="gen">${esc(o.g)}</div>` : ''}
      <div class="meta">${esc(yearsText(d.y))}${d.ne && d.ne !== d.n ? ` ・ ${esc(d.ne)}` : ''}</div>
      <div class="meta">${own ? `${own[0]}枚持っている・${new Date(own[1]).toLocaleDateString('ja-JP')}に初めて入手` : ''}</div>
    </div>
    ${d.nick?.length ? `<div class="nick">${d.nick.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
    <div class="specbox" style="margin-top:12px">${gaugesHTML(o, d)}${driveSVG(d.drive)}</div>
    ${d.tags?.length ? `<div class="tags">${d.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}
    <div class="specs">${rowsOf(d) || '<div class="r"><div class="k">諸元</div><div class="v missing">まだ詳しい情報がありません。知っていたら「情報を送る」から教えてください。</div></div>'}</div>
    ${shopHTML(o, d)}
    <p class="section-t">出典</p>
    <div class="sources">${sourcesHTML(d)}</div>
    <div class="actions">
      <button class="btn ghost" data-act="share">シェアする</button>
      <button class="btn ghost" data-act="report">情報を送る・間違いを報告</button>
      <button class="btn ${isMine ? 'ghost' : 'primary'} wide" data-act="mycar">${isMine ? 'マイカーに登録済み' : 'これを自分の愛車に登録'}</button>
    </div>
  </div>`;
}
function lockedHTML(o, d) {
  const isMine = S.myCar?.id === o.id;
  return `<div class="detail locked">
    <div class="photo">${photoHTML(o.t, o.n)}</div>
    <div class="head"><h2 id="mTitle">${esc(o.n)}</h2>${o.g ? `<div class="gen">${esc(o.g)}</div>` : ''}
      <div class="meta">${esc([o.mk, o.c, yearsText(d?.y || [o.y])].filter(Boolean).join(' ・ '))}</div></div>
    <div class="locked-note">この車はちゃんと入っています。ガチャで引くと、写真と詳しい諸元が見られるようになります。</div>
    ${tradeHTML(o, isMine)}
    <div class="actions">
      <button class="btn ${isMine ? 'ghost' : 'primary'} wide" data-act="mycar">${isMine ? 'マイカーに登録済み' : 'これを自分の愛車に登録'}</button>
      <button class="btn ghost wide" data-act="report">この車の情報を送る</button>
    </div>
  </div>`;
}
// ---------------------------------------------------------------------
// points: 1 per pull (a duplicate gives 2), traded for a car you choose
// ---------------------------------------------------------------------
const tradeCost = o => o.sp ? 600 : 300;
function tradeHTML(o, isMine) {
  const cost = tradeCost(o), have = S.pts || 0;
  if (isMine) return `<div class="trade"><div class="trade-t">ポイント交換</div><p>愛車はポイントでは交換できません。ガチャで引き当てよう！</p></div>`;
  return `<div class="trade"><div class="trade-t">ポイント交換 <small>持っているポイント：<b>${fmt(have)}pt</b></small></div>
    <p>ガチャ1回で1pt、かぶったら2pt。たまったポイントで、好きな車と交換できます${o.sp ? '（名車・希少車は600pt）' : ''}。</p>
    <button class="btn ${have >= cost ? 'primary' : 'ghost'} wide" data-act="trade" ${have >= cost ? '' : 'disabled'}>${have >= cost ? `${fmt(cost)}ptで交換する` : `${fmt(cost)}ptで交換できます（あと${fmt(cost - have)}pt）`}</button></div>`;
}
function tradeFor(o) {
  const cost = tradeCost(o);
  if (S.own[o.id] || (S.pts || 0) < cost || S.myCar?.id === o.id) return;
  S.pts -= cost; S.own[o.id] = [1, Date.now()]; S.order.push(o.id);
  (S.traded ||= []).push(o.id);
  if (o.mk) OWN_MK.add(o.mk); if (o.c) OWN_C.add(o.c);
  save(); refreshCluster(); sfx('newcar'); celebrate(60);
  toast(`「${o.n}」と交換しました`);
  checkAchievements(); openDetail(o.id);
}
function bindDetail(o, d) {
  $$('[data-act]', $('#modalBody')).forEach(b => b.addEventListener('click', () => {
    const a = b.dataset.act; sfx('menu');
    if (a === 'share') shareCardImage(o, d, S.myCar?.id === o.id && S.myCar.hitAt > 0 ? { o, hit: true } : null);
    if (a === 'report') report(o);
    if (a === 'mycar') registerMyCar(o);
    if (a === 'trade') tradeFor(o);
  }));
}
function closeModal() { $('#modal').hidden = true; }
$('#modalClose').addEventListener('click', closeModal);
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModal(); $('#dialog').hidden = true; } });

// =====================================================================
// share / report / dialog
// =====================================================================
async function share(text) {
  const url = siteAddr();
  const tag = CFG.hashtag ? ` #${CFG.hashtag}` : '';
  if (navigator.share) { try { await navigator.share(url ? { text: text + tag, url } : { text: text + tag }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const x = `https://x.com/intent/post?text=${encodeURIComponent(text + tag)}${url ? '&url=' + encodeURIComponent(url) : ''}`;
  dialog(`<h2 style="font-size:16px;margin-bottom:10px">シェアする</h2><p style="font-size:13px;color:var(--sub);white-space:pre-line">${esc(text + tag)}</p>
    <div class="btn-row"><a class="btn primary" href="${esc(x)}" target="_blank" rel="noopener">Xでポスト</a><button class="btn ghost" id="copyShare">文章をコピー</button><button class="btn ghost" data-close>閉じる</button></div>`);
  $('#copyShare')?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(`${text}${tag}${url ? ' ' + url : ''}`); toast('コピーしました'); } catch (e) { toast('コピーできませんでした'); } });
}
// ---------------------------------------------------------------------
// share image: the card as a picture (photo credit included, as the photo licences ask)
// ---------------------------------------------------------------------
const FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic","Meiryo",sans-serif';
function thumbBig(t) {
  if (!t) return '';
  const p = t.slice(2), base = p.split('/').pop();
  if (t.startsWith('S:') || (t.startsWith('U:') && /\.(jpe?g|png|webp)$/i.test(base))) return `https://thumb.wikimedia.org/wikipedia/commons/thumb/${p}/960px-${base}`;
  return thumb(t);
}
function loadImg(src, ms = 7000) {
  return new Promise((res, rej) => {
    const im = new Image(); im.crossOrigin = 'anonymous'; im.referrerPolicy = 'no-referrer';
    const t = setTimeout(() => rej(new Error('timeout')), ms);
    im.onload = () => { clearTimeout(t); res(im); }; im.onerror = () => { clearTimeout(t); rej(new Error('load')); };
    im.src = src;
  });
}
function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function fitLines(g, text, maxW, maxLines) {
  const out = []; let line = '';
  for (const ch of String(text)) {
    if (g.measureText(line + ch).width > maxW && line) { out.push(line); line = ch; if (out.length === maxLines) break; }
    else line += ch;
  }
  if (out.length < maxLines && line) out.push(line);
  if (out.length === maxLines && out.join('').length < String(text).length) out[maxLines - 1] = out[maxLines - 1].slice(0, -1) + '…';
  return out;
}
// the address to show and share: config.js siteUrl, else this page when it is a normal web address
function siteAddr() {
  if (CFG.siteUrl) return CFG.siteUrl;
  return /^https?:$/.test(location.protocol) && !/localhost|claudeusercontent|\.frame\./.test(location.host) ? location.href.split('#')[0].split('?')[0].replace(/index\.html$/, '') : '';
}
function shareLine(o, r) {
  const name = `${o.n}${o.g ? ' ' + o.g : ''}`;
  if (r?.hit && S.myCar?.hitAt > 0) return `愛車ガチャで、愛車の「${name}」を${fmt(S.myCar.hitAt)}回目で引き当てた！`;
  return `愛車ガチャで「${name}」を引いた！`;
}
async function drawShareCard(o, d, r, withPhoto) {
  const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'); g.textBaseline = 'top';
  const lv = r ? levelOf(r) : (/2$/.test(o.sp || '') ? 2 : o.sp ? 1 : 0), mine = r?.hit;
  const accent = mine ? '#ff5fa2' : lv ? '#ffc23d' : '#ff6a3d';
  const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#171b28'); bg.addColorStop(1, '#07080c'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.save(); g.globalAlpha = .045; g.strokeStyle = '#fff'; g.lineWidth = 2; for (let x = -H; x < W; x += 18) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + H, H); g.stroke(); } g.restore();
  // header
  g.fillStyle = accent; g.beginPath(); g.arc(88, 86, 26, 0, Math.PI * 2); g.lineWidth = 6; g.strokeStyle = accent; g.stroke();
  g.beginPath(); g.moveTo(88, 86); g.lineTo(104, 70); g.stroke();
  g.fillStyle = '#fff'; g.font = `900 50px ${FONT}`; g.fillText('愛車ガチャ', 132, 58);
  g.fillStyle = '#9aa0b4'; g.font = `700 26px ${FONT}`; g.textAlign = 'right'; g.fillText(`世界の${fmt(IDX.length)}車種から1台`, W - 56, 74); g.textAlign = 'left';
  // photo
  const px = 48, py = 150, pw = W - 96, ph = 600;
  g.save(); rr(g, px, py, pw, ph, 28); g.clip(); g.fillStyle = '#0b0c10'; g.fillRect(px, py, pw, ph);
  let photoOk = false;
  if (withPhoto && (d?.img?.t || o.t)) {
    const src = d?.img?.t || o.t; let im = null;
    try { im = await loadImg(thumbBig(src)); } catch (e) { try { im = await loadImg(thumb(src)); } catch (e2) {} }
    if (im) { const s = Math.max(pw / im.width, ph / im.height), w = im.width * s, h = im.height * s; g.drawImage(im, px + (pw - w) / 2, py + (ph - h) / 2, w, h); photoOk = true; }
  }
  if (!photoOk) { g.fillStyle = '#3a4058'; g.font = `800 34px ${FONT}`; g.textAlign = 'center'; g.fillText('写真募集中', W / 2, py + ph / 2 - 20); g.textAlign = 'left'; }
  const shade = g.createLinearGradient(0, py + ph - 160, 0, py + ph); shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,0,.55)'); g.fillStyle = shade; g.fillRect(px, py + ph - 160, pw, 160);
  g.restore();
  g.save(); rr(g, px, py, pw, ph, 28); g.lineWidth = lv || mine ? 6 : 2; g.strokeStyle = lv || mine ? accent : '#2a2f42'; if (lv || mine) { g.shadowColor = accent; g.shadowBlur = 30; } g.stroke(); g.restore();
  // ribbons on the photo
  const tags = [];
  if (mine) tags.push(['愛車きた！', '#ff5fa2', '#fff']);
  if (o.sp) tags.push([o.sp.includes('L') && o.sp.includes('R') ? '名車・希少車' : o.sp.includes('L') ? '名車' : '希少車', '#ffc23d', '#2a1d00']);
  let tx = px + 24;
  g.font = `900 30px ${FONT}`;
  for (const [t, b, f] of tags) { const w = g.measureText(t).width + 40; g.fillStyle = b; rr(g, tx, py + ph - 70, w, 50, 25); g.fill(); g.fillStyle = f; g.fillText(t, tx + 20, py + ph - 61); tx += w + 12; }
  // text
  let y = py + ph + 34;
  g.fillStyle = accent; g.font = `800 30px ${FONT}`; g.fillText([o.mk, o.c].filter(Boolean).join(' ・ '), 56, y); y += 48;
  g.fillStyle = '#fff'; g.font = `900 64px ${FONT}`;
  for (const l of fitLines(g, o.n, W - 112, 2)) { g.fillText(l, 56, y); y += 76; }
  if (o.g) { g.fillStyle = '#ff9a55'; g.font = `800 34px ${FONT}`; for (const l of fitLines(g, o.g, W - 112, 1)) { g.fillText(l, 56, y); y += 48; } }
  const info = [yearsText(d?.y || [o.y]), plateCode(o, d)].filter(Boolean).join('　');
  if (info) { g.fillStyle = '#9aa0b4'; g.font = `700 28px ${FONT}`; g.fillText(info, 56, y + 4); y += 46; }
  const specs = [];
  const ps = d?.ps || o.ps; if (ps) specs.push(`${fmt(ps)}PS`);
  if (d?.wn?.[0]) specs.push(`${fmt(d.wn[0])}kg`);
  if (d?.drive?.length) specs.push(d.drive.join('・'));
  if (d?.pn && /R/.test(o.sp || '')) specs.push(`総生産${fmt(d.pn)}台`);
  let sx = 56; g.font = `800 28px ${FONT}`;
  for (const t of specs) { const w = g.measureText(t).width + 36; if (sx + w > W - 56) break; g.fillStyle = '#1f2433'; rr(g, sx, y + 10, w, 50, 12); g.fill(); g.fillStyle = '#e8eaf2'; g.fillText(t, sx + 18, y + 20); sx += w + 12; }
  if (specs.length) y += 64;
  const tagChips = (d?.tags || []).filter(t => !['FF', 'FR', 'MR', 'RR', '4WD'].includes(t)).slice(0, 5);
  sx = 56; g.font = `700 25px ${FONT}`;
  for (const t of tagChips) { const w = g.measureText(t).width + 32; if (sx + w > W - 56 || y > H - 230) break; g.strokeStyle = '#3a4058'; g.lineWidth = 2; rr(g, sx, y + 10, w, 44, 22); g.stroke(); g.fillStyle = '#b8bdd0'; g.fillText(t, sx + 16, y + 19); sx += w + 10; }
  // footer
  g.fillStyle = '#2a2f42'; g.fillRect(56, H - 150, W - 112, 2);
  g.fillStyle = '#fff'; g.font = `800 30px ${FONT}`;
  g.fillText(mine && S.myCar?.hitAt > 0 ? `${fmt(S.myCar.hitAt)}回目で引き当てた！` : `ガレージ ${fmt(ownedCount())} / ${fmt(IDX.length)}台`, 56, H - 128);
  g.fillStyle = accent; g.textAlign = 'right'; g.fillText(CFG.hashtag ? '#' + CFG.hashtag : '', W - 56, H - 128); g.textAlign = 'left';
  g.fillStyle = '#7d8399'; g.font = `600 22px ${FONT}`;
  g.fillText(siteAddr().replace(/^https?:\/\//, '').replace(/\/$/, '').slice(0, 60), 56, H - 82);
  if (photoOk && d?.img) { const c = `Photo: ${d.img.a || 'Wikimedia Commons'}${d.img.l ? ' / ' + d.img.l : ''} (Wikimedia Commons)`; for (const l of fitLines(g, c, W - 112, 1)) g.fillText(l, 56, H - 50); }
  return await new Promise((res, rej) => { try { cv.toBlob(b => b ? res(b) : rej(new Error('blob')), 'image/png'); } catch (e) { rej(e); } });
}
async function shareCardImage(o, d, r) {
  sfx('menu'); toast('シェア用の画像を作っています…', 1500);
  if (!d) d = await detail(o.id);
  let blob = null;
  try { blob = await drawShareCard(o, d, r, true); } catch (e) { blob = null; }      // a photo that blocks reuse falls back to a card without it
  if (!blob) { try { blob = await drawShareCard(o, d, r, false); } catch (e) {} }
  if (!blob) { toast('画像を作れませんでした'); return; }
  $('#toast').hidden = true;
  const text = shareLine(o, r) + (CFG.hashtag ? ` #${CFG.hashtag}` : ''), url = siteAddr();
  const file = new File([blob], 'aisha-gacha.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], text: url ? `${text} ${url}` : text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const u = URL.createObjectURL(blob);
  const x = `https://x.com/intent/post?text=${encodeURIComponent(text)}${url ? '&url=' + encodeURIComponent(url) : ''}`;
  dialog(`<h2 style="font-size:16px;margin-bottom:10px">シェア用の画像</h2><img class="share-preview" src="${u}" alt="シェア用のカード画像">
    <p style="font-size:12.5px;color:var(--sub);margin-top:8px">画像を保存して、SNSに貼ってください。</p>
    <div class="btn-row"><a class="btn primary" href="${u}" download="aisha-gacha.png">画像を保存</a><a class="btn ghost" href="${esc(x)}" target="_blank" rel="noopener">Xでポスト</a><button class="btn ghost" data-close>閉じる</button></div>`);
}

// feedback: "add this car" requests and information about cars go to the form set in config.js
const KIND_LABEL = { add: '車種の追加リクエスト', info: '車の情報・間違いの報告' };   // match these to the form's choices
function feedback(kind, name = '', id = '') {
  if (CFG.feedbackUrl) {
    window.open(CFG.feedbackUrl.replace('{kind}', encodeURIComponent(KIND_LABEL[kind] || kind)).replace('{id}', encodeURIComponent(id)).replace('{name}', encodeURIComponent(name)), '_blank', 'noopener');
    return;
  }
  dialog(`<h2 style="font-size:16px;margin-bottom:8px">${kind === 'add' ? '車種の追加をリクエスト' : '情報を送る'}</h2>
    <p style="font-size:13.5px;color:var(--sub)">受付フォームは準備中です。もうしばらくお待ちください。</p>
    <div class="btn-row"><button class="btn ghost" data-close>閉じる</button></div>`);
}
function report(o) { feedback('info', `${o.n} ${o.g || ''}`.trim(), o.id); }
function requestBox(name = '') {
  return `<div class="request-box"><p><b>探している車が見つからない？</b>載っていない車種の追加や、車の情報（自分の愛車のことなど）を送ってください。みんなの声で図鑑を増やしていきます。</p>
    <div class="btn-row"><button class="btn primary" data-req="add" data-name="${esc(name)}">車種の追加をリクエスト</button><button class="btn ghost" data-req="info" data-name="${esc(name)}">車の情報を送る</button></div></div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-req]'); if (!b) return;
  sfx('menu'); feedback(b.dataset.req, b.dataset.name || '');
});
// ---------------------------------------------------------------------
// first-visit tour: an arrow points at each button, tap to go to the next one
// ---------------------------------------------------------------------
function tourSteps() {
  return [
    { t: '愛車ガチャへようこそ！', b: `世界の${fmt(IDX.length)}車種から、自分の愛車が出るまで回そう。画面をタップすると次の説明に進みます。` },
    { el: '#pull1', t: '1回ガチャ', b: 'ENGINE STARTを押すとエンジンがかかって、ガレージから1台出てきます。' },
    { el: '#pull10', t: '10連ガチャ', b: 'LAUNCH CONTROLで10台まとめて。スタートシグナルからローンチします。' },
    { el: '#stage', t: 'ここで演出', b: 'エンジン音は車の種類で変わります。金色に光ったら名車・希少車、ピンクなら愛車。演出中はここをタップするとスキップできます。' },
    { el: '#btnFast', t: '演出を短くするボタン', b: 'サクサク回したいときはここ。もう一度押すとフルの演出に戻ります。' },
    { el: '#btnSound', t: '音を消すボタン', b: '音を出したくないときはここ。iPhoneはマナーモードだと鳴りません。' },
    { el: '.filters', t: '絞り込み', b: 'メーカーや国を選ぶと、その中からだけ出ます。愛車を狙うときに使えます。' },
    { el: '.tabs [data-view=search]', t: '検索・車種の追加リクエスト', b: '全車種を検索できます。載っていない車種の追加や、車の情報（自分の愛車のことなど）もここから送れます。' },
    { el: '.tabs [data-view=mycar]', t: 'まずは愛車を登録しよう', b: '愛車を登録すると、引き当てるまでの回数を数えます。出たときの演出も特別です。', last: true },
  ];
}
let TOUR = null;
function startTour() {
  switchView('gacha'); window.scrollTo({ top: 0 });
  endTour(true);
  const el = document.createElement('div'); el.id = 'tour'; el.className = 'tour';
  el.innerHTML = '<div class="tour-hole none"></div><div class="tour-arrow" hidden></div><div class="tour-bubble"></div>';
  document.body.appendChild(el);
  TOUR = { el, i: 0, steps: tourSteps() };
  el.addEventListener('click', e => {
    if (e.target.closest('.tour-skip')) { sfx('menu'); endTour(); return; }
    if (e.target.closest('.tour-mycar')) { sfx('menu'); endTour(); switchView('mycar'); setTimeout(() => $('#myq')?.focus(), 80); return; }
    audioUnlock(); sfx('menu');
    if (TOUR.steps[TOUR.i].last) { endTour(); return; }
    TOUR.i++; showTourStep();
  });
  addEventListener('resize', placeTour); addEventListener('scroll', placeTour, { passive: true });
  showTourStep();
}
function endTour(silent) {
  if (!TOUR) return;
  TOUR.el.remove(); TOUR = null;
  removeEventListener('resize', placeTour); removeEventListener('scroll', placeTour);
  if (!silent) { S.flags.tutored = true; save(); }
}
function showTourStep() {
  const st = TOUR.steps[TOUR.i], n = TOUR.steps.length;
  const target = st.el ? $(st.el) : null;
  if (target && !target.closest('.top, .tabs')) target.scrollIntoView({ block: 'center', behavior: 'auto' });
  $('.tour-bubble', TOUR.el).innerHTML = `<small>${TOUR.i + 1} / ${n}</small><b>${esc(st.t)}</b><p>${esc(st.b)}</p>
    <div class="tour-btns">${st.last
      ? '<button class="tour-skip">あとで</button><button class="tour-next tour-mycar">愛車を登録する</button>'
      : '<button class="tour-skip">スキップ</button><button class="tour-next">次へ</button>'}</div>`;
  placeTour();
}
function placeTour() {
  if (!TOUR) return;
  const st = TOUR.steps[TOUR.i], target = st.el ? $(st.el) : null;
  const hole = $('.tour-hole', TOUR.el), arrow = $('.tour-arrow', TOUR.el), bub = $('.tour-bubble', TOUR.el);
  const bw = bub.offsetWidth, bh = bub.offsetHeight, W = innerWidth, H = innerHeight;
  if (!target) {
    hole.className = 'tour-hole none'; Object.assign(hole.style, { left: W / 2 + 'px', top: H / 2 + 'px', width: '0px', height: '0px' });
    arrow.hidden = true;
    Object.assign(bub.style, { left: (W - bw) / 2 + 'px', top: Math.max(12, (H - bh) / 2) + 'px' });
    return;
  }
  const r = target.getBoundingClientRect(), pad = 6;
  hole.className = 'tour-hole';
  Object.assign(hole.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
  const cx = r.left + r.width / 2, gap = 44;
  const below = H - r.bottom, above = r.top;
  let top, dir;
  if (below >= bh + gap + 8) { top = r.bottom + gap; dir = 'up'; }
  else if (above >= bh + gap + 8) { top = r.top - gap - bh; dir = 'down'; }
  else { top = Math.min(H - bh - 12, Math.max(12, r.top + 12)); dir = ''; }
  const left = Math.min(W - bw - 12, Math.max(12, cx - bw / 2));
  Object.assign(bub.style, { left: left + 'px', top: top + 'px' });
  arrow.hidden = !dir;
  if (dir) {
    arrow.className = 'tour-arrow ' + dir; arrow.textContent = dir === 'up' ? '▲' : '▼';
    Object.assign(arrow.style, { left: Math.min(W - 20, Math.max(20, cx)) + 'px', top: (dir === 'up' ? r.bottom + 8 : r.top - 40) + 'px' });
  }
}
function dialog(html) {
  const dg = $('#dialog'); $('#dialogBody').innerHTML = html; dg.hidden = false;
  $$('[data-close]', dg).forEach(b => b.addEventListener('click', () => dg.hidden = true));
}
$('#dialog').addEventListener('click', e => { if (e.target.id === 'dialog') $('#dialog').hidden = true; });

// =====================================================================
// my car
// =====================================================================
function registerMyCar(o) {
  const cur = S.myCar;
  const doIt = () => {
    S.myCar = { id: o.id, grade: '', since: S.pulls, hitAt: isOwned(o.id) ? 0 : null, at: Date.now() };
    save(); closeModal(); $('#dialog').hidden = true; renderMyCar(); renderMyCarStrip(); switchView('mycar');
    sfx('horn'); toast('マイカーに登録しました'); checkAchievements();
  };
  if (cur && cur.id !== o.id) {
    const c = BYID.get(cur.id);
    dialog(`<h2 style="font-size:16px;margin-bottom:8px">マイカーを変更しますか？</h2><p style="font-size:13.5px;color:var(--sub)">今のマイカー「${esc(c?.n || '')}」の記録はリセットされます。</p>
      <div class="btn-row"><button class="btn primary" id="confirmMy">変更する</button><button class="btn ghost" data-close>やめる</button></div>`);
    $('#confirmMy').addEventListener('click', doIt);
  } else if (!cur) doIt();
}
function renderMyCarStrip() {
  const el = $('#mycarStrip');
  if (!S.myCar) { el.hidden = true; return; }
  const o = BYID.get(S.myCar.id); if (!o) { el.hidden = true; return; }
  const since = S.pulls - S.myCar.since; el.hidden = false;
  const outOfPool = (filterMaker && filterMaker !== o.mk) || (filterCountry && (filterCountry === 'その他' ? META.topCountries.includes(o.c) : filterCountry !== o.c));
  el.innerHTML = S.myCar.hitAt != null
    ? `<span>♥</span><div>愛車「<b>${esc(o.n)}</b>」は<b>${S.myCar.hitAt === 0 ? '登録前に入手済み' : fmt(S.myCar.hitAt) + '回目'}</b>で引き当てました！</div>`
    : `<span>♥</span><div>愛車「<b>${esc(o.n)}</b>」を探して <b>${fmt(since)}</b>回目${outOfPool ? '（今の絞り込みでは出ません）' : ''}</div>`;
}
function renderMyCar() {
  const P = $('#mycarPanel');
  if (!S.myCar || !BYID.get(S.myCar.id)) {
    P.innerHTML = `<div class="panel"><h2>マイカーを登録しよう</h2>
      <p>自分の車（世代まで）を登録すると、ガチャで引き当てるまでの回数を数えます。引けたら記念にシェアしよう。</p>
      <label class="field"><span>車名・型式・愛称で探す</span><input id="myq" type="search" placeholder="例：シビック タイプR、FK8、ハスラー"></label>
      <div class="list" id="mylist" style="margin-top:10px"></div></div>`;
    const q = $('#myq');
    q.addEventListener('input', () => {
      renderList($('#mylist'), searchIdx(q.value, 40), id => openDetail(id));
      if (q.value.trim()) $('#mylist').insertAdjacentHTML('beforeend', requestBox(q.value.trim()));
    });
    return;
  }
  const o = BYID.get(S.myCar.id); const since = S.pulls - S.myCar.since; const hit = S.myCar.hitAt != null;
  P.innerHTML = `<div class="panel"><p>あなたの愛車</p><h2 style="font-size:20px;margin-top:2px">${esc(o.n)}</h2>${o.g ? `<p style="color:var(--accent2);font-weight:800">${esc(o.g)}</p>` : ''}
      <label class="field"><span>グレード（任意・自分用のメモ）</span><input id="myGrade" value="${esc(S.myCar.grade || '')}" placeholder="例：タイプR、Xターボ"></label></div>
    <div class="panel" style="text-align:center">
      ${hit ? `<p>引き当てるまでにかかった回数</p><div class="big-num">${S.myCar.hitAt === 0 ? '登録前に入手済み' : fmt(S.myCar.hitAt) + '回'}</div>`
            : `<p>登録してから回した回数</p><div class="big-num">${fmt(since)}回</div><p style="margin-top:6px">${fmt(IDX.length)}車種の中から、まだ探しています。メーカーや国で絞ると出やすくなります。</p>`}
      <div class="btn-row" style="justify-content:center"><button class="btn primary" id="myShare">${hit ? '記録をシェア' : '今の回数をシェア'}</button><button class="btn ghost" id="myOpen">カードを見る</button><button class="btn ghost" id="myChange">変更する</button></div>
    </div>`;
  $('#myGrade').addEventListener('change', e => { S.myCar.grade = e.target.value.trim().slice(0, 40); save(); toast('保存しました'); });
  $('#myOpen').addEventListener('click', () => openDetail(o.id));
  $('#myChange').addEventListener('click', () => { S.myCar = null; save(); renderMyCar(); renderMyCarStrip(); });
  $('#myShare').addEventListener('click', () => {
    const name = `${o.n}${o.g ? ' ' + o.g : ''}${S.myCar.grade ? '（' + S.myCar.grade + '）' : ''}`;
    if (hit && S.myCar.hitAt > 0) shareCardImage(o, null, { o, hit: true });
    else share(`愛車ガチャで愛車の「${name}」を探して${fmt(since)}回…まだ出ない！`);
  });
}

// =====================================================================
// search / dex
// =====================================================================
function searchIdx(q, limit = 60) {
  const terms = String(q).trim().split(/\s+/).map(norm).filter(Boolean);
  if (!terms.length) return [];
  const out = [];
  for (const o of IDX) if (terms.every(t => o.s.includes(t))) out.push([(norm(o.n).startsWith(terms[0]) ? 0 : 1) + (o.g ? 0 : .5), o]);
  out.sort((a, b) => a[0] - b[0] || (b[1].y || 0) - (a[1].y || 0));
  return out.slice(0, limit).map(x => x[1]);
}
function renderList(el, arr, onClick) {
  el.innerHTML = arr.map(o => { const got = isOwned(o.id);
    return `<button class="row${got ? '' : ' locked'}" data-id="${esc(o.id)}"><div class="th">${o.t ? `<img src="${esc(thumb(o.t))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</div>
      <div class="tx"><b>${esc(o.n)}</b><small>${esc([o.g, o.mk, o.y ? o.y + '年〜' : ''].filter(Boolean).join(' ・ '))}</small></div><span class="st ${got ? 'got' : 'no'}">${got ? '入手済み' : '未入手'}</span></button>`; }).join('');
  $$('.row', el).forEach(b => b.addEventListener('click', () => onClick(b.dataset.id)));
}
function setupSearch() {
  const inp = $('#searchInput'); let t;
  inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => {
    const res = searchIdx(inp.value, 80);
    $('#searchNote').textContent = inp.value.trim() ? `${res.length >= 80 ? '80件以上' : res.length + '件'}見つかりました` : '入っている全車種から探せます。まだ引いていない車は詳細が見えません。';
    renderList($('#searchList'), res, id => openDetail(id));
    $('#searchList').insertAdjacentHTML('beforeend', requestBox(inp.value.trim()));
  }, 150); });
  $('#searchList').innerHTML = requestBox();
}
let dexShown = 60;
let dexMakersAll = false;
function renderMakerProgress() {
  const own = {}; for (const id of S.order) { const o = BYID.get(id); if (o?.mk) own[o.mk] = (own[o.mk] || 0) + 1; }
  const tot = new Map(META.makers);
  const rows = Object.entries(own).map(([m, c]) => [m, c, Math.max(c, tot.get(m) || c)]).sort((a, b) => b[1] - a[1] || b[2] - a[2]);   // the makers you have most of first
  const box = $('#dexMakers');
  if (!rows.length) { box.hidden = true; return; }
  box.hidden = false;
  const pctText = p => p >= 100 ? '100%' : p >= 10 ? p.toFixed(0) + '%' : p.toFixed(1) + '%';
  box.innerHTML = `<div class="mk-head"><b>メーカー別の達成率</b><small>${rows.length}メーカーの車を持っています</small></div>`
    + (dexMakersAll ? rows : rows.slice(0, 8)).map(([m, c, t]) => {
      const p = c / t * 100;
      return `<button class="mk-row${p >= 100 ? ' done' : ''}" data-mk="${esc(m)}"><span class="mk-n">${p >= 100 ? '👑 ' : ''}${esc(m)}</span><span class="mk-c">${fmt(c)} / ${fmt(t)}</span><span class="mk-p">${pctText(p)}</span><span class="mk-b"><i style="width:${Math.max(1.5, Math.min(100, p)).toFixed(1)}%"></i></span></button>`;
    }).join('')
    + (rows.length > 8 ? `<button class="load-more" id="mkMore">${dexMakersAll ? 'たたむ' : `すべて見る（${rows.length}メーカー）`}</button>` : '');
  $$('.mk-row', box).forEach(b => b.addEventListener('click', () => { sfx('menu'); $('#dexMaker').value = b.dataset.mk; dexShown = 60; renderDex(); $('#dexGrid').scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
  $('#mkMore')?.addEventListener('click', () => { sfx('menu'); dexMakersAll = !dexMakersAll; renderMakerProgress(); });
}
function renderDex() {
  $('#dexOwned').textContent = fmt(ownedCount()); $('#dexTotal').textContent = fmt(IDX.length);
  const pc = ownedCount() / IDX.length * 100; $('#dexPct').textContent = pc >= 10 ? pc.toFixed(1) : pc.toFixed(2);
  renderMakerProgress();
  $('#dexBar').style.width = (ownedCount() / IDX.length * 100).toFixed(2) + '%';
  const sel = $('#dexMaker'); const om = {};
  for (const id of S.order) { const o = BYID.get(id); if (o) om[o.mk || '不明'] = (om[o.mk || '不明'] || 0) + 1; }
  const cur = sel.value;
  sel.innerHTML = '<option value="">すべて</option>' + Object.entries(om).sort((a, b) => b[1] - a[1]).map(([m, c]) => `<option value="${esc(m)}">${esc(m)}（${c}）</option>`).join('');
  sel.value = cur;
  let list = S.order.map(id => BYID.get(id)).filter(Boolean);
  if (sel.value) list = list.filter(o => (o.mk || '不明') === sel.value);
  const sort = $('#dexSort').value;
  if (sort === 'recent') list.reverse();
  if (sort === 'year') list.sort((a, b) => (a.y || 9999) - (b.y || 9999));
  if (sort === 'maker') list.sort((a, b) => (a.mk || '').localeCompare(b.mk || '', 'ja') || (a.y || 0) - (b.y || 0));
  if (sort === 'count') list.sort((a, b) => S.own[b.id][0] - S.own[a.id][0]);
  if (sort === 'ps') list.sort((a, b) => (b.ps || 0) - (a.ps || 0));
  $('#dexEmpty').hidden = list.length > 0;
  const g = $('#dexGrid');
  g.innerHTML = list.slice(0, dexShown).map(o => `<button class="mini" data-id="${esc(o.id)}">${S.own[o.id][0] > 1 ? `<span class="badge dup">×${S.own[o.id][0]}</span>` : ''}
      <div class="photo">${photoHTML(o.t, o.n)}</div><div class="t"><small>${esc(o.mk || '')}${o.ps ? ' ・ ' + o.ps + 'PS' : ''}</small><b>${esc(o.n)}</b>${o.g ? `<i>${esc(o.g)}</i>` : ''}</div></button>`).join('')
    + (list.length > dexShown ? `<button class="load-more" id="dexMore">もっと見る（残り${fmt(list.length - dexShown)}台）</button>` : '');
  $$('.mini', g).forEach(b => b.addEventListener('click', () => openDetail(b.dataset.id)));
  $('#dexMore')?.addEventListener('click', () => { dexShown += 60; renderDex(); });
}
$('#dexSort').addEventListener('change', () => { dexShown = 60; renderDex(); });
$('#dexMaker').addEventListener('change', () => { dexShown = 60; renderDex(); });

// =====================================================================
// views / settings / boot
// =====================================================================
function switchView(v) {
  $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
  $$('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  if (v === 'dex') renderDex();
  if (v === 'achv') renderAchievements();
  if (v === 'mycar') renderMyCar();
  window.scrollTo({ top: 0 });
}
$$('.tabs button').forEach(b => b.addEventListener('click', () => { audioUnlock(); sfx('menu'); switchView(b.dataset.view); }));
function renderSettings() {
  $('#soundIco').textContent = S.settings.sound ? '🔊' : '🔇'; $('#soundLabel').textContent = S.settings.sound ? '音あり' : '音なし';
  $('#btnSound').setAttribute('aria-pressed', String(S.settings.sound));
  $('#fastLabel').textContent = S.settings.fast ? '演出短め' : '演出フル';
  $('#btnFast').setAttribute('aria-pressed', String(S.settings.fast));
}
$('#btnSound').addEventListener('click', () => { S.settings.sound = !S.settings.sound; save(); renderSettings(); audioUnlock(); sfx('menu'); });
$('#btnFast').addEventListener('click', () => { S.settings.fast = !S.settings.fast; save(); renderSettings(); audioUnlock(); sfx('menu'); toast(S.settings.fast ? '演出を短くしました' : '演出をフルにしました'); });
$('#stage').addEventListener('click', e => { if (pulling && !e.target.closest('.mini')) skipNow(); });
$('#skipBtn').addEventListener('click', e => { e.stopPropagation(); skipNow(); });
['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, audioUnlock, { passive: true }));

(async function boot() {
  buildTacho(); renderSettings(); audioInit();
  try { await loadData(); }
  catch (e) { $('#shutter').innerHTML = '<span>データを読み込めませんでした。通信状況を確認して、ページを再読み込みしてください。</span>'; return; }
  $('#totalCount').textContent = fmt(IDX.length);
  $('#buildInfo').textContent = `収録 ${fmt(IDX.length)}車種 ・ データ更新 ${META.built}`;
  const pb = $('.pull-buttons');
  if (pb && !$('#pullHint')) pb.insertAdjacentHTML('afterend', '<p id="pullHint" class="pull-hint">エンジン音で車の種類がわかる ・ <b class="g">金色</b>＝名車・希少車 ・ <b class="m">ピンク</b>＝愛車 ・ <button id="howTo" class="howto">使い方</button></p>');
  $('#howTo')?.addEventListener('click', () => { audioUnlock(); sfx('menu'); startTour(); });
  if (CFG.testMyCarFirst) $('h1')?.insertAdjacentHTML('beforeend', ' <small class="test-badge">テスト版</small>');
  setupFilters(); rebuildPool(); setupSearch(); refreshCluster(); renderMyCarStrip();
  $('#pull1').addEventListener('click', () => pull(1));
  $('#pull10').addEventListener('click', () => pull(10));
  selfTest();
  checkAchievements();
  if (!S.flags.tutored) startTour();
})();
})();
