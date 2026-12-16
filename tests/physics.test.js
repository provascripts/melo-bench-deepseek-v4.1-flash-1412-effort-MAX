/*
 * Verifica del motore fisico con un riferimento semplice.
 * Ogni prova usa solo API pubbliche e proprietà descritte nel contratto.
 */
'use strict';

const assert = require('node:assert/strict');
const { OrchardSim, LAUNCH_SPECS, LIMITS } = require('../js/physics.js');

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log('ok   ' + name);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log('FAIL ' + name + '\n     ' + (err && err.message ? err.message : err));
  }
}
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const finiteTree = (sim) => {
  for (let i = 0; i < sim.nodes.length; i++) {
    const n = sim.nodes[i];
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.vx) && Number.isFinite(n.vy), 'nodo non finito ' + i);
  }
  for (const a of sim.apples) {
    assert.ok([a.x, a.y, a.vx, a.vy].every(Number.isFinite), 'mela non finita ' + a.id);
  }
};

function run(sim, seconds, fps = 60) {
  const frames = Math.round(seconds * fps);
  for (let i = 0; i < frames; i++) sim.advance(1 / fps);
}

test('reset: struttura, invarianti e radice fissa', () => {
  const sim = new OrchardSim({ breeze: 0 });
  assert.equal(sim.nodes[0].fixed, true);
  assert.ok(sim.nodes.length > 90, 'albero abbastanza articolato');
  assert.equal(sim.apples.length, 14);
  assert.equal(sim.getTelemetry().totalApples, sim.apples.length);
  assert.equal(sim.getTelemetry().attachedApples + sim.getTelemetry().freeApples, 14);
  assert.ok(sim.getTelemetry().maxDispCm < 1e-9, 'deformazione iniziale nulla');
  run(sim, 4);
  assert.equal(sim.nodes[0].x, 0);
  assert.equal(sim.nodes[0].y, 0);
  finiteTree(sim);
});

test('determinismo: due semi uguali, stessa scena', () => {
  const a = new OrchardSim();
  const b = new OrchardSim();
  run(a, 2.5);
  run(b, 2.5);
  for (let i = 0; i < a.nodes.length; i++) {
    assert.ok(near(a.nodes[i].x, b.nodes[i].x, 1e-9), 'x nodo ' + i);
    assert.ok(near(a.nodes[i].y, b.nodes[i].y, 1e-9), 'y nodo ' + i);
  }
  for (let i = 0; i < a.apples.length; i++) {
    assert.ok(near(a.apples[i].x, b.apples[i].x, 1e-9), 'x mela ' + i);
    assert.ok(near(a.apples[i].y, b.apples[i].y, 1e-9), 'y mela ' + i);
  }
});

test('equilibrio: senza vento il melo resta fermo e le mele non cadono', () => {
  const sim = new OrchardSim({ breeze: 0 });
  let peak = 0;
  for (let i = 0; i < 360; i++) {
    sim.advance(1 / 60);
    peak = Math.max(peak, sim.getTelemetry().maxDispCm);
  }
  const t = sim.getTelemetry();
  assert.ok(peak < 2.0, 'deformazione a riposo ' + peak.toFixed(3) + ' cm');
  assert.equal(t.attachedApples, 14);
  assert.equal(t.freeApples, 0);
  assert.ok(t.maxSpeed < 0.25, 'velocità residua ' + t.maxSpeed);
  assert.equal(t.animalsOnTree, 0);
  finiteTree(sim);
});

test('balistica: il proiettile arriva al bersaglio secondo la parabola', () => {
  const sim = new OrchardSim({ breeze: 0 });
  const target = { x: 5.65, y: 1.6 };
  const plan = sim.launchPlan('ball', target);
  assert.ok(plan && plan.points.length === 25);
  const origin = { x: plan.originX, y: plan.originY };
  const expected = {
    x: origin.x + plan.vx * plan.time,
    y: origin.y + plan.vy * plan.time - 0.5 * sim.gravity * plan.time * plan.time,
  };
  assert.ok(near(expected.x, target.x, 1e-9) && near(expected.y, target.y, 1e-9));
  const p = sim.launch('ball', target);
  while (sim.time < plan.time - 1e-9) sim.advance(1 / 60);
  assert.ok(near(p.x, target.x, 0.09), 'x at target: ' + p.x);
  assert.ok(near(p.y, target.y, 0.09), 'y at target: ' + p.y);
  assert.ok(near(p.x, origin.x + plan.vx * sim.time, 0.01), 'x sulla parabola');
  assert.ok(near(p.y, origin.y + plan.vy * sim.time - 0.5 * sim.gravity * sim.time * sim.time, 0.01), 'y sulla parabola');
  assert.ok(p.vy < 0, 'in discesa dopo il culmine');
  run(sim, 2.0);
  assert.ok(sim.events.some((e) => e.text.includes('rimbalza sull’erba')), 'rimbalzo sull’erba');
});

