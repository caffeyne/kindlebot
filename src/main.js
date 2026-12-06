import * as THREE from 'three';
import Globe from 'globe.gl';
import { FlatMap } from './flatmap.js';
import { EVENTS as CURATED, CATEGORIES } from './events.js';
import { STORIES } from './stories.js';
import { FAMOUS_PEOPLE } from './people.js';
import { PATTERNS } from './patterns.js';
import { MEDIA } from './media.js';

const MIN_YEAR = -3200;
const MAX_YEAR = 2026;
const isNarrow = () => window.innerWidth <= 760;
const MAX_LABELS = isNarrow() ? 14 : 40; // 地球儀上に名前を出す最大数（重要度の高いものから、重ならないものだけ）
const MAX_LIST = 300; // 一覧に出す最大数

// ── 状態 ──
const state = {
  year: 1600,
  window: 25, // 表示する年の幅（±）
  speed: 5,
  playing: false,
  selected: null,
  hiddenCats: new Set(),
  query: '',
  person: null, // 人物モード: { q, n, d, b, x, ev: [出来事] }
  story: null, // ストーリーモード: { s: ストーリー, i: いまのステップ番号 }
  pattern: null, // パターンモード: { p: パターン, i: 選んでいる実例の番号 }
};

// つながりの種類（relations.json のキー）
const REL_TYPES = [
  { key: 'c', label: '原因', color: '#ff8a65' },
  { key: 'e', label: '結果・影響', color: '#66bb6a' },
  { key: 'p', label: 'これを含む大きな出来事', color: '#4fc3f7' },
  { key: 's', label: 'この中の出来事', color: '#4fc3f7' },
  { key: 'b', label: '前の出来事', color: '#ce93d8' },
  { key: 'a', label: '次の出来事', color: '#ce93d8' },
];
const MAX_REL_SHOWN = 12; // 1種類あたりカードに出す最大数

// ── データ ──
// 手作業でまとめた出来事（重要度を最大にする）と、Wikidata/Wikipedia から集めた出来事をまとめる
let EVENTS = [];
let byQ = new Map(); // Wikidata ID → 出来事
let RELATIONS = {}; // Wikidata ID → { c: [...], e: [...], ... }
let PEOPLE = []; // 人物
let peopleByEvent = new Map(); // 出来事 → [人物]
let FAMOUS = []; // 手作業でまとめた有名人物（PEOPLE にも含まれる）
let PODCASTS = {}; // "年|題名" → [エピソード]

function normalizeCurated(e) {
  return {
    year: e.year, endYear: e.endYear ?? null, approx: !!e.approx, title: e.title, desc: e.desc,
    lat: e.lat, lng: e.lng, cat: e.cat, imp: 1000, wiki: null, rough: false, curated: true,
  };
}
function normalizeWiki(e) {
  return {
    year: e.y, endYear: e.e ?? null, approx: !!e.a, title: e.t, desc: e.d || '',
    lat: e.la, lng: e.ln, cat: e.c, imp: e.i, wiki: e.w || e.t, rough: !!e.r, curated: false, q: e.q,
  };
}

// 同じ出来事が両方にあるときは手作業の方を残し、Wikipedia へのリンクだけ借りる
function mergeEvents(curated, wiki) {
  const norm = (s) => s.replace(/[\s・（）()「」『』]/g, '');
  const result = [...curated];
  for (const w of wiki) {
    const dup = curated.find(
      (c) => Math.abs(c.year - w.year) <= 2 && (norm(c.title).includes(norm(w.title)) || norm(w.title).includes(norm(c.title))),
    );
    if (dup) {
      if (!dup.wiki) dup.wiki = w.wiki;
      if (!dup.q) dup.q = w.q; // つながり・人物のデータを使えるようにする
      continue;
    }
    result.push(w);
  }
  result.forEach((e, i) => { e.id = i; });
  return result;
}

// ── 年の表示 ──
function formatYear(y) {
  return y < 0 ? `紀元前${-y}年` : `${y}年`;
}
function formatCentury(y) {
  return y < 0 ? `紀元前${Math.ceil(-y / 100)}世紀` : `${Math.ceil(y / 100)}世紀`;
}
function formatEventYear(e) {
  let s = formatYear(e.year) + (e.approx ? '頃' : '');
  if (e.endYear != null) s += `〜${formatYear(e.endYear)}`;
  return s;
}
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function hexToRgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

// その年に対してイベントがどれだけ離れているか（年数）
function yearDistance(e, y) {
  const end = e.endYear ?? e.year;
  if (y >= e.year && y <= end) return 0;
  return y < e.year ? e.year - y : y - end;
}

function activeEvents() {
  return EVENTS.filter(
    (e) => !state.hiddenCats.has(e.cat) && yearDistance(e, state.year) <= state.window,
  );
}

// ── 地球儀・地図 ──
// 点・ラベル・波紋の見た目は、地球儀と平らな地図で共通
const look = {
  pointRadius: (e) => (state.selected === e ? 0.6 : (related.has(e) ? 0.4 : 0.14 + 0.3 * Math.min(1, Math.log10(e.imp) / Math.log10(300)))),
  pointColor: (e) => {
    if (state.selected === e) return '#ffffff';
    if (related.has(e) || state.person) return CATEGORIES[e.cat].color;
    const d = yearDistance(e, state.year);
    const dim = state.story || state.pattern ? 0.35 : 1; // ストーリー・パターン中は背景の出来事を薄くする
    return hexToRgba(CATEGORIES[e.cat].color, dim * (1 - 0.7 * (d / Math.max(1, state.window))));
  },
  pointLabel: (e) => `<div class="tip"><div class="tip-year">${escapeHtml(formatEventYear(e))}</div>${escapeHtml(e.title)}</div>`,
  onPointClick: (e) => select(e, { fly: false }),
  htmlElement: (d) => (d.num != null ? numMarkerFor(d) : d.g ? countryMarkerFor(d) : markerFor(d)),
  ringColor: () => (t) => `rgba(255, 202, 40, ${1 - t})`,
};

// 平らな地図（最初はこちら）
const flatEl = document.getElementById('flatmap');
const flat = new FlatMap(flatEl, { ...look, imageUrl: `${import.meta.env.BASE_URL}img/earth-blue-marble.jpg` });

// 地球儀（重いので、使うときに初めて作る）
const globeEl = document.getElementById('globe');
let globe = null;
function makeGlobe() {
  globe = new Globe(globeEl)
    .globeImageUrl(`${import.meta.env.BASE_URL}img/earth-blue-marble.jpg`)
    .bumpImageUrl(`${import.meta.env.BASE_URL}img/earth-topology.png`)
    .backgroundImageUrl(`${import.meta.env.BASE_URL}img/night-sky.png`)
    .showAtmosphere(true)
    .atmosphereColor('#7ec8ff')
    .atmosphereAltitude(0.18)
    // 点（WebGLで描くので数千件でも軽い）
    .pointLat('lat')
    .pointLng('lng')
    .pointAltitude(0.004)
    .pointRadius(look.pointRadius)
    .pointColor(look.pointColor)
    .pointResolution(8)
    .pointsTransitionDuration(0)
    .pointLabel(look.pointLabel)
    .onPointClick(look.onPointClick)
    // 名前ラベル（HTML）
    .htmlLat('lat')
    .htmlLng('lng')
    .htmlAltitude(0.01)
    .htmlTransitionDuration(0)
    .htmlElement(look.htmlElement)
    // つながりの線
    .arcColor('color')
    .arcStroke(0.5)
    .arcDashLength(0.5)
    .arcDashGap(0.15)
    .arcDashAnimateTime(2500)
    .arcsTransitionDuration(0)
    .arcLabel('label')
    // 選んだ出来事の波紋
    .ringLat('lat')
    .ringLng('lng')
    .ringColor(look.ringColor)
    .ringMaxRadius(4)
    .ringPropagationSpeed(2)
    .ringRepeatPeriod(900);
  globe.onGlobeReady(attachBorderMesh);
  globe.controls().addEventListener('change', onViewChange);
  return globe;
}
// いま表示しているほう（地図 or 地球儀）
let view = flat;

