// CBModTune — interface web (phase 0). Toute la logique de décision vit dans
// engine/engine.js ; ce fichier n'affiche que ce que le moteur calcule.
import * as E from '../engine/engine.js';
import { initUpdater, migrateExeName, relaunchApp } from './updater.js';
import { restoreLauncherStorage, resetEverything, saveLocation } from './persist.js';
import { inLauncher } from './updater.js';
import { settingsView, initSettings } from './nexus.js';
import { downloadsView, initDownloads, desiredFiles, modLangs } from './downloads.js';
import { MOD_LANGS } from './files-core.js';
import { initInstall, startSync, launchGame, gameFolderSection, installedSectionHtml, recapHtml, installedKeys, installedFiles, installBusy, gameIsRunning, gameItems, gameDir, freshGameView } from './install.js';
import { pendingChanges, actionState } from './sync-core.js';
import { loadoutKey, takeState, leaveLoadout, resumeChanges, popSave, sanitizeSaves, sanitizeState } from './loadout-core.js';
import { lang, setLang, tr, loc } from './i18n.js';

const STORE = 'mem.profile.v1';
const UISTORE = 'mem.ui.v1';
const PROFILE_SCHEMA = 1;

let idx = null;
let profile = null;
let recs = {};
let lastMs = 0;
let ui = { tab: 'modules', domain: 'population', selectedMod: null, scope: 'combo', sheet: null };

// ------------------------------------------------------------ utilitaires

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nm = (id) => E.modName(idx, id);
const names = (ids) => ids.map(nm).join(' + ');
const pct = (x) => (x === null || x === undefined ? tr('non évalué', 'not rated') : tr(`${Math.round(x * 100)} %`, `${Math.round(x * 100)}%`));
const range = (lo, hi, f = (x) => x) => (lo === hi ? f(lo) : `${f(lo)}–${f(hi)}`);
const dec2 = (x) => tr(x.toFixed(2).replace('.', ','), x.toFixed(2));
const tag = (text, tone = 'plain', title = '') => `<span class="tag ${tone}"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
const now = () => new Date().toISOString();
const fmtDate = (iso) => new Date(iso).toLocaleString(tr('fr-FR', 'en-US'), { dateStyle: 'short', timeStyle: 'short' });
const intentDomains = () => idx.cat.domains.filter((d) => d.intent);
// Textes du catalogue dans la langue choisie (champ « _en » en anglais, sinon le français) : site/js/i18n.js.
const domLabel = (d) => loc(d, 'label');
const domModule = (d) => loc(d, 'module') ?? loc(d, 'label');
const depLabel = (id) => (idx.deps.has(id) ? loc(idx.deps.get(id), 'label') : id);
const moduleIds = (d) => E.modulesMods(idx, d);
// Nom du profil affiché : le nom par défaut (« Mon profil » / « My profile », « Profil » / « Profile ») suit la langue
// tant que l'utilisateur ne l'a pas renommé. Les anciens noms par défaut (« Profil démo » des premières versions) sont
// affichés comme « Mon profil », sans réécrire ce qui est gardé.
const DEFAULT_NAMES = { 'Mon profil': 1, 'My profile': 1, 'Profil démo': 1, 'Profil demo': 1, 'Demo profile': 1, Profil: 2, Profile: 2 };
const profileName = (p = profile) => (DEFAULT_NAMES[p.name] === 1 ? tr('Mon profil', 'My profile') : DEFAULT_NAMES[p.name] === 2 ? tr('Profil', 'Profile') : p.name);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const uniq = (a) => [...new Set(a)];
const sEn = (n) => (n === 1 ? '' : 's'); // pluriel anglais : « 0 mods », « 1 mod » (le français garde « 0 mod »)

function store(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* stockage indisponible : on continue sans */ } }
function load(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
function save() { store(STORE, profile); store(UISTORE, { tab: ui.tab, domain: ui.domain, scope: ui.scope }); }
function journal(type, text) { profile.journal.unshift({ date: now(), type, text, catalog_version: idx.cat.catalog_version, engine_version: E.ENGINE_VERSION }); }
function download(name, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ------------------------------------------------------------ profil

const PINNED_DEFAULT = 'nexus:cyberpunk2077:35436'; // AI Companions — cas fondateur (§1)

const DEFAULT_PRESET = 'essentials';
const DEFAULT_GFX = 'essential'; // mode « Beau »

function defaultProfile() {
  const p = {
    schema: PROFILE_SCHEMA, name: tr('Mon profil', 'My profile'), build: idx.cat.game.default_build,
    installed: [PINNED_DEFAULT], selection: [PINNED_DEFAULT], pinned: [PINNED_DEFAULT], excluded: [],
    journal: [], variants: {}, gpu: 'auto', gfxMode: null,
    installChoices: {}, installedDeps: [], lastInstall: null,
    loadoutSaves: {}, loadoutBase: null,
  };
  profile = p;
  journal('création', tr('Profil créé. AI Companions est noté installé et toujours gardé.', 'Profile created. AI Companions is marked installed and always kept.'));
  // Au départ : preset ESSENTIALS et graphismes « Beau » (demande de l'utilisateur, 18/12/2026, §20 point 29).
  if (presets().some((x) => x.id === DEFAULT_PRESET)) applyPreset(DEFAULT_PRESET); else autoSelect();
  applyMode(DEFAULT_GFX, false);
  p.loadoutBase = takeState(p);
  journal('proposition', tr(`ESSENTIALS et graphismes ${modeName(DEFAULT_GFX)} cochés. Rien n'est installé.`, `ESSENTIALS and ${modeName(DEFAULT_GFX)} graphics checked. Nothing is installed.`));
  return p;
}

// Les anciens profils peuvent contenir un champ « snapshots » (écran Évolution, retiré) : il est ignoré.
function sanitizeProfile(p) {
  if (!p || p.schema !== PROFILE_SCHEMA) return null;
  const known = (a) => (Array.isArray(a) ? uniq(a.filter((id) => idx.mods.has(id))) : []);
  return {
    schema: PROFILE_SCHEMA,
    name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 60) : tr('Profil', 'Profile'),
    build: idx.cat.game.builds.includes(p.build) ? p.build : idx.cat.game.default_build,
    installed: known(p.installed), selection: known(p.selection), pinned: known(p.pinned), excluded: known(p.excluded),
    journal: Array.isArray(p.journal) ? p.journal.slice(0, 200) : [],
    preset: p.preset === VANILLA.id || (idx.cat.presets ?? []).some((x) => x.id === p.preset) ? p.preset : null,
    variants: Object.fromEntries(Object.entries(p.variants ?? {}).filter(([id, v]) => (idx.mods.get(id)?.variants ?? []).some((x) => x.name === v))),
    gpu: ['normal', 'premium'].includes(p.gpu) ? p.gpu : 'auto',
    gfxMode: p.gfxMode === VANILLA.id || (idx.domains.get('graphismes')?.modes ?? []).some((x) => x.id === p.gfxMode) ? p.gfxMode : null,
    installChoices: sanitizeChoices(p.installChoices),
    installedDeps: Array.isArray(p.installedDeps) ? uniq(p.installedDeps.filter((id) => idx.deps.has(id))) : [],
    lastInstall: sanitizeLastInstall(p.lastInstall),
    // Saves des loadouts (§20 point 36) : champ absent (ancien profil) = aucune save.
    loadoutSaves: sanitizeSaves(p.loadoutSaves, loadoutKnown()),
    loadoutBase: sanitizeState(p.loadoutBase, loadoutKnown()),
  };
}
function loadoutKnown() {
  return {
    keys: [VANILLA.id, ...presets().map((x) => x.id), loadoutKey(null)],
    isMod: (id) => idx.mods.has(id),
    isVariant: (id, v) => (idx.mods.get(id)?.variants ?? []).some((x) => x.name === v),
    isMode: (m) => m === VANILLA.id || gfxModes().some((x) => x.id === m),
  };
}

// Choix d'installation : mods, points de choix et options inconnus écartés. Le minimum (pick many) est vérifié par le moteur.
function sanitizeChoices(x) {
  const out = {};
  if (!x || typeof x !== 'object') return out;
  for (const [mid, chs] of Object.entries(x)) {
    const list = idx.mods.get(mid)?.install?.choices;
    if (!Array.isArray(list) || !chs || typeof chs !== 'object') continue;
    for (const [cid, v] of Object.entries(chs)) {
      const c = list.find((y) => y.id === cid);
      if (!c) continue;
      const ids = c.options.map((o) => o.id);
      const val = c.pick === 'one' ? (ids.includes(v) ? v : null) : Array.isArray(v) ? uniq(v.filter((o) => ids.includes(o))) : null;
      if (val !== null) (out[mid] ??= {})[cid] = val;
    }
  }
  return out;
}

// Dernier récap d'une VRAIE installation (install.js) : une photo en mots et en chemins, relue prudemment ;
// illisible, ou ancien récap d'essai (avant l'installation réelle) = oublié.
function sanitizeLastInstall(x) {
  if (!x || typeof x !== 'object' || x.real !== true || typeof x.date !== 'string' || Number.isNaN(Date.parse(x.date))) return null;
  const arr = (a, n = 500) => (Array.isArray(a) ? a.filter((y) => y && typeof y === 'object').slice(0, n) : []);
  const str = (v) => (typeof v === 'string' ? v.slice(0, 300) : '');
  const strs = (a) => (Array.isArray(a) ? a.map(str).filter(Boolean) : []);
  const num = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);
  const kind = (k) => (['framework', 'tool', 'mod'].includes(k) ? k : 'mod');
  return {
    date: x.date, real: true, gameDir: str(x.gameDir), backups: num(x.backups),
    stopped: x.stopped && typeof x.stopped === 'object' ? { label: str(x.stopped.label), why: str(x.stopped.why) } : null,
    done: arr(x.done).map((d) => ({ label: str(d.label), kind: kind(d.kind), key: str(d.key), file: str(d.file), part: d.part === true, count: num(d.count), skipped: num(d.skipped),
      files: arr(d.files, 300).map((f) => ({ to: str(f.to), replaced: f.replaced === true })) })),
    failed: arr(x.failed).map((f) => ({ label: str(f.label), file: str(f.file), why: str(f.why) })),
    removed: arr(x.removed).map((r) => ({ label: str(r.label), kind: kind(r.kind), file: str(r.file), count: num(r.count), kept: num(r.kept) })),
    notInstalled: arr(x.notInstalled).map((n) => ({ label: str(n.label), kind: kind(n.kind), why: str(n.why) })),
    deps: arr(x.deps).map((d) => ({ label: str(d.label), present: d.present === true, place: d.place === 'outside' ? 'outside' : 'game', neededBy: strs(d.neededBy) })),
    choices: arr(x.choices).map((c) => ({ modName: str(c.modName), label: str(c.label), selected: strs(c.selected), isDefault: c.isDefault === true })),
  };
}

// Cocher quoi que ce soit en Vanilla : on passe en Custom, sans rien cocher d'autre automatiquement.
function leaveVanilla() {
  if (!isVanilla() || !profile.selection.some((x) => !gfxIds().includes(x))) return;
  profile.preset = null;
  profile.loadoutBase = null; // Custom commence ici : au départ, comparé à sa version d'origine
  journal('preset', tr('Un mod coché : tu quittes Vanilla, passage en Custom.', 'A mod checked: leaving Vanilla, switching to Custom.'));
}

function applyCombo(domainId, mods, log = true) {
  leaveVanilla();
  const mine = moduleIds(domainId);
  profile.selection = uniq([...profile.selection.filter((id) => !mine.includes(id)), ...mods, ...profile.pinned]);
  if (log) journal('sélection', tr(`${domModule(idx.domains.get(domainId))} : mods cochés = ${names(mods) || 'aucun mod'}.`,
    `${domModule(idx.domains.get(domainId))}: mods checked = ${names(mods) || 'no mods'}.`));
}

// ------------------------------------------------------------ presets

// Un preset IMPOSE LA LISTE des mods disponibles. La sélection reste
// automatique : le moteur choisit les combos retenus parmi ces mods.
// Vanilla : le jeu de base, choix proposé en premier (Presets et Graphismes). Aucun mod coché,
// même les épinglés ; tous les mods restent visibles, sur OFF. Cocher un mod quitte Vanilla.
const VANILLA = { id: 'vanilla', name: 'Vanilla', mods: [] };
const isVanilla = (p = profile) => p.preset === VANILLA.id;
const presets = () => idx.cat.presets ?? [];
const presetOf = (p) => (isVanilla(p) ? VANILLA : presets().find((x) => x.id === p.preset) ?? null);
const activePreset = () => presetOf(profile);
// Mods disponibles : ceux du preset (plus les épinglés), sinon tout le catalogue.
// Les graphismes ont leurs propres modes : un preset ne les restreint pas.
const poolOf = (p) => (presetOf(p) && !isVanilla(p) ? uniq([...presetOf(p).mods, ...p.pinned, ...moduleIds('graphismes')]) : null);
const pool = () => poolOf(profile);
const engineProfile = () => ({ ...profile, pool: pool(), ...(isVanilla() ? { pinned: [] } : {}) });
const visibleIds = (d) => moduleIds(d).filter((id) => !pool() || pool().includes(id));

// Sélection automatique pour un profil donné (sans le modifier) : on garde les mods permis par
// le preset, puis point fixe, car chaque module dépend du reste du profil ; on itère jusqu'à stabilité.
// Sert à appliquer un preset et à remplir la grille de la page Presets.
function autoSelection(p) {
  if (isVanilla(p)) return [];
  const pl = poolOf(p);
  let sel = pl ? p.selection.filter((m) => pl.includes(m)) : [...p.selection];
  for (let pass = 0; pass < 4; pass++) {
    const before = [...sel].sort().join();
    for (const d of intentDomains().filter((x) => !isModes(x.id))) {
      const mine = moduleIds(d.id);
      const mods = E.recommend(idx, { ...p, selection: sel, pool: pl }, d.id)?.main?.mods ?? [];
      sel = uniq([...sel.filter((id) => !mine.includes(id)), ...mods, ...p.pinned]);
    }
    if ([...sel].sort().join() === before) break;
  }
  return sel;
}
function autoSelect() { profile.selection = autoSelection(profile); }

// Version d'origine d'un loadout pour un profil donné (sans le modifier) : ce que donne « Choisir ».
// Vanilla : rien de coché ; un preset ou Custom : la sélection automatique ; en sortant de Vanilla, les graphismes
// reprennent le mode conseillé (sinon ils restent tels quels). id : 'vanilla', un id de preset, '' ou null = Custom.
function originState(p, id) {
  if (id === VANILLA.id) return takeState({ selection: [], variants: withoutGfx(p.variants), gfxMode: VANILLA.id });
  const preset = presets().find((x) => x.id === id)?.id ?? null;
  let st = { selection: autoSelection({ ...p, preset }), variants: { ...p.variants }, gfxMode: p.gfxMode };
  if (isVanilla(p) && !st.selection.some((x) => gfxIds().includes(x))) st = withMode(st, recommendedMode());
  return takeState(st);
}

function applyPreset(id) {
  const st = originState(profile, id);
  const pr = id === VANILLA.id ? VANILLA : presets().find((x) => x.id === id) ?? null;
  Object.assign(profile, { preset: pr?.id ?? null, selection: st.selection, variants: st.variants, gfxMode: st.gfxMode });
  profile.loadoutBase = takeState(profile);
  const n = profile.selection.length;
  journal('preset', pr === VANILLA ? tr('Vanilla : le jeu de base, aucun mod coché (graphismes compris).', 'Vanilla: the base game, no mods checked (graphics included).') : pr
    ? tr(`Preset ${loc(pr, 'name')} : ${pr.mods.length} mods au choix. Choix conseillés cochés (${n} mods).`, `Preset ${loc(pr, 'name')}: ${pr.mods.length} mods to pick from. Recommended picks checked (${n} mods).`)
    : tr(`Custom : tous les mods au choix. Choix conseillés cochés (${n} mods).`, `Custom: every mod to pick from. Recommended picks checked (${n} mods).`));
}

// ------------------------------------------------------------ saves des loadouts (§20 point 36, loadout-core.js)
// En quittant un loadout modifié, sa version est gardée ; au retour, l'utilisateur choisit sa version ou l'origine.
// Épinglés, exclus et choix d'installation restent communs : une save reprise les respecte (fitState).
const presetIdOf = (key) => (key === loadoutKey(null) ? null : key);
const offerName = (id) => (id === VANILLA.id ? VANILLA.name : loc(presets().find((x) => x.id === id), 'name') || 'Custom');