test('urto: una palla sul tronco cede impulso al legno', () => {
  const sim = new OrchardSim({ breeze: 0 });
  const restStress = sim.getTelemetry().stressKPa;
  const p = sim.launch('ball', { x: 0, y: 0.7 });
  let peakDisp = 0, peakStress = 0, peakSpeed = 0;
  for (let i = 0; i < 90; i++) {
    sim.advance(1 / 60);
    const t = sim.getTelemetry();
    peakDisp = Math.max(peakDisp, t.maxDispCm);
    peakStress = Math.max(peakStress, t.stressKPa);
    peakSpeed = Math.max(peakSpeed, t.maxSpeed);
  }
  assert.ok(peakSpeed > 0.5, 'il legno si muove dopo il colpo: ' + peakSpeed);
  assert.ok(peakDisp > 1.0, 'deformazione visibile: ' + peakDisp);
  assert.ok(peakStress >= restStress - 1e-6, 'la tensione non crolla: ' + peakStress);
  assert.ok(sim.events.some((e) => e.type === 'impact' && e.text.includes('tronco')), 'evento di impatto sul tronco');
  assert.ok(sim.events.some((e) => e.type === 'impact' && e.text.includes('rimbalza sull’erba')), 'la palla cade a terra');
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  finiteTree(sim);
});

test('mele: una scossa forte rompe gli steli e le mele cadono a terra', () => {
  const sim = new OrchardSim({ breeze: 0 });
  sim.shakeAt({ x: 0, y: 1.5 }, 1.8);
  let peakDisp = 0, peakStem = 0;
  for (let i = 0; i < 600; i++) {
    sim.advance(1 / 60);
    const t = sim.getTelemetry();
    peakDisp = Math.max(peakDisp, t.maxDispCm);
    for (const a of sim.apples) if (a.attached) peakStem = Math.max(peakStem, a.loadRatio);
  }
  const t = sim.getTelemetry();
  assert.ok(t.freeApples >= 4, 'mele staccate: ' + t.freeApples);
  assert.equal(t.attachedApples + t.freeApples, 14);
  assert.ok(peakDisp > 15, 'oscillazione ampia: ' + peakDisp);
  assert.ok(peakStem <= 1.0001, 'nessuno stelo resta oltre il carico di rottura');
  assert.ok(sim.events.some((e) => e.type === 'apple' && (e.text.includes('stacca') || e.text.includes('cede'))));
  assert.ok(sim.events.some((e) => e.type === 'apple' && e.text.includes('erba')));
  for (const a of sim.apples) {
    if (!a.attached) assert.ok(a.y >= a.radius - 1e-3, 'mela a terra ' + a.id + ': ' + a.y);
  }
  finiteTree(sim);
});

test('bersaglio: una palla stacca la mela colpita', () => {
  const sim = new OrchardSim({ breeze: 0 });
  const target = sim.apples[8];
  assert.equal(target.attached, true);
  sim.launch('ball', { x: target.x, y: target.y });
  run(sim, 2.5);
  assert.equal(target.attached, false, 'la mela bersaglio si è staccata');
  assert.ok(sim.events.some((e) => e.text.includes('colpita')), 'evento di mela colpita');
  finiteTree(sim);
});

test('corvo: vola, atterra, carica il ramo e poi lo lascia', () => {
  const sim = new OrchardSim({ breeze: 0 });
  const baseLoad = sim.getTelemetry().loadKg;
  const crow = sim.addAnimal('crow', { x: 0.6, y: 2.4 });
  assert.ok(crow, 'corvo creato');
  assert.equal(crow.mode, 'flight');
  assert.equal(sim.getTelemetry().animalsOnTree, 0);
  run(sim, 1.2);
  assert.equal(crow.mode, 'perched');
  assert.equal(crow.onTree, true);
  assert.ok(sim.getTelemetry().loadKg > baseLoad + 0.85, 'carico aumentato del peso del corvo');
  assert.ok(sim.events.some((e) => e.text.includes('corvo atterra')), 'evento di atterraggio');
  const t0 = crow.t, edge0 = crow.edge;
  run(sim, 3.0);
  assert.ok(Number.isFinite(crow.t) && Number.isFinite(crow.x) && Number.isFinite(crow.y));
  assert.ok(crow.edge !== edge0 || Math.abs(crow.t - t0) > 0.05, 'il corvo cammina sul ramo');
  crow.age = crow.stay + 0.2;
  run(sim, 1.6);
  assert.equal(sim.animals.length, 0, 'il corvo ha lasciato la scena');
  assert.ok(sim.events.some((e) => e.text.includes('riprende il volo') || e.text.includes('lascia il ramo')));
  finiteTree(sim);
});