// ── 国境 ──
function hslFor(key, alpha) {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return `hsla(${h % 360}, 70%, 60%, ${alpha})`;
}
const borders = { on: true, years: [], cache: new Map(), mapYear: null, feats: [] };

// 国境は1枚の透明な画像（正距円筒図法）に描いて、地球の表面より少し上に重ねる。
// 国ごとに立体を作るより、ずっと軽い（スマホでも動く）。
const borderCanvas = document.createElement('canvas');
borderCanvas.width = isNarrow() ? 2048 : 4096;
borderCanvas.height = borderCanvas.width / 2;
const borderTexture = new THREE.CanvasTexture(borderCanvas);
borderTexture.colorSpace = THREE.SRGBColorSpace;
borderTexture.anisotropy = 4;
const borderMesh = new THREE.Mesh(
  new THREE.SphereGeometry(1, 96, 48),
  new THREE.MeshBasicMaterial({ map: borderTexture, transparent: true, depthWrite: false }),
);
// 地球本体と同じ向き・大きさにそろえる（地球が用意できてから）
function attachBorderMesh() {
  if (!globe || borderMesh.parent) return;
  let earth = null;
  globe.scene().traverse((o) => { if (!earth && o.isMesh && o.material === globe.globeMaterial()) earth = o; });
  if (!earth) return;
  borderMesh.geometry = earth.geometry;
  borderMesh.scale.setScalar(1.002);
  earth.add(borderMesh);
}
function drawBorders(feats) {
  const W = borderCanvas.width;
  const H = borderCanvas.height;
  const ctx = borderCanvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const path = (f) => {
    ctx.beginPath();
    const polys = f.g.type === 'Polygon' ? [f.g.coordinates] : f.g.coordinates;
    for (const poly of polys) {
      for (const ring of poly) {
        ring.forEach(([lng, lat], i) => {
          const x = ((lng + 180) / 360) * W;
          const y = ((90 - lat) / 180) * H;
          if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        ctx.closePath();
      }
    }
  };
  for (const f of feats) {
    path(f);
    ctx.fillStyle = hslFor(f.k, 0.16);
    ctx.fill('evenodd');
  }
  ctx.lineWidth = W / 2048;
  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  for (const f of feats) {
    path(f);
    ctx.stroke();
  }
  attachBorderMesh();
  flat.setBorders(feats, (f) => hslFor(f.k, 0.2));
  borderTexture.needsUpdate = true;
  borderMesh.visible = feats.length > 0;
}

// 地図上の位置から、その場所の国を探す（点が多角形の内側にあるか）
function borderAt(lat, lng) {
  const inside = (ring) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  let hit = null;
  for (const f of borders.feats) {
    const [x1, y1, x2, y2] = f.bbox;
    if (lng < x1 || lng > x2 || lat < y1 || lat > y2) continue;
    const polys = f.g.type === 'Polygon' ? [f.g.coordinates] : f.g.coordinates;
    for (const poly of polys) {
      if (inside(poly[0]) && !poly.slice(1).some(inside)) {
        if (!hit || f.area < hit.area) hit = f; // 重なっていたら小さいほう（より具体的なほう）
      }
    }
  }
  return hit;
}
// 地球儀の上で指・マウスを置いた場所の国名を出す
const borderTip = document.createElement('div');
borderTip.className = 'border-tip';
borderTip.hidden = true;
document.body.appendChild(borderTip);
function showBorderTip(clientX, clientY) {
  if (!borders.on || !borders.feats.length) { borderTip.hidden = true; return; }
  const rect = (view === flat ? flatEl : globeEl).getBoundingClientRect();
  const c = view.toGlobeCoords(clientX - rect.left, clientY - rect.top);
  const f = c && borderAt(c.lat, c.lng);
  if (!f) { borderTip.hidden = true; return; }
  borderTip.innerHTML = `<b>${escapeHtml(f.n)}</b>${f.s ? `<div class="tip-year">${escapeHtml(f.s)}の支配下</div>` : ''}<div class="tip-year">${escapeHtml(bordersNote())}</div>`;
  borderTip.style.left = `${clientX + 14}px`;
  borderTip.style.top = `${clientY + 14}px`;
  borderTip.hidden = false;
}
let tipTimer = null;
let downAt = null;
for (const mapEl of [globeEl, flatEl]) {
mapEl.addEventListener('pointermove', (ev) => {
  if (ev.pointerType !== 'mouse' || ev.buttons) { borderTip.hidden = true; return; }
  if (ev.target.closest('.marker, .step-marker') || (view === flat && flat.hover)) { borderTip.hidden = true; return; }
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => showBorderTip(ev.clientX, ev.clientY), 60);
});
mapEl.addEventListener('pointerleave', () => { clearTimeout(tipTimer); borderTip.hidden = true; });
// スマホ: 軽くタップしたら国名を数秒出す
mapEl.addEventListener('pointerdown', (ev) => { downAt = { x: ev.clientX, y: ev.clientY, t: Date.now() }; });
mapEl.addEventListener('pointerup', (ev) => {
  if (ev.pointerType === 'mouse' || !downAt) return;
  if (Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) < 8 && Date.now() - downAt.t < 400) {
    showBorderTip(ev.clientX, ev.clientY);
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => { borderTip.hidden = true; }, 2500);
  }
});
}
function bordersNote() {
  return borders.mapYear == null ? '' : `国境：${formatYear(borders.mapYear)}ごろの地図（おおよそ）`;
}
// いまの年に一番近い（それ以前の）地図を選ぶ
function borderYearFor(y) {
  let best = borders.years[0];
  for (const m of borders.years) if (m <= y) best = m;
  return best;
}
// 国名を置く場所（いちばん大きな輪の重心）と大きさを前もって計算する
function prepBorders(feats) {
  for (const f of feats) {
    const polys = f.g.type === 'Polygon' ? [f.g.coordinates] : f.g.coordinates;
    let best = null;
    let total = 0;
    for (const poly of polys) {
      const ring = poly[0];
      let a = 0, cx = 0, cy = 0;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const cr = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
        a += cr; cx += (ring[j][0] + ring[i][0]) * cr; cy += (ring[j][1] + ring[i][1]) * cr;
      }
      a /= 2;
      const area = Math.abs(a) * Math.cos(toRad(ring[0][1]));
      total += area;
      if (a && (!best || area > best.area)) best = { area, lng: cx / (6 * a), lat: cy / (6 * a) };
    }
    f.area = total;
    let x1 = 180, y1 = 90, x2 = -180, y2 = -90;
    for (const poly of polys) for (const [x, y] of poly[0]) {
      if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
    }
    f.bbox = [x1, y1, x2, y2];
    f.lat = best ? best.lat : 0;
    f.lng = best ? best.lng : 0;
  }
  return feats.sort((a, b) => b.area - a.area);
}
let borderReq = 0;
async function updateBorders() {
  const note = document.getElementById('borders-note');
  if (!borders.on || !borders.years.length) {
    borders.feats = [];
    drawBorders([]);
    note.textContent = '';
    return;
  }
  const y = borderYearFor(state.year);
  if (y === borders.mapYear) return;
  const req = ++borderReq;
  if (!borders.cache.has(y)) {
    borders.cache.set(y, fetch(`${import.meta.env.BASE_URL}data/borders/${y}.json`).then((r) => r.json()).then(prepBorders));
  }
  let feats;
  try { feats = await borders.cache.get(y); } catch { borders.cache.delete(y); return; }
  if (req !== borderReq) return; // もっと新しい年に動いていたら捨てる
  borders.mapYear = y;
  borders.feats = feats;
  drawBorders(feats);
  note.textContent = bordersNote();
  updateView();
}
document.getElementById('borders-toggle').addEventListener('click', (ev) => {
  borders.on = !borders.on;
  borders.mapYear = null;
  ev.currentTarget.classList.toggle('on', borders.on);
  updateBorders();
  updateView();
});

