/* Fonds de carte. Le fond « encres » imprime chaque ville dans une seule couleur,
   pour que deux cartes superposées restent lisibles, comme en impression à deux passages. */
(function () {
  'use strict';
  const TUILES = 'https://tiles.openfreemap.org/planet';
  const GLYPHES = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
  const LIBERTY = 'https://tiles.openfreemap.org/styles/liberty';
  const NOM = ['coalesce', ['get', 'name:fr'], ['get', 'name:latin'], ['get', 'name']];

  const ENCRES = {
    clair: { a: '#1D3FBB', b: '#DB3A24', papierA: '#F5F7F6', papierB: '#FFFFFF' },
    sombre: { a: '#8DB0FF', b: '#FF8D73', papierA: '#0E1422', papierB: '#000000' },
  };
  const palette = fond => ENCRES[fond === 'sombre' ? 'sombre' : 'clair'];

  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const melange = (papier, encre, t) => {
    const p = hex(papier), e = hex(encre);
    return `rgb(${p.map((v, i) => Math.round(v + (e[i] - v) * t)).join(',')})`;
  };
  const largeur = (...paires) => ['interpolate', ['exponential', 1.5], ['zoom'], ...paires];

  function fondEncre(encre, papier) {
    const t = n => melange(papier, encre, n);
    const route = (id, classes, ton, epaisseur, minzoom) => ({
      id, type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', minzoom,
      filter: ['all', ['in', ['get', 'class'], ['literal', classes]], ['!=', ['get', 'brunnel'], 'tunnel']],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': t(ton), 'line-width': epaisseur },
    });
    const texte = (id, couche, filtre, taille, extra = {}) => ({
      id, type: 'symbol', source: 'openmaptiles', 'source-layer': couche, filter: filtre, ...extra,
      layout: { 'text-field': NOM, 'text-font': ['Noto Sans Regular'], 'text-size': taille, 'text-max-width': 7, ...extra.layout },
      paint: { 'text-color': t(0.95), 'text-halo-color': papier, 'text-halo-width': 1.4 },
    });
    const classe = (...c) => ['in', ['get', 'class'], ['literal', c]];
    return {
      version: 8, glyphs: GLYPHES,
      sources: { openmaptiles: { type: 'vector', url: TUILES } },
      layers: [
        { id: 'papier', type: 'background', paint: { 'background-color': papier } },
        { id: 'vert', type: 'fill', source: 'openmaptiles', 'source-layer': 'landcover', filter: classe('wood', 'grass'), paint: { 'fill-color': t(0.07) } },
        { id: 'eau', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'fill-color': t(0.27) } },
        { id: 'riviere', type: 'line', source: 'openmaptiles', 'source-layer': 'waterway', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'line-color': t(0.27), 'line-width': largeur(8, 0.6, 16, 5) } },
        { id: 'bati', type: 'fill', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': t(0.13) } },
        route('rue', ['minor', 'service', 'pedestrian'], 0.28, largeur(12, 0.4, 16, 3.5, 19, 12), 12),
        route('secondaire', ['secondary', 'tertiary'], 0.42, largeur(9, 0.4, 13, 1.4, 17, 9), 9),
        route('principale', ['primary', 'trunk'], 0.6, largeur(7, 0.4, 12, 1.8, 17, 12), 7),
        route('autoroute', ['motorway'], 0.78, largeur(5, 0.5, 12, 2.4, 17, 14), 5),
        { ...route('rail', ['rail'], 0.5, largeur(10, 0.5, 16, 1.6), 10) },
        {
          id: 'frontiere', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary',
          filter: ['all', ['<=', ['coalesce', ['get', 'admin_level'], 99], 4], ['!=', ['get', 'maritime'], 1]],
          paint: { 'line-color': t(0.55), 'line-width': ['case', ['==', ['get', 'admin_level'], 2], 1.3, 0.6], 'line-dasharray': [3, 2] },
        },
        texte('nom-eau', 'water_name', ['==', ['geometry-type'], 'Point'], 11, { minzoom: 5 }),
        texte('nom-quartier', 'place', classe('suburb', 'neighbourhood', 'quarter'), 11, { minzoom: 12 }),
        texte('nom-village', 'place', classe('village', 'town'), largeur(8, 10.5, 14, 14), { minzoom: 9 }),
        texte('nom-ville', 'place', classe('city'), largeur(4, 11, 12, 19), { minzoom: 4, layout: { 'text-font': ['Noto Sans Bold'] } }),
        texte('nom-pays', 'place', classe('country'), 13, { maxzoom: 6, layout: { 'text-font': ['Noto Sans Bold'] } }),
      ],
    };
  }

  const vide = () => ({ type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const role = (...r) => ['in', ['get', 'role'], ['literal', r]];

  /* Couches de l'application : contour du lieu, tracés et étiquettes, dans l'encre du lieu. */
  function couches(prefixe, encre, papier) {
    const source = `donnees-${prefixe}`;
    return [
      { id: `${prefixe}-aplat`, type: 'fill', source, filter: role('forme'), paint: { 'fill-color': encre, 'fill-opacity': 0.16 } },
      { id: `${prefixe}-contour`, type: 'line', source, filter: role('forme'), layout: { 'line-join': 'round' }, paint: { 'line-color': encre, 'line-width': 2.4 } },
      { id: `${prefixe}-zone`, type: 'fill', source, filter: role('zone'), paint: { 'fill-color': encre, 'fill-opacity': 0.14 } },
      { id: `${prefixe}-liseré`, type: 'line', source, filter: role('ligne'), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': papier, 'line-width': 8 } },
      { id: `${prefixe}-ligne`, type: 'line', source, filter: role('ligne'), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': encre, 'line-width': 4 } },
      { id: `${prefixe}-point`, type: 'circle', source, filter: role('point'), paint: { 'circle-radius': 5.5, 'circle-color': papier, 'circle-stroke-color': encre, 'circle-stroke-width': 3 } },
      {
        id: `${prefixe}-etiquette`, type: 'symbol', source, filter: role('etiquette'),
        layout: { 'text-field': ['get', 'texte'], 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-offset': ['case', ['==', ['get', 'dessous'], true], ['literal', [0, 2.3]], ['literal', [0, -1.1]]], 'text-allow-overlap': true },
        paint: { 'text-color': encre, 'text-halo-color': papier, 'text-halo-width': 2.5 },
      },
    ];
  }

  let liberty;
  async function styleCarte(fond, carte) {
    const p = palette(fond);
    const papier = fond === 'sombre' ? p.papierA : '#FFFFFF';
    let base;
    if (fond === 'couleurs') {
      liberty = liberty || fetch(LIBERTY).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
      try { base = structuredClone(await liberty); } catch (e) { liberty = null; throw e; }
    } else {
      base = fondEncre(p[carte], carte === 'a' ? p.papierA : p.papierB);
    }
    const prefixes = carte === 'a' ? ['a', 'b'] : ['b'];
    for (const x of [...prefixes, 'brouillon']) base.sources[`donnees-${x}`] = vide();
    for (const x of prefixes) base.layers.push(...couches(x, p[x], papier));
    base.layers.push(...couches('brouillon', p[carte], papier));
    return base;
  }

  window.Fonds = { styleCarte, palette };
})();
