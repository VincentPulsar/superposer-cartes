/* Accès aux services publics gratuits : recherche, contours, limites administratives, itinéraires. */
(function () {
  'use strict';
  const PHOTON = 'https://photon.komoot.io/api/';
  const NOMINATIM = 'https://nominatim.openstreetmap.org/lookup';
  const OVERPASS = 'https://overpass-api.de/api/interpreter';
  const PAYS = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-10m.json';
  const ITINERAIRE = { pied: 'routed-foot', velo: 'routed-bike', voiture: 'routed-car' };
  const FRANCE_METRO = 'R1403916';

  async function json(url, options = {}, delai = 25000) {
    const r = await fetch(url, { ...options, signal: AbortSignal.timeout(delai) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  const TYPES = {
    country: 'pays', state: 'région', county: 'département', city: 'ville', district: 'quartier',
    locality: 'lieu-dit', street: 'rue', house: 'adresse',
  };
  const VALEURS = {
    park: 'parc', nature_reserve: 'réserve naturelle', national_park: 'parc national', garden: 'jardin',
    water: 'plan d’eau', wood: 'bois', forest: 'forêt', island: 'île', islet: 'îlot', islands: 'archipel',
    archipelago: 'archipel', aerodrome: 'aéroport', stadium: 'stade', university: 'université',
    town: 'ville', village: 'village', hamlet: 'hameau', suburb: 'quartier', neighbourhood: 'quartier',
    quarter: 'quartier', bay: 'baie', peak: 'sommet', station: 'gare', attraction: 'site touristique',
    museum: 'musée', cemetery: 'cimetière', beach: 'plage',
  };

  async function suggestions(texte, signal) {
    const r = await fetch(`${PHOTON}?${new URLSearchParams({ q: texte, lang: 'fr', limit: 8 })}`, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()).features.map(({ properties: p, geometry }) => {
      const rue = [p.housenumber, p.street].filter(Boolean).join(' ');
      const nom = p.name || rue || p.city || 'Sans nom';
      const contexte = [p.name && rue, p.city, p.county, p.state, p.country]
        .filter((x, i, l) => x && x !== nom && l.indexOf(x) === i).slice(-3).join(', ');
      return {
        ref: p.osm_type + p.osm_id, nom, contexte,
        nature: VALEURS[p.osm_value] || TYPES[p.type] || '',
        niveau: p.extra && Number(p.extra.admin_level) || null,
        adresse: p.type === 'house' && !VALEURS[p.osm_value] || p.type === 'street',
        pays: p.type === 'country' || p.osm_type + p.osm_id === FRANCE_METRO,
        point: geometry.coordinates,
        etendue: p.extent || null,
      };
    });
  }

  /* Nominatim demande au plus une requête par seconde : on les met en file. */
  let file = Promise.resolve();
  function enFile(tache) {
    const r = file.then(tache);
    file = r.catch(() => {}).then(() => new Promise(f => setTimeout(f, 1100)));
    return r;
  }

  const enPolygones = g => g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
  const memoire = new Map();

  let atlas;
  async function contourPays(point) {
    atlas = atlas || json(PAYS, {}, 60000).then(t => Geo.depuisTopo(t, 'countries'));
    try {
      const trouve = (await atlas).find(c => Geo.contient(c.polygones, point));
      return trouve ? trouve.polygones : null;
    } catch (e) { atlas = null; throw e; }
  }

  /* Renvoie { polygones, etendue, maritime } ou polygones = null si le lieu n'a pas de contour. */
  async function contour({ ref, pays, point, etendue }) {
    if (memoire.has(ref)) return memoire.get(ref);
    let polygones = pays ? await contourPays(point).catch(() => null) : null;
    let maritime = false;
    if (!polygones) {
      const taille = etendue ? Math.hypot(etendue[2] - etendue[0], etendue[1] - etendue[3]) : pays ? 10 : 0.3;
      const [r] = await enFile(() => json(`${NOMINATIM}?${new URLSearchParams({
        osm_ids: ref, format: 'jsonv2', polygon_geojson: 1,
        polygon_threshold: Math.min(0.01, Math.max(0.00002, taille / 2500)).toFixed(6), 'accept-language': 'fr',
      })}`, {}, 60000));
      polygones = r && r.geojson ? enPolygones(r.geojson) : null;
      maritime = Boolean(pays && polygones);
    }
    const resultat = { polygones, maritime };
    memoire.set(ref, resultat);
    return resultat;
  }

  const NIVEAUX_FR = {
    2: 'pays', 4: 'région', 5: 'département', 6: 'département', 7: 'arrondissement', 8: 'commune',
    9: 'arrondissement municipal', 10: 'quartier', 11: 'quartier',
  };
  const NIVEAUX = {
    2: 'pays', 3: 'région', 4: 'région ou État', 5: 'province', 6: 'province ou comté', 7: 'district',
    8: 'commune', 9: 'arrondissement', 10: 'quartier', 11: 'quartier',
  };

  /* Toutes les limites administratives qui contiennent un point, de la plus petite à la plus grande. */
  async function limites([lng, lat]) {
    const requete = `[out:json][timeout:20];is_in(${lat.toFixed(6)},${lng.toFixed(6)})->.a;` +
      'rel(pivot.a)["boundary"~"^(administrative|local_authority)$"]["name"];out tags;';
    const { elements, remark } = await json(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: requete }) });
    if (!elements.length && remark) throw new Error(remark);
    const france = elements.some(e => e.id === 2202162);
    return elements
      .filter(e => `R${e.id}` !== FRANCE_METRO && (e.tags.admin_level || e.tags.boundary === 'local_authority'))
      .map(({ id, tags }) => {
        const niveau = Number(tags.admin_level) || 7.5;
        const nature = tags['local_authority:FR'] === 'metropole' ? 'métropole'
          : tags.boundary === 'local_authority' ? 'intercommunalité'
            : (france ? NIVEAUX_FR : NIVEAUX)[niveau] || `niveau ${niveau}`;
        return { ref: `R${id}`, nom: tags['name:fr'] || tags.name, nature, niveau, pays: niveau === 2, point: [lng, lat] };
      })
      .sort((a, b) => b.niveau - a.niveau);
  }

  async function itineraire([p, q], mode) {
    const r = await json(`https://routing.openstreetmap.de/${ITINERAIRE[mode]}/route/v1/driving/` +
      `${p.map(v => v.toFixed(6)).join(',')};${q.map(v => v.toFixed(6)).join(',')}?overview=full&geometries=geojson`);
    if (r.code !== 'Ok' || !r.routes.length) throw new Error(r.code);
    const [{ geometry, distance, duration }] = r.routes;
    return { ligne: geometry.coordinates, km: distance / 1000, minutes: duration / 60 };
  }

  window.Services = { suggestions, contour, limites, itineraire };
})();
