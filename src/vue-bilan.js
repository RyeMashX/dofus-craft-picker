// Onglet Bilan : ce qui a été vendu. Filtres (recherche, période, catégorie), indicateurs, graphiques,
// puis un tableau par équipement, dépliable : chaque vente avec ses dates, son historique de prix et ses actions
// (modifier, remettre en vente, supprimer).

import { vendues, marge, rendement, bilan, remettreEnVente, prixParItem, nbChangements, historiquePrix, supprimerLigne, tresorerie, lignes as toutesLignes } from './ventes.js';
import { icone } from './vue-plan.js';
import { champ, brancherChamps, jourIso, histPrix, dateCourte } from './vue-ventes.js';
import { calendrierHtml, brancherCalendrier, bornes, iso } from './calendrier.js';
import { logoCategorie } from './icones-cat.js';
import { menuHtml, brancherMenu } from './menu.js';

const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const ARMES_CAT = '__armes';
const ARMES = new Set(['Arc', 'Baguette', 'Bâton', 'Dague', 'Épée', 'Marteau', 'Pelle', 'Hache', 'Faux', 'Lance']);
// Granularité du graphique : clé de la période d'une date, son libellé, et la période suivante
const GRAINS = {
  jour: { lib: 'jour', cle: d => iso(d), suivante: d => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1), titre: d => `${d.getDate()}/${String(d.getMonth() + 1).padStart(2, '0')}` },
  semaine: { lib: 'semaine', debut: d => new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7), suivante: d => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7), titre: d => `${d.getDate()}/${String(d.getMonth() + 1).padStart(2, '0')}` },
  mois: { lib: 'mois', debut: d => new Date(d.getFullYear(), d.getMonth(), 1), suivante: d => new Date(d.getFullYear(), d.getMonth() + 1, 1), titre: d => `${MOIS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}` },
  annee: { lib: 'année', debut: d => new Date(d.getFullYear(), 0, 1), suivante: d => new Date(d.getFullYear() + 1, 0, 1), titre: d => String(d.getFullYear()) },
};
const debutDe = (g, t) => { const d = new Date(t); return (GRAINS[g].debut ?? (x => new Date(x.getFullYear(), x.getMonth(), x.getDate())))(d); };
const MAX_BARRES = 90;
const COLONNES = [
  ['nom', 'équipement'], ['ventes', 'ventes', 'Nombre de ventes'], ['prixMoyen', 'prix', 'Prix de vente moyen'],
  ['margeMoyenne', 'marge', 'Marge moyenne par vente, et ratio de marge (réglage : mark-up ou taux de marge)'], ['margeTotale', 'total', 'Marge totale'],
  ['delaiMoyen', 'délai', 'Délai moyen entre mise en vente et vente'], ['changementsMoyens', 'chgts', 'Changements de prix moyens par vente'],
  ['ecartMoyen', 'écart', 'Écart moyen du prix de vente au prix initial'],
];
const jours = d => d == null ? '–' : `${d.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} j`;

