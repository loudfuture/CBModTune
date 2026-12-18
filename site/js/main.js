// MEM — interface web (phase 0). Toute la logique de décision vit dans
// engine/engine.js ; ce fichier n'affiche que ce que le moteur calcule.
import * as E from '../engine/engine.js';
import { initUpdater } from './updater.js';
import { restoreLauncherStorage } from './persist.js';

const STORE = 'mem.profile.v1';
const UISTORE = 'mem.ui.v1';
const PROFILE_SCHEMA = 1;

let idx = null;
let profile = null;
let recs = {};
let lastMs = 0;
let ui = { tab: 'modules', domain: 'population', selectedMod: null, scope: 'combo', sheet: null, help: true };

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
function save() { store(STORE, profile); store(UISTORE, { tab: ui.tab, domain: ui.domain, scope: ui.scope, help: ui.help }); }
function journal(type, text) { profile.journal.unshift({ date: now(), type, text, catalog_version: idx.cat.catalog_version, engine_version: E.ENGINE_VERSION }); }
function download(name, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ------------------------------------------------------------ profil

const PINNED_DEFAULT = 'nexus:cyberpunk2077:35436'; // AI Companions — cas fondateur (§1)

function defaultProfile() {
  const p = {
    schema: PROFILE_SCHEMA, name: 'Profil démo', build: idx.cat.game.default_build,
    installed: [PINNED_DEFAULT], selection: [PINNED_DEFAULT], pinned: [PINNED_DEFAULT], excluded: [],
    journal: [], variants: {}, gpu: 'auto', gfxMode: null,
    installChoices: {}, installedDeps: [], lastInstall: null,
  };
  profile = p;
  journal('création', 'Profil créé. AI Companions est noté installé et toujours gardé.');
  autoSelect();
  applyMode(recommendedMode(), false);
  journal('proposition', 'Choix conseillés cochés. Rien n\'est installé.');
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

// Dernier récap : une photo en mots (pas d'ids), relue prudemment ; illisible = oublié.
function sanitizeLastInstall(x) {
  if (!x || typeof x !== 'object' || typeof x.date !== 'string' || Number.isNaN(Date.parse(x.date))) return null;
  const arr = (a) => (Array.isArray(a) ? a.filter((y) => y && typeof y === 'object') : []);
  const str = (v) => (typeof v === 'string' ? v.slice(0, 300) : '');
  const strs = (a) => (Array.isArray(a) ? a.map(str).filter(Boolean) : []);
  const num = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);
  const place = (v, ok) => (ok.includes(v) ? v : ok[0]);
  return {
    date: x.date, build: str(x.build), added: num(x.added), removed: num(x.removed), demo: x.demo === true,
    choices: arr(x.choices).map((c) => ({ modName: str(c.modName), label: str(c.label), selected: strs(c.selected), isDefault: c.isDefault === true, demo: c.demo === true })),
    deps: arr(x.deps).map((d) => ({ label: str(d.label), place: place(d.place, ['game', 'outside']), present: d.present === true, neededBy: strs(d.neededBy) })),
    missing: arr(x.missing).map((m) => ({ id: str(m.id), neededBy: strs(m.neededBy) })),
    reserves: strs(x.reserves),
    byFolder: arr(x.byFolder).map((f) => ({ folder: f.folder === null ? null : str(f.folder), place: place(f.place, ['game', 'outside', 'detected']),
      entries: arr(f.entries).map((e) => ({ what: str(e.what), from: str(e.from), demo: e.demo === true })) })),
  };
}

// Cocher quoi que ce soit en Vanilla : on passe en Custom, sans rien cocher d'autre automatiquement.
function leaveVanilla() {
  if (!isVanilla() || !profile.selection.some((x) => !gfxIds().includes(x))) return;
  profile.preset = null;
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

function applyPreset(id) {
  if (id === VANILLA.id) {
    profile.preset = VANILLA.id;
    profile.selection = [];
    profile.gfxMode = VANILLA.id;
    for (const g of gfxIds()) delete profile.variants[g];
    return journal('preset', 'Vanilla : le jeu de base, aucun mod coché (graphismes compris).');
  }
  const wasVanilla = isVanilla();
  const pr = presets().find((x) => x.id === id) ?? null;
  profile.preset = pr?.id ?? null;
  autoSelect();
  // en sortant de Vanilla, les graphismes reprennent le mode conseillé (sinon ils restent tels quels)
  if (wasVanilla && !profile.selection.some((x) => gfxIds().includes(x))) applyMode(recommendedMode(), false);
  journal('preset', pr
    ? `Preset ${pr.name} : ${pr.mods.length} mods au choix. Choix conseillés cochés (${profile.selection.length} mods).`
    : `Custom : tous les mods au choix. Choix conseillés cochés (${profile.selection.length} mods).`);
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

function applyMode(id, log = true) {
  if (id === VANILLA.id) {
    profile.selection = profile.selection.filter((x) => !gfxIds().includes(x));
    for (const g of gfxIds()) delete profile.variants[g];
    profile.gfxMode = VANILLA.id;
    if (log) journal('graphismes', 'Graphismes Vanilla : aucun mod graphique, l\'image du jeu de base.');
    return;
  }
  const md = gfxModes().find((x) => x.id === id);
  if (!md) return;
  const ids = md.mods.map((x) => x.mod);
  profile.selection = uniq([...profile.selection.filter((x) => !gfxIds().includes(x)), ...ids]);
  for (const g of gfxIds()) delete profile.variants[g];
  for (const x of md.mods) if (x.variant) profile.variants[x.mod] = x.variant;
  profile.gfxMode = md.id;
  if (log) journal('graphismes', `Mode ${md.name} appliqué : ${names(ids)}.`);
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

function render() {
  const scrolls = {};
  document.querySelectorAll('[data-scroll]').forEach((el) => { scrolls[el.dataset.scroll] = el.scrollTop; });
  $('#side').innerHTML = sidebar();
  const views = { profil: viewProfil, modules: viewModules, combinaisons: viewCombos, impact: viewImpact, presets: viewPresets };
  $('#view').innerHTML = views[ui.tab]();
  $('#statusbar').innerHTML = statusbar();
  $('#build-select').value = profile.build;
  document.querySelectorAll('[data-scroll]').forEach((el) => { if (scrolls[el.dataset.scroll]) el.scrollTop = scrolls[el.dataset.scroll]; });
  if (ui.sheet && $('#modal').open) { const y = $('#modal-body').scrollTop; $('#modal-body').innerHTML = sheetHtml(ui.sheet); $('#modal-body').scrollTop = y; }
}

// ------------------------------------------------------------ barre latérale
// En haut, hors modules : Vue d'ensemble, Presets, Graphismes. Puis les modules.
// Profil et Combinaisons en liens discrets en bas.
function sidebar() {
  const cur = (on) => `aria-current="${on ? 'page' : 'false'}"`;
  const navDom = (d) => `<button class="snav-i" data-nav-domain="${d.id}" ${cur(ui.tab === 'modules' && ui.domain === d.id)}><span class="lbl">${esc(d.label)}</span>${domainState(d)}</button>`;
  const withMods = idx.cat.domains.filter((d) => moduleIds(d.id).length);
  const gfx = withMods.filter((d) => isModes(d.id));
  const doms = withMods.filter((d) => !isModes(d.id)).map(navDom).join('');
  return `<div class="brand"><span class="logo">MEM</span><span class="game">Cyberpunk 2077</span></div>
    <nav class="snav">
      <button class="snav-i" data-tab="impact" ${cur(ui.tab === 'impact')}><span class="lbl">Vue d'ensemble</span></button>
      <button class="snav-i" data-tab="presets" ${cur(ui.tab === 'presets')}><span class="lbl">Presets</span><span class="dn">${esc(activePreset()?.name ?? 'Custom')}</span></button>
      ${gfx.map(navDom).join('')}
      <div class="snav-h">Modules</div>
      ${doms}
    </nav>
    <div class="side-foot">
      <button class="slink" data-tab="profil" ${cur(ui.tab === 'profil')} title="Ton profil">${esc(profile.name)}</button>
      <button class="slink" data-tab="combinaisons" ${cur(ui.tab === 'combinaisons')}>Combinaisons</button>
      ${ui.help === false ? '<button class="slink" data-help="show">Comment ça marche</button>' : ''}
    </div>`;
}

// Aide en 3 étapes, discrète et masquable (le lien revient en bas de la barre latérale).
function helpBox(gfx = false) {
  if (ui.help === false) return '';
  return `<div class="help"><b>Comment ça marche</b>
      <ol><li>${gfx ? 'Choisis un mode, ou coche des mods.' : 'Coche des mods.'}</li><li>Regarde ce qui change dans le jeu.</li><li>Clique sur « ${gfx ? 'Appliquer' : 'Installer la sélection'} ».</li></ol>
      <button class="linkbtn" data-help="hide">Masquer</button></div>`;
}

// ------------------------------------------------------------ Delta Stats
// Une ligne par chose du jeu. Barre à 4 crans (Rien, Basique, Boosté, Max) :
// gris = jeu de base, vert = gagné, ambre = perdu, hachuré = pas encore noté.
// Le trait blanc marque TOUJOURS le niveau du jeu de base, au-dessus du remplissage.
// Le texte dit toujours les deux niveaux : jeu de base → avec tes mods.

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
      <span class="dnote"><span class="dvs">Jeu de base : <b>${esc(vText)}</b> → ${esc(withLabel)} : <b>${esc(mText)}</b>${dir === 'same' ? ' (pareil)' : ''}.</span>${sentence ? ` ${esc(sentence)}` : ''}</span>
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

function deltaBlock(groups) {
  const LA = E.effectiveLevels(idx, []);
  const LB = E.effectiveLevels(idx, profile.selection, profile.variants);
  const same = (cap) => LA.get(cap).low === LB.get(cap).low && LA.get(cap).high === LB.get(cap).high;
  return deltaLegend() + groups.filter((g) => g.caps.length).map((g) => {
    // L'histoire principale n'est qu'un repère : une ligne discrète, pas une barre.
    if (g.caps.length === 1 && g.caps[0] === 'story.main') {
      return `<div class="dref" title="Campagne principale">Histoire principale : jeu de base <b>${esc(lv(LA.get('story.main')))}</b> → avec tes mods <b>${esc(lv(LB.get('story.main')))}</b>${same('story.main') ? ' (pareil)' : ''}</div>`;
    }
    const shown = g.hideSame ? g.caps.filter((c) => !same(c)) : g.caps;
    const hidden = g.caps.filter((c) => !shown.includes(c));
    const hiddenTitle = hidden.map((c) => `${E.capLabel(idx, c)} : ${lv(LA.get(c))}`).join(' · ');
    return (g.title ? `<div class="dsep">${esc(g.title)}</div>` : '') +
      shown.map((cap) => deltaRow(cap, LA.get(cap), LB.get(cap), { note: g.note?.(cap) })).join('') +
      (hidden.length ? `<div class="dsame" title="${esc(hiddenTitle)}">${shown.length ? `+ ${hidden.length} autre${hidden.length > 1 ? 's' : ''} chose${hidden.length > 1 ? 's' : ''} : pareil que le jeu de base` : 'Rien ne change : pareil que le jeu de base'}</div>` : '');
  }).join('');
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

const deltaSection = (domainId) => `<section class="sec delta-sec"><h2>Ce qui change dans le jeu</h2>
    <p class="intro">Le jeu de base (sans mods) comparé au jeu avec tes mods.</p>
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
const vramText = (x) => `Mémoire de la carte graphique : ${VRAM_WORD[x] ?? 'on ne sait pas'}`;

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
  if (own.length) return { tone: 'ok', text: `Lui seul apporte : ${own.join(', ')}.${shared.length ? ` À deux : ${shared.join(', ')}.` : ''}` };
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
  if (inSel) { const g = gfxValue(id, L); value = `<div class="gval ${g.tone}">${esc(g.text)}</div>`; }
  else {
    const adds = E.claimsOf(idx, id, profile.variants).filter((cl) => cl.level > L.get(cl.cap).low).map((cl) => E.capLabel(idx, cl.cap).toLowerCase());
    value = `<div class="gval muted">${adds.length ? `Ajouterait : ${esc(adds.join(', '))}.` : 'N\'ajouterait rien de plus.'}</div>`;
  }
  const fps = `<span class="cost ${COST_TONE[v.fps] ?? ''}" title="FPS : ${esc(v.fps ?? '?')} (estimation)">${esc(fpsText(v.fps))}</span>`;
  const vr = vramOf(id);
  const vram = `<span class="cost ${COST_TONE[vr] ?? ''}" title="VRAM : ${esc(vr ?? '?')} (estimation)">${esc(vramText(vr))}</span>`;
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

function gfxStatus() {
  const sel = profile.selection.filter((x) => gfxIds().includes(x));
  const tier = gpuTier();
  const confirmed = E.pairsOf(idx, sel).filter((p) => p.tech === 'confirmed_conflict').length;
  const toCheck = idx.cat.relations.filter((r) => r.priority && r.participants.every((p) => sel.includes(p))).length;
  const premiumNeeded = sel.some((id) => gfxModes().every((md) => md.gpu === 'premium' || !md.mods.some((x) => x.mod === id)));
  const gpuFit = !tier ? '<b class="faint">à préciser</b>' : premiumNeeded && tier !== 'premium' ? '<b class="bad" title="Il faut une carte très puissante (path tracing)">trop faible</b>' : '<b class="okc">assez puissante</b>';
  return `<div class="facts">
      <span><b>${sel.length}</b> mods graphiques</span>
      <span title="GPU">Carte graphique : ${gpuFit}</span>
      <span title="Conflits confirmés">Disputes : <b class="${confirmed ? 'badc' : ''}">${confirmed}</b>${toCheck ? ` · <b class="warnc">${toCheck}</b> priorité${toCheck > 1 ? 's' : ''} à vérifier` : ''}</span>
      <span class="faint">${profile.selection.length} mods en tout</span>
    </div>
    <div class="buttons"><button class="btn primary" data-plan>Appliquer</button></div>`;
}

// Une « offre » à choisir : même composant pour les presets et les modes graphiques.
// Toute la carte est un bouton ; « Choisir » est visible tant qu'elle n'est pas active.
function offer({ attr, on, name, pitch, big, bigLabel, meta = '', title = '' }) {
  return `<button class="offer${on ? ' on' : ''}" ${attr} aria-pressed="${on}"${title ? ` title="${esc(title)}"` : ''}>
      <span class="oname">${esc(name)}</span>
      <span class="opitch">${esc(pitch)}</span>
      <span class="obig">${big}<small>${esc(bigLabel)}</small></span>
      ${meta ? `<span class="ometa">${meta}</span>` : ''}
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
    ${helpBox(true)}
    <p class="intro">Clique sur un mode pour le choisir. Un mode est un groupe de mods graphiques tout prêt.</p>
    <div class="offers">${modes}</div>
    ${custom}
    <div class="mlayout">
      <section class="sec"><h2>Mods choisis <span>${sel.length}</span></h2>
        <p class="intro">Le gros chiffre dit à quel point ça se voit, sur 10. Le +N dit les points gagnés.</p>
        <ul class="glist">${inList || '<li class="empty">Aucun mod : jeu de base.</li>'}</ul>
        ${outIds.length ? `<details class="gout"><summary>Pas choisis (${outIds.length})</summary><ul class="glist">${outIds.map((id) => gfxRow(id, L, false)).join('')}</ul></details>` : ''}
        <h2 class="h2b">Qui passe avant qui</h2>
        <p class="intro">Quand deux mods touchent la même chose, l'un doit passer en premier.</p>
        <ul class="notes">${rels.join('') || '<li class="faint">Aucun lien connu entre ces mods.</li>'}
          <li class="faint">Rien n'est vérifié : la version ${esc(profile.build)}, les outils nécessaires et les réglages restent à contrôler.</li></ul>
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
  const intro = '<p class="intro">Coche les mods que tu veux. Le chiffre dit combien de points chacun fait gagner ou perdre.</p>';
  const mods = dom.intent && !n
    ? `<section class="sec"><h2>Les mods</h2><p class="empty">Aucun mod de ce module dans le preset ${esc(activePreset()?.name ?? '')}. Choisis « Custom » dans Preset pour voir tous les mods.</p></section>`
    : `<section class="sec"><h2>Les mods</h2>${intro}${dom.intent ? recoLine(rec) : ''}${presetNote}${modTable(rec)}${dom.intent ? relNotes() : ''}</section>`;
  return `<div class="modules"><div class="mmain" data-scroll="mmain">${head}${helpBox()}<div class="mlayout">${mods}${deltaSection(ui.domain)}</div></div></div>`;
}

// Note de TON choix dans ce module, avec un mot ; la note du choix conseillé en dessous si elle diffère.
function scoreBlock(rec) {
  const s = E.moduleScore(idx, profile, ui.domain), r = rec?.main?.score;
  const title = 'Note sur 100 calculée par l\'outil, avec des données inventées. Elle ne dit pas si les mods marchent ensemble.';
  // Choix bloqué (dispute ou version) : pas de note du tout, et on le dit en toutes lettres.
  if (!s) return `<div class="mscore blocked" title="${title}"><div><b>Pas de note</b></div><small>à régler : dispute ou version${r ? ` · conseillé : ${esc(E.fmtScore(r))}/100` : ''}</small></div>`;
  const sub = r && E.fmtScore(r) !== E.fmtScore(s) ? `ton choix · conseillé : ${esc(E.fmtScore(r))}` : 'note de ton choix';
  return `<div class="mscore${s.low >= 70 ? ' good' : ''}" title="${title}">
      <div><b>${esc(E.fmtScore(s))}</b><span>/100</span></div><em class="sword">${esc(E.scoreWord(s))}</em><small>${sub}</small></div>`;
}

// Le conseil tient en une phrase, au-dessus de la liste qu'il commente.
function recoLine(rec) {
  if (!rec?.main) return '<p class="reco bad">Aucun groupe de mods ne marche avec ces réglages.</p>';
  const m = rec.main;
  const sel = profile.selection.filter((id) => moduleIds(ui.domain).includes(id));
  const what = m.mods.length ? `${m.mods.map((id) => `<b>${esc(nm(id))}</b>`).join(' + ')}. Ils font <b>${Math.round(m.C.low * 100)} %</b> de l'objectif` : 'aucun mod, le jeu de base suffit';
  const alts = rec.alternatives.length;
  return `<p class="reco">Conseillé : ${what}. <span class="reco-links"><button class="linkbtn" data-score-detail>Comment la note est calculée</button>${alts ? ` · <button class="linkbtn" data-alternatives>${alts} autre${alts > 1 ? 's' : ''} choix</button>` : ''}</span>
      ${sameSet(sel, m.mods) ? '' : '<button class="btn small" data-apply="main">Revenir au conseil</button>'}</p>`;
}

// Sous la liste : les liens entre les mods cochés, en phrases.
function relNotes() {
  const mine = visibleIds(ui.domain), sel = profile.selection;
  const conflicts = E.pairsOf(idx, sel).filter((p) => p.tech === 'confirmed_conflict' && (mine.includes(p.a) || mine.includes(p.b)));
  const comp = idx.cat.relations.filter((r) => (r.kind === 'complements' || r.kind === 'synergy') && r.participants.every((p) => sel.includes(p)) && r.participants.some((p) => mine.includes(p)));
  const tech = (t) => (t && t !== 'unknown' ? ` <span class="faint" title="${esc(E.TECH[t].term)}">Ils ${esc(E.TECH[t].label)}.</span>` : '');
  return `<ul class="notes">
      ${conflicts.map((p) => `<li class="bad">${esc(nm(p.a))} et ${esc(nm(p.b))} se disputent : ${esc(p.rels.find((r) => r.technical_status === 'confirmed_conflict')?.reason ?? 'ils ne marchent pas ensemble')}.</li>`).join('')}
      ${comp.map((r) => `<li>${esc(r.participants.map(nm).join(' et '))} se complètent : ${esc(r.reason)}.${tech(r.technical_status)}</li>`).join('')}
      <li class="faint">Tes ${sel.length} mods n'ont jamais été testés tous ensemble. Deux mods qui marchent bien ensemble, ça ne prouve pas que tout marche.</li></ul>`;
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
    const inSel = profile.selection.includes(id), inst = profile.installed.includes(id), pinned = profile.pinned.includes(id);
    const sel = id === ui.selectedMod;
    const state = inSel && !inst ? 'à installer' : !inSel && inst ? 'à enlever' : inst ? 'déjà installé' : '';
    const why = [
      state ? `<b>${state}</b>` : '',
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
    <div class="tech">Ensemble : ${tag(E.TECH[tech].label, E.TECH[tech].tone, E.TECH[tech].term)} · preuve : ${r.evidence === 'demo-only' ? 'inventée' : esc(r.evidence ?? 'aucune')} · touche à : ${esc((r.scope ?? []).map((c) => E.capLabel(idx, c).toLowerCase()).join(', ') || 'pas précisé')}</div>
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

function profileFacts() {
  const cmp = E.compare(idx, profile.installed, profile.selection, []);
  const plan = E.preparePlan(idx, profile, installCtx());
  return { adds: cmp.added.length, removes: cmp.removed.length, blocking: plan.blocking.length, plan };
}

function statusbar() {
  if (ui.tab === 'modules' && isModes(ui.domain)) return gfxStatus();
  const f = profileFacts();
  return `<div class="facts">
      <span><b>${profile.selection.length}</b> mods choisis</span>
      ${f.adds ? `<span><b>${f.adds}</b> à installer</span>` : ''}
      ${f.removes ? `<span class="warn"><b>${f.removes}</b> à enlever</span>` : ''}
      ${f.blocking ? `<button class="sb-bad" data-plan>${f.blocking} ${f.blocking > 1 ? 'problèmes' : 'problème'} à régler</button>` : '<span class="sb-ok">aucun problème bloquant</span>'}
    </div>
    <div class="buttons"><button class="btn primary" data-plan>Installer la sélection</button></div>`;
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

// Installer = ce que l'utilisateur a choisi, et c'est tout. Le prototype web n'écrit rien dans le jeu :
// la fenêtre montre les choix, les outils nécessaires et où irait chaque fichier ; « Installer (essai) »
// note le profil comme installé (simulation) et ouvre le récap.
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
      <div class="iq"><b>${esc(c.modName)} : ${esc(c.label)}</b>${c.demo ? ' <span class="warn">exemple inventé</span>' : ''}<span class="iqq">${esc(c.question)}</span></div>
      <p class="iwhy">Conseillé pour toi : <b>${esc(optLabels(c, c.default))}</b>, car ${esc(c.why)}.${back}</p>
      ${many}<div class="iopts">${opts}</div></div>`;
}

function depsHtml(install) {
  const rows = install.deps.map((d) => `<li>
      <span class="dname">${esc(d.label)}</span>
      <span class="dmeta">${esc(PLACE_WORD[d.place])} · ${d.status === 'installed' ? '<span class="faint">déjà installé</span>' : '<b>sera installé</b>'}${d.nexus_id ? ` · <span class="faint" title="${esc(d.nexus_id_note ?? '')}">Nexus n° ${d.nexus_id}${d.nexus_id_note ? ' (à vérifier)' : ''}</span>` : ''}${d.demo ? ' · <span class="warn">exemple inventé</span>' : ''}</span>
      <small>nécessaire pour ${esc(d.neededBy.join(', '))}</small></li>`).join('');
  const miss = install.missing.map((m) => `<li class="blk"><span class="dname bad">${esc(m.id)}</span><span class="dmeta bad">manque : pas dans la liste des outils</span><small>nécessaire pour ${esc(m.neededBy.join(', '))}</small></li>`).join('');
  return `<ol class="deplist">${rows}${miss}${rows || miss ? '' : '<li class="empty">Aucun outil en plus.</li>'}</ol>
    ${install.reserves.length ? `<div class="notice warn"><b>À vérifier</b><ul>${install.reserves.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}`;
}

// Récap par dossier : dans le jeu, hors du jeu, puis ce que l'installateur trouvera en ouvrant l'archive.
function foldersHtml(byFolder, { done = false } = {}) {
  const part = (place, title, intro = '') => {
    const groups = byFolder.filter((f) => f.place === place);
    if (!groups.length) return '';
    return `<h4 class="fpart">${title}</h4>${intro ? `<p class="faint fintro">${intro}</p>` : ''}${groups.map((f) => `<div class="fgrp">
        ${f.folder ? `<div class="fname">${esc(f.folder)}</div>` : ''}
        <ul>${f.entries.map((e) => `<li>${esc(e.what)} <span class="faint">· ${esc(e.from)}${!done && e.status === 'installed' ? ' · déjà là' : ''}</span></li>`).join('')}</ul></div>`).join('')}`;
  };
  const det = byFolder.find((f) => f.place === 'detected');
  return part('game', 'Dans le dossier du jeu') + part('outside', 'Hors du jeu', 'Dans un dossier de MEM, pas dans le jeu.') +
    (det ? `<h4 class="fpart">Dossiers trouvés à l'installation</h4>
      <p class="faint fintro">On ne sait pas encore où vont leurs fichiers : l'installateur regardera dans chaque archive.</p>
      <p class="fdet">${esc(det.entries.map((e) => e.from).join(', '))}</p>` : '');
}

function openPlan() {
  const plan = E.preparePlan(idx, profile, installCtx());
  const install = plan.install;
  const blk = selectionBlockers();
  // Ce qui bloque d'abord, puis par ordre alphabétique.
  const byName = (x, y) => (blk.has(y.mod) - blk.has(x.mod)) || x.name.localeCompare(y.name, 'fr');
  const toAdd = plan.actions.filter((a) => a.type === 'ajouter').sort(byName);
  const toKeep = plan.actions.filter((a) => a.type === 'conserver').sort(byName);
  const toRemove = plan.actions.filter((a) => a.type === 'retirer').sort(byName);
  // Une seule marque visible : le rouge, en toutes lettres, pour ce qui bloque l'installation.
  const meta = (a) => {
    const v = E.variantOf(idx, a.mod, profile.variants);
    const parts = [
      v ? `réglage ${esc(v.name)}` : '',
      idx.mods.get(a.mod).nexus_id ? '' : 'pas de lien Nexus',
    ].filter(Boolean);
    return (blk.has(a.mod) ? `<span class="bad">bloque : ${esc(blk.get(a.mod).text)}</span>` : '') +
      (parts.length ? `<span class="faint">${parts.join(' · ')}</span>` : '');
  };
  const item = (a) => `<li class="${blk.has(a.mod) ? 'blk' : ''}"><span class="iname">${esc(a.name)}</span>${meta(a)}</li>`;
  const body = `<p class="lead">C'est un essai : rien n'est téléchargé, rien ne change dans le jeu. Voici ce qui serait installé.</p>
    ${plan.blocking.length ? `<div class="notice bad"><b>À régler avant d'installer</b><ul>${plan.blocking.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
    ${install.choices.length ? `<h3 class="sub">Tes choix <span>${install.choices.length}</span></h3>
    <p class="intro">Certains mods ont plusieurs façons de s'installer. On te conseille la meilleure pour ton PC ; tu peux changer.</p>
    ${install.choices.map(choiceHtml).join('')}` : ''}
    <h3 class="sub">Les outils nécessaires <span>dépendances</span></h3>
    <p class="intro">Installés en premier, dans cet ordre.</p>${depsHtml(install)}
    ${toAdd.length || !toKeep.length ? `<h3 class="sub">À installer <span>${toAdd.length}</span></h3>
    <ul class="inst">${toAdd.map(item).join('') || `<li class="empty">${toKeep.length ? 'Rien de nouveau.' : 'Aucun mod choisi.'}</li>`}</ul>` : ''}
    ${toKeep.length ? `<h3 class="sub">Déjà installés <span>${toKeep.length}</span></h3><ul class="inst">${toKeep.map(item).join('')}</ul>` : ''}
    ${toRemove.length ? `<h3 class="sub">À enlever <span>${toRemove.length}</span></h3><ul class="inst">${toRemove.map((a) => `<li><span class="iname">${esc(a.name)}</span></li>`).join('')}</ul>` : ''}
    <h3 class="sub">Ce qui sera copié, et où</h3>
    ${install.demo ? '<p class="note"><span class="warn">Exemples inventés</span> : les dossiers et les fichiers servent à montrer l\'idée, ils ne décrivent pas les vrais mods.</p>' : ''}
    <div class="folders">${foldersHtml(install.byFolder)}</div>`;
  const foot = `<button class="btn" data-export-plan title="Fichier JSON">Enregistrer la liste</button>
    <button class="btn primary" data-commit-profile ${plan.blocking.length ? 'disabled title="Règle d\'abord les problèmes en rouge"' : 'title="Pour de faux : rien n\'est écrit dans le jeu, la liste des mods installés est mise à jour"'}>Installer (essai)</button>`;
  openModal('Installer la sélection', body, foot);
}

// Récap d'une installation (essai) : où chaque chose a été copiée, outils vérifiés, choix faits.
function recapHtml(li) {
  const deps = li.deps.map((d) => `<li><span class="dname">${esc(d.label)}</span>
      <span class="dmeta">${d.present ? '<span class="ok">présent</span>' : '<span class="bad">manque</span>'} · ${esc(PLACE_WORD[d.place])}</span>
      <small>nécessaire pour ${esc(d.neededBy.join(', '))}</small></li>`).join('');
  const miss = li.missing.map((m) => `<li class="blk"><span class="dname bad">${esc(m.id)}</span><span class="dmeta bad">manque : pas dans la liste des outils, rien n'a pu être installé</span>
      <small>nécessaire pour ${esc(m.neededBy.join(', '))}</small></li>`).join('');
  const choices = li.choices.map((c) => `<li><b>${esc(c.modName)} : ${esc(c.label)}</b> ${esc(c.selected.join(' + '))} <span class="faint">· ${c.isDefault ? 'conseillé pour toi' : 'ton choix'}${c.demo ? ' · exemple inventé' : ''}</span></li>`).join('');
  return `<div class="notice"><b>Essai : rien n'a été écrit dans le jeu.</b> Voici ce qui aurait été copié, et où.</div>
    <p class="note">Le ${esc(fmtDate(li.date))}${li.build ? ` · jeu ${esc(li.build)}` : ''} · ${li.added} mod${li.added > 1 ? 's' : ''} ajouté${li.added > 1 ? 's' : ''}, ${li.removed} enlevé${li.removed > 1 ? 's' : ''}.</p>
    <h3 class="sub">Copié où</h3>
    ${li.demo ? '<p class="note"><span class="warn">Exemples inventés</span> : dossiers et fichiers de démonstration.</p>' : ''}
    <div class="folders">${foldersHtml(li.byFolder, { done: true }) || '<p class="empty">Rien à copier.</p>'}</div>
    <h3 class="sub">Dépendances vérifiées</h3>
    <ol class="deplist">${deps}${miss}${deps || miss ? '' : '<li class="empty">Aucun outil nécessaire.</li>'}</ol>
    ${li.reserves.length ? `<div class="notice warn"><b>À vérifier</b><ul>${li.reserves.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}
    ${li.choices.length ? `<h3 class="sub">Tes choix</h3><ul class="recap-choices">${choices}</ul>` : ''}`;
}

function openRecap(li) {
  openModal('Récap de l\'installation (essai)', recapHtml(li), '<button class="btn" data-close>Fermer</button>');
}

// Photo en mots de l'installation, gardée dans le profil (Profil, « Dernière installation »).
function installSnapshot(inst, cmp) {
  return {
    date: now(), build: profile.build, added: cmp.added.length, removed: cmp.removed.length, demo: inst.demo,
    choices: inst.choices.map((c) => ({ modName: c.modName, label: c.label, selected: c.options.filter((o) => o.selected).map((o) => o.label), isDefault: c.isDefault, demo: c.demo })),
    deps: inst.deps.map((d) => ({ label: d.label, place: d.place, present: d.status === 'installed', neededBy: d.neededBy })),
    missing: inst.missing.map((m) => ({ id: m.id, neededBy: m.neededBy })),
    reserves: inst.reserves,
    byFolder: inst.byFolder.map((f) => ({ folder: f.folder, place: f.place, entries: f.entries.map((e) => ({ what: e.what, from: e.from, demo: e.demo })) })),
  };
}

// ------------------------------------------------------------ autres onglets

function viewProfil() {
  const list = (ids, action, label) => (ids.length
    ? `<ul class="names">${ids.map((id) => `<li><span>${esc(nm(id))}</span>${action ? `<button class="linkbtn" data-${action}="${id}">${label}</button>` : ''}</li>`).join('')}</ul>`
    : '<p class="empty">Aucun.</p>');
  const count = (a) => `<span>${a.length}</span>`;
  return `<div class="page">
    <header class="mhead"><div><h1>Profil</h1><p>Tes réglages, gardés dans ce navigateur.</p></div>
      <div class="actions-group" role="group" aria-label="Sauvegarde du profil">
        <button class="btn small" data-export-profile title="Fichier JSON">Enregistrer dans un fichier</button>
        <label class="btn small">Ouvrir un fichier <input type="file" id="import-file" accept="application/json,.json" hidden></label>
        <button class="btn small" data-reset>Tout remettre à zéro</button>
      </div></header>
    <div class="mlayout">
      <section class="sec">
        <h2>Toi</h2>
        <dl class="kv">
          <dt><label for="profile-name">Nom</label></dt><dd><input type="text" id="profile-name" value="${esc(profile.name)}" maxlength="60"></dd>
          <dt>Version du jeu</dt><dd>${esc(profile.build)} <span class="faint">(à changer en haut)</span></dd>
          <dt>Jeu installé</dt><dd class="faint">pas cherché dans la version web</dd>
        </dl>
        <h2 class="h2b">Dernière installation</h2>
        ${profile.lastInstall ? `<p class="intro">Un essai : rien n'a été écrit dans le jeu.</p>
        <p class="last-inst">Le ${esc(fmtDate(profile.lastInstall.date))} · ${profile.lastInstall.byFolder.filter((f) => f.folder).length} dossiers · ${profile.lastInstall.deps.length} outils vérifiés
          <button class="btn small" data-open-last-install>Revoir le récap</button></p>` : '<p class="empty">Aucune pour l\'instant.</p>'}
        <h2 class="h2b">Mods installés ${count(profile.installed)}</h2>
        <p class="intro">Ceux que tu as notés comme installés.</p>${list(profile.installed)}
        <h2 class="h2b">Toujours gardés ${count(profile.pinned)}</h2>
        <p class="intro">Épinglés : l'outil ne les enlève jamais.</p>${list(profile.pinned, 'pin', 'ne plus garder')}
        <h2 class="h2b">Mis de côté ${count(profile.excluded)}</h2>
        <p class="intro">Exclus : l'outil ne les choisit jamais.</p>${list(profile.excluded, 'exclude', 'remettre')}
      </section>
      <section class="sec">
        <h2>Historique</h2>
        <p class="intro">Tout ce que tu as changé, du plus récent au plus ancien. Les presets sont dans l'onglet Presets.</p>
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
    const sel = on ? profile.selection : autoSelection({ ...profile, preset: o.id || null });
    const nOn = o.mods.filter((m) => sel.includes(m)).length;
    return offer({ attr: `data-preset="${esc(o.id)}"`, on, name: o.name, pitch: PITCH[o.id] ?? '', big: nOn, bigLabel: 'mods activés',
      meta: o.id === VANILLA.id ? 'rien à installer · graphismes compris' : `${o.mods.length} dans la liste · ${o.mods.length - nOn} sur off`, title: o.description ?? '' });
  }).join('');

  // La formule active : chaque mod de la liste, ON s'il fait partie du combo parfait, OFF sinon, avec la raison.
  const pool = isVanilla() ? all : activePreset()?.mods ?? all;
  const blk = selectionBlockers();
  const reason = (d) => {
    if (!d) return 'Pas noté.';
    const why = d.why ? ` Pas choisi car : ${d.why}.` : '';
    const label = DECISION_LABEL[d.decision] ?? d.decision;
    const text = d.text.charAt(0).toUpperCase() + d.text.slice(1);
    return `${d.text.toLowerCase().startsWith(label.toLowerCase()) ? text : `${label} : ${d.text}`}.${why}`;
  };
  const groups = idx.cat.domains.filter((d) => !isModes(d.id) && moduleIds(d.id).some((id) => pool.includes(id))).map((d) => {
    const ids = moduleIds(d.id).filter((id) => pool.includes(id));
    const onIds = ids.filter((id) => profile.selection.includes(id)), offIds = ids.filter((id) => !profile.selection.includes(id));
    const row = (id) => {
      const inSel = profile.selection.includes(id), b = blk.get(id);
      const tone = b ? 'bad' : inSel ? 'ok' : 'muted';
      const text = b ? `${b.text}, à retirer.` : inSel ? 'Dans le combo parfait de ce module.' : isVanilla() ? 'OFF : tu joues au jeu de base. Coche-le pour l\'essayer.' : reason(recs[d.id]?.decisions.get(id));
      return `<li class="pmod ${inSel ? 'on' : 'off'}">
        <input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} ${profile.pinned.includes(id) ? 'disabled title="Toujours gardé"' : ''} aria-label="Activer ${esc(nm(id))}">
        <span class="pstate ${tone}">${b ? 'BLOQUE' : inSel ? 'ON' : 'OFF'}</span>
        <div class="gbody"><button class="linkbtn strong" data-sheet="${id}">${esc(nm(id))}</button><div class="gimpr">${esc(text)}</div></div>
        <div class="pcontrib">${contribBar(d.id, id)}</div></li>`;
    };
    return `<div class="pgrp"><h3 class="pgrp-h"><button class="linkbtn" data-open-module="${d.id}">${esc(d.label)}</button><span>${onIds.length} on · ${offIds.length} off</span></h3>
      <ul class="glist">${[...onIds, ...offIds].map(row).join('')}</ul></div>`;
  }).join('');
  const gfxSel = profile.selection.filter((id) => gfx.includes(id));
  // un mod peut appartenir à deux modules : on compte chaque mod une seule fois
  const nOn = pool.filter((id) => profile.selection.includes(id)).length, nOff = pool.length - nOn;
  // Toutes les catégories, même vides : combien de mods sont ON dans chacune (le détail du jeu est dans Vue d'ensemble).
  const cats = idx.cat.domains.filter((d) => moduleIds(d.id).length).map((d) => {
    const ids = moduleIds(d.id), inList = isModes(d.id) ? ids : ids.filter((id) => pool.includes(id));
    const on = ids.filter((id) => profile.selection.includes(id)).length;
    return `<li class="${on ? '' : 'zero'}"><button class="linkbtn" data-open-module="${d.id}">${esc(d.label)}</button>
      <span class="cn"><b>${on}</b> on <small>sur ${inList.length}</small></span></li>`;
  }).join('');
  return `<div class="modules"><div class="mmain" data-scroll="presets">
    <header class="mhead"><div><h1>Presets</h1><p>Un preset est une liste de mods. L'outil y active le combo parfait et laisse le reste sur OFF.</p></div></header>
    <p class="intro">Clique sur un preset pour le choisir. Vanilla = le jeu sans mods. Tu peux revenir à Custom à tout moment.</p>
    <div class="offers">${cards}</div>
    <div class="mlayout">
      <section class="sec"><h2>Les mods de ${esc(activePreset()?.name ?? 'Custom')} <span>${nOn} on · ${nOff} off</span></h2>
        <p class="intro">ON = dans le combo parfait. OFF = moins bon, ou fait doublon avec un mod déjà ON. Le chiffre dit les points gagnés ou perdus.</p>
        ${groups}
        <div class="pgrp"><h3 class="pgrp-h"><button class="linkbtn" data-open-module="${GFX}">Graphismes</button><span>${gfxSel.length} on</span></h3>
          <p class="note">${isVanilla() ? 'Vanilla enlève aussi les mods graphiques.' : 'Les graphismes ne dépendent pas du preset'} : ils se choisissent par mode (${esc(currentMode()?.name ?? 'ton mélange')}).</p></div>
      </section>
      <section class="sec delta-sec"><h2>Par catégorie</h2>
        <p class="intro">Combien de mods sont ON dans chaque catégorie. Ce que ça change dans le jeu est dans Vue d'ensemble.</p>
        <ul class="catlist">${cats}</ul></section>
    </div>
  </div></div>`;
}

function viewCombos() {
  if (!recs[ui.domain]) ui.domain = intentDomains().find((d) => recs[d.id]).id;
  const rec = recs[ui.domain], dom = idx.domains.get(ui.domain);
  const sel = profile.selection.filter((id) => moduleIds(ui.domain).includes(id));
  const excl = [...rec.excluded].map(([id, x]) => `${nm(id)} (${x.text})`);
  const picker = `<label class="msel">Module <select id="combo-domain" aria-label="Module">${intentDomains().filter((d) => recs[d.id]).map((d) => `<option value="${d.id}" ${d.id === ui.domain ? 'selected' : ''}>${esc(d.module)}</option>`).join('')}</select></label>`;
  const status = (e) => [e === rec.main ? '<span class="ok">conseillé</span>' : rec.alternatives.includes(e) ? 'autre choix' : '', sameSet(sel, e.mods) ? '<span class="active">ton choix</span>' : ''].filter(Boolean).join(', ');
  const rows = rec.front.map((e, i) => {
    const cur = sameSet(sel, e.mods);
    return `<tr class="${cur ? 'cur' : ''}">
      <td class="c-combo">${esc(names(e.mods) || 'aucun mod : jeu de base')}</td>
      <td class="num strong">${esc(E.fmtScore(e.score))}</td>
      <td class="num">${esc(range(e.C.low, e.C.high, dec2))}</td>
      <td class="num axis">${esc(range(e.D.low, e.D.high, dec2))}</td><td class="num axis">${dec2(e.E)}</td><td class="num axis">${dec2(e.R)}</td><td class="num axis">${dec2(e.M)}</td><td class="num axis">${esc(range(e.P.low, e.P.high, dec2))}</td>
      <td class="c-status">${status(e)}</td>
      <td class="c-act">${cur ? '' : `<button class="linkbtn" data-apply-front="${i}">Choisir</button>`}</td></tr>`;
  }).join('');
  const axisTh = AXES.map(([k, name, term], i) => `<th class="num${i ? ' axis' : ''}" title="${esc(`${k} : ${term}`)}">${esc(name)}<small>${k}</small></th>`).join('');
  return `<div class="page">
    <header class="mhead"><div><h1>Combinaisons</h1><p>${esc(dom.module)} : les meilleurs groupes de mods.</p></div>${picker}</header>
    <p class="intro">Chaque ligne est un groupe de mods. Aucun autre groupe ne fait mieux sur tous les points à la fois.</p>
    <p class="note">L'outil a testé ${rec.evaluated} groupes. ${rec.optimal ? 'Il a essayé tous les mélanges possibles.' : 'Trop de mods : il n\'a pas essayé tous les mélanges.'}${rec.skippedConflicts.length ? ` ${rec.skippedConflicts.length} écartés car deux mods s'y disputent.` : ''} <button class="linkbtn" data-open-module="${ui.domain}">Ouvrir le module ${esc(dom.module)}</button></p>
    <div class="tscroll"><table class="t combos"><thead><tr>
      <th>Groupe de mods</th><th class="num" title="Note sur 100, données inventées">Note</th>
      ${axisTh}
      <th></th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    ${excl.length ? `<p class="note">Pas pris en compte : ${esc(excl.join(' ; '))}.</p>` : ''}
    <p class="legend">Chaque colonne va de 0 à 1. Objectif atteint, Se voit souvent et Preuves : plus c'est haut, mieux c'est. Doublons, Entretien et Poids : plus c'est bas, mieux c'est.<br>
      Note = 100 × (0,65·C + 0,20·D + 0,15·E − 0,15·R − 0,10·M − 0,10·P), entre 0 et 100. Les poids ne sont pas encore réglés. Fourchette quand une donnée manque.</p>
  </div>`;
}

function viewImpact() {
  const groups = idx.cat.domains.map((d) => ({ title: d.label, caps: idx.cat.capabilities.filter((c) => c.domain === d.id).map((c) => c.id), hideSame: true }));
  groups.push({ title: '', caps: ['story.main'] });
  const cb = costOf(profile.selection);
  return `<div class="page" data-scroll="impact">
    <header class="mhead"><div><h1>Vue d'ensemble</h1><p>Tout ce que tes mods changent, comparé au jeu de base (sans mods).</p></div></header>
    <div class="mlayout wide">
      <section class="sec delta-sec"><h2>Ce qui change dans le jeu</h2>
        <p class="intro">Une ligne par chose du jeu, rangées par partie du jeu.</p>
        <div class="delta">${deltaBlock(groups)}</div></section>
      <section class="sec"><h2>Poids pour l'ordinateur</h2>
        <p class="intro">Plus il y a de mods, plus c'est lourd à faire tourner et à garder à jour.</p>
        <dl class="kv big"><dt>Mods</dt><dd><b>${profile.selection.length}</b></dd>
        <dt title="Dépendances (frameworks)">Outils en plus</dt><dd><b>${E.resolveInstall(idx, profile, installCtx()).deps.length}</b> <span class="faint">dépendances</span></dd>
        <dt>Lourdeur</dt><dd><b>${esc(loadLabel(cb.low, cb.high))}</b>${cb.unknown ? ` <span class="faint">(${cb.unknown} inconnu${cb.unknown > 1 ? 's' : ''})</span>` : ''}</dd>
        <dt title="Charge de maintenance">Mises à jour à suivre</dt><dd><b>${esc(maintWord(cb.maint))}</b></dd></dl>
        <p class="note">C'est une estimation, pas une mesure de fluidité ni de mémoire.</p></section>
    </div></div>`;
}

// ------------------------------------------------------------ événements

function onClick(e) {
  const t = e.target.closest('button, [data-select], a, label, input');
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
  if (ds.tab) { ui.tab = ds.tab; save(); return render(); }
  if (ds.help) { ui.help = ds.help === 'show'; save(); return render(); }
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
  if (ds.applyFront !== undefined) { applyCombo(ui.domain, recs[ui.domain].front[+ds.applyFront].mods); ui.tab = 'modules'; return update(); }
  if (ds.preset !== undefined) { applyPreset(ds.preset); return update(); }
  if ('plan' in ds) return openPlan();
  if ('exportPlan' in ds) return download(`mem-plan-${profile.build}.json`, { ...E.preparePlan(idx, profile, installCtx()), variants: profile.variants, installChoices: profile.installChoices });
  if ('commitProfile' in ds) {
    const before = [...profile.installed];
    const inst = E.resolveInstall(idx, profile, installCtx());
    profile.installed = [...profile.selection];
    // Essai : les outils requis et connus sont notés présents ; un outil inconnu reste « manque ».
    profile.installedDeps = uniq([...profile.installedDeps, ...inst.deps.map((d) => d.id)]);
    const cmp = E.compare(idx, before, profile.installed, []);
    profile.lastInstall = installSnapshot(E.resolveInstall(idx, profile, installCtx()), cmp);
    journal('installation', `Noté comme installé, pour de faux (aucun fichier touché) : +${cmp.added.length} / −${cmp.removed.length}, ${inst.deps.length} outils vérifiés.`);
    update();
    return openRecap(profile.lastInstall);
  }
  if ('openLastInstall' in ds) return profile.lastInstall && openRecap(profile.lastInstall);
  if (ds.ichoiceReset) {
    const m = idx.mods.get(ds.ichoiceReset);
    const c = m?.install?.choices?.find((x) => x.id === ds.ichoiceId);
    if (!c) return;
    if (profile.installChoices[m.id]) delete profile.installChoices[m.id][c.id];
    journal('installation', `${m.name}, ${c.label} : retour au conseil.`);
    return refreshPlan();
  }
  if ('exportProfile' in ds) return download(`mem-profil-${profile.name.replace(/\W+/g, '-')}.json`, { ...profile, exported_at: now(), catalog_version: idx.cat.catalog_version });
  if ('reset' in ds) {
    if (!confirm('Tout remettre à zéro ? L\'historique sera effacé.')) return;
    profile = defaultProfile();
    return update();
  }
  if ('close' in ds) { $('#modal').close(); return; }
  if ('closeAfter' in ds) $('#modal').close();
}

function onKey(e) {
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

// Après un changement de choix : on garde la position dans la fenêtre.
function refreshPlan() {
  const y = $('#modal-body').scrollTop;
  update();
  openPlan();
  $('#modal-body').scrollTop = y;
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
  refreshPlan();
}

function onChange(e) {
  if (e.target.dataset.ichoiceMod) return onInstallChoice(e.target);
  if (e.target.dataset.variant) {
    profile.variants[e.target.dataset.variant] = e.target.value;
    journal('graphismes', `${nm(e.target.dataset.variant)} : réglage ${e.target.value}.`);
    return update();
  }
  if (e.target.id === 'combo-domain') { ui.domain = e.target.value; save(); return render(); }
  if (e.target.id === 'gpu-select') { profile.gpu = e.target.value; return update(); }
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
  $('#demo-flag').hidden = !idx.fixture;
  $('#build-select').innerHTML = cat.game.builds.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
  const savedUi = load(UISTORE);
  if (savedUi) ui = { ...ui, ...savedUi };
  if (!['modules', 'impact', 'profil', 'combinaisons', 'presets'].includes(ui.tab)) ui.tab = 'modules';
  if (!idx.domains.get(ui.domain) || !moduleIds(ui.domain).length) ui.domain = 'population';
  profile = sanitizeProfile(load(STORE)) ?? defaultProfile();
  $('#modal').addEventListener('close', () => { ui.sheet = null; });
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  document.addEventListener('change', onChange);
  update();
}

initUpdater(document.getElementById('updater'));
boot();
