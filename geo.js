/* Calculs géographiques sur la sphère. Points au format [longitude, latitude], distances en km. */
(function (racine) {
  'use strict';
  const R = 6371.0088;
  const rad = d => d * Math.PI / 180;
  const deg = r => r * 180 / Math.PI;

  const vecteur = ([lng, lat]) => {
    const a = rad(lng), b = rad(lat);
    return [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)];
  };
  const point = ([x, y, z]) => [deg(Math.atan2(y, x)), deg(Math.atan2(z, Math.hypot(x, y)))];

  function distance(p, q) {
    const dLat = rad(q[1] - p[1]), dLng = rad(q[0] - p[0]);
    const h = Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(p[1])) * Math.cos(rad(q[1])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function cap(p, q) {
    const a = rad(p[1]), b = rad(q[1]), d = rad(q[0] - p[0]);
    return deg(Math.atan2(Math.sin(d) * Math.cos(b),
      Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d)));
  }

  function destination(p, direction, km) {
    const a = rad(p[1]), c = rad(direction), d = km / R;
    const lat = Math.asin(Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(c));
    const lng = rad(p[0]) + Math.atan2(Math.sin(c) * Math.sin(d) * Math.cos(a),
      Math.cos(d) - Math.sin(a) * Math.sin(lat));
    return [deg(lng), deg(lat)];
  }

  const longueur = ligne => ligne.slice(1).reduce((s, p, i) => s + distance(ligne[i], p), 0);

  /* Repère local (est, nord, haut) en un point. */
  function repere(p) {
    const a = rad(p[0]), b = rad(p[1]);
    return {
      e: [-Math.sin(a), Math.cos(a), 0],
      n: [-Math.sin(b) * Math.cos(a), -Math.sin(b) * Math.sin(a), Math.cos(b)],
      u: vecteur(p),
    };
  }

  /* Rotation de la sphère qui amène `de` sur `vers`, puis tourne de `angle` degrés (sens horaire).
     C'est un déplacement rigide : distances et surfaces sont conservées exactement. */
  function deplacement(de, vers, angle) {
    const s = repere(de), t = repere(vers);
    const c = Math.cos(rad(angle)), k = Math.sin(rad(angle));
    const n = t.n.map((v, i) => c * v + k * t.e[i]);
    const e = t.e.map((v, i) => c * v - k * t.n[i]);
    const m = [0, 1, 2].map(i => [0, 1, 2].map(j => e[i] * s.e[j] + n[i] * s.n[j] + t.u[i] * s.u[j]));
    const applique = (p, inverse) => {
      const v = vecteur(p);
      return point([0, 1, 2].map(i => inverse
        ? m[0][i] * v[0] + m[1][i] * v[1] + m[2][i] * v[2]
        : m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]));
    };
    return { aller: p => applique(p, false), retour: p => applique(p, true) };
  }

  /* Ramène une longitude à moins de 180° d'une référence (évite les coutures à l'antiméridien). */
  const proche = (lng, ref) => lng - 360 * Math.round((lng - ref) / 360);

  function densifier(ligne, pasKm) {
    const r = [ligne[0]];
    for (let i = 1; i < ligne.length; i++) {
      const a = ligne[i - 1], b = ligne[i];
      const n = Math.ceil(distance(a, b) / pasKm);
      for (let k = 1; k < n; k++) r.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
      r.push(b);
    }
    return r;
  }

  function deplacerLigne(ligne, d, refLng) {
    let ref = refLng;
    return densifier(ligne, 50).map(p => {
      const q = d.aller(p);
      q[0] = proche(q[0], ref);
      ref = q[0];
      return q;
    });
  }

  function aireAnneau(a) {
    let s = 0;
    for (let i = 0; i < a.length; i++) {
      const p = a[i], q = a[(i + 1) % a.length];
      s += rad(q[0] - p[0]) * (2 + Math.sin(rad(p[1])) + Math.sin(rad(q[1])));
    }
    return Math.abs(s * R * R / 2);
  }
  const airePolygone = p => aireAnneau(p[0]) - p.slice(1).reduce((s, t) => s + aireAnneau(t), 0);
  const aire = polygones => polygones.reduce((s, p) => s + airePolygone(p), 0);

  function bornes(points) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of points) {
      if (x < b[0]) b[0] = x;
      if (y < b[1]) b[1] = y;
      if (x > b[2]) b[2] = x;
      if (y > b[3]) b[3] = y;
    }
    return b;
  }

  function centre(polygones) {
    const o = polygones[0][0][0], k = Math.cos(rad(o[1]));
    let sx = 0, sy = 0, sa = 0;
    for (const p of polygones) {
      p.forEach((anneau, i) => {
        let x = 0, y = 0, a = 0;
        for (let j = 0; j < anneau.length; j++) {
          const [x1, y1] = anneau[j], [x2, y2] = anneau[(j + 1) % anneau.length];
          const X1 = (x1 - o[0]) * k, X2 = (x2 - o[0]) * k, Y1 = y1 - o[1], Y2 = y2 - o[1];
          const c = X1 * Y2 - X2 * Y1;
          a += c; x += (X1 + X2) * c; y += (Y1 + Y2) * c;
        }
        const signe = (i === 0 ? 1 : -1) * Math.sign(a || 1);
        sa += signe * a; sx += signe * x; sy += signe * y;
      });
    }
    return sa ? [o[0] + sx / (3 * sa) / k, o[1] + sy / (3 * sa)] : o;
  }

  function enveloppe(points) {
    const t = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const demi = liste => {
      const h = [];
      for (const p of liste) {
        while (h.length > 1) {
          const a = h[h.length - 2], b = h[h.length - 1];
          if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
          h.pop();
        }
        h.push(p);
      }
      h.pop();
      return h;
    };
    return t.length < 3 ? t : demi(t).concat(demi(t.reverse()));
  }

  /* Plus grande distance à vol d'oiseau entre deux points du contour. */
  function envergure(polygones) {
    const h = enveloppe(polygones.flatMap(p => p[0]));
    let max = 0;
    for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) max = Math.max(max, distance(h[i], h[j]));
    return max;
  }

  /* Déroule un anneau qui saute de +180° à -180°. */
  function derouler(anneau, ref) {
    let r = ref === undefined ? anneau[0][0] : ref;
    return anneau.map(([x, y]) => [(r = proche(x, r)), y]);
  }

  /* Sépare le territoire principal des morceaux très éloignés (outre-mer). */
  function separer(polygones) {
    const tri = polygones.map(p => p.map((a, i) => derouler(a, i ? p[0][0][0] : undefined))).sort((a, b) => airePolygone(b) - airePolygone(a));
    const b0 = bornes(tri[0][0]);
    const ref = (b0[0] + b0[2]) / 2;
    const seuil = Math.max(100, 0.5 * distance([b0[0], b0[1]], [b0[2], b0[3]]));
    const principal = [], eloigne = [];
    for (const p of tri) {
      const b = bornes(p[0]);
      const saut = 360 * Math.round(((b[0] + b[2]) / 2 - ref) / 360);
      const q = saut ? p.map(a => a.map(([x, y]) => [x - saut, y])) : p;
      const c = [(b[0] + b[2]) / 2 - saut, (b[1] + b[3]) / 2];
      const bord = [Math.min(Math.max(c[0], b0[0]), b0[2]), Math.min(Math.max(c[1], b0[1]), b0[3])];
      (distance(c, bord) > seuil ? eloigne : principal).push(q);
    }
    return { principal, eloigne };
  }

  function contient(polygones, [x, y]) {
    const dans = a => {
      let r = false;
      for (let i = 0, j = a.length - 1; i < a.length; j = i++) {
        if ((a[i][1] > y) !== (a[j][1] > y) &&
          x < (a[j][0] - a[i][0]) * (y - a[i][1]) / (a[j][1] - a[i][1]) + a[i][0]) r = !r;
      }
      return r;
    };
    return polygones.some(p => dans(p[0]) && !p.slice(1).some(dans));
  }

  function cercle(c, km) {
    const r = [];
    for (let i = 0; i <= 96; i++) {
      const p = destination(c, i * 3.75, km);
      r.push([proche(p[0], c[0]), p[1]]);
    }
    return r;
  }

  /* Caméra de la carte superposée : même échelle au sol et même orientation au centre de l'écran. */
  function cameraSuperposee(centreA, zoomA, d) {
    const c = d.retour(centreA);
    const nord = d.retour([centreA[0], centreA[1] + 0.001]);
    return {
      center: c,
      bearing: cap(c, nord),
      zoom: zoomA + Math.log2(Math.cos(rad(c[1])) / Math.cos(rad(centreA[1]))),
    };
  }

  /* Décode un objet TopoJSON en liste de { id, nom, polygones }. */
  function depuisTopo(topo, nom) {
    const { scale, translate } = topo.transform;
    const arcs = topo.arcs.map(arc => {
      let x = 0, y = 0;
      return arc.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]);
    });
    const anneau = ids => ids.flatMap((i, k) => {
      const a = i < 0 ? [...arcs[~i]].reverse() : arcs[i];
      return k ? a.slice(1) : a;
    });
    return topo.objects[nom].geometries.filter(g => g.arcs).map(g => ({
      id: g.id, nom: g.properties && g.properties.name,
      polygones: (g.type === 'Polygon' ? [g.arcs] : g.arcs).map(p => p.map(anneau)),
    }));
  }

  const Geo = {
    distance, cap, destination, longueur, deplacement, deplacerLigne, aire, bornes, centre, envergure,
    separer, contient, cercle, cameraSuperposee, depuisTopo, proche,
  };
  if (typeof module !== 'undefined') module.exports = Geo; else racine.Geo = Geo;
})(this);
