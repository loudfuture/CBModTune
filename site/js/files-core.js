// Guide des fichiers d'un mod : à quoi sert chaque fichier de sa page Nexus, et ce qui est coché d'avance.
// Partie PURE (aucun DOM, aucun réseau), testée par tests/files.test.mjs. Spec §20 point 42.
// Nexus ne dit que « principal / optionnel / divers » : le rôle est lu dans le NOM du fichier, sur le PC de
// l'utilisateur. C'est un conseil, pas une vérité : tout reste visible et modifiable, et un doute n'est jamais
// caché (section « À toi de voir »).
import { visibleFiles } from './nexus.js';
import { tr } from './i18n.js';

export const RULES = 2; // change quand les règles changent : les options sont alors redemandées une fois

const fold = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tight = (s) => fold(s).replace(/ /g, '');
const nameOf = (f) => String(f?.name ?? f?.file_name ?? '');
// « NightCityAllies » et « TranslationKit » se lisent comme des mots séparés.
const words = (s) => fold(String(s ?? '').replace(/([a-z])([A-Z])/g, '$1 $2'));
const cat = (f) => String(f.category_name ?? '').toUpperCase() || ({ 1: 'MAIN', 2: 'UPDATE', 3: 'OPTIONAL', 5: 'MISCELLANEOUS' }[f.category_id] ?? '');

// ---------------------------------------------------------------- langues

// Européennes d'abord, comme affichées. [code, nom dans la langue, mots reconnus (sans accents)]
const LANG_TABLE = [
  ['en', 'English', 'english anglais eng'],
  ['fr', 'Français', 'french francais francaise francaises vf'],
  ['de', 'Deutsch', 'german deutsch deutsche allemand'],
  ['es', 'Español', 'spanish espanol espagnol castellano latam'],
  ['it', 'Italiano', 'italian italiano italien'],
  ['pt', 'Português', 'portuguese portugues portugais brazilian brasileiro ptbr'],
  ['pl', 'Polski', 'polish polski polskie polonais'],
  ['nl', 'Nederlands', 'dutch nederlands neerlandais'],
  ['cs', 'Čeština', 'czech cestina tcheque'],
  ['hu', 'Magyar', 'hungarian magyar hongrois'],
  ['ro', 'Română', 'romanian romana roumain'],
  ['ru', 'Русский', 'russian русскии русский russe'],
  ['uk', 'Українська', 'ukrainian українська ukrainien'],
  ['tr', 'Türkçe', 'turkish turkce turc'],
  ['ja', '日本語', 'japanese 日本語 japonais'],
  ['ko', '한국어', 'korean 한국어 coreen'],
  ['zh', '中文', 'chinese 中文 简体中文 繁體中文 chinois'],
  ['ar', 'العربية', 'arabic العربية arabe'],
  ['th', 'ไทย', 'thai ไทย thailandais'],
];
export const MOD_LANGS = LANG_TABLE.map(([id, label], i) => ({ id, label, european: i < 13 }));
const WORD_TO_LANG = new Map(LANG_TABLE.flatMap(([id, , w]) => w.split(' ').map((x) => [fold(x), id])));
// Codes à deux lettres : en majuscules et seuls (« [FR] », « - DE »), ou une locale (« pt-BR »). « it » n'en est pas un.
const CODES = { EN: 'en', FR: 'fr', DE: 'de', ES: 'es', IT: 'it', PT: 'pt', BR: 'pt', PL: 'pl', NL: 'nl', CZ: 'cs', CS: 'cs', HU: 'hu', RO: 'ro', RU: 'ru', UA: 'uk', TR: 'tr', JP: 'ja', JA: 'ja', KR: 'ko', KO: 'ko', CN: 'zh', ZH: 'zh', AR: 'ar', TH: 'th' };
const ALL_LANGS = /\b(all languages|toutes les langues|multi ?lang(uage)?s?|multilingual|multilingue)\b/;