// 国名のラベル（出来事の名前と重ならない、大きな国から順に）
const countryCache = new Map();
function countryMarkerFor(f) {
  let wrap = countryCache.get(f);
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'marker-anchor';
    const el = document.createElement('div');
    el.className = 'country-label';
    el.textContent = f.n;
    wrap.appendChild(el);
    countryCache.set(f, wrap);
  }
  return wrap;
}

// 縦長の画面では、地球儀が横にはみ出さないように少し遠くから見る
function zoomK() {
  const h = window.innerHeight - (isNarrow() ? timelineH() : 0);
  return Math.max(1, Math.min(1.8, (h / window.innerWidth) * 0.75));
}
// スマホで下からのシートが出ているときは、目的地がシートに隠れないよう視点を少し南にずらす
// （目的地が画面の上寄りに来る）
function sheetLat(lat) { return isNarrow() ? Math.max(-85, lat - 22) : lat; }
function timelineH() { return document.getElementById('timeline').offsetHeight; }

view.pointOfView({ lat: 35, lng: 100, altitude: 2.2 * zoomK() });

// スマホでは、下の年代バーに隠れないよう地球儀をその上の空間に収める
function resize() {
  const tl = timelineH();
  document.documentElement.style.setProperty('--tl', `${tl}px`);
  view.width(window.innerWidth).height(window.innerHeight - (isNarrow() ? tl : 0));
}
window.addEventListener('resize', resize);
resize();

// ラベル（HTML要素）は使い回す
const markerCache = new Map();
function markerFor(e) {
  if (markerCache.has(e.id)) return markerCache.get(e.id);
  // 外側の要素は大きさ0にして、その位置（＝地点）のすぐ右にラベルが出るようにする
  const wrap = document.createElement('div');
  wrap.className = 'marker-anchor';
  const el = document.createElement('div');
  el.className = 'marker';
  el.textContent = e.title;
  el.style.borderLeftColor = CATEGORIES[e.cat].color;
  el.addEventListener('click', (ev) => {
    ev.stopPropagation();
    select(e, { fly: false });
  });
  wrap.appendChild(el);
  markerCache.set(e.id, wrap);
  return wrap;
}

// 番号つきの印（ストーリーのステップ・パターンの実例）
// d = { key, num, title, current, onClick, lat, lng }
const numCache = new Map();
function numMarkerFor(d) {
  let wrap = numCache.get(d.key);
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'marker-anchor';
    const el = document.createElement('div');
    el.className = 'step-marker';
    el.innerHTML = '<span class="step-num"></span><span class="step-title"></span>';
    el.querySelector('.step-num').textContent = String(d.num);
    el.querySelector('.step-title').textContent = d.title;
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      wrap.onPick?.();
    });
    wrap.appendChild(el);
    numCache.set(d.key, wrap);
  }
  wrap.onPick = d.onClick;
  wrap.firstChild.classList.toggle('current', !!d.current);
  return wrap;
}

// ── 視点から見えているか ──
const toRad = (d) => (d * Math.PI) / 180;
function angularDistance(lat1, lng1, lat2, lng2) {
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lng2 - lng1) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}
function inViewFilter() {
  if (view === flat) return flat.inViewFilter();
  const pov = view.pointOfView();
  // カメラの高さ（地球半径に対する比）から、見えている範囲（地平線までの角度）を計算
  const horizon = Math.acos(1 / (1 + pov.altitude)) * 0.95;
  return (e) => angularDistance(pov.lat, pov.lng, e.lat, e.lng) < horizon;
}

// ── 描画の更新 ──
const yearInput = document.getElementById('year');
const yearLabel = document.getElementById('year-label');
const centuryLabel = document.getElementById('century-label');
const listEl = document.getElementById('list');
const countEl = document.getElementById('count');

let active = [];
let related = new Map(); // 選んだ出来事とつながっている出来事 → つながりの種類

function relatedOf(e) {
  const out = new Map();
  const rel = e && e.q ? RELATIONS[e.q] : null;
  if (!rel) return out;
  for (const t of REL_TYPES) {
    for (const q of rel[t.key] || []) {
      const o = byQ.get(q);
      if (o && o !== e && !out.has(o)) out.set(o, t);
    }
  }
  return out;
}

function updatePoints() {
  active = state.person ? state.person.ev.filter((e) => !state.hiddenCats.has(e.cat)) : activeEvents();
  related = state.person ? new Map() : relatedOf(state.selected);
  // 範囲外でも、つながっている出来事と選択中の出来事は表示する（選択中は一番上に描く）
  const base = active.filter((e) => e !== state.selected && !related.has(e));
  const pts = [...base, ...related.keys()];
  if (state.selected) pts.push(state.selected);
  view.pointsData(pts);

  // 線: 人物モードでは年代順に結ぶ。通常は選んだ出来事からつながっている出来事へ
  let arcs = [];
  if (state.person) {
    const ev = state.person.ev;
    for (let i = 1; i < ev.length; i++) {
      arcs.push({ startLat: ev[i - 1].lat, startLng: ev[i - 1].lng, endLat: ev[i].lat, endLng: ev[i].lng, color: ['#ffca28', '#ffca28'], label: `${escapeHtml(ev[i - 1].title)} → ${escapeHtml(ev[i].title)}` });
    }
  } else if (state.pattern && !state.selected) {
    // パターン: 実例を年代順に結ぶ
    const cs = state.pattern.p.cases;
    for (let k = 1; k < cs.length; k++) {
      arcs.push({ startLat: cs[k - 1].lat, startLng: cs[k - 1].lng, endLat: cs[k].lat, endLng: cs[k].lng, color: ['rgba(129,212,250,0.5)', 'rgba(129,212,250,0.9)'], label: `${escapeHtml(cs[k - 1].title)} → ${escapeHtml(cs[k].title)}` });
    }
  } else if (state.story && !state.selected) {
    // ストーリー: ここまでたどってきた道筋
    const { s: st, i } = state.story;
    for (let k = 1; k <= i; k++) {
      const a = st.steps[k - 1];
      const b = st.steps[k];
      arcs.push({ startLat: a.lat, startLng: a.lng, endLat: b.lat, endLng: b.lng, color: ['rgba(255,202,40,0.25)', k === i ? '#ffca28' : 'rgba(255,202,40,0.6)'], label: `${escapeHtml(a.title)} → ${escapeHtml(b.title)}` });
    }
  } else if (state.selected) {
    const sel = state.selected;
    arcs = [...related].slice(0, 40).map(([o, t]) => ({
      startLat: sel.lat, startLng: sel.lng, endLat: o.lat, endLng: o.lng,
      color: [hexToRgba(t.color, 0.35), t.color],
      label: `${t.label}: ${escapeHtml(o.title)}`,
    }));
  }
  view.arcsData(arcs);

  const rings = [];
  if (state.selected) rings.push(state.selected);
  if (state.story) rings.push(state.story.s.steps[state.story.i]);
  if (state.pattern) rings.push(state.pattern.p.cases[state.pattern.i]);
  view.ringsData(rings);
}

