import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PARAMS } from '../src/params.js';
import { JOUR, creerBase, majVolume, majPrixItem, majPrixMoyenItem, majRessource, majPrixMoyenRessource } from '../src/base.js';
import { calculerPlan, organiser, tacheFaite } from '../src/plan.js';

const T = Date.UTC(2026, 10, 4);
const p = { ...PARAMS, tempsScan: { volume: 10, prixItem: 10, ressource: 10 }, metiers: { Bijoutier: 200 } };
// mini catalogue : 3 anneaux niveau 200 ; A et B partagent la ressource 100
const cat = {
  items: [
    { id: 1, nom: 'Anneau A', niveau: 200, type: 'Anneau', metier: 'Bijoutier', recette: [{ id: 100, qte: 1 }, { id: 101, qte: 1 }] },
    { id: 2, nom: 'Anneau B', niveau: 200, type: 'Anneau', metier: 'Bijoutier', recette: [{ id: 100, qte: 1 }, { id: 102, qte: 1 }] },
    { id: 3, nom: 'Écharpe C', niveau: 200, type: 'Cape', metier: 'Bijoutier', recette: [{ id: 103, qte: 1 }] },
  ],
  ressources: {
    100: { id: 100, nom: 'Étoffe', niveau: 200, type: 'Étoffe' }, 101: { id: 101, nom: 'Aile', niveau: 190, type: 'Aile' },
    102: { id: 102, nom: 'Bois', niveau: 180, type: 'Bois' }, 103: { id: 103, nom: 'Os', niveau: 170, type: 'Os' },
  },
};
function baseExemple() {
  const b = creerBase();
  for (const [id, vol, pm] of [[1, 300, 2e6], [2, 90, 2e6], [3, 100, 1e6]]) { majVolume(b, id, vol, T - 10 * JOUR); majPrixMoyenItem(b, id, pm, T); }
  for (const id of [100, 101, 102, 103]) majPrixMoyenRessource(b, id, 100000, T);
  return b;
}

test('plan : le craft vise d\'abord l\'item qui rapporte le plus par scan', () => {
  const plan = calculerPlan(cat, baseExemple(), p, 0.5, T, 1); // 30 s → 3 scans, tout en craft
  const cles = plan.taches.map(t => `${t.kind}:${t.id}`).sort();
  assert.deepEqual(cles, ['prixItem:1', 'ressource:100', 'ressource:101']); // A : 300 ventes
  assert.equal(plan.pretsAvant, 0);
  assert.equal(plan.pretsApres, 1);
});

test('plan : une ressource partagée ne compte qu\'une fois', () => {
  const plan = calculerPlan(cat, baseExemple(), p, 50 / 60, T, 1); // 5 scans → A (3) + B (2 : la 100 est déjà prévue)
  assert.equal(plan.pretsApres, 2);
  assert.equal(plan.taches.length, 5);
});

test('plan : l\'entretien prend le reste, données les plus vieilles d\'abord', () => {
  const b = baseExemple();
  majVolume(b, 3, 100, T - 70 * JOUR); // volume orange
  const plan = calculerPlan(cat, b, p, 2, T, 0.25); // 12 scans, dont 3 au plus pour le craft
  assert.ok(plan.taches.some(t => t.raison === 'entretien' && t.kind === 'volume' && t.id === 3));
  assert.ok(plan.secondes <= 120);
  // avec un seul scan, l'entretien prend une donnée de l'item qui vend le plus (A, 300 ventes)
  // ou la ressource partagée par A et B, pas le volume de C
  const court = calculerPlan(cat, b, p, 10 / 60, T, 0);
  assert.ok(['ressource:100', 'prixItem:1'].includes(court.taches.map(t => `${t.kind}:${t.id}`)[0]));
});

test('plan : rien à faire quand tout est vert', () => {
  const b = creerBase();
  for (const id of [1, 2, 3]) { majVolume(b, id, 100, T); majPrixItem(b, id, [3e6], T); }
  for (const id of [100, 101, 102, 103]) majRessource(b, id, { 1: 1000 }, T);
  const plan = calculerPlan(cat, b, p, 10, T);
  assert.equal(plan.taches.length, 0);
  assert.equal(plan.pretsAvant, 3);
});

