// Plan de scan : quoi rafraîchir dans le temps disponible.
//
// Budget = minutes × 60 s, chaque scan a une durée (tempsScan, mesurée à l'usage).
//   1. Préparer le craft (70 % par défaut) : on complète des dossiers d'équipements pour qu'ils soient « prêts »,
//      en prenant à chaque fois l'équipement qui rapporte le plus par seconde de scan restante
//      (valeur = marge estimée × ventes par jour ; les ressources partagées ne comptent qu'une fois).
//   2. Veille (10 % par défaut) : ce que ni le craft ni l'entretien ne demandent jamais : prix des équipements sous
//      le seuil de volume, ressources qui ne servent qu'à des équipements non vendables, volume et prix des équipements exclus.
//      Priorité aux règles habituelles : noir, rouge, orange, jaune, puis les vertes les plus anciennes.
//   3. Entretien (le reste) : les données les plus anciennes du reste de la base, pondérées par leur importance ;
//      noires, rouges, orange et jaunes d'abord, puis les vertes les plus anciennes quand il n'y a plus que du vert.
//      Si l'entretien n'a plus rien à faire, la veille reprend le temps restant.
// Puis présentation : HDV Équipements, puis HDV Ressources ; groupes de catégories (filtres HDV) ; tri Dofus.

import { itemsFocus, estimerItem } from './entonnoir.js';
import { etatItem, niveauVolume, niveauPrixItem, niveauRessource, niveauLigne, compareDofus, compareCategorie, hdvDe, ORDRE_HDV, FRAICHEUR } from './fraicheur.js';
import { JOUR } from './base.js';
import { ingredients } from './catalogue.js';
import { estExclu, estEnVente } from './statut.js';

const POIDS_NIVEAU = { noir: 3, rouge: 2.5, orange: 2, jaune: 1, vert: 0 }; // rouge entre noir et orange
export const cleTache = t => `${t.kind}:${t.id}`;

// Poids d'une donnée pour l'entretien. Une donnée verte compte aussi, selon son âge (0 tout juste relevée,
// 0,6 au seuil du jaune) : quand il n'y a plus de jaune, l'entretien rafraîchit les vertes les plus anciennes
// au lieu de rester inutilisé. Elle passe toujours après une donnée jaune.
const poids = (niveau, date, seuils, maintenant) => niveau !== 'vert' ? POIDS_NIVEAU[niveau]
  : 0.6 * Math.min(1, Math.max(0, (maintenant - (date ?? maintenant)) / (seuils.jaune * JOUR)));

// Tâches nécessaires pour qu'un équipement devienne prêt (sans celles déjà prévues)
// Une ressource craftable (alliage…) pas à jour : on relève son prix d'achat ET ses composants, pour comparer.
const mauvais = n => n === 'noir' || n === 'rouge' || n === 'orange';
function tachesPourPret(it, etat, base, maintenant = Date.now()) {
  const t = [], vus = new Set();
  const res1 = id => { if (!vus.has(id)) { vus.add(id); t.push({ kind: 'ressource', id }); } };
  const ligne = (r, prof = 0) => {
    if (mauvais(niveauRessource(base.ressources[r.id], maintenant))) res1(r.id);
    if (r.recette && prof < 6) for (const c of r.recette) if (mauvais(niveauLigne(c, base, maintenant))) ligne(c, prof + 1);
  };
  if (etat.volume === 'noir' || etat.volume === 'orange') t.push({ kind: 'volume', id: it.id });
  if (etat.prix !== 'vert') t.push({ kind: 'prixItem', id: it.id });
  const res = etat.ressources;
  it.recette.forEach((r, i) => { if (mauvais(res[i].niveau)) ligne(r); });
  // au plus 2 jaunes : on rafraîchit les plus anciennes au-delà
  const jaunes = res.filter(r => r.niveau === 'jaune')
    .sort((a, b) => (base.ressources[a.id]?.lots?.date ?? 0) - (base.ressources[b.id]?.lots?.date ?? 0));
  for (const r of jaunes.slice(0, Math.max(0, jaunes.length - 2))) res1(r.id);
  return t;
}

