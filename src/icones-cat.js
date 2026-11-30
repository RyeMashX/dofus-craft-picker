// Logos stylisés des catégories d'équipement (tracés maison, dans l'esprit des pictos de l'HDV) :
// tuile sombre arrondie, pictogramme clair. Les catégories de ressources gardent l'image d'un objet.

import { iconeCategorie } from './catalogue.js';

const P = {
  Amulette: '<path d="M7 4c0 5.5 2 8 5 9 3-1 5-3.5 5-9"/><circle cx="12" cy="16.5" r="3"/>',
  Anneau: '<circle cx="12" cy="15" r="5.5"/><path d="M9.5 7 12 4.2 14.5 7 12 9.6Z"/>',
  Bottes: '<path d="M8 4h5v9l5.3 2.4c1 .5 1.7 1.4 1.7 2.6v1.5H8Z"/><path d="M8 17h12"/>',
  Bouclier: '<path d="M12 3.5 19 6v5c0 4.5-3 7.5-7 9.5-4-2-7-5-7-9.5V6Z"/><path d="M12 7.5v9"/>',
  Cape: '<path d="M9 4h6l1 3c2 3 3 8 2.5 13l-4-1.5-2.5 2-2.5-2-4 1.5C5 15 6 10 8 7Z"/><path d="M8 7h8"/>',
  Ceinture: '<rect x="3" y="9" width="18" height="6" rx="2"/><rect x="8.5" y="7.5" width="6" height="9" rx="1.2"/><path d="M11.5 12h5"/>',
  Chapeau: '<path d="M4 18.5h16"/><path d="M7.5 17 11 6.2c.5-1.6 2.4-1.6 2.9 0L16.5 17"/><path d="M8.6 13.8h6.8"/>',
  // armes
  Épée: '<path d="M19 5v3l-8.5 8.5-3-3L16 5Z"/><path d="m6 12 6 6M8.5 15.5 5 19"/>',
  Dague: '<path d="M18.5 5.5v2.5L13 13.5l-2.5-2.5L16 5.5Z"/><path d="m8.5 11 4.5 4.5M10.8 13.2 6 18"/>',
  Arc: '<path d="M8 3.5c8 3.5 8 13.5 0 17"/><path d="M8 3.5v17M5 12h14M17 10l2 2-2 2"/>',
  Baguette: '<path d="M5 19 14.5 9.5"/><path d="M17 4v6M14 7h6"/>',
  Bâton: '<path d="M7 20.5 15.3 7.8"/><circle cx="16.8" cy="5.6" r="2.4"/>',
  Marteau: '<rect x="6" y="4" width="12" height="5.5" rx="1"/><path d="M12 9.5V20.5"/>',
  Pelle: '<path d="M12 3v10M10 3h4"/><path d="M8.5 13h7v3.5c0 2-1.5 3.5-3.5 4-2-.5-3.5-2-3.5-4Z"/>',
  Hache: '<g transform="rotate(35 12 12)"><path d="M11 22.5V2"/><path class="plein" d="M11 4.5C14 4.5 16 3.5 18.5 1.8 20.3 4.6 20.3 9.4 18.5 12.2 16 10.5 14 9.5 11 9.5Z"/></g>',
  Faux: '<path d="M7 20.5 13 4"/><path d="M13 4c4-.5 7 2 7.5 5-2.5-2.5-5-3-7.9-2.5"/>',
  Lance: '<path d="M5 19 16.2 7.8"/><path d="M20 4 19 9l-2.5-1.5L15 5Z"/>',
};
P['Armes (toutes)'] = P.Épée;
P.__armes = P.Épée;

const svg = d => `<svg class="cat-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="0.5" y="0.5" width="23" height="23" rx="5"/><g transform="translate(2.4 2.4) scale(.8)">${d}</g></svg>`;

// HTML du logo d'une catégorie : picto stylisé pour un équipement, image d'un objet pour une ressource
export function logoCategorie(catalogue, type) {
  if (P[type]) return svg(P[type]);
  const id = iconeCategorie(catalogue, type);
  return id ? `<img class="ico" alt="" src="https://api.dofusdb.fr/img/items/${id}.png">` : '<span class="ico"></span>';
}
