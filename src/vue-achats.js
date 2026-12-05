// Onglet Achats : liste d'achat générée à partir du plan de craft, puis figée (quantités, lots, prix)
// jusqu'à la prochaine génération, même si le plan change entre-temps (un avertissement le signale).
// Ressources classées comme à l'HDV, quantités additionnées sur tous les crafts.

import { etatCraft, signaturePlan } from './vue-craft.js';
import { niveauRessource, affiche, bleuRessource } from './fraicheur.js';
import { estIndispo } from './base.js';
import { pastille } from './vue-donnees.js';
import { venduALUnite } from './catalogue.js';
import { logoCategorie } from './icones-cat.js';
import { repartirDepense, itemsStop, offresToutes } from './craft-plan.js';
import { planAchat } from './lots.js';
import { hdvDe, ORDRE_HDV, compareCategorie, compareDofus } from './fraicheur.js';
import { ajouterVente } from './ventes.js';
import { icone } from './vue-plan.js';

const HDV = { equipements: 'HDV Équipements', ressources: 'HDV Ressources', consommables: 'HDV Consommables' };
const TAILLES = [1000, 100, 10, 1];
const dateCourte = t => new Date(t).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// Photo d'une ligne d'achat / d'une ressource à crafter, telle que la liste la garde
const photoAchat = (a, S, ev) => ({
  id: a.id, nom: a.nom, type: a.type, hdv: a.hdv, iconId: a.iconId, q: a.q,
  pour: a.pour.map(x => ({ nom: x.nom, q: x.q, iconId: x.iconId ?? ev.lignes.find(l => l.nom === x.nom)?.iconId })),
  plan: a.plan && {
    lots: a.plan.lots, surplus: a.plan.surplus, cout: a.plan.cout, nbLots: a.plan.nbLots,
    prixUnitaire: a.plan.prixUnitaire, risque: a.plan.risque, penurie: a.plan.penurie, enJeu: a.plan.enJeu,
    coutOptimiste: a.plan.coutOptimiste, coutStandard: a.plan.coutStandard, coutPessimiste: a.plan.coutPessimiste,
    prixLot: Object.fromEntries(TAILLES.filter(t => a.plan.lots[t]).map(t => [t, S.base.ressources[a.id]?.lots?.valeurs?.[t] ?? null])),
  },
});
const photoSousCraft = s => ({ id: s.id, nom: s.nom, iconId: s.iconId, metier: s.metier, q: s.q, cout: s.cout, achat: s.achat, composants: s.composants, pour: s.pour });

// Photo de la liste d'achat au moment de la génération
export function genererListeAchat(ctx) {
  const { S } = ctx;
  const { ev, plan } = etatCraft(ctx);
  S.etat.listeAchat = {
    date: Date.now(),
    signature: signaturePlan(plan),
    crafts: ev.lignes.map(l => ({ id: l.id, nom: l.nom, iconId: l.iconId, n: l.n, craftN: l.craftN, fmU: l.fmSource ? Math.round(l.fmN / l.n) : null, prixVente: l.prixVente })),
    achats: ev.achats.map(a => photoAchat(a, S, ev)),
    // ressources moins chères à crafter (alliages…) : leurs composants sont dans les achats
    sousCrafts: (ev.sousCrafts ?? []).map(photoSousCraft),
  };
  S.etat.achetes = {};
  ctx.sauverEtat();
}

