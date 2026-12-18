// Langue de l'interface (spec §20 point 37) : anglais par défaut, français au choix (sélecteur en haut à droite).
//
// Règle d'écriture, partout dans site/ :
//   tr('Texte français', 'English text')    → le texte de la langue choisie ;
//   loc(objet, 'name')                       → objet.name_en en anglais s'il existe, sinon objet.name (catalogue).
// Jamais d'appel à tr() au chargement d'un module (constantes) : la langue peut changer pendant l'exécution, et
// dans l'application elle n'est connue qu'après persist.js (la clé « mem.lang.v1 » est recopiée comme les autres
// « mem.* »). Écrire des fonctions ou des getters : const TXT = { get hello() { return tr('Bonjour', 'Hello'); } }.
//
// Pur côté Node : sans localStorage (tests unitaires), la langue est l'anglais, sauf useLang('fr').
export const LANG_KEY = 'mem.lang.v1';
export const LANGS = [{ id: 'en', label: 'English' }, { id: 'fr', label: 'Français' }];
export const DEFAULT_LANG = 'en';

let forced = null;
const valid = (l) => (l === 'fr' || l === 'en' ? l : null);

function stored() {
  try { return valid(JSON.parse(globalThis.localStorage?.getItem(LANG_KEY) ?? 'null')); } catch { return null; }
}

export function lang() { return forced ?? stored() ?? DEFAULT_LANG; }

export function setLang(l) {
  const v = valid(l) ?? DEFAULT_LANG;
  try { globalThis.localStorage?.setItem(LANG_KEY, JSON.stringify(v)); } catch { /* stockage indisponible */ }
  if (globalThis.document) document.documentElement.lang = v;
  return v;
}

// Pour les tests (Node) : impose une langue sans stockage ; useLang(null) revient au stockage.
export function useLang(l) { forced = valid(l); }

export const tr = (fr, en) => (lang() === 'fr' ? fr : en);

export function loc(obj, field) {
  if (!obj) return '';
  if (lang() === 'en') { const v = obj[`${field}_en`]; if (v !== undefined && v !== null && v !== '') return v; }
  return obj[field];
}
