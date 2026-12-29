// Niveaux de fraîcheur des données et état des équipements.
//
//   noir   : aucune info
//   rouge  : ressource introuvable à l'HDV (aucun lot en vente au dernier passage)
//   orange : périmé (ou prix moyen seul pour un prix)
//   jaune  : risque d'évolution
//   vert   : à jour
//
// Seuils (en jours) : voir FRAICHEUR ci-dessous.

import { JOUR, estIndispo } from './base.js';

export const FRAICHEUR = {
  volume: { jaune: 30, orange: 60 },     // volume sur 30 jours
  prixItem: { jaune: 7, orange: 14 },    // annonces d'un équipement
  ressource: { jaune: 3, orange: 7 },    // lots d'une ressource
};

export const NIVEAUX = ['noir', 'rouge', 'orange', 'jaune', 'vert']; // rouge : ressource introuvable à l'HDV
const rang = n => NIVEAUX.indexOf(n);

function parAge(date, seuils, maintenant) {
  const j = (maintenant - date) / JOUR;
  return j > seuils.orange ? 'orange' : j > seuils.jaune ? 'jaune' : 'vert';
}

export function niveauVolume(b, maintenant = Date.now()) {
  return b?.volume ? parAge(b.volume.date, FRAICHEUR.volume, maintenant) : 'noir';
}

// Prix d'un équipement : annonces relevées, sinon prix moyen seul (orange), sinon rien (noir)
export function niveauPrixItem(b, maintenant = Date.now()) {
  if (b?.prix) return parAge(b.prix.date, FRAICHEUR.prixItem, maintenant);
  return b?.prixMoyen ? 'orange' : 'noir';
}

export function niveauRessource(r, maintenant = Date.now()) {
  if (r?.indispo && (!r.lots || r.indispo.date >= r.lots.date)) return 'rouge'; // aucun lot en vente
  if (r?.lots) return parAge(r.lots.date, FRAICHEUR.ressource, maintenant);
  return r?.prixMoyen ? 'orange' : 'noir';
}

// Fraîcheur d'une ligne de recette : la meilleure entre l'achat direct et le craft (le pire de ses composants)
export function niveauLigne(r, base, maintenant = Date.now(), prof = 0) {
  const propre = niveauRessource(base.ressources[r.id], maintenant);
  if (!r.recette?.length || prof >= 6) return propre;
  const craft = r.recette.map(c => niveauLigne(c, base, maintenant, prof + 1)).reduce((a, b) => rang(b) < rang(a) ? b : a, 'vert');
  return rang(craft) > rang(propre) ? craft : propre;
}

// Bleu : relevé de moins d'une heure, exigé avant d'acheter (confirmation du plan de craft).
// Ce n'est pas un niveau de plus : une donnée bleue est verte pour tout le reste (plan de scan, prêt…).
export const BLEU_MS = 3600e3;
const recent = (d, maintenant) => d != null && maintenant - d < BLEU_MS;
export const bleuPrixItem = (b, maintenant = Date.now()) => recent(b?.prix?.date, maintenant);
export const bleuRessource = (r, maintenant = Date.now()) => recent(estIndispo(r) ? r.indispo.date : r?.lots?.date, maintenant);
// ressource craftable : bleue si son prix d'achat l'est, ou tous ses composants
export function bleuLigne(r, base, maintenant = Date.now(), prof = 0) {
  if (bleuRessource(base.ressources[r.id], maintenant)) return true;
  return !!r.recette?.length && prof < 6 && r.recette.every(c => bleuLigne(c, base, maintenant, prof + 1));
}
// niveau à afficher : un vert de moins d'une heure s'affiche en bleu
export const affiche = (niveau, bleu) => niveau === 'vert' && bleu ? 'bleu' : niveau;

// État complet d'un équipement du catalogue
//   pret       : volume vert ou jaune, prix vert, ressources sans orange ni noir et au plus 2 jaunes
//   utilisable : aucune donnée orange ou noire (jaune toléré partout) → plan de craft avec avertissement
export function etatItem(it, base, maintenant = Date.now(), maxJaunes = 2) {
  const b = base.items[it.id];
  const volume = niveauVolume(b, maintenant);
  const prix = niveauPrixItem(b, maintenant);
  const ressources = it.recette.map(r => ({ id: r.id, niveau: niveauLigne(r, base, maintenant) }));
  const compte = { noir: 0, rouge: 0, orange: 0, jaune: 0, vert: 0 };
  ressources.forEach(r => compte[r.niveau]++);
  const resOk = compte.noir === 0 && compte.rouge === 0 && compte.orange === 0;
  const pret = rang(volume) >= rang('jaune') && prix === 'vert' && resOk && compte.jaune <= maxJaunes;
  const utilisable = rang(volume) >= rang('jaune') && rang(prix) >= rang('jaune') && resOk;
  return { volume, prix, ressources, compte, pret, utilisable };
}

