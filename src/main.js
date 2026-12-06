import Globe from 'globe.gl';
import { EVENTS, CATEGORIES } from './events.js';

const MIN_YEAR = -3200;
const MAX_YEAR = 2026;

// ── 状態 ──
const state = {
  year: 1600,
  window: 50, // 表示する年の幅（±）
  speed: 5,
  playing: false,
  selected: null,
  hiddenCats: new Set(),
};

EVENTS.forEach((e, i) => { e.id = i; });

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

// その年に対してイベントがどれだけ離れているか（年数）
function yearDistance(e, y) {
  const start = e.year;
  const end = e.endYear ?? e.year;
  if (y >= start && y <= end) return 0;
  return y < start ? start - y : y - end;
}

function activeEvents() {
  return EVENTS.filter(
    (e) => !state.hiddenCats.has(e.cat) && yearDistance(e, state.year) <= state.window,
  );
}

// ── 地球儀 ──
const globeEl = document.getElementById('globe');
const globe = new Globe(globeEl)
  .globeImageUrl('/img/earth-blue-marble.jpg')
  .bumpImageUrl('/img/earth-topology.png')
  .backgroundImageUrl('/img/night-sky.png')
  .showAtmosphere(true)
  .atmosphereColor('#7ec8ff')
  .atmosphereAltitude(0.18)
  .htmlLat('lat')
  .htmlLng('lng')
  .htmlAltitude(0.01)
  .htmlTransitionDuration(0)
  .htmlElement((e) => markerFor(e))
  .ringLat('lat')
  .ringLng('lng')
  .ringColor(() => (t) => `rgba(255, 202, 40, ${1 - t})`)
  .ringMaxRadius(4)
  .ringPropagationSpeed(2)
  .ringRepeatPeriod(900);

globe.pointOfView({ lat: 35, lng: 100, altitude: 2.2 });

function resize() {
  globe.width(window.innerWidth).height(window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

// マーカー（HTML要素）は使い回す
const markerCache = new Map();
function markerFor(e) {
  if (markerCache.has(e.id)) return markerCache.get(e.id);
  const wrap = document.createElement('div');
  const el = document.createElement('div');
  el.className = 'marker';
  el.style.color = CATEGORIES[e.cat].color;
  el.innerHTML = `<span class="dot" style="background:${CATEGORIES[e.cat].color}"></span><span class="label"></span>`;
  el.querySelector('.label').textContent = e.title;
  el.title = `${formatEventYear(e)}　${e.title}`;
  el.addEventListener('click', (ev) => {
    ev.stopPropagation();
    select(e, { fly: false });
  });
  // 外側の要素は大きさ0にして、その位置（＝地点）に点の中心が来るようにする
  wrap.className = 'marker-anchor';
  wrap.appendChild(el);
  markerCache.set(e.id, wrap);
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
function isInView(e) {
  const pov = globe.pointOfView();
  // カメラの高さ（地球半径に対する比）から、見えている範囲（地平線までの角度）を計算
  const horizon = Math.acos(1 / (1 + pov.altitude)) * 0.95;
  return angularDistance(pov.lat, pov.lng, e.lat, e.lng) < horizon;
}

// ── 描画の更新 ──
const yearInput = document.getElementById('year');
const yearLabel = document.getElementById('year-label');
const centuryLabel = document.getElementById('century-label');
const listEl = document.getElementById('list');
const countEl = document.getElementById('count');

function updateMarkers() {
  const active = activeEvents();
  globe.htmlElementsData(active);
  for (const e of active) {
    const el = markerFor(e).firstChild;
    const d = yearDistance(e, state.year);
    el.style.opacity = String(1 - 0.65 * (d / Math.max(1, state.window)));
    el.classList.toggle('selected', state.selected === e);
  }
  globe.ringsData(state.selected && active.includes(state.selected) ? [state.selected] : []);
  return active;
}

function updateList(active = activeEvents()) {
  const visible = active.filter(isInView).sort((a, b) => a.year - b.year);
  countEl.textContent = `${formatYear(state.year - state.window)} 〜 ${formatYear(state.year + state.window)}　${visible.length}件`;
  listEl.replaceChildren();
  if (visible.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'この範囲・この視点には出来事がありません。年を動かすか、地球儀を回してみてください。';
    listEl.appendChild(li);
    return;
  }
  for (const e of visible) {
    const li = document.createElement('li');
    if (state.selected === e) li.classList.add('selected');
    li.innerHTML = `<span class="dot" style="background:${CATEGORIES[e.cat].color}"></span><div><div class="ev-year"></div><div class="ev-title"></div></div>`;
    li.querySelector('.ev-year').textContent = formatEventYear(e);
    li.querySelector('.ev-title').textContent = e.title;
    li.addEventListener('click', () => select(e, { fly: true }));
    listEl.appendChild(li);
  }
}

function update() {
  yearInput.value = String(state.year);
  yearLabel.textContent = formatYear(state.year);
  centuryLabel.textContent = formatCentury(state.year);
  const active = updateMarkers();
  updateList(active);
}

// 地球儀を回したときはリストだけ更新（1フレームに1回まで）
let listQueued = false;
globe.controls().addEventListener('change', () => {
  if (listQueued) return;
  listQueued = true;
  requestAnimationFrame(() => {
    listQueued = false;
    updateList();
  });
});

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
document.getElementById('window').addEventListener('change', (ev) => {
  state.window = Number(ev.target.value);
  update();
});
document.getElementById('speed').addEventListener('change', (ev) => {
  state.speed = Number(ev.target.value);
});

// キーボード: ← → で1年、Shift付きで10年、スペースで再生/停止
window.addEventListener('keydown', (ev) => {
  if (ev.target instanceof HTMLSelectElement) return;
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
    }, 120);
  } else {
    clearInterval(timer);
  }
}
playBtn.addEventListener('click', togglePlay);

// ── 選択と詳細 ──
const detailEl = document.getElementById('detail');
function select(e, { fly }) {
  state.selected = e;
  if (e) {
    document.getElementById('detail-meta').textContent = `${formatEventYear(e)}・${CATEGORIES[e.cat].label}`;
    document.getElementById('detail-title').textContent = e.title;
    document.getElementById('detail-desc').textContent = e.desc;
    detailEl.hidden = false;
    if (fly) {
      const alt = Math.min(globe.pointOfView().altitude, 1.8);
      globe.pointOfView({ lat: e.lat, lng: e.lng, altitude: alt }, 1000);
    }
  } else {
    detailEl.hidden = true;
  }
  update();
}
document.getElementById('detail-close').addEventListener('click', () => select(null, {}));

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
  });
  legendEl.appendChild(item);
}

update();