function leaveCurrent() {
  const base = profile.loadoutBase ?? originState(profile, profile.preset);
  profile.loadoutSaves = leaveLoadout(profile.loadoutSaves, loadoutKey(profile.preset), takeState(profile), base, defaultVariant);
}

// Une save remise dans le loadout `id` : mods inconnus, exclus ou hors de la liste écartés, épinglés ajoutés (sauf Vanilla).
function fitState(st, id) {
  const p = { ...profile, preset: id };
  const pl = poolOf(p);
  let selection = st.selection.filter((m) => idx.mods.has(m) && !profile.excluded.includes(m) && (!pl || pl.includes(m)));
  if (!isVanilla(p)) selection = uniq([...selection, ...profile.pinned]);
  return takeState({ ...st, selection });
}

// Changements qu'apporterait « Reprendre ma version » par rapport à la version d'origine (0 : un seul bouton).
const resumeCount = (id, origin) => resumeChanges(profile.loadoutSaves, loadoutKey(id), origin, defaultVariant, (s) => fitState(s, id));

function resumePreset(id) {
  const key = loadoutKey(id), n = resumeCount(presetIdOf(key), originState(profile, presetIdOf(key)));
  const { save, saves } = popSave(profile.loadoutSaves, key);
  if (!save) return;
  const st = fitState(save.mine, presetIdOf(key));
  profile.loadoutSaves = saves;
  Object.assign(profile, { preset: presetIdOf(key), selection: st.selection, variants: st.variants, gfxMode: st.gfxMode });
  profile.loadoutBase = save.base;
  journal('preset', tr(`${offerName(presetIdOf(key))} : ta version reprise (${n} changement${n > 1 ? 's' : ''}).`,
    `${offerName(presetIdOf(key))}: your version resumed (${n} change${n > 1 ? 's' : ''}).`));
}

// ------------------------------------------------------------ graphismes : trois modes prédéfinis
// Le mode fixe la composition (mods + variantes). Cocher / décocher personnalise ; tout est recalculé.
const GFX = 'graphismes';
const isModes = (d) => idx.domains.get(d)?.decision === 'modes';
const gfxModes = () => idx.domains.get(GFX)?.modes ?? [];
const gfxIds = () => moduleIds(GFX);
const modeName = (id) => (id === VANILLA.id ? VANILLA.name : loc(gfxModes().find((x) => x.id === id), 'name') || id);
let detectedGpu;
function detectGpu() {
  if (detectedGpu !== undefined) return detectedGpu;
  detectedGpu = null;
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null;
    if (name && !/swiftshader|llvmpipe|software|basic render/i.test(name)) {
      const premium = /RTX\s*(30[89]0|40[789]0|4090|50[789]0|5090)|RX\s*79\d\d|RX\s*90\d\d/i.test(name);
      detectedGpu = { name, tier: premium ? 'premium' : 'normal' };
    }
  } catch { detectedGpu = null; }
  return detectedGpu;
}
const gpuTier = () => (profile.gpu === 'normal' || profile.gpu === 'premium' ? profile.gpu : detectGpu()?.tier ?? null);
const recommendedMode = () => (gpuTier() === 'premium' ? 'premium' : 'essential');
const defaultVariant = (id) => idx.mods.get(id)?.variants?.[0]?.name ?? null;

const withoutGfx = (v) => Object.fromEntries(Object.entries(v ?? {}).filter(([id]) => !gfxIds().includes(id)));
// Un état (sélection, variantes, mode) avec le mode graphique `id` : renvoie un nouvel état, ou null si mode inconnu.
function withMode(st, id) {
  const rest = st.selection.filter((x) => !gfxIds().includes(x));
  if (id === VANILLA.id) return { selection: rest, variants: withoutGfx(st.variants), gfxMode: VANILLA.id };
  const md = gfxModes().find((x) => x.id === id);
  if (!md) return null;
  const variants = withoutGfx(st.variants);
  for (const x of md.mods) if (x.variant) variants[x.mod] = x.variant;
  return { selection: uniq([...rest, ...md.mods.map((x) => x.mod)]), variants, gfxMode: md.id };
}
function applyMode(id, log = true) {
  const st = withMode(profile, id);
  if (!st) return;
  Object.assign(profile, st);
  if (!log) return;
  if (id === VANILLA.id) journal('graphismes', tr('Graphismes Vanilla : aucun mod graphique, l\'image du jeu de base.', 'Vanilla graphics: no graphics mods, the base game\'s look.'));
  else {
    const list = names(gfxModes().find((x) => x.id === id).mods.map((x) => x.mod));
    journal('graphismes', tr(`Mode ${modeName(id)} appliqué : ${list}.`, `${modeName(id)} mode applied: ${list}.`));
  }
}
function currentMode() {
  const sel = profile.selection.filter((x) => gfxIds().includes(x));
  if (!sel.length) return VANILLA;
  const v = (id) => profile.variants[id] ?? defaultVariant(id);
  return gfxModes().find((md) => sameSet(sel, md.mods.map((x) => x.mod)) && md.mods.every((x) => v(x.mod) === (x.variant ?? defaultVariant(x.mod)))) ?? null;
}
// Nom affiché du mode actuel ; un mélange à soi (aucun mode exact) : « Perso ».
const currentModeName = () => (currentMode() ? modeName(currentMode().id) : tr('Perso', 'Custom'));

// ------------------------------------------------------------ calcul

function recompute() {
  const t = performance.now();
  recs = {};
  for (const d of intentDomains().filter((x) => !isModes(x.id))) recs[d.id] = E.recommend(idx, engineProfile(), d.id);
  lastMs = performance.now() - t;
}

function update() { recompute(); save(); render(); }

// ------------------------------------------------------------ rendu général

// Textes de index.html (barre du haut) dans la langue choisie ; la liste des versions du jeu est refaite.
function staticTexts() {
  const l = lang();
  document.documentElement.lang = l;
  $('#lang-select').value = l;
  const cat = idx.cat;
  // La version par défaut est celle pour laquelle CBModTune est pensé (2.5) : dite dans la liste, sans phrase en plus.
  const buildLabel = (b) => (b === cat.game.default_build ? tr(`${b} · version prévue`, `${b} · intended version`) : tr(`${b} · ancienne`, `${b} · older`));
  $('#build-select').innerHTML = cat.game.builds.map((b) => `<option value="${esc(b)}">${esc(buildLabel(b))}</option>`).join('');
  $('#build-select').value = profile.build;
  $('#build-select').setAttribute('aria-label', tr('Version de ton jeu', 'Your game version'));
  $('[data-t-game]').textContent = tr('Ton jeu', 'Your game');
  $('.topbar .build').title = tr("CBModTune est pensé pour la version 2.5 de Cyberpunk 2077. Si ton jeu est plus ancien, choisis sa version : CBModTune écarte les mods qui n'y marchent pas.",
    "CBModTune is built for Cyberpunk 2077 version 2.5. If your game is older, pick its version: CBModTune sets aside the mods that don't work there.");
  $('[data-github]').textContent = tr('Page GitHub', 'GitHub page');
  $('#side').setAttribute('aria-label', tr('Navigation principale', 'Main navigation'));
  const x = $('#modal [data-close]'), close = tr('Fermer', 'Close');
  x.setAttribute('aria-label', close); x.title = close;
  $('meta[name="description"]')?.setAttribute('content', tr('Mod Experience Manager : choisir, télécharger et installer les mods de Cyberpunk 2077.',
    'Mod Experience Manager: pick, download and install Cyberpunk 2077 mods.'));
}

function render() {
  const scrolls = {};
  document.querySelectorAll('[data-scroll]').forEach((el) => { scrolls[el.dataset.scroll] = el.scrollTop; });
  $('#side').innerHTML = sidebar();
  const views = { profil: viewProfil, modules: viewModules, impact: viewImpact, presets: viewPresets, telechargements: downloadsView, reglages: () => settingsView(gameFolderSection()) };
  $('#view').innerHTML = views[ui.tab]();
  $('#statusbar').innerHTML = statusbar();
  staticTexts();
  document.querySelectorAll('[data-scroll]').forEach((el) => { if (scrolls[el.dataset.scroll]) el.scrollTop = scrolls[el.dataset.scroll]; });
  if (ui.sheet && $('#modal').open) { const y = $('#modal-body').scrollTop; $('#modal-body').innerHTML = sheetHtml(ui.sheet); $('#modal-body').scrollTop = y; }
}

// ------------------------------------------------------------ barre latérale
// En haut, hors modules : Vue d'ensemble, Presets, Graphismes. Puis les modules.
// Profil en lien discret en bas (Combinaisons retiré : on n'agit plus par là, §20 point 28).
function sidebar() {
  const cur = (on) => `aria-current="${on ? 'page' : 'false'}"`;
  const navDom = (d) => `<button class="snav-i" data-nav-domain="${d.id}" ${cur(ui.tab === 'modules' && ui.domain === d.id)}><span class="lbl">${esc(domLabel(d))}</span>${domainState(d)}</button>`;
  const withMods = idx.cat.domains.filter((d) => moduleIds(d.id).length);
  const gfx = withMods.filter((d) => isModes(d.id));
  const doms = withMods.filter((d) => !isModes(d.id)).map(navDom).join('');
  return `<div class="brand"><span class="logo">CBModTune</span><span class="game">Cyberpunk 2077</span></div>
    <nav class="snav">
      <button class="snav-i" data-tab="impact" ${cur(ui.tab === 'impact')}><span class="lbl">${tr('Vue d\'ensemble', 'Overview')}</span></button>
      <button class="snav-i" data-tab="presets" ${cur(ui.tab === 'presets')}><span class="lbl">Presets</span><span class="dn">${esc(activePreset() ? offerName(activePreset().id) : 'Custom')}</span></button>
      ${gfx.map(navDom).join('')}
      <div class="snav-h">Modules</div>
      ${doms}
    </nav>
    <div class="side-foot">
      <button class="slink" data-tab="profil" ${cur(ui.tab === 'profil')} title="${tr('Ton profil', 'Your profile')}">${esc(profileName())}</button>
      <button class="slink" data-tab="telechargements" ${cur(ui.tab === 'telechargements')}>${tr('Téléchargements', 'Downloads')}</button>
      <button class="slink" data-tab="reglages" ${cur(ui.tab === 'reglages')}>${tr('Réglages', 'Settings')}</button>
    </div>`;
}

// ------------------------------------------------------------ Delta Stats
// Une ligne par chose du jeu. Barre à 4 crans (Rien, Basique, Boosté, Max) :
// gris = jeu de base, vert = gagné, ambre = perdu, hachuré = pas encore noté.
// Le trait blanc marque TOUJOURS le niveau du jeu de base, au-dessus du remplissage.
// Les deux niveaux (jeu de base → avec tes mods) sont dans l'info-bulle de la barre, qui les montre déjà.

const W = (l) => `${(l / 3) * 100}%`;
const lv = (x) => (x.level === null ? tr(`${E.levelLabel(x.low)} à ${E.levelLabel(x.high)}`, `${E.levelLabel(x.low)} to ${E.levelLabel(x.high)}`) : E.levelLabel(x.level));
const lvTerm = (x) => (x.level === null ? `${E.levelTerm(x.low)}–${E.levelTerm(x.high)}` : E.levelTerm(x.level));
const dirWord = (d) => ({ up: tr('gagné', 'gained'), down: tr('perdu', 'lost'), same: tr('pareil', 'same'), unknown: tr('pas encore noté', 'not rated yet') }[d]);
const steps = (n) => tr(`${n} cran${n > 1 ? 's' : ''}`, `${n} step${n > 1 ? 's' : ''}`);
const upFirst = (t) => t.charAt(0).toUpperCase() + t.slice(1);

function deltaRow(cap, a, b, opts = {}) {
  const c = idx.caps.get(cap);
  const withLabel = opts.withLabel ?? tr('avec tes mods', 'with your mods');
  let dir = 'same';
  if (a.level === null || b.level === null) dir = 'unknown';
  else if (b.level > a.level) dir = 'up';
  else if (b.level < a.level) dir = 'down';
  const aL = a.level ?? a.low, bL = b.level ?? b.low;
  let fill = `<span class="b-base" style="width:${W(Math.min(aL, bL))}"></span>`;
  if (dir === 'up') fill += `<span class="b-gain" style="left:${W(aL)};width:${W(bL - aL)}"></span>`;
  if (dir === 'down') fill += `<span class="b-loss" style="left:${W(bL)};width:${W(aL - bL)}"></span>`;
  if (b.level === null) fill += `<span class="b-unk" style="left:${W(b.low)};width:${W(b.high - b.low)}"></span>`;
  const vText = lv(a), mText = lv(b);
  const badge = {
    up: `<span class="dd up" title="${esc(tr(`+${steps(bL - aL)} sur 4 : `, `+${steps(bL - aL)} out of 4: `) + [0, 1, 2, 3].map(E.levelLabel).join(', '))}">+${bL - aL}</span>`,
    down: `<span class="dd down" title="${esc(tr(`Baisse de ${steps(aL - bL)}`, `Down ${steps(aL - bL)}`))}">−${aL - bL}</span>`,
    same: `<span class="dd same" title="${tr('Pareil que le jeu de base', 'Same as the base game')}">${tr('pareil', 'same')}</span>`,
    unknown: `<span class="dd unknown" title="${tr('Pas encore noté : on donne une fourchette', 'Not rated yet: showing a range')}">?</span>`,
  }[dir];
  const sentence = opts.sentence === false ? '' : capSentence(c, b, opts.noBy);
  return `<div class="drow ${dir}">
      <span class="cap">${esc(loc(c, 'label'))}${opts.note ? `<small>${esc(opts.note)}</small>` : ''}</span>
      <span class="bar" title="${esc(tr(`Trait blanc : jeu de base (${vText}). ${upFirst(withLabel)} : ${mText}.`, `White line: base game (${vText}). ${upFirst(withLabel)}: ${mText}.`))}">
        <span class="track">${fill}<i style="left:33.33%"></i><i style="left:66.66%"></i></span>
        <i class="vmark" style="left:${W(aL)}" title="${esc(tr(`Jeu de base : ${vText}`, `Base game: ${vText}`))}"></i></span>
      <b class="lvl ${dir}" title="${esc(tr(`${withLabel} : ${mText} (${lvTerm(b)}) · ${dirWord(dir)}`, `${withLabel}: ${mText} (${lvTerm(b)}) · ${dirWord(dir)}`))}">${esc(mText)}</b>${badge}
      ${sentence ? `<span class="dnote">${esc(sentence)}</span>` : ''}
    </div>`;
}

// Une phrase grise : ce que le niveau veut dire en jeu, et quel mod l'apporte.
function capSentence(c, l, noBy = false) {
  const what = l.level === null ? '' : (c.anchor_only ? '' : loc(c, 'anchors')?.[l.level] ?? '');
  const by = l.winners.map((w) => (w.mod ? nm(w.mod) : tr(`${names(w.pair)} ensemble`, `${names(w.pair)} together`)));
  const unk = l.contributors.filter((x) => x.level === null && !l.winners.includes(x)).map((x) => nm(x.mod));
  const others = l.contributors.filter((x) => x.level !== null && !l.winners.includes(x)).map((x) => (x.mod ? nm(x.mod) : names(x.pair)));
  const parts = [];
  if (what) parts.push(what.charAt(0).toUpperCase() + what.slice(1));
  if (!noBy) parts.push(by.length ? tr(`Grâce à ${by.join(', ')}`, `Thanks to ${by.join(', ')}`) : tr('Vient du jeu de base', 'From the base game'));
  if (unk.length) parts.push(tr(`${unk.join(', ')} : pas encore noté`, `${unk.join(', ')}: not rated yet`));
  if (others.length) parts.push(tr(`${others.join(', ')} ${others.length > 1 ? 'font' : 'fait'} pareil : on ne compte pas deux fois`, `${others.join(', ')} ${others.length > 1 ? 'do' : 'does'} the same: not counted twice`));
  return parts.length ? parts.join('. ') + '.' : '';
}

// Légende, une fois par bloc : où est le jeu de base, ce que veulent dire les couleurs.
const deltaLegend = (withLabel = tr('avec tes mods', 'with your mods')) => `<div class="dlegend"><span><i class="lg-v"></i>${tr('trait blanc : jeu de base (sans mods)', 'white line: base game (no mods)')}</span><span><i class="lg-g"></i>${tr('gagné', 'gained')} ${esc(withLabel)}</span><span><i class="lg-l"></i>${tr('perdu', 'lost')}</span></div>`;