// Valeur d'un équipement pour le craft : marge estimée × ventes par jour (kamas / jour)
function valeurItem(it, base, p) {
  const vol = base.items[it.id]?.volume?.valeur;
  if (vol == null || vol < p.volumeMin) return 0;
  const est = estimerItem(it, base, p);
  if (est.rendement == null || est.rendement < 0) return 0;
  return est.prixVente * (1 - p.taxeVente) - est.cout > 0 ? (est.prixVente * (1 - p.taxeVente) - est.cout) * vol / p.joursParMois : 0;
}

// Importance d'une donnée pour l'entretien (≈ 0,3 à 1,3)
function importances(focus, base, p) {
  const volJour = id => (base.items[id]?.volume?.valeur ?? 0) / p.joursParMois;
  const demande = new Map(); // ressource → ventes/jour cumulées des équipements ≥ seuil qui l'utilisent
  for (const it of focus) {
    if ((base.items[it.id]?.volume?.valeur ?? 0) < p.volumeMin) continue;
    for (const r of ingredients(it.recette)) demande.set(r.id, (demande.get(r.id) ?? 0) + volJour(it.id));
  }
  return {
    volume: it => {
      const v = base.items[it.id]?.volume?.valeur;
      if (v == null) return 1.3;
      const proche = Math.max(0, 1 - Math.abs(v - p.volumeMin) / p.volumeMin);
      return 0.3 + Math.max(proche, Math.min(1, v / (4 * p.volumeMin)));
    },
    prixItem: it => 0.3 + Math.min(1, volJour(it.id) / 6),
    ressource: id => 0.3 + Math.min(1, (demande.get(id) ?? 0) / 5),
    demande,
  };
}