// 見えている側の出来事（ラベルと一覧）を更新
function updateView() {
  const inView = inViewFilter();
  const visible = active.filter(inView);

  if (state.story && !state.selected) {
    // ストーリー中は、ここまでのステップの印だけを出す（ほかのラベルは出さない）
    const { s: st, i } = state.story;
    view.htmlElementsData(st.steps.slice(0, i + 1).map((step, k) => ({
      key: `story-${st.id}-${k}`, num: k + 1, title: step.title, current: k === i, lat: step.lat, lng: step.lng,
      onClick: () => { state.story.i = k; showStep(); },
    })));
    return;
  }
  if (state.pattern && !state.selected) {
    const { p: pt, i } = state.pattern;
    view.htmlElementsData(pt.cases.map((c, k) => ({
      key: `pattern-${pt.id}-${k}`, num: k + 1, title: `${formatYear(c.year)} ${c.title}`, current: k === i, lat: c.lat, lng: c.lng,
      onClick: () => showCase(k),
    })));
    return;
  }

  // ラベル: 選択中 → つながり → 重要度の高い順に、画面上で重ならないものだけ MAX_LABELS 件まで
  const candidates = [
    ...(state.selected ? [state.selected] : []),
    ...[...related.keys()].filter(inView).sort((a, b) => b.imp - a.imp),
    ...[...visible].sort((a, b) => b.imp - a.imp),
  ];
  const labeled = [];
  const boxes = [];
  for (const e of candidates) {
    if (labeled.length >= MAX_LABELS) break;
    if (labeled.includes(e) || !inView(e)) continue;
    const { x, y } = view.getScreenCoords(e.lat, e.lng, 0.01);
    const box = { x1: x, x2: x + 18 + e.title.length * 12, y1: y - 11, y2: y + 11 };
    if (boxes.some((b) => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1)) continue;
    boxes.push(box);
    labeled.push(e);
  }
  // 空いた場所に国名を入れる
  const countries = [];
  if (borders.on && !state.selected) {
    const maxC = isNarrow() ? 5 : 12;
    for (const f of borders.feats) {
      if (countries.length >= maxC || f.area < 2) break;
      if (!inView(f) || /^[A-Za-z]/.test(f.n) && f.area < 60) continue; // 訳のない小さな地域は省く
      const { x, y } = view.getScreenCoords(f.lat, f.lng, 0.01);
      const w = f.n.length * 12 + 8;
      const box = { x1: x - w / 2, x2: x + w / 2, y1: y - 10, y2: y + 10 };
      if (boxes.some((b) => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1)) continue;
      boxes.push(box);
      countries.push(f);
    }
  }
  view.htmlElementsData([...labeled, ...countries]);
  for (const e of labeled) {
    const el = markerFor(e).firstChild;
    el.classList.toggle('selected', state.selected === e);
    el.classList.toggle('related', related.has(e));
    const fade = state.person || related.has(e) ? 0 : 0.6 * (yearDistance(e, state.year) / Math.max(1, state.window));
    el.style.opacity = String(1 - fade);
  }

  if (state.query) return; // 検索中は一覧を検索結果のままにする
  if (state.person) {
    const p = state.person;
    countEl.textContent = `人物: ${p.n}${lifeSpan(p)}　出来事 ${p.ev.length}件${p.d ? `\n${p.d}` : ''}`;
    renderList(p.ev, 'この人物の出来事はありません。');
    return;
  }
  visible.sort((a, b) => a.year - b.year || b.imp - a.imp);
  countEl.textContent = `${formatYear(state.year - state.window)} 〜 ${formatYear(state.year + state.window)}　${visible.length}件（地球全体 ${active.length}件）`;
  renderList(visible, 'この範囲・この視点には出来事がありません。年を動かすか、地図を動かしてみてください。');
}

function lifeSpan(p) {
  if (p.b == null && p.x == null) return '';
  return `（${p.b != null ? formatYear(p.b).replace('年', '') : '?'}〜${p.x != null ? formatYear(p.x).replace('年', '') : ''}）`;
}

function renderList(events, emptyText, people = []) {
  listEl.replaceChildren();
  for (const p of people.slice(0, 20)) {
    const li = document.createElement('li');
    li.className = 'person-row';
    li.innerHTML = '<span class="person-badge">人物</span><div><div class="ev-year"></div><div class="ev-title"></div></div>';
    li.querySelector('.ev-year').textContent = `${lifeSpan(p).replace(/[（）]/g, '')}　出来事 ${p.ev.length}件`;
    li.querySelector('.ev-title').textContent = p.n;
    li.addEventListener('click', () => enterPerson(p));
    listEl.appendChild(li);
  }
  if (events.length === 0 && people.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = emptyText;
    listEl.appendChild(li);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const e of events.slice(0, MAX_LIST)) {
    const li = document.createElement('li');
    if (state.selected === e) li.classList.add('selected');
    li.innerHTML = `<span class="dot" style="background:${CATEGORIES[e.cat].color}"></span><div><div class="ev-year"></div><div class="ev-title"></div></div>`;
    li.querySelector('.ev-year').textContent = formatEventYear(e);
    li.querySelector('.ev-title').textContent = e.title;
    li.addEventListener('click', () => goTo(e));
    frag.appendChild(li);
  }
  if (events.length > MAX_LIST) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = `ほか ${events.length - MAX_LIST} 件（地図を拡大するか、範囲をせばめると絞り込めます）`;
    frag.appendChild(li);
  }
  listEl.appendChild(frag);
}

function update() {
  yearInput.value = String(state.year);
  yearLabel.textContent = formatYear(state.year);
  centuryLabel.textContent = formatCentury(state.year);
  updatePoints();
  updateView();
  updateBorders();
}

// 地球儀を回したときはラベルと一覧だけ更新（間引く）
let viewTimer = null;
function onViewChange() {
  if (viewTimer) return;
  viewTimer = setTimeout(() => {
    viewTimer = null;
    updateView();
  }, 120);
}
flat.controls().addEventListener('change', onViewChange);