// Langues citées par un nom de fichier (codes), dans l'ordre de la table ; ['*'] = toutes.
export function fileLangs(name) {
  const w = words(name);
  const out = new Set();
  for (const x of w.split(' ')) if (WORD_TO_LANG.has(x)) out.add(WORD_TO_LANG.get(x));
  for (const m of String(name ?? '').matchAll(/(?<![\p{L}\p{N}])([a-zA-Z]{2})[-_]([a-zA-Z]{2})(?![\p{L}\p{N}])/gu)) {
    const [a, b] = [m[1].toUpperCase(), m[2].toUpperCase()];
    if (CODES[a] && (CODES[b] || ['US', 'GB', 'MX', 'TW'].includes(b))) out.add(CODES[a]);
  }
  for (const m of String(name ?? '').matchAll(/(?<![\p{L}\p{N}])([A-Z]{2})(?![\p{L}\p{N}])/gu)) if (CODES[m[1]]) out.add(CODES[m[1]]);
  if (/\beuropean languages?\b|\blangues europeennes\b/.test(w)) for (const l of MOD_LANGS) if (l.european) out.add(l.id);
  if (!out.size && ALL_LANGS.test(w)) return ['*'];
  return MOD_LANGS.map((l) => l.id).filter((id) => out.has(id));
}
export const langIdOf = (label) => WORD_TO_LANG.get(fold(label)) ?? null;
export const langLabel = (id) => MOD_LANGS.find((l) => l.id === id)?.label ?? id;

// Langues de départ : celles du PC connues, celle de l'interface, et l'anglais (secours). Rien n'est enregistré ici.
export function defaultLangs(system = [], ui = 'en') {
  const known = new Set(MOD_LANGS.map((l) => l.id));
  return [...new Set([...system.map((s) => String(s ?? '').slice(0, 2).toLowerCase()), ui, 'en'])].filter((x) => known.has(x));
}

// ---------------------------------------------------------------- lecture d'un nom

// Version du jeu écrite dans le nom, seulement si c'est dit (« for game 2.5 », « patch 2.31+ »).
export function nameBuilds(name) {
  return [...String(name ?? '').matchAll(/\b(?:game|patch|cyberpunk(?:\s*2077)?|cp\s?2077|for|pour)\s*(?:version|ver\.?|patch|v)?\s*v?([12]\.\d{1,2})(?![.\d])\s*(\+)?/gi)]
    .map((m) => ({ v: Number(m[1]), plus: !!m[2] }));
}
const buildFits = (builds, build) => builds.some((b) => b.v === Number(build) || (b.plus && Number(build) >= b.v));

const DEV = /\b(translation ?(kit|template|tool|tools)|translators?|templates?|examples?|samples?|modders?|modding|sdk|source ?(code|files?)|developers?|dev ?(kit|tools?)|debug|documentation|tutorial|psd|blender|wolvenkit project)\b/;
const COMPAT = /\b(compat|compatibility|compatible|compatibilite)\b/;
const EXTRA_MAIN = /\b(expansions?|extensions?|add ?ons?|addons?|extras?|dlc|modules?|packs?|optional)\b/;
const LANG_WORD = /\b(translations?|traductions?|languages?|langues?|lang|voices?|voix|vo|audio|dub|dubbed|subtitles?|sous titres|locali[sz]ation|locali[sz]ed|texts?|textes?|ubersetzung|traduccion|traduzione|traducao|tts|speech)\b/;
const VOICE = /\b(voices?|voix|vo|audio|dub|dubbed|tts|speech)\b/;
const TRANSLATION = /\b(translations?|traductions?|locali[sz]ation)\b/;
// Mots qui ne disent que la variante d'un même fichier.
const VARIANT = /\b(lite|light|full|low|medium|high|ultra|balanced|performance|quality|standard|default|regular|normal|1k|2k|4k|8k|512|1024|2048|4096|sd|hd|uhd)\b/g;
const NORMAL = /\b(standard|default|regular|normal|balanced|full|2k|2048)\b/;
const bare = (f) => fold(nameOf(f).replace(/\bv?\d+(\.\d+)+[a-z]?\b/gi, ' '));

const THEMES = [
  [/\b(characters?|personnages?|npcs?|companions? pack)\b/, () => tr('Personnages', 'Characters')],
  [/\b(locations?|lieux?|apartments?|aparments?|appartements?|places?|interiors?)\b/, () => tr('Lieux', 'Locations')],
  [/\b(animations?|poses?|emotes?)\b/, () => tr('Animations', 'Animations')],
  [/\b(vehicles?|cars?|bikes?|vehicules?)\b/, () => tr('Véhicules', 'Vehicles')],
  [/\b(outfits?|clothes|clothing|armou?r|vetements?|tenues?)\b/, () => tr('Tenues', 'Outfits')],
  [/\b(weapons?|armes?|guns?)\b/, () => tr('Armes', 'Weapons')],
  [/\b(sounds?|music|musique|sons?|radio)\b/, () => tr('Sons et musique', 'Sound and music')],
];