test('plan : tout vert mais pas tout neuf, l\'entretien rafraîchit les données vertes les plus anciennes', () => {
  const b = creerBase();
  for (const id of [1, 2, 3]) { majVolume(b, id, 100, T - 5 * JOUR); majPrixItem(b, id, [3e6], T - JOUR); }
  for (const id of [100, 101, 102]) majRessource(b, id, { 1: 1000 }, T - 0.5 * JOUR);
  majRessource(b, 103, { 1: 1000 }, T - 2.5 * JOUR);   // la plus vieille, presque jaune
  const plan = calculerPlan(cat, b, p, 10 / 60, T, 0); // un seul scan
  assert.deepEqual(plan.taches.map(t => `${t.kind}:${t.id}:${t.raison}`), ['ressource:103:entretien']);
});

test('organiser : HDV Équipements puis Ressources, petites catégories fusionnées, tri Dofus', () => {
  const plan = calculerPlan(cat, baseExemple(), p, 5, T);
  const h = organiser(plan, cat);
  assert.deepEqual(h.map(x => x.hdv), ['equipements', 'ressources']);
  assert.deepEqual(h[0].groupes[0].categories, ['Anneau', 'Cape']);
  assert.ok(h[0].groupes[0].lignes.find(l => l.id === 1).kinds.includes('prixItem'));
  const r = h[1].groupes;
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].categories, ['Aile', 'Bois', 'Étoffe', 'Os']); // catégories : É rangé avec les E
  assert.deepEqual([r[0].niveauMin, r[0].niveauMax], [170, 200]);
});

test('tâche faite : relevé postérieur à la création du plan', () => {
  const b = baseExemple();
  assert.equal(tacheFaite('ressource', 100, b, T), false);
  majRessource(b, 100, { 1: 5 }, T + 1000);
  assert.equal(tacheFaite('ressource', 100, b, T), true);
});

test('plan : un item exclu sort du craft et de l\'entretien (veille seulement), un item en vente n\'est plus préparé', async () => {
  const { exclure } = await import('../src/statut.js');
  const { ajouterVente } = await import('../src/ventes.js');
  const b = baseExemple();
  exclure(b, 1, null, T);
  let plan = calculerPlan(cat, b, p, 10, T, 0.7, 0.1);
  assert.ok(plan.taches.filter(t => t.kind !== 'ressource' && t.id === 1).every(t => t.raison === 'veille'));
  const b2 = baseExemple();
  ajouterVente(b2, { id: 1, statut: 'valide', prix: 3e6 });
  plan = calculerPlan(cat, b2, p, 0.5, T, 1, 0); // 3 scans de craft : A (en vente) ne doit pas être visé
  assert.ok(!plan.taches.some(t => t.kind === 'prixItem' && t.id === 1));
});

test('statut : exclusion datée qui expire', async () => {
  const { exclure, estExclu } = await import('../src/statut.js');
  const b = creerBase();
  exclure(b, 5, T + 2 * JOUR, T);
  assert.equal(estExclu(b, 5, T + JOUR), true);
  assert.equal(estExclu(b, 5, T + 3 * JOUR), false);
});

test('organiser : une ressource consommable (potion…) va dans un HDV Consommables, traité en dernier', () => {
  const cat2 = { ...cat, ressources: { ...cat.ressources, 104: { id: 104, nom: 'Potion Étoilée', niveau: 200, type: 'Potion' } } };
  const h = organiser({ taches: [{ kind: 'ressource', id: 104 }, { kind: 'ressource', id: 101 }, { kind: 'prixItem', id: 1 }] }, cat2);
  assert.deepEqual(h.map(x => x.hdv), ['equipements', 'ressources', 'consommables']);
  assert.deepEqual(h[2].groupes[0].lignes.map(l => l.nom), ['Potion Étoilée']);
});

