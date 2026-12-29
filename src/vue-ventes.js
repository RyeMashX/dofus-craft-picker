// Onglet Ventes : une ligne par exemplaire en vente (draft ou validé), prix et coûts modifiables, marge calculée.
// Relevé OCR de l'onglet « Vente » de l'HDV directement depuis cet onglet :
// - item absent de la liste → ligne « validée » (prix lu, coût de craft estimé d'après la base) ;
// - même équipement au même prix → même annonce, rien à faire ;
// - même équipement à un autre prix → tu choisis : fusionner avec une ligne existante ou créer une ligne.
// « Vendu » sort la ligne de la liste : elle passe dans l'onglet Bilan.

import { supprimerChangement, historiquePrix, ecartPrix, actives, marge, rendement, majLigne, changerPrix, supprimerLigne, marquerVendu, importerCapture, fusionner, nouvelleLigne, trouverLigne, TAUX_CHANGEMENT } from './ventes.js';
import { coutEstime } from './craft-plan.js';
import { compareVente } from './fraicheur.js';
import { icone } from './vue-plan.js';

const jourIso = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const depuisIso = s => s ? new Date(`${s}T12:00:00`).getTime() : null;
const dateCourte = t => t ? new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : '–';
export { jourIso, depuisIso, dateCourte };

// Historique des prix d'une ligne (rien si le prix n'a jamais changé à l'HDV)
export function histPrix(ctx, l) {
  const h = historiquePrix(l);
  if (h.length < 2) return '';
  const e = ecartPrix(l);
  // chaque changement (k ≥ 1) peut être supprimé s'il a été saisi par erreur
  return `<div class="vt-hist"><span class="muted">prix</span>${h.map((x, k) => `<span class="${k === h.length - 1 ? 'pfin' : ''}${k ? ' chg' : ''}" title="${dateCourte(x.date)}">${ctx.fmtK(x.prix)}${k ? `<button class="chg-x" data-supchg="${l.uid}|${k - 1}" title="Supprimer ce changement de prix (et ses frais)" aria-label="Supprimer ce changement">×</button>` : ''}</span>`).join('<span class="muted">→</span>')}
    <span class="${e < 0 ? 'bad' : 'ok'}" title="Écart au prix initial">${e > 0 ? '+' : ''}${ctx.pct(e)}</span><span class="muted">· ${h.length - 1} changement${h.length > 2 ? 's' : ''}</span></div>`;
}

const CHAMPS = [['prix', 'Prix'], ['coutCraft', 'Craft'], ['frais', 'Mise en vente'], ['coutFm', 'FM']];

// Champ montant modifiable d'une ligne
const aideFrais = (ctx, l) => l.fraisManuel ? 'Saisi à la main. Vide le champ pour revenir à 2 % du prix.'
  : l.statut === 'draft' ? '2 % du prix, recalculé tant que la ligne est « Crafté ».'
  : `2 % du prix initial${l.changements?.length ? ` + 2 % du nouveau prix à chaque changement (${l.changements.map(c => ctx.fmt(c.prix)).join(', ')})` : ''}. Figé : utilise « Prix modifié » pour un changement de prix à l'HDV.`;