test('scoiattolo: sale dal tronco, raggiunge il ramo e ne altera il carico', () => {
  const sim = new OrchardSim({ breeze: 0 });
  const baseLoad = sim.getTelemetry().loadKg;
  const sq = sim.addAnimal('squirrel', { x: -0.8, y: 3.0 });
  assert.ok(sq, 'scoiattolo creato');
  assert.equal(sq.mode, 'runIn');
  run(sim, 1.2);
  assert.equal(sq.onTree, true);
  assert.equal(sq.mode, 'path');
  assert.ok(sq.path.length >= 2, 'percorso dal tronco al ramo');
  run(sim, 9.0);
  assert.equal(sq.mode, 'perched');
  assert.ok(Number.isFinite(sq.t) && sq.edge > 0);
  assert.ok(sim.getTelemetry().loadKg > baseLoad + 1.2, 'carico aumentato di 1,25 kg');
  assert.ok(sim.events.some((e) => e.text.includes('raggiunge il ramo')));
  const before = { edge: sq.edge, t: sq.t };
  run(sim, 2.0);
  assert.ok(sq.edge !== before.edge || Math.abs(sq.t - before.t) > 0.02, 'lo scoiattolo si muove tra i rami');
  finiteTree(sim);
});

test('animali: il limite di quattro esemplari attivi viene rispettato', () => {
  const sim = new OrchardSim({ breeze: 0 });
  const a = sim.addAnimal('crow', { x: 0.6, y: 2.4 });
  const b = sim.addAnimal('squirrel', { x: -0.8, y: 3.0 });
  const c = sim.addAnimal('crow', { x: -1.1, y: 3.4 });
  const d = sim.addAnimal('squirrel', { x: 1.2, y: 3.0 });
  assert.ok(a && b && c && d);
  assert.equal(sim.addAnimal('crow', { x: 0, y: 2.2 }), null);
  assert.ok(sim.events.some((e) => e.text.includes('quattro animali')));
});

test('elasticità: più rigido significa oscillazioni più rapide', () => {
  function frequency(elasticity) {
    const sim = new OrchardSim({ elasticity, breeze: 0 });
    sim.shakeAt({ x: 0, y: 1.5 }, 0.6);
    const top = sim.nodes[sim.trunk[sim.trunk.length - 1]];
    let prev = 0, count = 0, first = 0, last = 0;
    for (let i = 0; i < 720; i++) {
      sim.advance(1 / 200);
      if (sim.time < 0.25) continue;
      const d = top.x - top.restX;
      const sign = d > 0.0004 ? 1 : d < -0.0004 ? -1 : 0;
      if (sign === 0) continue;
      if (prev !== 0 && sign !== prev) {
        count++;
        if (count === 1) first = sim.time;
        last = sim.time;
      }
      prev = sign;
    }
    assert.ok(count >= 4, 'servono almeno quattro attraversamenti');
    return { hz: (count - 1) / (2 * (last - first)), count };
  }
  const soft = frequency(0.9);
  const stiff = frequency(1.55);
  assert.ok(stiff.hz > soft.hz * 1.08, 'frequenza morbida ' + soft.hz.toFixed(2) + ' Hz, rigida ' + stiff.hz.toFixed(2) + ' Hz');
});

test('gravità e parametri: scale, limiti e validazione degli ingressi', () => {
  const sim = new OrchardSim({ breeze: 0 });
  const low = sim.launchPlan('ball', { x: 2, y: 2.5 });
  sim.setGravity(18);
  const high = sim.launchPlan('ball', { x: 2, y: 2.5 });
  assert.ok(near(low.time, high.time, 1e-12));
  assert.ok(high.vy > low.vy + 1, 'con più gravità serve più componente verticale');
  assert.equal(sim.setGravity(999), LIMITS.gravity[1]);
  assert.equal(sim.setGravity(NaN), LIMITS.gravity[1]);
  assert.equal(sim.setElasticity(-3), LIMITS.elasticity[0]);
  assert.equal(sim.setBreeze(9), LIMITS.breeze[1]);
  assert.equal(sim.setBreeze(NaN), LIMITS.breeze[1]);
  assert.equal(sim.launch('boulder', { x: 0, y: 2 }), null);
  assert.equal(sim.launch('ball', { x: NaN, y: 2 }), null);
  assert.equal(sim.launchPlan('ball', { x: 0, y: Infinity }), null);
  assert.equal(sim.addAnimal('dog', { x: 0, y: 2 }), null);
  assert.equal(sim.addAnimal('crow', { x: NaN, y: 2 }), null);
  assert.equal(sim.shakeAt(null), false);
  assert.equal(sim.pushAt({ x: 99, y: 99 }, 1, 1), null);
  assert.equal(LAUNCH_SPECS.ball.mass, 2.4);
});

const failed = results.filter((r) => !r.ok);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' prove superate.');
if (failed.length) process.exitCode = 1;