// ---------- ordre alphabétique de Dofus ----------
// L'HDV trié par nom range les caractères spéciaux (â, é, è, œ…) après le z.
// Le tri tient compte de la casse, comme l'ordre des codes de caractères : chiffres, puis MAJUSCULES, puis
// minuscules (« Baguette Range » avant « Baguette de Malléfisk », car R majuscule passe avant d minuscule).
// Clé : chiffres et lettres ASCII par code, l'espace et la ponctuation avant, le reste après.
function cle(ch) {
  if (/[A-Za-z0-9]/.test(ch)) return ch.charCodeAt(0);
  if (ch === ' ') return 1;
  if (/['’\-.,]/.test(ch)) return 2 + ch.charCodeAt(0) / 1000;
  return 1000 + ch.toLowerCase().codePointAt(0);
}
export function compareDofus(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = cle(a[i]) - cle(b[i]);
    if (d) return d;
  }
  return a.length - b.length;
}

// Les catégories (filtres de l'HDV) ne suivent pas cette règle : elles sont triées sans tenir compte des accents,
// œ et æ lus « oe » et « ae » (Écorce, Étoffe, Fleur ; Nowel, Œil, Œuf, Oreille, Os). À égalité, l'ordre de Dofus.
const plat = t => t.toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// Types d'armes : à l'HDV Équipements, ils sont regroupés sous la catégorie « Arme » (sous-filtre), rangée
// entre Anneau et Bottes : Amulette, Anneau, Arme (Arc, Baguette…), Bottes, Bouclier, Cape, Ceinture, Chapeau.
export const ARMES = new Set(['Arc', 'Baguette', 'Bâton', 'Dague', 'Épée', 'Faux', 'Hache', 'Lance', 'Marteau', 'Pelle', 'Pioche']);
export function compareCategorie(a, b) {
  if (!a || !b) return (a ? 1 : 0) - (b ? 1 : 0);
  const ka = ARMES.has(a) ? 'arme' : plat(a), kb = ARMES.has(b) ? 'arme' : plat(b);
  return compareDofus(ka, kb) || compareDofus(plat(a), plat(b)) || compareDofus(a, b);
}

// Ordre de l'onglet Vente du jeu : accents ignorés (Â = A, œ = oe), mais majuscules toujours avant minuscules
// (« Amulette Volkorne » avant « Amulette du Cycloïde »).
const sansAccents = t => t.replace(/œ/g, 'oe').replace(/Œ/g, 'Oe').replace(/æ/g, 'ae').replace(/Æ/g, 'Ae').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const compareVente = (a, b) => compareDofus(sansAccents(a), sansAccents(b)) || compareDofus(a, b);

// ---------- HDV où s'achète une ressource ----------
// Quelques ingrédients sont des équipements (Épée, Anneau…) : HDV Équipements. Quelques autres sont des
// consommables (Potion Étoilée…) : HDV Consommables, traité en dernier. Le reste : HDV Ressources.
export const CATEGORIES_CONSOMMABLES = new Set(['Ballon', 'Bière', 'Boisson', 'Boîte de fragments', 'Bourse', 'Cadeau', 'Coffre', 'Conteneur',
  'Document', 'Éklâme', "Fée d'artifice", 'Friandise', 'Mimibiote', 'Mots de haïku', 'Objet utilisable', 'Objet utilisable de Temporis', 'Pain',
  "Parchemin d'attitude", 'Parchemin de caractéristique', 'Parchemin de sortilège', 'Parchemin de titre', "Parchemin d'émoticônes", "Parchemin d'expérience",
  'Poisson comestible', 'Popoche de Havre-Sac', 'Potion', "Potion d'attitude", 'Potion de conquête', 'Potion de téléportation', 'Prisme',
  'Sac de ressources', 'Tatouage de la Foire du Trool', 'Viande comestible']);
export const ORDRE_HDV = ['equipements', 'ressources', 'consommables'];
export const hdvDe = (type, typesEquipement) => typesEquipement.has(type) ? 'equipements' : CATEGORIES_CONSOMMABLES.has(type) ? 'consommables' : 'ressources';
