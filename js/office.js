/* ============================================================
   AI 오피스 · 2.5D 아이소메트릭 오피스 맵 렌더러
   Canvas 2D, 외부 라이브러리 없음
   ============================================================ */
(function () {
  'use strict';

  const HW = 30;        // 가로 반 타일
  const HH = 15;        // 세로 반 타일 (2:1 아이소메트릭)
  const ZU = 24;        // 높이 1단위 = 24px
  const ROOM = 12;      // 방 크기(타일)
  const WALL_H = 4.7;   // 벽 높이
  const TAU = Math.PI * 2;
  const FONT = '"Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", system-ui, sans-serif';

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  /* ---------- 색 ---------- */
  const COL = {
    floorA: '#eacda9', floorB: '#e3c39c', floorEdge: '#cfa176', floorEdge2: '#bb8c62',
    wallL: '#fdf7ec', wallR: '#f9efe1', wallTop: '#e9d4b6', base: '#f3e4d1', trim: '#e7cdae',
    wood: '#cf9a6a', woodTop: '#e0b385', woodDark: '#a9774e', woodLight: '#eec49b',
    cream: '#fff8ee', cream2: '#f4e6d4', line: 'rgba(140,100,65,.18)',
    ink: '#4b3b2f', shadow: 'rgba(96,66,42,.15)',
    green1: '#7fb07a', green2: '#5f9668', green3: '#a3c994', green4: '#4f8259',
    pot: '#dd9f76', potDark: '#c17f58', soil: '#8a6247',
    screen: '#cfe8f6', screenDark: '#8fc6e6', metal: '#c9c2b8'
  };

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const r = clamp(((n >> 16) & 255) + amt, 0, 255);
    const g = clamp(((n >> 8) & 255) + amt, 0, 255);
    const b = clamp((n & 255) + amt, 0, 255);
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  /* ---------- 기본 도형 ---------- */
  function poly(ctx, pts, fill, stroke, lw) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }

  function ellipse(ctx, x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function rrect(ctx, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ---------- 장면 ---------- */
  class OfficeScene {
    constructor(canvas, characters, opts) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.chars = characters.map((c, i) => Object.assign({}, c, {
        x: c.home.x, y: c.home.y, homeX: c.home.x, homeY: c.home.y,
        phase: i * 1.7 + 0.6, bubble: null, typing: false, walk: null, selected: false
      }));
      this.opts = opts || {};
      this.rm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.view = { x: 0, y: 0, s: 1 };
      this.tView = { x: 0, y: 0, s: 1 };
      this.pointers = new Map();
      this.drag = null;
      this.pinch = null;
      this.hover = null;
      this.W = 0; this.H = 0; this.dpr = 1;
      this.time = 0;
      this.last = 0;
      this.touched = false;
      this._bubbleW = 0;
      this._furniture = [];
      this._buildFurniture();
      this._bind();
      this.resize(true);
      requestAnimationFrame((t) => this._loop(t));
    }

    /* ---- 좌표 ---- */
    iso(x, y, z) { return { x: (x - y) * HW, y: (x + y) * HH - (z || 0) * ZU }; }
    toScreen(p) { return { x: this.view.x + p.x * this.view.s, y: this.view.y + p.y * this.view.s }; }
    fromScreen(px, py) {
      const X = (px - this.tView.x) / this.tView.s;
      const Y = (py - this.tView.y) / this.tView.s;
      return { x: (X / HW + Y / HH) / 2, y: (Y / HH - X / HW) / 2 };
    }

    /* ---- 크기 ---- */
    resize(initial) {
      const rect = this.canvas.getBoundingClientRect();
      const prevW = this.W, prevH = this.H;
      this.W = Math.max(1, Math.round(rect.width));
      this.H = Math.max(1, Math.round(rect.height));
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.canvas.width = Math.round(this.W * this.dpr);
      this.canvas.height = Math.round(this.H * this.dpr);
      if (!prevW || initial) {
        this._initialView();
      } else {
        const dx = (this.W - prevW) / 2, dy = (this.H - prevH) / 2;
        this.view.x += dx; this.view.y += dy;
        this.tView.x += dx; this.tView.y += dy;
      }
    }

    _fitScale(pad) {
      pad = pad == null ? 14 : pad;
      const w = 2 * ROOM * HW, h = ROOM * 2 * HH + WALL_H * ZU;
      return Math.min((this.W - pad * 2) / w, (this.H - pad * 2) / h);
    }

    _initialView() {
      const fit = this._fitScale(18);
      let s = fit;
      let cx = 0, cy = (ROOM * 2 * HH - WALL_H * ZU) / 2;
      if (this.W < 760) {
        s = clamp(this.W / 435, 0.72, 0.98);
        const c = this.iso(6, 5.8, 1.1);
        cx = c.x; cy = c.y;
      }
      this.view.s = this.tView.s = s;
      this.view.x = this.tView.x = this.W / 2 - cx * s;
      this.view.y = this.tView.y = this.H / 2 - cy * s + 4;
    }

    fit(animate) {
      const fit = this._fitScale(12);
      const s = this.W < 760 ? Math.max(fit, 0.5) : fit;
      const minX = -ROOM * HW, maxX = ROOM * HW;
      const minY = -WALL_H * ZU, maxY = ROOM * 2 * HH;
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      this.tView.s = s;
      this.tView.x = this.W / 2 - cx * s;
      this.tView.y = this.H / 2 - cy * s;
      if (!animate) { this.view.x = this.tView.x; this.view.y = this.tView.y; this.view.s = this.tView.s; }
    }

    zoomAt(px, py, factor) {
      this.touched = true;
      const t = this.tView;
      const s0 = t.s;
      const s1 = clamp(s0 * factor, 0.42, 2.6);
      const wx = (px - t.x) / s0, wy = (py - t.y) / s0;
      t.x = px - wx * s1;
      t.y = py - wy * s1;
      t.s = s1;
    }

    zoomButton(dir) {
      this.zoomAt(this.W / 2, this.H / 2, dir > 0 ? 1.28 : 1 / 1.28);
    }

    focus(id) {
      this.touched = true;
      const ch = this.chars.find((c) => c.id === id);
      if (!ch) return;
      const p = this.iso(ch.x, ch.y, 0.9);
      const s = Math.max(this.tView.s, this.W < 760 ? 0.9 : 1.0);
      this.tView.s = s;
      this.tView.x = this.W / 2 - p.x * s;
      this.tView.y = this.H / 2 - p.y * s;
    }

    /* ---- 말풍선 ---- */
    say(id, text, ms) {
      const ch = this.chars.find((c) => c.id === id);
      if (!ch) return;
      const now = performance.now();
      // 동시에 너무 많은 말풍선이 뜨지 않도록 오래된 것부터 정리
      const active = this.chars.filter((c) => c.bubble && now < c.bubble.until);
      if (active.length >= 2) {
        active.sort((a, b) => a.bubble.at - b.bubble.at);
        active[0].bubble = null;
      }
      ch.bubble = { text, at: now, until: now + (ms || 9000) };
    }
    clearBubble(id) {
      const ch = this.chars.find((c) => c.id === id);
      if (ch) ch.bubble = null;
    }
    setTyping(id, on) {
      const ch = this.chars.find((c) => c.id === id);
      if (ch) ch.typing = !!on;
    }
    select(id) {
      this.chars.forEach((c) => { c.selected = c.id === id; });
    }

    stroll(id) {
      const ch = this.chars.find((c) => c.id === id);
      if (!ch || ch.walk) return null;
      const spots = [[3.35, 6.15], [4.35, 4.85], [7.75, 6.35], [6.1, 7.65]];
      const spot = spots[Math.floor(Math.random() * spots.length)];
      ch.walk = {
        fx: ch.x, fy: ch.y, tx: spot[0], ty: spot[1],
        t0: this.time, dur: 2.6, back: false
      };
      return spot;
    }
    sendHome(id, delay) {
      const ch = this.chars.find((c) => c.id === id);
      if (!ch) return;
      const go = () => {
        ch.walk = { fx: ch.x, fy: ch.y, tx: ch.homeX, ty: ch.homeY, t0: this.time, dur: 2.2, back: true };
      };
      if (delay) setTimeout(go, delay); else go();
    }

    /* ---- 이벤트 ---- */
    _bind() {
      const cv = this.canvas;
      const pos = (e) => {
        const r = cv.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
      };

      cv.addEventListener('pointerdown', (e) => {
        cv.setPointerCapture(e.pointerId);
        const p = pos(e);
        this.pointers.set(e.pointerId, p);
        if (this.pointers.size === 1) {
          this.drag = { x: p.x, y: p.y, vx: this.tView.x, vy: this.tView.y, moved: false, id: e.pointerId };
          this.pinch = null;
        } else if (this.pointers.size === 2) {
          const [a, b] = [...this.pointers.values()];
          this.pinch = {
            d: Math.hypot(a.x - b.x, a.y - b.y),
            s: this.tView.s,
            mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2,
            vx: this.tView.x, vy: this.tView.y
          };
          this.drag = null;
        }
      });

      cv.addEventListener('pointermove', (e) => {
        const p = pos(e);
        if (!this.pointers.has(e.pointerId)) {
          this._hover(pos(e));
          return;
        }
        this.pointers.set(e.pointerId, p);

        if (this.pointers.size === 2 && this.pinch) {
          const [a, b] = [...this.pointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          const s1 = clamp(this.pinch.s * (d / Math.max(1, this.pinch.d)), 0.42, 2.6);
          const wx = (this.pinch.mx - this.pinch.vx) / this.pinch.s;
          const wy = (this.pinch.my - this.pinch.vy) / this.pinch.s;
          this.tView.s = s1;
          this.tView.x = mx - wx * s1;
          this.tView.y = my - wy * s1;
          this.view.x = this.tView.x; this.view.y = this.tView.y; this.view.s = s1;
          return;
        }

        if (this.drag && e.pointerId === this.drag.id) {
          const dx = p.x - this.drag.x, dy = p.y - this.drag.y;
          if (!this.drag.moved && Math.hypot(dx, dy) > 5) { this.drag.moved = true; this.touched = true; }
          if (this.drag.moved) {
            this.tView.x = this.drag.vx + dx;
            this.tView.y = this.drag.vy + dy;
            this.view.x = this.tView.x;
            this.view.y = this.tView.y;
            cv.classList.add('grabbing');
          }
        }
      });

      const end = (e) => {
        const p = this.pointers.get(e.pointerId);
        this.pointers.delete(e.pointerId);
        cv.classList.remove('grabbing');
        if (this.pointers.size === 0) {
          if (this.drag && e.pointerId === this.drag.id && !this.drag.moved && p) {
            this._pick(p.x, p.y);
          }
          this.drag = null;
          this.pinch = null;
        }
        if (this.pointers.size === 1) {
          const [q] = [...this.pointers.values()];
          this.drag = { x: q.x, y: q.y, vx: this.tView.x, vy: this.tView.y, moved: true, id: [...this.pointers.keys()][0] };
          this.pinch = null;
        }
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('pointerleave', () => { this.hover = null; cv.classList.remove('hovering'); });

      cv.addEventListener('wheel', (e) => {
        e.preventDefault();
        const p = pos(e);
        const f = Math.exp(-e.deltaY * 0.0016);
        this.zoomAt(p.x, p.y, f);
        this.view.x = this.tView.x; this.view.y = this.tView.y; this.view.s = this.tView.s;
      }, { passive: false });

      cv.addEventListener('dblclick', (e) => {
        const p = pos(e);
        this.zoomAt(p.x, p.y, 1.45);
      });
    }

    _pick(px, py) {
      this.touched = true;
      const v = this.view;
      let best = null, bestD = 1e9;
      const segDist = (x, y, x1, y1, x2, y2) => {
        const dx = x2 - x1, dy = y2 - y1;
        const len = dx * dx + dy * dy || 1;
        let t = ((x - x1) * dx + (y - y1) * dy) / len;
        t = clamp(t, 0, 1);
        return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
      };
      for (const ch of this.chars) {
        const b = this.iso(ch.x, ch.y, 0);
        const sx = v.x + b.x * v.s, sy = v.y + b.y * v.s;
        const hx = sx, hy = sy - 44 * v.s;
        const d = segDist(px, py, hx, hy, sx, sy + 2);
        const r = Math.max(20, 19 * v.s) + 6;
        if (d < r && d < bestD) { bestD = d; best = ch; }
      }
      if (!best) {
        const w = this.fromScreen(px, py);
        for (const ch of this.chars) {
          const d = ch.desk;
          if (w.x >= d.x - 0.15 && w.x <= d.x + d.w + 0.15 && w.y >= d.y - 0.7 && w.y <= d.y + d.d + 0.15) {
            best = ch; break;
          }
        }
      }
      if (best) {
        this.select(best.id);
        if (this.opts.onSelect) this.opts.onSelect(best.id);
      }
    }

    _hover(p) {
      const v = this.view;
      let h = null;
      for (const ch of this.chars) {
        const b = this.iso(ch.x, ch.y, 0);
        const sx = v.x + b.x * v.s, sy = v.y + b.y * v.s;
        if (Math.hypot(p.x - sx, p.y - (sy - 30 * v.s)) < Math.max(20, 26 * v.s)) { h = ch.id; break; }
      }
      if (h !== this.hover) {
        this.hover = h;
        this.canvas.classList.toggle('hovering', !!h);
      }
    }

    /* ================= 렌더 루프 ================= */
    _loop(t) {
      const now = t / 1000;
      const dt = Math.min(0.05, this.last ? now - this.last : 0.016);
      this.last = now;
      if (!this.rm) this.time += dt;
      this._update();
      this._draw();
      requestAnimationFrame((tt) => this._loop(tt));
    }

    _update() {
      this.view.x = lerp(this.view.x, this.tView.x, 0.16);
      this.view.y = lerp(this.view.y, this.tView.y, 0.16);
      this.view.s = lerp(this.view.s, this.tView.s, 0.16);

      for (const ch of this.chars) {
        if (ch.walk) {
          ch.walk.t += 0; // time-based below
          const w = ch.walk;
          const k = clamp((this.time - w.t0) / w.dur, 0, 1);
          const e = easeInOut(k);
          ch.x = lerp(w.fx, w.tx, e);
          ch.y = lerp(w.fy, w.ty, e);
          if (k >= 1) {
            ch.walk = null;
            if (this.opts.onWalkEnd) this.opts.onWalkEnd(ch.id, w.back);
          }
        }
      }
    }

    /* ================= 그리기 ================= */
    _draw() {
      const ctx = this.ctx;
      const W = this.W, H = this.H;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#f8f1e7');
      bg.addColorStop(0.55, '#f2e6d5');
      bg.addColorStop(1, '#e9d8c2');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const rg = ctx.createRadialGradient(W * 0.5, H * 0.42, 20, W * 0.5, H * 0.42, Math.max(W, H) * 0.72);
      rg.addColorStop(0, 'rgba(255,251,242,.85)');
      rg.addColorStop(1, 'rgba(255,251,242,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, W, H);

      // 은은한 배경 무리 · 점 패턴
      const blob = (x, y, r, col, a) => {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, col);
        g.addColorStop(1, 'rgba(255,248,236,0)');
        ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.restore();
      };
      blob(W * 0.08, H * 0.18, Math.max(W, H) * 0.42, '#ffe0bd', 0.55);
      blob(W * 0.96, H * 0.62, Math.max(W, H) * 0.5, '#f8d8c6', 0.35);
      blob(W * 0.5, H * 0.02, Math.max(W, H) * 0.34, '#fff6e4', 0.6);
      ctx.save();
      ctx.fillStyle = 'rgba(150,110,72,.05)';
      for (let y = 20; y < H; y += 26) {
        for (let x = (y % 52 === 20 ? 20 : 33); x < W; x += 26) {
          ctx.beginPath(); ctx.arc(x, y, 1, 0, TAU); ctx.fill();
        }
      }
      ctx.restore();

      ctx.save();
      ctx.translate(this.view.x, this.view.y);
      ctx.scale(this.view.s, this.view.s);

      // 방 바닥 그림자
      const shc = this.iso(6, 6.3, -0.3);
      const shg = ctx.createRadialGradient(shc.x, shc.y + 34, 30, shc.x, shc.y + 34, 430);
      shg.addColorStop(0, 'rgba(110,74,44,.16)');
      shg.addColorStop(1, 'rgba(110,74,44,0)');
      ctx.fillStyle = shg;
      ctx.beginPath(); ctx.ellipse(shc.x, shc.y + 34, 445, 205, 0, 0, TAU); ctx.fill();

      this._floor(ctx);
      this._rug(ctx);
      this._walls(ctx);

      const list = this._furniture.slice();
      for (const ch of this.chars) list.push({ d: ch.x + ch.y + 0.01, ch });
      list.sort((a, b) => a.d - b.d);
      for (const it of list) {
        if (it.ch) this._character(ctx, it.ch);
        else it.fn(ctx);
      }
      ctx.restore();

      this._bubbles(ctx);
    }

    /* ---- 바닥 ---- */
    _floor(ctx) {
      const A = this.iso(0, 0), B = this.iso(ROOM, 0), C = this.iso(ROOM, ROOM), D = this.iso(0, ROOM);
      // 앞쪽 두 면(두께)
      poly(ctx, [D, C, this.iso(ROOM, ROOM, -0.34), this.iso(0, ROOM, -0.34)], COL.floorEdge);
      poly(ctx, [B, C, this.iso(ROOM, ROOM, -0.34), this.iso(ROOM, 0, -0.34)], COL.floorEdge2);
      // 바닥
      poly(ctx, [A, B, C, D], COL.floorA);

      ctx.save();
      poly(ctx, [A, B, C, D]);
      ctx.clip();
      // 나무결 줄
      for (let y = 0; y < ROOM; y += 0.66) {
        const q = [this.iso(0, y), this.iso(ROOM, y), this.iso(ROOM, y + 0.66), this.iso(0, y + 0.66)];
        const idx = Math.round(y / 0.66);
        poly(ctx, q, idx % 2 ? 'rgba(255,255,255,.055)' : 'rgba(110,74,44,.035)');
        ctx.strokeStyle = 'rgba(135,95,58,.13)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(q[0].x, q[0].y); ctx.lineTo(q[1].x, q[1].y);
        ctx.stroke();
        // 이음새
        const jx = ((idx * 3.7) % 10) + 1;
        ctx.beginPath();
        const j0 = this.iso(jx, y), j1 = this.iso(jx, y + 0.66);
        ctx.moveTo(j0.x, j0.y); ctx.lineTo(j1.x, j1.y);
        ctx.stroke();
      }
      // 벽 그림자
      let gr = ctx.createLinearGradient(0, this.iso(0, 0).y, 0, this.iso(0, 1.7).y);
      gr.addColorStop(0, 'rgba(120,85,52,.13)');
      gr.addColorStop(1, 'rgba(120,85,52,0)');
      poly(ctx, [this.iso(0, 0), this.iso(ROOM, 0), this.iso(ROOM, 1.7), this.iso(0, 1.7)], gr);
      gr = ctx.createLinearGradient(this.iso(0, 0).x, 0, this.iso(1.7, 0).x, 0);
      gr.addColorStop(0, 'rgba(120,85,52,.10)');
      gr.addColorStop(1, 'rgba(120,85,52,0)');
      poly(ctx, [this.iso(0, 0), this.iso(0, ROOM), this.iso(1.7, ROOM), this.iso(1.7, 0)], gr);
      // 창문 빛
      gr = ctx.createLinearGradient(this.iso(0, 3.6).x, 0, this.iso(4.4, 3.6).x, 0);
      gr.addColorStop(0, 'rgba(255,228,168,.34)');
      gr.addColorStop(1, 'rgba(255,228,168,0)');
      poly(ctx, [this.iso(0, 1.9), this.iso(0, 5.5), this.iso(4.4, 6.6), this.iso(4.1, 2.2)], gr);
      ctx.restore();
    }

    _rug(ctx) {
      const c = this.iso(6, 5.55, 0.012);
      const rx = 2.95 * Math.SQRT2 * HW, ry = 2.95 * Math.SQRT2 * HH;
      ellipse(ctx, c.x, c.y, rx, ry, '#eec9b4');
      ellipse(ctx, c.x, c.y, rx * 0.9, ry * 0.9, '#f4d8c6');
      ctx.save();
      ctx.beginPath(); ctx.ellipse(c.x, c.y, rx * 0.9, ry * 0.9, 0, 0, TAU); ctx.clip();
      ctx.strokeStyle = 'rgba(200,135,105,.2)'; ctx.lineWidth = 2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.ellipse(c.x, c.y, rx * 0.78, ry * 0.78, 0, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(214,150,118,.12)';
      ctx.beginPath(); ctx.ellipse(c.x, c.y, rx * 0.62, ry * 0.62, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }

    /* ---- 벽 ---- */
    _walls(ctx) {
      const H = WALL_H;
      // 왼쪽 벽 (x=0)
      const lA = this.iso(0, 0, H), lB = this.iso(0, ROOM, H), lC = this.iso(0, ROOM, 0), lD = this.iso(0, 0, 0);
      let g = ctx.createLinearGradient(lA.x, lA.y, lC.x, lC.y);
      g.addColorStop(0, '#fffaf1'); g.addColorStop(0.6, COL.wallL); g.addColorStop(1, '#f6e9d7');
      poly(ctx, [lD, lC, lB, lA], g);
      // 오른쪽 벽 (y=0)
      const rA = this.iso(ROOM, 0, H), rB = this.iso(0, 0, H), rC = this.iso(0, 0, 0), rD = this.iso(ROOM, 0, 0);
      g = ctx.createLinearGradient(rA.x, rA.y, rC.x, rC.y);
      g.addColorStop(0, '#fdf5e8'); g.addColorStop(0.6, COL.wallR); g.addColorStop(1, '#f4e6d3');
      poly(ctx, [rD, rC, rB, rA], g);

      // 벽 두께(위쪽 캡)
      poly(ctx, [lA, lB, this.iso(0.12, ROOM, H), this.iso(0.12, 0, H)], COL.wallTop);
      poly(ctx, [rA, rB, this.iso(0, 0.12, H), this.iso(ROOM, 0.12, H)], '#e3cbab');
      // 걸레받이
      poly(ctx, [this.iso(0, 0, 0), this.iso(0, ROOM, 0), this.iso(0, ROOM, 0.32), this.iso(0, 0, 0.32)], COL.base);
      poly(ctx, [this.iso(ROOM, 0, 0), this.iso(0, 0, 0), this.iso(0, 0, 0.32), this.iso(ROOM, 0, 0.32)], COL.base);
      // 코너 음영
      g = ctx.createLinearGradient(0, 0, -60, 30);
      g.addColorStop(0, 'rgba(150,110,70,.10)'); g.addColorStop(1, 'rgba(150,110,70,0)');
      poly(ctx, [this.iso(0, 0, H), this.iso(0, 2.2, H), this.iso(0, 2.2, 0), this.iso(0, 0, 0)], g);

      this._window(ctx);
      this._garland(ctx);
      this._wallArt(ctx);
      this._wallShelf(ctx);
      this._plaque(ctx);
    }


    _garland(ctx) {
      // 창문 위쪽 벽에 걸린 파스텔 가랜드
      const y0 = 1.1, y1 = 6.3, z = 4.12, sag = 0.22;
      const n = 9;
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const y = y0 + (y1 - y0) * t;
        const zz = z - Math.sin(Math.PI * t) * sag;
        pts.push({ y, z: zz, p: this.iso(0, y, zz) });
      }
      ctx.strokeStyle = 'rgba(170,130,95,.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      pts.forEach((q, i) => { if (i) ctx.lineTo(q.p.x, q.p.y); else ctx.moveTo(q.p.x, q.p.y); });
      ctx.stroke();
      const cols = ['#ef9a80', '#8ec7ae', '#f0c96a', '#a3b1e0', '#f3b6c0', '#d9b68c'];
      for (let i = 0; i < n; i++) {
        const a = pts[i], b = pts[i + 1];
        const midY = (a.y + b.y) / 2, midZ = (a.z + b.z) / 2;
        const tip = this.iso(0, midY, midZ - 0.26);
        ctx.beginPath();
        ctx.moveTo(a.p.x, a.p.y);
        ctx.lineTo(b.p.x, b.p.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.closePath();
        ctx.fillStyle = cols[i % cols.length];
        ctx.globalAlpha = 0.9;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    _wallPts(y0, y1, z0, z1) {
      return [this.iso(0, y0, z1), this.iso(0, y1, z1), this.iso(0, y1, z0), this.iso(0, y0, z0)];
    }

    _window(ctx) {
      const y0 = 1.85, y1 = 5.55, z0 = 1.0, z1 = 3.22;
      // 프레임
      poly(ctx, this._wallPts(y0 - 0.14, y1 + 0.14, z0 - 0.14, z1 + 0.14), '#ead6bb');
      poly(ctx, this._wallPts(y0, y1, z0, z1), '#fdfbf4');
      // 유리
      const glass = this._wallPts(y0 + 0.06, y1 - 0.06, z0 + 0.06, z1 - 0.06);
      poly(ctx, glass, '#e8f5fb');
      ctx.save();
      poly(ctx, glass); ctx.clip();
      const top = this.iso(0, y0, z1), bot = this.iso(0, y0, z0);
      const sky = ctx.createLinearGradient(0, top.y, 0, bot.y);
      sky.addColorStop(0, '#cfe9f6'); sky.addColorStop(0.65, '#e6f4fa'); sky.addColorStop(1, '#fdf6e6');
      ctx.fillStyle = sky;
      ctx.fillRect(-2000, -2000, 4000, 4000);
      // 해 / 구름 / 언덕
      const c0 = this.iso(0, 3.2, 2.75);
      ellipse(ctx, c0.x - 26, c0.y, 12, 12, 'rgba(255,238,183,.95)');
      ellipse(ctx, c0.x + 20, c0.y - 14, 15, 6, 'rgba(255,255,255,.85)');
      ellipse(ctx, c0.x + 34, c0.y - 12, 10, 5, 'rgba(255,255,255,.8)');
      const hill = this.iso(0, 3.6, 1.55);
      ctx.beginPath();
      ctx.ellipse(hill.x - 40, hill.y + 60, 90, 40, 0, 0, TAU);
      ctx.fillStyle = 'rgba(168,202,160,.55)'; ctx.fill();
      ctx.beginPath();
      ctx.ellipse(hill.x + 60, hill.y + 66, 80, 34, 0, 0, TAU);
      ctx.fillStyle = 'rgba(146,187,142,.45)'; ctx.fill();
      ctx.restore();
      // 창틀 살
      const mullY = (y0 + y1) / 2, mullZ = (z0 + z1) / 2;
      poly(ctx, this._wallPts(mullY - 0.05, mullY + 0.05, z0, z1), '#fffdf8');
      poly(ctx, this._wallPts(y0, y1, mullZ - 0.045, mullZ + 0.045), '#fffdf8');
      // 창턱
      const sill = this.iso(0, y0 - 0.1, z0 - 0.12);
      poly(ctx, [sill, this.iso(0.24, y0 - 0.1, z0 - 0.12), this.iso(0.24, y1 + 0.1, z0 - 0.12), this.iso(0, y1 + 0.1, z0 - 0.12)], '#f0ddc3');
      poly(ctx, [this.iso(0, y0 - 0.1, z0 - 0.12), this.iso(0, y1 + 0.1, z0 - 0.12), this.iso(0, y1 + 0.1, z0 - 0.26), this.iso(0, y0 - 0.1, z0 - 0.26)], '#e0c8a8');
      // 창가 작은 화분
      const p = this.iso(0.14, 5.0, z0 - 0.12);
      ellipse(ctx, p.x, p.y, 9, 5, COL.pot);
      ellipse(ctx, p.x, p.y - 7, 7, 5, COL.green2);
      ellipse(ctx, p.x - 6, p.y - 11, 6, 5, COL.green3);
      ellipse(ctx, p.x + 7, p.y - 10, 6, 5, COL.green1);
    }

    _wallArt(ctx) {
      // 액자 1
      const f1 = { x0: 7.9, x1: 9.0, z0: 1.85, z1: 2.9 };
      poly(ctx, [this.iso(f1.x0, 0, f1.z1), this.iso(f1.x1, 0, f1.z1), this.iso(f1.x1, 0, f1.z0), this.iso(f1.x0, 0, f1.z0)], '#d9b68c');
      poly(ctx, [this.iso(f1.x0 + 0.1, 0, f1.z1 - 0.1), this.iso(f1.x1 - 0.1, 0, f1.z1 - 0.1), this.iso(f1.x1 - 0.1, 0, f1.z0 + 0.1), this.iso(f1.x0 + 0.1, 0, f1.z0 + 0.1)], '#fbeed9');
      let c = this.iso(8.45, 0, 2.35);
      ctx.save();
      ctx.beginPath();
      const q = [this.iso(f1.x0 + 0.1, 0, f1.z1 - 0.1), this.iso(f1.x1 - 0.1, 0, f1.z1 - 0.1), this.iso(f1.x1 - 0.1, 0, f1.z0 + 0.1), this.iso(f1.x0 + 0.1, 0, f1.z0 + 0.1)];
      ctx.moveTo(q[0].x, q[0].y); q.slice(1).forEach((p) => ctx.lineTo(p.x, p.y)); ctx.closePath(); ctx.clip();
      ellipse(ctx, c.x - 12, c.y + 4, 13, 13, '#f3c98c');
      ctx.beginPath(); ctx.ellipse(c.x + 8, c.y + 22, 34, 20, 0, 0, TAU); ctx.fillStyle = '#c98d72'; ctx.fill();
      ctx.beginPath(); ctx.ellipse(c.x - 16, c.y + 24, 28, 16, 0, 0, TAU); ctx.fillStyle = '#a9bfa0'; ctx.fill();
      ctx.restore();

      // 액자 2
      const f2 = { x0: 9.3, x1: 10.3, z0: 2.0, z1: 2.8 };
      poly(ctx, [this.iso(f2.x0, 0, f2.z1), this.iso(f2.x1, 0, f2.z1), this.iso(f2.x1, 0, f2.z0), this.iso(f2.x0, 0, f2.z0)], '#d9b68c');
      poly(ctx, [this.iso(f2.x0 + 0.09, 0, f2.z1 - 0.09), this.iso(f2.x1 - 0.09, 0, f2.z1 - 0.09), this.iso(f2.x1 - 0.09, 0, f2.z0 + 0.09), this.iso(f2.x0 + 0.09, 0, f2.z0 + 0.09)], '#f6e3cb');
      c = this.iso(9.8, 0, 2.4);
      ellipse(ctx, c.x, c.y, 8, 8, '#e8a98e');
      ellipse(ctx, c.x, c.y, 4, 4, '#f6d9c4');
    }

    _wallShelf(ctx) {
      const x0 = 1.6, x1 = 3.5, z = 1.85, dep = 0.24;
      poly(ctx, [this.iso(x0, 0, z), this.iso(x1, 0, z), this.iso(x1, dep, z), this.iso(x0, dep, z)], '#e2bd93');
      poly(ctx, [this.iso(x0, 0, z), this.iso(x1, 0, z), this.iso(x1, 0, z - 0.08), this.iso(x0, 0, z - 0.08)], '#c79b6d');
      // 책 몇 권
      const bks = [['#d98d76', 0.24], ['#8fa8c8', 0.3], ['#e0bf85', 0.22], ['#9dbfa2', 0.26]];
      let bx = x0 + 0.1;
      for (const [col, w] of bks) {
        poly(ctx, [this.iso(bx, 0.04, z + 0.34), this.iso(bx + w, 0.04, z + 0.34), this.iso(bx + w, 0.04, z), this.iso(bx, 0.04, z)], col);
        bx += w + 0.04;
      }
      // 작은 화분
      const c = this.iso(3.15, 0.12, z);
      ellipse(ctx, c.x, c.y, 9, 5, '#d99a72');
      ellipse(ctx, c.x - 4, c.y - 7, 7, 6, COL.green3);
      ellipse(ctx, c.x + 4, c.y - 9, 7, 6, COL.green1);
      ellipse(ctx, c.x, c.y - 12, 6, 5, COL.green2);
    }

    _plaque(ctx) {
      const x0 = 4.7, x1 = 6.8, z0 = 3.62, z1 = 4.16;
      poly(ctx, [this.iso(x0, 0, z1), this.iso(x1, 0, z1), this.iso(x1, 0, z0), this.iso(x0, 0, z0)], '#d9b68c');
      poly(ctx, [this.iso(x0 + 0.07, 0, z1 - 0.07), this.iso(x1 - 0.07, 0, z1 - 0.07), this.iso(x1 - 0.07, 0, z0 + 0.07), this.iso(x0 + 0.07, 0, z0 + 0.07)], '#fdf4e2');
      // 브랜드 점 3개
      const dots = [['#ef8467', 0.5], ['#63b394', 0.82], ['#eab64a', 1.14]];
      for (const [col, dx] of dots) {
        const q = this.iso(x0 + dx, 0, z0 + 0.27);
        ellipse(ctx, q.x, q.y, 3.4, 2.4, col);
      }
      // 작은 조명 점
      ellipse(ctx, this.iso(x0 + 2.4, 0, z0 + 0.2).x, this.iso(x0 + 2.4, 0, z0 + 0.2).y, 2.6, 2, 'rgba(201,106,77,.55)');
    }

    /* ---- 가구 목록 ---- */
    _buildFurniture() {
      const F = [];
      const add = (d, fn) => F.push({ d, fn });

      // 중앙 회의 테이블 주변 의자 (뒤쪽 먼저)
      const chairs = [
        [4.98, 5.05, 'se'], [7.02, 5.05, 'sw'], [4.98, 6.05, 'ne'], [7.02, 6.05, 'nw']
      ];
      for (const [x, y, dir] of chairs) add(x + y, (ctx) => this._chair(ctx, x, y, dir, '#f5e5d2'));
      add(13.6, (ctx) => this._table(ctx));

      // 책상 4개 + 의자
      for (const ch of this.chars) {
        const d = ch.desk;
        add(d.x + 1.55 + d.y - 0.5, (ctx) => this._chair(ctx, d.x + 1.55, d.y - 0.5, 's', '#f7e9d8'));
        add(d.x + d.w + d.y + d.d, (ctx) => this._desk(ctx, ch));
      }

      // 커피바
      add(0.55 + 2.1 + 4.45 + 1.0, (ctx) => this._coffeeBar(ctx));

      // 책장 (오른쪽 벽)
      add(4.6 + 2.6 + 0.28 + 0.5, (ctx) => this._bookshelf(ctx));

      // 프린터
      add(9.5 + 0.85 + 0.7 + 0.7, (ctx) => this._printer(ctx));

      // 화분들
      const plants = [
        [0.72, 10.85, 1.15, 0.4], [11.2, 1.15, 0.95, 1.1], [11.15, 10.8, 1.2, 2.2], [0.55, 8.35, 0.75, 3.0], [10.55, 6.15, 0.85, 4.4]
      ];
      for (const [x, y, s, ph] of plants) add(x + y + s * 0.6, (ctx) => this._plant(ctx, x, y, s, ph));

      // 스탠ד 조명
      add(10.65 + 5.35, (ctx) => this._lamp(ctx, 10.65, 5.35));

      // 러그 위 소품(서류 상자)
      add(3.55 + 4.55, (ctx) => this._boxes(ctx, 3.55, 4.55));

      this._furniture = F;
    }

    _chair(ctx, x, y, dir, col) {
      const p = this.iso(x, y, 0);
      ellipse(ctx, p.x, p.y + 2, 15, 6, 'rgba(96,66,42,.10)');
      // 다리
      ctx.strokeStyle = COL.woodDark; ctx.lineWidth = 2;
      const legs = [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]];
      for (const [lx, ly] of legs) {
        const a = this.iso(x + lx, y + ly, 0.42), b = this.iso(x + lx, y + ly, 0);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      // 좌석
      this._boxAt(ctx, x - 0.3, y - 0.26, 0.6, 0.52, 0.4, 0.1, col, '#efdcc6', '#f8ecdd');
      // 등받이
      const bx = dir === 'n' || dir === 'ne' || dir === 'nw' ? y + 0.24 : y - 0.3;
      this._boxAt(ctx, x - 0.28, bx, 0.56, 0.1, 0.45, 0.55, col, '#eedcc6', '#f9eee0');
      // 쿠션
      const c = this.iso(x, y, 0.51);
      ellipse(ctx, c.x, c.y, 9, 4.5, 'rgba(224,180,150,.55)');
    }

    _boxAt(ctx, x, y, w, d, z0, h, top, front, right) {
      poly(ctx, [this.iso(x + w, y, z0 + h), this.iso(x + w, y + d, z0 + h), this.iso(x + w, y + d, z0), this.iso(x + w, y, z0)], right || shade(top, -14));
      poly(ctx, [this.iso(x, y + d, z0 + h), this.iso(x + w, y + d, z0 + h), this.iso(x + w, y + d, z0), this.iso(x, y + d, z0)], front || shade(top, 6));
      poly(ctx, [this.iso(x, y, z0 + h), this.iso(x + w, y, z0 + h), this.iso(x + w, y + d, z0 + h), this.iso(x, y + d, z0 + h)], top);
    }

    _desk(ctx, ch) {
      const d = ch.desk;
      const p = this.iso(d.x + d.w / 2, d.y + d.d, 0);
      ellipse(ctx, p.x, p.y + 3, d.w * HW * 0.72, 14, 'rgba(96,66,42,.10)');
      // 다리
      ctx.strokeStyle = '#b2875e'; ctx.lineWidth = 3;
      for (const [lx, ly] of [[0.12, 0.12], [d.w - 0.12, 0.12], [0.12, d.d - 0.1], [d.w - 0.12, d.d - 0.1]]) {
        const a = this.iso(d.x + lx, d.y + ly, 0.72), b = this.iso(d.x + lx, d.y + ly, 0);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      // 상판
      this._boxAt(ctx, d.x, d.y, d.w, d.d, 0.72, 0.1, COL.woodTop, '#c08f61', '#a97a4f');
      // 앞면 마감
      this._boxAt(ctx, d.x, d.y + d.d - 0.06, d.w, 0.06, 0.56, 0.16, '#d0a173', '#c19063', '#b0825a');

      // 모니터
      this._monitor(ctx, d.x + 0.22, d.y + 0.16, 0.88, 0.6, 0.82, ch);

      // 키보드
      this._boxAt(ctx, d.x + 0.32, d.y + 0.62, 0.62, 0.22, 0.82, 0.035, '#f2efe9', '#dcd6cc', '#cfc9bf');
      // 마우스
      const mp = this.iso(d.x + 1.06, d.y + 0.72, 0.855);
      ellipse(ctx, mp.x, mp.y, 5, 3, '#efeae2');
      // 머그
      this._mug(ctx, d.x + 1.48, d.y + 0.42, 0.82, ch.color);
      // 서류
      this._boxAt(ctx, d.x + 1.2, d.y + 0.7, 0.34, 0.24, 0.82, 0.03, '#fffdf8', '#f0e8dc', '#e6dccd');
      // 화분
      this._plant(ctx, d.x + d.w - 0.2, d.y + 0.2, 0.42, ch.phase, 0.82);
      // 명패
      this._boxAt(ctx, d.x + 0.24, d.y + d.d - 0.02, 0.45, 0.05, 0.82, 0.1, ch.color, shade(ch.color, 10), ch.colorDark);
    }

    _monitor(ctx, x, y, w, h, zBase, ch) {
      // 스탠드
      this._boxAt(ctx, x + w / 2 - 0.12, y + 0.02, 0.24, 0.16, zBase, 0.04, '#d9d4cc', '#c8c2b9', '#bfb9b0');
      this._boxAt(ctx, x + w / 2 - 0.035, y + 0.05, 0.07, 0.08, zBase + 0.04, 0.2, '#cfc9c0', '#bdb7ae', '#b3ada4');
      // 패널 뒤/옆
      const z0 = zBase + 0.2, z1 = z0 + h;
      poly(ctx, [this.iso(x, y + 0.07, z1), this.iso(x + w, y + 0.07, z1), this.iso(x + w, y + 0.07, z0), this.iso(x, y + 0.07, z0)], '#e9e4dc');
      poly(ctx, [this.iso(x + w, y + 0.07, z1), this.iso(x + w, y + 0.13, z1), this.iso(x + w, y + 0.13, z0), this.iso(x + w, y + 0.07, z0)], '#cdc7be');
      // 화면 (y+0.13 면)
      const s = [this.iso(x + 0.04, y + 0.13, z1 - 0.045), this.iso(x + w - 0.04, y + 0.13, z1 - 0.045), this.iso(x + w - 0.04, y + 0.13, z0 + 0.045), this.iso(x + 0.04, y + 0.13, z0 + 0.045)];
      poly(ctx, s, '#dceef8');
      ctx.save();
      poly(ctx, s); ctx.clip();
      // 화면 UI 흉내
      const q = this.iso(x + 0.1, y + 0.13, z1 - 0.09);
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.fillRect(q.x - 18, q.y + 2, 26, 3);
      ctx.fillStyle = ch.soft;
      ctx.fillRect(q.x - 18, q.y + 8, 16, 10);
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.fillRect(q.x + 2, q.y + 8, 20, 4);
      ctx.fillRect(q.x + 2, q.y + 15, 14, 3);
      const t = (this.time % 2.4) < 1.2 ? 1 : 0;
      ctx.fillStyle = 'rgba(90,140,170,' + (0.4 + t * 0.35) + ')';
      ctx.fillRect(q.x - 18, q.y + 24, 30, 3);
      ctx.restore();
    }

    _mug(ctx, x, y, z, col) {
      const c = this.iso(x, y, z);
      ellipse(ctx, c.x, c.y, 5.5, 2.6, 'rgba(96,66,42,.12)');
      this._cylinder(ctx, x, y, 0.085, 0.13, z, '#fffdf8', '#efe7dc');
      ellipse(ctx, c.x, c.y - 3, 4.4, 2, col);
      // 증기
      if (!this.rm) {
        ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1.4;
        for (let i = 0; i < 2; i++) {
          const ph = this.time * 1.2 + i * 1.6 + x;
          ctx.beginPath();
          ctx.moveTo(c.x - 3 + i * 5, c.y - 7);
          ctx.quadraticCurveTo(c.x - 5 + i * 5 + Math.sin(ph) * 2, c.y - 12, c.x - 2 + i * 5, c.y - 17 - (ph % 2));
          ctx.stroke();
        }
      }
    }

    _cylinder(ctx, x, y, r, h, z0, top, side, bottom) {
      const t = this.iso(x, y, z0 + h), b = this.iso(x, y, z0);
      const rx = r * Math.SQRT2 * HW, ry = r * Math.SQRT2 * HH;
      if (bottom) ellipse(ctx, b.x, b.y + 1, rx, ry, bottom);
      ctx.beginPath();
      ctx.moveTo(t.x - rx, t.y);
      ctx.lineTo(b.x - rx, b.y);
      ctx.quadraticCurveTo(b.x, b.y + ry * 1.33, b.x + rx, b.y);
      ctx.lineTo(t.x + rx, t.y);
      ctx.closePath();
      ctx.fillStyle = side; ctx.fill();
      ellipse(ctx, t.x, t.y, rx, ry, top);
    }

    _table(ctx) {
      const cx = 6, cy = 5.55, r = 1.02;
      const p = this.iso(cx, cy, 0);
      ellipse(ctx, p.x, p.y + 3, r * HW * 1.9, 22, 'rgba(96,66,42,.12)');
      // 다리 기둥
      this._cylinder(ctx, cx, cy, 0.16, 0.6, 0, '#c49a72', '#b08358');
      // 상판
      this._cylinder(ctx, cx, cy, r, 0.1, 0.6, COL.woodTop, '#bd8b5d');
      // 나뭇결
      const t = this.iso(cx, cy, 0.705);
      ctx.save();
      ctx.beginPath(); ctx.ellipse(t.x, t.y, r * Math.SQRT2 * HW, r * Math.SQRT2 * HH, 0, 0, TAU); ctx.clip();
      ctx.strokeStyle = 'rgba(150,100,60,.18)'; ctx.lineWidth = 1;
      for (let i = 1; i <= 3; i++) {
        ctx.beginPath(); ctx.ellipse(t.x, t.y, i * 18, i * 9, 0, 0, TAU); ctx.stroke();
      }
      ctx.restore();
      // 노트북
      this._boxAt(ctx, cx - 0.55, cy - 0.3, 0.62, 0.42, 0.71, 0.03, '#e6e2dc', '#cdc8c2', '#d4cfc9');
      poly(ctx, [this.iso(cx - 0.55, cy + 0.12, 0.74), this.iso(cx + 0.07, cy + 0.12, 0.74), this.iso(cx + 0.07, cy + 0.12, 1.12), this.iso(cx - 0.55, cy + 0.12, 1.12)], '#cfd9e0');
      // 서류
      this._boxAt(ctx, cx + 0.2, cy - 0.12, 0.4, 0.3, 0.71, 0.02, '#fffdf7', '#f1e8da', '#e8dece');
      // 컵 2개
      this._mug(ctx, cx + 0.15, cy + 0.42, 0.71, '#e9b3a0');
      this._mug(ctx, cx + 0.52, cy + 0.2, 0.71, '#a9c8bb');
      // 가운데 작은 화분
      this._plant(ctx, cx + 0.05, cy - 0.55, 0.35, 1.2, 0.71);
    }

    _coffeeBar(ctx) {
      const x = 0.55, y = 4.45, w = 2.1, d = 1.0;
      const p = this.iso(x + w / 2, y + d, 0);
      ellipse(ctx, p.x, p.y + 3, w * HW * 0.7, 14, 'rgba(96,66,42,.11)');
      // 몸체
      this._boxAt(ctx, x, y, w, d, 0, 0.92, '#f6ead8', '#efdfc9', '#e4d0b6');
      // 세로 슬랫
      ctx.strokeStyle = 'rgba(190,150,110,.35)'; ctx.lineWidth = 1.2;
      for (let i = 0.16; i < w; i += 0.16) {
        const a = this.iso(x + i, y + d, 0.86), b = this.iso(x + i, y + d, 0.06);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      // 상판
      this._boxAt(ctx, x - 0.05, y - 0.03, w + 0.1, d + 0.06, 0.92, 0.09, COL.woodTop, '#c39063', '#ad7f55');
      const z = 1.01;
      // 에스프레소 머신
      this._boxAt(ctx, x + 0.18, y + 0.18, 0.62, 0.42, z, 0.42, '#efe9e1', '#3f3a35', '#d6d0c8');
      this._boxAt(ctx, x + 0.28, y + 0.24, 0.18, 0.06, z + 0.42, 0.05, '#dcd6cd', '#c9c3ba', '#bdb7ae');
      const l = this.iso(x + 0.62, y + 0.26, z + 0.28);
      ellipse(ctx, l.x, l.y, 2.2, 2.2, '#8fd0a8');
      // 컵 두 개
      this._mug(ctx, x + 1.2, y + 0.34, z, '#e9b3a0');
      this._mug(ctx, x + 1.48, y + 0.5, z, '#f4d9a8');
      // 유리병/원두
      this._cylinder(ctx, x + 1.72, y + 0.24, 0.13, 0.26, z, '#e7d3b6', '#d5bd9a');
      // 메뉴판 (미니)
      this._boxAt(ctx, x + 0.85, y + 0.16, 0.16, 0.05, z, 0.3, '#4d4034', '#3e3329', '#463a2f');
      // 스툴 2개
      this._stool(ctx, x + 0.55, y + 1.42);
      this._stool(ctx, x + 1.5, y + 1.5);
    }

    _stool(ctx, x, y) {
      const p = this.iso(x, y, 0);
      ellipse(ctx, p.x, p.y + 2, 12, 5, 'rgba(96,66,42,.10)');
      ctx.strokeStyle = '#b2875e'; ctx.lineWidth = 2;
      for (const [lx, ly] of [[-0.16, -0.14], [0.16, -0.14], [0, 0.16]]) {
        const a = this.iso(x + lx, y + ly, 0.6), b = this.iso(x + lx, y + ly, 0);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      this._cylinder(ctx, x, y, 0.27, 0.08, 0.6, '#e3b58c', '#c5976c');
    }

    _bookshelf(ctx) {
      const x = 4.6, y = 0.26, w = 2.6, d = 0.5, h = 3.25;
      // 뒤판
      poly(ctx, [this.iso(x, y + d, h), this.iso(x + w, y + d, h), this.iso(x + w, y + d, 0), this.iso(x, y + d, 0)], '#7d5b43');
      // 옆판
      this._boxAt(ctx, x, y, 0.12, d, 0, h, '#d9ad82', '#c99b6f', '#bd8f64');
      this._boxAt(ctx, x + w - 0.12, y, 0.12, d, 0, h, '#d9ad82', '#c99b6f', '#bd8f64');
      // 선반
      for (const zz of [0.1, 1.05, 2.0, 2.95]) {
        this._boxAt(ctx, x + 0.1, y, w - 0.2, d, zz, 0.08, '#e2b98f', '#d0a578', '#c69a6d');
      }
      this._boxAt(ctx, x, y, w, d, h, 0.12, '#e7c09a', '#d5aa7f', '#c99d72');
      // 책
      const pal = ['#d98d76', '#8fa8c8', '#e0bf85', '#9dbfa2', '#b79ac8', '#e2a9a0', '#7fa9a2'];
      let rnd = 7;
      for (const zz of [0.18, 1.13, 2.08]) {
        let bx = x + 0.22;
        while (bx < x + w - 0.3) {
          rnd = (rnd * 9301 + 49297) % 233280;
          const bw = 0.1 + (rnd / 233280) * 0.1;
          const bh = 0.45 + ((rnd * 7) % 100) / 100 * 0.3;
          const col = pal[Math.floor((rnd / 233280) * pal.length) % pal.length];
          poly(ctx, [this.iso(bx, y + 0.09, zz + bh), this.iso(bx + bw, y + 0.09, zz + bh), this.iso(bx + bw, y + 0.09, zz), this.iso(bx, y + 0.09, zz)], col);
          bx += bw + 0.035;
        }
      }
      // 책장 위 화분
      this._plant(ctx, x + w - 0.45, y + 0.3, 0.55, 2.0, h + 0.12);
      this._plant(ctx, x + 0.45, y + 0.3, 0.45, 4.0, h + 0.12);
    }

    _printer(ctx) {
      const x = 9.5, y = 0.72, w = 0.85, d = 0.7;
      this._boxAt(ctx, x + 0.06, y + 0.06, w - 0.12, d - 0.12, 0, 0.28, '#e4d8c8', '#d6c8b6', '#cbbcA8');
      this._boxAt(ctx, x, y, w, d, 0.28, 0.55, '#fbd9be', '#f2cdae', '#e8c0a0');
      // 종이
      this._boxAt(ctx, x + 0.18, y + 0.06, w - 0.36, 0.1, 0.83, 0.03, '#fffdf8', '#f0e8dc', '#e6dccd');
      const l = this.iso(x + 0.68, y + 0.62, 0.62);
      ellipse(ctx, l.x, l.y, 2, 2, '#8fd0a8');
    }

    _boxes(ctx, x, y) {
      this._boxAt(ctx, x, y, 0.55, 0.45, 0, 0.42, '#e6cfae', '#d8bf9c', '#cdb28d');
      this._boxAt(ctx, x + 0.12, y + 0.1, 0.4, 0.34, 0.42, 0.3, '#efdcc0', '#e2cbaa', '#d7be9b');
      ctx.strokeStyle = 'rgba(150,110,70,.4)'; ctx.lineWidth = 1;
      const a = this.iso(x + 0.32, y + 0.1, 0.72), b = this.iso(x + 0.32, y + 0.55, 0.72);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }

    _plant(ctx, x, y, scale, phase, z0) {
      const z = z0 || 0;
      const p = this.iso(x, y, z);
      const s = scale;
      // 그림자
      if (!z) ellipse(ctx, p.x, p.y + 2, 13 * s, 5 * s, 'rgba(96,66,42,.12)');
      // 화분
      this._cylinder(ctx, x, y, 0.2 * s, 0.3 * s, z, '#e2a67c', '#cf8f64', '#c1855c');
      // 잎
      const sway = this.rm ? 0 : Math.sin(this.time * 1.1 + phase) * 1.6;
      const leaves = 6;
      for (let i = 0; i < leaves; i++) {
        const a = (i / leaves) * TAU + phase * 0.3;
        const lx = p.x + Math.cos(a) * 8 * s + sway;
        const ly = p.y - (12 + Math.sin(i * 2.1) * 6) * s - 4 * s;
        const green = [COL.green1, COL.green2, COL.green3, COL.green4][i % 4];
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(a * 0.5);
        ctx.beginPath();
        ctx.ellipse(0, 0, 7.5 * s, 4.5 * s, 0, 0, TAU);
        ctx.fillStyle = green;
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle = '#6d8f5e'; ctx.lineWidth = 1.2 * s;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 4);
      ctx.lineTo(p.x, p.y - 18 * s - 4);
      ctx.stroke();
    }

    _lamp(ctx, x, y) {
      const p = this.iso(x, y, 0);
      ellipse(ctx, p.x, p.y + 2, 14, 6, 'rgba(96,66,42,.13)');
      this._cylinder(ctx, x, y, 0.22, 0.06, 0, '#cbbfae', '#bcae9c');
      this._cylinder(ctx, x, y, 0.045, 2.1, 0.06, '#c9beb0', '#b4a898');
      // 갓
      const t = this.iso(x, y, 2.35);
      const g = ctx.createLinearGradient(t.x, t.y - 26, t.x, t.y + 6);
      g.addColorStop(0, '#fff2cf'); g.addColorStop(1, '#f0c987');
      ctx.beginPath();
      ctx.moveTo(t.x - 9, t.y - 2);
      ctx.lineTo(t.x - 16, t.y + 15);
      ctx.lineTo(t.x + 16, t.y + 15);
      ctx.lineTo(t.x + 9, t.y - 2);
      ctx.closePath();
      ctx.fillStyle = g; ctx.fill();
      // 빛무리
      if (!this.rm) {
        const glow = ctx.createRadialGradient(t.x, t.y + 14, 2, t.x, t.y + 14, 46);
        glow.addColorStop(0, 'rgba(255,224,160,.30)');
        glow.addColorStop(1, 'rgba(255,224,160,0)');
        ctx.fillStyle = glow;
        ctx.beginPath(); ctx.arc(t.x, t.y + 14, 46, 0, TAU); ctx.fill();
      }
    }

    /* ---- 캐릭터 ---- */
    _character(ctx, ch) {
      const base = this.iso(ch.x, ch.y, 0);
      const moving = !!ch.walk;
      const bob = this.rm ? 0 : (moving ? Math.abs(Math.sin(this.time * 11)) * 2.4 : Math.sin(this.time * 1.9 + ch.phase) * 1.3);
      const step = moving && !this.rm ? Math.sin(this.time * 11) * 3 : 0;
      const x = base.x, y = base.y;

      // 그림자
      ctx.beginPath();
      ctx.ellipse(x, y + 1, 15, 6, 0, 0, TAU);
      ctx.fillStyle = 'rgba(96,66,42,.15)';
      ctx.fill();

      // 선택 링
      if (ch.selected) {
        ctx.save();
        ctx.strokeStyle = ch.color;
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(x, y + 1.5, 19, 7.5, 0, 0, TAU); ctx.stroke();
        ctx.globalAlpha = 0.18;
        ctx.beginPath(); ctx.ellipse(x, y + 1.5, 24, 10, 0, 0, TAU); ctx.fillStyle = ch.color; ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(x, y - bob);

      const pants = shade(ch.shirt, -78);
      // 다리
      ctx.fillStyle = pants;
      rrect(ctx, -7 + step * 0.45, -13, 5.4, 13, 2.4); ctx.fill();
      rrect(ctx, 1.8 - step * 0.45, -13, 5.4, 13, 2.4); ctx.fill();
      // 신발
      ctx.fillStyle = '#4a3c33';
      rrect(ctx, -8.2 + step * 0.45, -3.4, 7, 3.6, 1.8); ctx.fill();
      rrect(ctx, 1.2 - step * 0.45, -3.4, 7, 3.6, 1.8); ctx.fill();

      // 몸통
      const g = ctx.createLinearGradient(0, -36, 0, -10);
      g.addColorStop(0, shade(ch.shirt, 14));
      g.addColorStop(1, shade(ch.shirt, -8));
      ctx.fillStyle = g;
      rrect(ctx, -10.5, -35.5, 21, 26, 8.5); ctx.fill();
      // 그림자
      ctx.fillStyle = 'rgba(80,50,30,.06)';
      rrect(ctx, -10.5, -16, 21, 6.5, 6); ctx.fill();
      // 깃
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.beginPath();
      ctx.moveTo(-4.5, -35.2); ctx.lineTo(0, -30.5); ctx.lineTo(4.5, -35.2); ctx.closePath(); ctx.fill();

      // 팔
      ctx.strokeStyle = shade(ch.shirt, -4);
      ctx.lineWidth = 5.6;
      ctx.lineCap = 'round';
      const wave = ch.selected && !this.rm ? Math.sin(this.time * 8) * 0.35 : 0;
      ctx.beginPath();
      ctx.moveTo(-9.4, -31); ctx.lineTo(-12.6, -19.5);
      ctx.stroke();
      ctx.beginPath();
      if (wave) {
        ctx.moveTo(9.4, -31); ctx.lineTo(14.5, -40 + wave * 6);
      } else {
        ctx.moveTo(9.4, -31); ctx.lineTo(12.6, -19.5);
      }
      ctx.stroke();
      // 손
      ctx.fillStyle = ch.skin;
      ctx.beginPath(); ctx.arc(-12.8, -19, 2.6, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(wave ? 14.6 : 12.8, wave ? -40 + wave * 6 : -19, 2.6, 0, TAU); ctx.fill();

      // 머리
      ctx.fillStyle = ch.skin;
      ctx.beginPath(); ctx.arc(0, -46, 12.2, 0, TAU); ctx.fill();
      // 귀
      ctx.beginPath(); ctx.arc(-11.6, -45, 2.8, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(11.6, -45, 2.8, 0, TAU); ctx.fill();

      this._hair(ctx, ch);

      // 얼굴
      const blink = ((this.time + ch.phase * 1.3) % 4.6) < 0.12 && !this.rm;
      ctx.fillStyle = '#3b302a';
      if (blink) {
        ctx.strokeStyle = '#3b302a'; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(-6, -46.4); ctx.lineTo(-3.4, -46.4); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(3.4, -46.4); ctx.lineTo(6, -46.4); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(-4.8, -46.4, 1.55, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.arc(4.8, -46.4, 1.55, 0, TAU); ctx.fill();
      }
      // 볼
      ctx.fillStyle = 'rgba(255,150,130,.38)';
      ctx.beginPath(); ctx.ellipse(-7.6, -43.4, 2.4, 1.6, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(7.6, -43.4, 2.4, 1.6, 0, 0, TAU); ctx.fill();
      // 입
      ctx.strokeStyle = '#a45c48'; ctx.lineWidth = 1.3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(0, -42.6, 3.1, 0.25 * Math.PI, 0.75 * Math.PI); ctx.stroke();

      this._accessory(ctx, ch);
      ctx.restore();
    }

    _hair(ctx, ch) {
      const col = ch.hair;
      ctx.fillStyle = col;
      // 공통 앞머리
      ctx.beginPath();
      ctx.arc(0, -47.2, 12.4, Math.PI * 0.98, Math.PI * 2.02);
      ctx.lineTo(10.5, -49.5);
      ctx.quadraticCurveTo(0, -43.5, -10.5, -49.5);
      ctx.closePath();
      ctx.fill();
      // 옆머리
      ctx.beginPath(); ctx.ellipse(-10.8, -44, 3.2, 7.5, 0.15, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(10.8, -44, 3.2, 7.5, -0.15, 0, TAU); ctx.fill();

      if (ch.id === 'moa') {
        // 베레모
        ctx.fillStyle = ch.color;
        ctx.beginPath(); ctx.ellipse(-2.5, -57.5, 11.5, 5.6, -0.16, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.ellipse(8.4, -55.6, 4.2, 2.2, -0.3, 0, TAU); ctx.fill();
        ctx.fillStyle = shade(ch.color, -30);
        ctx.beginPath(); ctx.arc(-2.5, -62.4, 1.8, 0, TAU); ctx.fill();
      } else if (ch.id === 'dandan') {
        // 번 헤어 + 안경
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(10.5, -57, 5, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#59493e'; ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.arc(-4.8, -46.4, 4.4, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(4.8, -46.4, 4.4, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-0.4, -46.4); ctx.lineTo(0.4, -46.4); ctx.stroke();
      } else if (ch.id === 'jaejae') {
        // 양갈래 + 헤드폰
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(-10.5, -57.5, 5.2, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.arc(10.5, -57, 5.2, 0, TAU); ctx.fill();
        ctx.strokeStyle = shade(ch.color, -22); ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(0, -47, 13.6, Math.PI * 1.06, Math.PI * 1.94); ctx.stroke();
        ctx.fillStyle = shade(ch.color, -14);
        ctx.beginPath(); ctx.ellipse(-11.9, -45.5, 4.2, 5.6, 0, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.ellipse(11.9, -45.5, 4.2, 5.6, 0, 0, TAU); ctx.fill();
      } else if (ch.id === 'hangyeol') {
        // 단정한 가르마
        ctx.fillStyle = shade(col, 18);
        ctx.beginPath();
        ctx.moveTo(-11, -49); ctx.quadraticCurveTo(-2, -58, 8, -55);
        ctx.quadraticCurveTo(2, -52, -3, -48); ctx.closePath(); ctx.fill();
      }
    }

    _accessory(ctx, ch) {
      if (ch.id === 'hangyeol') {
        // 넥타이
        ctx.fillStyle = ch.colorDark;
        ctx.beginPath();
        ctx.moveTo(-2.2, -30.5); ctx.lineTo(2.2, -30.5); ctx.lineTo(0, -24.5); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.3)';
        ctx.beginPath(); ctx.moveTo(-0.9, -30); ctx.lineTo(0, -25); ctx.lineTo(0.9, -30); ctx.closePath(); ctx.fill();
      }
      if (ch.id === 'moa') {
        // 목걸이
        ctx.strokeStyle = '#f2c14e'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(0, -34, 5, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
      }
      if (ch.id === 'dandan') {
        // 목에 건 안경줄? 작은 클립
        ctx.fillStyle = '#e8e2d8';
        rrect(ctx, -6, -33.5, 12, 3, 1.5); ctx.fill();
      }
      if (ch.id === 'jaejae') {
        // 마이크? 아니고 작은 리본
        ctx.fillStyle = '#e8846c';
        ctx.beginPath(); ctx.arc(0, -33, 2.2, 0, TAU); ctx.fill();
      }
    }

    /* ---- 말풍선 ---- */
    _bubbles(ctx) {
      const W = this.W, H = this.H;
      ctx.save();
      ctx.font = '600 12.5px ' + FONT;
      const now = performance.now();
      const items = [];

      for (const ch of this.chars) {
        if (!ch.bubble && !ch.typing) continue;
        const b = this.iso(ch.x, ch.y, 0);
        const sx = this.view.x + b.x * this.view.s;
        const sy = this.view.y + b.y * this.view.s - 60 * this.view.s;
        let alpha = 1;
        if (ch.bubble) {
          const bb = ch.bubble;
          alpha = Math.min(1, (now - bb.at) / 180, (bb.until - now) / 320);
          if (alpha <= 0) { if (now > bb.until) ch.bubble = null; continue; }
        }
        const typing = ch.typing && !ch.bubble;
        let lines = null, w = 58, h = 34;
        if (!typing) {
          const maxW = Math.min(172, W - 56);
          lines = this._wrap(ctx, ch.bubble.text, maxW);
          let tw = 0;
          for (const l of lines) tw = Math.max(tw, ctx.measureText(l).width);
          w = Math.min(W - 16, tw + 24 + 12);
          h = lines.length * 17.5 + 18;
        }
        items.push({ ch, sx, sy, w, h, lines, typing, alpha });
      }

      // 앞쪽(화면 아래) 캐릭터부터 자리를 잡고, 겹치면 위로 쌓는다
      items.sort((a, b) => b.sy - a.sy);
      const placed = [];
      for (const it of items) {
        let bx = clamp(it.sx - it.w / 2, 8, Math.max(8, W - it.w - 8));
        let by = it.sy - it.h - 10;
        for (let k = 0; k < 8; k++) {
          const hit = placed.find((r) => !(bx + it.w < r.x - 5 || bx > r.x + r.w + 5 || by + it.h < r.y - 6 || by > r.y + r.h + 6));
          if (!hit) break;
          by = hit.y - it.h - 8;
        }
        by = clamp(by, 6, Math.max(6, H - it.h - 8));
        placed.push({ x: bx, y: by, w: it.w, h: it.h });

        ctx.globalAlpha = clamp(it.alpha, 0, 1);
        this._bubbleBox(ctx, bx, by, it.w, it.h, it.sx, it.ch.color);

        if (it.typing) {
          const t = now / 320;
          for (let i = 0; i < 3; i++) {
            const o = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t + i * 0.8));
            ctx.fillStyle = 'rgba(110,90,72,' + o + ')';
            ctx.beginPath(); ctx.arc(bx + 18 + i * 11, by + it.h / 2, 2.6, 0, TAU); ctx.fill();
          }
          continue;
        }

        ctx.fillStyle = '#4a3a2e';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        let ty = by + 9;
        for (const l of it.lines) {
          ctx.fillText(l, bx + 21, ty + 1);
          ty += 17.5;
        }
        ctx.fillStyle = it.ch.color;
        rrect(ctx, bx + 6, by + 8, 3, it.h - 16, 1.5);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    _bubbleBox(ctx, bx, by, w, h, tailX, color) {
      ctx.save();
      ctx.shadowColor = 'rgba(84,58,36,.18)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;
      rrect(ctx, bx, by, w, h, 12);
      ctx.fillStyle = 'rgba(255,253,248,.97)';
      ctx.fill();
      ctx.restore();
      // 꼬리
      const tx = clamp(tailX, bx + 18, bx + w - 18);
      ctx.beginPath();
      ctx.moveTo(tx - 7, by + h - 1);
      ctx.lineTo(tx + 7, by + h - 1);
      ctx.lineTo(tx, by + h + 9);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,253,248,.97)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(150,112,80,.12)';
      ctx.lineWidth = 1;
      rrect(ctx, bx, by, w, h, 12); ctx.stroke();
    }

    _wrap(ctx, text, maxW) {
      const words = String(text).split(/\s+/);
      const lines = [];
      let line = '';
      for (const w of words) {
        const test = line ? line + ' ' + w : w;
        if (ctx.measureText(test).width > maxW && line) {
          lines.push(line);
          line = w;
          if (lines.length >= 3) break;
        } else {
          line = test;
        }
      }
      if (line && lines.length < 3) lines.push(line);
      if (lines.length === 3) {
        const last = lines[2];
        if (ctx.measureText(last).width > maxW) {
          let cut = last;
          while (cut.length > 4 && ctx.measureText(cut + '…').width > maxW) cut = cut.slice(0, -1);
          lines[2] = cut + '…';
        }
      }
      return lines.length ? lines : ['…'];
    }
  }

  window.OfficeScene = OfficeScene;
})();