// ── 地図 ⇔ 地球儀 の切り替え ──
const viewToggle = document.getElementById('view-toggle');
function setViewMode(mode) {
  const next = mode === 'globe' ? (globe || makeGlobe()) : flat;
  if (next !== view) {
    const pov = view.pointOfView();
    view.htmlElementsData([]).pointsData([]).arcsData([]).ringsData([]);
    view.pauseAnimation();
    next.resumeAnimation();
    view = next;
    resize();
    view.pointOfView(pov);
  }
  globeEl.hidden = view !== globe;
  flatEl.hidden = view !== flat;
  document.body.classList.toggle('flat-mode', view === flat);
  viewToggle.textContent = view === flat ? '地球儀で見る' : '地図で見る';
  store.set('hg-view', view === flat ? 'map' : 'globe');
  updatePoints();
  updateView();
}
viewToggle.addEventListener('click', () => setViewMode(view === flat ? 'globe' : 'map'));

// ── 年の操作 ──
function setYear(y) {
  y = Math.round(Math.max(MIN_YEAR, Math.min(MAX_YEAR, y)));
  if (y === 0) y = y >= state.year ? 1 : -1; // 西暦0年は存在しない
  state.year = y;
  update();
}

yearInput.min = String(MIN_YEAR);
yearInput.max = String(MAX_YEAR);
yearInput.addEventListener('input', () => setYear(Number(yearInput.value)));
document.querySelectorAll('[data-step]').forEach((b) =>
  b.addEventListener('click', () => setYear(state.year + Number(b.dataset.step))),
);
const windowSelect = document.getElementById('window');
windowSelect.value = String(state.window);
windowSelect.addEventListener('change', (ev) => {
  state.window = Number(ev.target.value);
  update();
});
document.getElementById('speed').addEventListener('change', (ev) => {
  state.speed = Number(ev.target.value);
});

// キーボード: ← → で1年、Shift付きで10年、スペースで再生/停止
window.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLSelectElement || ev.target instanceof HTMLInputElement && ev.target.type === 'search') return;
  if (state.pattern && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
    const n = state.pattern.p.cases.length;
    showCase((state.pattern.i + (ev.key === 'ArrowLeft' ? n - 1 : 1)) % n);
    ev.preventDefault();
    return;
  }
  if (state.story && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
    // ストーリー中は ← → でステップを移動
    document.getElementById(ev.key === 'ArrowLeft' ? 'story-prev' : 'story-next').click();
    ev.preventDefault();
    return;
  }
  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
    if (ev.target === yearInput) return; // スライダー自体のキー操作に任せる
    const step = (ev.shiftKey ? 10 : 1) * (ev.key === 'ArrowLeft' ? -1 : 1);
    setYear(state.year + step);
    ev.preventDefault();
  } else if (ev.key === ' ') {
    togglePlay();
    ev.preventDefault();
  }
});

// 目盛り
const ticksEl = document.getElementById('ticks');
for (const y of [-3000, -2000, -1000, 1, 1000, 2000]) {
  const span = document.createElement('span');
  span.style.left = `${((y - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100}%`;
  span.textContent = y < 0 ? `前${-y}` : String(y);
  ticksEl.appendChild(span);
}

// ── 再生 ──
const playBtn = document.getElementById('play');
let timer = null;
function togglePlay() {
  state.playing = !state.playing;
  playBtn.textContent = state.playing ? '❚❚' : '▶';
  if (state.playing) {
    if (state.year >= MAX_YEAR) setYear(MIN_YEAR);
    timer = setInterval(() => {
      if (state.year >= MAX_YEAR) return togglePlay();
      setYear(state.year + state.speed);
    }, 150);
  } else {
    clearInterval(timer);
  }
}
playBtn.addEventListener('click', togglePlay);

// ── 検索 ──
const searchInput = document.getElementById('search');
searchInput.addEventListener('input', () => {
  state.query = searchInput.value.trim();
  if (!state.query) {
    updateView();
    return;
  }
  const q = state.query.toLowerCase();
  const hits = EVENTS.filter((e) => !state.hiddenCats.has(e.cat) && (e.title.toLowerCase().includes(q) || e.desc.toLowerCase().includes(q)))
    .sort((a, b) => a.year - b.year);
  const peopleHits = PEOPLE.filter((p) => p.n.toLowerCase().includes(q)).sort((a, b) => b.i - a.i);
  countEl.textContent = `「${state.query}」の検索結果 ${hits.length}件（全時代）${peopleHits.length ? `・人物 ${peopleHits.length}人` : ''}`;
  renderList(hits, '見つかりませんでした。', peopleHits);
});

// ── 選択と詳細 ──
const detailEl = document.getElementById('detail');
const wikiLink = document.getElementById('detail-wiki');
function select(e, { fly }) {
  state.selected = e;
  if (e) {
    document.getElementById('detail-meta').textContent =
      `${formatEventYear(e)}・${CATEGORIES[e.cat].label}${e.rough ? '・位置はおおよそ' : ''}`;
    document.getElementById('detail-title').textContent = e.title;
    document.getElementById('detail-desc').textContent = e.desc || '（説明はまだありません）';
    wikiLink.href = e.wiki
      ? `https://ja.wikipedia.org/wiki/${encodeURIComponent(e.wiki.replace(/ /g, '_'))}`
      : `https://ja.wikipedia.org/w/index.php?search=${encodeURIComponent(e.title)}`;
    // 動画・ポッドキャストの検索リンク（題名から括弧書きを除いて「解説」を付けて探す）
    const q = e.title.replace(/[（(][^）)]*[）)]/g, '').trim();
    document.getElementById('detail-youtube').href = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${q} 解説`)}`;
    document.getElementById('detail-apple').href = `https://podcasts.apple.com/jp/search?term=${encodeURIComponent(q)}`;
    document.getElementById('detail-spotify').href = `https://open.spotify.com/search/${encodeURIComponent(q)}/episodes`;
    renderDetailExtra(e);
    detailEl.hidden = false;
    detailEl.scrollTop = 0;
    panelEl.classList.remove('open');
    if (fly) {
      const alt = Math.min(view.pointOfView().altitude, 1.8 * zoomK());
      view.pointOfView({ lat: sheetLat(e.lat), lng: e.lng, altitude: alt }, 1000);
    }
  } else {
    detailEl.hidden = true;
  }
  update();
  if (state.query) searchInput.dispatchEvent(new Event('input'));
}
document.getElementById('detail-close').addEventListener('click', () => select(null, {}));

// 範囲外の出来事を選ぶときは、その年へ移動してから選ぶ
function goTo(e) {
  if (!state.person && yearDistance(e, state.year) > state.window) state.year = e.year;
  select(e, { fly: true });
}

function chip(text, sub, onClick, color) {
  const b = document.createElement('button');
  b.className = 'chip';
  if (color) b.style.borderLeftColor = color;
  const t = document.createElement('span');
  t.textContent = text;
  b.appendChild(t);
  if (sub) {
    const s2 = document.createElement('small');
    s2.textContent = sub;
    b.appendChild(s2);
  }
  b.addEventListener('click', onClick);
  return b;
}
function section(title) {
  const sec = document.createElement('div');
  sec.className = 'detail-section';
  const h = document.createElement('h3');
  h.textContent = title;
  sec.appendChild(h);
  return sec;
}

