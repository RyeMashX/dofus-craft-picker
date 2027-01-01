// Interface : onglets Scan / Données / Craft, réglages (⚙), fenêtre flottante, capture et OCR.

import { PARAMS } from './params.js';
import { creerBase, majVolume, majPrixItem, majRessource, majIndispo, majAucuneAnnonce, exporter, importer, JOUR, NB_PRIX } from './base.js';
import { itemsFocus } from './entonnoir.js';
import { lierSousRecettes, venduALUnite } from './catalogue.js';
import { renderPlanScan, tempsMesures } from './vue-plan.js';
import { renderDonnees } from './vue-donnees.js';
import { etatItem } from './fraicheur.js';
import { renderCraft } from './vue-craft.js';
import { renderAchats, genererListeAchat } from './vue-achats.js';
import { renderVentes } from './vue-ventes.js';
import { renderBilan } from './vue-bilan.js';
import { migrerVentes } from './ventes.js';
import { coutEstime } from './craft-plan.js';
import { identifier, appliquer } from './ocr/identification.js';
import { trouver, normaliser } from './ocr/correspondance.js';
import * as Cap from './capture.js';

let root = document; // la page, ou la fenêtre flottante
const $ = s => root.querySelector(s);
const $$ = s => [...root.querySelectorAll(s)];

// ---------- état et stockage ----------
const KB = 'craft.base', KE = 'craft.etat';
const lireLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const ecrireLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

const ZONES_DEFAUT = {
  liste: { x: 0.16, y: 0.30, w: 0.245, h: 0.57 },
  detail: { x: 0, y: 0.07, w: 0.215, h: 0.76 },
  courbe: { x: 0.224, y: 0.173, w: 0.545, h: 0.705 },
  ventes: { x: 0.16, y: 0.30, w: 0.245, h: 0.605 },
};
const REGLAGES_DEFAUT = {
  volumeMin: PARAMS.volumeMin, margeMin: PARAMS.margeMin * 100, margeAcceptable: PARAMS.margeAcceptable * 100, modePrixVente: PARAMS.modePrixVente,
  effort: PARAMS.coutEffortParCraft / 1000, partCraft: 70, partVeille: 10,
  hausseParLot: PARAMS.hausseParLot * 100, plafondHausse: PARAMS.plafondHausse, partPessimiste: Math.round(PARAMS.partPessimiste * 100), lotsCredibles: PARAMS.lotsCredibles,
  capitalDepart: 157,   // M kamas que tu avais au départ (tout investi), base de la croissance de la fortune dans le Bilan
};

const S = {
  catalogue: null,
  base: lireLS(KB, null) ?? creerBase(),
  etat: { vue: 'scan', mode: 'courbe', liste: 'volumes', minutes: 10, budget: 30, tri: { cle: 'score', sens: -1 }, filtre: '', tag: '', zones: ZONES_DEFAUT, ...lireLS(KE, {}) },
  derniere: null, // dernière lecture OCR
  plusLignes: 50,
  copies: new Set(), // noms déjà copiés pendant la session (repère visuel)
};
S.etat.reglages = { ...REGLAGES_DEFAUT, ...(S.etat.reglages ?? {}) };
delete S.etat.reglages.forgeron; // tous les métiers sont 200 (réglage retiré)
if (S.base.version !== 2) S.base = creerBase();
if (S.etat.mode === 'ventes') S.etat.mode = 'courbe'; // « Mes ventes » se scanne depuis l'onglet Ventes
S.etat.zones = { ...ZONES_DEFAUT, ...S.etat.zones }; // zones ajoutées depuis (ex. « Mes ventes »)
S.versionBase = 0;

const sauverBase = () => { S.versionBase++; ecrireLS(KB, S.base); };
const sauverEtat = () => ecrireLS(KE, S.etat);

function params() {
  const r = S.etat.reglages;
  return {
    ...PARAMS,
    volumeMin: +r.volumeMin, margeMin: +r.margeMin / 100, margeAcceptable: +r.margeAcceptable / 100, modePrixVente: r.modePrixVente,
    coutEffortParCraft: +r.effort * 1000,
    metiers: PARAMS.metiers,
    partCraft: (+r.partCraft || 70) / 100,
    partVeille: (r.partVeille ?? 10) / 100,
    hausseParLot: (+r.hausseParLot >= 0 ? +r.hausseParLot : 20) / 100, plafondHausse: +r.plafondHausse >= 1 ? +r.plafondHausse : 3,
    partPessimiste: (+r.partPessimiste >= 0 ? +r.partPessimiste : 33) / 100, lotsCredibles: +r.lotsCredibles >= 1 ? +r.lotsCredibles : 20,
    ...(({ tempsScan, mesures }) => ({ tempsScan, tempsMesures: mesures }))(tempsMesures(S.etat.journal, PARAMS.tempsScan)),
  };
}

// ---------- formats ----------
// Séparateur de milliers : espace insécable normale (l'espace fine de fr-FR est trop étroite)
const milliers = n => Math.round(n).toLocaleString('fr-FR').replace(/\u202f/g, '\u00a0');
const fmt = n => n == null ? '–' : milliers(n);
const fmtK = n => {
  if (n == null) return '–';
  const a = Math.abs(n);
  if (a >= 1e6) return (n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: a >= 1e8 ? 0 : 1 }).replace(/\u202f/g, '\u00a0') + ' M';
  if (a >= 1e4) return milliers(n / 1e3) + ' k';
  return fmt(n);
};
const pct = r => r == null ? '–' : (r * 100).toLocaleString('fr-FR', { maximumFractionDigits: 0 }) + ' %';
// Ratio de marge affiché, réglable : mark-up = marge / coûts (craft + FM, ce que calcule le moteur) ou
// taux de marge = marge / prix de vente net de taxe = mark-up / (1 + mark-up). Le moteur raisonne toujours en mark-up.
const modeRatio = () => S.etat?.reglages?.ratio === 'taux' ? 'taux' : 'markup';
const versRatio = r => r == null ? null : modeRatio() === 'markup' ? r : (1 + r > 0 ? r / (1 + r) : null);
const depuisRatio = t => modeRatio() === 'markup' ? t : (t < 1 ? t / (1 - t) : t);
// avec la marge et le prix de vente quand on les a : taux de marge exact (marge / prix) ; sinon converti du mark-up
const ratioDe = (r, marge, prix) => modeRatio() === 'taux' && marge != null && prix > 0 ? marge / prix : versRatio(r);
const rpct = (r, marge, prix) => pct(ratioDe(r, marge, prix));
const nomRatio = (majuscule = false) => { const n = modeRatio() === 'taux' ? 'taux de marge' : 'mark-up'; return majuscule ? n[0].toUpperCase() + n.slice(1) : n; };
const age = d => {
  if (!d) return 'jamais';
  const j = (Date.now() - d) / JOUR;
  if (j < 1 / 24) return "à l'instant";
  if (j < 1) return `il y a ${Math.round(j * 24)} h`;
  return `il y a ${Math.round(j)} j`;
};
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Saisie de montants : séparateurs de milliers affichés pendant la frappe (le curseur reste en place)
const fmtSaisie = n => { const v = typeof n === 'string' ? nombreSaisi(n) : n; return v == null || !Number.isFinite(v) ? '' : milliers(v); };
function formaterPendantFrappe(el) {
  const pos = el.selectionStart ?? el.value.length;
  const avant = el.value.slice(0, pos).replace(/\D/g, '').length;
  const chiffres = el.value.replace(/\D/g, '');
  el.value = chiffres ? milliers(Number(chiffres)) : '';
  let k = 0, i = 0;
  while (i < el.value.length && k < avant) { if (/\d/.test(el.value[i])) k++; i++; }
  el.setSelectionRange(i, i);
}
function brancherMilliers() { $$('input.milliers').forEach(el => { el.oninput = e => { formaterPendantFrappe(el); el.dispatchEvent(new Event('valeur')); }; }); }
// Trois champs numérotés pour les prix les plus bas (1. le moins cher)
const champsPrix = (valeurs, attr, classe = '') => `<div class="prix3">${Array.from({ length: NB_PRIX }, (_, i) =>
  `<label class="numl"><span>${i + 1}.</span><input class="num big milliers ${classe}" inputmode="numeric" ${attr(i)} value="${fmtSaisie(valeurs[i])}"></label>`).join('')}</div>`;