export function calculerPlan(catalogue, base, p, minutes, maintenant = Date.now(), partCraft = p.partCraft ?? 0.7, partVeille = p.partVeille ?? 0.1) {
  // un équipement exclu (liste noire) sort du craft et de l'entretien (il reste suivi par la veille)
  const tous = itemsFocus(catalogue, p);
  const focus = tous.filter(it => !estExclu(base, it.id, maintenant));
  const temps = t => p.tempsScan[t.kind === 'ressource' ? 'ressource' : t.kind];
  const budget = minutes * 60;
  const choisies = new Map(); // clé → tâche
  let utilise = 0;
  const ajouter = (t, raison) => { const k = cleTache(t); if (!choisies.has(k)) { choisies.set(k, { ...t, raison }); utilise += temps(t); } };

  // ---- 1. préparer le craft ----
  const etats = new Map(focus.map(it => [it.id, etatItem(it, base, maintenant)]));
  const candidats = focus
    .map(it => ({ it, valeur: valeurItem(it, base, p), taches: tachesPourPret(it, etats.get(it.id), base, maintenant) }))
    // un équipement déjà en vente ne sera pas recrafté : inutile de préparer son dossier
    .filter(c => c.valeur > 0 && c.taches.length && !etats.get(c.it.id).pret && !estEnVente(base, c.it.id));
  const budgetCraft = budget * partCraft;
  const vises = [];
  for (;;) {
    let best = null;
    for (const c of candidats) {
      if (c.fait) continue;
      const reste = c.taches.filter(t => !choisies.has(cleTache(t)));
      const cout = reste.reduce((s, t) => s + temps(t), 0);
      if (utilise + cout > budgetCraft) continue;
      const ratio = cout ? c.valeur / cout : Infinity;
      if (!best || ratio > best.ratio) best = { c, reste, ratio };
    }
    if (!best) break;
    best.reste.forEach(t => ajouter(t, 'craft'));
    best.c.fait = true;
    vises.push(best.c.it.id);
  }

  // ---- 2. veille : les données que le craft et l'entretien ne demandent jamais ----
  const imp = importances(focus, base, p);
  const veille = [];
  const resVeille = new Set();
  for (const it of tous) {
    const b = base.items[it.id];
    if (estExclu(base, it.id, maintenant)) {
      veille.push({ kind: 'volume', id: it.id, score: poids(niveauVolume(b, maintenant), b?.volume?.date, FRAICHEUR.volume, maintenant) });
      veille.push({ kind: 'prixItem', id: it.id, score: poids(niveauPrixItem(b, maintenant), b?.prix?.date, FRAICHEUR.prixItem, maintenant) });
    } else if (b?.volume && b.volume.valeur < p.volumeMin) {
      veille.push({ kind: 'prixItem', id: it.id, score: poids(niveauPrixItem(b, maintenant), b?.prix?.date, FRAICHEUR.prixItem, maintenant) });
    }
    for (const r of ingredients(it.recette)) if (!imp.demande.has(r.id)) resVeille.add(r.id);
  }
  for (const id of resVeille) {
    const r = base.ressources[id];
    veille.push({ kind: 'ressource', id, score: poids(niveauRessource(r, maintenant), r?.lots?.date, FRAICHEUR.ressource, maintenant) });
  }
  veille.sort((a, b) => b.score - a.score);
  const remplirVeille = limite => {
    for (const t of veille) {
      if (t.score <= 0) break;
      if (choisies.has(cleTache(t)) || utilise + temps(t) > limite) continue;
      ajouter(t, 'veille');
    }
  };
  remplirVeille(utilise + budget * partVeille);

  // ---- 3. entretien ----
  const ent = [];
  const idsRes = new Set();
  for (const it of focus) {
    const b = base.items[it.id];
    const nv = niveauVolume(b, maintenant);
    ent.push({ kind: 'volume', id: it.id, score: poids(nv, b?.volume?.date, FRAICHEUR.volume, maintenant) * imp.volume(it) });
    if ((b?.volume?.valeur ?? -1) >= p.volumeMin) {
      const np = niveauPrixItem(b, maintenant);
      ent.push({ kind: 'prixItem', id: it.id, score: poids(np, b?.prix?.date, FRAICHEUR.prixItem, maintenant) * imp.prixItem(it) });
    }
    ingredients(it.recette).forEach(r => idsRes.add(r.id));
  }
  for (const id of idsRes) {
    if (!imp.demande.has(id)) continue; // ressource d'aucun équipement vendable
    const nr = niveauRessource(base.ressources[id], maintenant);
    ent.push({ kind: 'ressource', id, score: poids(nr, base.ressources[id]?.lots?.date, FRAICHEUR.ressource, maintenant) * imp.ressource(id) });
  }
  ent.sort((a, b) => b.score - a.score);
  for (const t of ent) {
    if (t.score <= 0) break; // tout juste relevée : rien à gagner
    if (choisies.has(cleTache(t))) continue;
    if (utilise + temps(t) > budget) continue;
    ajouter(t, 'entretien');
  }
  remplirVeille(budget); // temps que l'entretien n'a pas pris

  // ---- prêts avant / après ----
  const pretsAvant = focus.filter(it => etats.get(it.id).pret).length;
  const pretsApres = focus.filter(it => {
    const e = etats.get(it.id);
    if (e.pret) return true;
    const manque = tachesPourPret(it, e, base, maintenant);
    return manque.length && manque.every(t => choisies.has(cleTache(t)));
  }).length;

  return {
    cree: maintenant, minutes,
    taches: [...choisies.values()],
    secondes: utilise, pretsAvant, pretsApres, vises: vises.length,
  };
}