// 詳細カードの下半分: つながり・人物・同じ頃の世界・ポッドキャスト
function renderDetailExtra(e) {
  const box = document.getElementById('detail-extra');
  box.replaceChildren();

  // つながり
  const rel = e.q ? RELATIONS[e.q] : null;
  if (rel) {
    const sec = section('つながり');
    for (const t of REL_TYPES) {
      const items = (rel[t.key] || []).map((q) => byQ.get(q)).filter((o) => o && o !== e).sort((a, b) => b.imp - a.imp);
      if (!items.length) continue;
      const row = document.createElement('div');
      row.className = 'rel-row';
      const lab = document.createElement('div');
      lab.className = 'rel-label';
      lab.style.color = t.color;
      lab.textContent = t.label;
      row.appendChild(lab);
      const wrap = document.createElement('div');
      wrap.className = 'chips';
      for (const o of items.slice(0, MAX_REL_SHOWN).sort((a, b) => a.year - b.year)) {
        wrap.appendChild(chip(o.title, formatEventYear(o), () => goTo(o), t.color));
      }
      if (items.length > MAX_REL_SHOWN) {
        const more = document.createElement('span');
        more.className = 'muted';
        more.textContent = `ほか${items.length - MAX_REL_SHOWN}件`;
        wrap.appendChild(more);
      }
      row.appendChild(wrap);
      sec.appendChild(row);
    }
    if (sec.childNodes.length > 1) box.appendChild(sec);
  }

  // 関わった人物
  const people = peopleByEvent.get(e) || [];
  if (people.length) {
    const sec = section('関わった人物');
    const wrap = document.createElement('div');
    wrap.className = 'chips';
    for (const p of people.slice(0, 10)) {
      wrap.appendChild(chip(p.n, `${p.ev.length}件の出来事`, () => enterPerson(p), '#ffca28'));
    }
    sec.appendChild(wrap);
    box.appendChild(sec);
  }

  // その頃、世界では（同じ時期に、遠く離れた場所で起きた出来事）
  const relMap = relatedOf(e);
  const meanwhile = EVENTS.filter(
    (o) => o !== e && !relMap.has(o) && yearDistance(o, e.year) <= 2 &&
      angularDistance(e.lat, e.lng, o.lat, o.lng) > 0.25,
  ).sort((a, b) => b.imp - a.imp).slice(0, 5).sort((a, b) => a.year - b.year);
  if (meanwhile.length) {
    const sec = section('その頃、世界では');
    const wrap = document.createElement('div');
    wrap.className = 'chips';
    for (const o of meanwhile) wrap.appendChild(chip(o.title, formatEventYear(o), () => goTo(o), CATEGORIES[o.cat].color));
    sec.appendChild(wrap);
    box.appendChild(sec);
  }

  // 漫画・アニメ・映画・ドラマ
  const works = worksForEvent(e);
  if (works.length) box.appendChild(worksSection(works));

  // 関連ポッドキャスト
  const eps = PODCASTS[`${e.year}|${e.title}`] || [];
  if (eps.length) {
    const sec = section('関連ポッドキャスト');
    for (const ep of eps) {
      const a = document.createElement('a');
      a.className = 'episode';
      a.href = ep.u;
      a.target = '_blank';
      a.rel = 'noopener';
      const t = document.createElement('div');
      t.textContent = ep.n;
      const m = document.createElement('small');
      m.textContent = [ep.c, ep.d, ep.m ? `${ep.m}分` : ''].filter(Boolean).join('・');
      a.append(t, m);
      sec.appendChild(a);
    }
    box.appendChild(sec);
  }
}

// ── 有名人物（手作業のデータ）を出来事に結びつける ──
const normTitle = (t) => t.replace(/[\s・（）()「」『』の]/g, '');
function buildFamous() {
  let nextId = EVENTS.length + 100000;
  return FAMOUS_PEOPLE.map((fp) => {
    const ev = fp.steps.map((st) => {
      // 同じ出来事がすでにあれば、そちらを使う（説明やつながりが見られる）
      const t = normTitle(st.title);
      const found = EVENTS.find((e) => Math.abs(e.year - st.year) <= 1 && t.length >= 3 &&
        (normTitle(e.title).includes(t) || t.includes(normTitle(e.title))) && normTitle(e.title).length >= 3);
      if (found) return found;
      return {
        id: nextId++, year: st.year, endYear: null, approx: st.approx, title: st.title, desc: st.desc,
        lat: st.lat, lng: st.lng, cat: st.cat, imp: 300, wiki: null, rough: false, curated: true, personOnly: true,
      };
    });
    const person = { n: fp.name, d: fp.desc, b: fp.born, x: fp.died, i: 100000, ev, famous: true };
    // Wikidata の同じ人物（生年が同じで名前が似ている）の出来事も合わせる
    const core = normTitle(fp.name.replace(/（.*?）/g, ''));
    const wiki = PEOPLE.find((p) => !p.mergedInto && p.b === fp.born && (normTitle(p.n).includes(core) || core.includes(normTitle(p.n))));
    if (wiki) {
      wiki.mergedInto = person;
      person.q = wiki.q;
      for (const e of wiki.ev) {
        if (!ev.includes(e)) ev.push(e);
      }
    }
    ev.sort((a, b) => a.year - b.year);
    return person;
  });
}

// 人物の一覧（ボタンから開く）
const peoplePickerEl = document.getElementById('people-picker');
document.getElementById('people-open').addEventListener('click', () => { peoplePickerEl.hidden = false; });
document.getElementById('people-picker-close').addEventListener('click', () => { peoplePickerEl.hidden = true; });
function renderPeoplePicker() {
  const box = document.getElementById('people-list');
  box.replaceChildren();
  const groups = [['日本', FAMOUS.slice(0, 12)], ['世界', [...FAMOUS.slice(12)].sort((a, b) => a.b - b.b)]];
  for (const [label, list] of groups) {
    const h = document.createElement('h3');
    h.textContent = label;
    box.appendChild(h);
    const wrap = document.createElement('div');
    wrap.className = 'people-grid';
    for (const p of list) {
      const b = document.createElement('button');
      b.className = 'story-item';
      const t = document.createElement('div');
      t.className = 'story-item-title';
      t.textContent = p.n;
      const sm = document.createElement('div');
      sm.className = 'muted';
      sm.textContent = `${lifeSpan(p).replace(/[（）]/g, '')}・出来事 ${p.ev.length}件`;
      b.append(t, sm);
      b.addEventListener('click', () => { peoplePickerEl.hidden = true; enterPerson(p); });
      wrap.appendChild(b);
    }
    box.appendChild(wrap);
  }
}

