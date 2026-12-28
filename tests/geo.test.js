const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../geo.js');
const LYON = [4.832, 45.7578], PARIS = [2.3522, 48.8566], OSLO = [10.75, 59.91];
const presque = (a, b, rel, m) => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${m || ''} ${a} ≠ ${b}`);
const carre = (c, km) => [45, 135, 225, 315, 405].map(a => G.destination(c, a, km));

test('distance Lyon–Paris ≈ 392 km', () => presque(G.distance(LYON, PARIS), 392, 0.01));

test('le déplacement amène le centre sur la cible, et son inverse revient', () => {
  const d = G.deplacement(LYON, OSLO, 37);
  presque(G.distance(d.aller(LYON), OSLO) + 1, 1, 1e-6);
  const p = [4.9, 45.8];
  presque(G.distance(d.retour(d.aller(p)), p) + 1, 1, 1e-6);
});

test('distances et surfaces conservées, même loin vers le nord', () => {
  for (const km of [5, 400]) {
    const d = G.deplacement(LYON, OSLO, 63), c = carre(LYON, km);
    const t = G.deplacerLigne(c, d, OSLO[0]);
    presque(G.distance(d.aller(c[0]), d.aller(c[1])), G.distance(c[0], c[1]), 1e-9);
    presque(G.aire([[t]]), G.aire([[c]]), 0.003, `aire ${km} km`);
  }
});

test('la rotation est horaire', () => {
  const d = G.deplacement(LYON, PARIS, 90);
  presque(G.cap(PARIS, d.aller(G.destination(LYON, 0, 5))), 90, 1e-3);
});

test('la caméra superposée a la même échelle au sol et le bon angle', () => {
  const d = G.deplacement(LYON, OSLO, 30), cam = G.cameraSuperposee(OSLO, 11, d);
  const sol = (lat, z) => Math.cos(lat * Math.PI / 180) / 2 ** z;
  presque(sol(cam.center[1], cam.zoom), sol(OSLO[1], 11), 1e-9);
  presque(cam.bearing, -30, 1e-3);
});

test('cercle : rayon et surface', () => {
  const c = G.cercle(LYON, 5);
  c.forEach(p => presque(G.distance(LYON, p), 5, 1e-6));
  presque(G.aire([[c]]), Math.PI * 25, 0.002);
});

test('centre et envergure d’un carré', () => {
  const p = [[carre(PARIS, 10)]];
  assert.ok(G.distance(G.centre(p), PARIS) < 0.05);
  presque(G.envergure(p), 20, 1e-3);
});

test('les territoires éloignés sont mis à part', () => {
  const r = G.separer([[carre([2.5, 46.6], 450)], [carre([9.1, 42.2], 60)], [carre([-53, 4], 150)]]);
  assert.equal(r.principal.length, 2);
  assert.equal(r.eloigne.length, 1);
});

test('antiméridien : les morceaux sont recollés', () => {
  const r = G.separer([[[[170, 60], [180, 60], [180, 70], [170, 70], [170, 60]]], [[[-180, 60], [-175, 60], [-175, 70], [-180, 60]]]]);
  assert.equal(r.eloigne.length, 0);
  assert.ok(r.principal[1][0].every(p => p[0] >= 180));
});

test('antiméridien : un anneau qui traverse garde sa surface', () => {
  const c = carre([179.9, 62], 300);
  const coupe = c.map(([x, y]) => [((x + 540) % 360) - 180, y]);
  presque(G.aire(G.separer([[coupe]]).principal), G.aire([[c]]), 1e-6);
});