// ---------- présentation ----------
// Une ligne par objet (un équipement peut demander courbe + annonces), groupée par HDV puis en groupes de filtres.
// Un groupe = des catégories + une tranche de niveau, c'est-à-dire un réglage des filtres de l'HDV.
// Le découpage minimise le temps de scan estimé : pour chaque groupe, un forfait de réglage des filtres
// plus le nombre d'objets que l'HDV affiche (densité du jeu par catégorie et niveau, cf. scripts/densite.mjs).
// On évite ainsi « beaucoup de catégories × tranche de niveau large ».
export const REGLAGE = 20;      // coût d'un changement de filtres, en objets parcourus
export const PAR_CATEGORIE = 3; // coût de chaque case de catégorie à cocher

// Nombre d'objets affichés par l'HDV pour une catégorie entre deux niveaux (sommes cumulées par niveau)
function compteur(catalogue) {
  const cumul = new Map();
  const ajouter = (c, l, k) => { if (!cumul.has(c)) cumul.set(c, new Float64Array(202)); cumul.get(c)[Math.min(Math.max(+l, 0), 200) + 1] += k; };
  if (catalogue.densite) for (const [c, d] of Object.entries(catalogue.densite)) for (const [l, k] of Object.entries(d)) ajouter(c, l, k);
  // sans densité (anciens catalogues, tests) : les objets connus du catalogue
  else for (const o of [...catalogue.items, ...Object.values(catalogue.ressources)]) ajouter(o.type, o.niveau ?? 0, 1);
  for (const t of cumul.values()) for (let i = 1; i < t.length; i++) t[i] += t[i - 1];
  return (c, a, b) => { const t = cumul.get(c); return t ? t[Math.min(b, 200) + 1] - t[Math.max(a, 0)] : 0; };
}

// Découpe les lignes d'un HDV en groupes de filtres de coût total minimal (agglomération gloutonne puis
// améliorations locales). Les paquets (catégorie, niveau) sont indivisibles : le filtre ne sépare pas deux
// objets de même catégorie et de même niveau.
export function grouperParCout(lignes, compte, { maxGroupe = 12, reglage = REGLAGE, parCategorie = PAR_CATEGORIE } = {}) {
  const paquets = new Map();
  for (const l of lignes) { const k = `${l.categorie}|${l.niveau}`; (paquets.get(k) ?? paquets.set(k, { categorie: l.categorie, niveau: l.niveau, lignes: [] }).get(k)).lignes.push(l); }
  // résumé d'un groupe de paquets : tranche, lignes par catégorie, taille, coût
  const resume = g => {
    let min = Infinity, max = -Infinity, taille = 0; const cats = new Map();
    for (const p of g) { min = Math.min(min, p.niveau); max = Math.max(max, p.niveau); taille += p.lignes.length; cats.set(p.categorie, (cats.get(p.categorie) ?? 0) + p.lignes.length); }
    let n = 0; for (const [c, k] of cats) n += Math.max(compte(c, min, max), k);
    return { g, taille, cout: g.length ? reglage + parCategorie * cats.size + n : 0 };
  };
  // 1. agglomération : on fusionne la paire qui fait gagner le plus, tant qu'une fusion ne coûte pas plus cher
  let G = [...paquets.values()].map(p => resume([p]));
  const gainDe = (A, B) => A.taille + B.taille > maxGroupe ? -Infinity : A.cout + B.cout - resume([...A.g, ...B.g]).cout;
  let M = G.map((A, i) => G.map((B, j) => j > i ? gainDe(A, B) : -Infinity));
  for (;;) {
    let bi = -1, bj = -1, bg = -Infinity;
    for (let i = 0; i < G.length; i++) for (let j = i + 1; j < G.length; j++) if (M[i][j] > bg) { bg = M[i][j]; bi = i; bj = j; }
    if (bi < 0 || bg < 0) break;
    G[bi] = resume([...G[bi].g, ...G[bj].g]); G.splice(bj, 1); M.splice(bj, 1); M.forEach(r => r.splice(bj, 1));
    for (let k = 0; k < G.length; k++) { if (k < bi) M[k][bi] = gainDe(G[k], G[bi]); else if (k > bi) M[bi][k] = gainDe(G[bi], G[k]); }
  }
  // 2. améliorations : déplacer un paquet vers un autre groupe (ou un groupe à lui seul) si le total baisse
  for (let tour = 0, mieux = true; mieux && tour < 20; tour++) {
    mieux = false;
    for (let i = 0; i < G.length; i++) for (const p of [...G[i].g]) {
      const sans = resume(G[i].g.filter(x => x !== p));
      let best = { gain: 1e-9, j: null, cible: null };
      G.forEach((B, j) => {
        if (j === i || B.taille + p.lignes.length > maxGroupe) return;
        const avec = resume([...B.g, p]), gain = G[i].cout + B.cout - sans.cout - avec.cout;
        if (gain > best.gain) best = { gain, j, cible: avec };
      });
      if (sans.g.length) { const seul = resume([p]), gain = G[i].cout - sans.cout - seul.cout; if (gain > best.gain) best = { gain, j: -1, cible: seul }; }
      if (best.j === null) continue;
      G[i] = sans; if (best.j === -1) G.push(best.cible); else G[best.j] = best.cible;
      mieux = true;
    }
    G = G.filter(x => x.g.length);
  }
  return G.map(({ g, cout }) => {
    const ls = g.flatMap(p => p.lignes);
    return { categories: [...new Set(g.map(p => p.categorie))].sort(compareCategorie), lignes: ls,
      niveauMin: Math.min(...ls.map(l => l.niveau)), niveauMax: Math.max(...ls.map(l => l.niveau)), cout };
  });
}