// Description Nexus d'un fichier (BBCode ou HTML) en texte simple.
export function plainText(s) {
  return String(s ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/\[\/?[a-z*][^\]]{0,200}\]/gi, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- le guide

// guide(files, ctx) → { sections, suggested, all, min, core, worth }
// ctx : { kind: 'mod' | 'framework', label (nom du mod), hints / avoid (choix pris / écartés du catalogue),
//         langs (langues de l'utilisateur), build (version du jeu), mods: () => noms des autres mods choisis }.
// sections : [{ id, title, why, one (un seul), none (« aucun » possible), folded, files: [{ file, on, note }] }]
// suggested : coché d'avance ; all : « Tout prendre » ; min : « Juste l'essentiel » ; core : le mod lui-même ;
// worth : y a-t-il quelque chose à décider ? Ordre : ce qui est sûr d'abord, ce qui ne sert pas replié en dernier.
export function guide(files, ctx = {}) {
  const list = visibleFiles(files);
  const hintLangs = (ctx.hints ?? []).map(langIdOf).filter(Boolean);
  const langs = hintLangs.length ? hintLangs : ctx.langs?.length ? ctx.langs : ['en'];
  const mainLang = langs.find((l) => l !== 'en') ?? 'en';
  const long = (a) => (a ?? []).filter((h) => !langIdOf(h)).map(fold).filter((h) => h.length >= 3);
  const hints = long(ctx.hints), avoid = long(ctx.avoid);
  const has = (f, l) => { const t = ` ${fold(`${nameOf(f)} ${f.file_name ?? ''}`)} `; return l.find((h) => t.includes(` ${h} `)) ?? null; };

  const roles = new Map(); // fichier → { id, title?, on, all, min, note?, group? }
  const set = (f, id, o = {}) => roles.set(f, { id, on: false, all: false, min: false, note: '', ...o });
  const left = () => list.filter((f) => !roles.has(f));
  const mains = () => left().filter((f) => cat(f) === 'MAIN');

  // Outils (CET, redscript…) et mod ajouté par un lien nxm collé (« loose » : l'utilisateur a choisi SON fichier) : le
  // fichier principal, le plus récent ; le reste n'est qu'à voir.
  if (ctx.kind === 'framework' || ctx.kind === 'loose') {
    const m = mains()[0];
    if (m) set(m, 'core', { on: true, all: true, min: true });
    for (const f of left()) set(f, 'ask');
    return finish(list, roles, true);
  }

  // 1. Pour les créateurs de mods.
  for (const f of list) if (cat(f) !== 'MAIN' && DEV.test(words(nameOf(f)))) set(f, 'dev');

  // 2. Une autre version du jeu que celle du profil (jamais au point de n'avoir plus de fichier principal).
  if (ctx.build) {
    const other = (f) => { const b = nameBuilds(nameOf(f)); return b.length > 0 && !buildFits(b, ctx.build); };
    const okMain = mains().some((f) => !other(f));
    for (const f of left()) if (other(f) && (cat(f) !== 'MAIN' || okMain)) set(f, 'build');
    const said = mains().filter((f) => !other(f) && nameBuilds(nameOf(f)).length);
    if (said.length) for (const f of mains()) if (!said.includes(f) && tight(nameOf(f).replace(/\(.*?\)/g, '')) === tight(ctx.label)) set(f, 'build');
  }

  // 3. Langues : un mot de langue ne compte que si le fichier parle bien de langue (sinon « Japanese Restaurant »).
  const spoken = left().filter((f) => cat(f) !== 'MAIN').map((f) => ({ f, l: fileLangs(nameOf(f)), w: words(nameOf(f)) })).filter((x) => x.l.length);
  const isLang = spoken.filter((x) => {
    if (LANG_WORD.test(x.w) || has(x.f, [...hints, ...avoid]) || x.l.length > 1) return true;
    const rest = x.w.split(' ').filter((t) => !WORD_TO_LANG.has(t) && !fold(ctx.label).split(' ').includes(t) && !/^(\d+|v|pack|file|version|[a-z]{2})$/.test(t));
    return rest.length === 0;
  });
  const covered = isLang.some((x) => x.l.includes(mainLang));
  for (const { f, l, w } of isLang) {
    if (has(f, avoid) && !has(f, hints)) { set(f, 'choice', { note: otherChoice(ctx, has(f, avoid)) }); continue; }
    const voice = VOICE.test(w) || !!has(f, hints);
    const mine = l[0] === '*' || l.some((x) => langs.includes(x));
    const on = l[0] === '*' ? !covered : voice ? mine : l.includes(mainLang);
    const note = l[0] === '*' ? '' : mine && !on ? tr('une seule traduction à la fois', 'one translation at a time') : '';
    set(f, mine ? 'lang' : 'lang-other', { on, all: on, min: on, note });
  }

  // 4. Selon les choix du catalogue (voix, variante…) ; les fichiers d'un choix écarté restent montrés à côté.
  for (const f of left()) {
    if (cat(f) === 'MAIN') continue;
    if (has(f, hints)) set(f, 'choice', { on: true, all: true, min: true });
    else if (has(f, avoid)) set(f, 'choice', { note: otherChoice(ctx, has(f, avoid)) });
  }

  // 5. Compatibilité avec un autre mod : utile seulement s'il est choisi.
  for (const f of left()) {
    if (cat(f) === 'MAIN' || !COMPAT.test(words(nameOf(f)))) continue;
    const t = tight(nameOf(f));
    const mod = (ctx.mods?.() ?? []).find((m) => tight(m).length >= 5 && tight(m) !== tight(ctx.label) && t.includes(tight(m)));
    set(f, 'compat', { on: !!mod, all: !!mod, note: mod ? tr(`tu as choisi ${mod}`, `you picked ${mod}`) : tr('seulement si tu as ce mod', 'only if you have that mod') });
  }

  // 6. Variantes d'un même fichier (« 2K / 4K », « Lite / Full ») : une seule.
  const byBase = new Map();
  for (const f of left()) {
    const b = bare(f).replace(VARIANT, ' ').replace(/\b(version|edition|main|file|textures?)\b/g, ' ').replace(/\s+/g, ' ').trim();
    byBase.set(b, [...(byBase.get(b) ?? []), f]);
  }
  let g = 0;
  for (const fs of byBase.values()) {
    const strong = fs.filter((f) => bare(f).match(VARIANT));
    if (fs.length < 2 || !strong.length || new Set(fs.map(bare)).size < fs.length) continue;
    const isCore = fs.some((f) => cat(f) === 'MAIN');
    const pick = fs.find((f) => has(f, hints)) ?? (isCore ? fs.find((f) => NORMAL.test(bare(f))) ?? fs[0] : null);
    g++;
    for (const f of fs) set(f, 'variant', { group: g, core: isCore, on: f === pick, all: f === pick, min: f === pick });
  }

  // 7. Le mod lui-même, et les autres fichiers principaux (extensions).
  const m = mains();
  const base = m.length === 1 && ![...roles.values()].some((r) => r.core) ? m : m.filter((f) => !EXTRA_MAIN.test(words(nameOf(f))));
  const core = base.find((f) => has(f, hints)) ?? base[0] ?? null;
  const haveCore = [...roles.values()].some((r) => r.core);
  if (core && !haveCore) {
    const b = ctx.build ? nameBuilds(nameOf(core)) : [];
    set(core, 'core', { on: true, all: true, min: true, core: true, note: b.length && !buildFits(b, ctx.build) ? tr(`écrit pour le jeu ${b[0].v}`, `written for game ${b[0].v}`) : '' });
  }
  for (const f of left().filter((x) => cat(x) === 'UPDATE')) set(f, 'core', { on: true, all: true, min: true });
  for (const f of m) if (!roles.has(f) && base.includes(f)) set(f, 'main2', { all: false });

  // 8. Le contenu en plus, par thème ; « divers » n'est pas coché d'avance mais reste bien visible.
  for (const f of left()) {
    const w = words(nameOf(f));
    const c = cat(f);
    const known = c === 'OPTIONAL' || c === 'MAIN';
    const theme = THEMES.find(([re]) => re.test(w));
    const vague = TRANSLATION.test(w);
    if (theme && !vague) set(f, 'theme', { title: theme[1](), on: known, all: true });
    else if (known && !vague) set(f, 'extra', { on: true, all: true });
    else set(f, 'ask', { all: !vague, note: vague ? tr('traduction, sans dire quelle langue', 'a translation, no language given') : '' });
  }
  return finish(list, roles, false);
}
const otherChoice = (ctx, h) => {
  const label = (ctx.avoid ?? []).find((x) => fold(x) === h) ?? h;
  return tr(`pour le choix « ${label} »`, `for the "${label}" choice`);
};

const TITLES = {
  core: () => [tr('Le mod', 'The mod'), ''],
  main2: () => [tr('Autres fichiers principaux', 'Other main files'), tr('l\'auteur en propose plusieurs : souvent un seul suffit', 'the author offers several: often one is enough')],
  variant: () => [tr('Choisis une version', 'Pick one version'), tr('le même fichier en plusieurs qualités', 'the same file in several qualities')],
  choice: () => [tr('Selon tes choix', 'Based on your choices'), ''],
  lang: () => [tr('Dans tes langues', 'In your languages'), ''],
  extra: () => [tr('Contenu en plus', 'Extra content'), ''],
  ask: () => [tr('À toi de voir', 'Up to you'), tr('l\'auteur les range dans « divers »', 'the author files these under "miscellaneous"')],
  compat: () => [tr('Compatibilité', 'Compatibility'), ''],
  'lang-other': () => [tr('Autres langues', 'Other languages'), ''],
  build: () => [tr('Pour une autre version du jeu', 'For another game version'), ''],
  dev: () => [tr('Pour les créateurs de mods', 'For mod authors'), tr('inutile pour jouer', 'not needed to play')],
};
const ORDER = ['core', 'variant', 'main2', 'choice', 'lang', 'theme', 'extra', 'ask', 'compat', 'lang-other', 'build', 'dev'];
const FOLDED = new Set(['lang-other', 'build', 'dev']);

function finish(list, roles, tool) {
  const map = new Map();
  for (const f of list) {
    const r = roles.get(f);
    const k = r.id === 'theme' ? `theme:${r.title}` : r.id === 'variant' ? `variant:${r.group}` : r.id;
    let s = map.get(k);
    if (!s) {
      const [title, why] = r.id === 'theme' ? [r.title, ''] : TITLES[r.id]();
      s = { id: r.id, key: k, title, why, one: r.id === 'variant', none: r.id === 'variant' && !r.core, folded: FOLDED.has(r.id), files: [] };
      map.set(k, s);
    }
    s.files.push({ file: f, on: r.on, note: r.note });
  }
  const pick = (p) => new Set(list.filter((f) => roles.get(f)[p]).map((f) => f.file_id));
  const sections = [...map.values()].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  return { sections, suggested: pick('on'), all: pick('all'), min: pick('min'), core: pick('core'),
    worth: !tool && sections.some((s) => !s.folded && !(s.id === 'core' && s.files.length === 1)) };
}

// ---------------------------------------------------------------- les cases, d'une lecture à l'autre

// Nouvelle liste Nexus : un fichier remplacé (file_updates de Nexus, en chaîne ; sinon même nom et même catégorie)
// passe sa case à son remplaçant. Avant, la case disparaissait avec l'ancien fichier et le mod restait décoché.
export function carryOver(ids, before, after) {
  const now = visibleFiles(after);
  const alive = new Set(now.map((f) => f.file_id));
  const next = new Map((after ?? []).flatMap((f) => (f.replaces ?? []).map((o) => [o, f.file_id])));
  const oldIds = new Set((before ?? []).map((f) => f.file_id));
  const out = new Set();
  for (const id of ids ?? []) {
    let x = id;
    for (let i = 0; i < 100 && !alive.has(x) && next.has(x); i++) x = next.get(x);
    if (!alive.has(x)) {
      const o = (before ?? []).find((f) => f.file_id === id);
      const twin = o && now.find((f) => !oldIds.has(f.file_id) && cat(f) === cat(o) && bare(f) === bare(o));
      if (!twin) continue;
      x = twin.file_id;
    }
    out.add(x);
  }
  return out;
}

// Le conseil a changé (langues, choix, nouvelle liste) : ce que l'ancien conseil avait coché suit le nouveau, ce que
// l'utilisateur a coché ou décoché lui-même reste. Sans ancien conseil (données d'avant ces règles) : le conseil,
// plus ce qui était coché, sauf ce qui est maintenant rangé comme inutile (autres langues…). Rend un nouveau Set.
export function resuggest(checked, before, g) {
  const out = new Set(checked ?? []);
  if (!before) {
    for (const s of g.sections) if (s.folded || s.one) for (const x of s.files) out.delete(x.file.file_id);
    for (const id of g.suggested) out.add(id);
    return out;
  }
  const was = new Set(before);
  for (const id of was) if (!g.suggested.has(id)) out.delete(id);
  for (const id of g.suggested) if (!was.has(id)) out.add(id);
  return out;
}
