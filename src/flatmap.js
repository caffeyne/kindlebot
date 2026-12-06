// 平らな世界地図（正距円筒図法）。地球儀（globe.gl）と同じ使い方ができるように、
// main.js で使っている機能だけを同じ名前で用意している。
// 描画は 2D キャンバス1枚 + ラベル用の HTML の層。

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapLng = (d) => ((((d + 180) % 360) + 360) % 360) - 180;
const ALT_K = 70; // 「高さ」→ 画面の縦に見える緯度の幅（度）の係数。地球儀と同じ数値で同じくらいの範囲が見える

export class FlatMap {
  constructor(el, o) {
    this.el = el;
    this.o = o;
    this.W = el.clientWidth || window.innerWidth;
    this.H = el.clientHeight || window.innerHeight;
    this.cx = 100; this.cy = 30; this.s = 4;
    this.points = []; this.arcs = []; this.rings = []; this.html = [];
    this.borders = []; // { path: Path2D, fill }
    this.listeners = [];
    this.anim = null;
    this.paused = false;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'flat-canvas';
    this.layer = document.createElement('div');
    this.layer.className = 'flat-layer';
    this.tip = document.createElement('div');
    this.tip.className = 'flat-tip';
    this.tip.hidden = true;
    el.append(this.canvas, this.layer, this.tip);

    this.img = new Image();
    this.img.onload = () => this.redraw();
    this.img.src = o.imageUrl;

    this.bindInput();
    this.resize();
    const loop = (t) => {
      requestAnimationFrame(loop);
      if (this.paused) return;
      this.step(t);
    };
    requestAnimationFrame(loop);
  }

  // ── globe.gl と同じ名前の操作 ──
  width(w) { this.W = w; this.resize(); return this; }
  height(h) { this.H = h; this.resize(); return this; }
  pointsData(d) { this.points = d; this.dirty = true; return this; }
  arcsData(d) { this.arcs = d; this.dirty = true; return this; }
  ringsData(d) { this.rings = d; this.dirty = true; return this; }
  htmlElementsData(d) { this.html = d; this.placeHtml(); return this; }
  controls() { return { addEventListener: (t, fn) => { if (t === 'change') this.listeners.push(fn); } }; }
  pauseAnimation() { this.paused = true; return this; }
  resumeAnimation() { this.paused = false; this.dirty = true; return this; }

  pointOfView(pov, ms = 0) {
    if (!pov) return { lat: this.cy, lng: this.cx, altitude: this.H / (ALT_K * this.s) };
    const to = {
      lng: pov.lng ?? this.cx,
      lat: pov.lat ?? this.cy,
      s: pov.altitude != null ? this.H / (ALT_K * pov.altitude) : this.s,
    };
    if (!ms) { this.anim = null; this.setView(to.lng, to.lat, to.s); return this; }
    this.anim = { t0: performance.now(), ms, from: { lng: this.cx, lat: this.cy, s: this.s }, to };
    return this;
  }
  getScreenCoords(lat, lng) {
    return { x: this.W / 2 + wrapLng(lng - this.cx) * this.s, y: this.H / 2 - (lat - this.cy) * this.s };
  }
  toGlobeCoords(x, y) {
    const lat = this.cy + (this.H / 2 - y) / this.s;
    if (lat > 90 || lat < -90) return null;
    return { lat, lng: wrapLng(this.cx + (x - this.W / 2) / this.s) };
  }
  // 画面に入っているか（一覧・ラベルの絞り込み用）
  inViewFilter() {
    return (e) => {
      const { x, y } = this.getScreenCoords(e.lat, e.lng);
      return x >= -10 && x <= this.W + 10 && y >= -10 && y <= this.H + 10;
    };
  }
  // 国境（GeoJSON の形）。fill は国ごとの塗り色
  setBorders(feats, fillOf) {
    this.borders = feats.map((f) => {
      const path = new Path2D();
      const polys = f.g.type === 'Polygon' ? [f.g.coordinates] : f.g.coordinates;
      for (const poly of polys) for (const ring of poly) {
        ring.forEach(([lng, lat], i) => (i ? path.lineTo(lng, lat) : path.moveTo(lng, lat)));
        path.closePath();
      }
      return { path, fill: fillOf(f) };
    });
    this.dirty = true;
  }
  redraw() { this.dirty = true; }