export function organiser(plan, catalogue, { maxGroupe = 12, reglage = REGLAGE, parCategorie = PAR_CATEGORIE } = {}) {
  const items = new Map(catalogue.items.map(i => [i.id, i]));
  // quelques ingrédients sont eux-mêmes des équipements (catégorie Épée, Anneau…) : ils se trouvent à l'HDV Équipements
  const typesEquipement = new Set(catalogue.items.map(i => i.type));
  const lignes = new Map();
  for (const t of plan.taches) {
    const res = t.kind === 'ressource' ? catalogue.ressources[t.id] : null;
    const hdv = res ? hdvDe(res.type, typesEquipement) : 'equipements';
    const k = `${t.kind === 'ressource' ? 'r' : 'i'}:${t.id}`;
    if (!lignes.has(k)) {
      const o = res ?? items.get(t.id);
      lignes.set(k, { hdv, id: t.id, nom: o?.nom ?? `#${t.id}`, categorie: o?.type ?? '?', niveau: o?.niveau ?? 0, iconId: o?.iconId, kinds: [], raison: t.raison });
    }
    lignes.get(k).kinds.push(t.kind);
  }
  const ordreKinds = { volume: 0, prixItem: 1, ressource: 2 };
  lignes.forEach(l => l.kinds.sort((a, b) => ordreKinds[a] - ordreKinds[b]));

  const compte = compteur(catalogue);
  const hdvs = [];
  for (const hdv of ORDRE_HDV) {
    const ls = [...lignes.values()].filter(l => l.hdv === hdv);
    if (!ls.length) continue;
    const groupes = grouperParCout(ls, compte, { maxGroupe, reglage, parCategorie });
    for (const g of groupes) g.lignes.sort((a, b) => compareDofus(a.nom, b.nom));
    groupes.sort((a, b) => compareCategorie(a.categories[0], b.categories[0]) || a.niveauMin - b.niveauMin);
    hdvs.push({ hdv, groupes });
  }
  return hdvs;
}

// Une tâche est faite si la donnée a été relevée après la création du plan
export function tacheFaite(kind, id, base, depuis) {
  if (kind === 'volume') return (base.items[id]?.volume?.date ?? 0) >= depuis;
  if (kind === 'prixItem') return (base.items[id]?.prix?.date ?? 0) >= depuis;
  const r = base.ressources[id];
  return Math.max(r?.lots?.date ?? 0, r?.indispo?.date ?? 0) >= depuis;
}