// Seules les lignes qui changent sont montrées (une ligne « pareil » n'aide pas à décider) ;
// la légende n'est affichée qu'une fois, sur Vue d'ensemble (legend: true).
function deltaBlock(groups, { legend = false } = {}) {
  const LA = E.effectiveLevels(idx, []);
  const LB = E.effectiveLevels(idx, profile.selection, profile.variants);
  const same = (cap) => LA.get(cap).low === LB.get(cap).low && LA.get(cap).high === LB.get(cap).high;
  const body = groups.filter((g) => g.caps.length).map((g) => {
    // L'histoire principale n'est qu'un repère : une ligne discrète, pas une barre, et seulement si elle change.
    if (g.caps.length === 1 && g.caps[0] === 'story.main') {
      const a = `<b>${esc(lv(LA.get('story.main')))}</b>`, b = `<b>${esc(lv(LB.get('story.main')))}</b>`;
      return same('story.main') ? '' : `<div class="dref" title="${tr('Campagne principale', 'Main campaign')}">${tr(`Histoire principale : jeu de base ${a} → avec tes mods ${b}`, `Main story: base game ${a} → with your mods ${b}`)}</div>`;
    }
    const shown = g.caps.filter((c) => !same(c));
    if (!shown.length) return '';
    return (g.title ? `<div class="dsep">${esc(g.title)}</div>` : '') +
      shown.map((cap) => deltaRow(cap, LA.get(cap), LB.get(cap), { note: g.note?.(cap) })).join('');
  }).join('');
  return body ? (legend ? deltaLegend() : '') + body : `<div class="dsame" data-delta-none>${tr('Rien ne change par rapport au jeu de base.', 'Nothing changes from the base game.')}</div>`;
}

// Référence unique : toujours comparé au jeu de base (vanilla, sans mod).
function moduleDeltaGroups(domainId) {
  const dom = idx.domains.get(domainId);
  const intentCaps = dom.intent ? dom.intent.caps.map((c) => c.cap) : [];
  const domainCaps = idx.cat.capabilities.filter((c) => c.domain === domainId && !intentCaps.includes(c.id)).map((c) => c.id);
  const LA = E.effectiveLevels(idx, []), LB = E.effectiveLevels(idx, profile.selection, profile.variants);
  const touched = uniq(moduleIds(domainId).flatMap((m) => idx.mods.get(m).claims.map((c) => c.cap)));
  // N'afficher que ce que les mods COCHÉS de ce module modifient eux-mêmes.
  const mineSel = moduleIds(domainId).filter((m) => profile.selection.includes(m));
  const outside = touched.filter((c) => !intentCaps.includes(c) && !domainCaps.includes(c) &&
    (LA.get(c).low !== LB.get(c).low || LA.get(c).high !== LB.get(c).high) &&
    LB.get(c).contributors.some((x) => mineSel.includes(x.mod)));
  return [
    { title: '', caps: intentCaps.length ? intentCaps : domainCaps },
    { title: tr('Autres choses de cette partie du jeu', 'Other things in this part of the game'), caps: intentCaps.length ? domainCaps : [] },
    { title: tr('Ça change aussi ailleurs', 'Also changes elsewhere'), caps: outside, note: (c) => domLabel(idx.domains.get(idx.caps.get(c).domain)) ?? '' },
    { title: '', caps: ['story.main'] },
  ];
}

const deltaSection = (domainId) => `<section class="sec delta-sec"><h2 title="${tr('Le jeu de base (sans mods) comparé au jeu avec tes mods', 'The base game (no mods) compared with the game with your mods')}">${tr('Ce qui change dans le jeu', 'What changes in the game')}</h2>
    <div class="delta">${deltaBlock(moduleDeltaGroups(domainId))}</div></section>`;

// ------------------------------------------------------------ écran Modules

// Avis sur chaque mod, par rapport au choix conseillé. Les codes du moteur ne changent pas ; seuls les mots affichés.
// Fonctions et non constantes : la langue peut changer pendant l'exécution (site/js/i18n.js).
const decisionLabel = (d) => (lang() === 'fr'
  ? { conflit: 'Se dispute', retenu: 'Choisi', ajoutable: 'En plus possible', incompatible: 'Ne marche pas', 'conflit suspecté': 'Dispute possible', redondant: 'Fait doublon', 'remplacé': 'Remplacé', exclu: 'Mis de côté', 'non évalué': 'Pas noté' }
  : { conflit: 'Clashes', retenu: 'Picked', ajoutable: 'Can add', incompatible: "Doesn't work", 'conflit suspecté': 'Possible clash', redondant: 'Duplicate', 'remplacé': 'Replaced', exclu: 'Set aside', 'non évalué': 'Not rated' })[d];
const decisionTerm = (d) => (lang() === 'fr'
  ? { conflit: 'conflit confirmé', retenu: 'retenu', ajoutable: 'ajoutable', incompatible: 'incompatible', 'conflit suspecté': 'conflit suspecté', redondant: 'redondant', 'remplacé': 'remplacé', exclu: 'exclu', 'non évalué': 'non évalué' }
  : { conflit: 'confirmed conflict', retenu: 'retained', ajoutable: 'addable', incompatible: 'incompatible', 'conflit suspecté': 'suspected conflict', redondant: 'redundant', 'remplacé': 'replaced', exclu: 'excluded', 'non évalué': 'not rated' })[d];
const DECISION_TONE = { conflit: 'bad', retenu: 'ok', ajoutable: 'active', incompatible: 'bad', 'conflit suspecté': 'warn', redondant: 'muted', 'remplacé': 'muted', exclu: 'muted', 'non évalué': 'warn' };
const fitLabel = (f) => ({ addable: tr('peut aller avec le choix conseillé', 'can go with the recommended pick'), avoid: tr('à éviter avec le choix conseillé', 'best avoided with the recommended pick') }[f]);
const STUDY_TONE = { 'Exceptionnelle': 'ok', 'Très forte': 'ok', 'Forte': 'ok', 'Bonne': 'plain', 'Moyenne': 'plain', 'Faible': 'muted', 'Dépassée': 'muted' };
// Le ton suit le mot français du catalogue (la clé) ; le mot affiché suit la langue (innovation_en).
const studyTag = (m) => (m.study ? `<span class="study-t ${STUDY_TONE[m.study.innovation] ?? 'plain'}" title="${esc(tr(`Innovation selon ton étude : ${loc(m.study, 'value')}`, `Innovation per your study: ${loc(m.study, 'value')}`))}">${esc(loc(m.study, 'innovation').toLowerCase())}</span>` : '');
const unknownWord = () => tr('on ne sait pas', 'unknown');
const requiresHtml = (m) => (m.requires === null || m.requires === undefined ? `<span class="warn">${unknownWord()}</span>` : esc(m.requires.map(depLabel).join(', ') || tr('rien', 'nothing')));
const chip = (id, cls = '') => `<button class="chip ${cls}" data-sheet="${id}" title="${esc(tr(`Fiche : ${nm(id)}`, `Details: ${nm(id)}`))}">${esc(nm(id))}</button>`;
// Coûts visuels du catalogue (nul / faible / moyen / élevé) dits avec des mots simples ; la valeur brute reste en infobulle.
const fpsWord = (x) => ({ nul: tr('ne perd rien', 'loses nothing'), faible: tr('perd un peu', 'loses a little'), moyen: tr('perd moyennement', 'loses some'), 'élevé': tr('perd beaucoup', 'loses a lot') }[x]);
const vramWord = (x) => ({ nul: tr('rien', 'none'), faible: tr('un peu', 'a little'), moyen: tr('pas mal', 'a fair amount'), 'élevé': tr('beaucoup', 'a lot') }[x]);
const fpsText = (x) => tr(`Fluidité : ${fpsWord(x) ?? unknownWord()}`, `Smoothness: ${fpsWord(x) ?? unknownWord()}`);
const vramText = (x, short = false) => tr(`${short ? 'Mémoire' : 'Mémoire de la carte graphique'} : ${vramWord(x) ?? unknownWord()}`,
  `${short ? 'Memory' : 'Graphics card memory'}: ${vramWord(x) ?? unknownWord()}`);

// Ce qui, dans la sélection, empêche l'installation : deux mods cochés qui se disputent, version non prise en charge.
function selectionBlockers() {
  const out = new Map();
  for (const p of E.pairsOf(idx, profile.selection)) {
    if (p.tech !== 'confirmed_conflict') continue;
    out.set(p.a, { kind: 'conflit', text: tr(`se dispute avec ${nm(p.b)}`, `clashes with ${nm(p.b)}`) });
    out.set(p.b, { kind: 'conflit', text: tr(`se dispute avec ${nm(p.a)}`, `clashes with ${nm(p.a)}`) });
  }
  for (const id of profile.selection) {
    if (E.versionStatus(idx, id, profile.build) === 'unsupported') out.set(id, { kind: 'incompatible', text: tr(`ne marche pas avec la version ${profile.build} du jeu`, `doesn't work with game version ${profile.build}`) });
  }
  return out;
}

function domainState(d) {
  // Graphismes : le nom du mode choisi (comme Presets affiche le nom du preset), pas un nombre.
  if (isModes(d.id)) return `<span class="dn" title="${tr('Mode graphique choisi', 'Graphics mode picked')}">${esc(currentModeName())}</span>`;
  if (!d.intent || !visibleIds(d.id).length) return '<span class="dn"></span>';
  const sel = profile.selection.filter((id) => moduleIds(d.id).includes(id));
  const rec = recs[d.id];
  const todo = rec?.main && !sameSet(sel, rec.main.mods);
  const n = sel.length, s = n > 1 ? 's' : '';
  const title = tr(`${n} mod${s} coché${s}${todo ? ' · ton choix n\'est pas celui conseillé' : ''}`, `${n} mod${sEn(n)} checked${todo ? ' · your pick isn\'t the recommended one' : ''}`);
  return `<span class="dn${todo ? ' todo' : ''}" title="${esc(title)}">${n}</span>`;
}

function contribBar(domainId, id) {
  const c = E.modContribution(idx, profile, domainId, id);
  if (!c) return '';
  if (c.blocked) {
    return `<span class="contrib" title="${esc(tr('Ce mod empêche de calculer la note : il ne marche pas avec la version du jeu, ou il se dispute avec un autre mod',
      "This mod keeps the score from being calculated: it doesn't work with the game version, or it clashes with another mod"))}"><span class="cbar"><i class="mid"></i></span><b class="bad">${tr('bloque', 'blocks')}</b></span>`;
  }
  const w = Math.min(50, Math.abs(c.delta) * 50 / 30);
  const cls = c.delta > 0 ? 'gain' : c.delta < 0 ? 'loss' : '';
  const n = Math.abs(c.delta), pts = tr(`${n} point${n > 1 ? 's' : ''}`, `${n} point${sEn(n)}`);
  const title = c.checked
    ? (c.delta >= 0 ? tr(`Coché : l'enlever ferait perdre ${pts}`, `Checked: removing it would lose ${pts}`) : tr(`Coché : l'enlever ferait gagner ${pts}`, `Checked: removing it would gain ${pts}`))
    : (c.delta >= 0 ? tr(`Pas coché : l'ajouter ferait gagner ${pts}`, `Not checked: adding it would gain ${pts}`) : tr(`Pas coché : l'ajouter ferait perdre ${pts}`, `Not checked: adding it would lose ${pts}`));
  return `<span class="contrib" title="${esc(title)}"><span class="cbar"><i class="mid"></i>${cls ? `<span class="${cls}" style="${c.delta > 0 ? `left:50%;width:${w}%` : `right:50%;width:${w}%`}"></span>` : ''}</span><b class="${cls}">${c.delta > 0 ? '+' : c.delta < 0 ? '−' : '±'}${n}</b></span>`;
}

// ------------------------------------------------------------ écran Graphismes (un seul écran de décision)
const COST_TONE = { moyen: 'warn', 'élevé': 'bad' };
const vramOf = (id) => E.variantOf(idx, id, profile.variants)?.vram ?? idx.mods.get(id).visual?.vram;
// Valeur brute du catalogue (nul / faible / moyen / élevé), montrée en infobulle : en anglais, ses équivalents.
const costRaw = (x) => (x === null || x === undefined ? '?' : tr(x, { nul: 'none', faible: 'low', moyen: 'medium', 'élevé': 'high' }[x] ?? x));

// Ce que le mod apporte DANS ce groupe : seul, partagé, ou déjà fait par un autre (pas d'addition naïve).
function gfxValue(id, L) {
  const own = [], shared = [], covered = new Set();
  for (const cl of E.claimsOf(idx, id, profile.variants)) {
    const e = L.get(cl.cap);
    if (cl.level === null || cl.level <= (e.vanilla ?? 0)) continue;
    const win = e.winners.map((w) => w.mod);
    const label = E.capLower(idx, cl.cap);
    if (!win.includes(id)) win.forEach((w) => covered.add(nm(w)));
    else if (win.length === 1) own.push(label);
    else { const w = win.filter((x) => x !== id).map(nm).join(', '); shared.push(tr(`${label} (avec ${w})`, `${label} (with ${w})`)); }
  }
  // Un mod qui apporte quelque chose à lui seul : rien à dire (la barre +N le montre) ; seuls les cas à surveiller sont écrits.
  if (own.length) return null;
  if (shared.length) return { tone: 'warn', text: tr(`À deux : ${shared.join(', ')}.`, `Shared: ${shared.join(', ')}.`) };
  const by = [...covered].join(', ');
  return { tone: 'bad', text: covered.size ? tr(`Fait doublon : ${by} le fait déjà.`, `Duplicate: ${by} already does it.`) : tr('N\'apporte rien de plus ici.', 'Adds nothing more here.') };
}

