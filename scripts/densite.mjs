// Densité de l'HDV : nombre d'objets échangeables du jeu par catégorie et par niveau.
// Sert au plan de scan à estimer combien d'objets l'HDV affiche pour un filtre (catégories + tranche de niveau).
// Usage seul : node scripts/densite.mjs   (complète data/catalogue.json sans le régénérer)

import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const API = 'https://api.dofusdb.fr';

// typeIds : { typeId: nom de catégorie } → { nom: { niveau: nombre } }
export async function densite(typeIds) {
  const out = {};
  for (const [typeId, nom] of Object.entries(typeIds)) {
    const parNiveau = out[nom] ??= {};
    for (let skip = 0; ; skip += 50) {
      const url = `${API}/items?typeId=${typeId}&$limit=50&$skip=${skip}&$select[]=level&$select[]=exchangeable&$select[]=isSaleable`;
      const r = await fetch(url);
      if (!r.ok) throw new Error(`${r.status} sur ${url}`);
      const { data, total } = await r.json();
      for (const o of data) if (o.exchangeable !== false && o.isSaleable !== false) parNiveau[o.level] = (parNiveau[o.level] ?? 0) + 1;
      if (skip + 50 >= total) break;
    }
  }
  return out;
}

// typeId → nom de catégorie, pour tous les objets du catalogue (équipements et ressources)
export const typesDuCatalogue = c => Object.fromEntries([...c.items, ...Object.values(c.ressources)].filter(o => o.typeId != null).map(o => [o.typeId, o.type]));

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const c = JSON.parse(await readFile('data/catalogue.json', 'utf8'));
  c.densite = await densite(typesDuCatalogue(c));
  await writeFile('data/catalogue.json', JSON.stringify(c, null, 1));
  console.log(`densité : ${Object.keys(c.densite).length} catégories → data/catalogue.json`);
}
