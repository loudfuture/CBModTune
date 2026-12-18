// Saves des loadouts (spec §20 point 36) — logique pure, sans DOM ni catalogue, testée dans tests/loadout.test.mjs.
//
// Un loadout = un preset (vanilla, essentials, complete…) ou Custom (aucun preset, clé « custom »).
// Un « état » = ce que l'utilisateur règle dans un loadout : les mods cochés (graphismes compris), les variantes,
// le mode graphique. Épinglés, exclus et choix d'installation restent communs à tous les loadouts.
// Quand l'utilisateur quitte un loadout qu'il a modifié, son état est gardé avec la « base » (l'état juste après
// l'avoir choisi) : profile.loadoutSaves = { clé: { mine, base } }. Au retour, si sa version diffère de la version
// d'origine, il choisit l'une ou l'autre.

const uniqSorted = (a) => [...new Set(a)].sort();

export const loadoutKey = (presetId) => presetId || 'custom';

export function takeState(p) {
  return { selection: uniqSorted(p.selection ?? []), variants: { ...(p.variants ?? {}) }, gfxMode: p.gfxMode ?? null };
}

// Nombre de changements entre deux états : un mod coché ou décoché = 1 ; une variante différente sur un mod coché
// des deux côtés = 1 (absente = variante par défaut). Le nom du mode graphique seul ne compte pas : ses mods le disent.
export function changeCount(a, b, defaultVariant = () => null) {
  const A = new Set(a.selection), B = new Set(b.selection);
  let n = 0;
  for (const id of A) if (!B.has(id)) n++;
  for (const id of B) if (!A.has(id)) n++;
  const v = (s, id) => s.variants?.[id] ?? defaultVariant(id) ?? null;
  for (const id of A) if (B.has(id) && v(a, id) !== v(b, id)) n++;
  return n;
}

// En quittant le loadout `key` : si l'état actuel diffère de la base, il devient la save (et écrase l'ancienne) ;
// sinon rien ne change — une save gardée alors qu'on avait pris la version d'origine reste disponible.
export function leaveLoadout(saves, key, current, base, defaultVariant) {
  if (!base || changeCount(current, base, defaultVariant) === 0) return saves;
  return { ...saves, [key]: { mine: current, base } };
}

// Combien de changements « Reprendre ma version » apporterait par rapport à la version d'origine (0 : rien à proposer).
// fit : ajuste la save à l'état actuel avant de comparer (épinglés, exclus, liste du preset).
export function resumeChanges(saves, key, origin, defaultVariant, fit = (x) => x) {
  const s = saves?.[key];
  return s ? changeCount(fit(s.mine), origin, defaultVariant) : 0;
}

// « Reprendre ma version » : la save sort de la liste, elle redevient l'état actif (gardée de nouveau au départ).
export function popSave(saves, key) {
  if (!saves?.[key]) return { save: null, saves };
  const { [key]: save, ...rest } = saves;
  return { save, saves: rest };
}

// Relecture prudente (profil gardé ou importé). known = { keys, isMod(id), isVariant(id, v), isMode(m) }.
export function sanitizeState(x, known) {
  if (!x || typeof x !== 'object' || !Array.isArray(x.selection)) return null;
  const variants = Object.fromEntries(Object.entries(x.variants && typeof x.variants === 'object' ? x.variants : {})
    .filter(([id, v]) => known.isMod(id) && known.isVariant(id, v)));
  return { selection: uniqSorted(x.selection.filter((id) => typeof id === 'string' && known.isMod(id))), variants, gfxMode: known.isMode(x.gfxMode) ? x.gfxMode : null };
}

export function sanitizeSaves(x, known) {
  const out = {};
  if (!x || typeof x !== 'object' || Array.isArray(x)) return out;
  for (const [k, s] of Object.entries(x)) {
    if (!known.keys.includes(k) || !s || typeof s !== 'object') continue;
    const mine = sanitizeState(s.mine, known), base = sanitizeState(s.base, known);
    if (mine && base) out[k] = { mine, base };
  }
  return out;
}