test('plan : la veille prend sa part (prix sous le seuil de volume, ressources des items non vendables), noires d\'abord', () => {
  const b = creerBase();
  for (const id of [1, 2]) { majVolume(b, id, 100, T); majPrixItem(b, id, [3e6], T); }
  majVolume(b, 3, 20, T);                                   // C sous le seuil : son prix n'est jamais demandé ailleurs
  for (const id of [100, 101, 102, 103]) majRessource(b, id, { 1: 1000 }, T);
  const plan = calculerPlan(cat, b, p, 1, T);               // 6 scans de 10 s environ
  const v = plan.taches.filter(t => t.raison === 'veille');
  assert.ok(v.some(t => t.kind === 'prixItem' && t.id === 3));
});

test('organiser : une ressource de bas niveau ne force pas toutes les catégories sur une tranche large', () => {
  // cas réel : 5 catégories, une Étoffe niv. 1 et une niv. 100, tout le reste entre 180 et 200
  const R = [[1, 'Étoffe Mystérieuse', 'Étoffe', 1], [2, 'Trame Dimensionnelle', 'Étoffe', 100], [3, 'Étoffe de Grodruche', 'Étoffe', 200],
    [4, 'Étoffe sanglante', 'Étoffe', 200], [5, 'Fleur des protecteurs', 'Fleur', 200], [6, 'Tulipe en papier', 'Fleur', 200],
    [7, 'Galet brasillant', 'Galet', 195], [8, 'Laine de Sylargh', 'Laine', 200], [9, 'Sang du Toxoliath', 'Liquide', 180], [10, 'Bave de Nessil', 'Liquide', 200]];
  // densité réelle (DofusDB) des 5 catégories
  const { densite: d } = JSON.parse(readFileSync(new URL('../data/catalogue.json', import.meta.url), 'utf8'));
  const densite = Object.fromEntries(['Étoffe', 'Fleur', 'Galet', 'Laine', 'Liquide'].map(c => [c, d[c]]));
  const c2 = { items: [], densite, ressources: Object.fromEntries(R.map(([id, nom, type, niveau]) => [id, { id, nom, type, niveau }])) };
  const h = organiser({ taches: R.map(([id]) => ({ kind: 'ressource', id })) }, c2);
  const g = h[0].groupes.map(x => `${x.categories.join('+')} ${x.niveauMin}-${x.niveauMax}`);
  assert.deepEqual(g, ['Étoffe+Fleur+Laine+Liquide 200-200', 'Galet+Liquide 180-195', 'Étoffe 1-100']);
});

test('organiser : tranches sans recouvrement, coupe par catégories au-delà de 20, ordre décroissant', () => {
  // 30 équipements niveau 200 sur 6 catégories, 2 au niveau 150 : la tranche 200 est coupée, jamais de chevauchement
  const T = ['Amulette', 'Anneau', 'Bottes', 'Cape', 'Ceinture', 'Chapeau'];
  const items = [];
  for (let i = 0; i < 30; i++) items.push({ id: i + 1, nom: `Objet ${i}`, type: T[i % 6], niveau: 200 });
  items.push({ id: 100, nom: 'Bas A', type: 'Anneau', niveau: 150 }, { id: 101, nom: 'Bas B', type: 'Cape', niveau: 150 });
  const h = organiser({ taches: items.map(i => ({ kind: 'prixItem', id: i.id })) }, { items, ressources: {} });
  const g = h[0].groupes;
  assert.deepEqual(g.map(x => [x.categories.join('+'), x.niveauMin, x.niveauMax, x.lignes.length]),
    [['Amulette+Anneau+Bottes', 200, 200, 15], ['Cape+Ceinture+Chapeau', 200, 200, 15], ['Anneau+Cape', 150, 150, 2]]);
  // aucune paire (catégorie, niveau) n'est dans deux groupes
  const vus = new Set();
  for (const x of g) for (const c of x.categories) for (let n = x.niveauMin; n <= x.niveauMax; n++) {
    const k = c + n; assert.ok(!vus.has(k) || x.categories.length === 0, k); vus.add(k);
  }
});