function gfxRow(id, L, inSel) {
  const m = idx.mods.get(id), v = m.visual ?? {};
  const variants = m.variants ?? [];
  const cond = loc(currentMode()?.mods.find((x) => x.mod === id), 'conditional');
  const vTitle = tr('Réglage du mod (variante)', 'Mod setting (variant)');
  const variant = !inSel || !variants.length ? '' : variants.length > 1
    ? `<select class="vsel" data-variant="${id}" aria-label="${esc(tr(`Réglage de ${m.name}`, `${m.name} setting`))}" title="${vTitle}">${variants.map((x) => `<option ${x.name === (profile.variants[id] ?? variants[0].name) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`
    : `<span class="vname" title="${vTitle}">${esc(variants[0].name)}</span>`;
  let value;
  if (inSel) { const g = gfxValue(id, L); value = g ? `<div class="gval ${g.tone}">${esc(g.text)}</div>` : ''; }
  else {
    const adds = E.claimsOf(idx, id, profile.variants).filter((cl) => cl.level > L.get(cl.cap).low).map((cl) => E.capLower(idx, cl.cap)).join(', ');
    value = `<div class="gval muted">${esc(adds ? tr(`Ajouterait : ${adds}.`, `Would add: ${adds}.`) : tr('N\'ajouterait rien de plus.', 'Would add nothing more.'))}</div>`;
  }
  const fps = `<span class="cost ${COST_TONE[v.fps] ?? ''}" title="${esc(tr(`FPS : ${costRaw(v.fps)} (estimation)`, `FPS: ${costRaw(v.fps)} (estimate)`))}">${esc(fpsText(v.fps))}</span>`;
  const vr = vramOf(id);
  const vram = `<span class="cost ${COST_TONE[vr] ?? ''}" title="${esc(tr(`Mémoire de la carte graphique (VRAM) : ${costRaw(vr)} (estimation)`, `Graphics card memory (VRAM): ${costRaw(vr)} (estimate)`))}">${esc(vramText(vr, true))}</span>`;
  return `<li class="gmod ${inSel ? 'on' : ''}">
    <input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} aria-label="${esc(tr(`Choisir ${m.name}`, `Pick ${m.name}`))}">
    <div class="gimp" title="${tr('À quel point ça se voit, sur 10 (ton estimation)', 'How visible it is, out of 10 (your estimate)')}">${v.impact ?? '?'}<small>/10</small></div>
    <div class="gbody">
      <div class="gname"><button class="linkbtn strong" data-sheet="${id}">${esc(m.name)}</button>${variant}${cond && inSel ? `<span class="cond" title="${esc(cond)}">${tr('sous condition', 'conditional')}</span>` : ''}</div>
      <div class="gimpr">${esc(loc(v, 'improves') ?? loc(m, 'role'))}</div>
      <div class="gmeta">${contribBar(GFX, id)}${fps}${vram}</div>
      ${value}
    </div></li>`;
}

function gfxRelations(sel) {
  const rels = idx.cat.relations.filter((r) => r.participants.every((p) => gfxIds().includes(p)) && r.participants.every((p) => sel.includes(p)));
  const st = (r) => (r.technical_status && r.technical_status !== 'unknown' ? ` <span class="${E.TECH[r.technical_status].tone}" title="${esc(E.TECH[r.technical_status].term)}">${esc(E.TECH[r.technical_status].label)}.</span>` : '');
  const comp = rels.filter((r) => r.kind === 'complements' || r.kind === 'synergy');
  const prio = rels.filter((r) => r.priority);
  const other = rels.filter((r) => !r.priority && !comp.includes(r));
  const fix = (r) => {
    const rv = r.requires_variant;
    if (!rv || (profile.variants[rv.mod] ?? defaultVariant(rv.mod)) === rv.variant) return '';
    const v = `<b>${esc(rv.variant)}</b>`, of = esc(nm(rv.mod));
    return `<div class="gwarn"><span>${tr(`Prends le réglage ${v} de ${of}`, `Use the ${v} setting of ${of}`)}</span><button class="btn small" data-set-variant="${rv.mod}" data-value="${esc(rv.variant)}">${tr('Appliquer', 'Apply')}</button></div>`;
  };
  const kindLabel = { overlap: tr('ils font en partie la même chose', 'they partly do the same thing'), replaces: tr('l\'un remplace l\'autre', 'one replaces the other'), conflict: tr('ils se disputent', 'they clash') };
  const and = (r) => esc(r.participants.map(nm).join(tr(' et ', ' and ')));
  const why = (r) => esc(loc(r, 'reason'));
  const Why = (r) => esc(upFirst(loc(r, 'reason') ?? '')); // après un point : majuscule
  return [
    ...prio.map((r) => { const a = `<b>${esc(nm(r.priority))}</b>`, b = esc(nm(r.participants.find((p) => p !== r.priority)));
      return `<li>${tr(`${a} passe avant ${b}.`, `${a} goes before ${b}.`)} <span class="faint">${Why(r)}.</span>${st(r)}${fix(r)}</li>`; }),
    ...comp.map((r) => `<li>${and(r)} ${tr('se complètent', 'complement each other')}. <span class="faint">${Why(r)}.</span>${st(r)}</li>`),
    ...other.map((r) => `<li>${and(r)}${tr(' :', ':')} <span class="faint">${why(r)}, ${esc(kindLabel[r.kind] ?? r.kind)}.</span>${st(r)}</li>`),
  ];
}

// Une « offre » à choisir : même composant pour les presets et les modes graphiques.
// Toute la carte est un bouton ; « Choisir » est visible tant qu'elle n'est pas active.
// resume (loadout gardé, §20 point 36) : la carte n'est plus un bouton mais porte deux boutons,
// « Reprendre ma version (N changements) » et « Version d'origine » (qui garde l'attribut de « Choisir »).
function offer({ attr, on, name, pitch, big, bigLabel, meta = '', title = '', resume = null }) {
  const body = `<span class="oname">${esc(name)}</span>
      <span class="opitch">${esc(pitch)}</span>
      <span class="obig">${big}<small>${esc(bigLabel)}</small></span>
      ${meta ? `<span class="ometa">${meta}</span>` : ''}`;
  if (resume && !on) {
    return `<div class="offer saved"${title ? ` title="${esc(title)}"` : ''}>${body}
      <span class="ochoices"><button class="ochoose resume" ${resume.attr}>${tr('Reprendre ma version', 'Resume my version')} <small>(${resume.n} ${tr(`changement${resume.n > 1 ? 's' : ''}`, `change${resume.n > 1 ? 's' : ''}`)})</small></button>
      <button class="ochoose" ${attr} aria-pressed="false">${tr('Version d\'origine', 'Original version')}</button></span>
    </div>`;
  }
  return `<button class="offer${on ? ' on' : ''}" ${attr} aria-pressed="${on}"${title ? ` title="${esc(title)}"` : ''}>${body}
      <span class="${on ? 'onow' : 'ochoose'}">${on ? tr('✓ ton choix actuel', '✓ your current pick') : tr('Choisir', 'Choose')}</span>
    </button>`;
}

function viewGraphics() {
  const dom = idx.domains.get(GFX);
  const cur = currentMode(), rec = recommendedMode(), tier = gpuTier(), gpu = detectGpu();
  const sel = profile.selection.filter((x) => gfxIds().includes(x));
  const L = E.effectiveLevels(idx, profile.selection, profile.variants);
  const fits = (md) => !tier || md.gpu === 'normal' || tier === 'premium';
  const tierWord = (g) => (g === 'premium' ? tr('très puissante', 'very powerful') : tr('normale', 'standard'));
  const card = (g) => tr(`carte graphique ${tierWord(g)}`, `${tierWord(g)} graphics card`);
  const vanilla = offer({ attr: `data-mode="${VANILLA.id}"`, on: cur?.id === VANILLA.id, name: VANILLA.name, pitch: tr('L\'image du jeu de base, sans aucun mod graphique.', 'The base game\'s look, with no graphics mods.'), big: 0, bigLabel: 'mods',
    meta: tr('toutes les cartes graphiques', 'all graphics cards') });
  const modes = vanilla + gfxModes().map((md) => offer({ attr: `data-mode="${md.id}"`, on: cur?.id === md.id, name: modeName(md.id), pitch: loc(md, 'summary'), big: md.mods.length, bigLabel: 'mods',
    meta: `${card(md.gpu)}${md.id === rec ? ` · <em class="ok">${tr('conseillé pour toi', 'recommended for you')}</em>` : ''}${!fits(md) ? ` · <em class="warn">${tr('carte trop faible', 'card too weak')}</em>` : ''}` })).join('');
  const opt = (v, text) => `<option value="${v}" ${profile.gpu === v ? 'selected' : ''}>${text}</option>`;
  const gpuLine = `<label class="gpu" title="GPU">${tr('Carte graphique', 'Graphics card')} ${gpu ? `<b>${esc(gpu.name)}</b>` : `<span class="faint">${tr('non trouvée', 'not found')}</span>`}
      <select id="gpu-select" aria-label="${tr('Puissance de la carte graphique', 'Graphics card power')}">${opt('auto', gpu ? tr(`auto : ${tierWord(gpu.tier)}`, `auto: ${tierWord(gpu.tier)}`) : tr('choisir…', 'choose…'))}${opt('normal', tr('Normale', 'Standard'))}${opt('premium', tr('Très puissante (path tracing)', 'Very powerful (path tracing)'))}</select></label>`;
  const from = profile.gfxMode ? esc(modeName(profile.gfxMode)) : '';
  const custom = cur ? '' : `<p class="note">${profile.gfxMode
    ? `${tr(`Ton propre mélange, parti de ${from}.`, `Your own mix, based on ${from}.`)} <button class="linkbtn" data-mode="${profile.gfxMode}">${tr(`Revenir au mode ${from}`, `Back to ${from} mode`)}</button>`
    : tr('Ton propre mélange.', 'Your own mix.')}</p>`;
  const byImpact = (a, b) => (idx.mods.get(b).visual?.impact ?? 0) - (idx.mods.get(a).visual?.impact ?? 0);
  const inList = sel.slice().sort(byImpact).map((id) => gfxRow(id, L, true)).join('');
  const outIds = gfxIds().filter((id) => !sel.includes(id)).sort(byImpact);
  const rels = gfxRelations(sel);
  return `<div class="modules"><div class="mmain gfx" data-scroll="mmain">
    <header class="mhead"><div><h1>${esc(domModule(dom))}</h1><p>${goal(dom)}</p></div>${gpuLine}</header>
    <div class="offers">${modes}</div>
    ${custom}
    <div class="mlayout">
      <section class="sec"><h2>${tr('Mods choisis', 'Picked mods')} <span>${sel.length}</span></h2>
        <ul class="glist">${inList || `<li class="empty">${tr('Aucun mod : jeu de base.', 'No mods: base game.')}</li>`}</ul>
        ${outIds.length ? `<details class="gout"><summary>${tr(`Pas choisis (${outIds.length})`, `Not picked (${outIds.length})`)}</summary><ul class="glist">${outIds.map((id) => gfxRow(id, L, false)).join('')}</ul></details>` : ''}
        ${rels.length ? `<h2 class="h2b" title="${tr('Quand deux mods touchent la même chose, l\'un doit passer en premier', 'When two mods touch the same thing, one has to go first')}">${tr('Qui passe avant qui', 'Who goes first')}</h2>
        <ul class="notes">${rels.join('')}</ul>` : ''}
      </section>
      ${deltaSection(GFX)}
    </div>
  </div></div>`;
}

// « Objectif : … » d'un module (texte du catalogue dans la langue choisie).
const backToReco = () => tr('Revenir au conseil', 'Back to recommended');
const goal = (dom) => (dom.intent ? esc(tr(`Objectif : ${loc(dom.intent, 'label')}`, `Goal: ${loc(dom.intent, 'label')}`)) : tr('Pas d\'objectif pour ce module.', 'No goal for this module.'));

function viewModules() {
  if (isModes(ui.domain)) return viewGraphics();
  const dom = idx.domains.get(ui.domain);
  const rec = recs[ui.domain];
  const head = `<header class="mhead"><div><h1>${esc(domModule(dom))}</h1>
      <p>${goal(dom)}</p></div>${dom.intent ? scoreBlock(rec) : ''}</header>`;
  const n = visibleIds(ui.domain).length, hidden = moduleIds(ui.domain).length - n;
  const pName = activePreset() ? offerName(activePreset().id) : '';
  const presetNote = activePreset() && hidden ? `<p class="note">${esc(tr(`Preset ${pName} : ${n} mod${n > 1 ? 's' : ''} ici, ${hidden} caché${hidden > 1 ? 's' : ''}.`, `Preset ${pName}: ${n} mod${sEn(n)} here, ${hidden} hidden.`))}</p>` : '';
  const h2 = `<h2>${tr('Les mods', 'The mods')}</h2>`;
  const mods = dom.intent && !n
    ? `<section class="sec">${h2}<p class="empty">${esc(tr(`Aucun mod de ce module dans le preset ${pName}. Choisis « Custom » dans Preset pour voir tous les mods.`, `No mods from this module in the ${pName} preset. Choose "Custom" in Presets to see every mod.`))}</p></section>`
    : `<section class="sec">${h2}${dom.intent ? recoLine(rec) : ''}${presetNote}${modTable(rec)}${dom.intent ? relNotes() : ''}</section>`;
  return `<div class="modules"><div class="mmain" data-scroll="mmain">${head}<div class="mlayout">${mods}${deltaSection(ui.domain)}</div></div></div>`;
}

// Note de TON choix dans ce module, avec un mot ; la note du choix conseillé en dessous si elle diffère.
function scoreBlock(rec) {
  const s = E.moduleScore(idx, profile, ui.domain), r = rec?.main?.score;
  // Un clic sur la note ouvre son détail (« Comment la note est calculée »), dit seulement dans l'info-bulle.
  const title = tr('Note de ton choix, sur 100, calculée par CBModTune. Elle ne dit pas si les mods marchent ensemble. Clique pour voir comment elle est calculée.',
    "Your pick's score, out of 100, calculated by CBModTune. It doesn't say whether the mods work together. Click to see how it's calculated.");
  const attrs = `title="${esc(title)}"${rec?.main ? ' data-score-detail role="button" tabindex="0"' : ''}`;
  const recd = (x) => tr(`conseillé : ${x}`, `recommended: ${x}`);
  // Choix bloqué (dispute ou version) : pas de note du tout, et on le dit en toutes lettres.
  if (!s) return `<div class="mscore blocked" ${attrs}><div><b>${tr('Pas de note', 'No score')}</b></div><small>${tr('à régler : dispute ou version', 'to fix: clash or version')}${r ? ` · ${recd(`${esc(E.fmtScore(r))}/100`)}` : ''}</small></div>`;
  const sub = r && E.fmtScore(r) !== E.fmtScore(s) ? `<small>${tr('ton choix', 'your pick')} · ${recd(esc(E.fmtScore(r)))}</small>` : '';
  return `<div class="mscore${s.low >= 70 ? ' good' : ''}" ${attrs}>
      <div><b>${esc(E.fmtScore(s))}</b><span>/100</span></div><em class="sword">${esc(E.scoreWord(s))}</em>${sub}</div>`;
}

// Le conseil tient en une phrase, au-dessus de la liste qu'il commente.
function recoLine(rec) {
  if (!rec?.main) return `<p class="reco bad">${tr('Aucun groupe de mods ne marche avec ces réglages.', 'No mod group works with these settings.')}</p>`;
  const m = rec.main;
  const sel = profile.selection.filter((id) => moduleIds(ui.domain).includes(id));
  const c = Math.round(m.C.low * 100);
  const what = m.mods.length ? `${m.mods.map((id) => `<b>${esc(nm(id))}</b>`).join(' + ')}. ${tr(`Ils font <b>${c} %</b> de l'objectif`, `They cover <b>${c}%</b> of the goal`)}` : tr('aucun mod, le jeu de base suffit', 'no mods, the base game is enough');
  const alts = rec.alternatives.length;
  return `<p class="reco">${tr('Conseillé : ', 'Recommended: ')}${what}. ${alts ? `<span class="reco-links"><button class="linkbtn" data-alternatives>${tr(`${alts} autre${alts > 1 ? 's' : ''} choix`, `${alts} other pick${alts > 1 ? 's' : ''}`)}</button></span>` : ''}
      ${sameSet(sel, m.mods) ? '' : `<button class="btn small" data-apply="main">${backToReco()}</button>`}</p>`;
}

// Sous la liste : les liens entre les mods cochés, en phrases.
function relNotes() {
  const mine = visibleIds(ui.domain), sel = profile.selection;
  const conflicts = E.pairsOf(idx, sel).filter((p) => p.tech === 'confirmed_conflict' && (mine.includes(p.a) || mine.includes(p.b)));
  const comp = idx.cat.relations.filter((r) => (r.kind === 'complements' || r.kind === 'synergy') && r.participants.every((p) => sel.includes(p)) && r.participants.some((p) => mine.includes(p)));
  // Une phrase courte par paire ; la raison et l'état technique restent dans l'info-bulle.
  const why = (r) => [loc(r, 'reason'), r.technical_status && r.technical_status !== 'unknown' ? tr(`Ils ${E.TECH[r.technical_status].label}`, `They ${E.TECH[r.technical_status].label}`) : ''].filter(Boolean).join('. ');
  const items = [
    ...conflicts.map((p) => {
      const r = p.rels.find((x) => x.technical_status === 'confirmed_conflict'), a = nm(p.a), b = nm(p.b);
      const reason = r ? loc(r, 'reason') : tr('ils ne marchent pas ensemble', 'they don\'t work together');
      return `<li class="bad">${esc(tr(`${a} et ${b} se disputent : ${reason}.`, `${a} and ${b} clash: ${reason}.`))}</li>`;
    }),
    ...comp.map((r) => `<li title="${esc(why(r))}">${esc(r.participants.map(nm).join(tr(' et ', ' and ')))} ${tr('se complètent', 'complement each other')}.</li>`),
  ];
  return items.length ? `<ul class="notes">${items.join('')}</ul>` : '';
}

function modTable(rec) {
  const ids = visibleIds(ui.domain);
  if (!ids.length) return `<p class="empty">${tr('Aucun mod dans ce module.', 'No mods in this module.')}</p>`;
  if (!ui.selectedMod || !ids.includes(ui.selectedMod)) ui.selectedMod = ids[0];
  const blkSel = selectionBlockers();
  const decision = (id) => {
    // Un mod COCHÉ qui bloque l'installation l'emporte sur son avis par rapport au conseil.
    if (blkSel.has(id)) { const b = blkSel.get(id); return { decision: b.kind, tone: 'bad', text: tr(`${b.text} : à décocher avant d'installer`, `${b.text}: uncheck before installing`) }; }
    return rec?.decisions.get(id) ?? { decision: 'non évalué', tone: 'warn', text: tr('module sans objectif', 'module without a goal') };
  };
  const order = ['conflit', 'retenu', 'ajoutable', 'conflit suspecté', 'incompatible', 'redondant', 'remplacé', 'exclu', 'non évalué'];
  const sorted = [...ids].sort((a, b) => order.indexOf(decision(a).decision) - order.indexOf(decision(b).decision));
  const rows = sorted.map((id) => {
    const m = idx.mods.get(id), d = decision(id);
    const inSel = profile.selection.includes(id), pinned = profile.pinned.includes(id);
    const sel = id === ui.selectedMod;
    const why = [
      esc(d.text.charAt(0).toUpperCase() + d.text.slice(1)),
      d.why ? esc(tr(`Pas choisi car : ${d.why}`, `Not picked because: ${d.why}`)) : '',
      m.study ? esc(tr(`ton étude : nouveauté ${loc(m.study, 'innovation').toLowerCase()}`, `your study: novelty ${loc(m.study, 'innovation').toLowerCase()}`)) : '',
    ].filter(Boolean).join(' · ');
    return `<tr class="mrow${sel ? ' sel' : ''}${inSel ? ' on' : ''}" data-select="${id}" tabindex="0" aria-selected="${sel}">
        <td class="c-check"><input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} ${pinned ? `disabled title="${tr('Toujours gardé (épinglé) : change-le dans sa fiche', 'Always kept (pinned): change it in its details')}"` : ''} aria-label="${esc(tr(`Choisir ${m.name}`, `Pick ${m.name}`))}"></td>
        <td class="c-mod"><button class="linkbtn name" data-sheet="${id}" title="${tr('Ouvrir la fiche', 'Open details')}">${esc(m.name)}</button>${pinned ? `<span class="pinmark" title="${tr('Épinglé', 'Pinned')}">${tr('toujours gardé', 'always kept')}</span>` : ''}<span class="role">${esc(loc(m, 'role'))}</span></td>
        <td class="c-contrib">${contribBar(ui.domain, id)}</td>
        <td class="c-choice"><span class="st ${DECISION_TONE[d.decision]}" title="${esc(`${d.text} (${decisionTerm(d.decision)})`)}">${esc(decisionLabel(d.decision).toLowerCase())}</span></td>
      </tr>${sel ? `<tr class="why-row"><td></td><td colspan="3">${why}</td></tr>` : ''}`;
  }).join('');
  return `<table class="mods"><thead><tr><th></th><th>Mod</th><th title="${esc(tr('Coché : points perdus si on l\'enlève. Pas coché : points gagnés si on l\'ajoute.', 'Checked: points lost if removed. Not checked: points gained if added.'))}">Points</th><th>${tr('Avis', 'Verdict')}</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// Fenêtre Détail : les six morceaux de la note, avec un vrai nom ; la lettre et le poids restent visibles.
function axes() {
  const hi = tr('plus c\'est haut, mieux c\'est', 'higher is better'), lo = tr('plus c\'est bas, mieux c\'est', 'lower is better');
  return [
    ['C', tr('Objectif atteint', 'Goal reached'), tr('couverture de l\'objectif', 'goal coverage'), hi],
    ['D', tr('Se voit souvent en jouant', 'Seen often while playing'), tr('profondeur / exposition utile', 'depth / useful exposure'), hi],
    ['E', tr('Preuves que ça marche', 'Proof it works'), tr('solidité des preuves du groupe', 'strength of the group\'s evidence'), hi],
    ['R', tr('Doublons', 'Duplicates'), tr('redondance résiduelle', 'residual redundancy'), lo],
    ['M', tr('Entretien', 'Upkeep'), tr('charge de maintenance', 'maintenance load'), lo],
    ['P', tr('Poids pour l\'ordinateur', 'Load on your PC'), tr('coût technique estimé', 'estimated technical cost'), lo],
  ];
}
const signed = (x, sign) => `${sign}${dec2(x)}`;

function scoreDetailHtml(m) {
  const w = E.SCORE_WEIGHTS;
  const val = { C: range(m.C.low, m.C.high, dec2), D: range(m.D.low, m.D.high, dec2), E: dec2(m.E), R: dec2(m.R), M: dec2(m.M), P: range(m.P.low, m.P.high, dec2) };
  const rows = axes().map(([k, name, term, hint]) => [k, name, term, hint, val[k], signed(w[k], 'CDE'.includes(k) ? '+' : '−')]);
  const score = `<b>${esc(E.fmtScore(m.score))}/100</b>, ${esc(E.scoreWord(m.score))}`, cov = esc(range(m.C.low, m.C.high, pct));
  const f = [w.C, w.D, w.E, w.R, w.M, w.P].map(dec2);
  return `<p class="lead">${tr('La note va de 0 à 100. Elle mélange six choses, chacune notée de 0 à 1. Elle ne dit pas si les mods marchent ensemble.',
    'The score goes from 0 to 100. It blends six things, each rated from 0 to 1. It doesn\'t say whether the mods work together.')}</p>
    <table class="t"><thead><tr><th>${tr('Ce qu\'on mesure', 'What we measure')}</th><th class="num">${tr('Valeur', 'Value')}</th><th class="num" title="${tr('Poids dans la note', 'Weight in the score')}">${tr('Compte pour', 'Counts for')}</th></tr></thead><tbody>${rows.map((r) => `<tr><td><b>${esc(r[1])}</b> <span class="faint" title="${esc(r[2])}">${r[0]}</span><small class="hint">${esc(r[3])}</small></td><td class="num">${esc(r[4])}</td><td class="num">${esc(r[5])}</td></tr>`).join('')}</tbody></table>
    <p class="lead" style="margin-top:10px">${tr(`Note : ${score} · objectif atteint à ${cov}${m.C.exact ? '' : ', une fourchette car une donnée manque'}.`,
    `Score: ${score} · goal reached at ${cov}${m.C.exact ? '' : ', a range because some data is missing'}.`)}</p>
    <p class="legend">${tr(`Formule : 100 × (${f[0]}·C + ${f[1]}·D + ${f[2]}·E − ${f[3]}·R − ${f[4]}·M − ${f[5]}·P), entre 0 et 100. Les poids ne sont pas encore réglés. Si deux groupes ont ${E.DECISION_MARGIN} points d'écart ou moins, on garde le plus court.`,
    `Formula: 100 × (${f[0]}·C + ${f[1]}·D + ${f[2]}·E − ${f[3]}·R − ${f[4]}·M − ${f[5]}·P), between 0 and 100. The weights aren't tuned yet. If two groups are ${E.DECISION_MARGIN} points apart or less, the shorter one wins.`)}</p>`;
}

// Gagné / perdu par rapport au choix conseillé, avec le niveau du jeu de base toujours cité.
function altGainText(rec, mods) {
  const cmp = E.compare(idx, uniq([...rec.fixed, ...rec.main.mods]), uniq([...rec.fixed, ...mods]));
  const LV = E.effectiveLevels(idx, []);
  const fmt = (r) => `${E.capLower(idx, r.cap)} (${lv(r.before)} → ${lv(r.after)}, ${tr('jeu de base : ', 'base game: ')}${lv(LV.get(r.cap))})`;
  return { gains: cmp.gains.map(fmt), losses: cmp.losses.map(fmt) };
}

function alternativesHtml(rec) {
  return `<p class="lead">${tr('D\'autres groupes possibles, comparés au choix conseillé.', 'Other possible groups, compared with the recommended pick.')}</p><ul class="alts">${rec.alternatives.map((a, i) => {
    const added = a.mods.filter((x) => !rec.main.mods.includes(x)), removed = rec.main.mods.filter((x) => !a.mods.includes(x));
    const { gains, losses } = altGainText(rec, a.mods);
    const diff = [added.length ? esc(tr(`Ajoute ${names(added)}.`, `Adds ${names(added)}.`)) : '', removed.length ? esc(tr(`Enlève ${names(removed)}.`, `Removes ${names(removed)}.`)) : ''].filter(Boolean).join(' ');
    const effect = [gains.length ? esc(tr(`Gagne : ${gains.join(', ')}.`, `Gains: ${gains.join(', ')}.`)) : '', losses.length ? esc(tr(`Perd : ${losses.join(', ')}.`, `Loses: ${losses.join(', ')}.`)) : ''].filter(Boolean).join(' ') || tr('Même résultat.', 'Same result.');
    return `<li><div class="chips">${a.mods.map((id) => chip(id)).join('<span class="plus">+</span>')}</div>
      <div class="ad">${diff ? `${diff} ` : ''}${effect} ${tr('Note : ', 'Score: ')}<b>${esc(E.fmtScore(a.score))}/100</b>, ${esc(E.scoreWord(a.score))}.</div>
      <div class="actions"><button class="btn small" data-apply="${i}" data-close-after>${tr('Choisir ce groupe', 'Pick this group')}</button></div></li>`;
  }).join('')}</ul>`;
}

// ------------------------------------------------------------ fiche d'un mod (inspecteur complet)

const together = () => tr('Ensemble :', 'Together:');
const KIND_TONE = { complements: 'ok', synergy: 'ok', overlap: 'muted', replaces: 'muted', technical: 'plain' };

function relItem(r, focus) {
  const others = r.participants.filter((p) => p !== focus);
  const pair = r.kind === 'replaces' ? tr(`${nm(r.direction)} remplace ${names(r.participants.filter((p) => p !== r.direction))}`, `${nm(r.direction)} replaces ${names(r.participants.filter((p) => p !== r.direction))}`) : `${nm(focus)} + ${names(others)}`;
  const k = E.RELATION_KINDS[r.kind];
  const tech = r.technical_status ?? 'unknown';
  const outside = others.filter((o) => !profile.selection.includes(o));
  return `<li>
    <div class="pair">${esc(pair)}${outside.length ? ` ${tag(tr('pas coché', 'not checked'), 'plain', tr('Hors sélection', 'Not in your selection'))}` : ''}</div>
    <div class="rel">${tag(k.label, KIND_TONE[r.kind], k.term)}${tr(' :', ':')} ${esc(loc(r, 'reason'))}</div>
    <div class="tech">${together()} ${tag(E.TECH[tech].label, E.TECH[tech].tone, E.TECH[tech].term)} · ${tr('preuve : ', 'evidence: ')}${r.evidence === 'demo-only' ? tr('non vérifiée', 'not verified') : esc(r.evidence ?? tr('aucune', 'none'))} · ${tr('touche à : ', 'affects: ')}${esc((r.scope ?? []).map((c) => E.capLower(idx, c)).join(', ') || tr('pas précisé', 'not specified'))}</div>
    ${r.kind === 'replaces' ? `<div class="hint">${tr('L\'un remplace l\'autre : ça ne veut pas dire qu\'ils se disputent.', 'One replaces the other: that doesn\'t mean they clash.')}</div>` : ''}
    ${r.kind === 'overlap' ? `<div class="hint">${tr('Ils font en partie la même chose : ça ne veut pas dire qu\'ils se disputent.', 'They partly do the same thing: that doesn\'t mean they clash.')}</div>` : ''}
  </li>`;
}

function sheetHtml(id) {
  const m = idx.mods.get(id);
  const pinned = profile.pinned.includes(id), excluded = profile.excluded.includes(id), inSel = profile.selection.includes(id);
  const dom = m.domains.find((d) => recs[d]) ?? m.domains[0];
  const d = recs[dom]?.decisions.get(id);
  // Ce que le mod change, seul, comparé au jeu de base : mêmes barres et même repère que partout.
  const LV = E.effectiveLevels(idx, []), LM = E.effectiveLevels(idx, [id], profile.variants);
  const caps = uniq(E.claimsOf(idx, id, profile.variants).map((c) => c.cap)).map((cap) => deltaRow(cap, LV.get(cap), LM.get(cap), { withLabel: tr('avec ce mod', 'with this mod'), noBy: true })).join('');
  const scope = `<span class="seg" role="group" aria-label="${tr('Portée', 'Scope')}">
      <button data-scope="combo" aria-pressed="${ui.scope === 'combo'}">${tr('Avec tes mods', 'With your mods')}</button>
      <button data-scope="mod" aria-pressed="${ui.scope === 'mod'}">${tr('Tous ses liens', 'All its links')}</button></span>`;
  let body;
  if (ui.scope === 'combo') {
    const partners = profile.selection.filter((x) => x !== id);
    const statuses = partners.map((p) => E.pairStatus(idx, id, p));
    const documented = statuses.filter((s) => s.documented).sort((a, b) => E.TECH[b.tech].severity - E.TECH[a.tech].severity);
    const undocumented = statuses.filter((s) => !s.documented);
    const items = documented.flatMap((s) => s.rels.map((r) => relItem(r, id)));
    if (undocumented.length) items.push(`<li><div class="pair">${tr('Aucun lien connu', 'No known link')}</div><div class="rel">${esc(undocumented.map((s) => nm(s.b)).join(', '))}</div>
      <div class="tech">${together()} ${tag(E.TECH.unknown.label, 'warn', E.TECH.unknown.term)}</div></li>`);
    const g = E.groupReserve(idx, [id, ...partners]);
    if (g && g.status !== 'tested_compatible') items.push(`<li><div class="pair">${tr(`Les ${partners.length + 1} mods ensemble`, `The ${partners.length + 1} mods together`)}</div><div class="tech">${tag(tr('jamais testés tous ensemble', 'never tested all together'), 'warn', tr('non certifié', 'not certified'))}</div></li>`);
    body = `<p class="intro">${inSel ? tr('Comparé à tes mods cochés.', 'Compared with your checked mods.') : tr('Comparé à tes mods cochés, comme s\'il était ajouté.', 'Compared with your checked mods, as if it were added.')}</p><ul class="assoc">${items.join('') || `<li class="empty">${tr('Aucun autre mod coché.', 'No other mod checked.')}</li>`}</ul>`;
  } else {
    const rels = idx.relsByMod.get(id) ?? [];
    body = rels.length ? `<ul class="assoc">${rels.map((r) => relItem(r, id)).join('')}</ul>` : `<div class="empty">${tr('Aucun lien connu avec d\'autres mods.', 'No known link with other mods.')}</div>`;
  }
  const vs = { supported: tr('oui, d\'après l\'auteur', 'yes, according to the author'), unknown: `<span class="warn">${unknownWord()}</span>`, unsupported: `<span class="bad">${tr('non', 'no')}</span>` }[E.versionStatus(idx, id, profile.build)];
  const link = m.nexus_id
    ? `<a href="https://www.nexusmods.com/cyberpunk2077/mods/${m.nexus_id}" target="_blank" rel="noopener noreferrer">${tr('page Nexus ↗', 'Nexus page ↗')}</a>`
    : `<span class="faint">${tr('pas de lien Nexus (numéro inconnu)', 'no Nexus link (ID unknown)')}</span>`;
  return `<div class="sheet-top">
      ${d ? `<p class="sheet-dec"><b class="${DECISION_TONE[d.decision]}" title="${esc(decisionTerm(d.decision))}">${decisionLabel(d.decision)}</b>${fitLabel(d.fit) ? `, <span class="fit ${d.fit}">${fitLabel(d.fit)}</span>` : ''} · <span class="sheet-why">${esc(d.text)}</span></p>` : ''}
      <p class="sheet-role">${esc(loc(m, 'role'))}</p>
      <dl class="kv">
        <dt>${tr('Version du mod', 'Mod version')}</dt><dd>${!m.release.version || m.release.version === 'DEMO' ? tr('inconnue', 'unknown') : esc(m.release.version)}</dd>
        <dt>${esc(tr(`Marche avec le jeu ${profile.build} ?`, `Works with game ${profile.build}?`))}</dt><dd>${vs}</dd>
        <dt title="${tr('Dépendances', 'Dependencies')}">${tr('A besoin de', 'Needs')}</dt><dd>${requiresHtml(m)}</dd>
        ${m.visual ? `<dt>${tr('Ce qui se voit', 'What you see')}</dt><dd>${m.visual.impact}/10${tr(' :', ':')} ${esc(loc(m.visual, 'improves'))}. <span title="FPS${tr(' :', ':')} ${esc(costRaw(m.visual.fps))}">${esc(fpsText(m.visual.fps))}.</span> <span title="VRAM${tr(' :', ':')} ${esc(costRaw(vramOf(m.id) ?? m.visual.vram))}">${esc(vramText(vramOf(m.id) ?? m.visual.vram))}.</span> <span class="faint">${tr('Ce sont des estimations.', 'These are estimates.')}</span></dd>` : ''}
        ${m.study ? `<dt>${tr('Ton étude', 'Your study')}</dt><dd>${tr('nouveauté', 'novelty')} ${studyTag(m)}. ${esc(loc(m.study, 'value'))}</dd>` : ''}
        ${m.note ? `<dt>${tr('À savoir', 'Good to know')}</dt><dd>${esc(loc(m, 'note'))}</dd>` : ''}
        <dt>${tr('Lien', 'Link')}</dt><dd>${link}</dd>
      </dl>
      <h3 class="sub">${tr('Ce qu\'il change, seul, dans le jeu', 'What it changes on its own in the game')}</h3>
      <div class="delta">${deltaLegend(tr('avec ce mod', 'with this mod'))}${caps}</div>
      <div class="row-actions">
        <button class="btn small" data-toggle-sheet="${id}" ${pinned ? 'disabled' : ''}>${inSel ? tr('Décocher', 'Uncheck') : tr('Cocher', 'Check')}</button>
        <button class="btn small" data-pin="${id}" title="${pinned ? tr('Désépingler', 'Unpin') : tr('Épingler', 'Pin')}">${pinned ? tr('Ne plus toujours garder', 'Stop always keeping') : tr('Toujours garder', 'Always keep')}</button>
        <button class="btn small" data-exclude="${id}" ${pinned ? 'disabled' : ''} title="${excluded ? tr('Réintégrer', 'Bring back') : tr('Exclure', 'Exclude')}">${excluded ? tr('Remettre', 'Put back') : tr('Mettre de côté', 'Set aside')}</button>
      </div></div>
    <h3 class="sub">${tr('Avec les autres mods', 'With the other mods')} ${scope}</h3>${body}`;
}

function openSheet(id) {
  ui.sheet = id;
  ui.selectedMod = idx.mods.get(id)?.domains.includes(ui.domain) ? id : ui.selectedMod;
  openModal(nm(id), sheetHtml(id));
}

// ------------------------------------------------------------ pied de fenêtre

// Ce que le moteur a besoin de savoir pour conseiller les choix d'installation : carte graphique et langue.
const installCtx = () => ({ gpuTier: gpuTier(), lang: modLangs().find((l) => l !== 'en') ?? 'en' });

// La barre d'action, la même sur tous les écrans (spec §20 point 32). Les boutons seuls disent si le jeu suit les
// choix de CBModTune : « Installer (N) », « Installer en + (N) », « Réinstaller (N) » (rose : il reste N changements) ou
// « ✓ Installé » et « Jouer » (vert : le jeu est exactement comme tes choix). Le calcul est dans sync-core.js.
let barMsg = null; // { error, settings?, downloads?, info? } : erreur rouge (ou info) d'un clic sur Installer / Jouer

// Ce qui est dans le jeu : manifestes de CBModTune dans l'application ; dans le navigateur, ce que le profil note installé.
function installedNow() {
  if (inLauncher()) return installedFiles();
  return [...profile.installed.map((key) => ({ key, fileId: null })), ...profile.installedDeps.map((id) => ({ key: `fw:${id}`, fileId: null }))];
}

function barState() {
  const installed = installedNow();
  const changes = pendingChanges(desiredFiles(gameItems(downloadItems())), installed ?? []);
  const blocking = E.preparePlan(idx, profile, installCtx()).blocking.length;
  return { changes, blocking, st: actionState(changes, { loading: installed === null, busy: installBusy(), running: gameIsRunning(), blocking, hasRecap: !!profile.lastInstall }) };
}

const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
function installButton(i) {
  const t = i.title ? ` title="${esc(i.title)}"` : '';
  if (i.state === 'done') {
    return `<button class="btn sb-done" data-install data-state="done" ${i.disabled ? 'aria-disabled="true"' : ''}${t}><span class="ck" aria-hidden="true">✓</span> ${esc(i.label)}</button>`;
  }
  const count = Number.isInteger(i.count) && i.count > 0
    ? ` <b class="cnt" aria-label="${esc(tr(plural(i.count, 'changement', 'changements'), plural(i.count, 'change', 'changes')))}">${i.count}</b>` : '';
  return `<button class="btn primary sb-install" data-install data-state="${i.state}" data-count="${i.count ?? ''}" ${i.disabled ? 'disabled' : ''}${t}><span class="lbl">${esc(i.label)}</span>${count}</button>`;
}
function playButton(p) {
  const cls = { quiet: 'btn quiet', normal: 'btn', go: 'btn go' }[p.tone] ?? 'btn';
  return `<button class="${cls} sb-play" data-play="${p.id}" ${p.disabled ? 'disabled' : ''}${p.title ? ` title="${esc(p.title)}"` : ''}>${p.id === 'play' ? '<span class="pl" aria-hidden="true">▶</span> ' : ''}${esc(p.label)}</button>`;
}

function statusbar() {
  const { blocking, st } = barState();
  const msg = barMsg ? `<div class="sb-msg notice ${barMsg.info ? '' : 'bad'}" role="${barMsg.info ? 'status' : 'alert'}" data-bar-msg="${barMsg.info ? 'info' : 'bad'}">
      <b class="${barMsg.info ? '' : 'bad'}">${esc(barMsg.error)}</b>
      ${barMsg.settings ? `<button class="btn small" data-tab="reglages">${tr('Ouvrir Réglages', 'Open Settings')}</button>` : barMsg.downloads ? `<button class="btn small" data-tab="telechargements">${tr('Ouvrir Téléchargements', 'Open Downloads')}</button>` : ''}
      <button class="linkbtn sb-msg-x" data-bar-msg-close aria-label="${tr('Fermer ce message', 'Close this message')}">${tr('Fermer', 'Close')}</button></div>` : '';
  const done = st.install.state === 'done';
  const buttons = done
    ? installButton(st.install) + st.play.map(playButton).join('')
    : st.play.map(playButton).join('') + installButton(st.install);
  return `${msg}<div class="facts">
      <span><b>${profile.selection.length}</b> ${tr('mods choisis', 'mods picked')}</span>
      ${blocking ? `<button class="sb-bad" data-problems>${tr(`${plural(blocking, 'problème', 'problèmes')} à régler`, `${plural(blocking, 'problem', 'problems')} to fix`)}</button>` : ''}
    </div>
    <div class="buttons sb-actions${done ? ' is-done' : ''}" data-bar="${done ? 'done' : 'pending'}">${buttons}</div>`;
}
function renderStatus() { if (idx && profile) $('#statusbar').innerHTML = statusbar(); }
function showBarMsg(r) { barMsg = r?.error ? r : null; renderStatus(); }

function doInstall(play) {
  barMsg = null;
  const ctx = () => { const i = E.resolveInstall(idx, profile, installCtx()); return { deps: i.deps, missing: i.missing, choices: i.choices }; };
  const p = startSync({ items: downloadItems, ctx, play });
  renderStatus();
  p.then((r) => { if (r?.error) showBarMsg(r); else renderStatus(); });
}
function doPlay() {
  barMsg = null;
  launchGame().then((r) => showBarMsg(r));
}

// ------------------------------------------------------------ modales

const closeFoot = () => `<button class="btn" data-close>${tr('Fermer', 'Close')}</button>`;
function openModal(title, body, foot = '') {
  if (!body.includes('sheet-top')) ui.sheet = null;
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = body;
  $('#modal-foot').innerHTML = foot;
  $('#modal-foot').hidden = !foot;
  const d = $('#modal');
  if (!d.open) d.showModal();
}

const loadWord = (x) => (x < 1 ? tr('léger', 'light') : x < 2.5 ? tr('moyen', 'medium') : tr('lourd', 'heavy'));
const loadLabel = (lo, hi) => (loadWord(lo) === loadWord(hi) ? loadWord(lo) : tr(`${loadWord(lo)} à ${loadWord(hi)}`, `${loadWord(lo)} to ${loadWord(hi)}`));
const maintWord = (x) => (x < 1 ? tr('peu', 'few') : x < 2.5 ? tr('moyen', 'some') : tr('beaucoup', 'many'));

function costOf(ids) {
  const mods = ids.map((id) => idx.mods.get(id));
  const known = mods.reduce((a, m) => a + (m.tech_cost ?? 0), 0);
  const unk = mods.filter((m) => m.tech_cost === null || m.tech_cost === undefined).length;
  return { low: known, high: known + 0.5 * unk, unknown: unk, maint: mods.reduce((a, m) => a + (m.maintenance ?? 0), 0) };
}

// Points de choix d'un mod (voix, langues…) : sous sa ligne, dans Téléchargements. Ils pré-cochent, par leur nom,
// les fichiers Nexus du mod qui leur correspondent (hints, downloads.js).
const placeWord = (p) => ({ game: tr('dans le jeu', 'in the game'), outside: tr('hors du jeu', 'outside the game') }[p]);
const optLabels = (c, ids) => c.options.filter((o) => ids.includes(o.id)).map((o) => o.label).join(' + ');

// compact : fenêtre des fichiers et étape options d'Installer (downloads.js) — sans la question ni les descriptions,
// la raison du conseil en une ligne ; noms de groupe à part (les mêmes choix sont aussi dans la page derrière).
function choiceHtml(c, compact = false) {
  const type = c.pick === 'one' ? 'radio' : 'checkbox';
  const name = `${compact ? 'icw' : 'ic'}-${c.mod}-${c.id}`;
  if (compact) {
    const opts = c.options.map((o) => `<label class="iopt${o.selected ? ' on' : ''}">
        <input type="${type}" name="${esc(name)}" value="${esc(o.id)}" data-ichoice-mod="${esc(c.mod)}" data-ichoice-id="${esc(c.id)}" ${o.selected ? 'checked' : ''}>
        <span class="ol"><span class="oname2">${esc(o.label)}${o.isDefaultOption ? ` <em class="ok">${tr('conseillé', 'recommended')}</em>` : ''}</span></span></label>`).join('');
    return `<div class="ichoice compact" data-ichoice-box="${esc(c.mod)}:${esc(c.id)}">
      <div class="iq"><b>${esc(c.label)}</b><span class="faint">${esc(c.why)}</span></div><div class="iopts">${opts}</div></div>`;
  }
  const opts = c.options.map((o) => {
    const req = o.requires.map((r) => { const d = idx.deps.get(r); return d ? `${loc(d, 'label')} (${placeWord(d.place)})` : r; });
    return `<label class="iopt${o.selected ? ' on' : ''}">
        <input type="${type}" name="${esc(name)}" value="${esc(o.id)}" data-ichoice-mod="${esc(c.mod)}" data-ichoice-id="${esc(c.id)}" ${o.selected ? 'checked' : ''}>
        <span class="ol"><span class="oname2">${esc(o.label)}${o.selected ? ` <em class="active">${tr('choisi', 'picked')}</em>` : ''}${o.isDefaultOption ? ` <em class="ok">${tr('conseillé pour toi', 'recommended for you')}</em>` : ''}</span>
        ${o.pitch ? `<small>${esc(o.pitch)}</small>` : ''}${req.length ? `<small>${esc(tr(`Demande en plus : ${req.join(', ')}.`, `Also needs: ${req.join(', ')}.`))}</small>` : ''}</span></label>`;
  }).join('');
  const many = c.pick === 'many' ? `<p class="faint ihint">${tr(`Tu peux en prendre plusieurs${c.min ? ` (au moins ${c.min})` : ''}.`, `You can pick several${c.min ? ` (at least ${c.min})` : ''}.`)}</p>` : '';
  const back = c.isDefault ? '' : ` ${tr('Tu as choisi autre chose.', 'You picked something else.')} <button class="linkbtn" data-ichoice-reset="${esc(c.mod)}" data-ichoice-id="${esc(c.id)}">${backToReco()}</button>`;
  return `<div class="ichoice">
      <div class="iq"><b>${esc(c.modName)}${tr(' :', ':')} ${esc(c.label)}</b><span class="iqq">${esc(c.question)}</span></div>
      <p class="iwhy">${tr('Conseillé pour toi : ', 'Recommended for you: ')}<b>${esc(optLabels(c, c.default))}</b>${tr(', car ', ', because ')}${esc(c.why)}.${back}</p>
      ${many}<div class="iopts">${opts}</div></div>`;
}

let choicesByMod = new Map(); // rempli par downloadItems()
function choicesHtml(item, compact = false) {
  const list = item.kind === 'mod' ? choicesByMod.get(item.key) ?? [] : [];
  if (compact) return list.length ? `<div class="opt-choices" data-opt-choices="${esc(item.key)}">${list.map((c) => choiceHtml(c, true)).join('')}</div>` : '';
  return list.length ? `<div class="dl-choices" data-dl-choices="${esc(item.key)}"><div class="dl-ch-h">${tr('Tes choix', 'Your choices')}</div>${list.map((c) => choiceHtml(c)).join('')}</div>` : '';
}

// Les choix d'un mod en une ligne, pour l'onglet Téléchargements (« Voix : Pocket · Packs de langue : English »).
function choicesSummary(item) {
  const list = item.kind === 'mod' ? choicesByMod.get(item.key) ?? [] : [];
  return list.map((c) => `${c.label}${tr(' : ', ': ')}${optLabels(c, c.options.filter((o) => o.selected).map((o) => o.id)) || '—'}`).join(' · ');
}

// « N problèmes à régler » : ce qui empêche d'installer (deux mods qui se disputent, version du jeu non prise en charge).
function openProblems() {
  const plan = E.preparePlan(idx, profile, installCtx());
  const blk = selectionBlockers();
  const mods = profile.selection.filter((id) => blk.has(id));
  const title = tr('À régler avant d\'installer', 'To fix before installing');
  openModal(title, `${plan.blocking.length ? `<div class="notice bad" data-problems-list><b>${title}</b><ul>${plan.blocking.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : `<p class="empty">${tr('Aucun problème bloquant.', 'No blocking problems.')}</p>`}
    ${mods.length ? `<h3 class="sub">${tr('Mods concernés', 'Mods involved')}</h3><ul class="inst">${mods.map((id) => `<li class="blk"><span class="iname">${esc(nm(id))}</span><span class="bad">${tr('bloque : ', 'blocks: ')}${esc(blk.get(id).text)}</span> <button class="linkbtn" data-sheet="${id}">${tr('fiche', 'details')}</button></li>`).join('')}</ul>` : ''}`,
  closeFoot());
}

