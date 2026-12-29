import test from 'node:test';
import assert from 'node:assert/strict';
import { JOUR, creerBase, majVolume, majPrixItem, majPrixMoyenItem, majRessource, majPrixMoyenRessource } from '../src/base.js';
import { niveauVolume, niveauPrixItem, niveauRessource, etatItem, compareDofus, compareVente } from '../src/fraicheur.js';

const T = Date.UTC(2026, 10, 4);

test('fraîcheur : volume vert < 1 mois, jaune < 2 mois, orange au-delà', () => {
  const b = creerBase();
  assert.equal(niveauVolume(b.items[1], T), 'noir');
  majVolume(b, 1, 80, T - 20 * JOUR); assert.equal(niveauVolume(b.items[1], T), 'vert');
  majVolume(b, 1, 80, T - 40 * JOUR); assert.equal(niveauVolume(b.items[1], T), 'jaune');
  majVolume(b, 1, 80, T - 70 * JOUR); assert.equal(niveauVolume(b.items[1], T), 'orange');
});

test('fraîcheur : prix moyen seul = orange ; annonces 1 / 2 semaines', () => {
  const b = creerBase();
  majPrixMoyenItem(b, 1, 1e6, T); assert.equal(niveauPrixItem(b.items[1], T), 'orange');
  majPrixItem(b, 1, [1e6], T - 5 * JOUR); assert.equal(niveauPrixItem(b.items[1], T), 'vert');
  majPrixItem(b, 1, [1e6], T - 10 * JOUR); assert.equal(niveauPrixItem(b.items[1], T), 'jaune');
  majPrixItem(b, 1, [1e6], T - 15 * JOUR); assert.equal(niveauPrixItem(b.items[1], T), 'orange');
  majPrixMoyenRessource(b, 9, 100, T); assert.equal(niveauRessource(b.ressources[9], T), 'orange');
  majRessource(b, 9, { 1: 100 }, T - 2 * JOUR); assert.equal(niveauRessource(b.ressources[9], T), 'vert');
  majRessource(b, 9, { 1: 100 }, T - 5 * JOUR); assert.equal(niveauRessource(b.ressources[9], T), 'jaune');
  majRessource(b, 9, { 1: 100 }, T - 8 * JOUR); assert.equal(niveauRessource(b.ressources[9], T), 'orange');
});

test('état : prêt avec volume jaune et 2 ressources jaunes, pas 3 ; utilisable avec du jaune partout', () => {
  const it = { id: 1, recette: [10, 11, 12, 13].map(id => ({ id, qte: 1 })) };
  const b = creerBase();
  majVolume(b, 1, 80, T - 40 * JOUR);
  majPrixItem(b, 1, [1e6], T);
  majRessource(b, 10, { 1: 1 }, T); majRessource(b, 11, { 1: 1 }, T);
  majRessource(b, 12, { 1: 1 }, T - 5 * JOUR); majRessource(b, 13, { 1: 1 }, T - 5 * JOUR);
  assert.equal(etatItem(it, b, T).pret, true);
  majRessource(b, 11, { 1: 1 }, T - 5 * JOUR);
  assert.equal(etatItem(it, b, T).pret, false);
  assert.equal(etatItem(it, b, T).utilisable, true);
  majPrixItem(b, 1, [1e6], T - 10 * JOUR); // prix jaune : pas prêt mais utilisable
  assert.equal(etatItem(it, b, T).utilisable, true);
  majRessource(b, 10, { 1: 1 }, T - 8 * JOUR); // une ressource orange : inutilisable
  assert.equal(etatItem(it, b, T).utilisable, false);
});

test('tri Dofus : les accents après le z', () => {
  const noms = ['Écorce', 'Bois', 'Zébu', 'Aile', 'Étoffe', 'Œil', 'Âme', 'Zinc'];
  assert.deepEqual([...noms].sort(compareDofus), ['Aile', 'Bois', 'Zinc', 'Zébu', 'Âme', 'Écorce', 'Étoffe', 'Œil']);
});

import { compareCategorie, hdvDe } from '../src/fraicheur.js';
test('ordre des catégories : accents ignorés, œ lu « oe » (comme les filtres de l\'HDV)', () => {
  const cats = ['Œil', 'Os', 'Oreille', 'Nowel', 'Étoffe', 'Écorce', 'Fleur', 'Cuir', 'Œuf', 'Minerai', 'Fragment de carte', 'Coquille', 'Patte', 'Peau'];
  assert.deepEqual([...cats].sort(compareCategorie), ['Coquille', 'Cuir', 'Écorce', 'Étoffe', 'Fleur', 'Fragment de carte', 'Minerai', 'Nowel', 'Œil', 'Œuf', 'Oreille', 'Os', 'Patte', 'Peau']);
});
test('HDV d\'une ressource : équipements, consommables (potion…) ou ressources', () => {
  const eq = new Set(['Épée', 'Anneau']);
  assert.equal(hdvDe('Épée', eq), 'equipements');
  assert.equal(hdvDe('Potion', eq), 'consommables');
  assert.equal(hdvDe('Friandise', eq), 'consommables');
  assert.equal(hdvDe('Minerai', eq), 'ressources');
});

test('compareDofus : majuscules avant minuscules, comme l\'HDV', () => {
  const hdv = ['Baguette Héroclite', 'Baguette Imologie', 'Baguette Range', 'Baguette de Malléfisk', 'Baguette de Torkélonia',
    'Baguette des égarés', 'Baguette du Pandamonium', 'Balance-Fléau de Misère'];
  assert.deepEqual([...hdv].reverse().sort(compareDofus), hdv);
});

test('compareDofus : capes, apostrophes, « l\'Œil », « du Chalœil » (captures de l\'HDV)', () => {
  const hdv = ['Cape Ovri', 'Cape Paztek', 'Cape Solution', "Cape d'Anerice", "Cape d'Atcham", 'Cape de Crânonier', 'Cape de Diondin',
    'Cape de Glourdorak', 'Cape de Kongoku', 'Cape de Mantaze', 'Cape de Meno', "Cape de l'Œil Attentif", "Cape de l'Œil Putride",
    'Cape de la Cour Sombre', 'Cape de la Dame du Hasard', 'Cape des Justiciers', 'Cape des Malveilleurs', 'Cape du Barbétoal',
    'Cape du Chalœil', 'Cape du Cœur Saignant', 'Cape du Cœur Vaillant', 'Cape du Kamasterisk', 'Cape du Sinistrofu',
    'Cape du Valet Veinard', 'Capibou', 'Capille', 'Carapace de Torkélonia', 'Chevelure de Tal Kasha', 'Dofusteuse'];
  assert.deepEqual([...hdv].reverse().sort(compareDofus), hdv);
});

test('compareCategorie : HDV Équipements, armes regroupées sous « Arme » entre Anneau et Bottes', () => {
  const jeu = ['Amulette', 'Anneau', 'Arc', 'Baguette', 'Bâton', 'Dague', 'Épée', 'Faux', 'Hache', 'Lance', 'Marteau', 'Pelle', 'Bottes', 'Bouclier', 'Cape', 'Ceinture', 'Chapeau'];
  assert.deepEqual([...jeu].reverse().sort(compareCategorie), jeu);
});

test('compareVente : onglet Vente, accents ignorés, majuscules avant minuscules', () => {
  const jeu = ['Aiguille de Psikopompe', 'Âmes Hurlantes', 'Amulette Séculaire', 'Amulette Volkorne', 'Amulette du Cycloïde', 'Anneau de Culbutœuf'];
  assert.deepEqual([...jeu].reverse().sort(compareVente), jeu);
});