export function renderAchats(ctx) {
  const { S, $, $$, esc, fmt, fmtK } = ctx;
  if (!S.catalogue) return;
  const { plan, ev } = etatCraft(ctx);
  const L = S.etat.listeAchat;
  const planVide = !ev.lignes.length;
  const generer = async () => {
    if (L && Object.keys(S.etat.achetes ?? {}).length && !(await ctx.confirmer('Regénérer la liste ? Les cases cochées seront remises à zéro.', { ok: 'Regénérer' }))) return;
    genererListeAchat(ctx); ctx.toast('Liste d\'achat générée ✓'); ctx.renderTout();
  };

  if (!L) {
    $('#achats').innerHTML = `<div class="row"><h2>Liste d'achat</h2></div>
      ${planVide ? '<p class="muted small">Le plan de craft est vide : compose-le dans l\'onglet Craft.</p>'
        : `<p class="muted small">Plan de craft : ${ev.crafts} crafts. La liste est calculée une fois, puis elle ne bouge plus jusqu'à la prochaine génération.</p>
           <div class="row"><button id="ac-gen" class="primary">Générer la liste d'achat</button></div>`}`;
    const b = $('#ac-gen'); if (b) b.onclick = generer;
    return;
  }

  const coches = (S.etat.achetes ??= {});
  // Réparation (une fois) : une version précédente prenait les composants des ressources à crafter pour des
  // lignes orphelines. On remet les lignes du plan qui manquent, et les cochées parties à tort dans « À revendre ».
  if (!L.repareSousCrafts) {
    const noms = new Set((L.sousCrafts ?? []).map(x => x.nom));
    if (L.signature === signaturePlan(plan)) {
      const presents = new Set(L.achats.map(a => a.id));
      for (const a of ev.achats) if (!presents.has(a.id) && a.pour.some(y => noms.has(y.nom))) L.achats.push(photoAchat(a, S, ev));
    }
    L.aRevendre = (L.aRevendre ?? []).filter(x => {
      const aTort = String(x.pour).split(', ').some(n => noms.has(n)) && L.achats.some(a => a.id === x.id);
      if (aTort) coches[x.id] = true;
      return !aTort;
    });
    L.repareSousCrafts = true; ctx.sauverEtat();
  }
  // Cohérence : chaque composant d'une ressource à crafter doit avoir sa ligne d'achat (sauf s'il se crafte lui-même).
  // Une ligne manquante est recréée depuis la recette mémorisée, au prix actuel ; une ligne existante non cochée
  // à laquelle il manque cette part est complétée.
  {
    const nomsSC = new Set((L.sousCrafts ?? []).map(x => x.id));
    const typesEq = new Set(S.catalogue.items.map(i => i.type));
    const offres = offresToutes(S.base), p0 = ctx.params();
    let ajoute = false;
    // « À revendre » pour une ressource à crafter encore au plan : erreur d'une version précédente, on la remet cochée
    const nomsSCn = new Set((L.sousCrafts ?? []).map(x => x.nom));
    L.aRevendre = (L.aRevendre ?? []).filter(r => {
      const aTort = String(r.pour).split(', ').some(n => nomsSCn.has(n));
      if (aTort) { coches[r.id] = true; ajoute = true; }
      return !aTort;
    });
    for (const x of L.sousCrafts ?? []) for (const c of x.composants ?? []) {
      if (nomsSC.has(c.id)) continue;
      const a = L.achats.find(y => y.id === c.id);
      if (a && a.pour.some(y => y.nom === x.nom)) continue;
      if (a && coches[a.id]) continue;
      const res = S.catalogue.ressources[c.id] ?? { nom: c.nom };
      const pour = [...(a?.pour ?? []), { nom: x.nom, q: c.q, iconId: x.iconId }];
      const q = (a?.q ?? 0) + c.q;
      const neuf = { id: c.id, nom: res.nom, type: res.type ?? '?', iconId: res.iconId, hdv: hdvDe(res.type, typesEq), q, pour,
        plan: offres[c.id] ? planAchat(q, offres[c.id], p0) : null };
      const ligne = photoAchat(neuf, S, ev);
      if (a) L.achats[L.achats.indexOf(a)] = ligne; else L.achats.push(ligne);
      ajoute = true;
    }
    if (ajoute) {
      L.achats.sort((u, v) => ORDRE_HDV.indexOf(u.hdv) - ORDRE_HDV.indexOf(v.hdv) || compareCategorie(u.type, v.type) || compareDofus(u.nom, v.nom));
      ctx.sauverEtat();
    }
  }
  // Lignes orphelines : plus aucun équipement du plan (ni ressource à crafter encore utile) ne s'en sert.
  // Cochées → à revendre ; sinon retirées. Les ressources à crafter orphelines tombent d'abord, puis leurs composants.
  const utiles = new Set(L.crafts.map(c => c.nom));
  const orphe = x => x.pour?.length && x.pour.every(y => !utiles.has(y.nom ?? y));
  let scs = L.sousCrafts ?? [], change = false;
  for (let k = 0; k < 6; k++) {
    const garde = scs.filter(x => !orphe(x));
    garde.forEach(x => utiles.add(x.nom));
    for (const x of scs) if (!garde.includes(x) && coches[`c${x.id}`]) { (L.aRevendre ??= []).push({ id: x.id, nom: `${x.nom} (crafté)`, iconId: x.iconId, q: x.q, cout: x.cout ?? 0, pour: x.pour.map(y => y.nom ?? y).join(', ') }); delete coches[`c${x.id}`]; }
    if (garde.length === scs.length) break;
    scs = garde; change = true;
  }
  L.sousCrafts = scs;
  const orphelines = L.achats.filter(orphe);
  if (orphelines.length || change) {
    for (const a of orphelines) if (coches[a.id]) { (L.aRevendre ??= []).push({ id: a.id, nom: a.nom, iconId: a.iconId, q: a.q, cout: a.plan?.cout ?? 0, pour: a.pour.map(x => x.nom).join(', ') }); delete coches[a.id]; }
    L.achats = L.achats.filter(a => !orphelines.includes(a));
    ctx.sauverEtat();
  }
  const achats = L.achats;
  const fait = a => !!coches[a.id];
  const total = achats.reduce((s, a) => s + (a.plan?.cout ?? 0), 0);
  const reste = achats.filter(a => !fait(a)).reduce((s, a) => s + (a.plan?.cout ?? 0), 0);
  const nbFaits = achats.filter(fait).length;
  const perime = L.signature !== signaturePlan(plan);
  const ageH = (Date.now() - L.date) / 3600e3;
  // STOP : avec les relevés faits depuis (captures pendant l'achat), un équipement du plan n'est plus rentable.
  // Ses ressources qui ne servent qu'à lui sont suspendues.
  const p = ctx.params();
  const stops = L.terminee ? [] : itemsStop(ev, p).filter(l => L.crafts.some(c => c.id === l.id));
  // un STOP ignoré reste affiché (grisé) mais ne suspend plus les ressources
  const ignore = l => (L.stopsIgnores ?? []).includes(l.id);
  const nomsStop = new Set(stops.filter(l => !ignore(l)).map(l => l.nom));
  const suspendue = a => !fait(a) && a.pour.length > 0 && a.pour.every(x => nomsStop.has(x.nom));
  // prix relevé après la liste : nouveau coût de la ligne
  const reprix = a => {
    const r = S.base.ressources[a.id];
    if (!a.plan || !r?.lots || r.lots.date <= L.date) return null;
    const x = ev.achats.find(y => y.id === a.id)?.plan;
    return x ? x.cout / a.plan.cout - 1 : null;
  };

  // Lots : cartouche « x10 » + nombre de lots + prix unitaire de ce lot
  const lots = a => !a.plan ? '<span class="bad small">prix inconnu</span>'
    : TAILLES.filter(t => a.plan.lots[t]).map(t => {
      const p = a.plan.prixLot?.[t];
      return `<span class="lotc" title="${a.plan.lots[t]} lot${a.plan.lots[t] > 1 ? 's' : ''} de ${t}${p ? ` à ${fmt(p)} le lot` : ''}"><i>x${t}</i><b>× ${a.plan.lots[t]}</b>${p ? `<span>${fmtK(p / t)}/u</span>` : ''}</span>`;
    }).join('');
  const pour = a => a.pour.map(x => `<span class="pour" title="${esc(x.nom)} : ${fmt(x.q)}">${icone(x.iconId)}<b>${fmt(x.q)}</b></span>`).join('');
  // Ligne légère : copier, icône, nom, quantité, total, prix unitaire attendu, case. Clic sur la ligne : détail.
  const ouverts = (S.achatsOuverts ??= new Set());
  const ligne = a => {
    const r = S.base.ressources[a.id], ouvert = ouverts.has(a.id);
    const d = reprix(a);
    return `<div class="ac-l${fait(a) ? ' fini' : ''}${suspendue(a) ? ' suspendue' : ''}${ouvert ? ' ouvert' : ''}">
      <div class="ac-ligne" data-ouvrir="${a.id}" title="${esc(a.nom)} : clique pour le détail">
        <span class="chev" aria-hidden="true"></span>
        ${ctx.boutonCopier(a.nom, venduALUnite(S.catalogue.ressources[a.id], S.catalogue) ? 'prixItem' : 'ressource')}
        ${icone(a.iconId)}
        <span class="n">${a.plan?.risque && a.plan.risque !== 'faible' ? `<span class="risque risque-${a.plan.risque} mini" title="Risque ${a.plan.risque}${a.plan.penurie ? ', pénurie possible' : ''} : le prix peut monter pendant l'achat">!</span> ` : ''}${esc(a.nom)}</span>
        <span class="c-q">${fmt(a.q)}</span>
        <span class="c-t">${a.plan ? fmtK(a.plan.cout) : '<span class="bad">?</span>'}</span>
        <span class="c-pu">${a.plan ? fmtK(a.plan.prixUnitaire) : '–'}${d != null && Math.abs(d) >= 0.05 ? `<em class="${d > 0 ? 'bad' : 'ok'}" title="Relevé après la liste : nouveau coût ${fmtK(a.plan.cout * (1 + d))}">${d > 0 ? '+' : ''}${Math.round(d * 100)} %</em>` : ''}</span>
        <label class="coche" title="Acheté"><input type="checkbox" data-achat="${a.id}"${fait(a) ? ' checked' : ''}><span></span></label>
      </div>
      ${ouvert ? `<div class="ac-det">
        <div class="ac-det-l"><span class="muted">Lots</span><span class="ac-lots">${lots(a)}</span></div>
        ${a.plan?.surplus ? `<div class="ac-det-l"><span class="muted">Surplus</span><span>${fmt(a.plan.surplus)} en trop, revendu ~80 %</span></div>` : ''}
        <div class="ac-det-l"><span class="muted">Relevé</span><span>${pastille(affiche(niveauRessource(r), bleuRessource(r)))} ${ctx.age(estIndispo(r) ? r.indispo.date : r?.lots?.date ?? r?.prixMoyen?.date)}</span></div>
        ${a.plan?.coutPessimiste != null && a.plan.coutPessimiste - a.plan.coutOptimiste >= 1 ? `<div class="ac-det-l"><span class="muted">Coûts</span><span>optimiste ${fmtK(a.plan.coutOptimiste)} · standard ${fmtK(a.plan.coutStandard)} · pessimiste ${fmtK(a.plan.coutPessimiste)} · retenu ${fmtK(a.plan.cout)}${a.plan.penurie ? ' · <span class="bad">pénurie possible</span>' : ''}</span></div>` : ''}
        <div class="ac-det-l"><span class="muted">Pour</span><span class="ac-pour">${pour(a)}</span></div>
      </div>` : ''}</div>`;
  };

  // À acheter en premier : lignes qui peuvent se vider, les plus coûteuses en cas de dérapage d'abord
  const risquees = achats.filter(a => a.plan?.risque && a.plan.risque !== 'faible').sort((x, y) => (y.plan.enJeu ?? 0) - (x.plan.enJeu ?? 0));
  const enTete = new Set(risquees.map(a => a.id));
  const blocRisque = risquees.length ? `<h3>À acheter en premier</h3><p class="muted small">Les lignes qui peuvent se vider : si le prix part, tu t'arrêtes avant d'avoir payé le reste.</p>
    <div class="ac-tete"><span></span><span class="c-q">qté</span><span class="c-t">total</span><span class="c-pu">prix/u</span><span></span></div>
    <div class="grp${risquees.every(fait) ? ' fini' : ''}"><div class="ac">${risquees.map(ligne).join('')}</div></div>` : '';
  const groupes = [];
  for (const a of achats.filter(a => !enTete.has(a.id))) {
    const g = groupes.at(-1);
    if (g && g.hdv === a.hdv && g.type === a.type) g.lignes.push(a);
    else groupes.push({ hdv: a.hdv, type: a.type, lignes: [a] });
  }
  let hdvCourant = null;
  const corps = groupes.map(g => {
    const nouveau = g.hdv !== hdvCourant;
    const tete = nouveau ? `<h3>${HDV[g.hdv]}</h3><div class="ac-tete"><span></span><span class="c-q">qté</span><span class="c-t">total</span><span class="c-pu">prix/u</span><span></span></div>` : '';
    hdvCourant = g.hdv;
    const n = g.lignes.filter(fait).length;
    return `${tete}<div class="grp${n === g.lignes.length ? ' fini' : ''}"><div class="grp-tete"><span class="grp-filtres"><b class="cat-ico">${logoCategorie(S.catalogue, g.type)}${esc(g.type)}</b></span><span class="muted small">${n}/${g.lignes.length}</span></div>
      <div class="ac">${g.lignes.map(ligne).join('')}</div></div>`;
  }).join('');

  // À crafter avant les équipements : une ligne par ressource craftée, détail = composants et économie
  const sc = L.sousCrafts ?? [];
  const faitC = s => !!coches[`c${s.id}`];
  const ligneC = s => {
    const ouvert = ouverts.has(`c${s.id}`);
    return `<div class="ac-l${faitC(s) ? ' fini' : ''}${ouvert ? ' ouvert' : ''}">
      <div class="ac-ligne" data-ouvrir="c${s.id}" title="${esc(s.nom)} : clique pour le détail">
        <span class="chev" aria-hidden="true"></span><span></span>
        ${icone(s.iconId)}
        <span class="n">${esc(s.nom)}</span>
        <span class="c-q">${fmt(s.q)}</span>
        <span class="c-t">${fmtK(s.cout)}</span>
        <span class="c-pu">${fmtK(s.cout / s.q)}</span>
        <label class="coche" title="Crafté"><input type="checkbox" data-achat="c${s.id}"${faitC(s) ? ' checked' : ''}><span></span></label>
      </div>
      ${ouvert ? `<div class="ac-det">
        <div class="ac-det-l"><span class="muted">Avec</span><span class="ac-pour">${s.composants.map(c => `<span class="pour" title="${esc(c.nom)} : ${fmt(c.q)}">${icone(c.iconId)}<b>${fmt(c.q)}</b></span>`).join('')}</span></div>
        <div class="ac-det-l"><span class="muted">Achat</span><span>${s.achat == null ? 'introuvable à l\'HDV' : `${fmtK(s.achat)} à l'HDV, soit ${fmtK(s.achat - s.cout)} d'économie`}</span></div>
        ${s.metier ? `<div class="ac-det-l"><span class="muted">Métier</span><span>${esc(s.metier)}</span></div>` : ''}
        <div class="ac-det-l"><span class="muted">Pour</span><span class="ac-pour">${pour(s)}</span></div>
      </div>` : ''}</div>`;
  };
  const blocCraft = sc.length ? `<h3>À crafter</h3><div class="ac-tete"><span></span><span class="c-q">qté</span><span class="c-t">coût</span><span class="c-pu">prix/u</span><span></span></div>
    <div class="grp${sc.every(faitC) ? ' fini' : ''}"><div class="ac">${sc.map(ligneC).join('')}</div></div>` : '';

  // Fin des achats : dépense réelle → coût de craft corrigé, exemplaires « Crafté » dans Ventes
  const estCoches = achats.filter(fait).reduce((s, a) => s + (a.plan?.cout ?? 0), 0);
  const nonCoches = achats.length - nbFaits;
  const finHtml = L.terminee
    ? `<div class="fin-achats ok-bloc"><b>Achats terminés le ${dateCourte(L.terminee.date)}</b><span class="muted small">Dépensé ${fmtK(L.terminee.reel)} pour ${fmtK(L.terminee.estime)} estimés (${L.terminee.reel >= L.terminee.estime ? '+' : ''}${ctx.pct(L.terminee.reel / L.terminee.estime - 1)}). ${L.terminee.exemplaires} exemplaires « Crafté » dans Ventes.</span></div>`
    : `<div class="fin-achats"><div><b>Terminer les achats</b><span class="muted small">Dépense réelle : le coût de craft de chaque équipement est corrigé au prorata, puis ses exemplaires passent en « Crafté » dans Ventes.${nonCoches ? ` ${nonCoches} ligne${nonCoches > 1 ? 's' : ''} non cochée${nonCoches > 1 ? 's' : ''}.` : ''}</span></div>
        <div class="row"><input id="ac-reel" class="num milliers" inputmode="numeric" placeholder="${fmt(Math.round(estCoches || total))}"><button id="ac-fin" class="primary small">Terminer</button></div></div>`;

  $('#achats').innerHTML = `
    <div class="row"><h2>Liste d'achat</h2><span class="muted small">générée le ${dateCourte(L.date)}</span><div class="spacer"></div>
      <button id="ac-gen" class="regen${perime ? ' on' : ''}" title="Recalculer la liste à partir du plan de craft actuel"><svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8a5 5 0 1 1-1.5-3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M12 1.8v3h-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Régénérer</span></button></div>
    ${perime ? '<p class="small warn alerte-bloc">Le plan de craft a changé depuis cette liste. Régénère-la pour la mettre à jour.</p>' : ''}
    ${!L.terminee && ageH >= 1 ? `<p class="small warn alerte-bloc">Liste générée il y a ${ageH < 2 ? 'plus d\'une heure' : `${Math.floor(ageH)} heures`} : les prix ont pu bouger. Refais une capture des lignes à risque avant de les acheter.</p>` : ''}
    ${stops.map(l => `<div class="small stop-bloc${ignore(l) ? ' ignore' : ''}"><p><b>STOP · ${esc(l.nom)}</b> n'est plus rentable avec les derniers relevés (rendement ${ctx.pct(l.rendementN)}, marge ${fmtK(l.margeN)}). ${ignore(l) ? 'Alerte ignorée : ses ressources restent à acheter.' : 'N\'achète plus ses ressources : celles qui ne servent qu\'à lui sont suspendues.'}</p>
      <div class="stop-act"><button class="secondary small" data-retirer="${l.id}" title="Retire l'équipement du plan de craft et ses ressources de la liste (celles déjà achetées restent)">Retirer du plan</button>
      <button class="secondary small" data-stop="${l.id}">${ignore(l) ? 'Réactiver' : 'Ignorer'}</button></div></div>`).join('')}
    <div class="kpis kpis4">
      <div class="kpi"><div class="v">${fmtK(total)}</div><div class="l">à dépenser</div></div>
      <div class="kpi"><div class="v">${fmtK(reste)}</div><div class="l">reste à acheter</div></div>
      <div class="kpi"><div class="v">${nbFaits} / ${achats.length}</div><div class="l">ressources achetées</div></div>
      <div class="kpi"><div class="v">${achats.reduce((s, a) => s + (a.plan?.nbLots ?? 0), 0)}</div><div class="l">lots</div></div>
    </div>
    <div class="crafts-l">${L.crafts.map(c => `<span class="craft-c" title="${esc(c.nom)}">${icone(c.iconId)}<span class="n">${esc(c.nom)}</span><b>×${c.n}</b></span>`).join('')}</div>
    ${(L.aRevendre ?? []).length ? `<div class="a-revendre"><div class="row"><b>À revendre</b><span class="muted small">déjà achetées pour un équipement retiré du plan, hors totaux</span></div>
      ${L.aRevendre.map((x, i) => `<div class="ar-l">${icone(x.iconId)}<span class="n">${esc(x.nom)}</span><span class="muted small">pour ${esc(x.pour)}</span><span class="spacer"></span><b>${fmt(x.q)}</b><span class="muted">${fmtK(x.cout)}</span><button class="secondary small" data-revendu="${i}" title="Revendue (ou gardée) : retirer de la liste">✓</button></div>`).join('')}</div>` : ''}
    ${blocRisque}
    ${corps}
    ${blocCraft}
    ${finHtml}
    <div class="row"><button id="ac-raz" class="link small">tout décocher</button></div>`;

  $$('#achats input[data-achat]').forEach(c => c.onchange = () => { if (c.checked) coches[c.dataset.achat] = true; else delete coches[c.dataset.achat]; ctx.sauverEtat(); ctx.renderTout(); });
  $$('#achats [data-ouvrir]').forEach(el => el.onclick = e => {
    if (e.target.closest('button, label, input')) return;
    const id = el.dataset.ouvrir.startsWith('c') ? el.dataset.ouvrir : +el.dataset.ouvrir;
    if (ouverts.has(id)) ouverts.delete(id); else ouverts.add(id);
    ctx.renderTout();
  });
  // Retirer un équipement en STOP : plan de craft, crafts de la liste, ressources qui ne servaient qu'à lui.
  // Les ressources partagées sont recalculées pour les crafts restants ; une ligne déjà achetée est gardée.
  $$('#achats [data-retirer]').forEach(b => b.onclick = () => {
    const id = Number(b.dataset.retirer), nom = L.crafts.find(c => c.id === id)?.nom;
    const plan = { ...(S.etat.craftPlan ?? {}) }; delete plan[id]; S.etat.craftPlan = plan;
    const { ev: ev2 } = etatCraft(ctx);
    const neufs = new Map(ev2.achats.map(a => [a.id, a])), neufsC = new Map((ev2.sousCrafts ?? []).map(x => [x.id, x]));
    // touchés : l'équipement et, de proche en proche, les ressources à crafter qui servaient à lui
    const touches = new Set([nom]);
    for (let k = 0; k < 6; k++) for (const x of L.sousCrafts ?? []) if ((x.pour ?? []).some(y => touches.has(y.nom ?? y))) touches.add(x.nom);
    const concerne = x => (x.pour ?? []).some(y => touches.has(y.nom ?? y));
    L.crafts = L.crafts.filter(c => c.id !== id);
    // ressources déjà achetées qui ne servent plus (ou plus en totalité) : à revendre, hors KPIs
    const revendre = L.aRevendre ??= [];
    const aRevendre = (x, q) => { if (q > 0) revendre.push({ id: x.id, nom: x.nom, iconId: x.iconId, q, cout: (x.plan?.cout ?? x.cout ?? 0) * q / x.q, pour: nom }); };
    L.achats = L.achats.flatMap(a => {
      if (!concerne(a)) return [a];
      const n = neufs.get(a.id);
      if (!coches[a.id]) return n ? [photoAchat(n, S, ev2)] : [];
      // déjà achetée : on garde ce qui sert encore (ligne cochée, quantité réduite), le surplus est à revendre
      aRevendre(a, a.q - (n?.q ?? 0));
      if (!n) { delete coches[a.id]; return []; }
      return [{ ...photoAchat(n, S, ev2), plan: a.plan && { ...a.plan, cout: a.plan.cout * n.q / a.q } }];
    });
    L.sousCrafts = (L.sousCrafts ?? []).flatMap(x => {
      if (!concerne(x)) return [x];
      const n = neufsC.get(x.id);
      if (!coches[`c${x.id}`]) return n ? [photoSousCraft(n)] : [];
      aRevendre({ ...x, nom: `${x.nom} (crafté)` }, x.q - (n?.q ?? 0));
      if (!n) { delete coches[`c${x.id}`]; return []; }
      return [{ ...photoSousCraft(n), cout: x.cout * n.q / x.q }];
    });
    L.signature = signaturePlan(plan);
    L.stopsIgnores = (L.stopsIgnores ?? []).filter(x => x !== id);
    ctx.sauverEtat(); ctx.renderTout();
  });
  $$('#achats [data-revendu]').forEach(b => b.onclick = () => { L.aRevendre.splice(Number(b.dataset.revendu), 1); ctx.sauverEtat(); ctx.renderTout(); });
  $$('#achats [data-stop]').forEach(b => b.onclick = () => {
    const id = Number(b.dataset.stop), ig = new Set(L.stopsIgnores ?? []);
    ig.has(id) ? ig.delete(id) : ig.add(id);
    L.stopsIgnores = [...ig]; ctx.sauverEtat(); ctx.renderTout();
  });
  $('#ac-raz').onclick = () => { S.etat.achetes = {}; ctx.sauverEtat(); ctx.renderTout(); };
  $('#ac-gen').onclick = generer;
  const fin = $('#ac-fin');
  if (fin) fin.onclick = async () => {
    const saisi = ctx.nombreSaisi($('#ac-reel').value);
    const reel = saisi > 0 ? saisi : Math.round(estCoches || total);
    const n = L.crafts.reduce((s, c) => s + c.n, 0);
    if (!(await ctx.confirmer(`Dépense réelle ${fmtK(reel)} (estimé ${fmtK(total)}). ${n} exemplaires passent en « Crafté » dans Ventes avec leur coût de craft corrigé, et sortent du plan de craft.`, { ok: 'Terminer' }))) return;
    const couts = repartirDepense(L.crafts, reel);
    const planCraft = { ...(S.etat.craftPlan ?? {}) };
    for (const c of L.crafts) {
      const u = couts.find(x => x.id === c.id)?.coutU ?? null;
      for (let k = 0; k < c.n; k++) ajouterVente(S.base, { id: c.id, statut: 'draft', prix: c.prixVente ?? null, coutCraft: u, coutFm: c.fmU ?? null });
      if (planCraft[c.id] != null) { planCraft[c.id] = Math.max(0, planCraft[c.id] - c.n); if (!planCraft[c.id]) delete planCraft[c.id]; }
    }
    S.etat.craftPlan = planCraft;
    L.terminee = { date: Date.now(), reel, estime: total, exemplaires: n };
    ctx.sauverBase(); ctx.sauverEtat(); ctx.toast(`${n} exemplaires « Crafté » dans Ventes ✓`); ctx.renderTout();
  };
  ctx.brancherCopier('#achats');
}