// Liste du gestionnaire de téléchargements = le plan d'installation : outils dans l'ordre, puis les mods.
// Les options choisies d'un mod (voix, langue…) servent à pré-cocher, par leur nom, les fichiers Nexus du mod
// qui leur correspondent (hints) ; les vrais fichiers et leurs identifiants viennent toujours de l'API.
function downloadItems() {
  const inst = E.resolveInstall(idx, profile, installCtx());
  const needed = new Map(inst.deps.map((d) => [d.id, d.neededBy]));
  const place = new Map(inst.deps.map((d) => [d.id, d.place]));
  const hints = new Map();
  const avoid = new Map(); // choix écartés (« Omni Voices » quand la voix est « Pocket ») : leurs fichiers ne sont pas cochés
  choicesByMod = new Map();
  for (const c of inst.choices) {
    hints.set(c.mod, [...(hints.get(c.mod) ?? []), ...c.options.filter((o) => o.selected).map((o) => o.label)]);
    if (c.pick === 'one') avoid.set(c.mod, [...(avoid.get(c.mod) ?? []), ...c.options.filter((o) => !o.selected).map((o) => o.label)]);
    choicesByMod.set(c.mod, [...(choicesByMod.get(c.mod) ?? []), c]);
  }
  // La variante d'un mod graphique (« Balanced », « Ultra »…) coche aussi, par son nom, le fichier qui lui correspond.
  for (const id of profile.selection) {
    const v = (idx.mods.get(id)?.variants ?? []).length ? (profile.variants[id] ?? defaultVariant(id)) : null;
    if (v) {
      hints.set(id, [...(hints.get(id) ?? []), v]);
      avoid.set(id, [...(avoid.get(id) ?? []), ...idx.mods.get(id).variants.map((x) => x.name).filter((x) => x !== v)]);
    }
  }
  // Groupes de l'onglet Téléchargements (spec §20 point 39) : les mods du preset, ceux du mode graphique, les outils.
  const gfx = new Set(moduleIds(GFX));
  const pName = activePreset() ? offerName(activePreset().id) : 'Custom';
  const gName = currentModeName();
  return inst.items.filter((i) => i.kind !== 'option').map((i) => ({
    key: i.kind === 'mod' ? i.key : `fw:${i.key}`, // même clé que itemsFromSelection (downloads.js)
    group: i.kind !== 'mod' ? 'tools' : gfx.has(i.key) ? 'graphics' : 'preset',
    groupName: i.kind !== 'mod' ? '' : gfx.has(i.key) ? gName : pName,
    kind: i.kind === 'mod' ? 'mod' : 'framework',
    label: i.label,
    nexusId: Number.isInteger(i.nexus_id) && i.nexus_id > 0 ? i.nexus_id : null,
    place: i.kind === 'mod' ? 'game' : place.get(i.key) ?? 'game',
    ...(i.kind === 'mod' ? { hints: hints.get(i.key) ?? [], avoid: avoid.get(i.key) ?? [] } : { parent: needed.get(i.key) ?? [] }),
  }));
}

