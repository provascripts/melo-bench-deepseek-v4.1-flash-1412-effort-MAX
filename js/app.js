/*
 * Cabina di regia del laboratorio: collega l'interfaccia al motore fisico,
 * gestisce puntatore e tastiera, aggiorna il quaderno di campo e disegna il
 * grafico dell'oscillazione. Nessun valore mostrato qui viene inventato:
 * tutto arriva da OrchardSim.getTelemetry().
 */
(function () {
  'use strict';

  const { OrchardSim, DEFAULTS } = window.MeloPhysics;
  const { OrchardRenderer } = window.MeloRenderer;
  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  const TOOL_COPY = {
    shake: {
      name: 'Scuoti',
      long: 'Trascina sui rami per scuotere <span>·</span> tieni premuto per una scossa',
      short: 'Trascina sui rami. Tieni premuto: scossa.',
      announce: 'Strumento Scuoti: trascina sui rami o tieni premuto per una scossa.',
    },
    apple: {
      name: 'Mela',
      long: 'Clicca un punto della chioma per lanciare una mela <span>·</span> 0,2 kg',
      short: 'Tocca la chioma per lanciare una mela.',
      announce: 'Strumento Mela: clicca un punto della scena per lanciare una mela da 0,2 kg.',
    },
    ball: {
      name: 'Palla',
      long: 'Clicca un ramo o una mela per colpirlo con la palla <span>·</span> 2,4 kg',
      short: 'Tocca il bersaglio: palla da 2,4 kg.',
      announce: 'Strumento Palla: clicca un ramo o una mela per lanciare una palla da 2,4 kg.',
    },
    crow: {
      name: 'Corvo',
      long: 'Clicca un ramo: il corvo vola, atterra e cammina <span>·</span> 0,9 kg',
      short: 'Tocca un ramo: atterra un corvo.',
      announce: 'Strumento Corvo: clicca un ramo per far atterrare un corvo da 0,9 kg.',
    },
    squirrel: {
      name: 'Scoiattolo',
      long: 'Clicca un ramo: lo scoiattolo sale dal tronco e lo carica <span>·</span> 1,25 kg',
      short: 'Tocca un ramo: sale uno scoiattolo.',
      announce: 'Strumento Scoiattolo: clicca un ramo per far salire uno scoiattolo da 1,25 kg.',
    },
  };

  const $ = (id) => document.getElementById(id);
  const els = {
    canvas: $('scene'),
    brand: $('brandHome'),
    btnPhysics: $('btnPhysics'),
    btnNotes: $('btnNotes'),
    btnPause: $('btnPause'),
    btnReset: $('btnReset'),
    btnCloseNotes: $('btnCloseNotes'),
    btnDefaults: $('btnDefaults'),
    fieldNotes: $('fieldNotes'),
    physicsLegend: $('physicsLegend'),
    liveLineText: $('liveLineText'),
    notesStateText: $('notesStateText'),
    toolHint: $('toolHint'),
    announcer: $('announcer'),
    toast: $('toast'),
    journalList: $('journalList'),
    mDisp: $('mDisp'),
    mStress: $('mStress'),
    mApples: $('mApples'),
    mApplesTotal: $('mApplesTotal'),
    mApplesSub: $('mApplesSub'),
    mAnimals: $('mAnimals'),
    mAnimalsSub: $('mAnimalsSub'),
    mFreq: $('mFreq'),
    pulseScale: $('pulseScale'),
    pulseChart: $('pulseChart'),
    rngGravity: $('rngGravity'),
    outGravity: $('outGravity'),
    rngElasticity: $('rngElasticity'),
    outElasticity: $('outElasticity'),
    rngBreeze: $('rngBreeze'),
    outBreeze: $('outBreeze'),
  };
  const toolButtons = Array.from(document.querySelectorAll('.tool'));
  const chartCtx = els.pulseChart.getContext('2d');

  const state = {
    tool: 'shake',
    paused: false,
    physicsView: false,
    panelOpen: window.innerWidth >= 1100,
  };
  const isPhone = () => window.innerWidth < 760;

  let sim = null;
  let renderer = null;
  let params = null;
  let toastTimer = 0;
  let announceTimer = 0;
  let lastEventId = 0;
  let journalFeed = [];
  let lastUiUpdate = 0;
  let lastFrame = 0;
  let dragging = false;
  let dragPointerId = null;
  let lastWorldX = 0;
  let lastWorldY = 0;
  let shakeWorld = { x: 0, y: 1.7 };
  let lastRepeat = 0;

  const fmt1 = (n) => n.toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmt2 = (n) => n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }
  function announce(text) {
    window.clearTimeout(announceTimer);
    els.announcer.textContent = '';
    announceTimer = window.setTimeout(() => { els.announcer.textContent = text; }, 40);
  }
  function showToast(text, duration) {
    els.toast.textContent = text;
    els.toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => els.toast.classList.remove('is-visible'), duration || 2600);
  }
  function formatEventTime(t) {
    const sec = Math.max(0, Math.floor(t));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  }

  /* ---- Pannello, strumenti e stato ------------------------------- */

  function syncPanelDom() {
    els.fieldNotes.classList.toggle('is-closed', !state.panelOpen);
    try { els.fieldNotes.inert = !state.panelOpen; } catch (_) { /* browser senza inert */ }
    els.btnNotes.setAttribute('aria-pressed', String(state.panelOpen));
    els.btnNotes.setAttribute('aria-expanded', String(state.panelOpen));
    document.body.classList.toggle('notes-open', state.panelOpen);
  }

  function setPanelOpen(open, silent) {
    const next = !!open;
    if (next === state.panelOpen && renderer) return;
    state.panelOpen = next;
    syncPanelDom();
    if (renderer) renderer.setPanelOpen(next);
    if (!silent) announce(next ? 'Quaderno di campo aperto.' : 'Quaderno di campo chiuso.');
  }

  function updateHint() {
    const copy = TOOL_COPY[state.tool];
    els.toolHint.innerHTML = isPhone() ? copy.short : copy.long;
  }

  function stopShake() {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove('is-shaking');
    if (dragPointerId !== null && els.canvas.hasPointerCapture && els.canvas.hasPointerCapture(dragPointerId)) {
      try { els.canvas.releasePointerCapture(dragPointerId); } catch (_) { /* il puntatore è già uscito */ }
    }
    dragPointerId = null;
  }

  function setTool(tool, silent) {
    if (!TOOL_COPY[tool]) return;
    stopShake();
    state.tool = tool;
    document.body.dataset.tool = tool;
    for (const btn of toolButtons) {
      const active = btn.dataset.tool === tool;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    if (renderer) renderer.tool = tool;
    updateHint();
    if (!silent) announce(TOOL_COPY[tool].announce);
  }

  function setPaused(paused, silent) {
    state.paused = !!paused;
    document.body.classList.toggle('is-paused', state.paused);
    els.btnPause.setAttribute('aria-pressed', String(state.paused));
    els.btnPause.setAttribute('aria-label', state.paused ? 'Riprendi la simulazione' : 'Metti in pausa');
    els.btnPause.title = state.paused ? 'Riprendi (P)' : 'Pausa (P)';
    const liveText = state.paused ? 'Simulazione in pausa' : 'Simulazione in tempo reale';
    els.liveLineText.textContent = liveText;
    els.notesStateText.textContent = state.paused ? 'in pausa' : 'in tempo reale';
    if (state.paused) stopShake();
    if (!silent) announce(state.paused ? 'Simulazione in pausa.' : 'Simulazione ripresa.');
  }

  function setPhysicsView(on, silent) {
    state.physicsView = !!on;
    document.body.classList.toggle('physics-on', state.physicsView);
    els.btnPhysics.setAttribute('aria-pressed', String(state.physicsView));
    els.physicsLegend.classList.toggle('is-visible', state.physicsView);
    els.physicsLegend.setAttribute('aria-hidden', String(!state.physicsView));
    if (renderer) renderer.physicsView = state.physicsView;
    if (!silent) announce(state.physicsView
      ? 'Vista fisica attiva: colore dei rami uguale deformazione, cerchi uguali massa, frecce uguali velocità.'
      : 'Vista fisica disattivata.');
  }

  /* ---- Diario di campo -------------------------------------------- */

  function drainEvents() {
    let changed = false;
    for (const e of sim.events) {
      if (e.id <= lastEventId) continue;
      lastEventId = e.id;
      journalFeed.unshift(e);
      changed = true;
    }
    if (!changed) return;
    journalFeed = journalFeed.slice(0, 2);
    const frag = document.createDocumentFragment();
    for (const e of journalFeed) {
      const li = document.createElement('li');
      li.className = 'journal-item';
      li.dataset.type = e.type;
      const time = document.createElement('span');
      time.className = 'j-time';
      time.textContent = formatEventTime(e.time);
      const dot = document.createElement('span');
      dot.className = 'j-dot';
      dot.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.className = 'j-text';
      text.textContent = e.text;
      li.append(time, dot, text);
      frag.append(li);
    }
    els.journalList.replaceChildren(frag);
  }

  /* ---- Grafico dell'oscillazione ---------------------------------- */

  function drawPulseChart(t) {
    const rect = els.pulseChart.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, Math.round(rect.width * dpr));
    const ch = Math.max(1, Math.round(rect.height * dpr));
    if (els.pulseChart.width !== cw || els.pulseChart.height !== ch) {
      els.pulseChart.width = cw;
      els.pulseChart.height = ch;
    }
    const ctx = chartCtx, W = rect.width, H = rect.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const padX = 2, padTop = 6, padBottom = 4;
    const windowSec = 6;
    const tEnd = sim.time;
    const tStart = tEnd - windowSec;
    const hist = t.history;
    let peak = 0;
    for (const h of hist) if (h.t >= tStart - 0.1) peak = Math.max(peak, h.disp);
    const scale = Math.max(0.65, peak * 1.2);

    /* Due linee guida discretissime. */
    ctx.strokeStyle = 'rgba(244,238,222,0.085)';
    ctx.lineWidth = 1;
    for (const frac of [0.32, 0.61]) {
      const y = Math.round(H * frac) + 0.5;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(244,238,222,0.13)';
    ctx.beginPath(); ctx.moveTo(0, H - padBottom + 0.5); ctx.lineTo(W, H - padBottom + 0.5); ctx.stroke();

    const pts = [];
    for (const h of hist) {
      if (h.t < tStart - 0.2) continue;
      if (h.t > tEnd + 0.001) break;
      const x = padX + clamp((h.t - tStart) / windowSec, 0, 1) * (W - padX * 2);
      const y = H - padBottom - clamp(h.disp / scale, 0, 1.15) * (H - padTop - padBottom);
      pts.push({ x, y });
    }
    if (!pts.length) pts.push({ x: padX, y: H - padBottom });
    const last = pts[pts.length - 1];
    const rightX = W - padX;

    /* Riempimento morbido sotto la curva. */
    ctx.beginPath();
    ctx.moveTo(pts[0].x, H - padBottom);
    for (const p of pts) ctx.lineTo(p.x, p.y);
    ctx.lineTo(rightX, last.y);
    ctx.lineTo(rightX, H - padBottom);
    ctx.closePath();
    const fill = ctx.createLinearGradient(0, padTop, 0, H - padBottom);
    fill.addColorStop(0, 'rgba(244,199,111,0.3)');
    fill.addColorStop(1, 'rgba(244,199,111,0.015)');
    ctx.fillStyle = fill;
    ctx.fill();

    /* Curva: verde tenue a sinistra, oro caldo sul presente. */
    const line = ctx.createLinearGradient(0, 0, W, 0);
    line.addColorStop(0, 'rgba(143,190,159,0.72)');
    line.addColorStop(0.55, '#ebc16d');
    line.addColorStop(1, '#f5cf82');
    ctx.strokeStyle = line;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
      else ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.lineTo(rightX, last.y);
    ctx.stroke();

    /* Punto luminoso sul presente. */
    ctx.beginPath();
    ctx.arc(rightX, last.y, 5.5, 0, TAU);
    ctx.fillStyle = 'rgba(244,199,111,0.18)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(rightX, last.y, 2.3, 0, TAU);
    ctx.fillStyle = '#fff0ca';
    ctx.fill();

    setText(els.pulseScale, 'picco ' + fmt1(peak) + ' cm');
  }

  /* ---- Numeri del quaderno --------------------------------------- */

  function updateTelemetryUI(t) {
    setText(els.mDisp, fmt1(t.maxDispCm));
    setText(els.mStress, String(Math.round(t.stressKPa)));
    setText(els.mApples, String(t.attachedApples));
    setText(els.mApplesTotal, '/ ' + t.totalApples);
    setText(els.mApplesSub, t.freeApples > 0
      ? t.freeApples + ' a terra · ' + fmt1(t.appleMass) + ' kg'
      : fmt1(t.appleMass) + ' kg di frutti');
    setText(els.mAnimals, String(t.animalsOnTree));
    setText(els.mAnimalsSub, t.animalsTotal === 0
      ? 'nessun carico extra'
      : t.animalsOnTree > 0
        ? fmt1(t.animalMass) + ' kg di carico'
        : t.animalsInTransit + ' in arrivo');
    setText(els.mFreq, t.frequencyHz > 0.005 ? fmt2(t.frequencyHz) : '0,00');
  }

  /* ---- Parametri fisici ------------------------------------------ */

  function setupRange(input, output, min, max, format, apply) {
    const sync = () => {
      const value = parseFloat(input.value);
      if (!Number.isFinite(value)) return;
      apply(value);
      const text = format(value);
      output.textContent = text;
      input.setAttribute('aria-valuetext', text);
      input.style.setProperty('--fill', clamp((value - min) / (max - min) * 100, 0, 100).toFixed(1) + '%');
    };
    input.addEventListener('input', sync);
    return {
      sync,
      set(value) { input.value = String(value); sync(); },
    };
  }

  function setupParams() {
    params = {
      gravity: setupRange(els.rngGravity, els.outGravity, 1.6, 18, (v) => fmt2(v) + ' m/s²', (v) => sim.setGravity(v)),
      elasticity: setupRange(els.rngElasticity, els.outElasticity, 0.55, 1.55, (v) => fmt2(v) + '×', (v) => sim.setElasticity(v)),
      breeze: setupRange(els.rngBreeze, els.outBreeze, 0, 1, (v) => Math.round(v * 100) + '%', (v) => sim.setBreeze(v)),
    };
    params.gravity.set(DEFAULTS.gravity);
    params.elasticity.set(DEFAULTS.elasticity);
    params.breeze.set(DEFAULTS.breeze);
  }

  function restoreDefaults() {
    params.gravity.set(DEFAULTS.gravity);
    params.elasticity.set(DEFAULTS.elasticity);
    params.breeze.set(DEFAULTS.breeze);
    sim.log('info', 'Gravità, elasticità e brezza tornano ai valori iniziali');
    showToast('Valori iniziali ripristinati');
    announce('Gravità, elasticità e brezza riportate ai valori iniziali.');
  }

  function resetSimulation() {
    stopShake();
    sim.reset();
    renderer.trails.clear();
    lastEventId = 0;
    journalFeed = [];
    params.gravity.set(sim.gravity);
    params.elasticity.set(sim.elasticity);
    params.breeze.set(sim.breeze);
    setPaused(false, true);
    drainEvents();
    const t = sim.getTelemetry();
    updateTelemetryUI(t);
    drawPulseChart(t);
    showToast('Orto ripristinato: quattordici mele sui rami');
    announce('Orto ripristinato. Quattordici mele sui rami.');
  }

  /* ---- Puntatore -------------------------------------------------- */

  function canvasPoint(e) {
    const rect = els.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function setPointer(p, inside) {
    renderer.pointer.x = p.x;
    renderer.pointer.y = p.y;
    renderer.pointer.inside = !!inside;
  }
  function pointerInside(p) {
    return p.x >= 0 && p.y >= 0 && p.x <= renderer.w && p.y <= renderer.h;
  }

  function bindPointer() {
    els.canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (state.paused) setPaused(false, true);
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      const p = canvasPoint(e);
      setPointer(p, true);
      const world = renderer.screenToWorld(p.x, p.y);
      if (state.tool === 'shake') {
        e.preventDefault();
        dragging = true;
        dragPointerId = e.pointerId;
        lastWorldX = world.x;
        lastWorldY = world.y;
        shakeWorld = { x: world.x, y: world.y };
        document.body.classList.add('is-shaking');
        try { els.canvas.setPointerCapture(e.pointerId); } catch (_) { /* puntatore non catturabile */ }
        sim.shakeAt(world, 0.92);
        lastRepeat = performance.now();
        return;
      }
      if (state.tool === 'apple' || state.tool === 'ball') {
        const projectile = sim.launch(state.tool, world);
        if (projectile) {
          announce(state.tool === 'apple' ? 'Mela lanciata verso la chioma.' : 'Palla di legno lanciata.');
        }
        return;
      }
      const animal = sim.addAnimal(state.tool, world);
      if (!animal) {
        const message = 'Già quattro animali sul melo: aspetta che uno lasci il ramo.';
        showToast(message);
        announce(message);
      } else {
        announce(state.tool === 'crow' ? 'Corvo in arrivo sul ramo.' : 'Scoiattolo in cammino verso il tronco.');
      }
    });

    els.canvas.addEventListener('pointermove', (e) => {
      const p = canvasPoint(e);
      setPointer(p, pointerInside(p));
      if (!dragging || e.pointerId !== dragPointerId) return;
      const world = renderer.screenToWorld(p.x, p.y);
      shakeWorld = { x: world.x, y: world.y };
      if (state.tool !== 'shake') return;
      const dx = world.x - lastWorldX;
      const dy = world.y - lastWorldY;
      if (Math.abs(dx) + Math.abs(dy) > 0.0005) {
        sim.pushAt(world, dx, dy, 0.85);
        lastWorldX = world.x;
        lastWorldY = world.y;
      }
    });

    const finish = (e) => {
      if (e && e.pointerId !== undefined && dragPointerId !== null && e.pointerId !== dragPointerId) return;
      if (e) {
        const p = canvasPoint(e);
        setPointer(p, pointerInside(p));
      }
      stopShake();
    };
    els.canvas.addEventListener('pointerup', finish);
    els.canvas.addEventListener('pointercancel', (e) => {
      if (e.pointerId !== dragPointerId) return;
      setPointer({ x: 0, y: 0 }, false);
      stopShake();
    });
    els.canvas.addEventListener('pointerleave', () => {
      if (!dragging) renderer.pointer.inside = false;
    });
    els.canvas.addEventListener('pointerenter', (e) => {
      const p = canvasPoint(e);
      setPointer(p, true);
    });
    els.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /* ---- Comandi e scorciatoie ------------------------------------- */

  function bindControls() {
    /* Un clic col mouse non deve lasciare fuoco sul pulsante: il prossimo
     * Spazio è una scossa, mentre da tastiera (detail 0) il fuoco resta. */
    const releasePointerFocus = (e) => { if (e.detail > 0) e.currentTarget.blur(); };
    for (const btn of toolButtons) {
      btn.addEventListener('click', (e) => { setTool(btn.dataset.tool); releasePointerFocus(e); });
    }
    els.btnPhysics.addEventListener('click', (e) => { setPhysicsView(!state.physicsView); releasePointerFocus(e); });
    els.btnNotes.addEventListener('click', (e) => { setPanelOpen(!state.panelOpen); releasePointerFocus(e); });
    els.btnCloseNotes.addEventListener('click', (e) => { setPanelOpen(false); releasePointerFocus(e); });
    els.btnPause.addEventListener('click', (e) => { setPaused(!state.paused); releasePointerFocus(e); });
    els.btnReset.addEventListener('click', (e) => { resetSimulation(); releasePointerFocus(e); });
    els.btnDefaults.addEventListener('click', (e) => { restoreDefaults(); releasePointerFocus(e); });
    els.brand.addEventListener('click', (e) => {
      e.preventDefault();
      resetSimulation();
      releasePointerFocus(e);
    });

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target;
      const tag = target && target.tagName ? target.tagName.toLowerCase() : '';
      const field = tag === 'input' || tag === 'textarea' || tag === 'select';
      const control = field || tag === 'button' || tag === 'a';
      if (field) {
        if (e.key === 'Escape') target.blur();
        return;
      }
      /* Da tastiera Invio e Spazio attivano il controllo che ha il fuoco;
       * i clic col mouse invece lo rilasciano, così Spazio scuote il melo. */
      if (control && (e.key === 'Escape' || e.key === 'Enter' || e.code === 'Space')) {
        if (e.key === 'Escape') target.blur();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        if (state.paused) setPaused(false, true);
        sim.shakeAt({ x: 0, y: 1.7 }, 0.95);
        announce('Scossa al melo.');
        return;
      }
      const key = e.key.toLowerCase();
      let handled = true;
      if (key === '1') setTool('shake');
      else if (key === '2') setTool('apple');
      else if (key === '3') setTool('ball');
      else if (key === '4') setTool('crow');
      else if (key === '5') setTool('squirrel');
      else if (key === 'v') setPhysicsView(!state.physicsView);
      else if (key === 'p') setPaused(!state.paused);
      else if (key === 'r') resetSimulation();
      else if (key === 'q') setPanelOpen(!state.panelOpen);
      else if (key === 'escape' && state.panelOpen && window.innerWidth < 1100) setPanelOpen(false);
      else handled = false;
      /* Una scorciatoia riporta il fuoco al documento: il prossimo Spazio
       * non riattiva il pulsante che lo aveva prima. */
      if (handled && control) target.blur();
    });

    let resizeQueued = 0;
    window.addEventListener('resize', () => {
      window.cancelAnimationFrame(resizeQueued);
      resizeQueued = window.requestAnimationFrame(() => {
        renderer.resize();
        updateHint();
      });
    });
    document.addEventListener('visibilitychange', () => {
      lastFrame = performance.now();
    });
  }

  /* ---- Ciclo principale ------------------------------------------ */

  function frame(now) {
    window.requestAnimationFrame(frame);
    if (!lastFrame) lastFrame = now;
    let dt = (now - lastFrame) / 1000;
    lastFrame = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;

    if (!state.paused) {
      sim.advance(dt);
      if (dragging && state.tool === 'shake' && now - lastRepeat > 560) {
        sim.shakeAt(shakeWorld, 0.44);
        lastRepeat = now;
      }
    }

    renderer.physicsView = state.physicsView;
    renderer.tool = state.tool;
    renderer.render();
    drainEvents();
    const t = sim.getTelemetry();
    drawPulseChart(t);
    if (now - lastUiUpdate > 85) {
      updateTelemetryUI(t);
      lastUiUpdate = now;
    }
  }

  function init() {
    sim = new OrchardSim();
    renderer = new OrchardRenderer(els.canvas, sim);
    renderer.tool = state.tool;
    renderer.physicsView = state.physicsView;
    renderer.panelOpen = state.panelOpen;
    syncPanelDom();
    renderer.resize();
    setupParams();
    bindControls();
    bindPointer();
    updateHint();
    drainEvents();
    const t = sim.getTelemetry();
    updateTelemetryUI(t);
    drawPulseChart(t);
    lastFrame = performance.now();
    window.requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
