/*
 * Pittore della scena. Legge lo stato di OrchardSim e lo disegna su Canvas 2D:
 * lo sfondo è pre-renderizzato, mentre albero, foglie, mele, animali, oggetti
 * e particelle seguono ogni frame i nodi del motore fisico.
 */
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const hash = (n) => {
    const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  function pseudo(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  const LEAF_PALETTE = ['#234b36', '#2e5b3e', '#3b6a44', '#4b7948', '#5e8850', '#749957', '#8fa761'];
  const APPLE_STYLES = [
    { hi: '#ffad79', mid: '#e15b3d', lo: '#a33127', deep: '#6f1f1d', leaf: '#537545' },
    { hi: '#ffc381', mid: '#de7b3e', lo: '#a24d27', deep: '#6e311c', leaf: '#607f4b' },
    { hi: '#ff9a77', mid: '#d9493c', lo: '#922932', deep: '#611b25', leaf: '#4d7143' },
  ];
  const TRAIL_AGE = 0.2;

  class OrchardRenderer {
    constructor(canvas, sim) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.sim = sim;
      this.dpr = 1;
      this.w = 0;
      this.h = 0;
      this.camera = { x: 0, groundY: 0, scale: 1, panel: true };
      this.panelOpen = true;
      this.physicsView = false;
      this.tool = 'shake';
      this.pointer = { x: 0, y: 0, inside: false };
      this.trails = new Map();
      this.grass = [];
      this.bg = document.createElement('canvas');
      this.bgCtx = this.bg.getContext('2d');
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(1, rect.width || window.innerWidth);
      const h = Math.max(1, rect.height || window.innerHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (w === this.w && h === this.h && dpr === this.dpr) return;
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this._updateCamera();
      this._rebuildBackground();
      this._buildGrass();
    }

    setPanelOpen(open) {
      this.panelOpen = !!open;
      this._updateCamera();
      this._rebuildBackground();
      this._buildGrass();
    }

    /* La camera lascia spazio al titolo a sinistra e al quaderno a destra
     * quando lo schermo è abbastanza largo; sotto i 1100 px il quaderno
     * diventa un cassetto e l'albero usa tutta la larghezza. */
    _updateCamera() {
      const w = this.w, h = this.h;
      const panelVisible = this.panelOpen && w >= 1100;
      let leftReserve = 0, rightReserve = 0, groundY, scale, originX;
      if (w < 760) {
        groundY = h * 0.79;
        scale = Math.min(groundY / 5.92, (w - 14) / 6.25);
        originX = w * 0.5;
      } else if (w < 1100) {
        leftReserve = Math.min(176, w * 0.16);
        groundY = h * 0.84;
        const avail = w - leftReserve - 14;
        scale = Math.min(groundY / 5.92, avail / 6.25);
        originX = leftReserve + avail * 0.5;
      } else {
        leftReserve = Math.min(230, w * 0.17);
        rightReserve = panelVisible ? 374 : 0;
        groundY = h * 0.84;
        const avail = w - leftReserve - rightReserve;
        scale = Math.min(groundY / 5.92, avail / 6.5);
        originX = leftReserve + avail * 0.5;
      }
      this.camera = { x: originX, groundY, scale, panel: panelVisible };
    }

    worldToScreen(x, y) {
      return { x: this.camera.x + x * this.camera.scale, y: this.camera.groundY - y * this.camera.scale };
    }

    screenToWorld(x, y) {
      return { x: (x - this.camera.x) / this.camera.scale, y: (this.camera.groundY - y) / this.camera.scale };
    }

    /* ---- Sfondo statico -------------------------------------------- */

    _rebuildBackground() {
      const ctx = this.bgCtx, w = this.w, h = this.h, gy = this.camera.groundY, s = this.camera.scale;
      this.bg.width = Math.round(w * this.dpr);
      this.bg.height = Math.round(h * this.dpr);
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const rnd = pseudo(0x0c70a);

      /* Cielo chiaro di prima mattina, con il sole basso a destra. */
      let g = ctx.createLinearGradient(0, 0, 0, gy + 30);
      g.addColorStop(0, '#d8e5e3');
      g.addColorStop(0.36, '#e6ede5');
      g.addColorStop(0.7, '#f0ebdb');
      g.addColorStop(1, '#f4e0c8');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      const sunX = clamp(this.camera.x + 2.0 * s, w * 0.6, w * 0.86);
      const sunY = Math.max(58, gy - 4.78 * s);
      let halo = ctx.createRadialGradient(sunX, sunY, 3, sunX, sunY, Math.max(130, s * 2.3));
      halo.addColorStop(0, 'rgba(255,249,226,0.98)');
      halo.addColorStop(0.16, 'rgba(255,242,209,0.62)');
      halo.addColorStop(0.5, 'rgba(255,233,196,0.19)');
      halo.addColorStop(1, 'rgba(255,233,196,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(sunX - s * 2.4, sunY - s * 2.4, s * 4.8, s * 4.8);
      const sunR = clamp(s * 0.34, 24, 54);
      const disc = ctx.createRadialGradient(sunX - sunR * 0.25, sunY - sunR * 0.25, sunR * 0.1, sunX, sunY, sunR);
      disc.addColorStop(0, '#fffdf0');
      disc.addColorStop(0.6, '#fff1ce');
      disc.addColorStop(1, 'rgba(255,227,174,0.55)');
      ctx.fillStyle = disc;
      ctx.beginPath(); ctx.arc(sunX, sunY, sunR, 0, TAU); ctx.fill();

      /* Velature di nuvole appena accennate. */
      const cloud = (cx, cy, cw, ch, alpha) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#fbf7ec';
        ctx.beginPath();
        ctx.ellipse(cx, cy, cw, ch, 0, 0, TAU);
        ctx.ellipse(cx - cw * 0.5, cy + ch * 0.3, cw * 0.55, ch * 0.62, 0, 0, TAU);
        ctx.ellipse(cx + cw * 0.52, cy + ch * 0.25, cw * 0.6, ch * 0.58, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      };
      cloud(w * 0.14, gy * 0.2, Math.max(55, w * 0.065), Math.max(8, gy * 0.018), 0.42);
      cloud(w * 0.47, gy * 0.13, Math.max(48, w * 0.045), Math.max(7, gy * 0.013), 0.32);
      cloud(w * 0.81, gy * 0.26, Math.max(60, w * 0.07), Math.max(8, gy * 0.016), 0.3);

      /* Colline morbide, tre profondità. */
      this._hillBand(ctx, gy - 44, Math.max(32, s * 0.34), '#c7d2bb', 0.9, 1.15, 0.5, h);
      this._hillBand(ctx, gy - 18, Math.max(28, s * 0.29), '#aebfa2', 0.8, 1.7, 2.3, h);
      this._hillBand(ctx, gy + 4, Math.max(20, s * 0.2), '#94aa86', 0.68, 2.2, 4.4, h);

      /* Prato. */
      g = ctx.createLinearGradient(0, gy, 0, h);
      g.addColorStop(0, '#a2b37c');
      g.addColorStop(0.18, '#849c68');
      g.addColorStop(0.58, '#627e55');
      g.addColorStop(1, '#425e43');
      ctx.fillStyle = g;
      ctx.fillRect(0, gy, w, h - gy);
      g = ctx.createLinearGradient(0, gy, 0, gy + 34);
      g.addColorStop(0, 'rgba(246,233,197,0.46)');
      g.addColorStop(1, 'rgba(246,233,197,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, gy, w, 34);

      /* Chiazza di sole sull'erba sotto la chioma. */
      ctx.save();
      ctx.translate(this.camera.x + s * 0.1, gy + (h - gy) * 0.34);
      ctx.scale(1, 0.3);
      const patch = ctx.createRadialGradient(0, 0, 10, 0, 0, s * 2.8);
      patch.addColorStop(0, 'rgba(214,206,137,0.25)');
      patch.addColorStop(0.55, 'rgba(195,191,124,0.11)');
      patch.addColorStop(1, 'rgba(195,191,124,0)');
      ctx.fillStyle = patch;
      ctx.beginPath(); ctx.arc(0, 0, s * 2.8, 0, TAU); ctx.fill();
      ctx.restore();

      /* Piccoli meli lontani lungo l'orizzonte. */
      const farCount = Math.max(5, Math.round(w / 190));
      for (let i = 0; i < farCount; i++) {
        const fx = (i + 0.35 + rnd() * 0.3) * (w / farCount);
        const fs = s * (0.3 + rnd() * 0.18);
        const fy = gy - 6 - rnd() * 6;
        ctx.save();
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = '#6e6655';
        ctx.fillRect(fx - fs * 0.025, fy - fs * 0.8, fs * 0.05, fs * 0.8);
        ctx.fillStyle = '#819b7e';
        ctx.beginPath();
        ctx.ellipse(fx, fy - fs * 1.18, fs * 0.62, fs * 0.55, 0, 0, TAU);
        ctx.ellipse(fx - fs * 0.3, fy - fs * 0.95, fs * 0.42, fs * 0.38, 0, 0, TAU);
        ctx.ellipse(fx + fs * 0.34, fy - fs * 0.92, fs * 0.4, fs * 0.36, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }

      /* Filari d'erba e fiori selvatici sul prato. */
      const grassCount = Math.min(420, Math.round(w * (h - gy) / 760));
      for (let i = 0; i < grassCount; i++) {
        const gx = rnd() * w;
        const depth = Math.pow(rnd(), 0.75);
        const gyy = gy + 4 + depth * (h - gy);
        const len = (3 + rnd() * 9) * (0.45 + depth * 1.25) * (h / 900);
        ctx.strokeStyle = rnd() < 0.45 ? 'rgba(50,80,51,0.34)' : rnd() < 0.5 ? 'rgba(202,212,154,0.3)' : 'rgba(130,157,103,0.42)';
        ctx.lineWidth = 0.8 + depth * 0.7;
        ctx.beginPath();
        ctx.moveTo(gx, gyy);
        ctx.quadraticCurveTo(gx + (rnd() - 0.5) * len, gyy - len * 0.55, gx + (rnd() - 0.5) * len * 1.5, gyy - len);
        ctx.stroke();
      }
      for (let i = 0; i < Math.round(26 + w / 90); i++) {
        const fx = rnd() * w;
        const depth = 0.25 + rnd() * 0.7;
        const fy = gy + 14 + depth * (h - gy) * 0.84;
        const r = 1.1 + rnd() * 1.8;
        ctx.fillStyle = rnd() < 0.58 ? 'rgba(250,242,212,0.66)' : 'rgba(239,201,106,0.68)';
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI / 2 + 0.4;
          ctx.beginPath(); ctx.arc(fx + Math.cos(a) * r, fy + Math.sin(a) * r * 0.7, r * 0.72, 0, TAU); ctx.fill();
        }
        ctx.fillStyle = 'rgba(200,145,53,0.8)';
        ctx.beginPath(); ctx.arc(fx, fy, r * 0.62, 0, TAU); ctx.fill();
      }

      /* Qualche sasso e ciuffo sul bordo del prato. */
      for (let i = 0; i < 26; i++) {
        const px = rnd() * w;
        const py = gy + 16 + rnd() * (h - gy) * 0.85;
        ctx.fillStyle = rnd() < 0.5 ? 'rgba(77,100,64,0.32)' : 'rgba(119,133,92,0.3)';
        ctx.beginPath();
        ctx.ellipse(px, py, 4 + rnd() * 14, 1.4 + rnd() * 2.4, rnd() * 0.5, 0, TAU);
        ctx.fill();
      }
    }

    _hillBand(ctx, base, amp, color, alpha, freq, phase, floor) {
      const w = this.w;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, floor);
      const k = (TAU * freq) / Math.max(w, 1);
      for (let x = 0; x <= w + 24; x += 24) {
        const y = base - amp * (0.5 + 0.38 * Math.sin(x * k + phase) + 0.12 * Math.sin(x * k * 2.2 + phase * 1.6));
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, floor);
      ctx.closePath();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }

    _buildGrass() {
      const w = this.w, h = this.h, rnd = pseudo(0x6a55);
      const list = [];
      const mobile = w < 760;
      const count = mobile ? 24 : 42;
      for (let i = 0; i < count; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        let x;
        if (side < 0) x = -12 + rnd() * w * (mobile ? 0.24 : 0.2);
        else x = w * (mobile ? 0.82 : 0.86) + rnd() * w * (mobile ? 0.18 : 0.17);
        list.push({
          x,
          height: (mobile ? 24 : 38) + rnd() * (mobile ? 34 : 62),
          lean: (rnd() - 0.5) * 0.9 + (side < 0 ? 0.22 : -0.22),
          width: 1.2 + rnd() * 1.6,
          tone: rnd(),
          phase: rnd() * TAU,
          flower: rnd() < 0.13,
          flowerTone: rnd() < 0.5 ? '#f4e8c6' : '#efc263',
        });
      }
      // ciuffi bassi lungo il margine inferiore, fuori dal dock
      for (let i = 0; i < (mobile ? 16 : 34); i++) {
        const x = rnd() * w;
        list.push({
          x, height: 14 + rnd() * 26, lean: (rnd() - 0.5) * 0.7, width: 1 + rnd() * 1.2,
          tone: 0.25 + rnd() * 0.7, phase: rnd() * TAU, flower: false, low: true,
        });
      }
      this.grass = list;
    }

    /* ---- Scena dinamica -------------------------------------------- */

    render() {
      if (!this.w || !this.h) return;
      const ctx = this.ctx, sim = this.sim, time = sim.time;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.w, this.h);
      ctx.drawImage(this.bg, 0, 0, this.w, this.h);
      this._drawTreeShadow(ctx);
      this._drawLeafLayer(ctx, true, time);
      this._drawBranches(ctx);
      this._drawLeafLayer(ctx, false, time);
      if (this.physicsView) this._drawPhysicsOverlay(ctx);
      this._drawApples(ctx);
      this._drawAnimals(ctx);
      this._drawProjectiles(ctx);
      this._drawParticles(ctx);
      this._drawForeground(ctx, time);
      this._drawPointerPreview(ctx);
    }

    _drawTreeShadow(ctx) {
      const gy = this.camera.groundY, s = this.camera.scale, w = this.w;
      const top = this.sim.nodes[this.sim.trunk[this.sim.trunk.length - 1]];
      const shift = (top.x - top.restX) * s * 0.7;
      ctx.save();
      ctx.translate(this.camera.x + s * 0.08 + shift, gy + 10);
      ctx.scale(1, 0.2);
      const shadow = ctx.createRadialGradient(0, 0, s * 0.15, 0, 0, s * 2.55);
      shadow.addColorStop(0, 'rgba(30,48,32,0.42)');
      shadow.addColorStop(0.5, 'rgba(31,48,33,0.3)');
      shadow.addColorStop(1, 'rgba(31,48,33,0)');
      ctx.fillStyle = shadow;
      ctx.beginPath(); ctx.arc(0, 0, s * 2.6, 0, TAU); ctx.fill();
      ctx.restore();
      // ombra più raccolta accanto al piede del tronco
      ctx.save();
      ctx.translate(this.camera.x - s * 0.25, gy + 17);
      ctx.scale(1, 0.22);
      const base = ctx.createRadialGradient(0, 0, 2, 0, 0, s * 1.05);
      base.addColorStop(0, 'rgba(25,39,27,0.38)');
      base.addColorStop(1, 'rgba(25,39,27,0)');
      ctx.fillStyle = base;
      ctx.beginPath(); ctx.arc(0, 0, s * 1.05, 0, TAU); ctx.fill();
      ctx.restore();
    }

    _drawRootFlare(ctx) {
      const root = this.worldToScreen(0, 0);
      const s = this.camera.scale;
      ctx.save();
      ctx.lineCap = 'round';
      // radici laterali
      ctx.strokeStyle = '#4a3527';
      const rootLen = Math.min(18, s * 0.14);
      ctx.lineWidth = Math.max(2.5, s * 0.075);
      ctx.beginPath();
      ctx.moveTo(root.x - 2, root.y - 11);
      ctx.quadraticCurveTo(root.x - s * 0.27, root.y + 1, root.x - s * 0.52, root.y + rootLen);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(root.x + 2, root.y - 10);
      ctx.quadraticCurveTo(root.x + s * 0.3, root.y + 1, root.x + s * 0.6, root.y + rootLen * 1.08);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(30,22,16,0.32)';
      ctx.lineWidth = Math.max(2, s * 0.035);
      ctx.beginPath();
      ctx.moveTo(root.x - 3, root.y - 7);
      ctx.quadraticCurveTo(root.x - s * 0.26, root.y + 4, root.x - s * 0.46, root.y + rootLen);
      ctx.moveTo(root.x + 5, root.y - 6);
      ctx.quadraticCurveTo(root.x + s * 0.3, root.y + 4, root.x + s * 0.54, root.y + rootLen * 1.08);
      ctx.stroke();
      const g = ctx.createLinearGradient(root.x - s * 0.4, 0, root.x + s * 0.4, 0);
      g.addColorStop(0, '#4b3628');
      g.addColorStop(0.55, '#654a37');
      g.addColorStop(1, '#866244');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(root.x, root.y + 1, s * 0.35, s * 0.085, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    _drawBranches(ctx) {
      const nodes = this.sim.nodes, edges = this.sim.edges, s = this.camera.scale;
      // Il legno disegnato resta più snello del raggio fisico, che include la corteccia.
      const visualWidth = (e) => {
        const base = e.radiusA + e.radiusB;
        return e.order === 0 ? base * 0.8 : e.order === 1 ? base * 0.9 : base;
      };
      this._drawRootFlare(ctx);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      /* 1. Ombra morbida proiettata in basso a destra. */
      ctx.strokeStyle = 'rgba(31,25,19,0.2)';
      for (let i = 1; i < edges.length; i++) {
        const e = edges[i];
        if (e.order > 1) continue;
        const A = this.worldToScreen(nodes[e.a].x, nodes[e.a].y);
        const B = this.worldToScreen(nodes[e.b].x, nodes[e.b].y);
        ctx.lineWidth = Math.max(1.5, visualWidth(e) * s + 2.2);
        ctx.beginPath();
        ctx.moveTo(A.x + 3.4, A.y + 4.8);
        ctx.lineTo(B.x + 3.4, B.y + 4.8);
        ctx.stroke();
      }

      /* 2. Corteccia: un unico gradiente caldo da sinistra a destra. */
      const bark = ctx.createLinearGradient(0, 0, this.w, 0);
      bark.addColorStop(0, '#4a3629');
      bark.addColorStop(0.42, '#5e4534');
      bark.addColorStop(0.78, '#73543c');
      bark.addColorStop(1, '#94704e');
      ctx.strokeStyle = bark;
      for (let i = 1; i < edges.length; i++) {
        const e = edges[i];
        const A = this.worldToScreen(nodes[e.a].x, nodes[e.a].y);
        const B = this.worldToScreen(nodes[e.b].x, nodes[e.b].y);
        ctx.lineWidth = Math.max(1.2, visualWidth(e) * s);
        ctx.beginPath();
        ctx.moveTo(A.x, A.y);
        ctx.lineTo(B.x, B.y);
        ctx.stroke();
      }

      /* 3. Luce radente sul fianco rivolto al sole. */
      const light = ctx.createLinearGradient(0, 0, this.w, 0);
      light.addColorStop(0, 'rgba(244,214,164,0.04)');
      light.addColorStop(0.5, 'rgba(246,218,172,0.2)');
      light.addColorStop(1, 'rgba(255,236,196,0.46)');
      ctx.strokeStyle = light;
      for (let i = 1; i < edges.length; i++) {
        const e = edges[i];
        const A = this.worldToScreen(nodes[e.a].x, nodes[e.a].y);
        const B = this.worldToScreen(nodes[e.b].x, nodes[e.b].y);
        const width = visualWidth(e) * s;
        ctx.lineWidth = Math.max(0.7, width * 0.25);
        ctx.beginPath();
        ctx.moveTo(A.x - width * 0.1, A.y - width * 0.12);
        ctx.lineTo(B.x - width * 0.1, B.y - width * 0.12);
        ctx.stroke();
      }

      /* 4. Fessure, lenticelle e venature seguono i rami più grossi. */
      for (let i = 1; i < edges.length; i++) {
        const e = edges[i];
        const A = this.worldToScreen(nodes[e.a].x, nodes[e.a].y);
        const B = this.worldToScreen(nodes[e.b].x, nodes[e.b].y);
        const width = visualWidth(e) * s;
        if (width < 4.5) continue;
        const dx = B.x - A.x, dy = B.y - A.y;
        const len = Math.hypot(dx, dy) || 1;
        const tx = dx / len, ty = dy / len, nx = -ty, ny = tx;
        const lines = clamp(Math.round(width / 11) + 1, 1, 4);
        for (let k = 0; k < lines; k++) {
          const u0 = 0.08 + hash(i * 7.1 + k * 3.7) * 0.5;
          const u1 = Math.min(0.96, u0 + 0.16 + hash(i * 2.3 + k) * 0.28);
          const off = (hash(i * 5.3 + k * 9.1) - 0.5) * width * 0.48;
          const dark = hash(i + k * 13.7) < 0.62;
          ctx.strokeStyle = dark ? 'rgba(32,23,17,0.32)' : 'rgba(244,215,168,0.16)';
          ctx.lineWidth = Math.max(0.7, width * 0.032);
          ctx.beginPath();
          ctx.moveTo(A.x + dx * u0 + nx * off, A.y + dy * u0 + ny * off);
          const c1 = off + (hash(i + k) - 0.5) * width * 0.14;
          ctx.quadraticCurveTo(
            A.x + dx * ((u0 + u1) * 0.5) + nx * c1,
            A.y + dy * ((u0 + u1) * 0.5) + ny * c1,
            A.x + dx * u1 + nx * off * 0.8,
            A.y + dy * u1 + ny * off * 0.8
          );
          ctx.stroke();
        }
        if (e.order === 0 && width > 16) {
          for (let k = 0; k < 2; k++) {
            const u = 0.28 + hash(i * 3.1 + k * 4.4) * 0.48;
            const off = (hash(i * 6.7 + k) - 0.5) * width * 0.42;
            const l = width * (0.09 + hash(i + k * 2.2) * 0.06);
            ctx.strokeStyle = 'rgba(238,209,166,0.2)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(A.x + dx * u - tx * l + nx * off, A.y + dy * u - ty * l + ny * off);
            ctx.lineTo(A.x + dx * u + tx * l + nx * off, A.y + dy * u + ty * l + ny * off);
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }

    _drawLeafLayer(ctx, back, time) {
      const sim = this.sim, nodes = sim.nodes, edges = sim.edges, s = this.camera.scale;
      const breeze = sim.breeze;
      const alpha = this.physicsView ? (back ? 0.26 : 0.38) : (back ? 0.9 : 0.97);
      ctx.save();
      ctx.globalAlpha = alpha;
      for (let ci = 0; ci < sim.clusters.length; ci++) {
        const cl = sim.clusters[ci];
        if (cl.back !== back) continue;
        const e = edges[cl.edge];
        const A = nodes[e.a], B = nodes[e.b];
        const wx = A.x + (B.x - A.x) * cl.t;
        const wy = A.y + (B.y - A.y) * cl.t;
        const base = this.worldToScreen(wx, wy);
        const dxS = (B.x - A.x) * s, dyS = -(B.y - A.y) * s;
        const lenS = Math.hypot(dxS, dyS) || 1;
        const nx = -dyS / lenS, ny = dxS / lenS;
        const ax = base.x + nx * cl.off * s;
        const ay = base.y + ny * cl.off * s;
        const edgeAngle = Math.atan2(dyS, dxS);
        const avx = A.vx + (B.vx - A.vx) * cl.t;
        const avy = A.vy + (B.vy - A.vy) * cl.t;
        const sway =
          Math.sin(time * 1.42 + cl.phase) * (0.024 + breeze * 0.07) +
          Math.sin(time * 2.9 + cl.phase * 1.7) * breeze * 0.026 +
          Math.sin(time * 6.8 + ax * 0.012) * breeze * 0.008 +
          clamp(avx * 0.15 - avy * 0.05, -0.36, 0.36);
        const kick = cl.kick * Math.sin(time * 24 + cl.phase * 2.3) * 0.55;
        for (let li = 0; li < cl.leaves.length; li++) {
          const lf = cl.leaves[li];
          const flutter = Math.sin(time * 3.6 + lf.phase) * breeze * 0.035 +
            cl.kick * Math.sin(time * 21 + lf.phase * 1.8) * 0.34;
          const ang = edgeAngle + lf.ang * 0.82 + sway + kick + flutter;
          const len = lf.len * s;
          const wid = lf.width * s;
          const ox = Math.cos(ang) * lf.offset * s;
          const oy = Math.sin(ang) * lf.offset * s;
          ctx.save();
          ctx.translate(ax + ox, ay + oy);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.bezierCurveTo(len * 0.24, -wid, len * 0.72, -wid * 0.8, len, 0);
          ctx.bezierCurveTo(len * 0.7, wid * 0.7, len * 0.23, wid * 0.72, 0, 0);
          ctx.fillStyle = LEAF_PALETTE[clamp(lf.tone, 0, LEAF_PALETTE.length - 1)];
          ctx.fill();
          // metà superiore illuminata e nervatura centrale
          ctx.beginPath();
          ctx.moveTo(len * 0.08, 0);
          ctx.bezierCurveTo(len * 0.3, -wid * 0.74, len * 0.68, -wid * 0.64, len * 0.92, -wid * 0.04);
          ctx.strokeStyle = 'rgba(224,234,186,0.19)';
          ctx.lineWidth = Math.max(0.6, s * 0.007);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(len * 0.04, 0);
          ctx.lineTo(len * 0.93, 0);
          ctx.strokeStyle = lf.tone < 3 ? 'rgba(15,40,28,0.36)' : 'rgba(29,60,38,0.28)';
          ctx.lineWidth = Math.max(0.55, s * 0.006);
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    _heatColor(t) {
      t = clamp(t, 0, 1);
      let a, b, u;
      if (t < 0.5) { a = [70, 168, 137]; b = [239, 187, 82]; u = t / 0.5; }
      else { a = [239, 187, 82]; b = [224, 83, 58]; u = (t - 0.5) / 0.5; }
      const r = Math.round(lerp(a[0], b[0], u));
      const g = Math.round(lerp(a[1], b[1], u));
      const bl = Math.round(lerp(a[2], b[2], u));
      return 'rgb(' + r + ',' + g + ',' + bl + ')';
    }

    _drawPhysicsOverlay(ctx) {
      const sim = this.sim, nodes = sim.nodes, edges = sim.edges, s = this.camera.scale;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      /* 1. Scheletro: colore = deformazione assiale, spessore = massa del ramo. */
      for (let i = 1; i < edges.length; i++) {
        const e = edges[i];
        const A = this.worldToScreen(nodes[e.a].x, nodes[e.a].y);
        const B = this.worldToScreen(nodes[e.b].x, nodes[e.b].y);
        const width = Math.max(2.2, (e.radiusA + e.radiusB) * s * 0.22);
        ctx.strokeStyle = 'rgba(12,29,23,0.74)';
        ctx.lineWidth = width + 2.6;
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
        ctx.strokeStyle = this._heatColor(Math.abs(e.strain) / 0.03);
        ctx.lineWidth = width;
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
      }
      /* 2. Nodi: area proporzionale alla massa; frecce per la velocità. */
      for (let i = 1; i < nodes.length; i++) {
        const n = nodes[i];
        const P = this.worldToScreen(n.x, n.y);
        const speed = Math.hypot(n.vx, n.vy);
        if (speed > 0.12) {
          const vx = n.vx * s * 0.13, vy = -n.vy * s * 0.13;
          const ex = P.x + vx, ey = P.y + vy;
          const len = Math.hypot(vx, vy) || 1;
          const ux = vx / len, uy = vy / len;
          ctx.strokeStyle = 'rgba(13,28,22,0.55)';
          ctx.lineWidth = 3.4;
          ctx.beginPath(); ctx.moveTo(P.x, P.y); ctx.lineTo(ex, ey); ctx.stroke();
          ctx.strokeStyle = '#ffd17a';
          ctx.fillStyle = '#ffd17a';
          ctx.lineWidth = 1.7;
          ctx.beginPath(); ctx.moveTo(P.x, P.y); ctx.lineTo(ex, ey); ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(ex + ux * 5, ey + uy * 5);
          ctx.lineTo(ex - uy * 3.3, ey + ux * 3.3);
          ctx.lineTo(ex + uy * 3.3, ey - ux * 3.3);
          ctx.closePath(); ctx.fill();
        }
        const nr = clamp(1.7 + Math.cbrt(n.mass) * 1.15, 2.2, 7);
        ctx.beginPath(); ctx.arc(P.x, P.y, nr, 0, TAU);
        ctx.fillStyle = '#fff6df';
        ctx.fill();
        ctx.strokeStyle = '#173c2e';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      const root = this.worldToScreen(0, 0);
      ctx.fillStyle = '#fff6df';
      ctx.strokeStyle = '#173c2e';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(root.x, root.y - 8); ctx.lineTo(root.x + 8, root.y);
      ctx.lineTo(root.x, root.y + 8); ctx.lineTo(root.x - 8, root.y);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    _drawAppleBody(ctx, sx, sy, r, style, angle, withStub) {
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(angle);
      // ombra di contatto sul bordo inferiore
      ctx.beginPath();
      ctx.ellipse(0, r * 0.08, r * 1.03, r * 0.96, 0, 0, TAU);
      ctx.fillStyle = style.deep;
      ctx.fill();
      const g = ctx.createRadialGradient(-r * 0.3, -r * 0.36, r * 0.06, r * 0.05, r * 0.05, r * 1.08);
      g.addColorStop(0, style.hi);
      g.addColorStop(0.26, style.mid);
      g.addColorStop(0.68, style.lo);
      g.addColorStop(1, style.deep);
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.97, r * 0.93, 0, 0, TAU);
      ctx.fillStyle = g;
      ctx.fill();
      // luce di rimbalzo sul fianco
      ctx.beginPath();
      ctx.ellipse(r * 0.26, r * 0.42, r * 0.44, r * 0.2, -0.25, 0, TAU);
      ctx.fillStyle = 'rgba(255,176,108,0.14)';
      ctx.fill();
      // cavità del picciolo
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.78, r * 0.32, r * 0.11, 0, 0, TAU);
      ctx.fillStyle = 'rgba(68,22,16,0.46)';
      ctx.fill();
      // riflesso
      ctx.beginPath();
      ctx.ellipse(-r * 0.37, -r * 0.3, r * 0.17, r * 0.28, -0.58, 0, TAU);
      ctx.fillStyle = 'rgba(255,240,213,0.5)';
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-r * 0.2, -r * 0.64, r * 0.08, r * 0.1, -0.4, 0, TAU);
      ctx.fillStyle = 'rgba(255,244,224,0.48)';
      ctx.fill();
      if (withStub) {
        ctx.strokeStyle = '#4a3423';
        ctx.lineWidth = Math.max(1.4, r * 0.14);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.8);
        ctx.quadraticCurveTo(r * 0.12, -r * 1.08, r * 0.04, -r * 1.25);
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawApples(ctx) {
      const sim = this.sim, apples = sim.apples, nodes = sim.nodes, edges = sim.edges, s = this.camera.scale;
      /* 1. Ombre a terra delle mele già cadute. */
      for (const a of apples) {
        if (a.attached) continue;
        if (a.y > 1.6) continue;
        const P = this.worldToScreen(a.x, 0.01);
        const f = clamp(1 - a.y / 1.8, 0.2, 1);
        ctx.save();
        ctx.translate(P.x, P.y + 3);
        ctx.scale(1, 0.3);
        ctx.fillStyle = `rgba(25,38,27,${0.26 * f})`;
        ctx.beginPath(); ctx.arc(0, 0, a.radius * s * (1.15 + (1 - f) * 1.3), 0, TAU); ctx.fill();
        ctx.restore();
      }
      /* 2. Corpi, steli e foglioline. */
      for (const apple of apples) {
        const P = this.worldToScreen(apple.x, apple.y);
        const r = apple.radius * s;
        const style = APPLE_STYLES[apple.kind % APPLE_STYLES.length];
        if (apple.attached) {
          const anchor = this.worldToScreen(apple.anchorX, apple.anchorY);
          const dx = anchor.x - P.x, dy = anchor.y - P.y;
          const dist = Math.hypot(dx, dy) || 1;
          const ux = dx / dist, uy = dy / dist;
          const topX = P.x + ux * r * 0.78;
          const topY = P.y + uy * r * 0.78;
          // stelo curvato dalla oscillazione
          const bend = clamp((apple.x - apple.anchorX) / apple.restLen, -0.8, 0.8) * 0.3;
          const cx = (anchor.x + topX) * 0.5 + (-uy) * bend * s * 0.34;
          const cy = (anchor.y + topY) * 0.5 + (ux) * bend * s * 0.34;
          ctx.strokeStyle = '#493624';
          ctx.lineWidth = Math.max(1.7, s * 0.017);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(anchor.x, anchor.y);
          ctx.quadraticCurveTo(cx, cy, topX, topY);
          ctx.stroke();
          if (this.physicsView) {
            ctx.strokeStyle = this._heatColor(apple.loadRatio / 1.6);
            ctx.lineWidth = Math.max(2.2, s * 0.024);
            ctx.globalAlpha = 0.88;
            ctx.beginPath(); ctx.moveTo(anchor.x, anchor.y); ctx.lineTo(topX, topY); ctx.stroke();
            ctx.globalAlpha = 1;
            ctx.beginPath(); ctx.arc(anchor.x, anchor.y, 2.8, 0, TAU);
            ctx.fillStyle = '#fff7e2'; ctx.fill();
            ctx.strokeStyle = this._heatColor(apple.loadRatio / 1.6); ctx.lineWidth = 1.4; ctx.stroke();
          }
          // fogliolina vicino al picciolo
          const leafAng = -1.1 + clamp((apple.x - apple.anchorX) * 3.2, -0.8, 0.8) + Math.sin(sim.time * 2.1 + apple.id) * 0.1;
          ctx.save();
          ctx.translate(anchor.x + ux * s * 0.035, anchor.y + uy * s * 0.035);
          ctx.rotate(leafAng);
          const ll = s * 0.15, lw = s * 0.055;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.bezierCurveTo(ll * 0.28, -lw, ll * 0.74, -lw * 0.7, ll, 0);
          ctx.bezierCurveTo(ll * 0.7, lw * 0.72, ll * 0.24, lw * 0.66, 0, 0);
          ctx.fillStyle = style.leaf;
          ctx.fill();
          ctx.strokeStyle = 'rgba(224,235,190,0.26)';
          ctx.lineWidth = 0.7;
          ctx.beginPath(); ctx.moveTo(ll * 0.05, 0); ctx.lineTo(ll * 0.9, 0); ctx.stroke();
          ctx.restore();
          this._drawAppleBody(ctx, P.x, P.y, r, style, apple.angle * 0.55, false);
        } else {
          this._drawAppleBody(ctx, P.x, P.y, r, style, apple.angle, true);
          if (apple.y > 0.5 * apple.radius + 0.03) {
            // scia breve durante la caduta veloce
            const speed = Math.hypot(apple.vx, apple.vy);
            if (speed > 2.5) {
              const tx = P.x - apple.vx * s * 0.03, ty = P.y + apple.vy * s * 0.03;
              ctx.strokeStyle = 'rgba(255,236,204,0.22)';
              ctx.lineWidth = r * 0.7;
              ctx.lineCap = 'round';
              ctx.beginPath(); ctx.moveTo(P.x, P.y); ctx.lineTo(tx, ty); ctx.stroke();
            }
          }
        }
      }
    }

    /* ---- Animali ---------------------------------------------------- */

    _animalBase(a) {
      const e = this.sim.edges[a.edge];
      const s = this.camera.scale;
      const surf = e ? e.radiusA + (e.radiusB - e.radiusA) * a.t : 0;
      const P = this.worldToScreen(a.x, a.y);
      if (a.onTree && e) {
        if (e.order === 0) {
          P.x += (a.climbSide || 1) * surf * s * 0.86;
          P.y -= surf * s * 0.18;
        } else {
          P.y -= surf * s * 0.84;
        }
      }
      return P;
    }

    _drawAnimals(ctx) {
      const sim = this.sim;
      for (const a of sim.animals) {
        if (a.dead) continue;
        const P = this._animalBase(a);
        const unit = Math.max(0.62, this.camera.scale / 130) * (a.species === 'squirrel' ? 0.9 : 1);
        ctx.save();
        if (a.species === 'crow') {
          if (!a.onTree) this._drawCrowFlying(ctx, a, P.x, P.y, unit, sim.time);
          else this._drawCrowPerched(ctx, a, P.x, P.y, unit, sim.time);
        } else {
          if (a.onTree) this._drawSquirrelTree(ctx, a, P.x, P.y, unit, sim.time);
          else this._drawSquirrelGround(ctx, a, P.x, P.y, unit, sim.time);
        }
        ctx.restore();
      }
    }

    _drawCrowPerched(ctx, a, x, y, u, time) {
      const hop = Math.abs(Math.sin(time * 5.3 + a.phase)) * 1.9 * u;
      ctx.translate(x, y - hop);
      ctx.scale(a.face >= 0 ? 1 : -1, 1);
      // zampe
      ctx.strokeStyle = '#8b704c';
      ctx.lineWidth = 1.8 * u;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-4 * u, -11 * u); ctx.lineTo(-5 * u, -1 * u);
      ctx.moveTo(2 * u, -10 * u); ctx.lineTo(2 * u, -1 * u);
      ctx.moveTo(-7 * u, 0); ctx.lineTo(-1 * u, 0);
      ctx.moveTo(0, 0); ctx.lineTo(5 * u, 0);
      ctx.stroke();
      // coda
      const tailSway = Math.sin(time * 1.7 + a.phase) * 0.06;
      ctx.save();
      ctx.translate(-10 * u, -21 * u);
      ctx.rotate(-0.38 + tailSway);
      ctx.fillStyle = '#17252b';
      ctx.beginPath();
      ctx.moveTo(2 * u, -4 * u);
      ctx.quadraticCurveTo(-15 * u, -8 * u, -26 * u, -2 * u);
      ctx.lineTo(-20 * u, 5 * u);
      ctx.quadraticCurveTo(-9 * u, 4 * u, 1 * u, 4 * u);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(92,128,144,0.35)';
      ctx.lineWidth = 1 * u;
      ctx.beginPath(); ctx.moveTo(-4 * u, -1 * u); ctx.lineTo(-20 * u, -2 * u); ctx.stroke();
      ctx.restore();
      // corpo
      const body = ctx.createLinearGradient(-12 * u, -32 * u, 8 * u, -12 * u);
      body.addColorStop(0, '#30454d');
      body.addColorStop(0.4, '#1c2b32');
      body.addColorStop(1, '#111b20');
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.ellipse(-1 * u, -22 * u, 16.5 * u, 10.8 * u, -0.25, 0, TAU);
      ctx.fill();
      // ala ripiegata
      ctx.fillStyle = '#20333a';
      ctx.beginPath();
      ctx.moveTo(-9 * u, -28 * u);
      ctx.quadraticCurveTo(1 * u, -31 * u, 7 * u, -21 * u);
      ctx.quadraticCurveTo(-1 * u, -15 * u, -12 * u, -17 * u);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(116,154,173,0.42)';
      ctx.lineWidth = 1.05 * u;
      ctx.beginPath();
      ctx.moveTo(-6 * u, -25 * u); ctx.quadraticCurveTo(-1 * u, -24 * u, 3 * u, -20 * u);
      ctx.moveTo(-9 * u, -21 * u); ctx.quadraticCurveTo(-4 * u, -19 * u, -1 * u, -17 * u);
      ctx.stroke();
      // testa
      ctx.fillStyle = '#1a2930';
      ctx.beginPath(); ctx.arc(12.5 * u, -31 * u, 8.2 * u, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(103,143,160,0.32)';
      ctx.beginPath(); ctx.ellipse(10.6 * u, -34.5 * u, 4 * u, 2.1 * u, -0.45, 0, TAU); ctx.fill();
      // becco
      ctx.fillStyle = '#d39744';
      ctx.beginPath();
      ctx.moveTo(19 * u, -32.6 * u);
      ctx.quadraticCurveTo(27 * u, -32 * u, 31 * u, -29 * u);
      ctx.quadraticCurveTo(24 * u, -27.2 * u, 18.5 * u, -27.4 * u);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(79,50,25,0.55)';
      ctx.lineWidth = 0.8 * u;
      ctx.beginPath(); ctx.moveTo(19 * u, -30 * u); ctx.lineTo(29 * u, -29.4 * u); ctx.stroke();
      // occhio
      ctx.fillStyle = '#f2e8d2';
      ctx.beginPath(); ctx.arc(15 * u, -33.2 * u, 1.65 * u, 0, TAU); ctx.fill();
      ctx.fillStyle = '#0b1114';
      ctx.beginPath(); ctx.arc(15.6 * u, -33.2 * u, 0.95 * u, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.beginPath(); ctx.arc(15.2 * u, -33.7 * u, 0.35 * u, 0, TAU); ctx.fill();
    }

    _drawCrowFlying(ctx, a, x, y, u, time) {
      const ang = Math.hypot(a.vx, a.vy) > 0.2 ? Math.atan2(-a.vy, a.vx) : (a.face >= 0 ? 0 : Math.PI);
      ctx.translate(x, y);
      ctx.rotate(ang);
      const flap = Math.sin(a.flap * 1.9);
      const lift = flap * 0.5;
      // ala lontana
      ctx.fillStyle = '#15232a';
      ctx.beginPath();
      ctx.moveTo(0, -1 * u);
      ctx.quadraticCurveTo(-8 * u, (-9 - lift * 9) * u, (-22 - lift * 5) * u, (-15 - lift * 17) * u);
      ctx.quadraticCurveTo(-10 * u, (-2 - lift * 2) * u, 7 * u, 2 * u);
      ctx.closePath(); ctx.fill();
      // coda
      ctx.fillStyle = '#17252b';
      ctx.beginPath();
      ctx.moveTo(-10 * u, -4 * u);
      ctx.lineTo(-27 * u, -5 * u);
      ctx.lineTo(-23 * u, 0);
      ctx.lineTo(-27 * u, 5 * u);
      ctx.lineTo(-10 * u, 5 * u);
      ctx.closePath(); ctx.fill();
      // corpo
      const g = ctx.createLinearGradient(0, -8 * u, 0, 8 * u);
      g.addColorStop(0, '#314850');
      g.addColorStop(0.5, '#1b2b32');
      g.addColorStop(1, '#111b20');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, 16 * u, 7.2 * u, 0, 0, TAU);
      ctx.fill();
      // testa e becco
      ctx.fillStyle = '#1a2930';
      ctx.beginPath(); ctx.arc(14.5 * u, -2 * u, 6.4 * u, 0, TAU); ctx.fill();
      ctx.fillStyle = '#d39744';
      ctx.beginPath();
      ctx.moveTo(19.5 * u, -4 * u);
      ctx.lineTo(29 * u, -1.6 * u);
      ctx.lineTo(19.5 * u, 1.2 * u);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#f2e8d2';
      ctx.beginPath(); ctx.arc(15.5 * u, -3.6 * u, 1.3 * u, 0, TAU); ctx.fill();
      ctx.fillStyle = '#0b1114';
      ctx.beginPath(); ctx.arc(16 * u, -3.6 * u, 0.75 * u, 0, TAU); ctx.fill();
      // ala vicina
      ctx.fillStyle = '#22373f';
      ctx.beginPath();
      ctx.moveTo(4 * u, 1 * u);
      ctx.quadraticCurveTo(-4 * u, (11 + lift * 9) * u, (-19 - lift * 5) * u, (20 + lift * 18) * u);
      ctx.quadraticCurveTo(-10 * u, (7 + lift * 3) * u, -7 * u, 4 * u);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(122,165,184,0.5)';
      ctx.lineWidth = 1.05 * u;
      ctx.beginPath();
      ctx.moveTo(1 * u, 3 * u); ctx.quadraticCurveTo(-7 * u, (9 + lift * 7) * u, (-16 - lift * 2) * u, (17 + lift * 13) * u);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(122,165,184,0.3)';
      ctx.beginPath();
      ctx.moveTo(-2 * u, 2 * u); ctx.quadraticCurveTo(-8 * u, (7 + lift * 5) * u, (-11 * u), (13 + lift * 10) * u);
      ctx.stroke();
    }

    _drawSquirrelTree(ctx, a, x, y, u, time) {
      const e = this.sim.edges[a.edge];
      ctx.translate(x, y);
      if (e && e.order === 0) {
        // sul tronco: testa in alto, coda lungo il fianco
        ctx.rotate(-Math.PI / 2);
        ctx.scale(1, a.climbSide >= 0 ? -1 : 1);
      } else {
        ctx.scale(a.face >= 0 ? 1 : -1, 1);
      }
      const moving = !a.pause || a.pause <= 0;
      const hop = moving ? Math.abs(Math.sin(a.gait * 1.9 + a.phase)) * 2.2 * u : 0;
      ctx.translate(0, -hop);
      this._paintSquirrel(ctx, u, time + a.phase, moving);
    }

    _drawSquirrelGround(ctx, a, x, y, u, time) {
      ctx.translate(x, y);
      ctx.scale(a.face >= 0 ? 1 : -1, 1);
      const hop = Math.abs(Math.sin(a.gait * 2.1 + a.phase)) * 3.3 * u;
      ctx.translate(0, -hop);
      // ombra sul prato
      ctx.save();
      ctx.scale(1, 0.3);
      ctx.fillStyle = 'rgba(27,41,29,0.26)';
      ctx.beginPath(); ctx.arc(0, 6, 25 * u, 0, TAU); ctx.fill();
      ctx.restore();
      this._paintSquirrel(ctx, u, time + a.phase, true);
    }

    /* Disegna lo scoiattolo con i piedi nell'origine e lo sguardo verso +x. */
    _paintSquirrel(ctx, u, phase, moving) {
      // coda folta, dietro al corpo
      const tailWag = Math.sin(phase * 2.0) * (moving ? 0.045 : 0.03);
      ctx.save();
      ctx.translate(-8 * u, -13 * u);
      ctx.rotate(tailWag);
      const tail = ctx.createLinearGradient(-28 * u, -8 * u, -10 * u, -42 * u);
      tail.addColorStop(0, '#8c542f');
      tail.addColorStop(0.45, '#bd7a43');
      tail.addColorStop(1, '#e0a367');
      ctx.fillStyle = tail;
      ctx.beginPath();
      ctx.moveTo(0, 2 * u);
      ctx.bezierCurveTo(-18 * u, 5 * u, -33 * u, -8 * u, -28 * u, -25 * u);
      ctx.bezierCurveTo(-26 * u, -36 * u, -15 * u, -43 * u, -7 * u, -37 * u);
      ctx.bezierCurveTo(-15 * u, -32 * u, -18 * u, -24 * u, -11 * u, -19 * u);
      ctx.bezierCurveTo(-8 * u, -16 * u, -5 * u, -12 * u, 0, -10 * u);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(78,45,25,0.42)';
      ctx.lineWidth = 1.1 * u;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(248,208,150,0.48)';
      ctx.lineWidth = 1.5 * u;
      ctx.beginPath();
      ctx.moveTo(-9 * u, -9 * u);
      ctx.bezierCurveTo(-24 * u, -11 * u, -28 * u, -27 * u, -17 * u, -36 * u);
      ctx.stroke();
      ctx.restore();

      // zampa posteriore e piede
      ctx.fillStyle = '#9c6037';
      ctx.beginPath();
      ctx.ellipse(-7 * u, -7 * u, 10.5 * u, 8 * u, -0.15, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#b97846';
      ctx.beginPath();
      ctx.ellipse(2 * u, -2.2 * u, 8.5 * u, 3.2 * u, 0.05, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(70,41,23,0.6)';
      ctx.lineWidth = 1 * u;
      ctx.beginPath();
      ctx.moveTo(6 * u, -2 * u); ctx.lineTo(10 * u, -1.4 * u);
      ctx.moveTo(5 * u, -0.7 * u); ctx.lineTo(9 * u, 0.2 * u);
      ctx.stroke();

      // corpo
      const body = ctx.createLinearGradient(-10 * u, -30 * u, 10 * u, -7 * u);
      body.addColorStop(0, '#d08b53');
      body.addColorStop(0.48, '#b06e3f');
      body.addColorStop(1, '#8c542e');
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.ellipse(0, -16 * u, 16 * u, 11.5 * u, -0.12, 0, TAU);
      ctx.fill();
      // pancia chiara
      ctx.fillStyle = '#efd6b1';
      ctx.beginPath();
      ctx.ellipse(7.5 * u, -13.5 * u, 9 * u, 7 * u, -0.25, 0, TAU);
      ctx.fill();
      // zampa anteriore
      ctx.strokeStyle = '#a9683a';
      ctx.lineWidth = 4 * u;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(9 * u, -12 * u);
      ctx.quadraticCurveTo(12 * u, -7 * u, 14 * u, -2.6 * u);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(70,41,23,0.65)';
      ctx.lineWidth = 1 * u;
      ctx.beginPath();
      ctx.moveTo(13 * u, -1.8 * u); ctx.lineTo(17 * u, -1.6 * u);
      ctx.stroke();

      // testa
      const head = ctx.createRadialGradient(11 * u, -29 * u, 1 * u, 14 * u, -24 * u, 12 * u);
      head.addColorStop(0, '#d89860');
      head.addColorStop(0.6, '#b67442');
      head.addColorStop(1, '#955a33');
      ctx.fillStyle = head;
      ctx.beginPath();
      ctx.ellipse(14 * u, -24 * u, 10 * u, 9 * u, -0.1, 0, TAU);
      ctx.fill();
      // muso
      ctx.fillStyle = '#e8cba3';
      ctx.beginPath();
      ctx.ellipse(20.5 * u, -21.5 * u, 7 * u, 5 * u, 0.1, 0, TAU);
      ctx.fill();
      // orecchie
      ctx.fillStyle = '#a36438';
      ctx.beginPath();
      ctx.moveTo(8 * u, -31 * u); ctx.quadraticCurveTo(7 * u, -40 * u, 11 * u, -43 * u);
      ctx.quadraticCurveTo(14 * u, -37 * u, 14 * u, -31 * u);
      ctx.closePath(); ctx.fill();
      ctx.beginPath();
      ctx.moveTo(14 * u, -31.5 * u); ctx.quadraticCurveTo(16 * u, -39 * u, 19.5 * u, -40.5 * u);
      ctx.quadraticCurveTo(20 * u, -35 * u, 19 * u, -30.5 * u);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(238,191,150,0.72)';
      ctx.beginPath(); ctx.ellipse(18.4 * u, -36 * u, 1.8 * u, 3.2 * u, 0.25, 0, TAU); ctx.fill();
      // occhio e naso
      ctx.fillStyle = '#1b1512';
      ctx.beginPath(); ctx.arc(17 * u, -25.5 * u, 1.9 * u, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(27 * u, -22 * u, 1.6 * u, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.beginPath(); ctx.arc(16.35 * u, -26.2 * u, 0.62 * u, 0, TAU); ctx.fill();
      // baffi
      ctx.strokeStyle = 'rgba(62,42,28,0.42)';
      ctx.lineWidth = 0.75 * u;
      ctx.beginPath();
      ctx.moveTo(25 * u, -20.5 * u); ctx.lineTo(35 * u, -19.5 * u);
      ctx.moveTo(24 * u, -19 * u); ctx.lineTo(33 * u, -16 * u);
      ctx.stroke();
    }

    /* ---- Oggetti lanciati ------------------------------------------ */

    _drawProjectiles(ctx) {
      const sim = this.sim, s = this.camera.scale, time = sim.time;
      // scie: mappa id -> punti recenti
      const live = new Set();
      for (const p of sim.projectiles) {
        live.add(p.id);
        let trail = this.trails.get(p.id);
        if (!trail) { trail = []; this.trails.set(p.id, trail); }
        const speed = Math.hypot(p.vx, p.vy);
        if (speed > 1.8 && p.y > p.radius + 0.02) trail.push({ x: p.x, y: p.y, t: time });
        while (trail.length && time - trail[0].t > TRAIL_AGE) trail.shift();
        if (trail.length > 28) trail.splice(0, trail.length - 28);
      }
      for (const id of this.trails.keys()) if (!live.has(id)) this.trails.delete(id);

      // ombre a terra
      for (const p of sim.projectiles) {
        const gyP = this.worldToScreen(p.x, 0.01);
        const h = Math.max(0, p.y);
        const alpha = clamp(0.26 - h * 0.035, 0.06, 0.26);
        const shrink = clamp(1 - h * 0.12, 0.35, 1);
        ctx.save();
        ctx.translate(gyP.x, gyP.y + 2);
        ctx.scale(1, 0.3);
        ctx.fillStyle = `rgba(25,38,27,${alpha})`;
        ctx.beginPath(); ctx.arc(0, 0, p.radius * s * 1.2 * shrink, 0, TAU); ctx.fill();
        ctx.restore();
      }

      // scie
      for (const p of sim.projectiles) {
        const trail = this.trails.get(p.id);
        if (!trail) continue;
        const base = p.kind === 'apple' ? '219,98,63' : '244,213,160';
        for (let i = 1; i < trail.length; i++) {
          const a = trail[i - 1], b = trail[i];
          const age = clamp(1 - (time - b.t) / TRAIL_AGE, 0, 1);
          if (age <= 0) continue;
          const A = this.worldToScreen(a.x, a.y), B = this.worldToScreen(b.x, b.y);
          ctx.strokeStyle = `rgba(${base},${0.3 * age})`;
          ctx.lineWidth = Math.max(1, p.radius * s * 0.9 * age);
          ctx.lineCap = 'round';
          ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
        }
      }

      // corpi
      for (const p of sim.projectiles) {
        const P = this.worldToScreen(p.x, p.y);
        const r = p.radius * s;
        if (p.kind === 'apple') {
          this._drawAppleBody(ctx, P.x, P.y, r, APPLE_STYLES[0], p.angle, true);
        } else {
          ctx.save();
          ctx.translate(P.x, P.y);
          ctx.rotate(p.angle);
          ctx.fillStyle = '#4b2c1b';
          ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
          const g = ctx.createRadialGradient(-r * 0.36, -r * 0.4, r * 0.08, r * 0.08, r * 0.1, r * 1.08);
          g.addColorStop(0, '#f0c48c');
          g.addColorStop(0.32, '#c98a51');
          g.addColorStop(0.72, '#8f5832');
          g.addColorStop(1, '#5f391f');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(0, 0, r * 0.97, 0, TAU); ctx.fill();
          // venature del legno e fascia intagliata
          ctx.strokeStyle = 'rgba(72,41,23,0.4)';
          ctx.lineWidth = Math.max(1, r * 0.055);
          ctx.beginPath(); ctx.ellipse(-r * 0.12, r * 0.06, r * 0.62, r * 0.25, 0.42, 0, Math.PI); ctx.stroke();
          ctx.beginPath(); ctx.ellipse(r * 0.1, -r * 0.1, r * 0.65, r * 0.28, 0.42, 0, Math.PI); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,223,173,0.4)';
          ctx.lineWidth = Math.max(1.2, r * 0.085);
          ctx.beginPath(); ctx.ellipse(0, 0, r * 0.78, r * 0.78, 0, 0.2, 1.25); ctx.stroke();
          ctx.beginPath(); ctx.ellipse(0, 0, r * 0.78, r * 0.78, 0, 3.35, 4.4); ctx.stroke();
          ctx.beginPath(); ctx.ellipse(-r * 0.34, -r * 0.34, r * 0.2, r * 0.1, -0.65, 0, TAU);
          ctx.fillStyle = 'rgba(255,241,212,0.48)'; ctx.fill();
          ctx.restore();
        }
      }
    }

    /* ---- Particelle e primo piano ---------------------------------- */

    _drawParticles(ctx) {
      const ps = this.sim.particles, s = this.camera.scale;
      for (const p of ps) {
        const P = this.worldToScreen(p.x, p.y);
        const a = clamp(p.life / p.maxLife, 0, 1);
        const size = p.size * s;
        if (p.kind === 'dust') {
          ctx.globalAlpha = a * 0.34;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(P.x, P.y, size * (1.25 + (1 - a) * 1.5), 0, TAU);
          ctx.fill();
          ctx.globalAlpha = 1;
          continue;
        }
        ctx.save();
        ctx.translate(P.x, P.y);
        ctx.rotate(-p.rot);
        ctx.globalAlpha = Math.min(1, a * 1.5);
        ctx.fillStyle = p.color;
        if (p.kind === 'wood') {
          ctx.fillRect(-size, -size * 0.38, size * 2, size * 0.76);
        } else if (p.kind === 'leaf' || p.kind === 'grass') {
          const ll = size * 2.1, ww = size * 0.95;
          ctx.beginPath();
          ctx.moveTo(-ll * 0.5, 0);
          ctx.quadraticCurveTo(0, -ww, ll * 0.5, 0);
          ctx.quadraticCurveTo(0, ww, -ll * 0.5, 0);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.ellipse(0, 0, size * 1.05, size * 0.8, 0, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    _drawForeground(ctx, time) {
      const w = this.w, h = this.h;
      ctx.save();
      ctx.lineCap = 'round';
      for (const b of this.grass) {
        const sway = Math.sin(time * 1.05 + b.phase) * (this.sim.breeze * 7 + 2.4) + Math.sin(time * 2.3 + b.phase * 1.7) * this.sim.breeze * 2;
        const bx = b.x;
        const topX = bx + b.lean * b.height + sway;
        ctx.strokeStyle = b.tone < 0.34 ? 'rgba(45,75,48,0.86)' : b.tone < 0.68 ? 'rgba(74,105,60,0.86)' : 'rgba(119,142,82,0.82)';
        ctx.lineWidth = b.width;
        ctx.beginPath();
        ctx.moveTo(bx, h + 6);
        ctx.quadraticCurveTo(bx + (b.lean * b.height + sway) * 0.35, h - b.height * 0.55, topX, h - b.height);
        ctx.stroke();
        if (b.flower) {
          const fx = topX, fy = h - b.height - 2;
          ctx.fillStyle = b.flowerTone;
          for (let k = 0; k < 5; k++) {
            const a = k * TAU / 5 + b.phase;
            ctx.beginPath();
            ctx.ellipse(fx + Math.cos(a) * 3.3, fy + Math.sin(a) * 2.5, 2.6, 1.7, a, 0, TAU);
            ctx.fill();
          }
          ctx.fillStyle = '#c88f3c';
          ctx.beginPath(); ctx.arc(fx, fy, 1.9, 0, TAU); ctx.fill();
        }
      }
      // una lieve vignettatura calda tiene insieme la scena
      const v = ctx.createRadialGradient(w * 0.5, this.camera.groundY * 0.52, Math.min(w, h) * 0.3, w * 0.5, this.camera.groundY * 0.5, Math.max(w, h) * 0.78);
      v.addColorStop(0, 'rgba(19,38,28,0)');
      v.addColorStop(1, 'rgba(19,38,28,0.15)');
      ctx.fillStyle = v;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    _drawPointerPreview(ctx) {
      const ptr = this.pointer;
      if (!ptr.inside) return;
      const sim = this.sim, s = this.camera.scale;
      if (this.tool === 'apple' || this.tool === 'ball') {
        const world = this.screenToWorld(ptr.x, ptr.y);
        const plan = sim.launchPlan(this.tool, world);
        if (!plan) return;
        ctx.save();
        // mira
        ctx.strokeStyle = 'rgba(255,247,230,0.88)';
        ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.arc(ptr.x, ptr.y, 11, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(ptr.x, ptr.y, 2, 0, TAU); ctx.fillStyle = 'rgba(255,247,230,0.95)'; ctx.fill();
        ctx.strokeStyle = 'rgba(23,45,35,0.34)';
        ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(ptr.x, ptr.y, 12.8, 0, TAU); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,247,230,0.78)';
        ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.arc(ptr.x, ptr.y, 11, 0, TAU); ctx.stroke();
        // parabola tratteggiata
        const accent = this.tool === 'apple' ? '255,170,130' : '255,213,150';
        for (let i = 2; i < plan.points.length; i++) {
          const pt = plan.points[i];
          const P = this.worldToScreen(pt.x, pt.y);
          if (P.x < -10 || P.x > this.w + 10 || P.y < -10 || P.y > this.h + 10) continue;
          const fade = i < 8 ? 0.35 : 0.9 - (i / plan.points.length) * 0.35;
          const rad = i < 8 ? 1.5 : 2.35;
          ctx.fillStyle = `rgba(18,38,29,${0.26 * fade})`;
          ctx.beginPath(); ctx.arc(P.x + 0.8, P.y + 1, rad + 1.2, 0, TAU); ctx.fill();
          ctx.fillStyle = `rgba(${accent},${fade})`;
          ctx.beginPath(); ctx.arc(P.x, P.y, rad, 0, TAU); ctx.fill();
        }
        ctx.restore();
      } else if (this.tool === 'crow' || this.tool === 'squirrel') {
        const world = this.screenToWorld(ptr.x, ptr.y);
        const hit = sim._nearestTreePoint(world, { minOrder: 1 });
        if (!hit) return;
        const P = this.worldToScreen(hit.x, hit.y);
        const pulse = 1 + Math.sin(sim.time * 4.2) * 0.12;
        ctx.save();
        ctx.strokeStyle = 'rgba(20,46,35,0.36)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(P.x, P.y, (11 + 2 * pulse), 0, TAU); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,241,212,0.95)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.arc(P.x, P.y, (10 + 2 * pulse), 0, TAU); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(255,241,212,0.96)';
        ctx.beginPath(); ctx.arc(P.x, P.y, 2.2, 0, TAU); ctx.fill();
        ctx.restore();
      }
    }
  }

  root.MeloRenderer = { OrchardRenderer };
})(typeof globalThis !== 'undefined' ? globalThis : this);
