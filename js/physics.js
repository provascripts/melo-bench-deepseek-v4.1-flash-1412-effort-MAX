/*
 * Motore fisico del melo.
 *
 * Problema: un albero non è un disegno animato. Ogni ramo è una catena di
 * masse collegate da molle assiali e flessionali; le mele sono pendoli con
 * uno stelo che si rompe solo sotto trazione; animali e oggetti aggiungono
 * carichi e impulsi allo stesso reticolo.
 *
 * Dati: `nodes` conserva posizione, velocità, massa e forza di ogni nodo;
 * `edges[i]` è il ramo che va dal padre al nodo i. La radice 0 è fissa.
 * `apples`, `projectiles`, `animals`, `clusters` e `particles` sono corpi
 * indipendenti che leggono e modificano il reticolo. Tutte le coordinate
 * sono in metri, con y rivolto verso l'alto e il suolo a y = 0.
 *
 * Invarianti: il tempo avanza a passi fissi di 1/600 s; ogni mela è o
 * attaccata al proprio ramo o libera, mai entrambe le cose; i nodi restano
 * finiti e la radice non si muove. Il generatore pseudocasuale è locale
 * all'istanza, quindi due semi uguali producono la stessa scena.
 *
 * Ipotesi: una sola istanza per contesto, integrazione semi-implicita a
 * 600 Hz, rigidezza del legno regolabile entro i limiti di LIMITS.
 *
 * Lasciati fuori di proposito: urti tra animali e rami durante il volo,
 * rottura dei rami, ostruzione tra le foglie e moto fuori dal piano.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MeloPhysics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TAU = Math.PI * 2;
  const FIXED_DT = 1 / 600;
  const MAX_FRAME = 0.05;
  const MAX_STEPS = 30;
  const MAX_PARTICLES = 240;
  const MAX_HISTORY = 210;
  const MAX_OSC_SAMPLES = 300;
  const SAMPLE_DT = 1 / 30;

  const DEFAULTS = Object.freeze({
    gravity: 9.81,
    elasticity: 1,
    breeze: 0.32,
    seed: 0x5eeda11e,
  });
  const LIMITS = Object.freeze({
    gravity: [0, 24],
    elasticity: [0.55, 1.55],
    breeze: [0, 1],
  });

  const LAUNCH_SPECS = Object.freeze({
    apple: { label: 'Mela', mass: 0.2, radius: 0.095, restitution: 0.33, drag: 0.045 },
    ball: { label: 'Palla', mass: 2.4, radius: 0.155, restitution: 0.4, drag: 0.02 },
  });
  const ANIMAL_SPECS = Object.freeze({
    crow: { label: 'Corvo', mass: 0.9, speed: 0.28, stay: [24, 34] },
    squirrel: { label: 'Scoiattolo', mass: 1.25, speed: 0.62, stay: [26, 38] },
  });

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const wrapAngle = (a) => {
    while (a > Math.PI) a -= TAU;
    while (a < -Math.PI) a += TAU;
    return a;
  };
  const finitePoint = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function random() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* Il modello dell'albero.
   *
   * Il tronco è una catena verticale di sei segmenti. Cinque branche
   * principali partono da nodi diversi del tronco; rami secondari e rametti
   * si diramano da quelle. Ogni segmento ha due molle: una assiale lungo il
   * legno e una flessionale che riporta il ramo al suo angolo di riposo.
   * Le larghezze sono in metri e servono sia alla fisica sia al disegno. */
  const TRUNK_POINTS = [
    [0.05, 0.36, 0.27],
    [-0.02, 0.74, 0.235],
    [0.06, 1.12, 0.21],
    [0.02, 1.5, 0.185],
    [-0.06, 1.88, 0.165],
    [-0.02, 2.2, 0.145],
  ];
  const BRANCHES = {
    A: [4, 1, [
      [-0.36, 1.83, 0.13], [-0.82, 2.0, 0.108], [-1.29, 2.05, 0.09],
      [-1.74, 2.26, 0.071], [-2.16, 2.57, 0.052], [-2.5, 2.97, 0.034],
      [-2.7, 3.3, 0.019],
    ]],
    B: [5, 1, [
      [-0.37, 2.23, 0.125], [-0.71, 2.62, 0.105], [-0.97, 3.08, 0.088],
      [-1.17, 3.56, 0.069], [-1.27, 4.02, 0.052], [-1.47, 4.38, 0.036],
      [-1.62, 4.72, 0.019],
    ]],
    C: [6, 1, [
      [-0.03, 2.52, 0.12], [0.08, 2.92, 0.106], [0.02, 3.34, 0.091],
      [-0.1, 3.76, 0.074], [-0.06, 4.18, 0.057], [0.07, 4.58, 0.041],
      [0.02, 4.92, 0.029], [0.12, 5.22, 0.014],
    ]],
    D: [5, 1, [
      [0.28, 2.22, 0.12], [0.64, 2.52, 0.105], [0.96, 2.9, 0.089],
      [1.28, 3.24, 0.071], [1.43, 3.68, 0.055], [1.66, 4.04, 0.04],
      [1.73, 4.42, 0.028], [1.94, 4.72, 0.014],
    ]],
    E: [4, 1, [
      [0.43, 1.82, 0.125], [0.86, 1.97, 0.108], [1.3, 2.03, 0.09],
      [1.74, 2.21, 0.071], [2.12, 2.46, 0.055], [2.42, 2.79, 0.04],
      [2.65, 3.09, 0.028], [2.72, 3.38, 0.015],
    ]],
    F: ['B', 1, 2, [
      [-1.02, 2.82, 0.067], [-1.26, 3.1, 0.052], [-1.56, 3.28, 0.038],
      [-1.82, 3.54, 0.024], [-2.02, 3.84, 0.013],
    ]],
    G: ['D', 2, 2, [
      [1.3, 3.05, 0.061], [1.62, 3.29, 0.047], [1.94, 3.49, 0.035],
      [2.22, 3.79, 0.023], [2.38, 4.1, 0.012],
    ]],
    H: ['C', 3, 2, [
      [-0.46, 4.03, 0.063], [-0.73, 4.35, 0.046], [-0.89, 4.68, 0.031],
      [-1.09, 4.98, 0.014],
    ]],
    I: ['C', 5, 2, [
      [0.38, 4.69, 0.052], [0.64, 4.91, 0.038], [0.9, 5.04, 0.024],
      [1.12, 5.22, 0.012],
    ]],
    J: ['A', 2, 2, [
      [-1.58, 1.96, 0.058], [-1.84, 2.0, 0.04], [-2.1, 2.13, 0.025],
      [-2.34, 2.25, 0.013],
    ]],
    K: ['E', 3, 2, [
      [2.02, 2.1, 0.055], [2.28, 2.16, 0.038], [2.48, 2.35, 0.022],
      [2.64, 2.5, 0.012],
    ]],
    L: ['B', 3, 2, [
      [-1.45, 3.68, 0.045], [-1.74, 3.88, 0.032], [-1.96, 4.06, 0.02],
      [-2.22, 4.28, 0.011],
    ]],
    M: ['D', 4, 2, [
      [1.7, 3.62, 0.042], [1.98, 3.74, 0.03], [2.26, 3.86, 0.018],
      [2.46, 4.02, 0.01],
    ]],
    N: ['C', 6, 2, [
      [0.25, 5.1, 0.034], [0.37, 5.32, 0.022], [0.47, 5.46, 0.012],
    ]],
    O: ['B', 4, 2, [
      [-1.53, 4.2, 0.038], [-1.78, 4.44, 0.026], [-1.94, 4.7, 0.012],
    ]],
    P: ['A', 3, 3, [
      [-1.89, 2.56, 0.04], [-2.05, 2.8, 0.026], [-2.3, 2.98, 0.012],
    ]],
    Q: ['E', 4, 3, [
      [2.31, 2.62, 0.042], [2.48, 2.78, 0.03], [2.68, 2.88, 0.014],
    ]],
    R: ['C', 4, 3, [
      [-0.34, 4.38, 0.047], [-0.54, 4.62, 0.032], [-0.76, 4.74, 0.016],
    ]],
    S: ['D', 5, 3, [
      [1.86, 4.16, 0.035], [2.02, 4.36, 0.024], [2.16, 4.48, 0.012],
    ]],
    T: ['B', 2, 3, [
      [-1.2, 3.2, 0.04], [-1.43, 3.4, 0.026], [-1.64, 3.55, 0.013],
    ]],
    U: ['D', 3, 3, [
      [1.5, 3.34, 0.04], [1.72, 3.5, 0.026], [1.88, 3.6, 0.013],
    ]],
    V: ['A', 4, 3, [
      [-2.36, 2.66, 0.034], [-2.5, 2.82, 0.02], [-2.58, 3.0, 0.011],
    ]],
    W: ['C', 2, 3, [
      [0.28, 3.46, 0.04], [0.48, 3.68, 0.027], [0.62, 3.86, 0.014],
    ]],
  };
  const APPLE_LAYOUT = [
    { branch: 'A', index: 5, t: 0.42, radius: 0.099, kind: 0 },
    { branch: 'A', index: 3, t: 0.54, radius: 0.095, kind: 0 },
    { branch: 'B', index: 3, t: 0.57, radius: 0.108, kind: 0 },
    { branch: 'B', index: 6, t: 0.5, radius: 0.088, kind: 1 },
    { branch: 'C', index: 4, t: 0.6, radius: 0.11, kind: 0 },
    { branch: 'C', index: 6, t: 0.45, radius: 0.094, kind: 0 },
    { branch: 'D', index: 3, t: 0.57, radius: 0.102, kind: 1 },
    { branch: 'D', index: 5, t: 0.55, radius: 0.091, kind: 0 },
    { branch: 'E', index: 3, t: 0.55, radius: 0.105, kind: 0 },
    { branch: 'E', index: 5, t: 0.55, radius: 0.096, kind: 0 },
    { branch: 'F', index: 3, t: 0.55, radius: 0.086, kind: 0 },
    { branch: 'G', index: 3, t: 0.48, radius: 0.09, kind: 1 },
    { branch: 'H', index: 2, t: 0.55, radius: 0.085, kind: 0 },
    { branch: 'L', index: 3, t: 0.5, radius: 0.088, kind: 0 },
  ];

  class OrchardSim {
    constructor(options) {
      this._seed = DEFAULTS.seed;
      this.reset(options || {});
    }

    /* Riporta l'orto allo stato iniziale. Un seme diverso cambia soltanto
     * micro-variazioni di foglie e tempi degli animali; la struttura del
     * melo resta la stessa. Restituisce questa istanza. */
    reset(options) {
      const opts = options || {};
      const seed = Number.isFinite(opts.seed) ? opts.seed >>> 0 : DEFAULTS.seed;
      this._seed = seed;
      this._rng = mulberry32(seed);
      this.gravity = clamp(Number.isFinite(opts.gravity) ? opts.gravity : DEFAULTS.gravity, ...LIMITS.gravity);
      this.elasticity = clamp(Number.isFinite(opts.elasticity) ? opts.elasticity : DEFAULTS.elasticity, ...LIMITS.elasticity);
      this.breeze = clamp(Number.isFinite(opts.breeze) ? opts.breeze : DEFAULTS.breeze, ...LIMITS.breeze);
      this.time = 0;
      this._acc = 0;
      this._sampleAcc = 0;
      this._silent = false;
      this._settling = false;
      this._shakeSeq = 0;
      this._eventId = 0;
      this._nextProjectileId = 1;
      this._nextAnimalId = 1;
      this.events = [];
      this.nodes = [];
      this.edges = [];
      this.clusters = [];
      this.branches = {};
      this.apples = [];
      this.projectiles = [];
      this.animals = [];
      this.particles = [];
      this._shakes = [];
      this.history = [];
      this.oscSamples = [];

      this._buildTree();
      this._distributeWoodMass();
      this._buildLeafClusters();
      this._finalizeMassAndSprings();
      this._buildApples();
      this._warmup();

      const baseline = [];
      for (let i = 180; i > 0; i--) baseline.push({ t: -i * SAMPLE_DT, disp: 0, trunkDx: 0 });
      this.history = baseline;
      this.log('info', "L'orto si risveglia: " + this.apples.length + ' mele sui rami');
      return this;
    }

    /* Aggiunge una voce al diario di campo. Il diario conserva le ultime 60
     * voci; ogni voce ha un id crescente anche dopo un ritaglio. */
    log(type, text) {
      if (this._silent) return;
      const event = { id: ++this._eventId, type, text, time: this.time };
      this.events.push(event);
      if (this.events.length > 60) this.events.shift();
      return event;
    }

    setGravity(value) {
      if (!Number.isFinite(value)) return this.gravity;
      this.gravity = clamp(value, ...LIMITS.gravity);
      return this.gravity;
    }

    setElasticity(value) {
      if (!Number.isFinite(value)) return this.elasticity;
      this.elasticity = clamp(value, ...LIMITS.elasticity);
      this._refreshStiffness();
      return this.elasticity;
    }

    setBreeze(value) {
      if (!Number.isFinite(value)) return this.breeze;
      this.breeze = clamp(value, ...LIMITS.breeze);
      return this.breeze;
    }

    /* Costruisce lo scheletro: ogni chiamata a _addNode crea anche il ramo
     * che lo collega al padre, così `edges[i]` resta allineato a `nodes[i]`. */
    _buildTree() {
      this._addNode(0, 0, 0.34, -1, 0, 0);
      const trunk = [0];
      for (const p of TRUNK_POINTS) {
        trunk.push(this._addNode(p[0], p[1], p[2], trunk[trunk.length - 1], 0, trunk.length));
      }
      this.trunk = trunk;

      const addBranch = (from, points, order) => {
        const ids = [];
        let parent = from;
        for (let i = 0; i < points.length; i++) {
          const p = points[i];
          const id = this._addNode(p[0], p[1], p[2], parent, order, i);
          ids.push(id);
          parent = id;
        }
        return ids;
      };

      /* Prima le cinque branche principali, poi i rami che partono da loro. */
      for (const key of ['A', 'B', 'C', 'D', 'E']) {
        const spec = BRANCHES[key];
        this.branches[key] = addBranch(trunk[spec[0]], spec[2], spec[1]);
      }
      for (const key of Object.keys(BRANCHES)) {
        if (key === 'A' || key === 'B' || key === 'C' || key === 'D' || key === 'E') continue;
        const spec = BRANCHES[key];
        this.branches[key] = addBranch(this.branches[spec[0]][spec[1]], spec[3], spec[2]);
      }
    }

    _addNode(x, y, radius, parent, order, segIndex) {
      const id = this.nodes.length;
      const depth = parent >= 0 ? this.nodes[parent].depth + 1 : 0;
      let edge = null;
      if (parent >= 0) {
        const pa = this.nodes[parent].radius;
        const radiusA = order === 0 || segIndex > 0 ? pa : pa * 0.86;
        edge = {
          id, a: parent, b: id,
          restLen: Math.hypot(x - this.nodes[parent].restX, y - this.nodes[parent].restY),
          radiusA, radiusB: radius, order, segIndex,
          rAvg: (radiusA + radius) * 0.5, area: 0,
          k: 0, c: 0, kBase: 0, cBase: 0,
          bendK: 0, bendC: 0, bendKBase: 0, bendCBase: 0,
          restPhi: 0, hasBend: false,
          tension: 0, strain: 0, stressMPa: 0,
        };
        this.nodes[parent].children.push(id);
      }
      const node = {
        id, x, y, restX: x, restY: y, vx: 0, vy: 0, fx: 0, fy: 0,
        mass: 0, invMass: 0, fixed: parent < 0, radius, parent, children: [],
        depth, order, segIndex, edgeToParent: id,
      };
      this.nodes.push(node);
      this.edges.push(edge);
      return id;
    }

    /* Ripartisce metà del volume di ogni ramo sui due nodi che lo delimitano. */
    _distributeWoodMass() {
      const nodes = this.nodes;
      nodes[0].mass = Infinity;
      nodes[0].invMass = 0;
      for (let i = 1; i < nodes.length; i++) nodes[i].mass = 0.018;
      for (let i = 1; i < this.edges.length; i++) {
        const e = this.edges[i];
        const volume = Math.PI * ((e.radiusA * e.radiusA + e.radiusA * e.radiusB + e.radiusB * e.radiusB) / 3) * e.restLen;
        const half = volume * 420 * 0.5;
        if (!nodes[e.a].fixed) nodes[e.a].mass += half;
        nodes[e.b].mass += half;
      }
    }

    /* Le foglie non hanno nodi propri: ogni ciuffo è un carico aerodinamico
     * agganciato a un punto del ramo e aggiunge la propria massa ai due nodi. */
    _buildLeafClusters() {
      const rng = this._rng;
      for (let i = 1; i < this.edges.length; i++) {
        const e = this.edges[i];
        if (e.order === 0) continue;
        let count;
        if (e.order === 1) count = e.segIndex >= 2 ? 2 : e.segIndex === 1 ? 1 : 0;
        else if (e.order === 2) count = rng() < 0.7 ? 2 : 1;
        else count = 2 + (rng() < 0.5 ? 1 : 0) + (rng() < 0.22 ? 1 : 0);
        if (e.order >= 2 && this.nodes[e.b].children.length === 0) count += 1;

        for (let k = 0; k < count; k++) {
          const t = count === 1
            ? 0.56 + rng() * 0.26
            : clamp((k + 0.3 + rng() * 0.4) / count, 0.16, 0.93);
          const A = this.nodes[e.a];
          const B = this.nodes[e.b];
          const ax = A.restX + (B.restX - A.restX) * t;
          const ay = A.restY + (B.restY - A.restY) * t;
          const back = rng() < 0.32;
          const sun = clamp(0.48 + ax / 5.4 + (ay - 3.1) / 5.2, 0, 1);
          const leafCount = 4 + (rng() < 0.42 ? 1 : 0);
          const leaves = [];
          for (let j = 0; j < leafCount; j++) {
            let tone = Math.round(clamp(0.9 + sun * 3.9 + (rng() - 0.5) * 2.5, 0, 6));
            if (back) tone = Math.max(0, tone - 1);
            leaves.push({
              ang: (rng() - 0.5) * 2.75,
              offset: (rng() - 0.5) * 0.085,
              len: 0.195 + rng() * 0.13,
              width: 0.072 + rng() * 0.05,
              tone, phase: rng() * TAU,
            });
          }
          const cluster = {
            edge: i, t, off: (rng() - 0.5) * 0.09,
            phase: rng() * TAU, kick: 0, back, leaves,
            mass: leaves.length * 0.0075,
          };
          this.clusters.push(cluster);
          this.nodes[e.a].mass += cluster.mass * (1 - t);
          this.nodes[e.b].mass += cluster.mass * t;
        }
      }
    }

    _finalizeMassAndSprings() {
      for (let i = 1; i < this.nodes.length; i++) {
        this.nodes[i].invMass = 1 / this.nodes[i].mass;
      }
      this._setupSprings();
      this._refreshStiffness();
    }

    /* Calcola una volta le costanti di riposo. La rigidezza assiale cresce
     * col quadrato del raggio, quella flessionale col cubo: un rametto è
     * morbido, un ramo grande quasi non si piega. */
    _setupSprings() {
      for (let i = 1; i < this.edges.length; i++) {
        const e = this.edges[i];
        e.area = Math.PI * e.rAvg * e.rAvg;
        e.kBase = 34000 * Math.pow(e.rAvg / 0.06, 2) / (e.restLen / 0.42);
        const mEff = 1 / (this.nodes[e.a].invMass + this.nodes[e.b].invMass);
        e.cBase = 2 * 0.055 * Math.sqrt(e.kBase * mEff);

        const A = this.nodes[e.a];
        const B = this.nodes[e.b];
        const g = A.parent;
        e.hasBend = true;
        e.baseAnchor = g < 0;
        if (e.baseAnchor) {
          /* Il primo tronco parte dalla radice: il suo angolo di riposo è
           * riferito al suolo, altrimenti l'intero albero ruoterebbe come
           * una porta fissata solo da una cerniera. */
          e.restPhi = Math.atan2(B.restY - A.restY, B.restX - A.restX);
        } else {
          const G = this.nodes[g];
          e.restPhi = wrapAngle(
            Math.atan2(B.restY - A.restY, B.restX - A.restX) -
            Math.atan2(A.restY - G.restY, A.restX - G.restX)
          );
        }
        e.bendKBase = 1960 * Math.pow(e.rAvg / 0.05, 3) / (e.restLen / 0.4);
        e.bendCBase = 2 * 0.06 * Math.sqrt(e.bendKBase * mEff * e.restLen * e.restLen);
      }
    }

    _refreshStiffness() {
      const k = this.elasticity;
      const sq = Math.sqrt(k);
      for (let i = 1; i < this.edges.length; i++) {
        const e = this.edges[i];
        e.k = e.kBase * k;
        e.c = e.cBase * sq;
        e.bendK = e.bendKBase * k;
        e.bendC = e.bendCBase * sq;
      }
    }

    /* Posiziona le mele lungo i rami indicati da APPLE_LAYOUT. Lo stelo è una
     * molla che lavora solo in trazione; restLen lascia spazio al picciolo
     * tra il centro del ramo e la buccia del frutto. */
    _buildApples() {
      this.apples = [];
      for (let i = 0; i < APPLE_LAYOUT.length; i++) {
        const spec = APPLE_LAYOUT[i];
        const nodeId = this.branches[spec.branch][spec.index];
        const e = this.edges[nodeId];
        const A = this.nodes[e.a];
        const B = this.nodes[e.b];
        const t = spec.t;
        const anchorX = A.restX + (B.restX - A.restX) * t;
        const anchorY = A.restY + (B.restY - A.restY) * t;
        const branchR = e.radiusA + (e.radiusB - e.radiusA) * t;
        const restLen = branchR + spec.radius + 0.034;
        const radius = spec.radius;
        const mass = clamp(0.22 * Math.pow(radius / 0.096, 3), 0.18, 0.28);
        this.apples.push({
          id: i, edge: nodeId, t, radius, mass, invMass: 1 / mass,
          restLen, k: 132, c: 0.82, breakForce: 48 + 12 * (mass / 0.24),
          attached: true, x: anchorX, y: anchorY - restLen, vx: 0, vy: 0, fx: 0, fy: 0,
          angle: 0, spin: 0, anchorX, anchorY, tension: 0, loadRatio: 0,
          breakFlag: false, landed: false, grounded: false, sleep: 0, age: 0,
          ignoreEdge: -1, ignoreUntil: 0, kind: spec.kind,
        });
      }
    }

    /* Prima di mostrare la scena lasciamo assestare il legno sotto il peso
     * delle mele. Durante l'assestamento il diario è muto e la densità
     * dell'aria è alta, così l'istante iniziale non parte già oscillando. */
    _warmup() {
      const savedBreeze = this.breeze;
      this._silent = true;
      this._settling = true;
      this.breeze = 0;
      const steps = Math.round(4.2 / FIXED_DT);
      for (let i = 0; i < steps; i++) this._step(FIXED_DT);
      this._settling = false;
      this._silent = false;
      this.breeze = savedBreeze;
      for (const n of this.nodes) {
        n.vx = 0; n.vy = 0; n.fx = 0; n.fy = 0;
      }
      for (const a of this.apples) {
        a.vx = 0; a.vy = 0; a.fx = 0; a.fy = 0;
        if (a.attached) a.angle = 0;
      }
      /* La posizione assestata diventa lo zero per deformazione, vento e
       * scosse: le molle conservano invece i loro riposi originali. */
      for (let i = 1; i < this.nodes.length; i++) {
        const n = this.nodes[i];
        n.restX = n.x;
        n.restY = n.y;
      }
      this.time = 0;
      this._acc = 0;
      this._sampleAcc = 0;
      this._shakes = [];
      this.particles = [];
      this.animals = [];
      this.projectiles = [];
      this.events = [];
      this._eventId = 0;
      this.history = [];
      this.oscSamples = [];
      this._sampleAcc = 0;
    }

    /* Fa avanzare la simulazione del tempo reale trascorso. Il tempo viene
     * accumulato e consumato a passi fissi; oltre dodici passi in un frame
     * il ritardo viene scartato per non inseguire all'infinito. */
    advance(realDt) {
      if (!Number.isFinite(realDt) || realDt <= 0) return 0;
      this._acc += Math.min(realDt, MAX_FRAME);
      let steps = 0;
      while (this._acc >= FIXED_DT && steps < MAX_STEPS) {
        this._step(FIXED_DT);
        this._acc -= FIXED_DT;
        steps++;
      }
      if (this._acc >= FIXED_DT) this._acc = FIXED_DT * 0.5;
      return steps;
    }

    _step(dt) {
      this.time += dt;
      this._applyForces(dt);
      this._integrateTree(dt);
      this._integrateApples(dt);
      this._integrateProjectiles(dt);
      this._updateAnimals(dt);
      this._collideWorld(dt);
      this._integrateParticles(dt);
      this._decayShake(dt);
      this._prune(dt);
      this._sample(dt);
    }

    /* Passo delle forze: prima i carichi esterni, poi molle assiali e
     * flessionali, quindi steli, folle, animali e scosse. Le forze si
     * sommano nei nodi e vengono azzerate dopo l'integrazione. */
    _applyForces(dt) {
      const nodes = this.nodes;
      const edges = this.edges;
      const g = this.gravity;
      const t = this.time;
      const breeze = this.breeze;

      /* 1. Azzera i accumulatori e applica peso, vento e resistenza. */
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        n.fx = 0; n.fy = 0;
        if (n.fixed) continue;
        n.fy -= n.mass * g;
        if (breeze > 0) {
          const gust = 0.72 * Math.sin(t * 0.95 + n.restY * 0.58 + n.restX * 0.22) +
            0.28 * Math.sin(t * 2.35 + n.restX * 0.95 + 1.7) +
            0.16 * Math.sin(t * 4.1 + n.restY * 1.7);
          n.fx += n.mass * breeze * (0.27 * gust + 0.05);
        }
        n.fx -= n.vx * n.mass * 0.13;
        n.fy -= n.vy * n.mass * 0.13;
        if (this._settling) {
          n.fx -= n.vx * n.mass * 3.2;
          n.fy -= n.vy * n.mass * 3.2;
        }
      }

      /* 2. Molle assiali: la tensione positiva allunga il ramo. */
      for (let i = 1; i < edges.length; i++) {
        const e = edges[i];
        const a = nodes[e.a];
        const b = nodes[e.b];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.sqrt(dx * dx + dy * dy) || 1e-9;
        const nx = dx / len;
        const ny = dy / len;
        const ext = len - e.restLen;
        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const relN = rvx * nx + rvy * ny;
        const mag = e.k * ext + e.c * relN;
        b.fx -= mag * nx; b.fy -= mag * ny;
        a.fx += mag * nx; a.fy += mag * ny;
        e.tension = mag;
        e.strain = ext / e.restLen;
        e.stressMPa = Math.abs(mag) / e.area / 1e6;
      }

      /* 3. Molle flessionali: riportano l'angolo tra due segmenti a restPhi. */
      for (let i = 1; i < edges.length; i++) {
        const e = edges[i];
        if (!e.hasBend) continue;
        const a = nodes[e.a];
        const b = nodes[e.b];
        const vx = b.x - a.x, vy = b.y - a.y;
        const lv2 = vx * vx + vy * vy || 1e-9;
        let delta, omegaA;
        let G = null;
        if (e.baseAnchor) {
          delta = wrapAngle(Math.atan2(vy, vx) - e.restPhi);
          omegaA = 0;
        } else {
          G = nodes[a.parent];
          const ux = a.x - G.x, uy = a.y - G.y;
          const lu2 = ux * ux + uy * uy || 1e-9;
          delta = wrapAngle(Math.atan2(vy, vx) - Math.atan2(uy, ux) - e.restPhi);
          omegaA = (ux * (a.vy - G.vy) - uy * (a.vx - G.vx)) / lu2;
        }
        const omegaB = (vx * (b.vy - a.vy) - vy * (b.vx - a.vx)) / lv2;
        const torque = -(e.bendK * delta + e.bendC * (omegaB - omegaA));
        /* La coppia si scarica su tre nodi: B, A e il nonno G. Applicarla
         * solo su A e B moltiplicherebbe l'energia del giunto. */
        const fbx = torque * (-vy) / lv2;
        const fby = torque * (vx) / lv2;
        b.fx += fbx; b.fy += fby;
        if (G) {
          const ux = a.x - G.x, uy = a.y - G.y;
          const lu2 = ux * ux + uy * uy || 1e-9;
          const fgx = torque * (-uy) / lu2;
          const fgy = torque * (ux) / lu2;
          a.fx -= fbx + fgx; a.fy -= fby + fgy;
          G.fx += fgx; G.fy += fgy;
        } else {
          a.fx -= fbx; a.fy -= fby;
        }
      }

      /* 4. Resistenza aerodinamica dei ciuffi di foglie. */
      if (breeze > 0) {
        for (let c = 0; c < this.clusters.length; c++) {
          const cl = this.clusters[c];
          const e = edges[cl.edge];
          const A = nodes[e.a];
          const B = nodes[e.b];
          const tt = cl.t;
          const x = A.x + (B.x - A.x) * tt;
          const y = A.y + (B.y - A.y) * tt;
          const vx = A.vx + (B.vx - A.vx) * tt;
          const vy = A.vy + (B.vy - A.vy) * tt;
          const windX = breeze * (
            1.65 * Math.sin(t * 1.03 + y * 0.62 + x * 0.21) +
            0.6 * Math.sin(t * 2.7 + x * 1.1 + 0.8) + 0.35
          );
          const windY = breeze * 0.42 * Math.sin(t * 1.6 + x * 1.4);
          const rx = windX - vx;
          const ry = windY - vy;
          const speed = Math.sqrt(rx * rx + ry * ry);
          const kDrag = 0.011 * cl.leaves.length * breeze;
          const fx = kDrag * speed * rx;
          const fy = kDrag * speed * ry;
          A.fx += fx * (1 - tt); A.fy += fy * (1 - tt);
          B.fx += fx * tt; B.fy += fy * tt;
        }
      }

      /* 5. Steli delle mele: trazione, reazione sui rami, rottura. */
      for (const apple of this.apples) {
        if (!apple.attached) { apple.loadRatio = 0; continue; }
        const e = edges[apple.edge];
        const A = nodes[e.a];
        const B = nodes[e.b];
        const tt = apple.t;
        const ax = A.x + (B.x - A.x) * tt;
        const ay = A.y + (B.y - A.y) * tt;
        const avx = A.vx + (B.vx - A.vx) * tt;
        const avy = A.vy + (B.vy - A.vy) * tt;
        apple.anchorX = ax;
        apple.anchorY = ay;
        let dx = apple.x - ax;
        let dy = apple.y - ay;
        let dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 1e-6) { dx = 0; dy = -1; dist = 1; }
        const nx = dx / dist;
        const ny = dy / dist;
        const ext = dist - apple.restLen;
        const relN = (apple.vx - avx) * nx + (apple.vy - avy) * ny;
        const kEff = ext < 0 ? apple.k * 0.18 : apple.k;
        const cEff = ext < 0 ? apple.c * 0.3 : apple.c;
        const spring = kEff * ext + cEff * relN;
        const tension = ext > 0 ? Math.max(0, apple.k * ext + apple.c * relN) : 0;
        apple.tension = tension;
        apple.loadRatio = tension / apple.breakForce;
        apple.fx -= spring * nx;
        apple.fy -= spring * ny;
        A.fx += spring * nx * (1 - tt); A.fy += spring * ny * (1 - tt);
        B.fx += spring * nx * tt; B.fy += spring * ny * tt;
        if (tension > apple.breakForce) apple.breakFlag = true;
        if (apple.breakFlag) this._detachApple(apple, 'tensione');
      }

      /* 6. Peso degli animali appoggiati al legno. */
      for (const animal of this.animals) {
        if (!animal.onTree) continue;
        const e = edges[animal.edge];
        const load = animal.mass * g;
        nodes[e.a].fy -= load * (1 - animal.t);
        nodes[e.b].fy -= load * animal.t;
        if (this._settling) {
          const drag = animal.mass * 3.2;
          nodes[e.a].fx -= nodes[e.a].vx * drag * (1 - animal.t);
          nodes[e.a].fy -= nodes[e.a].vy * drag * (1 - animal.t);
          nodes[e.b].fx -= nodes[e.b].vx * drag * animal.t;
          nodes[e.b].fy -= nodes[e.b].vy * drag * animal.t;
        }
      }

      /* 7. Scosse: un inviluppo a campana modula un'oscillazione orizzontale
       * centrata sul punto toccato. Il peso dell'azione diminuisce con la
       * distanza dal centro, così il tronco si muove prima delle punte. */
      for (let s = 0; s < this._shakes.length; s++) {
        const src = this._shakes[s];
        const u = clamp(src.elapsed / src.duration, 0, 1);
        const env = Math.sin(Math.PI * u);
        if (env <= 0) continue;
        const osc = Math.sin(TAU * src.freq * src.elapsed + src.phase);
        const osc2 = Math.sin(TAU * src.freq * 2 * src.elapsed + src.phase);
        const accel = 29 * src.power * env;
        for (let i = 1; i < nodes.length; i++) {
          const n = nodes[i];
          const rx = (n.restX - src.x) / src.rx;
          const ry = (n.restY - src.y) / src.ry;
          const w = Math.exp(-(rx * rx + ry * ry));
          if (w < 0.015) continue;
          n.fx += n.mass * accel * w * (osc + 0.12 * Math.sin(TAU * src.freq * src.elapsed * 0.5 + src.phase));
          n.fy += n.mass * accel * 0.12 * w * osc2;
        }
      }
    }

    _integrateTree(dt) {
      for (let i = 1; i < this.nodes.length; i++) {
        const n = this.nodes[i];
        n.vx += n.fx * n.invMass * dt;
        n.vy += n.fy * n.invMass * dt;
        n.x += n.vx * dt;
        n.y += n.vy * dt;
      }
      this.nodes[0].x = 0;
      this.nodes[0].y = 0;
      this.nodes[0].vx = 0;
      this.nodes[0].vy = 0;
    }

    _integrateApples(dt) {
      const g = this.gravity;
      for (const apple of this.apples) {
        if (apple.attached) {
          apple.vx += apple.fx * apple.invMass * dt;
          apple.vy += (apple.fy * apple.invMass - g) * dt;
          apple.x += apple.vx * dt;
          apple.y += apple.vy * dt;
          const e = this.edges[apple.edge];
          const A = this.nodes[e.a];
          const B = this.nodes[e.b];
          apple.anchorX = A.x + (B.x - A.x) * apple.t;
          apple.anchorY = A.y + (B.y - A.y) * apple.t;
          apple.angle = clamp((apple.x - apple.anchorX) / apple.restLen, -0.8, 0.8);
        } else {
          apple.vy -= g * dt;
          const drag = Math.exp(-0.14 * dt);
          apple.vx *= drag; apple.vy *= drag;
          apple.vx += apple.fx * apple.invMass * dt;
          apple.vy += apple.fy * apple.invMass * dt;
          apple.x += apple.vx * dt;
          apple.y += apple.vy * dt;
          apple.angle += apple.spin * dt;
          apple.age += dt;
        }
        apple.fx = 0;
        apple.fy = 0;
      }
    }

    /* Una mela si stacca una sola volta. Il ramo non viene toccato qui:
     * l'impulso è già passato per lo stelo durante il passo delle forze. */
    _detachApple(apple, reason) {
      if (!apple.attached) return;
      apple.attached = false;
      apple.breakFlag = false;
      apple.tension = 0;
      apple.loadRatio = 0;
      apple.age = 0;
      apple.landed = false;
      apple.sleep = 0;
      apple.ignoreEdge = apple.edge;
      apple.ignoreUntil = this.time + 0.2;
      this._flutter(apple.x, apple.y, 0.8, 1.25);
      this._spawnBurst(apple.x, apple.y, 4, 'apple', 0.5, 0, 0.2);
      this.log('apple', reason === 'urto'
        ? 'Una mela colpita si stacca dal ramo'
        : 'Una mela matura cede: lo stelo si è rotto');
    }

    _decayShake(dt) {
      for (let i = this._shakes.length - 1; i >= 0; i--) {
        const s = this._shakes[i];
        s.elapsed += dt;
        if (s.elapsed >= s.duration) this._shakes.splice(i, 1);
      }
      for (const cl of this.clusters) {
        if (cl.kick > 0.002) cl.kick *= Math.exp(-3.1 * dt);
        else cl.kick = 0;
      }
    }

    _integrateProjectiles(dt) {
      const g = this.gravity;
      for (const p of this.projectiles) {
        if (p.dead) continue;
        p.age += dt;
        p.vy -= g * dt;
        const drag = Math.exp(-p.drag * dt);
        p.vx *= drag; p.vy *= drag;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;
      }
    }

    _integrateParticles(dt) {
      const ps = this.particles;
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.vy -= p.gravity * dt;
        const drag = Math.exp(-p.drag * dt);
        p.vx *= drag; p.vy *= drag;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.spin * dt;
        p.life -= dt;
        if (p.y < p.size * 0.45) {
          p.y = p.size * 0.45;
          p.vy = 0;
          p.vx *= 0.55;
          p.spin *= 0.5;
        }
        if (p.life <= 0) ps.splice(i, 1);
      }
    }

    /* Aggiunge un impulso ai nodi del ramo più vicino al punto indicato.
     * dx e dy sono spostamenti del puntatore in metri nel mondo; il
     * risultato è null se il punto è invalido o troppo lontano dal legno. */
    pushAt(point, dx, dy, power) {
      if (!finitePoint(point)) return null;
      const hit = this._nearestTreePoint(point, { maxDistance: 0.95 });
      if (!hit) return null;
      const gain = 9.5 * clamp(Number.isFinite(power) ? power : 1, 0.25, 2.5);
      const ix = clamp((Number.isFinite(dx) ? dx : 0) * gain, -5.5, 5.5);
      const iy = clamp((Number.isFinite(dy) ? dy : 0) * gain, -4.5, 4.5);
      const e = this.edges[hit.edge];
      const A = this.nodes[e.a];
      const B = this.nodes[e.b];
      const tt = hit.t;
      if (!A.fixed) { A.vx += ix * (1 - tt); A.vy += iy * (1 - tt); }
      B.vx += ix * tt; B.vy += iy * tt;
      this._flutter(hit.x, hit.y, 0.55, 0.9);
      return hit;
    }

    /* Programma una scossa a campana intorno al punto toccato. Il centro
     * viene riportato dentro la chioma; fuori dai rami si scuote il tronco. */
    shakeAt(point, power) {
      if (!finitePoint(point)) return false;
      const p = clamp(Number.isFinite(power) ? power : 1, 0.3, 2.4);
      const cx = clamp(point.x, -2.4, 2.4);
      const cy = point.y > 0.35 && point.y < 5.5 ? point.y : 2.1;
      this._shakes.push({
        x: cx, y: cy, rx: 1.75, ry: 1.5,
        duration: 0.72, elapsed: 0, freq: 4.2,
        phase: this._rng() * TAU, power: p * 0.95,
      });
      if (this._shakes.length > 6) this._shakes.shift();
      /* Un piccolo colpo iniziale dà subito il senso del contatto. */
      for (let i = 1; i < this.nodes.length; i++) {
        const n = this.nodes[i];
        const rx = (n.restX - cx) / 1.45;
        const ry = (n.restY - cy) / 1.25;
        const w = Math.exp(-(rx * rx + ry * ry));
        if (w > 0.02) n.vx += 0.6 * p * w;
      }
      this._flutter({ x: cx, y: cy }, 0.7 * p, 1.7);
      this.log('shake', cy < 2.3
        ? 'Scossa al tronco: l’onda sale verso la chioma'
        : 'Scossa sul ramo: le mele oscillano');
      return true;
    }

    _flutter(x, y, strength, radius) {
      const r2 = radius * radius;
      for (const cl of this.clusters) {
        const e = this.edges[cl.edge];
        const A = this.nodes[e.a];
        const B = this.nodes[e.b];
        const ax = A.x + (B.x - A.x) * cl.t;
        const ay = A.y + (B.y - A.y) * cl.t;
        const dx = ax - x;
        const dy = ay - y;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2) continue;
        const fall = 1 - d2 / r2;
        cl.kick = Math.max(cl.kick, strength * fall * (0.8 + this._rng() * 0.4));
      }
    }

    /* ---- Animali ---------------------------------------------------- */

    _incidentEdges(nodeId) {
      const ids = [];
      if (nodeId !== 0) ids.push(nodeId);
      for (const child of this.nodes[nodeId].children) ids.push(child);
      return ids;
    }

    _pathFromRoot(targetEdge) {
      const path = [];
      let cur = targetEdge;
      while (cur > 0) {
        path.push(cur);
        cur = this.nodes[cur].parent;
      }
      return path.reverse();
    }

    _edgePoint(edgeId, t) {
      const e = this.edges[edgeId];
      const A = this.nodes[e.a];
      const B = this.nodes[e.b];
      return { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t };
    }

    _syncAnimalOnEdge(animal, dt) {
      const point = this._edgePoint(animal.edge, animal.t);
      const e = this.edges[animal.edge];
      if (dt > 0) {
        animal.vx = (point.x - animal.x) / dt;
        animal.vy = (point.y - animal.y) / dt;
      }
      animal.x = point.x;
      animal.y = point.y;
      const tangentX = (this.nodes[e.b].x - this.nodes[e.a].x) * animal.dir;
      if (Math.abs(tangentX) > 1e-4) animal.face = tangentX >= 0 ? 1 : -1;
    }

    _chooseNextEdge(animal, arrivedNode, incomingEdge) {
      if (animal.leaving && animal.species === 'squirrel') {
        if (arrivedNode === 0) return null;
        return this.nodes[arrivedNode].edgeToParent;
      }
      let ids = this._incidentEdges(arrivedNode).filter((id) => id !== incomingEdge);
      if (ids.length === 0) return incomingEdge;
      let total = 0;
      const weights = [];
      for (const id of ids) {
        const e = this.edges[id];
        let w = Math.pow(Math.max(e.rAvg, 0.01), 2);
        if (animal.species === 'crow' && e.order === 0) w *= 0.05;
        if (e.order >= 2) w *= 1.3;
        weights.push(w);
        total += w;
      }
      let roll = this._rng() * total;
      for (let i = 0; i < ids.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return ids[i];
      }
      return ids[ids.length - 1];
    }

    _takeNextEdge(animal, arrivedNode, incomingEdge) {
      const next = this._chooseNextEdge(animal, arrivedNode, incomingEdge);
      if (next === null) return false;
      animal.edge = next;
      if (next === arrivedNode) {
        animal.t = 1;
        animal.dir = -1;
      } else {
        animal.t = 0;
        animal.dir = 1;
      }
      return true;
    }

    /* Avanza un animale lungo il ramo corrente. Restituisce il nodo
     * raggiunto quando il passo supera un'estremità, altrimenti -1. */
    _advanceAlongEdge(animal, distance) {
      const e = this.edges[animal.edge];
      const len = Math.max(e.restLen, 0.08);
      const nt = animal.t + (animal.dir * distance) / len;
      if (nt >= 1) {
        animal.t = 1;
        return e.b;
      }
      if (nt <= 0) {
        animal.t = 0;
        return e.a;
      }
      animal.t = nt;
      return -1;
    }

    _crowTakeoff(animal, message) {
      if (animal.mode !== 'perched') return;
      const e = this.edges[animal.edge];
      const A = this.nodes[e.a];
      const B = this.nodes[e.b];
      const tt = animal.t;
      animal.onTree = false;
      animal.leaving = true;
      animal.mode = 'leaveFlight';
      animal.startX = animal.x;
      animal.startY = animal.y;
      animal.ctrlX = animal.x + animal.face * 0.9;
      animal.ctrlY = animal.y + 1.2;
      animal.exitSide = animal.x < 0 ? -1 : 1;
      animal.endX = animal.exitSide * 5.0;
      animal.endY = 2.7;
      animal.flightU = 0;
      animal.flightDur = 0.95;
      const impulse = animal.mass * 1.65;
      if (!A.fixed) A.vy += impulse * (1 - tt) * A.invMass;
      B.vy += impulse * tt * B.invMass;
      this._flutter(animal.x, animal.y, 0.65, 1.25);
      this.log('animal', message || 'Il corvo spicca il volo');
    }

    _updateCrow(animal, dt) {
      if (animal.mode === 'flight' || animal.mode === 'leaveFlight') {
        animal.flightU += dt / animal.flightDur;
        const u = Math.min(1, animal.flightU);
        let endX = animal.endX;
        let endY = animal.endY;
        if (animal.mode === 'flight') {
          const target = this._edgePoint(animal.edge, animal.t);
          endX = target.x; endY = target.y;
        }
        const iu = 1 - u;
        const ox = animal.x;
        const oy = animal.y;
        const px = iu * iu * animal.startX + 2 * iu * u * animal.ctrlX + u * u * endX;
        const py = iu * iu * animal.startY + 2 * iu * u * animal.ctrlY + u * u * endY;
        animal.vx = (px - ox) / dt;
        animal.vy = (py - oy) / dt;
        animal.x = px;
        animal.y = py;
        animal.flap += dt * 12;
        if (Math.abs(animal.vx) > 0.15) animal.face = animal.vx >= 0 ? 1 : -1;
        if (u < 1) return;

        if (animal.mode === 'leaveFlight') {
          animal.dead = true;
          return;
        }

        /* Atterraggio: il peso diventa un impulso diretto sul ramo. */
        animal.mode = 'perched';
        animal.onTree = true;
        animal.age = 0;
        animal.pause = 0.25;
        const e = this.edges[animal.edge];
        const A = this.nodes[e.a];
        const B = this.nodes[e.b];
        const tt = animal.t;
        const impulse = animal.mass * Math.max(2.1, 1.5 - Math.min(0, animal.vy) * 0.55);
        if (!A.fixed) A.vy -= impulse * (1 - tt) * A.invMass;
        B.vy -= impulse * tt * B.invMass;
        animal.vy = 0;
        this._flutter(px, py, 0.8, 1.4);
        this._spawnBurst(px, py + 0.05, 3, 'leaf', 0.55, 0, -0.4);
        this.log('animal', 'Il corvo atterra sul ramo · +' + animal.mass.toFixed(1).replace('.', ',') + ' kg');
        return;
      }

      /* Posato: cammina a piccoli balzi, poi lascia il ramo. */
      animal.age += dt;
      animal.flap += dt;
      if (animal.leaving) return;
      const e = this.edges[animal.edge];
      const A = this.nodes[e.a];
      const B = this.nodes[e.b];
      const tt = animal.t;
      const vx = A.vx + (B.vx - A.vx) * tt;
      const vy = A.vy + (B.vy - A.vy) * tt;
      const speed = Math.sqrt(vx * vx + vy * vy);
      let startled = animal.age > 1.2 && speed > 2.3;
      if (!startled && animal.age > 0.7) {
        for (const p of this.projectiles) {
          if (p.dead || p.age < 0.04) continue;
          const dx = p.x - animal.x;
          const dy = p.y - animal.y;
          if (dx * dx + dy * dy < 0.34 && p.vx * p.vx + p.vy * p.vy > 2.5) {
            startled = true;
            break;
          }
        }
      }
      if (startled) {
        this._crowTakeoff(animal, 'Il corvo, sorpreso, si alza in volo');
        return;
      }
      if (animal.age > animal.stay) {
        this._crowTakeoff(animal, 'Il corvo lascia il ramo e riprende il volo');
        return;
      }
      if (animal.pause > 0) {
        animal.pause -= dt;
      } else {
        const arrived = this._advanceAlongEdge(animal, animal.speed * dt);
        if (arrived >= 0) {
          this._takeNextEdge(animal, arrived, animal.edge);
          if (this._rng() < 0.28) animal.pause = 0.2 + this._rng() * 0.55;
        }
      }
      this._syncAnimalOnEdge(animal, dt);
    }

    _startSquirrelExit(animal) {
      animal.onTree = false;
      animal.leaving = true;
      animal.mode = 'leaveRun';
      const side = animal.x < 0 ? -1 : 1;
      animal.startX = animal.x;
      animal.startY = animal.y;
      animal.endX = side * 4.4;
      animal.endY = 0.085;
      animal.runU = 0;
      animal.runDur = Math.max(0.55, Math.abs(animal.endX - animal.startX) / 3.8);
    }

    _updateSquirrel(animal, dt) {
      if (animal.mode === 'runIn' || animal.mode === 'leaveRun') {
        animal.runU += dt / animal.runDur;
        const u = Math.min(1, animal.runU);
        const ox = animal.x;
        animal.x = animal.startX + (animal.endX - animal.startX) * u;
        animal.y = animal.startY + (animal.endY - animal.startY) * u + Math.abs(Math.sin(u * 20)) * 0.025;
        animal.vx = (animal.x - ox) / dt;
        animal.vy = 0;
        if (Math.abs(animal.vx) > 0.15) animal.face = animal.vx >= 0 ? 1 : -1;
        animal.gait += dt * 18;
        if (u < 1) return;
        if (animal.mode === 'leaveRun') {
          animal.dead = true;
          return;
        }

        /* Entra nel tronco e prepara il percorso fino al ramo scelto. */
        animal.mode = 'path';
        animal.onTree = true;
        animal.path = this._pathFromRoot(animal.targetEdge);
        animal.pathIdx = 0;
        animal.edge = animal.path[0];
        animal.t = 0;
        animal.dir = 1;
        animal.finalT = clamp(animal.targetT, 0.2, 0.9);
        animal.age = 0;
        animal.pause = 0;
        this._syncAnimalOnEdge(animal, 0);
        this.log('animal', 'Lo scoiattolo si arrampica sul tronco');
        return;
      }

      if (animal.mode === 'path') {
        const e = this.edges[animal.edge];
        const len = Math.max(e.restLen, 0.08);
        const last = animal.pathIdx === animal.path.length - 1;
        const limit = last ? animal.finalT : 1;
        let nt = animal.t + (animal.speed * dt) / len;
        if (nt >= limit) {
          animal.t = limit;
          if (last) {
            animal.mode = 'perched';
            animal.age = 0;
            animal.pause = 0.45;
            animal.dir = animal.t < 0.5 ? 1 : -1;
            this._syncAnimalOnEdge(animal, 0);
            this._flutter(animal.x, animal.y, 0.3, 0.9);
            this.log('animal', 'Lo scoiattolo raggiunge il ramo · +' + animal.mass.toFixed(2).replace('.', ',') + ' kg');
            return;
          }
          animal.pathIdx += 1;
          animal.edge = animal.path[animal.pathIdx];
          animal.t = 0;
          animal.dir = 1;
          this._syncAnimalOnEdge(animal, 0);
          return;
        }
        animal.t = nt;
        this._syncAnimalOnEdge(animal, dt);
        animal.gait += dt * 15;
        return;
      }

      /* Posato: esplora i rami, poi ridiscende verso il tronco. */
      animal.age += dt;
      animal.gait += dt * 2;
      if (!animal.leaving && animal.age > animal.stay) {
        animal.leaving = true;
        animal.pause = 0;
        this.log('animal', 'Lo scoiattolo decide di ridiscendere');
      }
      if (animal.pause > 0) {
        animal.pause -= dt;
      } else {
        const e = this.edges[animal.edge];
        if (animal.leaving) {
          /* In discesa punta sempre all'estremità meno profonda del ramo. */
          const da = this.nodes[e.a].depth;
          const db = this.nodes[e.b].depth;
          if (da < db) animal.dir = -1;
          else animal.dir = 1;
        }
        const arrived = this._advanceAlongEdge(animal, animal.speed * dt);
        if (arrived >= 0) {
          if (arrived === 0 && animal.leaving) {
            this._startSquirrelExit(animal);
            return;
          }
          const next = this._chooseNextEdge(animal, arrived, animal.edge);
          if (next === null) {
            this._startSquirrelExit(animal);
            return;
          }
          if (next === animal.edge) {
            animal.dir = -animal.dir;
          } else {
            animal.edge = next;
            if (next === arrived) {
              animal.t = 1;
              animal.dir = -1;
            } else {
              animal.t = 0;
              animal.dir = 1;
            }
          }
          if (!animal.leaving && this._rng() < 0.26) animal.pause = 0.25 + this._rng() * 0.7;
        }
      }
      this._syncAnimalOnEdge(animal, dt);
    }

    _updateAnimals(dt) {
      for (const animal of this.animals) {
        if (animal.dead) continue;
        if (animal.species === 'crow') this._updateCrow(animal, dt);
        else this._updateSquirrel(animal, dt);
      }
    }

    /* Aggiunge un animale che punta al ramo più vicino al punto dato.
     * Restituisce l'animale creato, oppure null se il punto non è valido o
     * ci sono già quattro animali attivi (tre se qualcuno sta già andando via). */
    addAnimal(species, point) {
      const spec = ANIMAL_SPECS[species];
      if (!spec || !finitePoint(point)) return null;
      const active = this.animals.filter((a) => !a.dead && !a.leaving).length;
      if (active >= 4) {
        this.log('info', 'Già quattro animali sul melo: lasciane andare uno prima di aggiungerne altri');
        return null;
      }
      const hit = this._nearestTreePoint(point, { minOrder: 1 });
      if (!hit) return null;
      const side = hit.x < 0 ? -1 : 1;
      const base = {
        id: this._nextAnimalId++, species, mass: spec.mass, radius: species === 'crow' ? 0.17 : 0.13,
        speed: spec.speed,
        edge: hit.edge, t: hit.t, dir: hit.t < 0.5 ? 1 : -1,
        x: hit.x, y: hit.y, vx: 0, vy: 0, face: side < 0 ? 1 : -1,
        climbSide: side,
        phase: this._rng() * TAU, flap: this._rng() * TAU, gait: 0,
        age: 0, pause: 0, onTree: false, leaving: false, dead: false,
        stay: spec.stay[0] + this._rng() * (spec.stay[1] - spec.stay[0]),
      };

      if (species === 'crow') {
        base.mode = 'flight';
        base.startX = hit.x + side * 3.4;
        base.startY = hit.y + 1.35;
        base.ctrlX = hit.x + side * 1.45;
        base.ctrlY = hit.y + 2.15;
        base.endX = base.startX; base.endY = base.startY;
        base.x = base.startX; base.y = base.startY;
        base.flightU = 0;
        base.flightDur = 0.95;
      } else {
        base.mode = 'runIn';
        base.startX = side * 3.3;
        base.startY = 0.085;
        base.endX = side * 0.24;
        base.endY = 0.085;
        base.x = base.startX; base.y = base.startY;
        base.runU = 0;
        base.runDur = Math.max(0.6, Math.abs(base.endX - base.startX) / 3.8);
        base.targetEdge = hit.edge;
        base.targetT = hit.t;
        base.path = [];
        base.pathIdx = 0;
        base.finalT = clamp(hit.t, 0.2, 0.9);
        this.log('animal', 'Uno scoiattolo attraversa l’erba e punta al tronco');
      }
      this.animals.push(base);
      return base;
    }

    /* ---- Collisioni ------------------------------------------------- */

    /* Cerca il punto più vicino del legno. Con minOrder: 1 ignora il tronco,
     * come serve agli animali che devono posarsi su un ramo. */
    _nearestTreePoint(point, opts) {
      if (!finitePoint(point)) return null;
      const options = opts || {};
      const minOrder = options.minOrder || 0;
      const maxDist = Number.isFinite(options.maxDistance) ? options.maxDistance : Infinity;
      let best = null;
      let bestD2 = maxDist * maxDist;
      let fallback = null;
      let fallbackD2 = Infinity;
      for (let i = 1; i < this.edges.length; i++) {
        const e = this.edges[i];
        const A = this.nodes[e.a];
        const B = this.nodes[e.b];
        const ex = B.x - A.x, ey = B.y - A.y;
        const l2 = ex * ex + ey * ey || 1e-9;
        const t = clamp(((point.x - A.x) * ex + (point.y - A.y) * ey) / l2, 0, 1);
        const px = A.x + ex * t, py = A.y + ey * t;
        const dx = point.x - px, dy = point.y - py;
        const d2 = dx * dx + dy * dy;
        const candidate = { x: px, y: py, edge: i, t, distance: Math.sqrt(d2) };
        if (e.order >= minOrder) {
          if (d2 <= bestD2) { bestD2 = d2; best = candidate; }
        }
        if (d2 < fallbackD2) { fallbackD2 = d2; fallback = candidate; }
      }
      if (best) { best.distance = Math.sqrt(bestD2); return best; }
      if (minOrder === 0 && fallback && fallbackD2 <= maxDist * maxDist) {
        fallback.distance = Math.sqrt(fallbackD2);
        return fallback;
      }
      return null;
    }

    /* Risolve l'urto di un corpo circolare contro il ramo più profondo che
     * lo contiene. Restituisce il contatto risolto oppure null. */
    _sweepTree(body, radius, ignoreEdge, restitution, source) {
      let hit = null;
      let bestPen = 0;
      for (let i = 1; i < this.edges.length; i++) {
        if (i === ignoreEdge) continue;
        const e = this.edges[i];
        const A = this.nodes[e.a];
        const B = this.nodes[e.b];
        const ex = B.x - A.x, ey = B.y - A.y;
        const l2 = ex * ex + ey * ey || 1e-9;
        const t = clamp(((body.x - A.x) * ex + (body.y - A.y) * ey) / l2, 0, 1);
        const cx = A.x + ex * t, cy = A.y + ey * t;
        let nx = body.x - cx, ny = body.y - cy;
        const rSum = radius + e.radiusA + (e.radiusB - e.radiusA) * t;
        let dist = Math.sqrt(nx * nx + ny * ny);
        const pen = rSum - dist;
        if (pen <= 0 || pen <= bestPen) continue;
        if (dist < 1e-6) { nx = 0; ny = 1; dist = 1; }
        else { nx /= dist; ny /= dist; }
        bestPen = pen;
        hit = { edge: i, t, x: cx, y: cy, nx, ny, pen, r: rSum };
      }
      if (!hit) return null;

      const e = this.edges[hit.edge];
      const A = this.nodes[e.a];
      const B = this.nodes[e.b];
      const tt = hit.t;
      const avx = A.vx + (B.vx - A.vx) * tt;
      const avy = A.vy + (B.vy - A.vy) * tt;
      const rvx = body.vx - avx;
      const rvy = body.vy - avy;
      const vn = rvx * hit.nx + rvy * hit.ny;
      let impulse = 0;
      if (vn < 0) {
        const invEff = body.invMass + (1 - tt) * (1 - tt) * A.invMass + tt * tt * B.invMass;
        const rest = vn < -0.35 ? restitution : 0;
        impulse = (-(1 + rest) * vn) / Math.max(invEff, 1e-9);
        if (body.invMass > 0) {
          body.vx += impulse * body.invMass * hit.nx;
          body.vy += impulse * body.invMass * hit.ny;
        }
        if (!A.fixed) {
          A.vx -= impulse * (1 - tt) * A.invMass * hit.nx;
          A.vy -= impulse * (1 - tt) * A.invMass * hit.ny;
        }
        B.vx -= impulse * tt * B.invMass * hit.nx;
        B.vy -= impulse * tt * B.invMass * hit.ny;
      }
      body.x += hit.nx * hit.pen * 0.92;
      body.y += hit.ny * hit.pen * 0.92;
      hit.impulse = impulse;
      hit.vn = vn;
      return hit;
    }

    /* Risolve il contatto col suolo. Restituisce la velocità d'impatto
     * assorbita (zero se il corpo stava già appoggiato). */
    _collideGround(body, restitution, friction, dt) {
      let impact = 0;
      if (body.y > body.radius) {
        body.grounded = false;
        return 0;
      }
      body.y = body.radius;
      body.grounded = true;
      if (body.vy < 0) {
        const speed = -body.vy;
        if (speed > 0.55) {
          impact = speed;
          body.vy = speed * restitution;
        } else {
          body.vy = 0;
        }
        body.vx *= friction;
      }
      const slow = Math.abs(body.vx) < 0.12 ? 3.2 : 1.15;
      body.vx *= Math.exp(-slow * dt);
      if (Math.abs(body.vx) < 0.018) body.vx = 0;
      body.spin = body.vx / Math.max(body.radius, 0.02);
      if (Math.abs(body.vy) < 0.05) body.vy = 0;
      if (Math.abs(body.vx) < 0.02 && Math.abs(body.vy) < 0.05) body.sleep += dt;
      else body.sleep = 0;
      return impact;
    }

    _collideWorld(dt) {
      const apples = this.apples;

      /* 1. Proiettili contro legno, mele e suolo. */
      for (const p of this.projectiles) {
        if (p.dead) continue;
        const treeHit = this._sweepTree(p, p.radius, -1, p.restitution, 'projectile');
        if (treeHit && treeHit.impulse > 0.14) {
          const e = this.edges[treeHit.edge];
          const strength = Math.min(2.8, 0.35 + treeHit.impulse / 2.8);
          this._flutter(treeHit.x, treeHit.y, Math.min(1.2, strength * 0.55), 1.5);
          this._spawnBurst(treeHit.x, treeHit.y, Math.round(3 + strength * 2.5), 'wood', strength, -treeHit.nx, -treeHit.ny);
          if (strength > 0.75) this._spawnBurst(treeHit.x, treeHit.y, 2, 'dust', strength, -treeHit.nx, 0.2);
          if (treeHit.impulse > 0.44 && this.time - p.lastLogT > 0.35) {
            p.lastLogT = this.time;
            const where = e.order === 0 ? 'il tronco' : e.order === 1 ? 'un ramo' : 'un rametto';
            const label = p.kind === 'ball' ? 'La palla' : 'La mela';
            this.log('impact', label + ' colpisce ' + where + ' · ' + strength.toFixed(1).replace('.', ',') + ' N·s');
          }
        }

        for (const apple of apples) {
          const dx = apple.x - p.x;
          const dy = apple.y - p.y;
          const rSum = apple.radius + p.radius;
          const d2 = dx * dx + dy * dy;
          if (d2 >= rSum * rSum) continue;
          const dist = Math.sqrt(d2);
          let nx = dx / (dist || 1), ny = dy / (dist || 1);
          if (dist < 1e-6) { nx = 0; ny = 1; }
          const pen = rSum - dist;
          const rvx = p.vx - apple.vx;
          const rvy = p.vy - apple.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn <= 0) continue;

          const invSum = p.invMass + apple.invMass;
          const j = ((1 + 0.28) * vn) / invSum;
          let broke = false;
          if (apple.attached && (vn > 0.5 || j > 0.11)) {
            this._detachApple(apple, 'urto');
            broke = true;
          }
          apple.vx += j * apple.invMass * nx;
          apple.vy += j * apple.invMass * ny;
          p.vx -= j * p.invMass * nx;
          p.vy -= j * p.invMass * ny;
          p.x -= nx * pen * 0.35; p.y -= ny * pen * 0.35;
          apple.x += nx * pen * 0.35; apple.y += ny * pen * 0.35;
          if (j > 0.12) this._flutter(apple.x, apple.y, 0.45, 0.9);
          if (broke) this._spawnBurst(apple.x, apple.y, 4, 'apple', 0.8, nx, ny);
          if (!broke && p.kind === 'ball' && this.time - p.lastLogT > 0.25) {
            p.lastLogT = this.time;
            this.log('impact', 'La palla centra una mela');
          }
        }

        const impact = this._collideGround(p, p.restitution, 0.84, dt);
        if (impact > 0.7) {
          this._spawnBurst(p.x, p.radius, 3, 'dust', Math.min(1.5, impact * 0.28), 0, 0.4);
          if (p.kind === 'ball' && this.time - p.lastLogT > 0.4) {
            p.lastLogT = this.time;
            this.log('impact', 'La palla rimbalza sull’erba');
          }
        }
      }

      /* 2. Mele libere contro legno e suolo. */
      for (const apple of apples) {
        if (apple.attached) continue;
        const ignore = this.time < apple.ignoreUntil ? apple.ignoreEdge : -1;
        const treeHit = this._sweepTree(apple, apple.radius, ignore, 0.27, 'apple');
        if (treeHit && treeHit.impulse > 0.1) {
          this._flutter(treeHit.x, treeHit.y, 0.35, 0.9);
          this._spawnBurst(treeHit.x, treeHit.y, 2, 'wood', 0.45, -treeHit.nx, 0.2);
        }
        const impact = this._collideGround(apple, 0.27, 0.82, dt);
        if (impact > 0.55) {
          if (!apple.landed) {
            apple.landed = true;
            this.log('apple', 'Una mela tocca l’erba');
            this._spawnBurst(apple.x, apple.radius, 3, 'grass', Math.min(1.2, impact * 0.25), 0, 0.5);
            this._spawnBurst(apple.x, apple.radius, 2, 'dust', 0.6, 0, 0.4);
          } else if (impact > 1.2) {
            this._spawnBurst(apple.x, apple.radius, 2, 'grass', 0.45, 0, 0.4);
          }
        }
      }

      /* 3. Collisioni tra mele: almeno una delle due deve essere libera. */
      for (let i = 0; i < apples.length; i++) {
        const A = apples[i];
        for (let j = i + 1; j < apples.length; j++) {
          const B = apples[j];
          if (A.attached && B.attached) continue;
          const dx = B.x - A.x, dy = B.y - A.y;
          const rSum = A.radius + B.radius;
          const d2 = dx * dx + dy * dy;
          if (d2 >= rSum * rSum) continue;
          const dist = Math.sqrt(d2);
          const nx = dist > 1e-6 ? dx / dist : 0;
          const ny = dist > 1e-6 ? dy / dist : 1;
          const pen = rSum - dist;
          const invA = A.attached ? 0 : A.invMass;
          const invB = B.attached ? 0 : B.invMass;
          const invSum = invA + invB;
          if (invSum <= 0) continue;
          A.x -= nx * pen * (invA / invSum);
          A.y -= ny * pen * (invA / invSum);
          B.x += nx * pen * (invB / invSum);
          B.y += ny * pen * (invB / invSum);
          const vn = (B.vx - A.vx) * nx + (B.vy - A.vy) * ny;
          if (vn < 0) {
            const jImp = (-(1 + 0.18) * vn) / invSum;
            A.vx -= jImp * invA * nx; A.vy -= jImp * invA * ny;
            B.vx += jImp * invB * nx; B.vy += jImp * invB * ny;
          }
        }
      }
    }

    /* ---- Lancio e particelle ---------------------------------------- */

    /* Calcola la parabola che porta un oggetto dal bordo della scena al
     * bersaglio con la gravità corrente. È pura: serve sia al lancio sia
     * all'anteprima tratteggiata del mirino. */
    launchPlan(kind, target) {
      const spec = LAUNCH_SPECS[kind];
      if (!spec || !finitePoint(target)) return null;
      const tx = clamp(target.x, -6.0, 6.0);
      const ty = clamp(target.y, 0.06, 8.4);
      const side = tx < 0 ? -1 : 1;
      const ox = side * 4.3;
      const oy = kind === 'ball' ? 1.28 : 1.42;
      const dx = tx - ox;
      const time = clamp(Math.abs(dx) / 6.4, 0.32, 0.94);
      const vx = dx / time;
      const vy = (ty - oy + 0.5 * this.gravity * time * time) / time;
      const points = [];
      for (let i = 0; i <= 24; i++) {
        const u = (i / 24) * time;
        points.push({
          x: ox + vx * u,
          y: oy + vy * u - 0.5 * this.gravity * u * u,
          t: u,
        });
      }
      return { kind, originX: ox, originY: oy, vx, vy, time, target: { x: tx, y: ty }, points };
    }

    /* Lancia una mela o una palla verso il bersaglio. Restituisce il
     * proiettile aggiunto, oppure null se il tipo o il punto non sono validi. */
    launch(kind, target) {
      const spec = LAUNCH_SPECS[kind];
      const plan = this.launchPlan(kind, target);
      if (!spec || !plan) return null;
      if (this.projectiles.length >= 14) {
        const removable = this.projectiles.find((p) => p.sleep > 1.2) || this.projectiles[0];
        if (removable) removable.dead = true;
      }
      const p = {
        id: this._nextProjectileId++, kind, mass: spec.mass, invMass: 1 / spec.mass,
        radius: spec.radius, restitution: spec.restitution, drag: spec.drag,
        x: plan.originX, y: plan.originY, vx: plan.vx, vy: plan.vy,
        angle: 0, spin: (kind === 'ball' ? -2.6 : -1.4) * (plan.vx >= 0 ? 1 : -1),
        age: 0, sleep: 0, grounded: false, dead: false,
        lastLogT: -9, lastHitT: -9,
      };
      this.projectiles.push(p);
      this.log('launch', kind === 'ball'
        ? 'Palla di legno lanciata · 2,4 kg'
        : 'Mela lanciata verso la chioma · 0,2 kg');
      return p;
    }

    _spawnBurst(x, y, count, kind, strength, dirX, dirY) {
      if (this._silent || count <= 0) return;
      const palette = {
        wood: ['#70533a', '#8d6d4d', '#4e3828', '#ad8a63'],
        dust: ['#dfd1b6', '#c8b58f', '#efe4cd'],
        leaf: ['#587f48', '#749653', '#3d6844', '#94a85e'],
        apple: ['#e48a55', '#d64f37', '#b43a2d', '#f2b36f'],
        grass: ['#8ca35f', '#b5c27d', '#5e7e4c', '#d5c58d'],
      }[kind] || ['#d8c8a8'];
      const rng = this._rng;
      const biasX = (dirX || 0) * 0.9;
      const biasY = dirY || 0;
      for (let i = 0; i < count && this.particles.length < MAX_PARTICLES; i++) {
        const a = rng() * TAU;
        const speed = (0.35 + strength * (0.55 + rng() * 1.7)) * (kind === 'dust' ? 0.5 : 1);
        const gravity = kind === 'dust' ? -0.15 : kind === 'leaf' ? 2.2 : kind === 'apple' ? 7 : 5.2;
        const life = kind === 'dust' ? 0.55 + rng() * 0.5 : 0.5 + rng() * 0.8;
        this.particles.push({
          kind,
          x: x + (rng() - 0.5) * 0.08,
          y: y + (rng() - 0.5) * 0.08,
          vx: Math.cos(a) * speed + biasX * (0.4 + rng()),
          vy: Math.sin(a) * speed * 0.7 + 0.35 + biasY * 0.4,
          gravity, drag: kind === 'dust' ? 2.4 : kind === 'leaf' ? 2.8 : 0.9,
          size: kind === 'dust' ? 0.035 + rng() * 0.06 : kind === 'wood' ? 0.02 + rng() * 0.035 : 0.028 + rng() * 0.035,
          color: palette[Math.floor(rng() * palette.length)],
          rot: rng() * TAU, spin: (rng() - 0.5) * 9,
          life, maxLife: life,
        });
      }
    }

    /* Ritaglia proiettili vecchi, animali usciti e voci di diario in eccesso. */
    _prune(dt) {
      if (this.projectiles.length) {
        for (const p of this.projectiles) {
          if (p.dead) continue;
          if (p.age > 28 || p.x < -7.8 || p.x > 7.8 || p.y < -2) p.dead = true;
        }
        if (this.projectiles.some((p) => p.dead)) {
          this.projectiles = this.projectiles.filter((p) => !p.dead);
        }
      }
      if (this.animals.length && this.animals.some((a) => a.dead)) {
        this.animals = this.animals.filter((a) => !a.dead);
      }
      for (const apple of this.apples) {
        if (!apple.attached && apple.y < -1.5) {
          apple.y = apple.radius;
          apple.vy = 0;
          apple.vx = 0;
        }
      }
    }

    /* Campiona due volte al secondo di gioco l'onda del tronco e la
     * deformazione massima. Le serie sono brevi: bastano al grafico e alla
     * stima della frequenza, senza accumulare memoria durante la sessione. */
    _sample(dt) {
      if (this._silent) return;
      this._sampleAcc += dt;
      if (this._sampleAcc < SAMPLE_DT) return;
      this._sampleAcc -= SAMPLE_DT;
      const nodes = this.nodes;
      let maxDisp = 0;
      for (let i = 1; i < nodes.length; i++) {
        const n = nodes[i];
        const dx = n.x - n.restX, dy = n.y - n.restY;
        const d2 = dx * dx + dy * dy;
        if (d2 > maxDisp) maxDisp = d2;
      }
      maxDisp = Math.sqrt(maxDisp);
      const top = nodes[this.trunk[this.trunk.length - 1]];
      const trunkDx = top.x - top.restX;
      this.history.push({ t: this.time, disp: maxDisp * 100, trunkDx });
      if (this.history.length > MAX_HISTORY) this.history.shift();
      this.oscSamples.push({ t: this.time, d: trunkDx });
      if (this.oscSamples.length > MAX_OSC_SAMPLES) this.oscSamples.shift();
    }

    _estimateFrequency() {
      const samples = this.oscSamples;
      if (samples.length < 24) return 0;
      const now = this.time;
      let sign = 0, crossings = 0, firstCross = 0, lastCross = 0;
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        if (s.t < now - 5.5) continue;
        let nextSign = 0;
        if (s.d > 0.0024) nextSign = 1;
        else if (s.d < -0.0024) nextSign = -1;
        if (nextSign === 0) continue;
        if (sign !== 0 && nextSign !== sign) {
          crossings++;
          if (crossings === 1) firstCross = s.t;
          lastCross = s.t;
        }
        sign = nextSign;
      }
      if (crossings < 2) return 0;
      const span = lastCross - firstCross;
      if (span < 0.2) return 0;
      return crossings / (2 * span);
    }

    /* Fotografia dei numeri mostrati nel quaderno di campo. Tutto è derivato
     * dallo stato corrente: nessun valore viene stimato o simulato a parte. */
    getTelemetry() {
      const nodes = this.nodes;
      let maxDisp = 0, maxSpeed = 0;
      for (let i = 1; i < nodes.length; i++) {
        const n = nodes[i];
        const dx = n.x - n.restX, dy = n.y - n.restY;
        const d2 = dx * dx + dy * dy;
        if (d2 > maxDisp) maxDisp = d2;
        const s2 = n.vx * n.vx + n.vy * n.vy;
        if (s2 > maxSpeed) maxSpeed = s2;
      }
      maxDisp = Math.sqrt(maxDisp);
      maxSpeed = Math.sqrt(maxSpeed);

      let maxStress = 0, maxStrain = 0;
      for (let i = 1; i < this.edges.length; i++) {
        const e = this.edges[i];
        if (e.stressMPa > maxStress) maxStress = e.stressMPa;
        if (Math.abs(e.strain) > maxStrain) maxStrain = Math.abs(e.strain);
      }

      let attached = 0, free = 0, appleMass = 0;
      for (const a of this.apples) {
        if (a.attached) { attached++; appleMass += a.mass; }
        else free++;
      }
      let onTree = 0, flying = 0, animalMass = 0, animalsTotal = 0;
      for (const a of this.animals) {
        if (a.dead) continue;
        animalsTotal++;
        if (a.onTree) { onTree++; animalMass += a.mass; }
        else flying++;
      }
      const g = this.gravity;
      return {
        time: this.time,
        gravity: g,
        elasticity: this.elasticity,
        breeze: this.breeze,
        maxDispM: maxDisp,
        maxDispCm: maxDisp * 100,
        maxSpeed,
        maxStrain,
        stressMPa: maxStress,
        stressKPa: maxStress * 1000,
        attachedApples: attached,
        freeApples: free,
        totalApples: this.apples.length,
        appleMass,
        animalsOnTree: onTree,
        animalsInTransit: flying,
        animalsTotal,
        animalMass,
        loadKg: appleMass + animalMass,
        frequencyHz: this._estimateFrequency(),
        history: this.history,
      };
    }
  }

  return { OrchardSim, FIXED_DT, DEFAULTS, LIMITS, LAUNCH_SPECS, ANIMAL_SPECS };
});
