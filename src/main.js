import Globe from 'globe.gl';
import { EVENTS as CURATED, CATEGORIES } from './events.js';

const MIN_YEAR = -3200;
const MAX_YEAR = 2026;
const MAX_LABELS = 40; // 地球儀上に名前を出す最大数（重要度の高いものから、重ならないものだけ）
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
};

// ── データ ──
// 手作業でまとめた出来事（重要度を最大にする）と、Wikidata/Wikipedia から集めた出来事をまとめる
let EVENTS = [];

function normalizeCurated(e) {
  return {
    year: e.year, endYear: e.endYear ?? null, approx: !!e.approx, title: e.title, desc: e.desc,
    lat: e.lat, lng: e.lng, cat: e.cat, imp: 1000, wiki: null, rough: false, curated: true,
  };
}
function normalizeWiki(e) {
  return {
    year: e.y, endYear: e.e ?? null, approx: !!e.a, title: e.t, desc: e.d || '',
    lat: e.la, lng: e.ln, cat: e.c, imp: e.i, wiki: e.w || e.t, rough: !!e.r, curated: false,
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

// ── 地球儀 ──
const globeEl = document.getElementById('globe');
const globe = new Globe(globeEl)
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
  .pointRadius((e) => (state.selected === e ? 0.6 : 0.14 + 0.3 * Math.min(1, Math.log10(e.imp) / Math.log10(300))))
  .pointColor((e) => {
    if (state.selected === e) return '#ffffff';
    const d = yearDistance(e, state.year);
    return hexToRgba(CATEGORIES[e.cat].color, 1 - 0.7 * (d / Math.max(1, state.window)));
  })
  .pointResolution(8)
  .pointsTransitionDuration(0)
  .pointLabel((e) => `<div class="tip"><div class="tip-year">${escapeHtml(formatEventYear(e))}</div>${escapeHtml(e.title)}</div>`)
  .onPointClick((e) => select(e, { fly: false }))
  // 名前ラベル（HTML）
  .htmlLat('lat')
  .htmlLng('lng')
  .htmlAltitude(0.01)
  .htmlTransitionDuration(0)
  .htmlElement((e) => markerFor(e))
  // 選んだ出来事の波紋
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

// ── 視点から見えているか ──
const toRad = (d) => (d * Math.PI) / 180;
function angularDistance(lat1, lng1, lat2, lng2) {
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lng2 - lng1) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}
function inViewFilter() {
  const pov = globe.pointOfView();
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

function updatePoints() {
  active = activeEvents();
  // 選択中は一番上に描く
  globe.pointsData(state.selected ? [...active.filter((e) => e !== state.selected), ...(active.includes(state.selected) ? [state.selected] : [])] : active);
  globe.ringsData(state.selected && active.includes(state.selected) ? [state.selected] : []);
}

// 見えている側の出来事（ラベルと一覧）を更新
function updateView() {
  const visible = active.filter(inViewFilter());

  // ラベル: 選択中 → 重要度の高い順に、画面上で重ならないものだけ MAX_LABELS 件まで
  const candidates = [...visible].sort((a, b) => b.imp - a.imp);
  if (state.selected && visible.includes(state.selected)) candidates.unshift(state.selected);
  const labeled = [];
  const boxes = [];
  for (const e of candidates) {
    if (labeled.length >= MAX_LABELS) break;
    if (labeled.includes(e)) continue;
    const { x, y } = globe.getScreenCoords(e.lat, e.lng, 0.01);
    const box = { x1: x, x2: x + 18 + e.title.length * 12, y1: y - 11, y2: y + 11 };
    if (boxes.some((b) => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1)) continue;
    boxes.push(box);
    labeled.push(e);
  }
  globe.htmlElementsData(labeled);
  for (const e of labeled) {
    const el = markerFor(e).firstChild;
    el.classList.toggle('selected', state.selected === e);
    el.style.opacity = String(1 - 0.6 * (yearDistance(e, state.year) / Math.max(1, state.window)));
  }

  if (state.query) return; // 検索中は一覧を検索結果のままにする
  visible.sort((a, b) => a.year - b.year || b.imp - a.imp);
  countEl.textContent = `${formatYear(state.year - state.window)} 〜 ${formatYear(state.year + state.window)}　${visible.length}件（地球全体 ${active.length}件）`;
  renderList(visible, 'この範囲・この視点には出来事がありません。年を動かすか、地球儀を回してみてください。');
}

function renderList(events, emptyText) {
  listEl.replaceChildren();
  if (events.length === 0) {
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
    li.addEventListener('click', () => {
      if (yearDistance(e, state.year) > state.window) state.year = e.year; // 検索結果から選んだときはその年へ
      select(e, { fly: true });
    });
    frag.appendChild(li);
  }
  if (events.length > MAX_LIST) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = `ほか ${events.length - MAX_LIST} 件（地球儀を拡大するか、範囲をせばめると絞り込めます）`;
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
}

// 地球儀を回したときはラベルと一覧だけ更新（間引く）
let viewTimer = null;
globe.controls().addEventListener('change', () => {
  if (viewTimer) return;
  viewTimer = setTimeout(() => {
    viewTimer = null;
    updateView();
  }, 120);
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
  countEl.textContent = `「${state.query}」の検索結果 ${hits.length}件（全時代）`;
  renderList(hits, '見つかりませんでした。');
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
    detailEl.hidden = false;
    if (fly) {
      const alt = Math.min(globe.pointOfView().altitude, 1.8);
      globe.pointOfView({ lat: e.lat, lng: e.lng, altitude: alt }, 1000);
    }
  } else {
    detailEl.hidden = true;
  }
  update();
  if (state.query) searchInput.dispatchEvent(new Event('input'));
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
    if (state.query) searchInput.dispatchEvent(new Event('input'));
  });
  legendEl.appendChild(item);
}

// ── 読み込み ──
async function init() {
  const curated = CURATED.map(normalizeCurated);
  EVENTS = mergeEvents(curated, []);
  update();
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/wiki-events.json`);
    if (!res.ok) throw new Error(res.statusText);
    const wiki = (await res.json()).map(normalizeWiki);
    EVENTS = mergeEvents(curated, wiki);
    document.getElementById('total').textContent = `${EVENTS.length.toLocaleString()}件の出来事`;
    update();
  } catch (err) {
    console.warn('Wikipedia由来のデータを読み込めませんでした', err);
  }
}
init();