// ── 人物モード ──
const personExit = document.getElementById('person-exit');
// ── 漫画・アニメ・映画・ドラマ ──
// 手作業の作品（MEDIA）と、Wikidata で「主題」がその出来事・人物になっている作品（media.json）
let WD_MEDIA = {};
const mediaByEvent = new Map();
const mediaByPerson = new Map();
function linkMedia() {
  mediaByEvent.clear();
  mediaByPerson.clear();
  const push = (map, key, w) => {
    if (!map.has(key)) map.set(key, []);
    if (!map.get(key).includes(w)) map.get(key).push(w);
  };
  for (const w of MEDIA) {
    for (const [title, year] of w.ev) {
      for (const e of EVENTS) if (e.title === title && Math.abs(e.year - year) <= 3) push(mediaByEvent, e, w);
    }
    for (const name of w.p || []) push(mediaByPerson, name, w);
  }
}
function wikidataWorks(q) {
  return (WD_MEDIA[q] || []).map(([t, k, y, w]) => ({ t, k, y, w, wd: true }));
}
// 手作業のものを先に、同じ題名は1つだけ
function mergeWorks(...lists) {
  const seen = new Set();
  const out = [];
  for (const w of lists.flat()) {
    const key = normTitle(w.t.replace(/[（(].*?[）)]/g, ''));
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(w);
  }
  return out;
}
function worksForEvent(e) {
  return mergeWorks(mediaByEvent.get(e) || [], e.q ? wikidataWorks(e.q) : []).slice(0, 8);
}
function worksForPerson(p) {
  return mergeWorks(mediaByPerson.get(p.n) || [], p.q ? wikidataWorks(p.q) : []).slice(0, 8);
}
function workUrl(w) {
  if (w.wd && w.w) return `https://ja.wikipedia.org/wiki/${encodeURIComponent(w.w.replace(/ /g, '_'))}`;
  return `https://ja.wikipedia.org/w/index.php?search=${encodeURIComponent(w.w || w.t)}`;
}
function worksSection(works) {
  const sec = section('漫画・アニメ・映画・ドラマで学ぶ');
  for (const w of works) {
    const a = document.createElement('a');
    a.className = 'episode work';
    a.href = workUrl(w);
    a.target = '_blank';
    a.rel = 'noopener';
    const head = document.createElement('div');
    const badge = document.createElement('span');
    badge.className = 'work-kind';
    badge.textContent = w.k;
    const t = document.createElement('span');
    t.textContent = w.t;
    head.append(badge, t);
    a.appendChild(head);
    const m = document.createElement('small');
    m.textContent = [w.y ? `${w.y}年` : '', w.by, w.n].filter(Boolean).join('・');
    if (m.textContent) a.appendChild(m);
    sec.appendChild(a);
  }
  const note = document.createElement('div');
  note.className = 'muted work-note';
  note.textContent = '作品は史実をもとにした創作で、脚色を含みます。リンク先はウィキペディアの作品紹介です。';
  sec.appendChild(note);
  return sec;
}

function enterPerson(p) {
  document.body.classList.add('person-mode');
  if (state.story) exitStory();
  if (state.pattern) exitPattern();
  searchInput.value = '';
  state.query = '';
  state.person = p;
  personExit.hidden = false;
  const pm = document.getElementById('person-media');
  pm.replaceChildren();
  const works = worksForPerson(p);
  if (works.length) pm.appendChild(worksSection(works));
  document.getElementById('person-media-box').hidden = !works.length;
  // 年代バーをその人が生きた時代の真ん中に合わせる
  if (p.ev.length) {
    const mid = Math.round((p.ev[0].year + p.ev[p.ev.length - 1].year) / 2);
    state.year = mid === 0 ? 1 : mid;
  }
  state.selected = null;
  detailEl.hidden = true;
  update();
  // 出来事全体が見える位置へ
  if (p.ev.length) {
    const lat = p.ev.reduce((s2, e) => s2 + e.lat, 0) / p.ev.length;
    const lng = Math.atan2(
      p.ev.reduce((s2, e) => s2 + Math.sin(toRad(e.lng)), 0),
      p.ev.reduce((s2, e) => s2 + Math.cos(toRad(e.lng)), 0),
    ) * 180 / Math.PI;
    view.pointOfView({ lat, lng, altitude: 1.8 * zoomK() }, 1000);
  }
}
function exitPerson() {
  document.body.classList.remove('person-mode');
  state.person = null;
  personExit.hidden = true;
  document.getElementById('person-media-box').hidden = true;
  update();
}
personExit.addEventListener('click', exitPerson);

// ── ストーリーモード ──
const storyEl = document.getElementById('story');
const pickerEl = document.getElementById('story-picker');
document.getElementById('story-open').addEventListener('click', () => { pickerEl.hidden = false; });
document.getElementById('story-picker-close').addEventListener('click', () => { pickerEl.hidden = true; });
const pickerList = document.getElementById('story-list');
for (const st of STORIES) {
  const b = document.createElement('button');
  b.className = 'story-item';
  const t = document.createElement('div');
  t.className = 'story-item-title';
  t.textContent = st.title;
  const sm = document.createElement('div');
  sm.className = 'muted';
  sm.textContent = `${st.summary}（${st.steps.length}ステップ・${formatYear(st.steps[0].year)}〜${formatYear(st.steps[st.steps.length - 1].year)}）`;
  b.append(t, sm);
  b.addEventListener('click', () => startStory(st));
  pickerList.appendChild(b);
}
function startStory(st) {
  pickerEl.hidden = true;
  if (state.person) exitPerson();
  if (state.pattern) exitPattern();
  if (state.playing) togglePlay();
  state.story = { s: st, i: 0 };
  storyEl.hidden = false;
  document.body.classList.add('story-mode');
  const dots = document.getElementById('story-dots');
  dots.replaceChildren();
  st.steps.forEach((step, k) => {
    const b = document.createElement('button');
    b.title = `${k + 1}. ${step.title}`;
    b.addEventListener('click', () => { state.story.i = k; showStep(); });
    dots.appendChild(b);
  });
  showStep();
}
function showStep() {
  const { s: st, i } = state.story;
  const step = st.steps[i];
  document.getElementById('story-title').textContent = st.title;
  document.getElementById('story-count').textContent = `${i + 1} / ${st.steps.length}`;
  document.getElementById('story-year').textContent = formatYear(step.year);
  document.getElementById('story-step-title').textContent = step.title;
  document.getElementById('story-text').textContent = step.text;
  document.getElementById('story-prev').disabled = i === 0;
  document.getElementById('story-next').textContent = i === st.steps.length - 1 ? '終わる' : '次へ →';
  [...document.getElementById('story-dots').children].forEach((b, k) => {
    b.classList.toggle('done', k < i);
    b.classList.toggle('current', k === i);
  });
  state.selected = null;
  detailEl.hidden = true;
  state.year = step.year;
  update();
  view.pointOfView({ lat: sheetLat(step.lat), lng: step.lng, altitude: (step.alt ?? st.alt ?? 1.6) * zoomK() }, 1500);
}
function exitStory() {
  state.story = null;
  storyEl.hidden = true;
  document.body.classList.remove('story-mode');
  update();
}
document.getElementById('story-prev').addEventListener('click', () => {
  if (state.story.i > 0) { state.story.i--; showStep(); }
});
document.getElementById('story-next').addEventListener('click', () => {
  if (state.story.i < state.story.s.steps.length - 1) { state.story.i++; showStep(); } else exitStory();
});
document.getElementById('story-exit').addEventListener('click', exitStory);

// ── 凡例（クリックでカテゴリの表示/非表示） ──
const legendEl = document.getElementById('legend');
for (const [key, c] of Object.entries(CATEGORIES)) {
  const item = document.createElement('div');
  item.className = 'legend-item';
  item.innerHTML = `<span class="dot" style="background:${c.color}"></span>${c.label}`;
  item.title = 'クリックで表示/非表示';
  item.addEventListener('click', () => {
    if (state.hiddenCats.has(key)) state.hiddenCats.delete(key);
    else state.hiddenCats.add(key);
    item.classList.toggle('off', state.hiddenCats.has(key));
    update();
    if (state.query) searchInput.dispatchEvent(new Event('input'));
  });
  legendEl.appendChild(item);
}