const nombreSaisi = s => { const v = Number(String(s).replace(/[^\d]/g, '')); return String(s).trim() && Number.isFinite(v) ? v : null; };

// ---------- rendu ----------
function renderVue() {
  const v = S.etat.vue;
  root.body.className = 'view-' + v + (root !== document ? ' pip' : '');
  $$('#view-switch button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  $('#settings-btn').classList.toggle('on', v === 'base');
  for (const nom of ['scan', 'donnees', 'resultats', 'achats', 'ventes', 'bilan', 'base']) $$(`.view-${nom}`).forEach(el => el.classList.toggle('hidden', nom !== v));
}

function renderCapture() {
  const on = Cap.enCours();
  const b = $('#cap-start');
  b.textContent = on ? 'Capture en cours · arrêter' : 'Capturer le jeu';
  b.classList.toggle('on', on);
  b.disabled = !Cap.estSupporte();
  $('#scan').disabled = !on;
  $('#zones-btn').disabled = !on;
}

const boutonCopier = (nom, type) => `<button class="copy${S.copies.has(nom) ? ' fait' : ''}" data-nom="${esc(nom)}" data-type="${type}" title="Copier le nom, à coller dans la recherche de l'HDV">${S.copies.has(nom) ? '✓' : COPIER}</button>`;
// Copier un nom règle aussi le mode de scan sur le type de tâche (courbe, annonces, lots)
function brancherCopier(sel) {
  $$(`${sel} button.copy`).forEach(b => b.onclick = e => { e.stopPropagation(); copier(b.dataset.nom, b); choisirMode(MODE_TACHE[b.dataset.type]); });
}

const MODE_TACHE = { volume: 'courbe', prixItem: 'annonces', ressource: 'lots' };
function choisirMode(mode) {
  if (!mode || S.etat.mode === mode) return;
  S.etat.mode = mode; sauverEtat();
  const sel = $('#mode'); if (sel) sel.value = mode;
  renderSaisie();
}

const COPIER = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

// Copie dans le presse-papier. Dans la fenêtre flottante, c'est elle qui a le focus :
// on passe par son propre navigator, avec repli sur l'ancienne méthode si l'API est refusée.
async function copier(texte, bouton) {
  const w = root.defaultView ?? window;
  try { await w.navigator.clipboard.writeText(texte); }
  catch {
    const ta = root.createElement('textarea');
    ta.value = texte; ta.style.position = 'fixed'; ta.style.opacity = '0';
    root.body.appendChild(ta); ta.select(); root.execCommand('copy'); ta.remove();
  }
  S.copies.add(texte);
  bouton.innerHTML = '✓'; bouton.classList.add('fait');
  statut(`« ${texte} » copié : colle-le dans la recherche de l'HDV.`);
}

// ---------- dernière lecture : enregistrée automatiquement, modifiable ----------
// S.derniere = { type, identifie, avant (base avant enregistrement), edition, enregistre, alerte, messages }

function resume(L) {
  const r = L.identifie;
  if (L.type === 'liste') {
    const hors = r.filter(x => x.inconnu).length, retires = r.filter(x => x.retire).length;
    return `<table class="rt"><tbody>${r.map((x, i) => x.inconnu || x.retire ? '' : `<tr><td class="cn">${esc(x.nom)}</td><td class="r">${x.prixMoyen == null ? '–' : nombreHtml(x.prixMoyen)}</td>
        <td class="r"><button class="retirer" data-i="${i}" title="Retirer cette ligne (mauvais objet reconnu)">✕</button></td></tr>`).join('')}</tbody></table>
      ${hors ? `<p class="muted small">${hors} lignes hors catalogue ignorées.</p>` : ''}
      ${retires ? `<p class="muted small">${retires} ligne${retires > 1 ? 's' : ''} retirée${retires > 1 ? 's' : ''}. Pour enregistrer le bon objet : « Saisir ».</p>` : ''}`;
  }
  if (!r.objet) return `<p class="small">Titre lu : « ${esc(r.titre ?? '?')} ».</p>`;
  if (L.type === 'courbe') return cases([['Vendus 30 j', r.vendus], ['', null], ['', null]], 3, true);
  if (L.indispo || r.pasEnVente) return r.objet.genre === 'ressource'
    ? `<p class="small warn">Aucun lot en vente à l'HDV : ressource marquée introuvable (rouge). Les crafts qui en ont besoin ne sont pas proposés jusqu'au prochain relevé de lots.</p>`
    : `<p class="small">Aucun exemplaire en vente à l'HDV : prix de vente visé = prix moyen.</p>`;
  if (r.objet.genre === 'ressource') {
    // positions fixes x1 · x10 · x100 · x1000 ; un lot sans offre laisse sa case vide
    const an = t => r.annonces.find(a => a.lot === t && a.prix != null);
    return cases([1, 10, 100, 1000].map(t => [`x${t}`, an(t)?.prix ?? null, douteux(an(t)), detailLu(an(t))]), 4);
  }
  const tries = [...r.annonces].filter(a => a.prix).sort((a, b) => a.prix - b.prix).slice(0, NB_PRIX);
  return cases(Array.from({ length: NB_PRIX }, (_, i) => [`${i + 1}.`, tries[i]?.prix ?? null, douteux(tries[i]), detailLu(tries[i])]), NB_PRIX);
}

// Valeur en grand, groupes de 3 chiffres bien séparés
// Valeur compacte, 3 chiffres significatifs : exact sous 10 000, puis k, puis M (le montant exact au survol)
function compact(n) {
  const a = Math.abs(n), sig3 = (v, u) => `${v.toLocaleString('fr-FR', { maximumSignificantDigits: 3, minimumSignificantDigits: 3 })}<small>${u}</small>`;
  if (a < 10000) return milliers(n);
  if (a < 999500) return sig3(n / 1e3, ' k');
  return sig3(n / 1e6, ' M');
}
const nombreHtml = n => `<span class="nb">${milliers(n).split('\u00a0').map(g => `<span>${g}</span>`).join('')}</span>`;

// Prix à vérifier : les 3 lectures de l'OCR ne donnent pas la même valeur (ou le vote n'a pas tranché).
// Le survol montre les valeurs lues. Les saisies manuelles (sans « lectures ») ne sont jamais douteuses.
const douteux = a => !!a && (a.sur === false || a.unanime === false);
const detailLu = a => a?.lectures ? `lu : ${a.lectures.map(x => x == null ? 'illisible' : milliers(x)).join(' · ')}` : '';

// Grille de cases : cartouche (libellé) au-dessus, valeur compacte alignée à droite. Case vide si pas de valeur.
function cases(liste, colonnes, sansVides = false) {
  return `<div class="cases c${colonnes}">${liste.map(([lib, v, dout, lu]) => v == null
    ? (sansVides ? '<div></div>' : '<div class="case vide"></div>')
    : `<div class="case${dout ? ' douteux' : ''}" title="${milliers(v)}${dout ? ` · à vérifier${lu ? ` (${lu})` : ''}` : ''}"><span class="lib">${lib}</span><span class="val">${compact(v)}</span></div>`).join('')}</div>`;
}

// Mode modifier : une ligne par valeur, cartouche à gauche, champ large à droite avec tous les chiffres
// lignes = [[libellé, attributs, valeur, douteux]]
const lignesEdition = lignes => `<div class="edl">${lignes.map(([lib, attr, v, dout, lu]) =>
  `<label class="edl-l${dout ? ' douteux' : ''}"><span class="lib">${lib}</span><input class="milliers" inputmode="numeric" ${attr} value="${fmtSaisie(v)}"${dout ? ` title="à vérifier${lu ? ` (${lu})` : ''}"` : ''}></label>`).join('')}</div>`;

function formulaire(L) {
  const r = L.identifie;
  if (L.type === 'liste') {
    return `<table class="rt"><tbody>${r.map((x, i) => x.inconnu || x.retire ? '' : `
      <tr><td class="cn">${esc(x.nom)}</td>
      <td class="r"><input class="num big milliers" inputmode="numeric" data-i="${i}" data-champ="prixMoyen" value="${fmtSaisie(x.prixMoyen)}"></td>
      <td class="r"><button class="retirer" data-i="${i}" title="Retirer cette ligne (mauvais objet reconnu)">✕</button></td></tr>`).join('')}</tbody></table>`;
  }
  if (L.type === 'courbe') return lignesEdition([['Vendus 30 j', 'data-champ="vendus"', r.vendus]]);
  if (r.objet.genre === 'ressource') {
    const an = t => r.annonces.find(a => a.lot === t && a.prix != null);
    return lignesEdition([1, 10, 100, 1000].map(t => [`x${t}`, `data-champ="x${t}"`, an(t)?.prix ?? null, douteux(an(t)), detailLu(an(t))]))
      + `<div class="row"><button id="lect-indispo" class="secondary small" title="Aucun lot de cette ressource en vente : marquée introuvable (rouge), ses crafts ne sont plus proposés">Aucun lot disponible</button></div>`;
  }
  const tries = [...r.annonces].filter(a => a.prix).sort((a, b) => a.prix - b.prix);
  return lignesEdition(Array.from({ length: NB_PRIX }, (_, i) => [`${i + 1}.`, `data-i="${i}" data-champ="prix"`, tries[i]?.prix ?? null, douteux(tries[i]), detailLu(tries[i])]))
    + `<div class="row"><button id="lect-indispo" class="secondary small" title="Aucun exemplaire en vente : le prix de vente visé sera le prix moyen">Aucun équipement en vente</button></div>`;
}

const TITRES = { courbe: 'Volume', liste: 'Prix moyens' };
function titreLecture(L) {
  const r = L.identifie;
  if (L.type === 'liste') return `Prix moyens · ${r.filter(x => !x.inconnu && !x.retire).length} prix moyens`;
  const genre = L.type === 'courbe' ? TITRES.courbe : 'Prix';
  return `${genre} · ${r.objet ? esc(r.objet.nom) : 'objet non reconnu'}`;
}

function renderLecture() {
  renderSaisie();
  const L = S.derniere;
  if (!L) { $('#lecture').innerHTML = S.diagSeul ? `<div class="lect">${diagHtml(true)}</div>` : ''; brancherDiag(); return; }
  const etat = L.enregistre ? '<span class="tag ok-tag">enregistré</span>' : '<span class="tag faire">non enregistré</span>';
  const boutons = L.edition
    ? `<button id="lect-valider" class="primary small">Valider</button><button id="lect-fermer" class="secondary small">Fermer</button>`
    : `${L.identifie.objet !== null || L.type === 'liste' ? `<button id="lect-modifier" class="secondary small">${L.enregistre ? 'Modifier' : 'Corriger et enregistrer'}</button>` : ''}
       ${L.enregistre ? '<button id="lect-annuler" class="link small">annuler</button>' : ''}`;
  $('#lecture').innerHTML = `<div class="lect"><div class="row"><h3>${titreLecture(L)}</h3><div class="spacer"></div>${etat}</div>
    ${L.alerte ? `<p class="small bad">${esc(L.alerte)}</p>` : ''}
    ${L.edition ? formulaire(L) : resume(L)}
    <div class="row">${boutons}</div>${diagHtml(!L.enregistre)}</div>`;
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  brancherDiag();
  brancherMilliers();
  $$('#lecture button.retirer').forEach(b => b.onclick = () => retirerLigne(+b.dataset.i));
  on('#lect-modifier', () => { L.edition = true; renderLecture(); });
  on('#lect-fermer', () => { L.edition = false; renderLecture(); });
  on('#lect-valider', validerEdition);
  on('#lect-indispo', () => marquerIndispo(L.identifie.objet, L.avant));
  on('#lect-annuler', () => { S.base = importer(L.avant); sauverBase(); S.derniere = null; statut('Lecture annulée : la base est revenue à son état précédent.'); renderTout(); });
}

// ---------- saisie manuelle (quand la lecture échoue, ou bouton « Saisir ») ----------
const CHAMPS_SAISIE = {
  courbe: [['vendus', 'Vendus 30 j', '']],
  annonces: [], // trois champs numérotés (voir champsPrix)
  lots: [['x1', 'x1', ''], ['x10', 'x10', ''], ['x100', 'x100', ''], ['x1000', 'x1000', '']],
  liste: [['prixMoyen', 'Prix moyen', '']],
};

function candidatsSaisie(mode) {
  const items = S.catalogue.items.map(i => ({ id: i.id, nom: i.nom, niveau: i.niveau, genre: 'item', info: `${i.niveau} · ${i.type}` }));
  const res = Object.values(S.catalogue.ressources).map(r => ({ id: r.id, nom: r.nom, niveau: r.niveau, genre: 'ressource', info: `${r.niveau} · ressource`, ...(venduALUnite(r, S.catalogue) ? { unite: true, info: `${r.niveau} · ${r.type}, pour un craft` } : {}) }));
  // équipements utilisés comme ressources : saisis comme des annonces d'équipement
  return mode === 'lots' ? res.filter(r => !r.unite) : mode === 'liste' ? [...items, ...res] : [...items, ...res.filter(r => r.unite)];
}

// Retrouve l'objet à partir du nom tapé : nom exact (au plus haut niveau en cas d'homonymes), sinon le plus proche
function objetSaisi(nom, mode) {
  const cands = candidatsSaisie(mode), n = normaliser(nom);
  const exacts = cands.filter(c => normaliser(c.nom) === n).sort((a, b) => b.niveau - a.niveau);
  return exacts[0] ?? trouver(nom, cands, { confianceMin: 0.8 })?.candidat ?? null;
}

// Préremplissage à partir d'une lecture ratée : nom deviné et valeurs déjà lues
function preremplir(type, lecture) {
  const v = {};
  let titre = '';
  if (type === 'courbe') { titre = lecture.titre ?? ''; if (lecture.vendus != null) v.vendus = lecture.vendus; }
  if (type === 'detail') {
    titre = lecture.titre ?? '';
    const prix = (lecture.annonces ?? []).filter(a => a.prix);
    if (S.etat.mode === 'lots') { for (const a of prix) if (a.lot) v['x' + a.lot] = a.prix; }
    else [...prix].sort((a, b) => a.prix - b.prix).slice(0, NB_PRIX).forEach((a, i) => { v['p' + i] = a.prix; });
  }
  const devine = titre ? trouver(titre, candidatsSaisie(S.etat.mode), { confianceMin: 0.5 })?.candidat : null;
  return { nom: devine?.nom ?? '', valeurs: v };
}

function ouvrirSaisie(pre = {}) { S.saisie = { nom: pre.nom ?? '', valeurs: pre.valeurs ?? {}, erreur: null }; }

// Auto-complétion maison : la liste native (datalist) ne s'affiche pas dans la fenêtre flottante.
// Correspondance sur le début des mots, sans accents (« brul » → Alliance Brûlâme). Flèches + Entrée, ou clic.
function suggestions(texte, mode, max = 8) {
  const q = normaliser(texte);
  if (q.length < 2) return [];
  const mots = q.split(' ');
  const vus = new Set(), res = [];
  for (const c of candidatsSaisie(mode)) {
    const n = normaliser(c.nom);
    if (vus.has(n)) continue;
    const ns = n.split(' ');
    if (!mots.every(m => ns.some(w => w.startsWith(m)))) continue;
    vus.add(n);
    // nom exact d'abord (l'Or ne doit pas être noyé sous les Oreille), puis début du nom, puis plus haut niveau
    res.push({ ...c, rang: (n === q ? 0 : n.startsWith(q) ? 1 : 2) * 1000 - c.niveau });
  }
  return res.sort((a, b) => a.rang - b.rang || a.nom.localeCompare(b.nom, 'fr')).slice(0, max);
}

function brancherAutocompletion(input, liste, mode, onChoix, onEntreeVide = enregistrerSaisie) {
  let items = [], actif = -1;
  const afficher = () => {
    if (!items.length) { liste.classList.add('hidden'); return; }
    liste.innerHTML = items.map((c, i) => `<div class="ac-item${i === actif ? ' on' : ''}" data-i="${i}">${esc(c.nom)} <span class="muted small">${esc(c.info)}</span></div>`).join('');
    liste.classList.remove('hidden');
    liste.querySelectorAll('.ac-item').forEach(el => el.onmousedown = e => { e.preventDefault(); choisir(+el.dataset.i); });
  };
  const choisir = i => { const c = items[i]; if (!c) return; input.value = c.nom; items = []; afficher(); onChoix(c.nom); };
  input.oninput = () => { items = suggestions(input.value, mode); actif = items.length ? 0 : -1; afficher(); if (S.saisie) S.saisie.nom = input.value; };
  input.onkeydown = e => {
    if (e.key === 'ArrowDown' && items.length) { actif = (actif + 1) % items.length; afficher(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && items.length) { actif = (actif - 1 + items.length) % items.length; afficher(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items.length) choisir(actif); else onEntreeVide?.(); }
    else if (e.key === 'Escape') { items = []; afficher(); }
  };
  input.onblur = () => { items = []; afficher(); };
}

function renderSaisie() {
  const zone = $('#saisie');
  if (!zone) return;
  if (!S.saisie || !S.catalogue) { zone.innerHTML = ''; return; }
  const mode = S.etat.mode, sz = S.saisie;
  zone.innerHTML = `<div class="lect saisie"><div class="row"><h3>Saisie manuelle · ${esc(Cap.MODES[mode].libelle)}</h3><div class="spacer"></div>
      <button id="saisie-fermer" class="link small">fermer</button></div>
    <div class="ac"><input id="saisie-nom" placeholder="${mode === 'lots' ? 'Nom de la ressource' : mode === 'liste' ? "Nom de l'équipement ou de la ressource" : "Nom de l'équipement"}" value="${esc(sz.nom)}" autocomplete="off" spellcheck="false">
      <div id="ac-liste" class="ac-liste hidden"></div></div>
    ${mode === 'annonces'
      ? lignesEdition([0, 1, 2].map(i => [`${i + 1}.`, `data-saisie="p${i}"`, sz.valeurs['p' + i] ?? null]))
      : lignesEdition(CHAMPS_SAISIE[mode].map(([k, l]) => [l, `data-saisie="${k}"`, sz.valeurs[k] ?? null]))}
    ${sz.erreur ? `<p class="small bad">${esc(sz.erreur)}</p>` : ''}
    <div class="row"><button id="saisie-ok" class="primary small">Enregistrer</button>
      ${mode === 'lots' ? '<button id="saisie-indispo" class="secondary small" title="Aucun lot de cette ressource en vente : marquée introuvable (rouge), ses crafts ne sont plus proposés">Aucun lot disponible</button>'
        : mode === 'annonces' ? '<button id="saisie-indispo" class="secondary small" title="Aucun exemplaire en vente : le prix de vente visé sera le prix moyen">Aucun équipement en vente</button>' : ''}</div></div>`;
  $('#saisie-fermer').onclick = () => { S.saisie = null; renderSaisie(); };
  $('#saisie-ok').onclick = enregistrerSaisie;
  const ind = $('#saisie-indispo');
  if (ind) ind.onclick = () => {
    sz.nom = $('#saisie-nom').value;
    const o = objetSaisi(sz.nom, mode);
    if (!o) { sz.erreur = `« ${sz.nom} » introuvable dans le catalogue : choisis un nom dans la liste.`; renderSaisie(); return; }
    marquerIndispo(o);
  };
  brancherAutocompletion($('#saisie-nom'), $('#ac-liste'), mode, nom => { sz.nom = nom; root.querySelector('#saisie [data-saisie]')?.focus(); });
  $$('#saisie [data-saisie]').forEach(el => el.addEventListener('valeur', () => { sz.valeurs[el.dataset.saisie] = el.value; }));
  brancherMilliers();
  $$('#saisie [data-saisie]').forEach(el => el.onkeydown = e => { if (e.key === 'Enter') enregistrerSaisie(); });
  if (!sz.nom) $('#saisie-nom').focus();
}

function enregistrerSaisie() {
  const sz = S.saisie, mode = S.etat.mode;
  sz.nom = $('#saisie-nom').value;
  $$('#saisie [data-saisie]').forEach(el => { sz.valeurs[el.dataset.saisie] = el.value; });
  const o = objetSaisi(sz.nom, mode);
  const erreur = m => { sz.erreur = m; renderSaisie(); };
  if (!o) return erreur(`« ${sz.nom} » introuvable dans le catalogue : choisis un nom dans la liste.`);
  const v = sz.valeurs, n = k => nombreSaisi(v[k] ?? '');
  let L;
  if (mode === 'courbe') {
    if (n('vendus') == null) return erreur('Indique le nombre de ventes sur 30 jours.');
    L = { type: 'courbe', identifie: { objet: o, vendus: n('vendus'), trenteJours: true } };
  } else if (mode === 'annonces') {
    const prix = [0, 1, 2].map(i => n('p' + i)).filter(Boolean);
    if (!prix.length) return erreur('Indique au moins un prix.');
    L = { type: 'detail', identifie: { objet: o, annonces: prix.map(p => ({ lot: 1, prix: p, sur: true })) } };
  } else if (mode === 'lots') {
    const annonces = [1, 10, 100, 1000].map(t => ({ lot: t, prix: n('x' + t), sur: true })).filter(a => a.prix);
    if (!annonces.length) return erreur('Indique au moins un prix de lot.');
    L = { type: 'detail', identifie: { objet: o, annonces } };
  } else {
    if (n('prixMoyen') == null) return erreur('Indique le prix moyen.');
    L = { type: 'liste', identifie: [{ ...o, prixMoyen: n('prixMoyen') }] };
  }
  Object.assign(L, { avant: exporter(S.base), date: Date.now(), edition: false, manuel: true });
  L.messages = enregistrer(L);
  L.enregistre = L.messages.length > 0;
  S.derniere = L; S.saisie = null; S.diagSeul = false;
  statut(L.enregistre ? `Saisi : ${L.messages.join(' · ')}` : 'Rien à enregistrer.');
  renderTout();
}

// Aucun lot en vente pour une ressource : donnée rouge, ses crafts ne sont plus craftables.
// Aucun exemplaire en vente pour un équipement : prix relevé à jour, sans annonce (prix visé = prix moyen).
function marquerIndispo(o, avant = exporter(S.base)) {
  if (S.derniere?.avant === avant) S.base = importer(avant); // remplace ce que la lecture avait enregistré
  const res = o.genre === 'ressource';
  if (res) majIndispo(S.base, o.id); else majAucuneAnnonce(S.base, o.id);
  sauverBase();
  const msg = res ? `${o.nom} : aucun lot en vente` : `${o.nom} : aucun exemplaire en vente`;
  S.derniere = { type: 'detail', identifie: { objet: o, annonces: [] }, indispo: true, avant, date: Date.now(), edition: false, enregistre: true, messages: [msg] };
  S.saisie = null; S.diagSeul = false;
  statut(res ? `${msg}, marquée introuvable.` : `${msg}.`);
  renderTout();
}

// Diagnostic : ce que l'outil a réellement regardé et lu (ouvert d'office si la lecture a échoué)
function diagHtml(ouvert) {
  const d = Cap.diagnostic();
  if (!d) return '';
  return `<details class="more"${ouvert ? ' open' : ''}><summary>diagnostic : ce qui a été lu</summary>
    <p class="muted small">Image capturée ${d.taille} · zone lue ${d.zone}</p>
    <img src="${d.apercu}" alt="zone lue" style="width:100%;border-radius:6px;border:1px solid var(--line)">
    <pre class="brut">${esc(d.texte || '(aucun texte)')}</pre>
    <div class="row"><button id="diag-dl" class="secondary small">Télécharger la capture</button>
      <span class="muted small">à m'envoyer si la lecture est fausse</span></div></details>`;
}
function brancherDiag() {
  const b = $('#diag-dl'); if (!b) return;
  b.onclick = () => { const d = Cap.diagnostic(); if (!d) return; const a = root.createElement('a'); a.href = d.image(); a.download = `capture-${Date.now()}.png`; root.body.appendChild(a); a.click(); a.remove(); };
}

// Enregistre une lecture (identifiée) dans la base ; retourne les messages
// Journal des scans (sert à mesurer la durée réelle d'un scan, par type)
function noterScan(L) {
  const k = L.type === 'courbe' ? 'volume' : L.type === 'detail' ? (L.identifie.objet?.genre === 'item' ? 'prixItem' : 'ressource') : null;
  if (!k || L.manuel) return;
  S.etat.journal = [...(S.etat.journal ?? []), { k, t: Date.now() }].slice(-60);
  sauverEtat();
}

function enregistrer(L) {
  const res = appliquer(S.base, L.type, L.type === 'liste' ? L.identifie.filter(x => !x.inconnu && !x.retire) : L.identifie, L.date);
  sauverBase();
  return res.enregistres;
}

// Retire une ligne d'une lecture de liste : la base est recalculée sans elle (depuis l'état d'avant la lecture)
function retirerLigne(i) {
  const L = S.derniere, x = L.identifie[i];
  if (!x) return;
  if (L.edition) L.identifie.forEach((y, k) => { const el = $(`#lecture input[data-champ="prixMoyen"][data-i="${k}"]`); if (el) y.prixMoyen = nombreSaisi(el.value); });
  x.retire = true;
  S.base = importer(L.avant);
  L.messages = enregistrer(L);
  L.enregistre = L.messages.length > 0;
  statut(`« ${x.nom} » retiré de cette lecture.`);
  renderTout();
}

function validerEdition() {
  const L = S.derniere, r = L.identifie;
  const val = (champ, i) => nombreSaisi($(`#lecture input[data-champ="${champ}"]${i != null ? `[data-i="${i}"]` : ''}`)?.value ?? '');
  if (L.type === 'liste') r.forEach((x, i) => { if (!x.inconnu && !x.retire) x.prixMoyen = val('prixMoyen', i); });
  else if (L.type === 'courbe') { r.vendus = val('vendus'); r.trenteJours = true; }
  else if (r.objet.genre === 'ressource') r.annonces = [[1, 'x1'], [10, 'x10'], [100, 'x100'], [1000, 'x1000']].map(([lot, c]) => ({ lot, prix: val(c), sur: true })).filter(a => a.prix);
  else r.annonces = $$('#lecture input[data-champ="prix"]').map(el => ({ lot: 1, prix: nombreSaisi(el.value), sur: true })).filter(a => a.prix);
  S.base = importer(L.avant); // on repart de la base d'avant la lecture
  L.messages = enregistrer(L);
  L.enregistre = L.messages.length > 0; L.alerte = null; L.edition = false;
  statut(L.enregistre ? `Corrigé : ${L.messages.join(' · ')}` : 'Rien à enregistrer.');
  renderTout();
}

// Message éphémère (fin de catégorie, fin d'HDV)
function toast(msg) {
  const el = root.createElement('div');
  el.className = 'toast'; el.textContent = msg;
  root.body.appendChild(el);
  setTimeout(() => el.classList.add('sortie'), 1800);
  setTimeout(() => el.remove(), 2400);
}

// Confirmation dans la page elle-même : confirm() du navigateur s'ouvre sur la fenêtre principale, cachée
// derrière le jeu quand l'outil est en fenêtre flottante, et bloque tout en attendant une réponse invisible.
function confirmer(msg, { ok = 'Confirmer', annuler = 'Annuler' } = {}) {
  return new Promise(resolve => {
    const fond = root.createElement('div');
    fond.className = 'confirm-fond';
    fond.innerHTML = `<div class="confirm-boite" role="dialog" aria-modal="true"><p></p><div class="row"><div class="spacer"></div><button class="secondary small" data-r="0">${annuler}</button><button class="primary small" data-r="1">${ok}</button></div></div>`;
    fond.querySelector('p').textContent = msg;
    const fin = r => { fond.remove(); root.removeEventListener('keydown', clavier, true); resolve(r); };
    const clavier = e => { if (e.key === 'Escape') { e.preventDefault(); fin(false); } else if (e.key === 'Enter') { e.preventDefault(); fin(true); } };
    fond.onclick = e => { if (e.target === fond) fin(false); const b = e.target.closest('[data-r]'); if (b) fin(b.dataset.r === '1'); };
    root.addEventListener('keydown', clavier, true);
    root.body.appendChild(fond);
    fond.querySelector('[data-r="1"]').focus();
  });
}

function statut(msg) { const el = $('#scan-status'); if (el) el.textContent = msg; }

// ---------- résultats ----------
// ---------- base et réglages ----------
// prix moyens (liste HDV) : seulement pour initialiser la base, activable dans les réglages
function remplirModes() {
  if (S.etat.mode === 'liste' && !S.etat.reglages?.modeListe) S.etat.mode = 'annonces';
  $('#mode').innerHTML = Object.entries(Cap.MODES).filter(([k]) => k !== 'ventes' && (k !== 'liste' || S.etat.reglages?.modeListe)).map(([k, m]) => `<option value="${k}">${m.libelle}</option>`).join('');
  $('#mode').value = S.etat.mode;
}

// seuil stocké en mark-up (%) → valeur affichée dans le ratio choisi (%)
const seuilAffiche = v => { const r = versRatio(Number(v) / 100); return r == null ? v : +(r * 100).toFixed(1); };

function renderBase(cat, p) {
  const items = Object.values(S.base.items), res = Object.values(S.base.ressources);
  $('#base-stats').innerHTML = `<div class="kpis">
    <div class="kpi"><div class="v">${items.filter(i => i.volume).length}</div><div class="l">volumes</div></div>
    <div class="kpi"><div class="v">${items.filter(i => i.prix).length}</div><div class="l">annonces d'équipements</div></div>
    <div class="kpi"><div class="v">${res.filter(r => r.lots).length}</div><div class="l">lots de ressources</div></div>
  </div><p class="muted small">Catalogue DofusDB du ${cat.genereLe} · ${itemsFocus(cat, p).length} équipements dans le focus. La base est conservée dans ce navigateur : exporte-la de temps en temps.</p>`;

  const r = S.etat.reglages;
  $('#reglages').innerHTML = `
    <span>Volume minimum (ventes / 30 j)</span><input class="num" data-reg="volumeMin" value="${r.volumeMin}">
    <span title="Mark-up : marge / coûts (craft + FM). Taux de marge : marge / prix de vente net de taxe.">Ratio de marge affiché</span><select data-reg="ratio"><option value="markup"${modeRatio() === 'markup' ? ' selected' : ''}>mark-up (marge / coûts)</option><option value="taux"${modeRatio() === 'taux' ? ' selected' : ''}>taux de marge (marge / prix)</option></select>
    <span>${nomRatio(true)} cible (%)</span><input class="num" data-reg="margeMin" data-ratio value="${seuilAffiche(r.margeMin)}">
    <span>${nomRatio(true)} acceptable (%)</span><input class="num" data-reg="margeAcceptable" data-ratio value="${seuilAffiche(r.margeAcceptable)}">
    <span>Prix de vente visé</span><select data-reg="modePrixVente"><option value="min" ${r.modePrixVente === 'min' ? 'selected' : ''}>annonce la moins chère</option><option value="moy3" ${r.modePrixVente === 'moy3' ? 'selected' : ''}>moyenne des 3 moins chères</option></select>
    <span>Effort par craft (k kamas)</span><input class="num" data-reg="effort" value="${r.effort}">
    <span title="Kamas que tu avais avant ta première mise en vente (en millions). Bilan, trésorerie : fortune = capital de départ + trésorerie + annonces en ligne.">Capital de départ (M kamas)</span><input class="num" data-reg="capitalDepart" value="${r.capitalDepart ?? 157}">
    <span>Plan de scan : part pour le craft (%)</span><input class="num" data-reg="partCraft" value="${r.partCraft}">
    <span>Plan de scan : part pour la veille (%), le reste en entretien</span><input class="num" data-reg="partVeille" value="${r.partVeille ?? 10}">
    <span>Lots : nombre crédible d'une même taille au prix affiché</span><input class="num" data-reg="lotsCredibles" value="${r.lotsCredibles}">
    <span>Lots : hausse par lot acheté, scénario pessimiste (%)</span><input class="num" data-reg="hausseParLot" value="${r.hausseParLot}">
    <span>Lots : plafond de la hausse (× prix affiché)</span><input class="num" data-reg="plafondHausse" value="${r.plafondHausse}">
    <span>Coût retenu : part de l'écart vers le pessimiste (%)</span><input class="num" data-reg="partPessimiste" value="${r.partPessimiste}">
    <span title="Lecture de la liste HDV (colonne prix moyen) : sert à initialiser la base">Proposer « Prix moyens » dans Je scanne</span><input type="checkbox" data-reg="modeListe"${r.modeListe ? ' checked' : ''}>`;
  $$('#reglages [data-reg]').forEach(el => el.onchange = () => {
    // seuils saisis dans le ratio affiché, stockés en mark-up (en %)
    S.etat.reglages[el.dataset.reg] = el.type === 'checkbox' ? el.checked
      : el.hasAttribute('data-ratio') ? +(depuisRatio(Number(String(el.value).replace(',', '.')) / 100) * 100).toFixed(2) : el.value;
    if (el.dataset.reg === 'ratio') renderBase(S.catalogue, params());
    if (el.dataset.reg === 'modeListe') { if (!el.checked && S.etat.mode === 'liste') S.etat.mode = 'annonces'; remplirModes(); }
    sauverEtat(); renderTout();
  });
}

// Contexte passé aux vues (vue-plan.js, vue-donnees.js)
const ctx = {
  S, $: s => $(s), $$: s => $$(s), params, sauverBase, sauverEtat, renderTout: () => renderTout(), toast,
  esc, fmt, fmtK, pct, rpct, versRatio, nomRatio, age, nombreSaisi, normaliser, fmtSaisie, champsPrix,
  versionBase: () => S.versionBase, autocompletion: (i, l, m, f) => brancherAutocompletion(i, l, m, f, null),
  confirmer: (m, o) => confirmer(m, o),
  boutonCopier: (n, t) => boutonCopier(n, t), brancherCopier: s => brancherCopier(s), choisirMode: m => choisirMode(m),
  genererListeAchat: () => genererListeAchat(ctx),
  // capture pour l'onglet Ventes (relevé « Mes ventes »)
  capture: { enCours: () => Cap.enCours(), basculer: () => basculerCapture(), zone: () => ouvrirZones('ventes'), lireVentes },
};

// Lit l'écran « Mes ventes » : { lignes: [{ id, nom, prix }], total } ou null si rien de lisible
async function lireVentes() {
  try {
    const brut = await Cap.scanner(S.etat.zones, 'ventes', m => m.status && statut(`Lecture : ${m.status}…`));
    if (!brut.utile) { toast('Rien de lisible : vérifie que l\'onglet Vente de l\'HDV est affiché, et la zone.'); return null; }
    return identifier('ventes', brut.lecture, S.catalogue);
  } catch (e) { toast('Erreur de lecture : ' + e.message); return null; }
}

function renderTout() {
  renderTout_();
  brancherMilliers();
}
function renderTout_() {
  renderVue();
  renderCapture();
  renderLecture();
  if (!S.catalogue) return;
  const p = params();
  if (S.etat.vue === 'scan') renderPlanScan(ctx);
  else if (S.etat.vue === 'donnees') renderDonnees(ctx);
  else if (S.etat.vue === 'resultats') renderCraft(ctx);
  else if (S.etat.vue === 'achats') renderAchats(ctx);
  else if (S.etat.vue === 'ventes') renderVentes(ctx);
  else if (S.etat.vue === 'bilan') renderBilan(ctx);
  else renderBase(S.catalogue, p);
}

// ---------- capture et scan ----------
async function basculerCapture() {
  if (Cap.enCours()) { Cap.arreter(); renderCapture(); return; }
  try {
    const { width, height } = await Cap.demarrer(() => { renderCapture(); statut('Capture terminée.'); });
    statut(`Capture de la fenêtre du jeu (${width} × ${height}). Ouvre un écran HDV puis « Scanner ».`);
    Cap.prechauffer(m => m.status && m.progress != null && m.progress < 1 && statut(`Préparation de la lecture : ${m.status} ${Math.round(m.progress * 100)} %`));
  } catch (e) { statut('Capture annulée.'); }
  renderCapture();
}

async function scanner() {
  const b = $('#scan'); b.classList.add('busy'); b.disabled = true;
  const mode = S.etat.mode;
  S.diagSeul = false;
  S.saisie = null;
  try {
    const brut = await Cap.scanner(S.etat.zones, mode, m => m.status && statut(`Lecture : ${m.status}…`));
    if (!brut.utile) {
      S.derniere = null;
      statut(`Lecture impossible (${Cap.MODES[mode].libelle}). Saisis le nom et la valeur ci-dessous, ou vérifie la zone dans le diagnostic.`);
      S.diagSeul = true;
      ouvrirSaisie(preremplir(brut.type, brut.lecture));
    } else {
      const L = { type: brut.type, identifie: identifier(brut.type, brut.lecture, S.catalogue), avant: exporter(S.base), date: Date.now(), edition: false };
      const o = L.identifie.objet;
      if (L.type !== 'liste' && !o) L.alerte = 'Objet non reconnu : rien n\'a été enregistré.';
      else if (L.type === 'courbe' && !L.identifie.trenteJours) L.alerte = 'Onglet 30 jours non détecté : rien n\'a été enregistré. Passe sur l\'onglet 30 jours et relance, ou corrige à la main.';
      else {
        if (mode === 'lots' && o?.genre === 'item') L.alerte = 'Mode « Prix ressource » mais l\'objet est un équipement : enregistré comme prix d\'équipement.';
        if (mode === 'annonces' && o?.genre === 'ressource' && !o.unite) L.alerte = 'Mode « Prix équipement » mais l\'objet est une ressource : enregistré comme prix de ressource.';
        if (L.identifie.ordre) L.alerte = [L.alerte, `Prix non croissants : vérifie la ligne ${L.identifie.ordre.join(', ')} (l'HDV range les annonces du moins cher au plus cher).`].filter(Boolean).join(' ');
        L.messages = enregistrer(L);
        L.enregistre = L.messages.length > 0;
      }
      S.derniere = L;
      if (L.enregistre) noterScan(L);
      if (!L.enregistre && !o && L.type !== 'liste') ouvrirSaisie(preremplir(L.type, brut.lecture));
      statut(L.enregistre ? '' : 'Lecture non enregistrée.');
    }
  } catch (e) { statut('Erreur de lecture : ' + e.message); }
  b.classList.remove('busy'); b.disabled = !Cap.enCours();
  renderTout();
}

// ---------- zones ----------
// Une seule zone à encadrer : celle du mode choisi dans « Je scanne » (annonces et lots partagent le panneau détail).
const ZONES = {
  liste: ['Liste HDV', 'Encadre la liste des objets (colonnes Nom, Niveau, Prix moyen).'],
  detail: ['Panneau détail', 'Encadre le panneau de gauche qui s\'ouvre quand tu cliques un objet (nom, prix moyen, lots ou annonces). Prends toute sa hauteur, annonces comprises.'],
  courbe: ['Cours du marché', 'Encadre la fenêtre « Cours du marché » (titre, onglets, nombre d\'articles vendus).'],
  ventes: ['Mes ventes', 'Encadre la liste de tes annonces (onglet Vente de l\'HDV), en-tête et pied « lots en vente » compris.'],
  // deux zones par mode de scan de prix / volume, réglées une fois
  'annonces.nom': ['Prix équipement · nom', 'Encadre le nom de l\'équipement et la ligne « Niv. 200 » en dessous, dans le panneau détail.'],
  'annonces.valeur': ['Prix équipement · lots et prix', 'Encadre les colonnes Lot et Prix des annonces : du bord gauche du lot jusqu\'au bord droit du prix, avant le symbole kama, sur toute la hauteur que la liste peut prendre.'],
  'lots.nom': ['Prix ressource · nom', 'Encadre le nom de la ressource et la ligne « Niv. » en dessous, dans le panneau détail.'],
  'lots.valeur': ['Prix ressource · lots et prix', 'Encadre les colonnes Lot et Prix des lots (x1, x10, x100, x1000) : du bord gauche du lot jusqu\'au bord droit du prix, avant le symbole kama.'],
  'courbe.nom': ['Volume équipement · nom', 'Encadre le nom de l\'équipement dans la fenêtre « Cours du marché ».'],
  'courbe.valeur': ['Volume équipement · volume', 'Encadre les onglets (24 heures, 7 jours, 30 jours) et le nombre d\'articles vendus.'],
};
// Zones du mode choisi : nom puis valeur pour les prix et le volume, une seule pour les autres écrans
const zonesDuMode = mode => ['annonces', 'lots', 'courbe'].includes(mode) ? [`${mode}.nom`, `${mode}.valeur`] : [Cap.MODES[mode].zone];
function ouvrirZones(cle = zonesDuMode(S.etat.mode)) {
  const suite = Array.isArray(cle) ? cle.slice(1) : [];
  if (Array.isArray(cle)) cle = cle[0];
  let frame;
  try { frame = Cap.image().canvas; } catch (e) { statut(e.message); toast(e.message); return; }
  const [titre, aide] = ZONES[cle];
  let zone = S.etat.zones[cle] ?? null, drag = null;
  const etape = suite.length || cle.endsWith('.valeur') ? ` (${cle.endsWith('.nom') ? '1' : '2'}/2)` : '';
  const modal = $('#zones-modal'), cv = $('#zones-canvas'), ctx = cv.getContext('2d');
  cv.width = frame.width; cv.height = frame.height;
  const dessiner = () => {
    ctx.drawImage(frame, 0, 0);
    ctx.lineWidth = Math.max(3, frame.width / 500);
    ctx.strokeStyle = '#f0b84a';
    if (drag) ctx.strokeRect(drag.x0, drag.y0, drag.x1 - drag.x0, drag.y1 - drag.y0);
    else if (zone) ctx.strokeRect(zone.x * cv.width, zone.y * cv.height, zone.w * cv.width, zone.h * cv.height);
    $('#zones-title').textContent = `Zone${etape} : ${titre}`;
    $('#zones-help').textContent = `${aide} Glisse pour dessiner.${zone ? ' La zone actuelle est en jaune.' : ''}`;
  };
  const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
  cv.onmousedown = e => { const p = pos(e); drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y }; };
  cv.onmousemove = e => { if (!drag) return; const p = pos(e); drag.x1 = p.x; drag.y1 = p.y; dessiner(); };
  cv.onmouseup = () => {
    if (!drag) return;
    const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1), w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
    drag = null;
    if (w > 20 && h > 20) {
      S.etat.zones = { ...S.etat.zones, [cle]: { x: x / cv.width, y: y / cv.height, w: w / cv.width, h: h / cv.height } };
      sauverEtat(); fermer(); statut(`Zone « ${titre} » enregistrée.`);
      if (suite.length) setTimeout(() => ouvrirZones(suite), 0);
      return;
    }
    dessiner();
  };
  const fermer = () => modal.classList.add('hidden');
  $('#zones-cancel').onclick = fermer;
  // zone déjà réglée : on la garde telle quelle et on passe à la suivante (ex. ne refaire que la zone valeur)
  const garder = $('#zones-garder');
  garder.classList.toggle('hidden', !zone);
  garder.textContent = suite.length ? 'Garder et passer à la suivante' : 'Garder cette zone';
  garder.onclick = () => { fermer(); if (suite.length) setTimeout(() => ouvrirZones(suite), 0); };
  // par défaut : zone d'origine ; pour les zones nom / valeur, on les retire (retour à la lecture du panneau entier)
  $('#zones-default').onclick = () => {
    const z = { ...S.etat.zones };
    if (ZONES_DEFAUT[cle]) z[cle] = ZONES_DEFAUT[cle]; else { const m = cle.split('.')[0]; delete z[`${m}.nom`]; delete z[`${m}.valeur`]; }
    S.etat.zones = z; sauverEtat(); fermer();
    statut(ZONES_DEFAUT[cle] ? `Zone « ${titre} » remise par défaut.` : `Zones nom et valeur retirées : lecture du panneau entier.`);
  };
  modal.classList.remove('hidden');
  dessiner();
}

