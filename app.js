(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const el = (balise, props = {}, ...enfants) => {
    const e = Object.assign(document.createElement(balise), props);
    e.append(...enfants);
    return e;
  };
  const icone = id => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', `#i-${id}`);
    s.setAttribute('aria-hidden', 'true');
    s.append(u);
    return s;
  };
  const tactile = matchMedia('(pointer: coarse)').matches;
  const etroit = matchMedia('(max-width: 760px)');
  const autre = k => k === 'a' ? 'b' : 'a';
  const majuscule = s => s.charAt(0).toUpperCase() + s.slice(1);

  /* ---------- Formats ---------- */
  const nombre = (v, d) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });
  const chiffres = v => v < 10 ? 2 : v < 100 ? 1 : 0;
  const km = v => v < 1 ? `${nombre(v * 1000, 0)} m` : `${nombre(v, v < 100 ? 1 : 0)} km`;
  const km2 = v => v < 0.1 ? `${nombre(v * 1e6, 0)} m²` : `${nombre(v, chiffres(v))} km²`;
  const duree = m => m < 60 ? `${Math.max(1, Math.round(m))} min`
    : `${Math.floor(Math.round(m) / 60)} h ${String(Math.round(m) % 60).padStart(2, '0')}`;
  const part = r => r < 0.01 ? 'moins de 1 %' : r < 2 ? `${nombre(r * 100, 0)} %` : `${nombre(r, 1)} fois`;

  /* ---------- État ---------- */
  const etat = {
    lieux: { a: null, b: null },
    traces: [],
    position: null,            // où le centre de B est posé sur la carte A
    angle: 0,
    vue: 'contours',
    fond: 'encres',
    opacite: { encres: 100, couleurs: 50, sombre: 100 },
    dessin: null,
  };
  let numero = 0;
  const demandes = { a: 0, b: 0 };

  /* ---------- Cartes ---------- */
  const cartes = {};
  const styleDemande = { a: 0, b: 0 };

  function creerCarte(k) {
    const c = new maplibregl.Map({
      container: `carte-${k}`, center: [4.835, 45.76], zoom: 10.5, minZoom: k === 'a' ? 2 : 0, maxZoom: 19,
      attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, boxZoom: false,
      style: { version: 8, sources: {}, layers: [] }, fadeDuration: 100,
    });
    c.touchZoomRotate.disableRotation();
    c.keyboard.disableRotation();
    c.on('style.load', () => pousser());
    c.on('click', e => clicDessin(k, e));
    c.on('mousemove', e => survolDessin(k, e));
    return c;
  }

  async function appliquerFond() {
    document.documentElement.classList.toggle('sombre', etat.fond === 'sombre');
    await Promise.all(['a', 'b'].map(async k => {
      const n = ++styleDemande[k];
      try {
        const style = await Fonds.styleCarte(etat.fond, k);
        if (n === styleDemande[k]) cartes[k].setStyle(style, { diff: false });
      } catch {
        message('Ce fond de carte n’a pas pu être chargé. Vérifie ta connexion.');
      }
    }));
  }

  const mouvement = () => Geo.deplacement(etat.lieux.b.centre, etat.position, etat.angle);
  const pret = () => etat.lieux.a && etat.lieux.b && etat.position;

  function synchroniser() {
    if (etat.vue !== 'cartes' || etat.dessin || !pret()) return;
    const c = cartes.a.getCenter();
    cartes.b.jumpTo(Geo.cameraSuperposee([c.lng, c.lat], cartes.a.getZoom(), mouvement()));
    if (cartes.b.isStyleLoaded()) cartes.b.redraw();
  }

  /* ---------- Données dessinées ---------- */
  const element = (role, type, coordinates, texte, dessous = false) =>
    ({ type: 'Feature', properties: { role, texte, dessous }, geometry: { type, coordinates } });

  function geometrieTrace(t) {
    if (t.type === 'cercle') return Geo.cercle(t.points[0], t.rayon);
    if (t.type === 'route') return t.ligne;
    return t.ferme ? [...t.points, t.points[0]] : t.points;
  }

  function etiquette(t) {
    if (t.type === 'cercle') return km(t.rayon);
    if (t.ferme) return km2(Geo.aire([[t.points]]));
    return km(longueurTrace(t));
  }
  const longueurTrace = t => t.type === 'route' ? t.km : Geo.longueur(geometrieTrace(t));

  function milieu(ligne) {
    let reste = Geo.longueur(ligne) / 2;
    for (let i = 1; i < ligne.length; i++) {
      const d = Geo.distance(ligne[i - 1], ligne[i]);
      if (d >= reste && d > 0) {
        const f = reste / d;
        return [0, 1].map(j => ligne[i - 1][j] + (ligne[i][j] - ligne[i - 1][j]) * f);
      }
      reste -= d;
    }
    return ligne[0];
  }

  /* Éléments d'un lieu ; `d` les déplace sur l'autre carte s'il est fourni. */
  function elements(k, d, ref) {
    const lieu = etat.lieux[k];
    if (!lieu) return [];
    const ligne = l => d ? Geo.deplacerLigne(l, d, ref) : l;
    const pt = p => {
      if (!d) return p;
      const q = d.aller(p);
      return [Geo.proche(q[0], ref), q[1]];
    };
    const r = [];
    if (lieu.polygones && lieu.visible) r.push(element('forme', 'MultiPolygon', lieu.polygones.map(p => p.map(ligne))));
    if (!lieu.polygones) r.push(element('point', 'Point', pt(lieu.centre)), element('etiquette', 'Point', pt(lieu.centre), lieu.nom, true));
    for (const t of etat.traces) if (t.lieu === k) r.push(...elementsTrace(t, ligne, pt));
    return r;
  }

  function elementsTrace(t, ligne = l => l, pt = p => p) {
    const g = geometrieTrace(t);
    const r = [element('ligne', 'LineString', ligne(g))];
    if (t.type === 'cercle' || t.ferme) r.push(element('zone', 'Polygon', [ligne(g)]));
    const points = t.type === 'cercle' ? [t.points[0]] : t.ferme ? [] : [t.points[0], t.points[t.points.length - 1]];
    for (const p of points) r.push(element('point', 'Point', pt(p)));
    const place = t.type === 'cercle' ? Geo.destination(t.points[0], 0, t.rayon) : t.ferme ? Geo.centre([[t.points]]) : milieu(g);
    r.push(element('etiquette', 'Point', pt(place), etiquette(t)));
    return r;
  }

  function ecrire(carte, prefixe, features) {
    const s = carte.getSource(`donnees-${prefixe}`);
    if (s) s.setData({ type: 'FeatureCollection', features });
  }

  function pousserB() {
    const montrer = etat.vue === 'contours' && !etat.dessin && pret();
    ecrire(cartes.a, 'b', montrer ? elements('b', mouvement(), etat.position[0]) : []);
    synchroniser();
    placerPoignee();
  }

  function pousser() {
    ecrire(cartes.a, 'a', elements('a'));
    ecrire(cartes.b, 'b', elements('b'));
    pousserBrouillon();
    pousserB();
  }

  let etaitEnDessin = false;
  const ajusterTaille = () => { cartes.a.resize(); cartes.b.resize(); };

  /* Affiche l'une, l'autre ou les deux cartes selon le mode. */
  function appliquerVue() {
    const seule = etat.dessin && etat.dessin.lieu;
    const b = $('#carte-b');
    const deux = etat.vue === 'cartes' && !seule;
    b.style.visibility = deux || seule === 'b' ? 'visible' : 'hidden';
    b.classList.toggle('active', seule === 'b');
    b.style.opacity = deux ? etat.opacite[etat.fond] / 100 : 1;
    b.style.mixBlendMode = !deux || etat.fond === 'couleurs' ? 'normal' : etat.fond === 'sombre' ? 'screen' : 'multiply';
    $('#bloc-opacite').hidden = etat.vue !== 'cartes';
    $('#opacite').value = etat.opacite[etat.fond];
    majNote();
    $('#comparaison').hidden = Boolean(seule);
    $('#dessin').hidden = !seule;
    if (document.body.classList.toggle('dessin', Boolean(seule)) !== etaitEnDessin) {
      etaitEnDessin = !etaitEnDessin;
      ajusterTaille();
    }
    for (const k of ['a', 'b']) cartes[k].getCanvas().style.cursor = seule ? 'crosshair' : '';
    pousser();
  }

  function majNote() {
    $('#note-echelle').hidden = etat.vue !== 'cartes' || cartes.a.getZoom() > 6.5;
  }

  function placerPoignee() {
    const p = $('#poignee');
    p.hidden = !pret() || Boolean(etat.dessin);
    if (p.hidden) return;
    const { x, y } = cartes.a.project(etat.position);
    p.style.transform = `translate(${x}px, ${y}px) rotate(${etat.angle}deg)`;
    $('#saisir svg').style.transform = $('#pivoter').style.transform = `rotate(${-etat.angle}deg)`;
  }

  function cadrer(anime = true) {
    const points = [];
    for (const k of ['a', 'b']) {
      const l = etat.lieux[k];
      if (!l) continue;
      const d = k === 'b' && pret() ? mouvement() : null;
      if (k === 'b' && !d) continue;
      const contour = l.polygones ? l.polygones.flatMap(p => p[0]) : [0, 90, 180, 270].map(a => Geo.destination(l.centre, a, 3));
      points.push(...(d ? contour.map(p => { const q = d.aller(p); return [Geo.proche(q[0], etat.position[0]), q[1]]; }) : contour));
    }
    if (points.length) cadrerSur(cartes.a, points, anime);
  }

  function cadrerSur(carte, points, anime) {
    const [o, s, e, n] = Geo.bornes(points);
    carte.fitBounds([[o, s], [e, n]], {
      padding: etroit.matches
        ? { top: 66, bottom: etat.dessin ? $('#dessin').offsetHeight + 10 : 34, left: 18, right: 18 }
        : { top: 80, bottom: 50, left: 50, right: 50 },
      maxZoom: 15, bearing: 0,
      animate: anime && !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 700,
    });
  }

  /* ---------- Choix d'un lieu ---------- */
  function mesurer(lieu) {
    const { principal, eloigne } = lieu.brut ? Geo.separer(lieu.brut) : { principal: null, eloigne: [] };
    lieu.eloignes = eloigne.length;
    lieu.polygones = principal && (lieu.complet ? [...principal, ...eloigne] : principal);
    lieu.centre = principal ? Geo.centre(principal) : lieu.point;
    lieu.aire = principal ? Geo.aire(lieu.polygones) : null;
    lieu.envergure = principal ? Geo.envergure(principal) : null;
  }

  async function choisir(k, resultat, { garderLimites = false } = {}) {
    const n = ++demandes[k];
    const carte = $(`.lieu[data-lieu="${k}"]`);
    carte.setAttribute('aria-busy', 'true');
    $('.chiffres', carte).textContent = 'Chargement du contour…';
    let contour = { polygones: null, maritime: false };
    try {
      if (!resultat.adresse) contour = await Services.contour(resultat);
    } catch {
      if (n === demandes[k]) {
        message(`Le contour de « ${resultat.nom} » n’a pas pu être chargé. Réessaie dans un instant.`);
        carte.removeAttribute('aria-busy');
        majPanneau();
      }
      return;
    }
    if (n !== demandes[k]) return;
    carte.removeAttribute('aria-busy');

    const ancien = etat.lieux[k];
    const lieu = {
      ...resultat, brut: contour.polygones, maritime: contour.maritime, visible: true, complet: false,
      limites: garderLimites ? ancien.limites : null, origine: garderLimites ? ancien.origine : resultat,
    };
    mesurer(lieu);
    etat.lieux[k] = lieu;
    if (!garderLimites && etat.traces.some(t => t.lieu === k)) {
      etat.traces = etat.traces.filter(t => t.lieu !== k);
      message(`Les tracés faits sur ${ancien.nom} ont été retirés.`);
    }
    if (etat.lieux.a) etat.position = etat.lieux.a.centre;
    if (k === 'b' && !garderLimites) tourner(0);
    majPanneau();
    pousser();
    cadrer(Boolean(ancien));
    if (!garderLimites) chargerLimites(k, lieu, n);
  }

  async function chargerLimites(k, lieu, n) {
    let limites = [];
    try { limites = await Services.limites(lieu.point); } catch { lieu.erreurLimites = true; }
    if (n !== demandes[k]) return;
    lieu.limites = limites;
    const memeNom = !lieu.polygones && !lieu.adresse && limites.find(l => l.nom === lieu.nom);
    if (memeNom) choisir(k, memeNom, { garderLimites: true }); else majPanneau();
  }

  function recentrer() {
    if (!pret()) return;
    etat.position = etat.lieux.a.centre;
    pousserB();
    cadrer();
  }

  function tourner(angle) {
    etat.angle = Math.round(((angle + 540) % 360) - 180);
    $('#angle').value = $('#angle-curseur').value = etat.angle;
    pousserB();
  }

  function intervertir() {
    if (!pret()) return;
    const d = mouvement(), { a, b } = etat.lieux;
    const nord = [a.centre[0], a.centre[1] + 0.001];
    const position = d.retour(a.centre);
    const angle = Geo.cap(position, d.retour(nord));
    etat.lieux = { a: b, b: a };
    etat.traces.forEach(t => { t.lieu = autre(t.lieu); });
    etat.position = [Geo.proche(position[0], b.centre[0]), position[1]];
    demandes.a++; demandes.b++;
    for (const k of ['a', 'b']) if (!etat.lieux[k].limites) chargerLimites(k, etat.lieux[k], demandes[k]);
    tourner(angle);
    majPanneau();
    pousser();
    cadrer(false);
  }

  /* ---------- Panneau ---------- */
  function construireLieu(k) {
    const f = $(`.lieu[data-lieu="${k}"]`);
    const nom = el('input', { type: 'search', className: 'nom', placeholder: 'Chercher un lieu', spellcheck: false });
    nom.setAttribute('aria-label', k === 'a' ? 'Lieu de référence' : 'Lieu à superposer');
    const liste = el('ul', { className: 'suggestions', hidden: true });
    const outils = el('div', { className: 'outils' });
    for (const [type, texte, titre] of [['ligne', 'Droite', 'Distance à vol d’oiseau entre deux points'], ['route', 'Itinéraire', 'Trajet réel par les rues'], ['libre', 'Tracé', 'Ligne ou zone à plusieurs points'], ['cercle', 'Rayon', 'Cercle autour d’un point']]) {
      const b = el('button', { type: 'button', title: titre }, icone(type), texte);
      b.addEventListener('click', () => commencer(k, type));
      outils.append(b);
    }
    const limite = el('select', { className: 'limite' });
    limite.setAttribute('aria-label', 'Limites à comparer');
    limite.addEventListener('change', () => {
      const l = etat.lieux[k];
      const choix = [l.origine, ...(l.limites || [])].find(x => x.ref === limite.value);
      if (choix) choisir(k, choix, { garderLimites: true });
    });
    f.prepend(el('span', { className: 'role', textContent: k === 'a' ? 'Carte de référence' : 'Posé par-dessus' }),
      nom, liste, limite, el('p', { className: 'chiffres' }), el('div', { className: 'options' }), outils);
    completion(f, nom, liste, r => choisir(k, r), () => { nom.value = etat.lieux[k] ? etat.lieux[k].nom : ''; });
    nom.addEventListener('focus', () => {
      nom.select();
      if (etroit.matches) requestAnimationFrame(() => f.scrollIntoView({ block: 'start' }));
    });
  }

  function case_(texte, valeur, action) {
    const c = el('input', { type: 'checkbox', checked: valeur });
    c.addEventListener('change', () => { action(c.checked); majPanneau(); pousser(); });
    return el('label', {}, c, ` ${texte}`);
  }

  function majPanneau() {
    for (const k of ['a', 'b']) {
      const f = $(`.lieu[data-lieu="${k}"]`), l = etat.lieux[k];
      f.querySelectorAll('.outils button').forEach(b => { b.disabled = !l; });
      const limite = $('.limite', f);
      limite.hidden = !l;
      if (!l) { $('.chiffres', f).textContent = ''; continue; }
      if (document.activeElement !== $('.nom', f)) $('.nom', f).value = l.nom;
      const liste = [l.origine, ...(l.limites || [])].filter((x, i, t) => t.findIndex(y => y.ref === x.ref) === i);
      limite.replaceChildren(...liste.map(x => {
        const nature = (l.limites || []).find(y => y.ref === x.ref)?.nature || x.nature;
        return el('option', { value: x.ref, textContent: nature ? `${x.nom} (${nature})` : x.nom, selected: x.ref === l.ref });
      }));
      if (!l.limites) limite.append(el('option', { disabled: true, textContent: 'Recherche des autres limites…' }));
      if (l.erreurLimites) limite.append(el('option', { disabled: true, textContent: 'Autres limites indisponibles' }));
      $('.chiffres', f).textContent = l.polygones
        ? `${km2(l.aire)}, ${km(l.envergure)} de bout en bout`
        : 'Un point, sans contour. Choisis une limite ci-dessus pour comparer des surfaces.';
      const options = [];
      if (l.polygones) options.push(case_('Afficher le contour', l.visible, v => { l.visible = v; }));
      if (l.eloignes) options.push(case_('Inclure les territoires éloignés', l.complet, v => { l.complet = v; mesurer(l); }));
      if (l.maritime) options.push(el('span', { textContent: 'Ce contour inclut les eaux territoriales.' }));
      $('.options', f).replaceChildren(...options);
    }
    document.querySelectorAll('.nom-b').forEach(e => { e.textContent = etat.lieux.b ? etat.lieux.b.nom : 'le second lieu'; });
    $('#saisir').setAttribute('aria-label', `Déplacer ${etat.lieux.b ? etat.lieux.b.nom : ''}`);
    $('#pivoter').setAttribute('aria-label', `Faire pivoter ${etat.lieux.b ? etat.lieux.b.nom : ''}`);
    $('#recentrer').disabled = $('#intervertir').disabled = $('#exporter').disabled = !pret();
    majPhrase();
    majTraces();
  }

  function comparaison() {
    const { a, b } = etat.lieux;
    if (!a || !b || !a.aire || !b.aire) return null;
    const [g, p] = a.aire >= b.aire ? ['a', 'b'] : ['b', 'a'];
    const r = etat.lieux[g].aire / etat.lieux[p].aire;
    return r < 1.05
      ? [[etat.lieux[g].nom, g], [' et '], [etat.lieux[p].nom, p], [' ont presque la même surface']]
      : [[etat.lieux[g].nom, g], [` fait ${nombre(r, r < 100 ? 1 : 0)} fois `], [etat.lieux[p].nom, p]];
  }

  function majPhrase() {
    $('#phrase').replaceChildren(...(comparaison() || []).map(([t, k]) => k ? el('b', { className: `encre-${k}`, textContent: t }) : t));
  }

  const NOMS = { ligne: 'Ligne droite', route: 'Itinéraire', libre: 'Tracé', cercle: 'Rayon' };

  function detailTrace(t) {
    const cible = etat.lieux[autre(t.lieu)];
    const surface = t.type === 'cercle' ? Geo.aire([[geometrieTrace(t)]]) : t.ferme ? Geo.aire([[t.points]]) : null;
    if (surface) {
      return `${t.type === 'cercle' ? `${km2(surface)}, soit ` : ''}${cible && cible.aire ? `${part(surface / cible.aire)} de la surface de ${cible.nom}` : `dans ${etat.lieux[t.lieu].nom}`}`;
    }
    const g = geometrieTrace(t), vol = Geo.distance(g[0], g[g.length - 1]);
    const debut = t.type === 'route' ? `${duree(t.minutes)}, ${km(vol)} à vol d’oiseau` : t.type === 'libre' ? `${km(vol)} à vol d’oiseau` : '';
    const rapport = cible && cible.envergure ? `${part(vol / cible.envergure)} de la longueur de ${cible.nom}` : '';
    return majuscule([debut, rapport].filter(Boolean).join(', soit '));
  }

  function majTraces() {
    $('#traces').replaceChildren(...etat.traces.map(t => {
      const titre = el('span', { className: 'titre' });
      if (t.type === 'cercle') {
        const r = el('input', { type: 'number', min: 0.05, step: 'any', value: Number(t.rayon.toFixed(2)) });
        r.setAttribute('aria-label', 'Rayon en kilomètres');
        r.addEventListener('change', () => {
          const v = Number(r.value);
          if (v > 0 && v < 5000) t.rayon = v;
          majTraces(); pousser();
        });
        titre.append('Rayon ', r, ' km');
      } else {
        titre.append(`${t.ferme ? 'Zone' : NOMS[t.type]} · ${etiquette(t)}`);
      }
      const suppr = el('button', { type: 'button', className: 'suppr', textContent: 'Retirer' });
      suppr.addEventListener('click', () => { etat.traces = etat.traces.filter(x => x !== t); majTraces(); pousser(); });
      const li = el('li', {}, icone(t.type), titre, suppr);
      li.style.setProperty('--encre', `var(--${t.lieu})`);
      if (t.type === 'route') {
        const s = el('select', {}, ...[['pied', 'À pied'], ['velo', 'À vélo'], ['voiture', 'En voiture']]
          .map(([v, x]) => el('option', { value: v, textContent: x, selected: v === t.mode })));
        s.setAttribute('aria-label', 'Moyen de transport');
        s.addEventListener('change', async () => {
          try {
            const mode = s.value;
            s.disabled = true;
            Object.assign(t, await Services.itineraire(t.points, mode), { mode });
          } catch { message('Aucun itinéraire trouvé avec ce moyen de transport.'); }
          majTraces(); pousser();
        });
        li.append(el('p', { className: 'detail' }, s));
      }
      li.append(el('p', { className: 'detail', textContent: detailTrace(t) }));
      return li;
    }));
  }

  /* ---------- Recherche avec suggestions ---------- */
  function completion(form, champ, liste, choix, fermeture = () => {}) {
    let minuteur, requete, resultats = [], actif = -1;
    liste.setAttribute('role', 'listbox');
    const fermer = () => { clearTimeout(minuteur); requete?.abort(); liste.hidden = true; actif = -1; resultats = []; };
    const surligner = i => {
      actif = i;
      [...liste.children].forEach((x, j) => x.setAttribute('aria-selected', String(j === i)));
      liste.children[i]?.scrollIntoView({ block: 'nearest' });
    };
    const prendre = i => {
      const r = resultats[i];
      if (!r) return;
      fermer();
      champ.blur();
      choix(r);
    };
    const chercher = async () => {
      const texte = champ.value.trim();
      requete?.abort();
      if (texte.length < 2) { liste.hidden = true; resultats = []; return; }
      const r = requete = new AbortController();
      try {
        const trouves = await Services.suggestions(texte, r.signal);
        if (r.signal.aborted) return;
        resultats = trouves;
        liste.replaceChildren(...resultats.map((x, i) => {
          const li = el('li', {}, x.nom, el('small', { textContent: [x.nature, x.contexte].filter(Boolean).join(' · ') }));
          li.setAttribute('role', 'option');
          li.addEventListener('mousedown', e => { e.preventDefault(); prendre(i); });
          return li;
        }));
        if (!resultats.length) liste.append(el('li', { className: 'vide', textContent: 'Aucun lieu trouvé. Essaie une autre orthographe.' }));
        surligner(resultats.length ? 0 : -1);
      } catch (e) {
        if (e.name === 'AbortError') return;
        resultats = [];
        liste.replaceChildren(el('li', { className: 'vide', textContent: 'La recherche ne répond pas. Vérifie ta connexion.' }));
      }
      liste.hidden = false;
    };
    champ.addEventListener('input', () => { clearTimeout(minuteur); resultats = []; minuteur = setTimeout(chercher, 300); });
    champ.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (resultats.length) surligner((actif + (e.key === 'ArrowDown' ? 1 : -1) + resultats.length) % resultats.length);
      } else if (e.key === 'Escape') { e.stopPropagation(); fermer(); champ.blur(); }
    });
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!resultats.length) { clearTimeout(minuteur); await chercher(); }
      prendre(Math.max(0, actif));
    });
    champ.addEventListener('blur', () => { fermer(); fermeture(); });
  }

  /* ---------- Dessin des tracés ---------- */
  const CONSIGNES = {
    ligne: ['Clique le point de départ', 'Clique le point d’arrivée'],
    route: ['Clique le point de départ', 'Clique le point d’arrivée'],
    libre: ['Clique le premier point', 'Continue de cliquer. Double-clic pour finir, ou clic sur le premier point pour fermer une zone'],
    cercle: ['Clique le centre du cercle', 'Clique à la distance voulue'],
  };

  if (tactile) {
    CONSIGNES.libre[1] = 'Touche les points suivants, puis Terminer. Touche le premier point pour fermer une zone';
    for (const c of Object.values(CONSIGNES)) c.forEach((t, i) => { c[i] = t.replace('Clique', 'Touche'); });
  }

  function commencer(k, type) {
    if (etat.dessin) annuler();
    const l = etat.lieux[k];
    etat.dessin = { lieu: k, type, points: [], curseur: null };
    for (const x of ['a', 'b']) cartes[x].doubleClickZoom.disable();
    $('#mode-route').hidden = type !== 'route';
    $('#terminer').hidden = type !== 'libre';
    $('#effacer').hidden = type !== 'libre';
    $('#adresse input').value = '';
    majConsigne();
    appliquerVue();
    if (k === 'b' || etroit.matches) cadrerSur(cartes[k], l.polygones ? l.polygones.flatMap(p => p[0]) : [0, 90, 180, 270].map(a => Geo.destination(l.centre, a, 3)), false);
    majConsigne();
  }

  function majConsigne() {
    const d = etat.dessin;
    if (!d) return;
    const e = CONSIGNES[d.type][Math.min(d.points.length, 1)];
    const c = $('#consigne');
    c.style.setProperty('--encre', `var(--${d.lieu})`);
    c.replaceChildren(el('span', { textContent: etat.lieux[d.lieu].nom }), ` : ${d.attente ? 'calcul de l’itinéraire…' : e.charAt(0).toLowerCase() + e.slice(1)}`);
    $('#terminer').disabled = d.points.length < 2;
    $('#effacer').disabled = !d.points.length;
  }

  function apercu() {
    const d = etat.dessin;
    if (!d || !d.points.length) return null;
    const points = d.curseur ? [...d.points, d.curseur] : d.points;
    if (d.type === 'cercle') return d.curseur ? { type: 'cercle', points: d.points, rayon: Math.max(0.001, Geo.distance(d.points[0], d.curseur)) } : null;
    return points.length > 1 ? { type: 'libre', points } : null;
  }

  function pousserBrouillon() {
    const d = etat.dessin;
    for (const k of ['a', 'b']) {
      if (!d || d.lieu !== k) { ecrire(cartes[k], 'brouillon', []); continue; }
      const a = apercu();
      ecrire(cartes[k], 'brouillon', [...(a ? elementsTrace(a) : []), ...d.points.map(p => element('point', 'Point', p))]);
    }
  }

  function survolDessin(k, e) {
    const d = etat.dessin;
    if (tactile || !d || d.lieu !== k || !d.points.length || d.attente) return;
    d.curseur = [e.lngLat.lng, e.lngLat.lat];
    pousserBrouillon();
  }

  function clicDessin(k, e) {
    const d = etat.dessin;
    if (!d || d.lieu !== k || d.attente) return;
    const ecart = p => { const q = cartes[k].project(p); return Math.hypot(q.x - e.point.x, q.y - e.point.y); };
    if (d.points.length) {
      if (d.type === 'libre' && d.points.length > 2 && ecart(d.points[0]) < (tactile ? 26 : 12)) return finir(true);
      if (ecart(d.points[d.points.length - 1]) < (tactile ? 16 : 6)) return d.type === 'libre' && d.points.length > 1 ? finir() : undefined;
    }
    ajouterPoint([e.lngLat.lng, e.lngLat.lat]);
  }

  async function ajouterPoint(p) {
    const d = etat.dessin;
    d.points.push(p);
    d.curseur = null;
    if (d.type !== 'libre' && d.points.length === 2) return finir();
    majConsigne();
    pousserBrouillon();
  }

  async function finir(ferme = false) {
    const d = etat.dessin;
    const t = { id: ++numero, lieu: d.lieu, type: d.type, points: d.points, ferme };
    if (d.type === 'cercle') Object.assign(t, { rayon: Geo.distance(...d.points), points: [d.points[0]] });
    if (d.type === 'route') {
      d.attente = true;
      majConsigne(); pousserBrouillon();
      t.mode = $('input[name="mode-route"]:checked').value;
      try {
        Object.assign(t, await Services.itineraire(d.points, t.mode));
      } catch {
        if (etat.dessin !== d) return;
        d.attente = false;
        d.points.pop();
        message('Aucun itinéraire trouvé jusqu’à ce point. Choisis une autre arrivée.');
        majConsigne(); pousserBrouillon();
        return;
      }
      if (etat.dessin !== d) return;
    }
    etat.traces.push(t);
    quitterDessin();
    majTraces();
    $('#traces').scrollTop = $('#traces').scrollHeight;
    if (etroit.matches) $('#panneau').scrollTop = 0;
  }

  function quitterDessin() {
    etat.dessin = null;
    setTimeout(() => { if (!etat.dessin) for (const x of ['a', 'b']) cartes[x].doubleClickZoom.enable(); }, 400);
    appliquerVue();
    if (etroit.matches) cadrer(false);
  }

  function effacerPoint() {
    const d = etat.dessin;
    if (!d || !d.points.length || d.attente) return;
    d.points.pop();
    d.curseur = null;
    majConsigne();
    pousserBrouillon();
  }
  const annuler = () => { if (etat.dessin) quitterDessin(); };

  /* ---------- Déplacement direct ---------- */
  let arreterGlisser = () => {};
  function glisser(e0, action) {
    arreterGlisser();
    let doigt = e0.pointerId;
    const zone = $('main').getBoundingClientRect();
    let image;
    const bouge = e => {
      doigt ??= e.pointerId;
      if (e.pointerId !== doigt) return;
      cancelAnimationFrame(image);
      image = requestAnimationFrame(() => action(e.clientX - zone.left, e.clientY - zone.top));
    };
    const fin = e => {
      if (e && doigt !== undefined && e.pointerId !== doigt) return;
      window.removeEventListener('pointermove', bouge);
      window.removeEventListener('pointerup', fin);
      window.removeEventListener('pointercancel', fin);
    };
    window.addEventListener('pointermove', bouge);
    window.addEventListener('pointerup', fin);
    window.addEventListener('pointercancel', fin);
    arreterGlisser = () => { cancelAnimationFrame(image); fin(); };
  }

  function saisir(e) {
    const zone = $('main').getBoundingClientRect();
    const p = cartes.a.project(etat.position);
    const dx = p.x - (e.clientX - zone.left), dy = p.y - (e.clientY - zone.top);
    glisser(e, (x, y) => {
      const q = cartes.a.unproject([x + dx, y + dy]);
      etat.position = [q.lng, Math.max(-84, Math.min(84, q.lat))];
      pousserB();
    });
  }

  function brancherDeplacement() {
    $('#saisir').addEventListener('pointerdown', e => { e.preventDefault(); saisir(e); });
    $('#pivoter').addEventListener('pointerdown', e => {
      e.preventDefault();
      glisser(e, (x, y) => {
        const p = cartes.a.project(etat.position);
        tourner(Math.atan2(x - p.x, p.y - y) * 180 / Math.PI);
      });
    });
    const fleches = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    $('#saisir').addEventListener('keydown', e => {
      const f = fleches[e.key];
      if (!f) return;
      e.preventDefault();
      const p = cartes.a.project(etat.position), q = cartes.a.unproject([p.x + f[0] * 10, p.y + f[1] * 10]);
      etat.position = [q.lng, q.lat];
      pousserB();
    });
    $('#pivoter').addEventListener('keydown', e => {
      const f = fleches[e.key];
      if (f) { e.preventDefault(); tourner(etat.angle + (f[0] || f[1]) * 5); }
    });

    /* La silhouette se saisit directement, sauf si elle couvre tout l'écran : il faut pouvoir naviguer. */
    const surB = p => {
      if (etat.vue !== 'contours' || !cartes.a.getLayer('b-aplat')) return false;
      const touche = q => cartes.a.queryRenderedFeatures(q, { layers: ['b-aplat', 'b-zone', 'b-ligne'] }).length > 0;
      if (!touche(p)) return false;
      const { clientWidth: w, clientHeight: h } = cartes.a.getContainer();
      return ![[2, 2], [w - 2, 2], [2, h - 2], [w - 2, h - 2]].every(touche);
    };
    cartes.a.on('mousedown', e => {
      if (etat.dessin || !pret() || e.originalEvent.button !== 0) return;
      if (!e.originalEvent.shiftKey && !surB(e.point)) return;
      e.preventDefault();
      saisir(e.originalEvent);
    });
    /* Un doigt sur la silhouette la déplace ; dès qu'un second se pose, la carte reprend la main. */
    cartes.a.on('touchstart', e => {
      if (e.points.length > 1) { arreterGlisser(); return; }
      if (etat.dessin || !pret() || !surB(e.point)) return;
      e.preventDefault();
      const { clientX, clientY } = e.originalEvent.touches[0];
      saisir({ clientX, clientY });
    });
    cartes.a.on('mousemove', e => {
      if (etat.dessin || e.originalEvent.buttons) return;
      cartes.a.getCanvas().style.cursor = pret() && (e.originalEvent.shiftKey || surB(e.point)) ? 'move' : '';
    });
  }

  /* ---------- Export ---------- */
  function exporter() {
    const { a, b } = cartes;
    const deux = etat.vue === 'cartes';
    const c = el('canvas');
    const x = c.getContext('2d');
    a.redraw();
    const w = c.width = a.getCanvas().width, h = a.getCanvas().height;
    const e = w / a.getContainer().clientWidth, petit = w / e < 700, bande = Math.round((petit ? 112 : 64) * e);
    c.height = h + bande;
    const css = getComputedStyle(document.documentElement);
    const couleur = n => css.getPropertyValue(`--${n}`).trim();
    x.fillStyle = couleur('fond');
    x.fillRect(0, 0, w, c.height);
    x.drawImage(a.getCanvas(), 0, 0);
    if (deux) {
      b.redraw();
      x.globalAlpha = etat.opacite[etat.fond] / 100;
      x.globalCompositeOperation = $('#carte-b').style.mixBlendMode === 'normal' ? 'source-over' : $('#carte-b').style.mixBlendMode;
      x.drawImage(b.getCanvas(), 0, 0, w, h);
      x.globalAlpha = 1;
      x.globalCompositeOperation = 'source-over';
    }
    const police = (t, g) => `${g} ${t * e}px "Avenir Next", Avenir, sans-serif`;
    const { a: la, b: lb } = etat.lieux;
    const morceaux = comparaison() || [[la.nom, 'a'], [' et '], [lb.nom, 'b']];
    x.textBaseline = 'middle';
    let gauche = 18 * e;
    const mesurer = t => morceaux.reduce((s, [m, k]) => { x.font = police(t, k ? 700 : 500); return s + x.measureText(m).width; }, 0);
    const corps = petit ? Math.min(18, 18 * (w - 36 * e) / mesurer(18)) : 18;
    for (const [t, k] of morceaux) {
      x.font = police(corps, k ? 700 : 500);
      x.fillStyle = couleur(k || 'texte');
      x.fillText(t, gauche, h + 24 * e);
      gauche += x.measureText(t).width;
    }
    x.font = police(12, 400);
    x.fillStyle = couleur('discret');
    const surfaces = [la, lb].filter(l => l.aire).map(l => `${l.nom} : ${km2(l.aire)}`).join('   ');
    x.fillText(surfaces, 18 * e, h + 47 * e);
    x.textAlign = petit ? 'left' : 'right';
    x.fillText('© contributeurs OpenStreetMap, OpenFreeMap, Natural Earth', petit ? 18 * e : w - 18 * e, h + (petit ? 95 : 47) * e);
    x.textAlign = 'right';
    x.font = police(12, 400);

    /* Échelle graphique, arrondie à 1, 2 ou 5 × 10ⁿ. */
    const zone = a.getContainer(), y = zone.clientHeight / 2, m = zone.clientWidth / 2;
    const p = a.unproject([m - 50, y]), q = a.unproject([m + 50, y]);
    const kmPx = Geo.distance([p.lng, p.lat], [q.lng, q.lat]) / 100;
    const puissance = 10 ** Math.floor(Math.log10(kmPx * 160));
    const valeur = [5, 2, 1].map(v => v * puissance).find(v => v <= kmPx * 160);
    const long = valeur / kmPx * e, bas = h + (petit ? 48 : 0) * e;
    x.font = police(12, 400);
    const droite = petit ? 26 * e + x.measureText(km(valeur)).width + long : w - 18 * e;
    x.fillStyle = couleur('texte');
    x.fillRect(droite - long, bas + 26 * e, long, 2 * e);
    x.fillRect(droite - long, bas + 20 * e, 2 * e, 8 * e);
    x.fillRect(droite - 2 * e, bas + 20 * e, 2 * e, 8 * e);
    x.fillText(km(valeur), droite - long - 8 * e, bas + 24 * e);

    c.toBlob(async blob => {
      if (!blob) { message('L’image n’a pas pu être créée.'); return; }
      const nom = `${la.nom} et ${lb.nom}`.replace(/[\\/:*?"<>|]/g, '-');
      /* Sur téléphone, la feuille de partage permet d'enregistrer dans Photos ou d'envoyer directement. */
      const fichier = new File([blob], `${nom}.png`, { type: 'image/png' });
      if (tactile && navigator.canShare?.({ files: [fichier] })) {
        try { await navigator.share({ files: [fichier] }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      const url = URL.createObjectURL(blob);
      el('a', { href: url, download: `${nom}.png` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      message(`Image « ${nom}.png » enregistrée dans tes téléchargements.`);
    }, 'image/png');
  }

  /* ---------- Messages ---------- */
  let minuteurMessage;
  function message(texte) {
    const m = $('#message');
    m.textContent = texte;
    m.hidden = false;
    clearTimeout(minuteurMessage);
    minuteurMessage = setTimeout(() => { m.hidden = true; }, 5000);
  }

  /* ---------- Démarrage ---------- */
  function demarrer() {
    if (!window.maplibregl) { message('La bibliothèque de cartes n’a pas pu être chargée. Vérifie ta connexion puis recharge la page.'); return; }
    cartes.a = creerCarte('a');
    cartes.b = creerCarte('b');
    cartes.a.addControl(new maplibregl.ScaleControl({ maxWidth: 160 }), 'bottom-left');
    cartes.a.addControl(new maplibregl.AttributionControl({ customAttribution: 'Natural Earth' }), 'bottom-right');
    if (etroit.matches) {
      const credit = $('#carte-a .maplibregl-ctrl-attrib');
      cartes.a.once('idle', () => { credit.classList.remove('maplibregl-compact-show'); credit.removeAttribute('open'); });
    }
    cartes.a.on('move', () => { synchroniser(); placerPoignee(); });
    cartes.a.on('moveend', majNote);
    cartes.a.on('resize', () => { synchroniser(); placerPoignee(); });

    construireLieu('a');
    construireLieu('b');
    brancherDeplacement();
    completion($('#adresse'), $('#adresse input'), $('#adresse .suggestions'), r => {
      const d = etat.dessin;
      if (!d || d.attente) return;
      cartes[d.lieu].easeTo({ center: r.point, duration: 500 });
      ajouterPoint(r.point);
      $('#adresse input').value = '';
    });

    $('#recentrer').addEventListener('click', recentrer);
    $('#intervertir').addEventListener('click', intervertir);
    $('#exporter').addEventListener('click', exporter);
    $('#annuler').addEventListener('click', annuler);
    $('#terminer').addEventListener('click', () => finir());
    $('#effacer').addEventListener('click', effacerPoint);
    $('#agrandir').addEventListener('click', () => {
      const grand = document.body.classList.toggle('grand');
      $('#agrandir').textContent = grand ? 'Afficher les réglages' : 'Carte en grand';
      $('#agrandir').setAttribute('aria-expanded', String(!grand));
      ajusterTaille();
    });
    const rangerTraces = () => {
      if (etroit.matches) $('#panneau').prepend($('#traces')); else $('#resultats').append($('#traces'));
    };
    etroit.addEventListener('change', rangerTraces);
    rangerTraces();
    $('#angle').addEventListener('change', e => tourner(Number(e.target.value) || 0));
    $('#angle-curseur').addEventListener('input', e => tourner(Number(e.target.value)));
    $('#opacite').addEventListener('input', e => { etat.opacite[etat.fond] = Number(e.target.value); $('#carte-b').style.opacity = e.target.value / 100; });
    $('#vue').addEventListener('change', e => { etat.vue = e.target.value; appliquerVue(); });
    $('#fond').addEventListener('change', e => { etat.fond = e.target.value; appliquerVue(); appliquerFond(); });
    window.addEventListener('keydown', e => {
      const d = etat.dessin;
      if (!d || e.target.matches('input, select')) return;
      if (e.key === 'Escape') annuler();
      if (e.key === 'Enter' && d.type === 'libre' && d.points.length > 1 && !e.target.matches('button')) finir();
      if (e.key === 'Backspace') effacerPoint();
    });

    majPanneau();
    appliquerVue();
    appliquerFond();
    const exemple = (nom, ref, point, etendue) => ({ ref, nom, point, etendue, nature: 'ville', contexte: '', adresse: false, pays: false });
    choisir('a', exemple('Lyon', 'R120965', [4.8320114, 45.7578137], [4.7718, 45.8083, 4.8984, 45.7074]));
    choisir('b', exemple('Barcelone', 'R347950', [2.1774322, 41.3828939], [2.0524, 41.468, 2.2283, 41.3170]));
  }

  demarrer();
})();