function openRecap(li) {
  openModal(tr('Récap de l\'installation', 'Install recap'), recapHtml(li), closeFoot());
}

// Après une installation ou une désinstallation réelle : le profil suit ce qui est vraiment dans le jeu
// (manifestes de CBModTune) ; recap = le récap de l'installation qui vient d'avoir lieu (null pour une désinstallation).
function onInstallChanged(recap) {
  const keys = installedKeys();
  profile.installed = uniq(keys.filter((k) => idx.mods.has(k)));
  profile.installedDeps = uniq(keys.filter((k) => k.startsWith('fw:')).map((k) => k.slice(3)).filter((id) => idx.deps.has(id)));
  if (recap) profile.lastInstall = sanitizeLastInstall(recap);
  update();
}

// ------------------------------------------------------------ autres onglets

// Type d'une entrée du journal : gardé en français (c'est un identifiant), affiché dans la langue choisie.
// Le texte d'une entrée reste dans la langue où il a été écrit.
const journalType = (t) => (lang() === 'fr' ? t : ({ création: 'created', proposition: 'suggestion', preset: 'preset', sélection: 'selection', graphismes: 'graphics',
  épinglage: 'pinning', exclusion: 'exclusion', installation: 'install', jeu: 'game', version: 'version', profil: 'profile', import: 'import' }[t] ?? t));