  // ── 内部 ──
  minScale() { return this.W / 360; } // 横に世界が1周ぶん収まるところまで
  setView(lng, lat, s) {
    this.s = clamp(s, this.minScale(), 300);
    this.cx = wrapLng(lng);
    const half = this.H / 2 / this.s;
    this.cy = half >= 90 ? 0 : clamp(lat, -90 + half, 90 - half);
    this.dirty = true;
    this.viewChanged = true;
  }
  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.dpr = dpr;
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;
    this.setView(this.cx, this.cy, this.s);
  }

  step(t) {
    if (this.anim) {
      const a = this.anim;
      const k = clamp((t - a.t0) / a.ms, 0, 1);
      const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
      const dl = wrapLng(a.to.lng - a.from.lng);
      this.setView(a.from.lng + dl * e, a.from.lat + (a.to.lat - a.from.lat) * e, Math.exp(Math.log(a.from.s) + (Math.log(a.to.s) - Math.log(a.from.s)) * e));
      if (k >= 1) this.anim = null;
    }
    const moving = this.arcs.length > 0 || this.rings.length > 0;
    if (this.dirty || moving) {
      this.dirty = false;
      this.draw(t);
    }
    if (this.viewChanged) {
      this.viewChanged = false;
      this.placeHtml();
      for (const fn of this.listeners) fn();
    }
  }

  draw(t) {
    const c = this.canvas.getContext('2d');
    const { W, H, s } = this;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#060b14';
    c.fillRect(0, 0, W, H);
    const top = H / 2 - (90 - this.cy) * s;
    // 世界は横につながっているので、左右にもう1枚ずつ描く
    for (const k of [-1, 0, 1]) {
      const left = W / 2 + (-180 - this.cx + 360 * k) * s;
      if (left > W || left + 360 * s < 0) continue;
      if (this.img.complete && this.img.naturalWidth) c.drawImage(this.img, left, top, 360 * s, 180 * s);
      if (this.borders.length) {
        c.save();
        c.translate(left + 180 * s, top + 90 * s);
        c.scale(s, -s);
        for (const b of this.borders) { c.fillStyle = b.fill; c.fill(b.path, 'evenodd'); }
        c.lineWidth = 1 / s;
        c.strokeStyle = 'rgba(255,255,255,0.55)';
        for (const b of this.borders) c.stroke(b.path);
        c.restore();
      }
    }

    // つながりの線（ゆるい弧、点線が流れる）
    for (const a of this.arcs) {
      const p = this.getScreenCoords(a.startLat, a.startLng);
      const q = { x: p.x + wrapLng(a.endLng - a.startLng) * s, y: H / 2 - (a.endLat - this.cy) * s };
      const len = Math.hypot(q.x - p.x, q.y - p.y);
      if (len < 1) continue;
      const mx = (p.x + q.x) / 2 + ((q.y - p.y) / len) * len * 0.2 * Math.sign(q.x - p.x || 1);
      const my = (p.y + q.y) / 2 - Math.abs(q.x - p.x) * 0.2 - len * 0.05;
      const g = c.createLinearGradient(p.x, p.y, q.x, q.y);
      const [c0, c1] = Array.isArray(a.color) ? a.color : [a.color, a.color];
      g.addColorStop(0, c0); g.addColorStop(1, c1);
      c.strokeStyle = g;
      c.lineWidth = 2;
      const L = len * 1.15;
      c.setLineDash([L * 0.5, L * 0.15]);
      c.lineDashOffset = -((t % 2500) / 2500) * L * 0.65;
      c.beginPath(); c.moveTo(p.x, p.y); c.quadraticCurveTo(mx, my, q.x, q.y); c.stroke();
    }
    c.setLineDash([]);

    // 出来事の点
    const zoomR = clamp(Math.sqrt(s / 5), 1, 2);
    this.drawn = [];
    for (const e of this.points) {
      const { x, y } = this.getScreenCoords(e.lat, e.lng);
      if (x < -10 || x > W + 10 || y < -10 || y > H + 10) continue;
      const r = (1.6 + this.o.pointRadius(e) * 7) * zoomR;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fillStyle = this.o.pointColor(e);
      c.fill();
      c.lineWidth = 0.75;
      c.strokeStyle = 'rgba(0,0,0,0.55)';
      c.stroke();
      this.drawn.push({ e, x, y, r });
    }

    // 選んだ場所の波紋
    for (const d of this.rings) {
      const { x, y } = this.getScreenCoords(d.lat, d.lng);
      const col = this.o.ringColor(d);
      for (let i = 0; i < 2; i++) {
        const k = ((t / 1800 + i / 2) % 1);
        c.beginPath();
        c.arc(x, y, 4 + k * 26, 0, Math.PI * 2);
        c.strokeStyle = col(k);
        c.lineWidth = 2;
        c.stroke();
      }
    }
  }

  // ラベル（HTML）を地図の上の位置に置く
  placeHtml() {
    const keep = new Set();
    for (const d of this.html) {
      const el = this.o.htmlElement(d);
      keep.add(el);
      if (el.parentNode !== this.layer) this.layer.appendChild(el);
      const { x, y } = this.getScreenCoords(d.lat, d.lng);
      const off = x < -300 || x > this.W + 50 || y < -50 || y > this.H + 50;
      el.style.display = off ? 'none' : '';
      el.style.transform = `translate(${x}px, ${y}px)`;
    }
    for (const el of [...this.layer.children]) if (!keep.has(el)) el.remove();
  }

  pointAt(x, y) {
    let best = null;
    let bd = Infinity;
    for (const p of this.drawn || []) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= p.r + 5 && d <= bd) { bd = d; best = p.e; } // 同じ距離なら後に描いた（上の）ほう
    }
    return best;
  }

  bindInput() {
    const cv = this.canvas;
    const ptrs = new Map();
    let drag = null;
    const local = (ev) => {
      const r = this.el.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    const zoomAt = (x, y, f) => {
      const lng = this.cx + (x - this.W / 2) / this.s;
      const lat = this.cy + (this.H / 2 - y) / this.s;
      const s = clamp(this.s * f, this.minScale(), 300);
      this.anim = null;
      this.setView(lng - (x - this.W / 2) / s, lat - (this.H / 2 - y) / s, s);
    };
    cv.addEventListener('pointerdown', (ev) => {
      const p = local(ev);
      ptrs.set(ev.pointerId, p);
      cv.setPointerCapture(ev.pointerId);
      drag = { moved: false, x0: p.x, y0: p.y };
      this.anim = null;
      this.tip.hidden = true;
    });
    cv.addEventListener('pointermove', (ev) => {
      const p = local(ev);
      if (!ptrs.has(ev.pointerId)) {
        // カーソルを合わせた点の名前を出す
        const e = ev.pointerType === 'mouse' ? this.pointAt(p.x, p.y) : null;
        this.hover = e;
        cv.style.cursor = e ? 'pointer' : 'grab';
        if (e) {
          this.tip.innerHTML = this.o.pointLabel(e);
          this.tip.style.transform = `translate(${p.x + 12}px, ${p.y + 12}px)`;
          this.tip.hidden = false;
        } else this.tip.hidden = true;
        return;
      }
      const prev = ptrs.get(ev.pointerId);
      if (ptrs.size === 2) {
        // 2本指: つまんで拡大・縮小しながら動かす
        const [a, b] = [...ptrs.values()];
        const other = a === prev ? b : a;
        const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
        const d1 = Math.hypot(p.x - other.x, p.y - other.y);
        ptrs.set(ev.pointerId, p);
        if (d0 > 0) zoomAt((p.x + other.x) / 2, (p.y + other.y) / 2, d1 / d0);
        this.setView(this.cx - (p.x - prev.x) / 2 / this.s, this.cy + (p.y - prev.y) / 2 / this.s, this.s);
        drag.moved = true;
        return;
      }
      ptrs.set(ev.pointerId, p);
      if (drag && Math.hypot(p.x - drag.x0, p.y - drag.y0) > 4) drag.moved = true;
      cv.style.cursor = 'grabbing';
      this.setView(this.cx - (p.x - prev.x) / this.s, this.cy + (p.y - prev.y) / this.s, this.s);
    });
    const up = (ev) => {
      if (!ptrs.has(ev.pointerId)) return;
      ptrs.delete(ev.pointerId);
      cv.style.cursor = 'grab';
      if (ptrs.size === 0 && drag && !drag.moved && ev.type === 'pointerup') {
        const p = local(ev);
        const e = this.pointAt(p.x, p.y);
        if (e) this.o.onPointClick(e);
      }
      if (ptrs.size === 0) drag = null;
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => { this.tip.hidden = true; });
    this.el.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const p = local(ev);
      zoomAt(p.x, p.y, Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015)));
    }, { passive: false });
  }
}