export const champ = (ctx, l, k, lib) => `<label class="vf"><span>${k === 'frais' && l.changements?.length ? `${lib} (+${l.changements.length})` : lib}</span><input class="num milliers${k === 'frais' && !l.fraisManuel && l.statut === 'draft' ? ' auto' : ''}" inputmode="numeric" data-uid="${l.uid}" data-champ="${k}" value="${ctx.fmtSaisie(l[k])}"${k === 'frais' ? ` title="${ctx.esc(aideFrais(ctx, l))}"` : k === 'prix' && l.statut === 'valide' ? ' title="Corrige le prix sans toucher aux frais. Pour un changement de prix à l\'HDV, utilise « Prix modifié »."' : ''}></label>`;
export function brancherChamps(ctx, sel) {
  const { S, $$ } = ctx;
  $$(`${sel} [data-supchg]`).forEach(b => b.onclick = async e => {
    e.stopPropagation();
    const [u, k] = b.dataset.supchg.split('|');
    const c = trouverLigne(S.base, u)?.changements?.[+k];
    if (!c || !(await ctx.confirmer(`Supprimer le changement de prix ${ctx.fmt(c.ancien)} → ${ctx.fmt(c.prix)} ? Ses frais (${ctx.fmt(c.frais)}) seront retirés.`, { ok: 'Supprimer' }))) return;
    supprimerChangement(S.base, u, +k); ctx.sauverBase(); ctx.renderTout();
  });
  $$(`${sel} input[data-champ]`).forEach(el => el.onchange = () => {
    majLigne(S.base, el.dataset.uid, el.dataset.champ, ctx.nombreSaisi(el.value));
    ctx.sauverBase(); ctx.renderTout();
  });
  $$(`${sel} input[data-date]`).forEach(el => el.onchange = () => {
    const t = depuisIso(el.value); if (!t) return;
    majLigne(S.base, el.dataset.uid, el.dataset.date, t);
    ctx.sauverBase(); ctx.renderTout();
  });
}

// Relevé OCR d'un écran « Mes ventes »
async function releverVentes(ctx) {
  const { S } = ctx;
  const identifie = await ctx.capture.lireVentes();
  if (!identifie) return;
  const p = ctx.params();
  const res = importerCapture(S.base, identifie, id => coutEstime(S.catalogue, S.base, p, id));
  ctx.sauverBase();
  const R = (S.releveVentes ??= { ajoutees: 0, connues: 0, ignorees: 0, aTrancher: [], captures: 0 });
  R.captures++; R.ajoutees += res.ajoutees.length; R.connues += res.connues; R.ignorees = Math.max(R.ignorees, res.ignorees);
  for (const a of res.aTrancher) if (!R.aTrancher.some(x => x.id === a.id && x.prix === a.prix)) R.aTrancher.push(a);
  R.total = identifie.total ?? R.total;
  ctx.toast(`${res.ajoutees.length} ajoutée${res.ajoutees.length > 1 ? 's' : ''}, ${res.connues} déjà connue${res.connues > 1 ? 's' : ''}${res.aTrancher.length ? `, ${res.aTrancher.length} à trancher` : ''}`);
  ctx.renderTout();
}