function viewProfil() {
  const list = (ids, action, label) => (ids.length
    ? `<ul class="names">${ids.map((id) => `<li><span>${esc(nm(id))}</span>${action ? `<button class="linkbtn" data-${action}="${id}">${label}</button>` : ''}</li>`).join('')}</ul>`
    : `<p class="empty">${tr('Aucun.', 'None.')}</p>`);
  const count = (a) => `<span>${a.length}</span>`;
  const li = profile.lastInstall;
  const liText = li && (() => {
    const date = esc(fmtDate(li.date)), files = li.done.reduce((a, d) => a + d.count, 0), have = li.deps.filter((d) => d.present).length, all = li.deps.length;
    return tr(`Le ${date} · ${files} fichiers copiés · ${have} outils sur ${all} présents`, `${date} · ${files} files copied · ${have} of ${all} tools present`);
  })();
  return `<div class="page">
    <header class="mhead"><div><h1>${tr('Profil', 'Profile')}</h1></div>
      <div class="actions-group" role="group" aria-label="${tr('Sauvegarde du profil', 'Profile backup')}">
        <button class="btn small" data-export-profile title="${tr('Fichier JSON', 'JSON file')}">${tr('Enregistrer dans un fichier', 'Save to a file')}</button>
        <button class="btn small" data-export-plan title="${tr('La liste des mods, de leurs outils et de tes choix (fichier JSON)', 'The list of mods, their tools and your choices (JSON file)')}">${tr('Enregistrer la liste', 'Save the list')}</button>
        <label class="btn small">${tr('Ouvrir un fichier', 'Open a file')} <input type="file" id="import-file" accept="application/json,.json" hidden></label>
        <button class="btn small" data-reset title="${tr('Tes choix et l\'historique ; garde le dossier du jeu, la clé Nexus et la langue', 'Your choices and history; keeps the game folder, the Nexus key and the language')}">${tr('Remettre le profil à zéro', 'Reset profile')}</button>
      </div></header>
    <div class="mlayout">
      <section class="sec">
        <h2>${tr('Toi', 'You')}</h2>
        <dl class="kv">
          <dt><label for="profile-name">${tr('Nom', 'Name')}</label></dt><dd><input type="text" id="profile-name" value="${esc(profileName())}" maxlength="60"></dd>
          <dt>${tr('Dossier du jeu', 'Game folder')}</dt><dd>${inLauncher() ? (gameDir() ? `<code>${esc(window.NL_OS === 'Windows' ? gameDir().replace(/\//g, '\\') : gameDir())}</code>` : `<button class="linkbtn" data-tab="reglages">${tr('à choisir dans Réglages', 'pick it in Settings')}</button>`) : `<span class="faint">${tr('se choisit dans l\'application CBModTune.exe', 'picked in the CBModTune.exe app')}</span>`}</dd>
        </dl>
        ${saveDataHtml()}
        <h2 class="h2b">${tr('Dernière installation', 'Last install')}</h2>
        ${li ? `<p class="last-inst">${liText}
          <button class="btn small" data-open-last-install>${tr('Revoir le récap', 'See the recap again')}</button></p>` : `<p class="empty">${tr('Aucune pour l\'instant.', 'None yet.')}</p>`}
        <h2 class="h2b"${inLauncher() ? ` title="${tr('Pour les désinstaller : Téléchargements', 'To uninstall them: Downloads')}"` : ''}>${tr('Mods installés', 'Installed mods')} ${count(profile.installed)}</h2>${list(profile.installed)}
        <h2 class="h2b" title="${tr('Épinglés : CBModTune ne les enlève jamais', 'Pinned: CBModTune never removes them')}">${tr('Toujours gardés', 'Always kept')} ${count(profile.pinned)}</h2>${list(profile.pinned, 'pin', tr('ne plus garder', 'stop keeping'))}
        <h2 class="h2b" title="${tr('Exclus : CBModTune ne les choisit jamais', 'Excluded: CBModTune never picks them')}">${tr('Mis de côté', 'Set aside')} ${count(profile.excluded)}</h2>${list(profile.excluded, 'exclude', tr('remettre', 'put back'))}
      </section>
      <section class="sec">
        <h2 title="${tr('Du plus récent au plus ancien', 'Newest first')}">${tr('Historique', 'History')}</h2>
        ${profile.journal.length ? `<table class="t journal"><tbody>${profile.journal.slice(0, 60).map((j) => `<tr><td class="jwhen">${esc(fmtDate(j.date))}<span>${esc(journalType(j.type))}</span></td><td>${esc(j.text)}</td></tr>`).join('')}</tbody></table>` : `<p class="empty">${tr('Vide.', 'Empty.')}</p>`}
      </section>
    </div></div>`;
}

// Données de CBModTune : où est la sauvegarde (dans AppData, chemin réel lu à l'exécution : persist.js saveLocation),
// le dossier de l'exe (downloads, installs, backups, staging) et
// « Tout réinitialiser » (docs/launcher.md « Remise à zéro »).
function saveDataHtml() {
  const loc = saveLocation();
  const where = loc?.file
    ? `<code title="${esc(tr('Dossier .storage caché sous Windows', '.storage folder is hidden on Windows'))}">${esc(loc.file)}</code>`
    : `<span class="faint">${inLauncher() ? tr('inconnu', 'unknown') : tr('dans ce navigateur', 'in this browser')}</span>`;
  return `<h2 class="h2b">${tr('Données de CBModTune', 'CBModTune data')}</h2>
        <dl class="kv">
          <dt>${tr('Sauvegarde', 'Save data')}</dt><dd data-save-location>${where}</dd>
          ${loc ? `<dt>${tr('Dossier', 'Folder')}</dt><dd data-app-folder><code>${esc(loc.dir)}</code> <span class="faint">${tr('downloads, installs, backups : gardés par Tout réinitialiser', 'downloads, installs, backups: kept by Reset everything')}</span></dd>` : ''}
        </dl>
        <p class="actions-group"><button class="btn small" data-reset-all title="${esc(tr('Comme au premier lancement : profil, dossier du jeu, clé Nexus, langue', 'Like the very first launch: profile, game folder, Nexus key, language'))}">${tr('Tout réinitialiser', 'Reset everything')}</button></p>`;
}

async function resetAll() {
  const msg = tr(
    'Tout réinitialiser ?\n\nCBModTune efface ton profil (nom, choix, historique), le dossier du jeu, ta clé Nexus, la liste des téléchargements et la langue, puis redémarre comme au premier lancement.\n\nIl garde les archives téléchargées (downloads) et de quoi désinstaller les mods déjà copiés dans le jeu (installs, backups). Le jeu n\'est pas touché.',
    'Reset everything?\n\nCBModTune erases your profile (name, choices, history), the game folder, your Nexus key, the download list and the language, then restarts as on the very first launch.\n\nIt keeps the downloaded archives (downloads) and what it needs to uninstall mods already copied into the game (installs, backups). The game is not touched.');
  if (!confirm(msg)) return;
  const done = (text, bad) => { $('#view').innerHTML = `<div class="page"><p class="${bad ? 'notice bad' : 'empty'}" data-reset-done>${esc(text)}</p></div>`; };
  let where;
  try { where = await resetEverything(); } catch (e) {
    return done(tr(`La sauvegarde n'a pas pu être effacée (${e?.message ?? e?.code ?? e}). Ferme CBModTune et lance Reinitialiser-CBModTune.bat.`, `The save data couldn't be erased (${e?.message ?? e?.code ?? e}). Close CBModTune and run Reinitialiser-CBModTune.bat.`), true);
  }
  if (where === 'browser') { location.reload(); return; }
  done(tr('Tout est effacé. CBModTune redémarre…', 'Everything is erased. CBModTune is restarting…'));
  try { await relaunchApp(); } catch {
    done(tr('Tout est effacé. Ferme CBModTune puis relance-le : il démarrera comme la première fois.', 'Everything is erased. Close CBModTune and start it again: it will start as on the very first launch.'));
  }
}

// ------------------------------------------------------------ Presets (grille comparative)
// Une colonne par offre : Custom (aucun preset, tous les mods) puis chaque preset du catalogue.
// « Cochés automatiquement » : la même fonction autoSelection que l'application d'un preset, sur une copie du profil.
function viewPresets() {
  const gfx = gfxIds();
  const all = idx.cat.mods.filter((m) => !gfx.includes(m.id)).map((m) => m.id);
  const offers = [VANILLA, ...presets(), { id: '', name: 'Custom', mods: all }]; // Vanilla d'abord, Custom tout à droite
  const PITCH = {
    vanilla: tr('Le jeu de base : aucun mod, tout sur OFF.', 'The base game: no mods, everything OFF.'),
    '': tr('Tous les mods sont permis. L\'outil garde les meilleurs.', 'Every mod is allowed. The tool keeps the best ones.'),
    essentials: tr('Pour bien commencer : l\'essentiel, sans prise de tête.', 'A good start: the essentials, no hassle.'),
    complete: tr('Pour aller plus loin : plus de mods à départager.', 'To go further: more mods to weigh up.'),
  };
  const cards = offers.map((o) => {
    const on = (profile.preset ?? '') === o.id;
    const origin = on ? null : originState(profile, o.id);
    const sel = on ? profile.selection : origin.selection;
    const nOn = o.mods.filter((m) => sel.includes(m)).length;
    const n = on ? 0 : resumeCount(o.id, origin);
    return offer({ attr: `data-preset="${esc(o.id)}"`, on, name: offerName(o.id), pitch: PITCH[o.id] ?? '', big: nOn, bigLabel: tr('mods activés', 'mods on'), title: loc(o, 'description') ?? '',
      resume: n ? { attr: `data-preset-resume="${esc(o.id)}"`, n } : null });
  }).join('');

  // La formule active : chaque mod de la liste, ON s'il fait partie du combo parfait, OFF sinon, avec la raison.
  const pool = isVanilla() ? all : activePreset()?.mods ?? all;
  const blk = selectionBlockers();
  // Raison complète (info-bulle) et raison courte (affichée) d'un mod sur OFF : mêmes faits, venus du moteur.
  const reason = (d) => {
    if (!d) return tr('Pas noté.', 'Not rated.');
    const why = d.why ? tr(` Pas choisi car : ${d.why}.`, ` Not picked because: ${d.why}.`) : '';
    const label = decisionLabel(d.decision) ?? d.decision;
    const text = d.text.charAt(0).toUpperCase() + d.text.slice(1);
    return `${d.text.toLowerCase().startsWith(label.toLowerCase()) ? text : tr(`${label} : ${d.text}`, `${label}: ${d.text}`)}.${why}`;
  };
  const cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const shortReason = (d) => {
    if (!d) return tr('Pas noté', 'Not rated');
    if (d.decision === 'redondant') return d.by?.length ? tr(`Fait doublon avec ${d.by.join(' et ')}`, `Duplicate of ${d.by.join(' and ')}`) : tr('Fait doublon', 'Duplicate');
    if (d.decision === 'remplacé') return tr(`Remplacé par ${nm(d.by)}`, `Replaced by ${nm(d.by)}`);
    if (d.decision === 'conflit suspecté') return tr(`Risque de dispute avec ${nm(d.with)}`, `Risk of clash with ${nm(d.with)}`);
    if (d.decision === 'ajoutable') return tr('Moins utile que ceux choisis', 'Less useful than the picked ones');
    if (d.decision === 'retenu') return tr('Conseillé', 'Recommended');
    return cap1(d.text.split(tr(' : ', ': '))[0]);
  };
  const groups = idx.cat.domains.filter((d) => !isModes(d.id) && moduleIds(d.id).some((id) => pool.includes(id))).map((d) => {
    const ids = moduleIds(d.id).filter((id) => pool.includes(id));
    const onIds = ids.filter((id) => profile.selection.includes(id)), offIds = ids.filter((id) => !profile.selection.includes(id));
    const row = (id) => {
      const inSel = profile.selection.includes(id), b = blk.get(id);
      const tone = b ? 'bad' : inSel ? 'ok' : 'muted';
      // ON : rien à ajouter (l'étiquette le dit) ; OFF : une raison courte, la raison complète en info-bulle.
      const dec = !b && !inSel && !isVanilla() ? recs[d.id]?.decisions.get(id) : null;
      const text = b ? tr(`${cap1(b.text)}, à retirer.`, `${cap1(b.text)}, remove it.`) : dec || (!inSel && !isVanilla()) ? `${shortReason(dec)}.` : '';
      return `<li class="pmod ${inSel ? 'on' : 'off'}">
        <input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} ${profile.pinned.includes(id) ? `disabled title="${tr('Toujours gardé', 'Always kept')}"` : ''} aria-label="${esc(tr(`Activer ${nm(id)}`, `Turn on ${nm(id)}`))}">
        <span class="pstate ${tone}">${b ? tr('BLOQUE', 'BLOCKS') : inSel ? 'ON' : 'OFF'}</span>
        <div class="gbody"><button class="linkbtn strong" data-sheet="${id}">${esc(nm(id))}</button>${text ? `<div class="gimpr"${dec ? ` title="${esc(reason(dec))}"` : ''}>${esc(text)}</div>` : ''}</div>
        <div class="pcontrib">${contribBar(d.id, id)}</div></li>`;
    };
    return `<div class="pgrp"><h3 class="pgrp-h"><button class="linkbtn" data-open-module="${d.id}">${esc(domLabel(d))}</button><span>${onIds.length} on · ${offIds.length} off</span></h3>
      <ul class="glist">${[...onIds, ...offIds].map(row).join('')}</ul></div>`;
  }).join('');
  const gfxSel = profile.selection.filter((id) => gfx.includes(id));
  const pName = activePreset() ? offerName(activePreset().id) : 'Custom';
  // un mod peut appartenir à deux modules : on compte chaque mod une seule fois
  const nOn = pool.filter((id) => profile.selection.includes(id)).length, nOff = pool.length - nOn;
  // Les catégories où au moins un mod est ON : combien (le détail du jeu est dans Vue d'ensemble).
  const cats = idx.cat.domains.filter((d) => moduleIds(d.id).length).map((d) => {
    const ids = moduleIds(d.id), inList = isModes(d.id) ? ids : ids.filter((id) => pool.includes(id));
    const on = ids.filter((id) => profile.selection.includes(id)).length;
    return on ? `<li><button class="linkbtn" data-open-module="${d.id}">${esc(domLabel(d))}</button>
      <span class="cn"><b>${on}</b> on <small>${tr('sur', 'of')} ${inList.length}</small></span></li>` : '';
  }).join('');
  return `<div class="modules"><div class="mmain" data-scroll="presets">
    <header class="mhead"><div><h1 title="${tr('Un preset est une liste de mods : CBModTune y active le meilleur groupe et laisse le reste sur OFF.', 'A preset is a list of mods: CBModTune turns on the best group and leaves the rest OFF.')}">Presets</h1></div></header>
    <div class="offers">${cards}</div>
    <div class="mlayout">
      <section class="sec"><h2>${esc(tr(`Les mods de ${pName}`, `${pName} mods`))} <span>${nOn} on · ${nOff} off</span></h2>
        ${groups}
        <div class="pgrp"><h3 class="pgrp-h" title="${tr('Les graphismes ne dépendent pas du preset : ils se choisissent par mode.', 'Graphics don\'t depend on the preset: you pick them by mode.')}"><button class="linkbtn" data-open-module="${GFX}">${tr('Graphismes', 'Graphics')}</button><span>${gfxSel.length} on · ${esc(tr(`mode ${currentModeName()}`, `${currentModeName()} mode`))}</span></h3></div>
      </section>
      <section class="sec delta-sec"><h2>${tr('Par catégorie', 'By category')}</h2>
        ${cats ? `<ul class="catlist">${cats}</ul>` : `<p class="empty">${tr('Aucun mod sur ON.', 'No mods ON.')}</p>`}</section>
    </div>
  </div></div>`;
}

function viewImpact() {
  const groups = idx.cat.domains.map((d) => ({ title: domLabel(d), caps: idx.cat.capabilities.filter((c) => c.domain === d.id).map((c) => c.id), hideSame: true }));
  groups.push({ title: '', caps: ['story.main'] });
  const cb = costOf(profile.selection);
  return `<div class="page" data-scroll="impact">
    <header class="mhead"><div><h1>${tr('Vue d\'ensemble', 'Overview')}</h1></div></header>
    <div class="mlayout wide">
      <section class="sec delta-sec"><h2 title="${tr('Tout ce que tes mods changent, comparé au jeu de base (sans mods)', 'Everything your mods change, compared with the base game (no mods)')}">${tr('Ce qui change dans le jeu', 'What changes in the game')}</h2>
        <div class="delta">${deltaBlock(groups, { legend: true })}</div></section>
      <section class="sec"><h2 title="${tr('Plus il y a de mods, plus c\'est lourd à faire tourner et à garder à jour. C\'est une estimation, pas une mesure de fluidité ni de mémoire.', 'The more mods, the heavier to run and to keep up to date. This is an estimate, not a measure of smoothness or memory.')}">${tr('Poids pour l\'ordinateur', 'Load on your PC')}</h2>
        <dl class="kv big"><dt>Mods</dt><dd><b>${profile.selection.length}</b></dd>
        <dt title="${tr('Dépendances (frameworks)', 'Dependencies (frameworks)')}">${tr('Outils en plus', 'Extra tools')}</dt><dd><b>${E.resolveInstall(idx, profile, installCtx()).deps.length}</b> <span class="faint">${tr('dépendances', 'dependencies')}</span></dd>
        <dt>${tr('Lourdeur', 'Heaviness')}</dt><dd><b>${esc(loadLabel(cb.low, cb.high))}</b>${cb.unknown ? ` <span class="faint">(${tr(`${cb.unknown} inconnu${cb.unknown > 1 ? 's' : ''}`, `${cb.unknown} unknown`)})</span>` : ''}</dd>
        <dt title="${tr('Charge de maintenance', 'Maintenance load')}">${tr('Mises à jour à suivre', 'Updates to keep up with')}</dt><dd><b>${esc(maintWord(cb.maint))}</b></dd></dl></section>
    </div></div>`;
}

// ------------------------------------------------------------ événements

const checkedLine = (on, id) => (on ? tr(`Coché : ${nm(id)}.`, `Checked: ${nm(id)}.`) : tr(`Décoché : ${nm(id)}.`, `Unchecked: ${nm(id)}.`));
const variantLine = (id, v) => tr(`${nm(id)} : réglage ${v}.`, `${nm(id)}: setting ${v}.`);

function onClick(e) {
  const t = e.target.closest('button, [data-select], [data-score-detail], a, label, input');
  if (!t) return;
  const ds = t.dataset;
  if (t.matches('input[data-toggle]')) {
    const id = ds.toggle;
    if (t.checked) profile.selection = uniq([...profile.selection, id]);
    else profile.selection = profile.selection.filter((x) => x !== id);
    leaveVanilla();
    journal('sélection', checkedLine(t.checked, id));
    ui.selectedMod = id;
    return update();
  }
  if (ds.tab) { if ($('#modal').open) $('#modal').close(); barMsg = null; if (ds.tab === 'reglages') freshGameView(); ui.tab = ds.tab; save(); return render(); }
  if ('install' in ds) {
    if (ds.state === 'done') return profile.lastInstall && openRecap(profile.lastInstall);
    return doInstall(false);
  }
  if (ds.play) return ds.play === 'after' ? doInstall(true) : doPlay();
  if ('barMsgClose' in ds) { barMsg = null; return renderStatus(); }
  if ('problems' in ds) return openProblems();
  if (ds.mode) { applyMode(ds.mode); return update(); }
  if (ds.setVariant) { profile.variants[ds.setVariant] = ds.value; journal('graphismes', variantLine(ds.setVariant, ds.value)); return update(); }
  if (ds.navDomain) { ui.tab = 'modules'; ui.domain = ds.navDomain; save(); return render(); }
  if (ds.openModule) { ui.tab = 'modules'; ui.domain = ds.openModule; save(); return render(); }
  if (ds.scope) { ui.scope = ds.scope; save(); return render(); }
  if (ds.sheet) return openSheet(ds.sheet);
  if (ds.toggleSheet) {
    const id = ds.toggleSheet, on = !profile.selection.includes(id);
    profile.selection = on ? uniq([...profile.selection, id]) : profile.selection.filter((x) => x !== id);
    leaveVanilla();
    journal('sélection', checkedLine(on, id));
    return update();
  }
  if (ds.select !== undefined && !e.target.closest('input')) { ui.selectedMod = ds.select; return render(); }
  if ('scoreDetail' in ds) { ui.sheet = null; return openModal(tr('Comment la note est calculée : ', 'How the score is calculated: ') + domModule(idx.domains.get(ui.domain)), scoreDetailHtml(recs[ui.domain].main)); }
  if ('alternatives' in ds) { ui.sheet = null; return openModal(tr('Autres choix : ', 'Other picks: ') + domModule(idx.domains.get(ui.domain)), alternativesHtml(recs[ui.domain])); }
  if (ds.pin) {
    const id = ds.pin;
    if (profile.pinned.includes(id)) { profile.pinned = profile.pinned.filter((x) => x !== id); journal('épinglage', tr(`Plus toujours gardé : ${nm(id)}.`, `No longer always kept: ${nm(id)}.`)); }
    else { profile.pinned.push(id); profile.excluded = profile.excluded.filter((x) => x !== id); profile.selection = uniq([...profile.selection, id]); journal('épinglage', tr(`Toujours gardé : ${nm(id)}.`, `Always kept: ${nm(id)}.`)); }
    return update();
  }
  if (ds.exclude) {
    const id = ds.exclude;
    if (profile.excluded.includes(id)) { profile.excluded = profile.excluded.filter((x) => x !== id); journal('exclusion', tr(`Remis : ${nm(id)}.`, `Put back: ${nm(id)}.`)); }
    else { profile.excluded.push(id); profile.selection = profile.selection.filter((x) => x !== id); journal('exclusion', tr(`Mis de côté : ${nm(id)}.`, `Set aside: ${nm(id)}.`)); }
    return update();
  }
  if (ds.apply !== undefined) {
    const rec = recs[ui.domain];
    const combo = ds.apply === 'main' ? rec.main : rec.alternatives[+ds.apply];
    applyCombo(ui.domain, combo.mods);
    if ('closeAfter' in ds) $('#modal').close();
    return update();
  }
  if (ds.presetResume !== undefined) { leaveCurrent(); resumePreset(ds.presetResume); return update(); }
  if (ds.preset !== undefined) {
    if (loadoutKey(ds.preset) === loadoutKey(profile.preset)) return; // déjà le loadout actif : rien à perdre ni à refaire
    leaveCurrent(); applyPreset(ds.preset); return update();
  }
  if ('exportPlan' in ds) return download(`cbmodtune-plan-${profile.build}.json`, { ...E.preparePlan(idx, profile, installCtx()), variants: profile.variants, installChoices: profile.installChoices });
  if ('openLastInstall' in ds) return profile.lastInstall && openRecap(profile.lastInstall);
  if (ds.ichoiceReset) {
    const m = idx.mods.get(ds.ichoiceReset);
    const c = m?.install?.choices?.find((x) => x.id === ds.ichoiceId);
    if (!c) return;
    if (profile.installChoices[m.id]) delete profile.installChoices[m.id][c.id];
    journal('installation', tr(`${m.name}, ${loc(c, 'label')} : retour au conseil.`, `${m.name}, ${loc(c, 'label')}: back to recommended.`));
    return update();
  }
  if ('exportProfile' in ds) return download(`cbmodtune-profil-${profile.name.replace(/\W+/g, '-')}.json`, { ...profile, exported_at: now(), catalog_version: idx.cat.catalog_version });
  if ('resetAll' in ds) return resetAll();
  if ('reset' in ds) {
    if (!confirm(tr('Remettre le profil à zéro ? Tes choix et l\'historique seront effacés.', 'Reset the profile? Your choices and history will be erased.'))) return;
    profile = defaultProfile();
    return update();
  }
  if ('close' in ds) { $('#modal').close(); return; }
  if ('closeAfter' in ds) $('#modal').close();
}

function onKey(e) {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-score-detail]:not(button)')) { e.preventDefault(); e.target.click(); return; }
  const row = e.target.closest?.('[data-select]');
  if (row && (e.key === 'Enter' || e.key === ' ') && e.target === row) {
    e.preventDefault();
    if (e.key === ' ') row.querySelector('input[data-toggle]:not(:disabled)')?.click();
    else openSheet(row.dataset.select);
  }
  if (row && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    let sib = e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
    while (sib && !sib.dataset.select) sib = e.key === 'ArrowDown' ? sib.nextElementSibling : sib.previousElementSibling;
    if (sib) { ui.selectedMod = sib.dataset.select; render(); document.querySelector(`[data-select="${CSS.escape(sib.dataset.select)}"]`)?.focus(); }
  }
}

// Langues des mods (une seule question, étape options) : les choix de langue du catalogue les suivent.
function setChoiceLangs(ids) {
  for (const m of idx.mods.values()) for (const c of m.install?.choices ?? []) {
    if (c.pick !== 'many' || !c.options.every((o) => MOD_LANGS.some((l) => l.id === o.id))) continue;
    const val = c.options.map((o) => o.id).filter((id) => ids.includes(id));
    if (val.length >= (c.min ?? 0) && val.length) (profile.installChoices[m.id] ??= {})[c.id] = val;
    else delete profile.installChoices[m.id]?.[c.id];
  }
  update();
}

// Un point de choix d'installation change : « un parmi » = la case cochée ; « plusieurs » = toutes les cases cochées,
// jamais moins que le minimum (la case se recoche).
function onInstallChoice(t) {
  const m = idx.mods.get(t.dataset.ichoiceMod);
  const c = m?.install?.choices?.find((x) => x.id === t.dataset.ichoiceId);
  if (!c) return;
  let val;
  if (c.pick === 'one') val = t.value;
  else {
    // Les cases du même groupe seulement (la fenêtre des fichiers montre aussi ces choix, par-dessus la page).
    const scope = t.closest('.ichoice') ?? document;
    const boxes = [...scope.querySelectorAll('input[data-ichoice-mod]')].filter((b) => b.dataset.ichoiceMod === m.id && b.dataset.ichoiceId === c.id);
    val = boxes.filter((b) => b.checked).map((b) => b.value);
    if (val.length < (c.min ?? 0)) { t.checked = true; return; }
  }
  (profile.installChoices[m.id] ??= {})[c.id] = val;
  const labels = c.options.filter((o) => (Array.isArray(val) ? val : [val]).includes(o.id)).map((o) => loc(o, 'label')).join(' + ');
  journal('installation', tr(`${m.name}, ${loc(c, 'label')} : ${labels}.`, `${m.name}, ${loc(c, 'label')}: ${labels}.`));
  update();
}

function onChange(e) {
  if (e.target.dataset.ichoiceMod) return onInstallChoice(e.target);
  if (e.target.dataset.variant) {
    profile.variants[e.target.dataset.variant] = e.target.value;
    journal('graphismes', variantLine(e.target.dataset.variant, e.target.value));
    return update();
  }
  if (e.target.id === 'gpu-select') { profile.gpu = e.target.value; return update(); }
  if (e.target.id === 'lang-select') {
    setLang(e.target.value);
    // Les modules qui gardent du texte hors du rendu (bouton Mettre à jour…) écoutent cet événement.
    document.dispatchEvent(new CustomEvent('mem:lang', { detail: lang() }));
    return render();
  }
  if (e.target.id === 'build-select') {
    profile.build = e.target.value;
    journal('version', tr(`Version du jeu : ${profile.build}.`, `Game version: ${profile.build}.`));
    return update();
  }
  if (e.target.id === 'profile-name') { profile.name = e.target.value.trim().slice(0, 60) || tr('Profil', 'Profile'); journal('profil', tr(`Nouveau nom : ${profile.name}.`, `New name: ${profile.name}.`)); return update(); }
  if (e.target.id === 'import-file') {
    const f = e.target.files[0];
    if (!f) return;
    f.text().then((txt) => {
      let p = null;
      try { p = sanitizeProfile(JSON.parse(txt)); } catch { p = null; }
      if (!p) { alert(tr(`Ce fichier n'est pas un profil reconnu (schéma attendu : ${PROFILE_SCHEMA}).`, `This file isn't a recognized profile (expected schema: ${PROFILE_SCHEMA}).`)); return; }
      profile = p;
      journal('import', tr(`Profil ouvert depuis ${f.name}.`, `Profile opened from ${f.name}.`));
      update();
    });
  }
}

// ------------------------------------------------------------ démarrage

async function boot() {
  // Ancien nom (MEM.exe) : l'exe se renomme en CBModTune.exe et se relance, avant de lire ou d'écrire quoi que ce soit.
  if (await migrateExeName()) { $('#view').innerHTML = `<div class="page"><p class="empty">${tr('Passage au nouveau nom, CBModTune…', 'Switching to the new name, CBModTune…')}</p></div>`; return; }
  await restoreLauncherStorage(); // application Windows : remet le profil gardé (persist.js)
  let cat;
  try {
    const res = await fetch('data/catalog.demo.json', { cache: 'no-cache' });
    cat = await res.json();
    idx = E.indexCatalog(cat);
  } catch (err) {
    $('#view').innerHTML = `<div class="page"><div class="notice bad">${tr('Impossible de lire la liste des mods : ', 'Couldn\'t read the mod list: ')}${esc(err.message)}</div></div>`;
    return;
  }
  const savedUi = load(UISTORE);
  if (savedUi) ui = { ...ui, ...savedUi };
  if (!['modules', 'impact', 'profil', 'presets', 'telechargements', 'reglages'].includes(ui.tab)) ui.tab = 'modules';
  if (!idx.domains.get(ui.domain) || !moduleIds(ui.domain).length) ui.domain = 'population';
  profile = sanitizeProfile(load(STORE)) ?? defaultProfile();
  $('#modal').addEventListener('close', () => { ui.sheet = null; });
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  document.addEventListener('change', onChange);
  initSettings({ rerender: render });
  initDownloads({ getItems: downloadItems, game: cat.game.id, rerender: render, extraHtml: installedSectionHtml, changed: renderStatus, choicesHtml, openModal,
    inGame: (key) => new Set((installedFiles() ?? []).filter((f) => f.key === key && !f.broken).map((f) => f.fileId)),
    choicesSummary, choicesOf: (item) => (item.kind === 'mod' ? choicesByMod.get(item.key) ?? [] : []), build: () => profile.build, setLangs: setChoiceLangs, groupLinks: { preset: { tab: 'presets' }, graphics: { module: GFX } } });
  initInstall({ gameBuild: () => profile.build, options: () => ({ items: downloadItems(), choices: [...choicesByMod.values()].flat() }), openModal, closeModal: () => $('#modal').open && $('#modal').close(), rerender: render, onChanged: onInstallChanged,
    refreshBar: renderStatus, journal: (type, text) => { journal(type, text); save(); } });
  update();
}

initUpdater(document.getElementById('updater'));
boot();
