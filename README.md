# Superposer deux cartes

Comparer la taille réelle de deux lieux en les superposant : Barcelone sur Lyon, la France sur le Texas, un trajet dans Lyon reporté sur Paris.

**[Ouvrir l'application](https://vincentpulsar.github.io/superposer-cartes/)**

Page web statique, sans installation : `index.html` s'ouvre aussi directement dans un navigateur.
Les tests des calculs géographiques se lancent avec `node --test tests/`.

## Données et services

- Données cartographiques © les contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright), contours des pays par [Natural Earth](https://www.naturalearthdata.com/)
- Fonds de carte : [OpenFreeMap](https://openfreemap.org/), affichés avec [MapLibre GL JS](https://maplibre.org/)
- Recherche et contours : [Photon](https://photon.komoot.io/), [Nominatim](https://nominatim.org/) et [Overpass](https://overpass-api.de/)
- Itinéraires : [serveurs OSRM de FOSSGIS](https://routing.openstreetmap.de/)

Les lieux et adresses recherchés sont envoyés à ces services publics.
