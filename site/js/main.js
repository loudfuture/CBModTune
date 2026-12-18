// CBModTune — interface web (phase 0). Toute la logique de décision vit dans
// engine/engine.js ; ce fichier n'affiche que ce que le moteur calcule.
import * as E from '../engine/engine.js';
import { initUpdater, migrateExeName } from './updater.js';
import { restoreLauncherStorage } from './persist.js';
import { inLauncher } from './updater.js';
import { settingsView, initSettings } from './nexus.js';
import { downloadsView, initDownloads, desiredFiles } from './downloads.js';
import { initInstall, startSync, launchGame, gameFolderSection, installedSectionHtml, recapHtml, installedKeys, installedFiles, installBusy, gameIsRunning, gameItems, gameDir, freshGameView } from './install.js';
import { pendingChanges, actionState } from './sync-core.js';
import { loadoutKey, takeState, leaveLoadout, resumeChanges, popSave, sanitizeSaves, sanitizeState } from './loadout-core.js';
import { lang, setLang, tr } from './i18n.js';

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
const pct = (x) => (x === null || x === undefined ? 'non évalué' : `${Math.round(x * 100)} %`);
const range = (lo, hi, f = (x) => x) => (lo === hi ? f(lo) : `${f(lo)}–${f(hi)}`);
const dec2 = (x) => x.toFixed(2).replace('.', ',');
const tag = (text, tone = 'plain', title = '') => `<span class="tag ${tone}"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
const now = () => new Date().toISOString();
const fmtDate = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const intentDomains = () => idx.cat.domains.filter((d) => d.intent);
const moduleIds = (d) => E.modulesMods(idx, d);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const uniq = (a) => [...new Set(a)];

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
    schema: PROFILE_SCHEMA, name: 'Mon profil', build: idx.cat.game.default_build,
    installed: [PINNED_DEFAULT], selection: [PINNED_DEFAULT], pinned: [PINNED_DEFAULT], excluded: [],
    journal: [], variants: {}, gpu: 'auto', gfxMode: null,
    installChoices: {}, installedDeps: [], lastInstall: null,
    loadoutSaves: {}, loadoutBase: null,
  };
  profile = p;
  journal('création', 'Profil créé. AI Companions est noté installé et toujours gardé.');
  // Au départ : preset ESSENTIALS et graphismes « Beau » (demande de l'utilisateur, 18/12/2026, §20 point 29).
  if (presets().some((x) => x.id === DEFAULT_PRESET)) applyPreset(DEFAULT_PRESET); else autoSelect();
  applyMode(DEFAULT_GFX, false);
  p.loadoutBase = takeState(p);
  journal('proposition', 'ESSENTIALS et graphismes Beau cochés. Rien n\'est installé.');
  return p;
}

// Les anciens profils peuvent contenir un champ « snapshots » (écran Évolution, retiré) : il est ignoré.
function sanitizeProfile(p) {
  if (!p || p.schema !== PROFILE_SCHEMA) return null;
  const known = (a) => (Array.isArray(a) ? uniq(a.filter((id) => idx.mods.has(id))) : []);
  return {
    schema: PROFILE_SCHEMA,
    name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 60) : 'Profil',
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
  journal('preset', 'Un mod coché : tu quittes Vanilla, passage en Custom.');
}

function applyCombo(domainId, mods, log = true) {
  leaveVanilla();
  const mine = moduleIds(domainId);
  profile.selection = uniq([...profile.selection.filter((id) => !mine.includes(id)), ...mods, ...profile.pinned]);
  if (log) journal('sélection', `${idx.domains.get(domainId).module} : mods cochés = ${names(mods) || 'aucun mod'}.`);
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
  journal('preset', pr === VANILLA ? 'Vanilla : le jeu de base, aucun mod coché (graphismes compris).' : pr
    ? `Preset ${pr.name} : ${pr.mods.length} mods au choix. Choix conseillés cochés (${profile.selection.length} mods).`
    : `Custom : tous les mods au choix. Choix conseillés cochés (${profile.selection.length} mods).`);
}

// ------------------------------------------------------------ saves des loadouts (§20 point 36, loadout-core.js)
// En quittant un loadout modifié, sa version est gardée ; au retour, l'utilisateur choisit sa version ou l'origine.
// Épinglés, exclus et choix d'installation restent communs : une save reprise les respecte (fitState).
const presetIdOf = (key) => (key === loadoutKey(null) ? null : key);
const offerName = (id) => (id === VANILLA.id ? VANILLA.name : presets().find((x) => x.id === id)?.name ?? 'Custom');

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
const modeName = (id) => (id === VANILLA.id ? VANILLA.name : gfxModes().find((x) => x.id === id)?.name ?? id);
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
  if (id === VANILLA.id) journal('graphismes', 'Graphismes Vanilla : aucun mod graphique, l\'image du jeu de base.');
  else journal('graphismes', `Mode ${modeName(id)} appliqué : ${names(gfxModes().find((x) => x.id === id).mods.map((x) => x.mod))}.`);
}
function currentMode() {
  const sel = profile.selection.filter((x) => gfxIds().includes(x));
  if (!sel.length) return VANILLA;
  const v = (id) => profile.variants[id] ?? defaultVariant(id);
  return gfxModes().find((md) => sameSet(sel, md.mods.map((x) => x.mod)) && md.mods.every((x) => v(x.mod) === (x.variant ?? defaultVariant(x.mod)))) ?? null;
}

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
  const navDom = (d) => `<button class="snav-i" data-nav-domain="${d.id}" ${cur(ui.tab === 'modules' && ui.domain === d.id)}><span class="lbl">${esc(d.label)}</span>${domainState(d)}</button>`;
  const withMods = idx.cat.domains.filter((d) => moduleIds(d.id).length);
  const gfx = withMods.filter((d) => isModes(d.id));
  const doms = withMods.filter((d) => !isModes(d.id)).map(navDom).join('');
  return `<div class="brand"><span class="logo">CBModTune</span><span class="game">Cyberpunk 2077</span></div>
    <nav class="snav">
      <button class="snav-i" data-tab="impact" ${cur(ui.tab === 'impact')}><span class="lbl">Vue d'ensemble</span></button>
      <button class="snav-i" data-tab="presets" ${cur(ui.tab === 'presets')}><span class="lbl">Presets</span><span class="dn">${esc(activePreset()?.name ?? 'Custom')}</span></button>
      ${gfx.map(navDom).join('')}
      <div class="snav-h">Modules</div>
      ${doms}
    </nav>
    <div class="side-foot">
      <button class="slink" data-tab="profil" ${cur(ui.tab === 'profil')} title="Ton profil">${esc(profile.name)}</button>
      <button class="slink" data-tab="telechargements" ${cur(ui.tab === 'telechargements')}>Téléchargements</button>
      <button class="slink" data-tab="reglages" ${cur(ui.tab === 'reglages')}>Réglages</button>
    </div>`;
}

// ------------------------------------------------------------ Delta Stats
// Une ligne par chose du jeu. Barre à 4 crans (Rien, Basique, Boosté, Max) :
// gris = jeu de base, vert = gagné, ambre = perdu, hachuré = pas encore noté.
// Le trait blanc marque TOUJOURS le niveau du jeu de base, au-dessus du remplissage.
// Les deux niveaux (jeu de base → avec tes mods) sont dans l'info-bulle de la barre, qui les montre déjà.

const W = (l) => `${(l / 3) * 100}%`;
const lv = (x) => (x.level === null ? `${E.levelLabel(x.low)} à ${E.levelLabel(x.high)}` : E.levelLabel(x.level));
const lvTerm = (x) => (x.level === null ? `${E.levelTerm(x.low)}–${E.levelTerm(x.high)}` : E.levelTerm(x.level));
const DIR_WORD = { up: 'gagné', down: 'perdu', same: 'pareil', unknown: 'pas encore noté' };

function deltaRow(cap, a, b, opts = {}) {
  const c = idx.caps.get(cap);
  const withLabel = opts.withLabel ?? 'avec tes mods';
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
    up: `<span class="dd up" title="+${bL - aL} cran${bL - aL > 1 ? 's' : ''} sur 4 : Rien, Basique, Boosté, Max">+${bL - aL}</span>`,
    down: `<span class="dd down" title="Baisse de ${aL - bL} cran${aL - bL > 1 ? 's' : ''}">−${aL - bL}</span>`,
    same: '<span class="dd same" title="Pareil que le jeu de base">pareil</span>',
    unknown: '<span class="dd unknown" title="Pas encore noté : on donne une fourchette">?</span>',
  }[dir];
  const sentence = opts.sentence === false ? '' : capSentence(c, b, opts.noBy);
  return `<div class="drow ${dir}">
      <span class="cap">${esc(c.label)}${opts.note ? `<small>${esc(opts.note)}</small>` : ''}</span>
      <span class="bar" title="${esc(`Trait blanc : jeu de base (${vText}). ${withLabel.charAt(0).toUpperCase() + withLabel.slice(1)} : ${mText}.`)}">
        <span class="track">${fill}<i style="left:33.33%"></i><i style="left:66.66%"></i></span>
        <i class="vmark" style="left:${W(aL)}" title="${esc(`Jeu de base : ${vText}`)}"></i></span>
      <b class="lvl ${dir}" title="${esc(`${withLabel} : ${mText} (${lvTerm(b)}) · ${DIR_WORD[dir]}`)}">${esc(mText)}</b>${badge}
      ${sentence ? `<span class="dnote">${esc(sentence)}</span>` : ''}
    </div>`;
}

// Une phrase grise : ce que le niveau veut dire en jeu, et quel mod l'apporte.
function capSentence(c, l, noBy = false) {
  const what = l.level === null ? '' : (c.anchor_only ? '' : c.anchors[l.level] ?? '');
  const by = l.winners.map((w) => (w.mod ? nm(w.mod) : `${names(w.pair)} ensemble`));
  const unk = l.contributors.filter((x) => x.level === null && !l.winners.includes(x)).map((x) => nm(x.mod));
  const others = l.contributors.filter((x) => x.level !== null && !l.winners.includes(x)).map((x) => (x.mod ? nm(x.mod) : names(x.pair)));
  const parts = [];
  if (what) parts.push(what.charAt(0).toUpperCase() + what.slice(1));
  if (!noBy) parts.push(by.length ? `Grâce à ${by.join(', ')}` : 'Vient du jeu de base');
  if (unk.length) parts.push(`${unk.join(', ')} : pas encore noté`);
  if (others.length) parts.push(`${others.join(', ')} ${others.length > 1 ? 'font' : 'fait'} pareil : on ne compte pas deux fois`);
  return parts.length ? parts.join('. ') + '.' : '';
}

// Légende, une fois par bloc : où est le jeu de base, ce que veulent dire les couleurs.
const deltaLegend = (withLabel = 'avec tes mods') => `<div class="dlegend"><span><i class="lg-v"></i>trait blanc : jeu de base (sans mods)</span><span><i class="lg-g"></i>gagné ${esc(withLabel)}</span><span><i class="lg-l"></i>perdu</span></div>`;

// Seules les lignes qui changent sont montrées (une ligne « pareil » n'aide pas à décider) ;
// la légende n'est affichée qu'une fois, sur Vue d'ensemble (legend: true).
function deltaBlock(groups, { legend = false } = {}) {
  const LA = E.effectiveLevels(idx, []);
  const LB = E.effectiveLevels(idx, profile.selection, profile.variants);
  const same = (cap) => LA.get(cap).low === LB.get(cap).low && LA.get(cap).high === LB.get(cap).high;
  const body = groups.filter((g) => g.caps.length).map((g) => {
    // L'histoire principale n'est qu'un repère : une ligne discrète, pas une barre, et seulement si elle change.
    if (g.caps.length === 1 && g.caps[0] === 'story.main') {
      return same('story.main') ? '' : `<div class="dref" title="Campagne principale">Histoire principale : jeu de base <b>${esc(lv(LA.get('story.main')))}</b> → avec tes mods <b>${esc(lv(LB.get('story.main')))}</b></div>`;
    }
    const shown = g.caps.filter((c) => !same(c));
    if (!shown.length) return '';
    return (g.title ? `<div class="dsep">${esc(g.title)}</div>` : '') +
      shown.map((cap) => deltaRow(cap, LA.get(cap), LB.get(cap), { note: g.note?.(cap) })).join('');
  }).join('');
  return body ? (legend ? deltaLegend() : '') + body : '<div class="dsame" data-delta-none>Rien ne change par rapport au jeu de base.</div>';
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
    { title: 'Autres choses de cette partie du jeu', caps: intentCaps.length ? domainCaps : [] },
    { title: 'Ça change aussi ailleurs', caps: outside, note: (c) => idx.domains.get(idx.caps.get(c).domain)?.label ?? '' },
    { title: '', caps: ['story.main'] },
  ];
}

const deltaSection = (domainId) => `<section class="sec delta-sec"><h2 title="Le jeu de base (sans mods) comparé au jeu avec tes mods">Ce qui change dans le jeu</h2>
    <div class="delta">${deltaBlock(moduleDeltaGroups(domainId))}</div></section>`;

// ------------------------------------------------------------ écran Modules

// Avis sur chaque mod, par rapport au choix conseillé. Les codes du moteur ne changent pas ; seuls les mots affichés.
const DECISION_LABEL = { conflit: 'Se dispute', retenu: 'Choisi', ajoutable: 'En plus possible', incompatible: 'Ne marche pas', 'conflit suspecté': 'Dispute possible', redondant: 'Fait doublon', 'remplacé': 'Remplacé', exclu: 'Mis de côté', 'non évalué': 'Pas noté' };
const DECISION_TERM = { conflit: 'conflit confirmé', retenu: 'retenu', ajoutable: 'ajoutable', incompatible: 'incompatible', 'conflit suspecté': 'conflit suspecté', redondant: 'redondant', 'remplacé': 'remplacé', exclu: 'exclu', 'non évalué': 'non évalué' };
const DECISION_TONE = { conflit: 'bad', retenu: 'ok', ajoutable: 'active', incompatible: 'bad', 'conflit suspecté': 'warn', redondant: 'muted', 'remplacé': 'muted', exclu: 'muted', 'non évalué': 'warn' };
const FIT_LABEL = { addable: 'peut aller avec le choix conseillé', avoid: 'à éviter avec le choix conseillé' };
const STUDY_TONE = { 'Exceptionnelle': 'ok', 'Très forte': 'ok', 'Forte': 'ok', 'Bonne': 'plain', 'Moyenne': 'plain', 'Faible': 'muted', 'Dépassée': 'muted' };
const studyTag = (m) => (m.study ? `<span class="study-t ${STUDY_TONE[m.study.innovation] ?? 'plain'}" title="${esc(`Innovation selon ton étude : ${m.study.value}`)}">${esc(m.study.innovation.toLowerCase())}</span>` : '');
const requiresHtml = (m) => (m.requires === null || m.requires === undefined ? '<span class="warn">on ne sait pas</span>' : esc(m.requires.map((f) => idx.deps.get(f)?.label ?? f).join(', ') || 'rien'));
const chip = (id, cls = '') => `<button class="chip ${cls}" data-sheet="${id}" title="Fiche : ${esc(nm(id))}">${esc(nm(id))}</button>`;
// Coûts visuels du catalogue (nul / faible / moyen / élevé) dits avec des mots simples ; la valeur brute reste en infobulle.
const FPS_WORD = { nul: 'ne perd rien', faible: 'perd un peu', moyen: 'perd moyennement', 'élevé': 'perd beaucoup' };
const VRAM_WORD = { nul: 'rien', faible: 'un peu', moyen: 'pas mal', 'élevé': 'beaucoup' };
const fpsText = (x) => `Fluidité : ${FPS_WORD[x] ?? 'on ne sait pas'}`;
const vramText = (x, short = false) => `${short ? 'Mémoire' : 'Mémoire de la carte graphique'} : ${VRAM_WORD[x] ?? 'on ne sait pas'}`;

// Ce qui, dans la sélection, empêche l'installation : deux mods cochés qui se disputent, version non prise en charge.
function selectionBlockers() {
  const out = new Map();
  for (const p of E.pairsOf(idx, profile.selection)) {
    if (p.tech !== 'confirmed_conflict') continue;
    out.set(p.a, { kind: 'conflit', text: `se dispute avec ${nm(p.b)}` });
    out.set(p.b, { kind: 'conflit', text: `se dispute avec ${nm(p.a)}` });
  }
  for (const id of profile.selection) if (E.versionStatus(idx, id, profile.build) === 'unsupported') out.set(id, { kind: 'incompatible', text: `ne marche pas avec la version ${profile.build} du jeu` });
  return out;
}

function domainState(d) {
  // Graphismes : le nom du mode choisi (comme Presets affiche le nom du preset), pas un nombre.
  if (isModes(d.id)) return `<span class="dn" title="Mode graphique choisi">${esc(currentMode()?.name ?? 'Perso')}</span>`;
  if (!d.intent || !visibleIds(d.id).length) return '<span class="dn"></span>';
  const sel = profile.selection.filter((id) => moduleIds(d.id).includes(id));
  const rec = recs[d.id];
  const todo = rec?.main && !sameSet(sel, rec.main.mods);
  return `<span class="dn${todo ? ' todo' : ''}" title="${sel.length} mod${sel.length > 1 ? 's' : ''} coché${sel.length > 1 ? 's' : ''}${todo ? ' · ton choix n\'est pas celui conseillé' : ''}">${sel.length}</span>`;
}

function contribBar(domainId, id) {
  const c = E.modContribution(idx, profile, domainId, id);
  if (!c) return '';
  if (c.blocked) return `<span class="contrib" title="Ce mod empêche de calculer la note : il ne marche pas avec la version du jeu, ou il se dispute avec un autre mod"><span class="cbar"><i class="mid"></i></span><b class="bad">bloque</b></span>`;
  const w = Math.min(50, Math.abs(c.delta) * 50 / 30);
  const cls = c.delta > 0 ? 'gain' : c.delta < 0 ? 'loss' : '';
  const n = Math.abs(c.delta), pts = `${n} point${n > 1 ? 's' : ''}`;
  const title = c.checked
    ? (c.delta >= 0 ? `Coché : l'enlever ferait perdre ${pts}` : `Coché : l'enlever ferait gagner ${pts}`)
    : (c.delta >= 0 ? `Pas coché : l'ajouter ferait gagner ${pts}` : `Pas coché : l'ajouter ferait perdre ${pts}`);
  return `<span class="contrib" title="${esc(title)}"><span class="cbar"><i class="mid"></i>${cls ? `<span class="${cls}" style="${c.delta > 0 ? `left:50%;width:${w}%` : `right:50%;width:${w}%`}"></span>` : ''}</span><b class="${cls}">${c.delta > 0 ? '+' : c.delta < 0 ? '−' : '±'}${n}</b></span>`;
}

// ------------------------------------------------------------ écran Graphismes (un seul écran de décision)
const COST_TONE = { moyen: 'warn', 'élevé': 'bad' };
const vramOf = (id) => E.variantOf(idx, id, profile.variants)?.vram ?? idx.mods.get(id).visual?.vram;

// Ce que le mod apporte DANS ce groupe : seul, partagé, ou déjà fait par un autre (pas d'addition naïve).
function gfxValue(id, L) {
  const own = [], shared = [], covered = new Set();
  for (const cl of E.claimsOf(idx, id, profile.variants)) {
    const e = L.get(cl.cap);
    if (cl.level === null || cl.level <= (e.vanilla ?? 0)) continue;
    const win = e.winners.map((w) => w.mod);
    const label = E.capLabel(idx, cl.cap).toLowerCase();
    if (!win.includes(id)) win.forEach((w) => covered.add(nm(w)));
    else if (win.length === 1) own.push(label);
    else shared.push(`${label} (avec ${win.filter((w) => w !== id).map(nm).join(', ')})`);
  }
  // Un mod qui apporte quelque chose à lui seul : rien à dire (la barre +N le montre) ; seuls les cas à surveiller sont écrits.
  if (own.length) return null;
  if (shared.length) return { tone: 'warn', text: `À deux : ${shared.join(', ')}.` };
  return { tone: 'bad', text: covered.size ? `Fait doublon : ${[...covered].join(', ')} le fait déjà.` : 'N\'apporte rien de plus ici.' };
}

function gfxRow(id, L, inSel) {
  const m = idx.mods.get(id), v = m.visual ?? {};
  const variants = m.variants ?? [];
  const cond = currentMode()?.mods.find((x) => x.mod === id)?.conditional;
  const variant = !inSel || !variants.length ? '' : variants.length > 1
    ? `<select class="vsel" data-variant="${id}" aria-label="Réglage de ${esc(m.name)}" title="Réglage du mod (variante)">${variants.map((x) => `<option ${x.name === (profile.variants[id] ?? variants[0].name) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`
    : `<span class="vname" title="Réglage du mod (variante)">${esc(variants[0].name)}</span>`;
  let value;
  if (inSel) { const g = gfxValue(id, L); value = g ? `<div class="gval ${g.tone}">${esc(g.text)}</div>` : ''; }
  else {
    const adds = E.claimsOf(idx, id, profile.variants).filter((cl) => cl.level > L.get(cl.cap).low).map((cl) => E.capLabel(idx, cl.cap).toLowerCase());
    value = `<div class="gval muted">${adds.length ? `Ajouterait : ${esc(adds.join(', '))}.` : 'N\'ajouterait rien de plus.'}</div>`;
  }
  const fps = `<span class="cost ${COST_TONE[v.fps] ?? ''}" title="FPS : ${esc(v.fps ?? '?')} (estimation)">${esc(fpsText(v.fps))}</span>`;
  const vr = vramOf(id);
  const vram = `<span class="cost ${COST_TONE[vr] ?? ''}" title="Mémoire de la carte graphique (VRAM) : ${esc(vr ?? '?')} (estimation)">${esc(vramText(vr, true))}</span>`;
  return `<li class="gmod ${inSel ? 'on' : ''}">
    <input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} aria-label="Choisir ${esc(m.name)}">
    <div class="gimp" title="À quel point ça se voit, sur 10 (ton estimation)">${v.impact ?? '?'}<small>/10</small></div>
    <div class="gbody">
      <div class="gname"><button class="linkbtn strong" data-sheet="${id}">${esc(m.name)}</button>${variant}${cond && inSel ? `<span class="cond" title="${esc(cond)}">sous condition</span>` : ''}</div>
      <div class="gimpr">${esc(v.improves ?? m.role)}</div>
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
    return `<div class="gwarn"><span>Prends le réglage <b>${esc(rv.variant)}</b> de ${esc(nm(rv.mod))}</span><button class="btn small" data-set-variant="${rv.mod}" data-value="${esc(rv.variant)}">Appliquer</button></div>`;
  };
  const kindLabel = { overlap: 'ils font en partie la même chose', replaces: 'l\'un remplace l\'autre', conflict: 'ils se disputent' };
  return [
    ...prio.map((r) => `<li><b>${esc(nm(r.priority))}</b> passe avant ${esc(nm(r.participants.find((p) => p !== r.priority)))}. <span class="faint">${esc(r.reason)}.</span>${st(r)}${fix(r)}</li>`),
    ...comp.map((r) => `<li>${esc(r.participants.map(nm).join(' et '))} se complètent. <span class="faint">${esc(r.reason)}.</span>${st(r)}</li>`),
    ...other.map((r) => `<li>${esc(r.participants.map(nm).join(' et '))} : <span class="faint">${esc(r.reason)}, ${esc(kindLabel[r.kind] ?? r.kind)}.</span>${st(r)}</li>`),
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
      <span class="${on ? 'onow' : 'ochoose'}">${on ? '✓ ton choix actuel' : 'Choisir'}</span>
    </button>`;
}

function viewGraphics() {
  const dom = idx.domains.get(GFX);
  const cur = currentMode(), rec = recommendedMode(), tier = gpuTier(), gpu = detectGpu();
  const sel = profile.selection.filter((x) => gfxIds().includes(x));
  const L = E.effectiveLevels(idx, profile.selection, profile.variants);
  const fits = (md) => !tier || md.gpu === 'normal' || tier === 'premium';
  const card = (g) => (g === 'premium' ? 'très puissante' : 'normale');
  const vanilla = offer({ attr: `data-mode="${VANILLA.id}"`, on: cur?.id === VANILLA.id, name: VANILLA.name, pitch: 'L\'image du jeu de base, sans aucun mod graphique.', big: 0, bigLabel: 'mods',
    meta: 'toutes les cartes graphiques' });
  const modes = vanilla + gfxModes().map((md) => offer({ attr: `data-mode="${md.id}"`, on: cur?.id === md.id, name: md.name, pitch: md.summary, big: md.mods.length, bigLabel: 'mods',
    meta: `carte graphique ${card(md.gpu)}${md.id === rec ? ' · <em class="ok">conseillé pour toi</em>' : ''}${!fits(md) ? ' · <em class="warn">carte trop faible</em>' : ''}` })).join('');
  const gpuLine = `<label class="gpu" title="GPU">Carte graphique ${gpu ? `<b>${esc(gpu.name)}</b>` : '<span class="faint">non trouvée</span>'}
      <select id="gpu-select" aria-label="Puissance de la carte graphique"><option value="auto" ${profile.gpu === 'auto' ? 'selected' : ''}>${gpu ? `auto : ${gpu.tier === 'premium' ? 'très puissante' : 'normale'}` : 'choisir…'}</option><option value="normal" ${profile.gpu === 'normal' ? 'selected' : ''}>Normale</option><option value="premium" ${profile.gpu === 'premium' ? 'selected' : ''}>Très puissante (path tracing)</option></select></label>`;
  const custom = cur ? '' : `<p class="note">Ton propre mélange${profile.gfxMode ? `, parti de ${esc(modeName(profile.gfxMode))}. <button class="linkbtn" data-mode="${profile.gfxMode}">Revenir au mode ${esc(modeName(profile.gfxMode))}</button>` : '.'}</p>`;
  const byImpact = (a, b) => (idx.mods.get(b).visual?.impact ?? 0) - (idx.mods.get(a).visual?.impact ?? 0);
  const inList = sel.slice().sort(byImpact).map((id) => gfxRow(id, L, true)).join('');
  const outIds = gfxIds().filter((id) => !sel.includes(id)).sort(byImpact);
  const rels = gfxRelations(sel);
  return `<div class="modules"><div class="mmain gfx" data-scroll="mmain">
    <header class="mhead"><div><h1>${esc(dom.module)}</h1><p>Objectif : ${esc(dom.intent.label)}</p></div>${gpuLine}</header>
    <div class="offers">${modes}</div>
    ${custom}
    <div class="mlayout">
      <section class="sec"><h2>Mods choisis <span>${sel.length}</span></h2>
        <ul class="glist">${inList || '<li class="empty">Aucun mod : jeu de base.</li>'}</ul>
        ${outIds.length ? `<details class="gout"><summary>Pas choisis (${outIds.length})</summary><ul class="glist">${outIds.map((id) => gfxRow(id, L, false)).join('')}</ul></details>` : ''}
        ${rels.length ? `<h2 class="h2b" title="Quand deux mods touchent la même chose, l'un doit passer en premier">Qui passe avant qui</h2>
        <ul class="notes">${rels.join('')}</ul>` : ''}
      </section>
      ${deltaSection(GFX)}
    </div>
  </div></div>`;
}

function viewModules() {
  if (isModes(ui.domain)) return viewGraphics();
  const dom = idx.domains.get(ui.domain);
  const rec = recs[ui.domain];
  const head = `<header class="mhead"><div><h1>${esc(dom.module ?? dom.label)}</h1>
      <p>${dom.intent ? `Objectif : ${esc(dom.intent.label)}` : 'Pas d\'objectif pour ce module.'}</p></div>${dom.intent ? scoreBlock(rec) : ''}</header>`;
  const n = visibleIds(ui.domain).length, hidden = moduleIds(ui.domain).length - n;
  const presetNote = activePreset() && hidden ? `<p class="note">Preset ${esc(activePreset().name)} : ${n} mod${n > 1 ? 's' : ''} ici, ${hidden} caché${hidden > 1 ? 's' : ''}.</p>` : '';
  const mods = dom.intent && !n
    ? `<section class="sec"><h2>Les mods</h2><p class="empty">Aucun mod de ce module dans le preset ${esc(activePreset()?.name ?? '')}. Choisis « Custom » dans Preset pour voir tous les mods.</p></section>`
    : `<section class="sec"><h2>Les mods</h2>${dom.intent ? recoLine(rec) : ''}${presetNote}${modTable(rec)}${dom.intent ? relNotes() : ''}</section>`;
  return `<div class="modules"><div class="mmain" data-scroll="mmain">${head}<div class="mlayout">${mods}${deltaSection(ui.domain)}</div></div></div>`;
}

// Note de TON choix dans ce module, avec un mot ; la note du choix conseillé en dessous si elle diffère.
function scoreBlock(rec) {
  const s = E.moduleScore(idx, profile, ui.domain), r = rec?.main?.score;
  // Un clic sur la note ouvre son détail (« Comment la note est calculée »), dit seulement dans l'info-bulle.
  const title = 'Note de ton choix, sur 100, calculée par CBModTune. Elle ne dit pas si les mods marchent ensemble. Clique pour voir comment elle est calculée.';
  const attrs = `title="${title}"${rec?.main ? ' data-score-detail role="button" tabindex="0"' : ''}`;
  // Choix bloqué (dispute ou version) : pas de note du tout, et on le dit en toutes lettres.
  if (!s) return `<div class="mscore blocked" ${attrs}><div><b>Pas de note</b></div><small>à régler : dispute ou version${r ? ` · conseillé : ${esc(E.fmtScore(r))}/100` : ''}</small></div>`;
  const sub = r && E.fmtScore(r) !== E.fmtScore(s) ? `<small>ton choix · conseillé : ${esc(E.fmtScore(r))}</small>` : '';
  return `<div class="mscore${s.low >= 70 ? ' good' : ''}" ${attrs}>
      <div><b>${esc(E.fmtScore(s))}</b><span>/100</span></div><em class="sword">${esc(E.scoreWord(s))}</em>${sub}</div>`;
}

// Le conseil tient en une phrase, au-dessus de la liste qu'il commente.
function recoLine(rec) {
  if (!rec?.main) return '<p class="reco bad">Aucun groupe de mods ne marche avec ces réglages.</p>';
  const m = rec.main;
  const sel = profile.selection.filter((id) => moduleIds(ui.domain).includes(id));
  const what = m.mods.length ? `${m.mods.map((id) => `<b>${esc(nm(id))}</b>`).join(' + ')}. Ils font <b>${Math.round(m.C.low * 100)} %</b> de l'objectif` : 'aucun mod, le jeu de base suffit';
  const alts = rec.alternatives.length;
  return `<p class="reco">Conseillé : ${what}. ${alts ? `<span class="reco-links"><button class="linkbtn" data-alternatives>${alts} autre${alts > 1 ? 's' : ''} choix</button></span>` : ''}
      ${sameSet(sel, m.mods) ? '' : '<button class="btn small" data-apply="main">Revenir au conseil</button>'}</p>`;
}

// Sous la liste : les liens entre les mods cochés, en phrases.
function relNotes() {
  const mine = visibleIds(ui.domain), sel = profile.selection;
  const conflicts = E.pairsOf(idx, sel).filter((p) => p.tech === 'confirmed_conflict' && (mine.includes(p.a) || mine.includes(p.b)));
  const comp = idx.cat.relations.filter((r) => (r.kind === 'complements' || r.kind === 'synergy') && r.participants.every((p) => sel.includes(p)) && r.participants.some((p) => mine.includes(p)));
  // Une phrase courte par paire ; la raison et l'état technique restent dans l'info-bulle.
  const why = (r) => [r.reason, r.technical_status && r.technical_status !== 'unknown' ? `Ils ${E.TECH[r.technical_status].label}` : ''].filter(Boolean).join('. ');
  const items = [
    ...conflicts.map((p) => `<li class="bad">${esc(nm(p.a))} et ${esc(nm(p.b))} se disputent : ${esc(p.rels.find((r) => r.technical_status === 'confirmed_conflict')?.reason ?? 'ils ne marchent pas ensemble')}.</li>`),
    ...comp.map((r) => `<li title="${esc(why(r))}">${esc(r.participants.map(nm).join(' et '))} se complètent.</li>`),
  ];
  return items.length ? `<ul class="notes">${items.join('')}</ul>` : '';
}

function modTable(rec) {
  const ids = visibleIds(ui.domain);
  if (!ids.length) return '<p class="empty">Aucun mod dans ce module.</p>';
  if (!ui.selectedMod || !ids.includes(ui.selectedMod)) ui.selectedMod = ids[0];
  const blkSel = selectionBlockers();
  const decision = (id) => {
    // Un mod COCHÉ qui bloque l'installation l'emporte sur son avis par rapport au conseil.
    if (blkSel.has(id)) { const b = blkSel.get(id); return { decision: b.kind, tone: 'bad', text: `${b.text} : à décocher avant d'installer` }; }
    return rec?.decisions.get(id) ?? { decision: 'non évalué', tone: 'warn', text: 'module sans objectif' };
  };
  const order = ['conflit', 'retenu', 'ajoutable', 'conflit suspecté', 'incompatible', 'redondant', 'remplacé', 'exclu', 'non évalué'];
  const sorted = [...ids].sort((a, b) => order.indexOf(decision(a).decision) - order.indexOf(decision(b).decision));
  const rows = sorted.map((id) => {
    const m = idx.mods.get(id), d = decision(id);
    const inSel = profile.selection.includes(id), pinned = profile.pinned.includes(id);
    const sel = id === ui.selectedMod;
    const why = [
      esc(d.text.charAt(0).toUpperCase() + d.text.slice(1)),
      d.why ? `Pas choisi car : ${esc(d.why)}` : '',
      m.study ? `ton étude : nouveauté ${esc(m.study.innovation.toLowerCase())}` : '',
    ].filter(Boolean).join(' · ');
    return `<tr class="mrow${sel ? ' sel' : ''}${inSel ? ' on' : ''}" data-select="${id}" tabindex="0" aria-selected="${sel}">
        <td class="c-check"><input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} ${pinned ? 'disabled title="Toujours gardé (épinglé) : change-le dans sa fiche"' : ''} aria-label="Choisir ${esc(m.name)}"></td>
        <td class="c-mod"><button class="linkbtn name" data-sheet="${id}" title="Ouvrir la fiche">${esc(m.name)}</button>${pinned ? '<span class="pinmark" title="Épinglé">toujours gardé</span>' : ''}<span class="role">${esc(m.role)}</span></td>
        <td class="c-contrib">${contribBar(ui.domain, id)}</td>
        <td class="c-choice"><span class="st ${DECISION_TONE[d.decision]}" title="${esc(`${d.text} (${DECISION_TERM[d.decision]})`)}">${esc(DECISION_LABEL[d.decision].toLowerCase())}</span></td>
      </tr>${sel ? `<tr class="why-row"><td></td><td colspan="3">${why}</td></tr>` : ''}`;
  }).join('');
  return `<table class="mods"><thead><tr><th></th><th>Mod</th><th title="Coché : points perdus si on l'enlève. Pas coché : points gagnés si on l'ajoute.">Points</th><th>Avis</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// Fenêtre Détail : les six morceaux de la note, avec un vrai nom ; la lettre et le poids restent visibles.
const AXES = [
  ['C', 'Objectif atteint', 'couverture de l\'objectif', 'plus c\'est haut, mieux c\'est'],
  ['D', 'Se voit souvent en jouant', 'profondeur / exposition utile', 'plus c\'est haut, mieux c\'est'],
  ['E', 'Preuves que ça marche', 'solidité des preuves du groupe', 'plus c\'est haut, mieux c\'est'],
  ['R', 'Doublons', 'redondance résiduelle', 'plus c\'est bas, mieux c\'est'],
  ['M', 'Entretien', 'charge de maintenance', 'plus c\'est bas, mieux c\'est'],
  ['P', 'Poids pour l\'ordinateur', 'coût technique estimé', 'plus c\'est bas, mieux c\'est'],
];
const signed = (x, sign) => `${sign}${dec2(x)}`;

function scoreDetailHtml(m) {
  const w = E.SCORE_WEIGHTS;
  const val = { C: range(m.C.low, m.C.high, dec2), D: range(m.D.low, m.D.high, dec2), E: dec2(m.E), R: dec2(m.R), M: dec2(m.M), P: range(m.P.low, m.P.high, dec2) };
  const rows = AXES.map(([k, name, term, hint]) => [k, name, term, hint, val[k], signed(w[k], 'CDE'.includes(k) ? '+' : '−')]);
  return `<p class="lead">La note va de 0 à 100. Elle mélange six choses, chacune notée de 0 à 1. Elle ne dit pas si les mods marchent ensemble.</p>
    <table class="t"><thead><tr><th>Ce qu'on mesure</th><th class="num">Valeur</th><th class="num" title="Poids dans la note">Compte pour</th></tr></thead><tbody>${rows.map((r) => `<tr><td><b>${esc(r[1])}</b> <span class="faint" title="${esc(r[2])}">${r[0]}</span><small class="hint">${esc(r[3])}</small></td><td class="num">${esc(r[4])}</td><td class="num">${esc(r[5])}</td></tr>`).join('')}</tbody></table>
    <p class="lead" style="margin-top:10px">Note : <b>${esc(E.fmtScore(m.score))}/100</b>, ${esc(E.scoreWord(m.score))} · objectif atteint à ${esc(range(m.C.low, m.C.high, pct))}${m.C.exact ? '' : ', une fourchette car une donnée manque'}.</p>
    <p class="legend">Formule : 100 × (0,65·C + 0,20·D + 0,15·E − 0,15·R − 0,10·M − 0,10·P), entre 0 et 100. Les poids ne sont pas encore réglés. Si deux groupes ont ${E.DECISION_MARGIN} points d'écart ou moins, on garde le plus court.</p>`;
}

// Gagné / perdu par rapport au choix conseillé, avec le niveau du jeu de base toujours cité.
function altGainText(rec, mods) {
  const cmp = E.compare(idx, uniq([...rec.fixed, ...rec.main.mods]), uniq([...rec.fixed, ...mods]));
  const LV = E.effectiveLevels(idx, []);
  const fmt = (r) => `${E.capLabel(idx, r.cap).toLowerCase()} (${lv(r.before)} → ${lv(r.after)}, jeu de base : ${lv(LV.get(r.cap))})`;
  return { gains: cmp.gains.map(fmt), losses: cmp.losses.map(fmt) };
}

function alternativesHtml(rec) {
  return `<p class="lead">D'autres groupes possibles, comparés au choix conseillé.</p><ul class="alts">${rec.alternatives.map((a, i) => {
    const added = a.mods.filter((x) => !rec.main.mods.includes(x)), removed = rec.main.mods.filter((x) => !a.mods.includes(x));
    const { gains, losses } = altGainText(rec, a.mods);
    const diff = [added.length ? `Ajoute ${esc(names(added))}.` : '', removed.length ? `Enlève ${esc(names(removed))}.` : ''].filter(Boolean).join(' ');
    const effect = [gains.length ? `Gagne : ${esc(gains.join(', '))}.` : '', losses.length ? `Perd : ${esc(losses.join(', '))}.` : ''].filter(Boolean).join(' ') || 'Même résultat.';
    return `<li><div class="chips">${a.mods.map((id) => chip(id)).join('<span class="plus">+</span>')}</div>
      <div class="ad">${diff ? `${diff} ` : ''}${effect} Note : <b>${esc(E.fmtScore(a.score))}/100</b>, ${esc(E.scoreWord(a.score))}.</div>
      <div class="actions"><button class="btn small" data-apply="${i}" data-close-after>Choisir ce groupe</button></div></li>`;
  }).join('')}</ul>`;
}

// ------------------------------------------------------------ fiche d'un mod (inspecteur complet)

const KIND_TONE = { complements: 'ok', synergy: 'ok', overlap: 'muted', replaces: 'muted', technical: 'plain' };

function relItem(r, focus) {
  const others = r.participants.filter((p) => p !== focus);
  const pair = r.kind === 'replaces' ? `${nm(r.direction)} remplace ${names(r.participants.filter((p) => p !== r.direction))}` : `${nm(focus)} + ${names(others)}`;
  const k = E.RELATION_KINDS[r.kind];
  const tech = r.technical_status ?? 'unknown';
  const outside = others.filter((o) => !profile.selection.includes(o));
  return `<li>
    <div class="pair">${esc(pair)}${outside.length ? ` ${tag('pas coché', 'plain', 'Hors sélection')}` : ''}</div>
    <div class="rel">${tag(k.label, KIND_TONE[r.kind], k.term)} : ${esc(r.reason)}</div>
    <div class="tech">Ensemble : ${tag(E.TECH[tech].label, E.TECH[tech].tone, E.TECH[tech].term)} · preuve : ${r.evidence === 'demo-only' ? 'non vérifiée' : esc(r.evidence ?? 'aucune')} · touche à : ${esc((r.scope ?? []).map((c) => E.capLabel(idx, c).toLowerCase()).join(', ') || 'pas précisé')}</div>
    ${r.kind === 'replaces' ? '<div class="hint">L\'un remplace l\'autre : ça ne veut pas dire qu\'ils se disputent.</div>' : ''}
    ${r.kind === 'overlap' ? '<div class="hint">Ils font en partie la même chose : ça ne veut pas dire qu\'ils se disputent.</div>' : ''}
  </li>`;
}

function sheetHtml(id) {
  const m = idx.mods.get(id);
  const pinned = profile.pinned.includes(id), excluded = profile.excluded.includes(id), inSel = profile.selection.includes(id);
  const dom = m.domains.find((d) => recs[d]) ?? m.domains[0];
  const d = recs[dom]?.decisions.get(id);
  // Ce que le mod change, seul, comparé au jeu de base : mêmes barres et même repère que partout.
  const LV = E.effectiveLevels(idx, []), LM = E.effectiveLevels(idx, [id], profile.variants);
  const caps = uniq(E.claimsOf(idx, id, profile.variants).map((c) => c.cap)).map((cap) => deltaRow(cap, LV.get(cap), LM.get(cap), { withLabel: 'avec ce mod', noBy: true })).join('');
  const scope = `<span class="seg" role="group" aria-label="Portée">
      <button data-scope="combo" aria-pressed="${ui.scope === 'combo'}">Avec tes mods</button>
      <button data-scope="mod" aria-pressed="${ui.scope === 'mod'}">Tous ses liens</button></span>`;
  let body;
  if (ui.scope === 'combo') {
    const partners = profile.selection.filter((x) => x !== id);
    const statuses = partners.map((p) => E.pairStatus(idx, id, p));
    const documented = statuses.filter((s) => s.documented).sort((a, b) => E.TECH[b.tech].severity - E.TECH[a.tech].severity);
    const undocumented = statuses.filter((s) => !s.documented);
    const items = documented.flatMap((s) => s.rels.map((r) => relItem(r, id)));
    if (undocumented.length) items.push(`<li><div class="pair">Aucun lien connu</div><div class="rel">${esc(undocumented.map((s) => nm(s.b)).join(', '))}</div>
      <div class="tech">Ensemble : ${tag(E.TECH.unknown.label, 'warn', E.TECH.unknown.term)}</div></li>`);
    const g = E.groupReserve(idx, [id, ...partners]);
    if (g && g.status !== 'tested_compatible') items.push(`<li><div class="pair">Les ${partners.length + 1} mods ensemble</div><div class="tech">${tag('jamais testés tous ensemble', 'warn', 'non certifié')}</div></li>`);
    body = `<p class="intro">Comparé à tes mods cochés${inSel ? '' : ', comme s\'il était ajouté'}.</p><ul class="assoc">${items.join('') || '<li class="empty">Aucun autre mod coché.</li>'}</ul>`;
  } else {
    const rels = idx.relsByMod.get(id) ?? [];
    body = rels.length ? `<ul class="assoc">${rels.map((r) => relItem(r, id)).join('')}</ul>` : '<div class="empty">Aucun lien connu avec d\'autres mods.</div>';
  }
  const vs = { supported: 'oui, d\'après l\'auteur', unknown: '<span class="warn">on ne sait pas</span>', unsupported: '<span class="bad">non</span>' }[E.versionStatus(idx, id, profile.build)];
  const link = m.nexus_id
    ? `<a href="https://www.nexusmods.com/cyberpunk2077/mods/${m.nexus_id}" target="_blank" rel="noopener noreferrer">page Nexus ↗</a>`
    : '<span class="faint">pas de lien Nexus (numéro inconnu)</span>';
  return `<div class="sheet-top">
      ${d ? `<p class="sheet-dec"><b class="${DECISION_TONE[d.decision]}" title="${esc(DECISION_TERM[d.decision])}">${DECISION_LABEL[d.decision]}</b>${FIT_LABEL[d.fit] ? `, <span class="fit ${d.fit}">${FIT_LABEL[d.fit]}</span>` : ''} · <span class="sheet-why">${esc(d.text)}</span></p>` : ''}
      <p class="sheet-role">${esc(m.role)}</p>
      <dl class="kv">
        <dt>Version du mod</dt><dd>${!m.release.version || m.release.version === 'DEMO' ? 'inconnue' : esc(m.release.version)}</dd>
        <dt>Marche avec le jeu ${esc(profile.build)} ?</dt><dd>${vs}</dd>
        <dt title="Dépendances">A besoin de</dt><dd>${requiresHtml(m)}</dd>
        ${m.visual ? `<dt>Ce qui se voit</dt><dd>${m.visual.impact}/10 : ${esc(m.visual.improves)}. <span title="FPS : ${esc(m.visual.fps)}">${esc(fpsText(m.visual.fps))}.</span> <span title="VRAM : ${esc(vramOf(m.id) ?? m.visual.vram)}">${esc(vramText(vramOf(m.id) ?? m.visual.vram))}.</span> <span class="faint">Ce sont des estimations.</span></dd>` : ''}
        ${m.study ? `<dt>Ton étude</dt><dd>nouveauté ${studyTag(m)}. ${esc(m.study.value)}</dd>` : ''}
        ${m.note ? `<dt>À savoir</dt><dd>${esc(m.note)}</dd>` : ''}
        <dt>Lien</dt><dd>${link}</dd>
      </dl>
      <h3 class="sub">Ce qu'il change, seul, dans le jeu</h3>
      <div class="delta">${deltaLegend('avec ce mod')}${caps}</div>
      <div class="row-actions">
        <button class="btn small" data-toggle-sheet="${id}" ${pinned ? 'disabled' : ''}>${inSel ? 'Décocher' : 'Cocher'}</button>
        <button class="btn small" data-pin="${id}" title="${pinned ? 'Désépingler' : 'Épingler'}">${pinned ? 'Ne plus toujours garder' : 'Toujours garder'}</button>
        <button class="btn small" data-exclude="${id}" ${pinned ? 'disabled' : ''} title="${excluded ? 'Réintégrer' : 'Exclure'}">${excluded ? 'Remettre' : 'Mettre de côté'}</button>
      </div></div>
    <h3 class="sub">Avec les autres mods ${scope}</h3>${body}`;
}

function openSheet(id) {
  ui.sheet = id;
  ui.selectedMod = idx.mods.get(id)?.domains.includes(ui.domain) ? id : ui.selectedMod;
  openModal(nm(id), sheetHtml(id));
}

// ------------------------------------------------------------ pied de fenêtre

// Ce que le moteur a besoin de savoir pour conseiller les choix d'installation : carte graphique et langue.
const installCtx = () => ({ gpuTier: gpuTier(), lang: typeof navigator !== 'undefined' ? navigator.language : null });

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
    ? ` <b class="cnt" aria-label="${esc(plural(i.count, 'changement', 'changements'))}">${i.count}</b>` : '';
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
      ${barMsg.settings ? '<button class="btn small" data-tab="reglages">Ouvrir Réglages</button>' : barMsg.downloads ? '<button class="btn small" data-tab="telechargements">Ouvrir Téléchargements</button>' : ''}
      <button class="linkbtn sb-msg-x" data-bar-msg-close aria-label="Fermer ce message">Fermer</button></div>` : '';
  const done = st.install.state === 'done';
  const buttons = done
    ? installButton(st.install) + st.play.map(playButton).join('')
    : st.play.map(playButton).join('') + installButton(st.install);
  return `${msg}<div class="facts">
      <span><b>${profile.selection.length}</b> mods choisis</span>
      ${blocking ? `<button class="sb-bad" data-problems>${plural(blocking, 'problème', 'problèmes')} à régler</button>` : ''}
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

function openModal(title, body, foot = '') {
  if (!body.includes('sheet-top')) ui.sheet = null;
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = body;
  $('#modal-foot').innerHTML = foot;
  $('#modal-foot').hidden = !foot;
  const d = $('#modal');
  if (!d.open) d.showModal();
}

const loadWord = (x) => (x < 1 ? 'léger' : x < 2.5 ? 'moyen' : 'lourd');
const loadLabel = (lo, hi) => (loadWord(lo) === loadWord(hi) ? loadWord(lo) : `${loadWord(lo)} à ${loadWord(hi)}`);
const maintWord = (x) => (x < 1 ? 'peu' : x < 2.5 ? 'moyen' : 'beaucoup');

function costOf(ids) {
  const mods = ids.map((id) => idx.mods.get(id));
  const known = mods.reduce((a, m) => a + (m.tech_cost ?? 0), 0);
  const unk = mods.filter((m) => m.tech_cost === null || m.tech_cost === undefined).length;
  return { low: known, high: known + 0.5 * unk, unknown: unk, maint: mods.reduce((a, m) => a + (m.maintenance ?? 0), 0) };
}

// Points de choix d'un mod (voix, langues…) : sous sa ligne, dans Téléchargements. Ils pré-cochent, par leur nom,
// les fichiers Nexus du mod qui leur correspondent (hints, downloads.js).
const PLACE_WORD = { game: 'dans le jeu', outside: 'hors du jeu' };
const optLabels = (c, ids) => c.options.filter((o) => ids.includes(o.id)).map((o) => o.label).join(' + ');

function choiceHtml(c) {
  const type = c.pick === 'one' ? 'radio' : 'checkbox';
  const name = `ic-${c.mod}-${c.id}`;
  const opts = c.options.map((o) => {
    const req = o.requires.map((r) => { const d = idx.deps.get(r); return d ? `${d.label} (${PLACE_WORD[d.place]})` : r; });
    return `<label class="iopt${o.selected ? ' on' : ''}">
        <input type="${type}" name="${esc(name)}" value="${esc(o.id)}" data-ichoice-mod="${esc(c.mod)}" data-ichoice-id="${esc(c.id)}" ${o.selected ? 'checked' : ''}>
        <span class="ol"><span class="oname2">${esc(o.label)}${o.selected ? ' <em class="active">choisi</em>' : ''}${o.isDefaultOption ? ' <em class="ok">conseillé pour toi</em>' : ''}</span>
        ${o.pitch ? `<small>${esc(o.pitch)}</small>` : ''}${req.length ? `<small>Demande en plus : ${esc(req.join(', '))}.</small>` : ''}</span></label>`;
  }).join('');
  const many = c.pick === 'many' ? `<p class="faint ihint">Tu peux en prendre plusieurs${c.min ? ` (au moins ${c.min})` : ''}.</p>` : '';
  const back = c.isDefault ? '' : ` Tu as choisi autre chose. <button class="linkbtn" data-ichoice-reset="${esc(c.mod)}" data-ichoice-id="${esc(c.id)}">Revenir au conseil</button>`;
  return `<div class="ichoice">
      <div class="iq"><b>${esc(c.modName)} : ${esc(c.label)}</b><span class="iqq">${esc(c.question)}</span></div>
      <p class="iwhy">Conseillé pour toi : <b>${esc(optLabels(c, c.default))}</b>, car ${esc(c.why)}.${back}</p>
      ${many}<div class="iopts">${opts}</div></div>`;
}

let choicesByMod = new Map(); // rempli par downloadItems()
function choicesHtml(item) {
  const list = item.kind === 'mod' ? choicesByMod.get(item.key) ?? [] : [];
  return list.length ? `<div class="dl-choices" data-dl-choices="${esc(item.key)}"><div class="dl-ch-h">Tes choix</div>${list.map(choiceHtml).join('')}</div>` : '';
}

// « N problèmes à régler » : ce qui empêche d'installer (deux mods qui se disputent, version du jeu non prise en charge).
function openProblems() {
  const plan = E.preparePlan(idx, profile, installCtx());
  const blk = selectionBlockers();
  const mods = profile.selection.filter((id) => blk.has(id));
  openModal('À régler avant d\'installer', `${plan.blocking.length ? `<div class="notice bad" data-problems-list><b>À régler avant d'installer</b><ul>${plan.blocking.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : '<p class="empty">Aucun problème bloquant.</p>'}
    ${mods.length ? `<h3 class="sub">Mods concernés</h3><ul class="inst">${mods.map((id) => `<li class="blk"><span class="iname">${esc(nm(id))}</span><span class="bad">bloque : ${esc(blk.get(id).text)}</span> <button class="linkbtn" data-sheet="${id}">fiche</button></li>`).join('')}</ul>` : ''}`,
  '<button class="btn" data-close>Fermer</button>');
}

// Liste du gestionnaire de téléchargements = le plan d'installation : outils dans l'ordre, puis les mods.
// Les options choisies d'un mod (voix, langue…) servent à pré-cocher, par leur nom, les fichiers Nexus du mod
// qui leur correspondent (hints) ; les vrais fichiers et leurs identifiants viennent toujours de l'API.
function downloadItems() {
  const inst = E.resolveInstall(idx, profile, installCtx());
  const needed = new Map(inst.deps.map((d) => [d.id, d.neededBy]));
  const place = new Map(inst.deps.map((d) => [d.id, d.place]));
  const hints = new Map();
  choicesByMod = new Map();
  for (const c of inst.choices) {
    hints.set(c.mod, [...(hints.get(c.mod) ?? []), ...c.options.filter((o) => o.selected).map((o) => o.label)]);
    choicesByMod.set(c.mod, [...(choicesByMod.get(c.mod) ?? []), c]);
  }
  // La variante d'un mod graphique (« Balanced », « Ultra »…) coche aussi, par son nom, le fichier qui lui correspond.
  for (const id of profile.selection) {
    const v = (idx.mods.get(id)?.variants ?? []).length ? (profile.variants[id] ?? defaultVariant(id)) : null;
    if (v) hints.set(id, [...(hints.get(id) ?? []), v]);
  }
  return inst.items.filter((i) => i.kind !== 'option').map((i) => ({
    key: i.kind === 'mod' ? i.key : `fw:${i.key}`, // même clé que itemsFromSelection (downloads.js)
    kind: i.kind === 'mod' ? 'mod' : 'framework',
    label: i.label,
    nexusId: Number.isInteger(i.nexus_id) && i.nexus_id > 0 ? i.nexus_id : null,
    place: i.kind === 'mod' ? 'game' : place.get(i.key) ?? 'game',
    ...(i.kind === 'mod' ? { hints: hints.get(i.key) ?? [] } : { parent: needed.get(i.key) ?? [] }),
  }));
}

function openRecap(li) {
  openModal('Récap de l\'installation', recapHtml(li), '<button class="btn" data-close>Fermer</button>');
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

function viewProfil() {
  const list = (ids, action, label) => (ids.length
    ? `<ul class="names">${ids.map((id) => `<li><span>${esc(nm(id))}</span>${action ? `<button class="linkbtn" data-${action}="${id}">${label}</button>` : ''}</li>`).join('')}</ul>`
    : '<p class="empty">Aucun.</p>');
  const count = (a) => `<span>${a.length}</span>`;
  return `<div class="page">
    <header class="mhead"><div><h1>Profil</h1></div>
      <div class="actions-group" role="group" aria-label="Sauvegarde du profil">
        <button class="btn small" data-export-profile title="Fichier JSON">Enregistrer dans un fichier</button>
        <button class="btn small" data-export-plan title="La liste des mods, de leurs outils et de tes choix (fichier JSON)">Enregistrer la liste</button>
        <label class="btn small">Ouvrir un fichier <input type="file" id="import-file" accept="application/json,.json" hidden></label>
        <button class="btn small" data-reset>Tout remettre à zéro</button>
      </div></header>
    <div class="mlayout">
      <section class="sec">
        <h2>Toi</h2>
        <dl class="kv">
          <dt><label for="profile-name">Nom</label></dt><dd><input type="text" id="profile-name" value="${esc(profile.name)}" maxlength="60"></dd>
          <dt>Dossier du jeu</dt><dd>${inLauncher() ? (gameDir() ? `<code>${esc(window.NL_OS === 'Windows' ? gameDir().replace(/\//g, '\\') : gameDir())}</code>` : '<button class="linkbtn" data-tab="reglages">à choisir dans Réglages</button>') : '<span class="faint">se choisit dans l\'application CBModTune.exe</span>'}</dd>
        </dl>
        <h2 class="h2b">Dernière installation</h2>
        ${profile.lastInstall ? `<p class="last-inst">Le ${esc(fmtDate(profile.lastInstall.date))} · ${profile.lastInstall.done.reduce((a, d) => a + d.count, 0)} fichiers copiés · ${profile.lastInstall.deps.filter((d) => d.present).length} outils sur ${profile.lastInstall.deps.length} présents
          <button class="btn small" data-open-last-install>Revoir le récap</button></p>` : '<p class="empty">Aucune pour l\'instant.</p>'}
        <h2 class="h2b"${inLauncher() ? ' title="Pour les désinstaller : Téléchargements"' : ''}>Mods installés ${count(profile.installed)}</h2>${list(profile.installed)}
        <h2 class="h2b" title="Épinglés : CBModTune ne les enlève jamais">Toujours gardés ${count(profile.pinned)}</h2>${list(profile.pinned, 'pin', 'ne plus garder')}
        <h2 class="h2b" title="Exclus : CBModTune ne les choisit jamais">Mis de côté ${count(profile.excluded)}</h2>${list(profile.excluded, 'exclude', 'remettre')}
      </section>
      <section class="sec">
        <h2 title="Du plus récent au plus ancien">Historique</h2>
        ${profile.journal.length ? `<table class="t journal"><tbody>${profile.journal.slice(0, 60).map((j) => `<tr><td class="jwhen">${esc(fmtDate(j.date))}<span>${esc(j.type)}</span></td><td>${esc(j.text)}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">Vide.</p>'}
      </section>
    </div></div>`;
}

// ------------------------------------------------------------ Presets (grille comparative)
// Une colonne par offre : Custom (aucun preset, tous les mods) puis chaque preset du catalogue.
// « Cochés automatiquement » : la même fonction autoSelection que l'application d'un preset, sur une copie du profil.
function viewPresets() {
  const gfx = gfxIds();
  const all = idx.cat.mods.filter((m) => !gfx.includes(m.id)).map((m) => m.id);
  const offers = [VANILLA, ...presets(), { id: '', name: 'Custom', mods: all }]; // Vanilla d'abord, Custom tout à droite
  const PITCH = { vanilla: 'Le jeu de base : aucun mod, tout sur OFF.', '': 'Tous les mods sont permis. L\'outil garde les meilleurs.', essentials: 'Pour bien commencer : l\'essentiel, sans prise de tête.', complete: 'Pour aller plus loin : plus de mods à départager.' };
  const cards = offers.map((o) => {
    const on = (profile.preset ?? '') === o.id;
    const origin = on ? null : originState(profile, o.id);
    const sel = on ? profile.selection : origin.selection;
    const nOn = o.mods.filter((m) => sel.includes(m)).length;
    const n = on ? 0 : resumeCount(o.id, origin);
    return offer({ attr: `data-preset="${esc(o.id)}"`, on, name: o.name, pitch: PITCH[o.id] ?? '', big: nOn, bigLabel: 'mods activés', title: o.description ?? '',
      resume: n ? { attr: `data-preset-resume="${esc(o.id)}"`, n } : null });
  }).join('');

  // La formule active : chaque mod de la liste, ON s'il fait partie du combo parfait, OFF sinon, avec la raison.
  const pool = isVanilla() ? all : activePreset()?.mods ?? all;
  const blk = selectionBlockers();
  // Raison complète (info-bulle) et raison courte (affichée) d'un mod sur OFF : mêmes faits, venus du moteur.
  const reason = (d) => {
    if (!d) return 'Pas noté.';
    const why = d.why ? ` Pas choisi car : ${d.why}.` : '';
    const label = DECISION_LABEL[d.decision] ?? d.decision;
    const text = d.text.charAt(0).toUpperCase() + d.text.slice(1);
    return `${d.text.toLowerCase().startsWith(label.toLowerCase()) ? text : `${label} : ${d.text}`}.${why}`;
  };
  const cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const shortReason = (d) => {
    if (!d) return 'Pas noté';
    if (d.decision === 'redondant') return d.by?.length ? `Fait doublon avec ${d.by.join(' et ')}` : 'Fait doublon';
    if (d.decision === 'remplacé') return `Remplacé par ${nm(d.by)}`;
    if (d.decision === 'conflit suspecté') return `Risque de dispute avec ${nm(d.with)}`;
    if (d.decision === 'ajoutable') return 'Moins utile que ceux choisis';
    if (d.decision === 'retenu') return 'Conseillé';
    return cap1(d.text.split(' : ')[0]);
  };
  const groups = idx.cat.domains.filter((d) => !isModes(d.id) && moduleIds(d.id).some((id) => pool.includes(id))).map((d) => {
    const ids = moduleIds(d.id).filter((id) => pool.includes(id));
    const onIds = ids.filter((id) => profile.selection.includes(id)), offIds = ids.filter((id) => !profile.selection.includes(id));
    const row = (id) => {
      const inSel = profile.selection.includes(id), b = blk.get(id);
      const tone = b ? 'bad' : inSel ? 'ok' : 'muted';
      // ON : rien à ajouter (l'étiquette le dit) ; OFF : une raison courte, la raison complète en info-bulle.
      const dec = !b && !inSel && !isVanilla() ? recs[d.id]?.decisions.get(id) : null;
      const text = b ? `${cap1(b.text)}, à retirer.` : dec || (!inSel && !isVanilla()) ? `${shortReason(dec)}.` : '';
      return `<li class="pmod ${inSel ? 'on' : 'off'}">
        <input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} ${profile.pinned.includes(id) ? 'disabled title="Toujours gardé"' : ''} aria-label="Activer ${esc(nm(id))}">
        <span class="pstate ${tone}">${b ? 'BLOQUE' : inSel ? 'ON' : 'OFF'}</span>
        <div class="gbody"><button class="linkbtn strong" data-sheet="${id}">${esc(nm(id))}</button>${text ? `<div class="gimpr"${dec ? ` title="${esc(reason(dec))}"` : ''}>${esc(text)}</div>` : ''}</div>
        <div class="pcontrib">${contribBar(d.id, id)}</div></li>`;
    };
    return `<div class="pgrp"><h3 class="pgrp-h"><button class="linkbtn" data-open-module="${d.id}">${esc(d.label)}</button><span>${onIds.length} on · ${offIds.length} off</span></h3>
      <ul class="glist">${[...onIds, ...offIds].map(row).join('')}</ul></div>`;
  }).join('');
  const gfxSel = profile.selection.filter((id) => gfx.includes(id));
  // un mod peut appartenir à deux modules : on compte chaque mod une seule fois
  const nOn = pool.filter((id) => profile.selection.includes(id)).length, nOff = pool.length - nOn;
  // Les catégories où au moins un mod est ON : combien (le détail du jeu est dans Vue d'ensemble).
  const cats = idx.cat.domains.filter((d) => moduleIds(d.id).length).map((d) => {
    const ids = moduleIds(d.id), inList = isModes(d.id) ? ids : ids.filter((id) => pool.includes(id));
    const on = ids.filter((id) => profile.selection.includes(id)).length;
    return on ? `<li><button class="linkbtn" data-open-module="${d.id}">${esc(d.label)}</button>
      <span class="cn"><b>${on}</b> on <small>sur ${inList.length}</small></span></li>` : '';
  }).join('');
  return `<div class="modules"><div class="mmain" data-scroll="presets">
    <header class="mhead"><div><h1 title="Un preset est une liste de mods : CBModTune y active le meilleur groupe et laisse le reste sur OFF.">Presets</h1></div></header>
    <div class="offers">${cards}</div>
    <div class="mlayout">
      <section class="sec"><h2>Les mods de ${esc(activePreset()?.name ?? 'Custom')} <span>${nOn} on · ${nOff} off</span></h2>
        ${groups}
        <div class="pgrp"><h3 class="pgrp-h" title="Les graphismes ne dépendent pas du preset : ils se choisissent par mode."><button class="linkbtn" data-open-module="${GFX}">Graphismes</button><span>${gfxSel.length} on · mode ${esc(currentMode()?.name ?? 'Perso')}</span></h3></div>
      </section>
      <section class="sec delta-sec"><h2>Par catégorie</h2>
        ${cats ? `<ul class="catlist">${cats}</ul>` : '<p class="empty">Aucun mod sur ON.</p>'}</section>
    </div>
  </div></div>`;
}

function viewImpact() {
  const groups = idx.cat.domains.map((d) => ({ title: d.label, caps: idx.cat.capabilities.filter((c) => c.domain === d.id).map((c) => c.id), hideSame: true }));
  groups.push({ title: '', caps: ['story.main'] });
  const cb = costOf(profile.selection);
  return `<div class="page" data-scroll="impact">
    <header class="mhead"><div><h1>Vue d'ensemble</h1></div></header>
    <div class="mlayout wide">
      <section class="sec delta-sec"><h2 title="Tout ce que tes mods changent, comparé au jeu de base (sans mods)">Ce qui change dans le jeu</h2>
        <div class="delta">${deltaBlock(groups, { legend: true })}</div></section>
      <section class="sec"><h2 title="Plus il y a de mods, plus c'est lourd à faire tourner et à garder à jour. C'est une estimation, pas une mesure de fluidité ni de mémoire.">Poids pour l'ordinateur</h2>
        <dl class="kv big"><dt>Mods</dt><dd><b>${profile.selection.length}</b></dd>
        <dt title="Dépendances (frameworks)">Outils en plus</dt><dd><b>${E.resolveInstall(idx, profile, installCtx()).deps.length}</b> <span class="faint">dépendances</span></dd>
        <dt>Lourdeur</dt><dd><b>${esc(loadLabel(cb.low, cb.high))}</b>${cb.unknown ? ` <span class="faint">(${cb.unknown} inconnu${cb.unknown > 1 ? 's' : ''})</span>` : ''}</dd>
        <dt title="Charge de maintenance">Mises à jour à suivre</dt><dd><b>${esc(maintWord(cb.maint))}</b></dd></dl></section>
    </div></div>`;
}

// ------------------------------------------------------------ événements

function onClick(e) {
  const t = e.target.closest('button, [data-select], [data-score-detail], a, label, input');
  if (!t) return;
  const ds = t.dataset;
  if (t.matches('input[data-toggle]')) {
    const id = ds.toggle;
    if (t.checked) profile.selection = uniq([...profile.selection, id]);
    else profile.selection = profile.selection.filter((x) => x !== id);
    leaveVanilla();
    journal('sélection', `${t.checked ? 'Coché' : 'Décoché'} : ${nm(id)}.`);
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
  if (ds.setVariant) { profile.variants[ds.setVariant] = ds.value; journal('graphismes', `${nm(ds.setVariant)} : réglage ${ds.value}.`); return update(); }
  if (ds.navDomain) { ui.tab = 'modules'; ui.domain = ds.navDomain; save(); return render(); }
  if (ds.openModule) { ui.tab = 'modules'; ui.domain = ds.openModule; save(); return render(); }
  if (ds.scope) { ui.scope = ds.scope; save(); return render(); }
  if (ds.sheet) return openSheet(ds.sheet);
  if (ds.toggleSheet) {
    const id = ds.toggleSheet, on = !profile.selection.includes(id);
    profile.selection = on ? uniq([...profile.selection, id]) : profile.selection.filter((x) => x !== id);
    leaveVanilla();
    journal('sélection', `${on ? 'Coché' : 'Décoché'} : ${nm(id)}.`);
    return update();
  }
  if (ds.select !== undefined && !e.target.closest('input')) { ui.selectedMod = ds.select; return render(); }
  if ('scoreDetail' in ds) { ui.sheet = null; return openModal('Comment la note est calculée : ' + idx.domains.get(ui.domain).module, scoreDetailHtml(recs[ui.domain].main)); }
  if ('alternatives' in ds) { ui.sheet = null; return openModal('Autres choix : ' + idx.domains.get(ui.domain).module, alternativesHtml(recs[ui.domain])); }
  if (ds.pin) {
    const id = ds.pin;
    if (profile.pinned.includes(id)) { profile.pinned = profile.pinned.filter((x) => x !== id); journal('épinglage', `Plus toujours gardé : ${nm(id)}.`); }
    else { profile.pinned.push(id); profile.excluded = profile.excluded.filter((x) => x !== id); profile.selection = uniq([...profile.selection, id]); journal('épinglage', `Toujours gardé : ${nm(id)}.`); }
    return update();
  }
  if (ds.exclude) {
    const id = ds.exclude;
    if (profile.excluded.includes(id)) { profile.excluded = profile.excluded.filter((x) => x !== id); journal('exclusion', `Remis : ${nm(id)}.`); }
    else { profile.excluded.push(id); profile.selection = profile.selection.filter((x) => x !== id); journal('exclusion', `Mis de côté : ${nm(id)}.`); }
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
    journal('installation', `${m.name}, ${c.label} : retour au conseil.`);
    return update();
  }
  if ('exportProfile' in ds) return download(`cbmodtune-profil-${profile.name.replace(/\W+/g, '-')}.json`, { ...profile, exported_at: now(), catalog_version: idx.cat.catalog_version });
  if ('reset' in ds) {
    if (!confirm('Tout remettre à zéro ? L\'historique sera effacé.')) return;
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

// Un point de choix d'installation change : « un parmi » = la case cochée ; « plusieurs » = toutes les cases cochées,
// jamais moins que le minimum (la case se recoche).
function onInstallChoice(t) {
  const m = idx.mods.get(t.dataset.ichoiceMod);
  const c = m?.install?.choices?.find((x) => x.id === t.dataset.ichoiceId);
  if (!c) return;
  let val;
  if (c.pick === 'one') val = t.value;
  else {
    const boxes = [...document.querySelectorAll('input[data-ichoice-mod]')].filter((b) => b.dataset.ichoiceMod === m.id && b.dataset.ichoiceId === c.id);
    val = boxes.filter((b) => b.checked).map((b) => b.value);
    if (val.length < (c.min ?? 0)) { t.checked = true; return; }
  }
  (profile.installChoices[m.id] ??= {})[c.id] = val;
  const labels = c.options.filter((o) => (Array.isArray(val) ? val : [val]).includes(o.id)).map((o) => o.label).join(' + ');
  journal('installation', `${m.name}, ${c.label} : ${labels}.`);
  update();
}

function onChange(e) {
  if (e.target.dataset.ichoiceMod) return onInstallChoice(e.target);
  if (e.target.dataset.variant) {
    profile.variants[e.target.dataset.variant] = e.target.value;
    journal('graphismes', `${nm(e.target.dataset.variant)} : réglage ${e.target.value}.`);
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
    journal('version', `Version du jeu : ${profile.build}.`);
    return update();
  }
  if (e.target.id === 'profile-name') { profile.name = e.target.value.trim().slice(0, 60) || 'Profil'; journal('profil', `Nouveau nom : ${profile.name}.`); return update(); }
  if (e.target.id === 'import-file') {
    const f = e.target.files[0];
    if (!f) return;
    f.text().then((txt) => {
      let p = null;
      try { p = sanitizeProfile(JSON.parse(txt)); } catch { p = null; }
      if (!p) { alert('Ce fichier n\'est pas un profil reconnu (schéma attendu : ' + PROFILE_SCHEMA + ').'); return; }
      profile = p;
      journal('import', `Profil ouvert depuis ${f.name}.`);
      update();
    });
  }
}

// ------------------------------------------------------------ démarrage

async function boot() {
  // Ancien nom (MEM.exe) : l'exe se renomme en CBModTune.exe et se relance, avant de lire ou d'écrire quoi que ce soit.
  if (await migrateExeName()) { $('#view').innerHTML = '<div class="page"><p class="empty">Passage au nouveau nom, CBModTune…</p></div>'; return; }
  await restoreLauncherStorage(); // application Windows : remet le profil gardé (persist.js)
  let cat;
  try {
    const res = await fetch('data/catalog.demo.json', { cache: 'no-cache' });
    cat = await res.json();
    idx = E.indexCatalog(cat);
  } catch (err) {
    $('#view').innerHTML = `<div class="page"><div class="notice bad">Impossible de lire la liste des mods : ${esc(err.message)}</div></div>`;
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
  initDownloads({ getItems: downloadItems, game: cat.game.id, rerender: render, extraHtml: installedSectionHtml, changed: renderStatus, choicesHtml });
  initInstall({ openModal, closeModal: () => $('#modal').open && $('#modal').close(), rerender: render, onChanged: onInstallChanged,
    refreshBar: renderStatus, journal: (type, text) => { journal(type, text); save(); } });
  update();
}

initUpdater(document.getElementById('updater'));
boot();