export function renderBilan(ctx) {
  const { S, $, $$, esc, fmt, fmtK, pct } = ctx;
  if (!S.catalogue) return;
  const items = new Map(S.catalogue.items.map(i => [i.id, i]));
  const F = (S.etat.bilanVue ??= { q: '', cat: '', tri: 'margeTotale', sens: -1 });
  F.plage ??= { glissant: 30 };                      // par défaut : les 30 derniers jours, glissants
  F.grain ??= 'jour';
  F.graph ??= 'ca';                                  // grand graphique : 'ca' (CA et marge) ou 'treso' (trésorerie cumulée)
  delete F.periode;
  const cal = (S.calBilan ??= { ouvert: false });

  // ---- filtres : les ventes retenues alimentent tout l'onglet (indicateurs, graphiques, tableau) ----
  const toutes = vendues(S.base);
  const { debut, fin } = bornes(F.plage);
  const dateDe = l => l.dateVente ?? l.dateMiseEnVente ?? 0;
  const dansCat = it => !F.cat || (F.cat === ARMES_CAT ? ARMES.has(it?.type) : it?.type === F.cat);
  const q = ctx.normaliser(F.q ?? '');
  const retenues = toutes.filter(l => {
    const it = items.get(l.id), t = dateDe(l);
    return (debut == null || t >= debut) && (fin == null || t < fin) && dansCat(it) && (!q || ctx.normaliser(it?.nom ?? '').includes(q));
  });
  const sous = { ...S.base, ventes: retenues };
  const b = bilan(sous);
  const cats = [...new Set(toutes.map(l => items.get(l.id)?.type).filter(Boolean))].sort();
  const filtre = retenues.length !== toutes.length;

  // ---- tableau par équipement ----
  const parItem = prixParItem(sous).map(p => ({ ...p, nom: items.get(p.id)?.nom ?? `#${p.id}`, margeTotale: p.margeMoyenne * p.ventes }));
  parItem.sort((x, y) => {
    const a = x[F.tri], c = y[F.tri];
    if (a == null && c == null) return 0; if (a == null) return 1; if (c == null) return -1;
    return (typeof a === 'string' ? a.localeCompare(c, 'fr') : a - c) * F.sens;
  });

  // ---- graphiques ----
  const basculeGraph = `<div id="bl-graph" class="seg small"><button data-graph="ca" class="${F.graph === 'ca' ? 'on' : ''}">CA et marge</button><button data-graph="treso" class="${F.graph === 'treso' ? 'on' : ''}">Trésorerie</button></div>`;
  // CA et marge par jour / semaine / mois / année, sur la période choisie ; survol : ventes de la période
  const graphTemps = (() => {
    if (!retenues.length) return '';
    const g = GRAINS[F.grain];
    const t0 = debut ?? Math.min(...retenues.map(dateDe)), t1 = (fin ?? Date.now() + 1) - 1;
    let barres = [];
    for (let d = debutDe(F.grain, t0); d.getTime() <= t1; d = g.suivante(d)) barres.push({ d, cle: d.getTime(), ventes: [] });
    const coupe = barres.length > MAX_BARRES;
    if (coupe) barres = barres.slice(-MAX_BARRES);
    const parCle = new Map(barres.map(x => [x.cle, x]));
    for (const l of retenues) parCle.get(debutDe(F.grain, dateDe(l)).getTime())?.ventes.push(l);
    for (const x of barres) { x.ca = x.ventes.reduce((s, l) => s + l.prix, 0); x.marge = x.ventes.reduce((s, l) => s + (marge(l) ?? 0), 0); }
    // échelle : du plus bas (marge négative éventuelle) au plus haut ; zéro = ligne de base
    const max = Math.max(...barres.map(x => Math.max(x.ca, x.marge)), 1);
    const min = Math.min(...barres.map(x => x.marge), 0);
    const etendue = max - min, hPos = 100 * max / etendue, hNeg = 100 - hPos;
    const pas = barres.length > 45 ? Math.ceil(barres.length / 30) : barres.length > 20 ? 2 : 1;   // un libellé sur n
    const totalCa = barres.reduce((s, x) => s + x.ca, 0), totalMg = barres.reduce((s, x) => s + x.marge, 0);
    const bulle = (x, k) => {
      const lignes = [...x.ventes].sort((a, c) => (marge(c) ?? 0) - (marge(a) ?? 0));
      const cote = k < barres.length * 0.25 ? 'g' : k > barres.length * 0.75 ? 'd' : '';
      const titre = F.grain === 'jour' ? new Date(x.cle).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : F.grain === 'semaine' ? `semaine du ${new Date(x.cle).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`
        : F.grain === 'mois' ? new Date(x.cle).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) : String(new Date(x.cle).getFullYear());
      return `<div class="gt-bulle ${cote}">
        <div class="gb-tete"><div class="gb-date">${titre}</div>
          <div class="gb-kpis"><div><span>ventes</span><b>${x.ventes.length}</b></div><div><span>CA</span><b>${fmtK(x.ca)}</b></div><div><span>marge</span><b class="${x.marge < 0 ? 'bad' : 'ok'}">${fmtK(x.marge)}</b></div></div></div>
        <div class="gt-v gb-th"><span>équipement</span><span>prix</span><span>marge</span></div>
        ${lignes.slice(0, 12).map(l => { const m = marge(l), it = items.get(l.id); return `<div class="gt-v"><span class="gb-nom">${icone(it?.iconId)}<span>${esc(it?.nom ?? '#' + l.id)}</span></span><span>${fmtK(l.prix)}</span><span class="${m < 0 ? 'bad' : 'ok'}">${fmtK(m)}</span></div>`; }).join('')}
        ${lignes.length > 12 ? `<div class="muted gb-plus">et ${lignes.length - 12} autres</div>` : ''}</div>`;
    };
    return `<div class="gr gr-large"><div class="gt-tete">${basculeGraph}<h4>Chiffre d'affaires et marge</h4>
        <span class="muted small">CA ${fmtK(totalCa)} · marge <b class="${totalMg < 0 ? 'bad' : 'ok'}">${fmtK(totalMg)}</b></span><span class="spacer"></span>
        <div id="bl-grain" class="seg small">${Object.entries(GRAINS).map(([k, v]) => `<button data-grain="${k}" class="${F.grain === k ? 'on' : ''}">${v.lib}</button>`).join('')}</div></div>
      <div class="gt"><div class="gt-axe"><div class="gt-axe-in">
          <span style="top:0">${fmtK(max)}</span>${min < 0 ? '' : `<span style="top:50%">${fmtK(max / 2)}</span>`}<span style="top:${hPos.toFixed(1)}%">0</span>${min < 0 ? `<span style="top:100%">${fmtK(min)}</span>` : ''}</div></div>
        <div class="gt-barres${min < 0 ? ' a-neg' : ''}" style="--zero:${hPos.toFixed(1)}%">${barres.map((x, k) => `<div class="gt-b${x.ventes.length ? '' : ' vide'}">
          ${x.ventes.length ? bulle(x, k) : ''}
          ${barres.length <= 16 && x.ventes.length ? `<span class="gt-val" style="bottom:${(hNeg + 100 * Math.max(x.ca, x.marge) / etendue).toFixed(1)}%"><b class="${x.marge < 0 ? 'bad' : 'ok'}">${fmtK(x.marge)}</b><br>${fmtK(x.ca)}</span>` : ''}
          <div class="gt-col"><div class="gt-pos" style="height:${hPos.toFixed(1)}%"><i class="ca" style="height:${(100 * x.ca / max).toFixed(1)}%"></i><i class="mg" style="height:${(x.marge > 0 ? 100 * x.marge / max : 0).toFixed(1)}%"></i></div>
            ${min < 0 ? `<div class="gt-neg" style="height:${hNeg.toFixed(1)}%"><i class="ca-vide"></i><i class="mg neg" style="height:${(x.marge < 0 ? 100 * x.marge / min : 0).toFixed(1)}%"></i></div>` : ''}</div>
          <span class="gt-l">${k % pas === 0 ? g.titre(x.d) : ''}</span></div>`).join('')}</div></div>
      <p class="gr-leg"><i class="ca"></i> chiffre d'affaires <i class="mg"></i> marge${coupe ? ` · ${MAX_BARRES} dernières périodes seulement : choisis une granularité plus large` : ''} · survole une barre pour le détail</p></div>`;
  })();

  // Trésorerie cumulée : coûts sortis à la mise en vente, CA encaissé à la vente, et par-dessus la valeur des
  // annonces encore en ligne (zones empilées). Cumul depuis la première vente (filtres catégorie et recherche),
  // affiché sur la période choisie, une valeur par jour / semaine / mois / année (fin de période).
  const graphTreso = (() => {
    const ls = toutesLignes(S.base).filter(l => l.statut !== 'draft' && l.dateMiseEnVente != null && l.prix != null)
      .filter(l => { const it = items.get(l.id); return dansCat(it) && (!q || ctx.normaliser(it?.nom ?? '').includes(q)); });
    if (!ls.length) return '';
    const g = GRAINS[F.grain], maintenant = Date.now();
    const t0 = debut ?? Math.min(...ls.map(l => l.dateMiseEnVente)), t1 = Math.min((fin ?? maintenant + 1) - 1, maintenant);
    let pts = [];
    for (let d = debutDe(F.grain, t0); d.getTime() <= t1; d = g.suivante(d)) pts.push({ d, fin: Math.min(g.suivante(d).getTime() - 1, maintenant) });
    const coupe = pts.length > MAX_BARRES;
    if (coupe) pts = pts.slice(-MAX_BARRES);
    tresorerie(ls, pts.map(x => x.fin)).forEach((v, k) => Object.assign(pts[k], v));
    const max = Math.max(...pts.map(x => Math.max(x.total, x.treso, 0)), 1), min = Math.min(...pts.map(x => x.treso), 0);
    const H = 100, y = v => (H * (max - v) / (max - min)).toFixed(2), n = pts.length;
    const xs = k => (k + 0.5).toFixed(2);
    const ligne = f => pts.map((x, k) => `${k ? 'L' : 'M'}${xs(k)} ${y(f(x))}`).join(' ');
    const zone = (haut, bas) => `${ligne(haut)} ${[...pts].reverse().map((x, j) => `L${xs(n - 1 - j)} ${y(bas(x))}`).join(' ')} Z`;
    const pas = n > 45 ? Math.ceil(n / 30) : n > 20 ? 2 : 1;
    const der = pts.at(-1), prem = pts[0];
    // KPI mensualisés sur la période affichée (ramenés à 30,4 jours) :
    //  - gain : évolution du total (trésorerie + en vente) ;
    //  - rentabilité du capital immobilisé : marge des ventes conclues sur la période / coût moyen des annonces en ligne ;
    //  - croissance de la fortune : fortune = capital de départ (réglages) + total, taux composé.
    const jours = (der.fin - prem.fin) / 864e5, MOIS_J = 30.44, parMois = v => v * MOIS_J / jours;
    const ok = jours >= 1;
    const gainMois = ok ? parMois(der.total - prem.total) : null;
    const margePeriode = ls.filter(l => l.dateVente != null && l.dateVente > prem.fin && l.dateVente <= der.fin).reduce((s, l) => s + (marge(l) ?? 0), 0);
    const immoMoyen = pts.reduce((s, x) => s + x.immobilise, 0) / pts.length;
    const rentaMois = ok && immoMoyen > 0 ? parMois(margePeriode) / immoMoyen : null;
    const K0 = Number(S.etat.reglages?.capitalDepart ?? 157) * 1e6, f0 = K0 + prem.total, f1 = K0 + der.total;
    const fortuneMois = ok && f0 > 0 && f1 > 0 ? (f1 / f0) ** (MOIS_J / jours) - 1 : null;
    const sg = v => `${v >= 0 ? '+' : ''}`, tx = v => `${sg(v)}${(v * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
    const du = `du ${new Date(prem.fin).toLocaleDateString('fr-FR')} au ${new Date(der.fin).toLocaleDateString('fr-FR')}`;
    const croissance = !ok ? '' : `<span class="tr-kpis">
        <span class="tr-kpi" title="Évolution du total (trésorerie + en vente) ${du} : ${fmtK(prem.total)} → ${fmtK(der.total)}, ramenée à un mois"><b class="${gainMois < 0 ? 'bad' : 'ok'}">${sg(gainMois)}${fmtK(gainMois)}</b><span class="muted"> / mois</span></span>
        ${rentaMois == null ? '' : `<span class="tr-kpi" title="Rentabilité du capital immobilisé ${du} : marge des ventes conclues (${fmtK(margePeriode)}) ramenée à un mois, divisée par le coût moyen des annonces en ligne (${fmtK(immoMoyen)})"><span class="muted">capital immobilisé </span><b class="${rentaMois < 0 ? 'bad' : 'ok'}">${tx(rentaMois)}</b><span class="muted"> / mois</span></span>`}
        ${fortuneMois == null ? '' : `<span class="tr-kpi" title="Croissance de ta fortune ${du}, taux composé mensuel : capital de départ ${fmtK(K0)} (réglages) + total, ${fmtK(f0)} → ${fmtK(f1)}"><span class="muted">fortune </span><b class="${fortuneMois < 0 ? 'bad' : 'ok'}">${tx(fortuneMois)}</b><span class="muted"> / mois</span></span>`}</span>`;
    const titre = x => F.grain === 'jour' ? new Date(x.fin).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
      : `fin ${F.grain === 'semaine' ? 'de la semaine du ' + new Date(x.d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) : g.titre(x.d)}`;
    const bulle = (x, k) => `<div class="gt-bulle ${k < n * 0.25 ? 'g' : k > n * 0.75 ? 'd' : ''}">
        <div class="gb-tete"><div class="gb-date">${titre(x)}</div>
          <div class="gb-kpis"><div><span>trésorerie</span><b class="${x.treso < 0 ? 'bad' : 'ok'}">${fmtK(x.treso)}</b></div><div><span>en vente</span><b class="warn">${fmtK(x.enVente)}</b></div><div><span>total</span><b>${fmtK(x.total)}</b></div></div></div>
        ${x.ouvertes.length ? `<div class="muted gb-plus">${x.ouvertes.length} annonce${x.ouvertes.length > 1 ? 's' : ''} en ligne</div>` : ''}</div>`;
    return `<div class="gr gr-large"><div class="gt-tete">${basculeGraph}<h4>Trésorerie cumulée</h4>
        <span class="muted small">trésorerie <b class="${der.treso < 0 ? 'bad' : 'ok'}">${fmtK(der.treso)}</b> · en vente <b class="warn">${fmtK(der.enVente)}</b> · total ${fmtK(der.total)}</span><span class="spacer"></span>
        <div id="bl-grain" class="seg small">${Object.entries(GRAINS).map(([k, v]) => `<button data-grain="${k}" class="${F.grain === k ? 'on' : ''}">${v.lib}</button>`).join('')}</div>${croissance}</div>
      <div class="gt"><div class="gt-axe"><div class="gt-axe-in">
          <span style="top:0">${fmtK(max)}</span>${min < 0 ? `<span style="top:${(100 * max / (max - min)).toFixed(1)}%">0</span><span style="top:100%">${fmtK(min)}</span>` : `<span style="top:50%">${fmtK(max / 2)}</span><span style="top:100%">0</span>`}</div></div>
        <div class="tr-zone">
          <svg class="tr-svg" viewBox="0 0 ${n} ${H}" preserveAspectRatio="none" aria-hidden="true">
            <defs><clipPath id="tr-pos"><rect x="0" y="0" width="${n}" height="${y(0)}"/></clipPath>
              <clipPath id="tr-neg"><rect x="0" y="${y(0)}" width="${n}" height="${H}"/></clipPath></defs>
            <path d="${zone(x => x.treso, () => 0)}" class="tr-treso" clip-path="url(#tr-pos)"/>
            <path d="${zone(x => x.treso, () => 0)}" class="tr-treso neg" clip-path="url(#tr-neg)"/>
            <path d="${zone(x => x.total, x => x.treso)}" class="tr-vente"/>
            <line x1="0" x2="${n}" y1="${y(0)}" y2="${y(0)}" class="tr-zero"/>
            <path d="${ligne(x => x.treso)}" class="tr-l-treso" clip-path="url(#tr-pos)"/>
            <path d="${ligne(x => x.treso)}" class="tr-l-treso neg" clip-path="url(#tr-neg)"/>
            <path d="${ligne(x => x.total)}" class="tr-l-total"/>
          </svg>
          <div class="tr-cols">${pts.map((x, k) => `<div class="gt-b tr-c">${bulle(x, k)}<span class="gt-l">${k % pas === 0 ? g.titre(x.d) : ''}</span></div>`).join('')}</div>
        </div></div>
      <p class="gr-leg"><i class="tr-i-treso"></i> trésorerie : CA encaissé − coûts payés (rouge sous zéro) <i class="tr-i-vente"></i> valeur des annonces en ligne <i class="tr-i-total"></i> total${coupe ? ` · ${MAX_BARRES} dernières périodes seulement` : ''} · survole pour le détail</p></div>`;
  })();

  // part des ventes selon le nombre de changements de prix avant la vente
  const graphChgts = (() => {
    if (!retenues.length) return '';
    const n = retenues.map(nbChangements);
    const tranches = [['0 changement', x => x === 0], ['1 changement', x => x === 1], ['2 changements', x => x === 2], ['3 et +', x => x >= 3]]
      .map(([t, f]) => [t, n.filter(f).length]);
    return `<div class="gr"><h4>Changements de prix avant la vente</h4>${tranches.map(([t, k]) => `<div class="gh" title="${k} vente${k > 1 ? 's' : ''}"><span class="gh-n">${t}</span><span class="gh-b"><i class="ch" style="width:${(100 * k / retenues.length).toFixed(1)}%"></i></span><b>${pct(k / retenues.length)}</b></div>`).join('')}</div>`;
  })();
  const graphItems = (() => {
    const top = [...parItem].sort((x, y) => y.margeTotale - x.margeTotale).slice(0, 8);
    if (!top.length) return '';
    const max = Math.max(...top.map(x => Math.abs(x.margeTotale)), 1);
    return `<div class="gr"><h4>Marge totale par équipement</h4>${top.map(x => `<div class="gh" title="${esc(x.nom)} : ${x.ventes} vente${x.ventes > 1 ? 's' : ''}, marge ${fmtK(x.margeTotale)} (${ctx.nomRatio()} ${ctx.rpct(x.rendement, x.margeTotale, x.prixMoyen * x.ventes)})">
      <span class="gh-n">${esc(x.nom)}</span><span class="gh-b"><i class="${x.margeTotale < 0 ? 'neg' : ''}" style="width:${(100 * Math.abs(x.margeTotale) / max).toFixed(1)}%"></i></span><b class="${x.margeTotale < 0 ? 'bad' : ''}">${fmtK(x.margeTotale)}</b></div>`).join('')}</div>`;
  })();
  const graphDelais = (() => {
    const d = retenues.filter(l => l.dateVente && l.dateMiseEnVente).map(l => (l.dateVente - l.dateMiseEnVente) / 864e5);
    if (!d.length) return '';
    const tranches = [['< 1 j', 0, 1], ['1 à 3 j', 1, 3], ['3 à 7 j', 3, 7], ['7 à 14 j', 7, 14], ['14 j et +', 14, Infinity]]
      .map(([t, a, z]) => [t, d.filter(x => x >= a && x < z).length]);
    return `<div class="gr"><h4>Délai de vente</h4>${tranches.map(([t, n]) => `<div class="gh" title="${n} vente${n > 1 ? 's' : ''} sur ${d.length}"><span class="gh-n">${t}</span><span class="gh-b"><i class="dl" style="width:${(100 * n / d.length).toFixed(1)}%"></i></span><b>${pct(n / d.length)}</b></div>`).join('')}</div>`;
  })();

  // ---- détail d'un équipement : ses ventes, avec actions ----
  const ouverts = (S.bilanOuverts ??= new Set());
  const etroit = $('body').ownerDocument.defaultView.matchMedia('(max-width: 560px)').matches;
  const venteHtml = l => {
    const m = marge(l), d = l.dateVente && l.dateMiseEnVente ? (l.dateVente - l.dateMiseEnVente) / 864e5 : null, edit = S.bilanEdit === l.uid;
    // infobulles : historique des prix (dates, montants, frais) et détail des coûts
    const nch = nbChangements(l), h = historiquePrix(l);
    const ligneTip = (lib, val, cls = '') => `<div class="tb-l ${cls}"><span>${lib}</span><b>${val}</b></div>`;
    const tipMarge = `<div class="tip-bulle"><div class="tb-t">Détail de la marge</div>
      ${ligneTip('Prix de vente', fmt(l.prix))}
      ${ligneTip('Craft', `− ${fmt(l.coutCraft ?? 0)}`, 'moins')}
      ${ligneTip(nch ? 'Mise en vente et changements' : 'Mise en vente', `− ${fmt(l.frais ?? 0)}`, 'moins')}
      ${ligneTip('FM', `− ${fmt(l.coutFm ?? 0)}`, 'moins')}
      <div class="tb-l tb-total"><span>Marge</span><b class="${m >= 0 ? 'ok' : 'bad'}">${fmt(m)} <small title="${ctx.nomRatio(true)}">${ctx.rpct(rendement(l), m, l.prix)}</small></b></div></div>`;
    const tipChg = nch ? `<div class="tip-bulle"><div class="tb-t">Historique des prix</div>
      <div class="tb-l tb-th"><span>date</span><span>prix</span><span>frais</span></div>
      ${h.map((x, k) => `<div class="tb-l tb-3${k === h.length - 1 ? ' tb-dernier' : ''}"><span>${dateCourte(x.date)}${k ? '' : ' <em>initial</em>'}</span><b>${fmt(x.prix)}</b><span class="muted">${k ? fmt(l.changements[k - 1].frais) : '–'}</span></div>`).join('')}</div>` : '';
    return `<tr class="bv"><td>${dateCourte(l.dateMiseEnVente)}</td><td>${dateCourte(l.dateVente)}</td>
      <td class="r">${fmtK(l.prix)}</td><td class="r"><span class="ib"><span class="souligne ${m >= 0 ? 'ok' : 'bad'}">${fmtK(m)}</span> <span class="muted" title="${ctx.nomRatio(true)}">${ctx.rpct(rendement(l), m, l.prix)}</span>${tipMarge}</span></td>
      <td class="r">${nch ? `<span class="ib"><span class="souligne">${nch}</span>${tipChg}</span>` : '<span class="muted">0</span>'}</td><td class="r">${jours(d)}</td>
      <td class="r bv-act"><button class="link small" data-bedit="${l.uid}">${edit ? 'fermer' : 'modifier'}</button></td></tr>
      ${edit ? `<tr class="bv-edit"><td colspan="7">
        <div class="vt-meta"><label class="vf-date"><span>mis en vente le</span><input type="date" data-uid="${l.uid}" data-date="dateMiseEnVente" value="${jourIso(l.dateMiseEnVente)}"></label>
          <label class="vf-date"><span>vendu le</span><input type="date" data-uid="${l.uid}" data-date="dateVente" value="${jourIso(l.dateVente ?? Date.now())}"></label></div>
        ${histPrix(ctx, l)}
        <div class="vt-champs">${[['prix', 'Prix'], ['coutCraft', 'Craft'], ['frais', 'Mise en vente'], ['coutFm', 'FM']].map(([k, lib]) => champ(ctx, l, k, lib)).join('')}</div>
        <div class="row"><button class="secondary small" data-remettre="${l.uid}" title="Pas vendu finalement : la ligne repasse « En vente »">Remettre en vente</button><span class="spacer"></span>
          <button class="retirer" data-bsuppr="${l.uid}" title="Supprimer cette vente">✕</button></div></td></tr>` : ''}`;
  };

  const tete = COLONNES.map(([k, t, aide]) => `<th class="sort${k === 'nom' ? '' : ' r'}${F.tri === k ? ' on' : ''}" data-tri="${k}"${aide ? ` title="${aide}"` : ''}>${t}${F.tri === k ? (F.sens > 0 ? ' ▴' : ' ▾') : ''}</th>`).join('');
  const table = parItem.length ? `<table class="rt mois prix-items"><thead><tr>${tete}</tr></thead><tbody>
    ${parItem.map(p => { const it = items.get(p.id), ouvert = ouverts.has(p.id);
      return `<tr class="pi-l${ouvert ? ' ouvert' : ''}" data-pi="${p.id}"><td class="tn"><span class="chev" aria-hidden="true"></span>${icone(it?.iconId)}<span>${esc(p.nom)}</span></td>
        <td class="r">${p.ventes}</td><td class="r">${fmtK(p.prixMoyen)}</td>
        <td class="r"><b class="${p.margeMoyenne >= 0 ? 'ok' : 'bad'}">${fmtK(p.margeMoyenne)}</b> <span class="muted" title="${ctx.nomRatio(true)}">${ctx.rpct(p.rendement, p.margeMoyenne, p.prixMoyen)}</span></td>
        <td class="r ${p.margeTotale < 0 ? 'bad' : ''}">${fmtK(p.margeTotale)}</td><td class="r">${jours(p.delaiMoyen)}</td>
        <td class="r">${p.changementsMoyens.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}</td>
        <td class="r ${p.ecartMoyen < 0 ? 'bad' : ''}">${p.ecartMoyen ? `${p.ecartMoyen > 0 ? '+' : ''}${pct(p.ecartMoyen)}` : '0 %'}</td></tr>
        ${ouvert ? `<tr class="pi-det"><td colspan="${etroit ? 4 : COLONNES.length}"><table class="pi-t"><thead><tr><th>mis en vente</th><th>vendu le</th><th class="r">prix</th><th class="r">marge</th><th class="r" title="Changements de prix (détail au survol)">chgts</th><th class="r">délai</th><th></th></tr></thead><tbody>
          ${p.lignes.map(venteHtml).join('')}</tbody></table></td></tr>` : ''}`; }).join('')}
    </tbody></table>` : `<p class="muted small">${toutes.length ? 'Aucune vente avec ces filtres.' : 'Rien de vendu pour l\'instant. Dans l\'onglet Ventes, « Vendu » fait passer une ligne ici.'}</p>`;

  $('#bilan').innerHTML = `
    <div class="row small bl-filtres">
      <input id="bl-q" type="search" placeholder="Rechercher un équipement" value="${esc(F.q)}" autocomplete="off">
      ${calendrierHtml(F.plage, cal, esc)}
      ${menuHtml('bl-cat', F.cat ?? '', [{ v: '', lib: 'toutes catégories' }, { v: ARMES_CAT, lib: 'Armes (toutes)', logo: logoCategorie(S.catalogue, ARMES_CAT) },
        ...cats.map(c => ({ v: c, lib: c, logo: logoCategorie(S.catalogue, c) }))], esc, (S.menus ??= {}).ouvert === 'bl-cat', true)}
      ${F.q || F.cat ? '<button id="bl-raz" class="link small">effacer les filtres</button>' : ''}
    </div>
    <div class="kpis kpis3">
      <div class="kpi"><div class="v">${b.ventes}${filtre ? `<span class="muted small"> / ${toutes.length}</span>` : ''}</div><div class="l">ventes</div></div>
      <div class="kpi"><div class="v">${fmtK(b.ca)}</div><div class="l">chiffre d'affaires</div></div>
      <div class="kpi"><div class="v ${b.marge >= 0 ? 'ok' : 'bad'}">${fmtK(b.marge)}</div><div class="l">marge, ${ctx.nomRatio()} ${ctx.rpct(b.rendement, b.marge, b.ca)}</div></div>
    </div>
    ${b.ventes ? `<div class="kpis kpis3">
      <div class="kpi"><div class="v">${jours(b.delaiMoyen)}</div><div class="l">délai moyen de vente</div></div>
      <div class="kpi"><div class="v">${b.changementsMoyens.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}</div><div class="l">changements de prix par vente</div></div>
      <div class="kpi"><div class="v ${b.ecartMoyen < 0 ? 'bad' : ''}">${b.ecartMoyen > 0 ? '+' : ''}${pct(b.ecartMoyen)}</div><div class="l">écart moyen prix final / initial</div></div>
    </div>
    ${F.graph === 'treso' ? graphTreso : graphTemps}
    <div class="graphes">${graphItems}${graphChgts}${graphDelais}</div>` : ''}
    <h3>Par équipement</h3>
    ${table}
    ${parItem.length ? '<p class="muted small">Clic sur une ligne : ses ventes, avec « modifier » pour les dates, les chiffres, remettre en vente ou supprimer. Prix initial : celui d\'avant le premier « Prix modifié ».</p>' : ''}`;

  // ---- événements ----
  const set = (k, v) => { F[k] = v; ctx.sauverEtat(); ctx.renderTout(); };
  const qEl = $('#bl-q');
  qEl.oninput = () => { F.q = qEl.value; ctx.renderTout(); const n = $('#bl-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
  brancherCalendrier($('#bilan'), F.plage, cal, plage => set('plage', plage), () => ctx.renderTout());
  $$('#bl-grain [data-grain]').forEach(x => x.onclick = () => set('grain', x.dataset.grain));
  $$('#bl-graph [data-graph]').forEach(x => x.onclick = () => set('graph', x.dataset.graph));
  brancherMenu($('#bilan'), 'bl-cat', S.menus, v => set('cat', v), () => ctx.renderTout());
  const raz = $('#bl-raz'); if (raz) raz.onclick = () => { Object.assign(F, { q: '', cat: '', plage: { glissant: 30 } }); ctx.sauverEtat(); ctx.renderTout(); };
  $$('#bilan th[data-tri]').forEach(th => th.onclick = () => {
    const k = th.dataset.tri;
    F.sens = F.tri === k ? -F.sens : (k === 'nom' ? 1 : -1); F.tri = k; ctx.sauverEtat(); ctx.renderTout();
  });
  brancherChamps(ctx, '#bilan');
  $$('#bilan [data-pi]').forEach(tr => tr.onclick = () => { const id = +tr.dataset.pi; if (ouverts.has(id)) ouverts.delete(id); else ouverts.add(id); ctx.renderTout(); });
  $$('#bilan [data-bedit]').forEach(x => x.onclick = e => { e.stopPropagation(); S.bilanEdit = S.bilanEdit === x.dataset.bedit ? null : x.dataset.bedit; ctx.renderTout(); });
  $$('#bilan [data-remettre]').forEach(x => x.onclick = () => { remettreEnVente(S.base, x.dataset.remettre); S.bilanEdit = null; ctx.sauverBase(); ctx.toast('Remis en vente (onglet Ventes)'); ctx.renderTout(); });
  $$('#bilan [data-bsuppr]').forEach(x => x.onclick = async () => {
    if (!(await ctx.confirmer('Supprimer cette vente ? Elle disparaît du bilan.', { ok: 'Supprimer' }))) return;
    supprimerLigne(S.base, x.dataset.bsuppr); S.bilanEdit = null; ctx.sauverBase(); ctx.renderTout();
  });
}