// ---------- événements ----------
function brancher() {
  $$('#view-switch button').forEach(b => b.onclick = () => { S.etat.vue = b.dataset.view; sauverEtat(); renderTout(); });
  // ⚙ ouvre / ferme les réglages (vue « base »), Retour ramène à l'onglet précédent
  $('#settings-btn').onclick = () => {
    if (S.etat.vue === 'base') S.etat.vue = S.etat.vueAvantReglages ?? 'scan';
    else { S.etat.vueAvantReglages = S.etat.vue; S.etat.vue = 'base'; }
    sauverEtat(); renderTout();
  };
  $('#settings-back').onclick = () => { S.etat.vue = S.etat.vueAvantReglages ?? 'scan'; sauverEtat(); renderTout(); };
  $('#cap-start').onclick = basculerCapture;
  $('#scan').onclick = scanner;
  remplirModes();
  $('#mode').onchange = e => { S.etat.mode = e.target.value; sauverEtat(); renderSaisie(); };
  $('#saisir').onclick = () => { ouvrirSaisie(); renderSaisie(); };
  $('#zones-btn').onclick = () => ouvrirZones();
  // Sauvegarde complète : la base (prix, ventes, bilan) et l'état de l'appli (réglages, zones de capture, plan de
  // craft, liste d'achat, plan de scan). L'import accepte aussi les anciens fichiers qui ne contenaient que la base.
  $('#base-export').onclick = () => {
    const a = document.createElement('a');
    const tout = { sauvegarde: 'dofus-craft-picker', version: 1, date: Date.now(), base: JSON.parse(exporter(S.base)), etat: S.etat };
    a.href = URL.createObjectURL(new Blob([JSON.stringify(tout)], { type: 'application/json' }));
    a.download = `craft-dofus-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  };
  $('#base-import').onclick = () => $('#base-file').click();
  $('#base-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const txt = await f.text(), j = JSON.parse(txt);
      if (j.sauvegarde === 'dofus-craft-picker') {
        if (!(await confirmer('Remplacer toutes les données de cet ordinateur (prix, ventes, réglages, zones, plans) par celles de la sauvegarde ?', { ok: 'Remplacer' }))) return;
        S.base = importer(JSON.stringify(j.base)); sauverBase();
        S.etat = { ...j.etat, reglages: { ...REGLAGES_DEFAUT, ...(j.etat?.reglages ?? {}) } }; sauverEtat();
        statut('Sauvegarde importée : prix, ventes, réglages, zones et plans restaurés.');
      } else { S.base = importer(txt); sauverBase(); statut('Base de prix importée (ancien format : réglages et zones inchangés).'); }
      renderTout();
    } catch (err) { alert(err.message); } finally { e.target.value = ''; }
  };
  $('#base-reset').onclick = async () => { if (await confirmer('Vider toute la base de prix ? (export conseillé avant)')) { S.base = creerBase(); sauverBase(); renderTout(); } };
}

// ---------- fenêtre flottante (Document Picture-in-Picture, Chrome / Edge) ----------
const pipBtn = document.querySelector('#pip');
// Icônes : fenêtre avec une petite fenêtre détachée (ouvrir) / flèche vers la fenêtre principale (ramener)
const ICONE_PIP = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="8" y="8" width="5" height="4" rx=".8" fill="currentColor"/></svg>';
const ICONE_RAMENER = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M11.5 5.5 6.5 10.5M6.5 6.5v4h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const iconePip = flottant => {
  pipBtn.innerHTML = flottant ? ICONE_RAMENER : ICONE_PIP;
  pipBtn.title = flottant ? 'Ramener l\'outil dans la page' : 'Fenêtre flottante : l\'outil reste au-dessus du jeu (Chrome, Edge)';
  pipBtn.classList.toggle('on', flottant);
};
iconePip(false);
if ('documentPictureInPicture' in window) pipBtn.classList.remove('hidden');
pipBtn.onclick = async () => {
  if (root !== document) { window.documentPictureInPicture.window?.close(); return; }
  let pip;
  try { pip = await window.documentPictureInPicture.requestWindow({ width: 440, height: 820 }); }
  catch (e) { alert('Fenêtre flottante indisponible : ' + e.message); return; }
  for (const ss of document.styleSheets) {
    try { const st = pip.document.createElement('style'); st.textContent = [...ss.cssRules].map(r => r.cssText).join('\n'); pip.document.head.appendChild(st); }
    catch { const link = pip.document.createElement('link'); link.rel = 'stylesheet'; link.href = ss.href; pip.document.head.appendChild(link); }
  }
  pip.document.title = 'Craft Dofus';
  const parts = ['header.top', 'main', '#zones-modal'].map(s => document.querySelector(s));
  const ph = document.createElement('div');
  ph.className = 'card pip-placeholder';
  ph.innerHTML = '<p>L\'outil est ouvert dans la fenêtre flottante.</p><p class="muted small">Ferme-la pour le ramener ici.</p>';
  document.body.insertBefore(ph, document.querySelector('footer'));
  parts.forEach(el => pip.document.body.appendChild(el));
  root = pip.document;
  iconePip(true);
  renderTout();
  pip.addEventListener('pagehide', () => {
    parts.forEach(el => document.body.insertBefore(el, ph));
    ph.remove();
    root = document;
    iconePip(false);
    renderTout();
  });
};

// ---------- nouvelle version en ligne ----------
// GitHub Pages laisse le navigateur garder la page 10 min : on compare la version chargée
// (suffixe ?v= posé au déploiement) à celle en ligne, et on propose de recharger.
const versionChargee = new URL(import.meta.url).searchParams.get('v');
async function verifierVersion() {
  if (!versionChargee) return; // en local : pas de suffixe, pas de vérification
  try {
    const html = await (await fetch(`index.html?nocache=${Date.now()}`, { cache: 'no-store' })).text();
    const enLigne = html.match(/ui\.js\?v=([a-f0-9]+)/)?.[1];
    if (enLigne && enLigne !== versionChargee) {
      // bandeau sur la page et, si elle est ouverte, dans la fenêtre flottante
      for (const doc of [document, window.documentPictureInPicture?.window?.document].filter(Boolean)) {
        if (doc.querySelector('#maj')) continue;
        const b = doc.createElement('div');
        b.id = 'maj'; b.className = 'maj';
        b.innerHTML = 'Nouvelle version disponible <button class="primary small">Recharger</button>';
        b.querySelector('button').onclick = () => { window.documentPictureInPicture?.window?.close(); location.reload(); };
        doc.body.prepend(b);
      }
    }
  } catch {}
}
verifierVersion();
setInterval(verifierVersion, 5 * 60 * 1000);

// ---------- démarrage ----------
window.__craft = { S, renderTout, verifierVersion }; // accès pour les tests automatisés
brancher();
renderTout();
fetch('data/catalogue.json').then(r => r.json()).then(c => {
  S.catalogue = lierSousRecettes(c);
  if (S.base.enVente) { migrerVentes(S.base, id => coutEstime(c, S.base, params(), id)); sauverBase(); } // ancien format « en vente »
  renderTout();
})
  .catch(() => statut('Catalogue introuvable (data/catalogue.json).'));