// ── パターンモード ──
const patternEl = document.getElementById('pattern');
const patternPicker = document.getElementById('pattern-picker');
document.getElementById('pattern-open').addEventListener('click', () => { patternPicker.hidden = false; });
document.getElementById('pattern-picker-close').addEventListener('click', () => { patternPicker.hidden = true; });
{
  const list = document.getElementById('pattern-list');
  for (const pt of PATTERNS) {
    const b = document.createElement('button');
    b.className = 'story-item';
    const t = document.createElement('div');
    t.className = 'story-item-title';
    t.textContent = pt.title;
    const sm = document.createElement('div');
    sm.className = 'muted';
    sm.textContent = `実例 ${pt.cases.length}件：${pt.cases.map((c) => c.title).join('、')}`;
    b.append(t, sm);
    b.addEventListener('click', () => startPattern(pt));
    list.appendChild(b);
  }
}
function startPattern(pt, caseIndex = 0) {
  patternPicker.hidden = true;
  if (state.person) exitPerson();
  if (state.story) exitStory();
  if (state.playing) togglePlay();
  state.pattern = { p: pt, i: caseIndex };
  document.body.classList.add('pattern-mode');
  patternEl.hidden = false;
  patternEl.scrollTop = 0;
  document.getElementById('pattern-title').textContent = pt.title;
  const traits = document.getElementById('pattern-traits');
  traits.replaceChildren(...pt.traits.map((tr) => {
    const sp = document.createElement('span');
    sp.className = 'trait';
    sp.textContent = tr;
    return sp;
  }));
  document.getElementById('pattern-mechanism').textContent = pt.mechanism;
  document.getElementById('pattern-exception').textContent = pt.exception;
  document.getElementById('pattern-question').textContent = pt.question;
  showCase(caseIndex);
}
function showCase(k) {
  const pt = state.pattern.p;
  state.pattern.i = k;
  const box = document.getElementById('pattern-cases');
  box.replaceChildren();
  pt.cases.forEach((c, j) => {
    const item = document.createElement('div');
    item.className = `case${j === k ? ' current' : ''}`;
    const head = document.createElement('button');
    head.className = 'case-head';
    head.innerHTML = '<span class="case-num"></span><span class="case-year"></span><span class="case-title"></span>';
    head.querySelector('.case-num').textContent = String(j + 1);
    head.querySelector('.case-year').textContent = formatYear(c.year);
    head.querySelector('.case-title').textContent = c.title;
    head.addEventListener('click', () => showCase(j));
    item.appendChild(head);
    if (j === k) {
      const p2 = document.createElement('p');
      p2.textContent = c.text;
      item.appendChild(p2);
    }
    box.appendChild(item);
  });
  state.selected = null;
  detailEl.hidden = true;
  const c = pt.cases[k];
  state.year = c.year;
  update();
  view.pointOfView({ lat: sheetLat(c.lat), lng: c.lng, altitude: 2.0 * zoomK() }, 1500);
}
function exitPattern() {
  state.pattern = null;
  patternEl.hidden = true;
  document.body.classList.remove('pattern-mode');
  update();
}
document.getElementById('pattern-exit').addEventListener('click', exitPattern);

// ── 今日の問い（毎日1つ） ──
// 日付ごとに、パターンの実例を1つ選ぶ（同じ日なら誰でも同じ問い）
function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function dailyItem(d = new Date()) {
  const day = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  const pt = PATTERNS[day % PATTERNS.length];
  const k = Math.floor(day / PATTERNS.length) % pt.cases.length;
  return { pt, k, c: pt.cases[k] };
}
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 保存できない環境では何もしない */ } },
};
// 続けて開いた日数を数える
function touchStreak() {
  const today = todayKey();
  const yesterday = todayKey(new Date(Date.now() - 86400000));
  const st = store.get('hg-streak') || { last: null, count: 0 };
  if (st.last !== today) {
    st.count = st.last === yesterday ? st.count + 1 : 1;
    st.last = today;
    store.set('hg-streak', st);
  }
  return st.count;
}
const dailyEl = document.getElementById('daily');
function openDaily() {
  const { pt, k, c } = dailyItem();
  const streak = touchStreak();
  const now = new Date();
  document.getElementById('daily-date').textContent = `${now.getMonth() + 1}月${now.getDate()}日の問い`;
  document.getElementById('daily-streak').textContent = streak > 1 ? `${streak}日連続` : '';
  document.getElementById('daily-pattern').textContent = `パターン：${pt.title}`;
  document.getElementById('daily-case').textContent = `${formatYear(c.year)}　${c.title}`;
  document.getElementById('daily-text').textContent = c.text;
  document.getElementById('daily-question').textContent = pt.question;
  document.getElementById('daily-go').onclick = () => { dailyEl.hidden = true; startPattern(pt, k); };
  dailyEl.hidden = false;
  store.set('hg-daily-last', todayKey());
}
document.getElementById('daily-open').addEventListener('click', openDaily);
document.getElementById('daily-close').addEventListener('click', () => { dailyEl.hidden = true; });
// その日はじめて開いたときだけ自動で出す
if (store.get('hg-daily-last') !== todayKey()) openDaily();
else touchStreak();

// ── スマホ: 一覧は普段たたんでおき、見出しを押すと開く ──
const panelEl = document.getElementById('panel');
document.getElementById('panel-toggle').addEventListener('click', () => {
  panelEl.classList.toggle('open');
});
searchInput.addEventListener('focus', () => panelEl.classList.add('open'));

// ── 読み込み ──
async function init() {
  fetch(`${import.meta.env.BASE_URL}data/borders/index.json`).then((r) => r.json()).then((ys) => {
    borders.years = ys;
    updateBorders();
  }).catch(() => {});
  const curated = CURATED.map(normalizeCurated);
  EVENTS = mergeEvents(curated, []);
  update();
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/wiki-events.json`);
    if (!res.ok) throw new Error(res.statusText);
    const wiki = (await res.json()).map(normalizeWiki);
    EVENTS = mergeEvents(curated, wiki);
    byQ = new Map(EVENTS.filter((e) => e.q).map((e) => [e.q, e]));
    document.getElementById('total').textContent = `${EVENTS.length.toLocaleString()}件の出来事`;
    update();
  } catch (err) {
    console.warn('Wikipedia由来のデータを読み込めませんでした', err);
  }
  // つながり・人物・ポッドキャスト（なくても動く）
  const load = (name) => fetch(`${import.meta.env.BASE_URL}data/${name}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [rel, people, pods, media] = await Promise.all([load('relations.json'), load('people.json'), load('podcasts.json'), load('media.json')]);
  WD_MEDIA = media || {};
  RELATIONS = rel || {};
  PODCASTS = pods || {};
  PEOPLE = (people || []).map((p) => ({ ...p, ev: p.ev.map((q) => byQ.get(q)).filter(Boolean).sort((a, b) => a.year - b.year) }))
    .filter((p) => p.ev.length > 0);
  FAMOUS = buildFamous();
  PEOPLE = [...FAMOUS, ...PEOPLE.filter((p) => !p.mergedInto)];
  peopleByEvent = new Map();
  for (const p of PEOPLE) {
    for (const e of p.ev) {
      if (!peopleByEvent.has(e)) peopleByEvent.set(e, []);
      peopleByEvent.get(e).push(p);
    }
  }
  for (const list of peopleByEvent.values()) list.sort((a, b) => b.i - a.i);
  linkMedia();
  renderPeoplePicker();
  if (state.selected) select(state.selected, { fly: false });
}
// 前回の表示方法（地図 / 地球儀）を引き継ぐ。最初は地図
setViewMode(store.get('hg-view') === 'globe' ? 'globe' : 'map');
init();