function carteReleve(ctx) {
  const { S, esc, fmt, fmtK } = ctx, R = S.releveVentes;
  if (!R) return '';
  const items = new Map(S.catalogue.items.map(i => [i.id, i]));
  const trancher = R.aTrancher.map((a, i) => {
    const ex = actives(S.base).filter(l => l.id === a.id);
    return `<div class="tr-l"><div class="cp-nom">${icone(items.get(a.id)?.iconId)} <span class="n">${esc(a.nom)}</span> <span class="muted small">lu à</span> <b>${fmt(a.prix)}</b></div>
      <div class="tr-choix">${ex.map(l => `<button class="secondary small" data-fus="${i}" data-uid="${l.uid}" title="${l.statut === 'valide' ? 'Tu as changé le prix de cette annonce : nouveau prix et + 2 % de frais' : 'Ligne « Crafté » : nouveau prix, frais recalculés à 2 %'}">Fusionner avec la ligne du ${dateCourte(l.dateMiseEnVente)} (${l.prix == null ? 'sans prix' : fmtK(l.prix)})</button>`).join('')}
        <button class="primary small" data-nouv="${i}">Nouvelle ligne</button><button class="link small" data-ign="${i}">ignorer</button></div></div>`;
  }).join('');
  return `<div class="lect"><div class="row"><h3>Relevé de mes ventes</h3><span class="muted small">${R.captures} capture${R.captures > 1 ? 's' : ''}</span><div class="spacer"></div><button id="rv-fin" class="link small">fermer</button></div>
    <p class="small"><b class="ok">${R.ajoutees}</b> ajoutées · ${R.connues} déjà connues${R.ignorees ? ` · ${R.ignorees} hors catalogue` : ''}${R.total ? ` · ${R.total} lots en vente au total à l'HDV` : ''}</p>
    ${R.aTrancher.length ? `<p class="small warn">Même équipement, prix différent : c'est une annonce déjà suivie (prix modifié) ou un exemplaire de plus ?</p>${trancher}` : ''}
    <p class="muted small">Fais défiler ta liste à l'HDV et scanne l'écran suivant : une annonce vue deux fois n'est comptée qu'une fois.</p></div>`;
}

export function renderVentes(ctx) {
  const { S, $, $$, esc, fmtK, pct } = ctx;
  if (!S.catalogue) return;
  const items = new Map(S.catalogue.items.map(i => [i.id, i]));
  const toutes = actives(S.base).filter(l => items.has(l.id));
  // filtres et tri (mémorisés)
  const F = (S.etat.ventesVue ??= { statut: 'tous', autre: 'tous', tri: 'nom', q: '' });
  const maintenant = Date.now(), jours = l => (maintenant - l.dateMiseEnVente) / 864e5;
  const AUTRES = { tous: () => true, sansPrix: l => l.prix == null, negative: l => (marge(l) ?? 0) < 0, j7: l => jours(l) > 7, j14: l => jours(l) > 14 };
  const nomDe = l => items.get(l.id).nom, q = ctx.normaliser(F.q ?? '');
  // ordre de l'onglet Vente du jeu (accents ignorés)
  const parNom = (a, b) => compareVente(nomDe(a), nomDe(b)) || a.dateMiseEnVente - b.dateMiseEnVente;
  const desc = f => (a, b) => (f(b) ?? -Infinity) - (f(a) ?? -Infinity) || parNom(a, b);
  const TRIS = {
    nom: parNom,
    ancien: (a, b) => a.dateMiseEnVente - b.dateMiseEnVente || parNom(a, b),
    recent: (a, b) => b.dateMiseEnVente - a.dateMiseEnVente || parNom(a, b),
    prix: desc(l => l.prix), marge: desc(marge), rendement: desc(rendement),
    rendementAsc: (a, b) => (rendement(a) ?? Infinity) - (rendement(b) ?? Infinity) || parNom(a, b),
  };
  const lignes = toutes
    .filter(l => F.statut === 'tous' || l.statut === F.statut)
    .filter(AUTRES[F.autre] ?? AUTRES.tous)
    .filter(l => !q || ctx.normaliser(nomDe(l)).includes(q))
    .sort(TRIS[F.tri] ?? TRIS.nom);
  const filtre = lignes.length !== toutes.length;
  const somme = f => lignes.reduce((s, l) => s + (f(l) ?? 0), 0);
  const drafts = lignes.filter(l => l.statut === 'draft').length;
  // rendement attendu : marge des lignes qui ont un prix, rapportée à leurs coûts
  const avecPrix = lignes.filter(l => l.prix != null);
  const coutAvecPrix = avecPrix.reduce((s, l) => s + (l.coutCraft ?? 0) + (l.coutFm ?? 0), 0);
  const rdtGlobal = coutAvecPrix ? avecPrix.reduce((s, l) => s + marge(l), 0) / coutAvecPrix : null;
  const cap = ctx.capture;

  const ligne = l => {
    const it = items.get(l.id), m = marge(l);
    return `<div class="vt-l ${l.statut}">
      <div class="cp-nom">${icone(it.iconId)} <span class="n" title="${esc(it.nom)}">${esc(it.nom)}</span>
        <button class="etape et-${l.statut}" data-st3="${l.statut === 'draft' ? 'valide' : 'draft'}" data-uid="${l.uid}" title="${l.statut === 'draft' ? 'Crafté, pas encore à l\'HDV. Clique quand il est mis en vente.' : 'Mis en vente à l\'HDV (frais figés). Clique pour repasser en « Crafté ».'}"><i></i>${l.statut === 'draft' ? 'Crafté' : 'En vente'}</button></div>
      <div class="vt-meta"><label class="vf-date"><span>en vente le</span><input type="date" data-uid="${l.uid}" data-date="dateMiseEnVente" value="${jourIso(l.dateMiseEnVente)}"></label>
        <span class="spacer"></span><span class="muted small">marge</span> <b class="${m == null ? 'muted' : m >= 0 ? 'ok' : 'bad'}">${fmtK(m)}</b> <span class="muted small" title="${ctx.nomRatio(true)}">${ctx.rpct(rendement(l), m, l.prix)}</span></div>
      ${histPrix(ctx, l)}
      <div class="vt-champs">${CHAMPS.map(([k, lib]) => champ(ctx, l, k, lib)).join('')}</div>
      ${S.chgPrix === l.uid ? `<div class="vt-chg"><label class="vf"><span>Nouveau prix à l'HDV</span><input id="chg-prix" class="num milliers" inputmode="numeric" value="${ctx.fmtSaisie(l.prix)}"></label>
        <button id="chg-ok" class="primary small">OK, + 2 % de frais</button><button id="chg-annuler" class="link small">annuler</button></div>` : ''}
      <div class="vt-actions"><button class="secondary small vendu-btn" data-st3="vendu" data-uid="${l.uid}"${l.statut === 'draft' ? ' disabled title="Passe d\'abord la ligne « En vente »"' : ' title="Vendu : la ligne quitte cette liste et passe dans le Bilan"'}>✓ Vendu</button>
        ${l.statut === 'valide' && l.prix != null && S.chgPrix !== l.uid ? `<button class="secondary small" data-chg="${l.uid}" title="Tu as changé le prix à l'HDV : nouveau prix et + 2 % de ce prix dans les frais">Prix modifié</button>` : ''}<span class="spacer"></span><button class="retirer" data-suppr="${l.uid}" title="Supprimer la ligne (pas vendu, retiré de l'HDV)">✕</button></div>
    </div>`;
  };

  $('#ventes').innerHTML = `
    <div class="kpis kpis4">
      <div class="kpi"><div class="v">${lignes.length}${filtre ? `<span class="muted small"> / ${toutes.length}</span>` : ''}</div><div class="l">lignes${drafts ? `, dont ${drafts} craftée${drafts > 1 ? 's' : ''}` : ''}</div></div>
      <div class="kpi"><div class="v">${fmtK(somme(l => l.prix))}</div><div class="l">valeur affichée</div></div>
      <div class="kpi"><div class="v ${somme(marge) < 0 ? 'bad' : 'ok'}">${fmtK(somme(marge))} <span class="kpi-pct" title="${ctx.nomRatio(true)}">${ctx.rpct(rdtGlobal, avecPrix.reduce((s, l) => s + marge(l), 0), avecPrix.reduce((s, l) => s + l.prix, 0))}</span></div><div class="l" title="${ctx.nomRatio(true)} des lignes qui ont un prix (réglable dans les réglages : mark-up ou taux de marge)">marge attendue</div></div>
      <div class="kpi"><div class="v">${fmtK(somme(l => (l.coutCraft ?? 0) + (l.coutFm ?? 0)))}</div><div class="l">immobilisé</div></div>
    </div>
    <div class="row">
      <button id="vt-cap" class="cta-cap small${cap.enCours() ? ' on' : ''}">${cap.enCours() ? 'Capture en cours' : 'Capturer le jeu'}</button>
      <button id="vt-scan" class="primary small"${cap.enCours() ? '' : ' disabled'} title="Lit l'écran « Vente » de l'HDV (liste de tes annonces)">Scanner mes ventes</button>
      <button id="vt-zone" class="link small"${cap.enCours() ? '' : ' disabled'}>zone</button>
      <span class="spacer"></span>
      <button id="vt-plus" class="regen${S.vtAjout ? ' on' : ''}" title="Ajouter un exemplaire à la main (statut « Crafté »)"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>
    ${carteReleve(ctx)}
    ${S.vtAjout ? '<div class="ac vt-ajout"><input id="vt-nom" placeholder="Nom de l\'équipement à ajouter…" autocomplete="off" spellcheck="false"><div id="vt-ac" class="ac-liste hidden"></div></div>' : ''}
    ${toutes.length ? `<div class="vt-filtres">
      <input id="vt-q" type="search" placeholder="Filtrer par nom…" value="${esc(F.q ?? '')}" autocomplete="off" spellcheck="false">
      <div id="vt-statut" class="seg small">${[['tous', 'tous'], ['draft', 'craftés'], ['valide', 'en vente']].map(([k, l]) => `<button data-st="${k}" class="${F.statut === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <select id="vt-autre" title="Filtre">${[['tous', 'toutes les lignes'], ['sansPrix', 'sans prix'], ['negative', 'marge négative'], ['j7', 'en vente depuis + 7 j'], ['j14', 'en vente depuis + 14 j']].map(([k, l]) => `<option value="${k}"${F.autre === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <select id="vt-tri" title="Tri">${[['nom', 'tri : nom'], ['ancien', 'tri : plus anciennes'], ['recent', 'tri : plus récentes'], ['prix', 'tri : prix ↓'], ['marge', 'tri : marge ↓'], ['rendement', `tri : ${ctx.nomRatio()} ↓`], ['rendementAsc', `tri : ${ctx.nomRatio()} ↑`]].map(([k, l]) => `<option value="${k}"${F.tri === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
      ${filtre ? '<button id="vt-raz" class="link small">tout afficher</button>' : ''}
    </div>` : ''}
    ${lignes.length ? `<div class="cp">${lignes.map(ligne).join('')}</div>` : toutes.length ? '<p class="muted small">Aucune ligne pour ces filtres.</p>' : '<p class="muted small">Rien en vente. Mets des crafts en vente depuis l\'onglet Craft, scanne ta liste à l\'HDV ou ajoute-les à la main avec « + ».</p>'}
    <p class="muted small">Marge = prix − craft − mise en vente − FM. Statut : Crafté → En vente → Vendu. Mise en vente : 2 % du prix, recalculés tant que la ligne est « Crafté », figés une fois « En vente » ; « Prix modifié » ajoute 2 % du nouveau prix. Un équipement en vente n'est pas proposé dans le plan de craft.</p>`;

  const p = ctx.params(), coutDe = id => coutEstime(S.catalogue, S.base, p, id);
  const R = S.releveVentes;
  const resolu = i => { R.aTrancher.splice(i, 1); ctx.sauverBase(); ctx.renderTout(); };
  $$('#ventes [data-fus]').forEach(b => b.onclick = () => { fusionner(S.base, b.dataset.uid, R.aTrancher[+b.dataset.fus].prix); resolu(+b.dataset.fus); });
  $$('#ventes [data-nouv]').forEach(b => b.onclick = () => { const a = R.aTrancher[+b.dataset.nouv]; nouvelleLigne(S.base, a.id, a.prix, coutDe); R.ajoutees++; resolu(+b.dataset.nouv); });
  $$('#ventes [data-ign]').forEach(b => b.onclick = () => resolu(+b.dataset.ign));
  const fin = $('#rv-fin'); if (fin) fin.onclick = () => { S.releveVentes = null; ctx.renderTout(); };

  // Crafté → En vente → Vendu (Vendu seulement depuis En vente)
  $$('#ventes [data-st3]').forEach(b => b.onclick = () => {
    const l = trouverLigne(S.base, b.dataset.uid), v = b.dataset.st3;
    if (v === 'vendu') { if (l.statut !== 'valide') return; marquerVendu(S.base, l.uid); ctx.toast('Vendu ✓ (voir Bilan)'); }
    else if (v !== l.statut) majLigne(S.base, l.uid, 'statut', v);
    ctx.sauverBase(); ctx.renderTout();
  });
  $$('#ventes [data-chg]').forEach(b => b.onclick = () => { S.chgPrix = b.dataset.chg; ctx.renderTout(); const i = $('#chg-prix'); i?.focus(); i?.select(); });
  const okChg = () => { const p = ctx.nombreSaisi($('#chg-prix').value), l = trouverLigne(S.base, S.chgPrix); S.chgPrix = null; if (p && l && p !== l.prix) { changerPrix(S.base, l.uid, p); ctx.sauverBase(); ctx.toast(`Nouveau prix ${ctx.fmt(p)} · frais + ${ctx.fmt(Math.round(p * TAUX_CHANGEMENT))}`); } ctx.renderTout(); };
  if ($('#chg-ok')) { $('#chg-ok').onclick = okChg; $('#chg-prix').onkeydown = e => { if (e.key === 'Enter') okChg(); if (e.key === 'Escape') { S.chgPrix = null; ctx.renderTout(); } }; $('#chg-annuler').onclick = () => { S.chgPrix = null; ctx.renderTout(); }; }
  $$('#ventes [data-suppr]').forEach(b => b.onclick = async () => { if (!(await ctx.confirmer('Supprimer cette ligne ? (pour un exemplaire vendu, utilise plutôt « Vendu »)', { ok: 'Supprimer' }))) return; supprimerLigne(S.base, b.dataset.suppr); ctx.sauverBase(); ctx.renderTout(); });
  brancherChamps(ctx, '#ventes');

  const majF = (k, v) => { F[k] = v; ctx.sauverEtat(); ctx.renderTout(); };
  if ($('#vt-q')) {
    $('#vt-q').oninput = e => { F.q = e.target.value; S.vtFocus = e.target.selectionStart; ctx.sauverEtat(); ctx.renderTout(); };
    if (S.vtFocus != null) { const i = $('#vt-q'); i.focus(); i.setSelectionRange(S.vtFocus, S.vtFocus); S.vtFocus = null; }
    $$('#vt-statut [data-st]').forEach(b => b.onclick = () => majF('statut', b.dataset.st));
    $('#vt-autre').onchange = e => majF('autre', e.target.value);
    $('#vt-tri').onchange = e => majF('tri', e.target.value);
    const raz = $('#vt-raz'); if (raz) raz.onclick = () => { Object.assign(F, { statut: 'tous', autre: 'tous', q: '' }); ctx.sauverEtat(); ctx.renderTout(); };
  }
  $('#vt-cap').onclick = async () => { await cap.basculer(); ctx.renderTout(); };
  $('#vt-scan').onclick = async e => { e.target.classList.add('busy'); e.target.disabled = true; try { await releverVentes(ctx); } finally { ctx.renderTout(); } };
  $('#vt-zone').onclick = () => cap.zone();
  $('#vt-plus').onclick = () => { S.vtAjout = !S.vtAjout; ctx.renderTout(); };
  const nom = $('#vt-nom');
  if (nom) {
    nom.focus();
    nom.onkeydown = e => { if (e.key === 'Escape') { S.vtAjout = false; ctx.renderTout(); } };
    ctx.autocompletion(nom, $('#vt-ac'), 'annonces', n => {
      const it = S.catalogue.items.find(i => i.nom === n);
      if (!it) return;
      nouvelleLigne(S.base, it.id, null, coutDe, Date.now(), 'draft');
      S.vtAjout = false;
      ctx.sauverBase(); ctx.toast(`${it.nom} ajouté (« Crafté ») : indique son prix`); ctx.renderTout();
    });
  }
}
