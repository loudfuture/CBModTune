// MEM — interface web (phase 0). Toute la logique de décision vit dans
// engine/engine.js ; ce fichier n'affiche que ce que le moteur calcule.
import * as E from '../engine/engine.js';
import { icon, DOMAIN_ICON, CAP_ICON, TAB_ICON } from './icons.js';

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

function defaultProfile() {
  const p = {
    schema: PROFILE_SCHEMA, name: 'Profil démo', build: idx.cat.game.default_build,
    installed: [PINNED_DEFAULT], selection: [PINNED_DEFAULT], pinned: [PINNED_DEFAULT], excluded: [],
    journal: [], snapshots: [], variants: {}, gpu: 'auto', gfxMode: null,
  };
  profile = p;
  journal('création', 'Profil créé. AI Companions déclaré installé et épinglé.');
  autoSelect();
  applyMode(recommendedMode(), false);
  journal('proposition', 'Combos retenus appliqués à la sélection (proposition, rien n\'est installé).');
  return p;
}

function sanitizeProfile(p) {
  if (!p || p.schema !== PROFILE_SCHEMA) return null;
  const known = (a) => (Array.isArray(a) ? uniq(a.filter((id) => idx.mods.has(id))) : []);
  return {
    schema: PROFILE_SCHEMA,
    name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 60) : 'Profil',
    build: idx.cat.game.builds.includes(p.build) ? p.build : idx.cat.game.default_build,
    installed: known(p.installed), selection: known(p.selection), pinned: known(p.pinned), excluded: known(p.excluded),
    journal: Array.isArray(p.journal) ? p.journal.slice(0, 200) : [],
    snapshots: Array.isArray(p.snapshots) ? p.snapshots.slice(0, 50) : [],
    preset: (idx.cat.presets ?? []).some((x) => x.id === p.preset) ? p.preset : null,
    variants: Object.fromEntries(Object.entries(p.variants ?? {}).filter(([id, v]) => (idx.mods.get(id)?.variants ?? []).some((x) => x.name === v))),
    gpu: ['normal', 'premium'].includes(p.gpu) ? p.gpu : 'auto',
    gfxMode: (idx.domains.get('graphismes')?.modes ?? []).some((x) => x.id === p.gfxMode) ? p.gfxMode : null,
  };
}

function applyCombo(domainId, mods, log = true) {
  const mine = moduleIds(domainId);
  profile.selection = uniq([...profile.selection.filter((id) => !mine.includes(id)), ...mods, ...profile.pinned]);
  if (log) journal('sélection', `${idx.domains.get(domainId).module} : sélection = ${names(mods) || 'aucun mod'}.`);
}

// ------------------------------------------------------------ presets

// Un preset IMPOSE LA LISTE des mods disponibles. La sélection reste
// automatique : le moteur choisit les combos retenus parmi ces mods.
const presets = () => idx.cat.presets ?? [];
const activePreset = () => presets().find((x) => x.id === profile.preset) ?? null;
// Mods disponibles : ceux du preset (plus les épinglés), sinon tout le catalogue.
// Les graphismes ont leurs propres modes : un preset ne les restreint pas.
const pool = () => (activePreset() ? uniq([...activePreset().mods, ...profile.pinned, ...moduleIds('graphismes')]) : null);
const engineProfile = () => ({ ...profile, pool: pool() });
const visibleIds = (d) => moduleIds(d).filter((id) => !pool() || pool().includes(id));

// Point fixe : chaque module dépend du reste du profil ; on itère jusqu'à stabilité.
function autoSelect() {
  for (let pass = 0; pass < 4; pass++) {
    const before = [...profile.selection].sort().join();
    for (const d of intentDomains().filter((x) => !isModes(x.id))) applyCombo(d.id, E.recommend(idx, engineProfile(), d.id)?.main?.mods ?? [], false);
    if ([...profile.selection].sort().join() === before) break;
  }
}

function applyPreset(id) {
  const pr = presets().find((x) => x.id === id) ?? null;
  profile.preset = pr?.id ?? null;
  if (pool()) profile.selection = profile.selection.filter((m) => pool().includes(m));
  autoSelect();
  journal('preset', pr
    ? `Preset ${pr.name} : ${pr.mods.length} mods disponibles ; combos retenus appliqués automatiquement (${profile.selection.length} sélectionnés).`
    : `Preset retiré : catalogue complet ; combos retenus appliqués automatiquement.`);
}

// ------------------------------------------------------------ graphismes : trois modes prédéfinis
// Le mode fixe la composition (mods + variantes). Cocher / décocher personnalise ; tout est recalculé.
const GFX = 'graphismes';
const isModes = (d) => idx.domains.get(d)?.decision === 'modes';
const gfxModes = () => idx.domains.get(GFX)?.modes ?? [];
const gfxIds = () => moduleIds(GFX);
const modeName = (id) => gfxModes().find((x) => x.id === id)?.name ?? id;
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
  const views = { profil: viewProfil, modules: viewModules, combinaisons: viewCombos, impact: viewImpact, evolution: viewEvolution };
  $('#view').innerHTML = views[ui.tab]();
  $('#statusbar').innerHTML = statusbar();
  $('#build-select').value = profile.build;
  $('#preset-select').innerHTML = `<option value="">Aucun (catalogue complet)</option>` +
    presets().map((pr) => `<option value="${esc(pr.id)}">${esc(pr.name)}</option>`).join('');
  $('#preset-select').value = profile.preset ?? '';
  document.querySelectorAll('[data-scroll]').forEach((el) => { if (scrolls[el.dataset.scroll]) el.scrollTop = scrolls[el.dataset.scroll]; });
  if (ui.sheet && $('#modal').open) { const y = $('#modal-body').scrollTop; $('#modal-body').innerHTML = sheetHtml(ui.sheet); $('#modal-body').scrollTop = y; }
}

// ------------------------------------------------------------ barre latérale
// Vue d'ensemble (impact global) + modules + Évolution ; Profil et Combinaisons en liens discrets.
function sidebar() {
  const cur = (on) => `aria-current="${on ? 'page' : 'false'}"`;
  const doms = idx.cat.domains.filter((d) => moduleIds(d.id).length).map((d) => `<button class="snav-i ${d.intent ? '' : 'none'}" data-nav-domain="${d.id}" ${cur(ui.tab === 'modules' && ui.domain === d.id)}>${icon(DOMAIN_ICON[d.id])}<span class="lbl">${esc(d.label)}</span>${domainState(d)}</button>`).join('');
  return `<div class="brand"><span class="logo">MEM</span><span class="tagline">Mod launcher</span><span class="game">Cyberpunk 2077 · démo</span></div>
    <nav class="snav">
      <button class="snav-i" data-tab="impact" ${cur(ui.tab === 'impact')}>${icon(TAB_ICON.impact)}<span class="lbl">Vue d'ensemble</span></button>
      <div class="snav-h">Modules</div>
      ${doms}
    </nav>
    <div class="side-foot">
      <button class="slink" data-tab="profil" ${cur(ui.tab === 'profil')}>${icon(TAB_ICON.profil)}<span>${esc(profile.name)}</span></button>
      <button class="slink" data-tab="combinaisons" ${cur(ui.tab === 'combinaisons')}>${icon(TAB_ICON.combinaisons)}<span>Combinaisons</span></button>
    </div>`;
}

// ------------------------------------------------------------ Delta Stats
// Barres épaisses : gris = niveau avant, vert = gain, ambre = régression,
// hachuré = non évalué. Échelle ordinale à 4 crans (absent → majeur) : les
// séparateurs restent visibles pour ne pas suggérer une mesure continue.

const W = (l) => `${(l / 3) * 100}%`;

function levelShort(x) {
  return x.level === null ? `${E.levelLabel(x.low)}–${E.levelLabel(x.high)}` : E.levelLabel(x.level);
}

function deltaRow(cap, a, b, opts = {}) {
  const c = idx.caps.get(cap);
  let dir = 'same';
  if (a.level === null || b.level === null) dir = 'unknown';
  else if (b.level > a.level) dir = 'up';
  else if (b.level < a.level) dir = 'down';
  const aL = a.level ?? a.low, bL = b.level ?? b.low;
  let fill = `<span class="b-base" style="width:${W(Math.min(aL, bL))}"></span>`;
  if (dir === 'up') fill += `<span class="b-gain" style="left:${W(aL)};width:${W(bL - aL)}"></span>`;
  if (dir === 'down') fill += `<span class="b-loss" style="left:${W(bL)};width:${W(aL - bL)}"></span>`;
  if (dir === 'same' && bL > 0) fill = `<span class="b-same" style="width:${W(bL)}"></span>`;
  if (b.level === null) fill += `<span class="b-unk" style="left:${W(b.low)};width:${W(b.high - b.low)}"></span>`;
  const values = dir === 'same' ? `<b>${esc(levelShort(b))}</b>` : `${esc(levelShort(a))} → <b>${esc(levelShort(b))}</b>`;
  const badge = {
    up: `<span class="dbadge ok" title="+${bL - aL} cran(s) sur l'échelle absent / limité / développé / majeur">+${bL - aL}</span>`,
    down: `<span class="dbadge warn" title="Régression">−${aL - bL}</span>`,
    same: `<span class="dbadge muted" title="Inchangé">=</span>`,
    unknown: `<span class="dbadge warn" title="Non évalué : fourchette">?</span>`,
  }[dir];
  return `<div class="drow ${dir}">
      <span class="dic">${icon(CAP_ICON[cap] ?? 'cube')}</span>
      <span class="cap">${esc(c.label)}${opts.note ? `<small>${esc(opts.note)}</small>` : ''}</span>
      <span class="bar" aria-hidden="true">${fill}<i style="left:33.33%"></i><i style="left:66.66%"></i></span>
      <span class="dval">${values}</span>${badge}
      <span class="dnote">${esc(capSentence(c, b))}</span>
    </div>`;
}

// Une phrase grise : ce que le niveau veut dire en jeu, et quel mod l'apporte.
function capSentence(c, l) {
  const what = l.level === null ? 'niveau non évalué' : (c.anchor_only ? '' : c.anchors[l.level] ?? '');
  const by = l.winners.map((w) => (w.mod ? nm(w.mod) : `${names(w.pair)} ensemble`));
  const unk = l.contributors.filter((x) => x.level === null && !l.winners.includes(x)).map((x) => nm(x.mod));
  const others = l.contributors.filter((x) => x.level !== null && !l.winners.includes(x)).map((x) => (x.mod ? nm(x.mod) : names(x.pair)));
  const parts = [];
  if (what) parts.push(what.charAt(0).toUpperCase() + what.slice(1));
  parts.push(by.length ? `apporté par ${by.join(', ')}` : 'jeu de base');
  if (unk.length) parts.push(`${unk.join(', ')} non évalué`);
  if (others.length) parts.push(`${others.join(', ')} fait pareil (non additionné)`);
  return parts.join(' · ');
}

function deltaBlock(groups) {
  const baseSet = [];
  const LA = E.effectiveLevels(idx, baseSet);
  const LB = E.effectiveLevels(idx, profile.selection, profile.variants);
  const same = (cap) => LA.get(cap).low === LB.get(cap).low && LA.get(cap).high === LB.get(cap).high;
  return groups.filter((g) => g.caps.length).map((g) => {
    // La campagne n'est qu'un repère : une ligne discrète, pas une barre.
    if (g.caps.length === 1 && g.caps[0] === 'story.main') {
      return `<div class="dref">${icon('book')}<span>Campagne principale : <b>${same('story.main') ? 'inchangée' : esc(levelShort(LB.get('story.main')))}</b></span></div>`;
    }
    const shown = g.hideSame ? g.caps.filter((c) => !same(c)) : g.caps;
    const hidden = g.caps.length - shown.length;
    return (g.title ? `<div class="dsep">${esc(g.title)}</div>` : '') +
      shown.map((cap) => deltaRow(cap, LA.get(cap), LB.get(cap), { note: g.note?.(cap), prefix: g.prefix })).join('') +
      (hidden ? `<div class="dsame">${shown.length ? `+ ${hidden} mécanique${hidden > 1 ? 's' : ''} inchangée${hidden > 1 ? 's' : ''}` : 'inchangé'}</div>` : '');
  }).join('');
}

// Référence unique : toujours comparé au jeu vanilla (sans mod).

function moduleDeltaGroups(domainId) {
  const dom = idx.domains.get(domainId);
  const intentCaps = dom.intent ? dom.intent.caps.map((c) => c.cap) : [];
  const domainCaps = idx.cat.capabilities.filter((c) => c.domain === domainId && !intentCaps.includes(c.id)).map((c) => c.id);
  const baseSet = [];
  const LA = E.effectiveLevels(idx, baseSet), LB = E.effectiveLevels(idx, profile.selection, profile.variants);
  const touched = uniq(moduleIds(domainId).flatMap((m) => idx.mods.get(m).claims.map((c) => c.cap)));
  // N'afficher que ce que les mods SÉLECTIONNÉS de ce module modifient eux-mêmes.
  const mineSel = moduleIds(domainId).filter((m) => profile.selection.includes(m));
  const outside = touched.filter((c) => !intentCaps.includes(c) && !domainCaps.includes(c) &&
    (LA.get(c).low !== LB.get(c).low || LA.get(c).high !== LB.get(c).high) &&
    LB.get(c).contributors.some((x) => mineSel.includes(x.mod)));
  return [
    { title: '', caps: intentCaps.length ? intentCaps : domainCaps },
    { title: 'Autres mécaniques du domaine', caps: intentCaps.length ? domainCaps : [] },
    { title: 'Hors objectif', caps: outside, note: (c) => idx.domains.get(idx.caps.get(c).domain)?.label ?? '' },
    { title: '', caps: ['story.main'] },
  ];
}

// ------------------------------------------------------------ écran Modules

// Par rapport au combo retenu : retenu · ajoutable (optionnel) · à éviter (incompatible, conflit suspecté, redondant, remplacé).
const DECISION_LABEL = { conflit: 'Conflit', retenu: 'Retenu', ajoutable: 'Ajoutable', incompatible: 'Incompatible', 'conflit suspecté': 'Conflit suspecté', redondant: 'Redondant', 'remplacé': 'Remplacé', exclu: 'Exclu', 'non évalué': 'Non évalué' };
const DECISION_TONE = { conflit: 'bad', retenu: 'ok', ajoutable: 'active', incompatible: 'bad', 'conflit suspecté': 'warn', redondant: 'muted', 'remplacé': 'muted', exclu: 'muted', 'non évalué': 'warn' };
const FIT_LABEL = { addable: 'optionnel — ajoutable au combo', avoid: 'à éviter avec ce combo' };
const STUDY_TONE = { 'Exceptionnelle': 'ok', 'Très forte': 'ok', 'Forte': 'ok', 'Bonne': 'plain', 'Moyenne': 'plain', 'Faible': 'muted', 'Dépassée': 'muted' };
const studyTag = (m) => (m.study ? tag(m.study.innovation, STUDY_TONE[m.study.innovation] ?? 'plain', `Innovation selon votre étude : ${m.study.value}`) : '');
const requiresText = (m) => (m.requires === null || m.requires === undefined ? 'dépendances non renseignées' : `requiert ${m.requires.map((f) => idx.cat.frameworks.find((x) => x.id === f)?.label ?? f).join(', ') || 'rien'}`);
const modIcon = (id) => CAP_ICON[idx.mods.get(id)?.claims[0]?.cap] ?? 'cube';
const chip = (id, cls = '') => `<button class="chip ${cls}" data-sheet="${id}" title="Fiche : ${esc(nm(id))}">${icon(modIcon(id))}<span>${esc(nm(id))}</span></button>`;

// Ce qui, dans la sélection, empêche l'installation : conflit confirmé entre deux mods cochés, version non prise en charge.
function selectionBlockers() {
  const out = new Map();
  for (const p of E.pairsOf(idx, profile.selection)) {
    if (p.tech !== 'confirmed_conflict') continue;
    out.set(p.a, { kind: 'conflit', text: `conflit confirmé avec ${nm(p.b)}` });
    out.set(p.b, { kind: 'conflit', text: `conflit confirmé avec ${nm(p.a)}` });
  }
  for (const id of profile.selection) if (E.versionStatus(idx, id, profile.build) === 'unsupported') out.set(id, { kind: 'incompatible', text: `version ${profile.build} non prise en charge` });
  return out;
}

function domainState(d) {
  if (!d.intent) return `<span class="dstate" title="Aucune donnée">—</span>`;
  if (!visibleIds(d.id).length) return `<span class="dstate" title="Aucun mod de ce module dans le preset">—</span>`;
  const sel = profile.selection.filter((id) => moduleIds(d.id).includes(id));
  const rec = recs[d.id];
  if (rec?.main && !sameSet(sel, rec.main.mods)) return `<span class="dstate todo" title="Votre sélection diffère du combo recommandé">!</span>`;
  return sel.length ? `<span class="dstate on" title="Module actif">${sel.length}</span>` : `<span class="dstate">0</span>`;
}

// Barre d'apport : combien de points de note le mod pèse dans son module (même code couleur que le Delta Stats).
function contribBar(domainId, id) {
  const c = E.modContribution(idx, profile, domainId, id);
  if (!c) return '';
  if (c.blocked) return `<span class="contrib" title="Ce mod bloque la note du module (version ou conflit)"><span class="cbar"><i class="mid"></i></span><b class="bad">bloque</b></span>`;
  const w = Math.min(50, Math.abs(c.delta) * 50 / 30);
  const cls = c.delta > 0 ? 'gain' : c.delta < 0 ? 'loss' : '';
  const title = c.checked ? `Coché : le retirer ferait perdre ${c.delta} points` : `Non coché : l'ajouter ferait gagner ${c.delta} points`;
  return `<span class="contrib" title="${esc(title)}"><span class="cbar"><i class="mid"></i>${cls ? `<span class="${cls}" style="${c.delta > 0 ? `left:50%;width:${w}%` : `right:50%;width:${w}%`}"></span>` : ''}</span><b class="${cls}">${c.delta > 0 ? '+' : c.delta < 0 ? '−' : '±'}${Math.abs(c.delta)}</b></span>`;
}

// ------------------------------------------------------------ écran Graphismes (un seul écran de décision)
const COST_TONE = { nul: 'ok', faible: 'ok', moyen: 'warn', 'élevé': 'bad' };
const vramOf = (id) => E.variantOf(idx, id, profile.variants)?.vram ?? idx.mods.get(id).visual?.vram;

// Ce que le mod apporte DANS ce combo : seul, partagé, ou déjà couvert (pas d'addition naïve).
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
  if (own.length) return { tone: 'ok', text: `seul à apporter : ${own.join(', ')}${shared.length ? ` · partagé : ${shared.join(', ')}` : ''}` };
  if (shared.length) return { tone: 'warn', text: `partagé : ${shared.join(', ')}` };
  return { tone: 'bad', text: covered.size ? `redondant : déjà couvert par ${[...covered].join(', ')}` : 'aucun apport dans ce combo' };
}

function gfxRow(id, L, inSel) {
  const m = idx.mods.get(id), v = m.visual ?? {};
  const variants = m.variants ?? [];
  const cond = currentMode()?.mods.find((x) => x.mod === id)?.conditional;
  const variant = !inSel || !variants.length ? '' : variants.length > 1
    ? `<select class="vsel" data-variant="${id}" aria-label="Variante de ${esc(m.name)}">${variants.map((x) => `<option ${x.name === (profile.variants[id] ?? variants[0].name) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`
    : tag(variants[0].name, 'plain');
  let value = '';
  if (inSel) { const g = gfxValue(id, L); value = `<span class="gval ${g.tone}">${esc(g.text)}</span>`; }
  else {
    const adds = E.claimsOf(idx, id, profile.variants).filter((cl) => cl.level > L.get(cl.cap).low).map((cl) => E.capLabel(idx, cl.cap).toLowerCase());
    value = `<span class="gval muted">${adds.length ? `ajouterait : ${esc(adds.join(', '))}` : 'n\'ajouterait rien au combo actuel'}</span>`;
  }
  return `<li class="gmod ${inSel ? 'on' : ''}">
    <input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} aria-label="Choisir ${esc(m.name)}">
    <div class="gimp" title="Impact visuel perceptible (estimation)"><b>${v.impact ?? '?'}</b><small>/10</small></div>
    <div class="gbody">
      <div class="gname"><button class="linkbtn strong" data-sheet="${id}">${esc(m.name)}</button>${variant}${cond && inSel ? tag('conditionnel', 'warn', cond) : ''}</div>
      <div class="gimpr">${esc(v.improves ?? m.role)}</div>
      <div class="gmeta">${contribBar(GFX, id)} ${tag(`FPS ${v.fps ?? '?'}`, COST_TONE[v.fps] ?? 'plain', 'Impact sur les performances (estimation démo)')} ${tag(`VRAM ${vramOf(id) ?? '?'}`, COST_TONE[vramOf(id)] ?? 'plain', 'Mémoire vidéo (estimation démo)')} ${value}</div>
    </div></li>`;
}

function gfxRelations(sel) {
  const rels = idx.cat.relations.filter((r) => r.participants.every((p) => gfxIds().includes(p)) && r.participants.every((p) => sel.includes(p)));
  const st = (r) => (r.technical_status && r.technical_status !== 'unknown' ? tag(E.TECH[r.technical_status].label, E.TECH[r.technical_status].tone) : tag('à vérifier', 'warn'));
  const comp = rels.filter((r) => r.kind === 'complements' || r.kind === 'synergy');
  const prio = rels.filter((r) => r.priority);
  const other = rels.filter((r) => !r.priority && !comp.includes(r));
  const fix = (r) => {
    const rv = r.requires_variant;
    if (!rv || (profile.variants[rv.mod] ?? defaultVariant(rv.mod)) === rv.variant) return '';
    return `<div class="gwarn">${icon('alert')}<span>Choisir la variante <b>${esc(rv.variant)}</b> de ${esc(nm(rv.mod))}</span><button class="btn small" data-set-variant="${rv.mod}" data-value="${esc(rv.variant)}">Appliquer</button></div>`;
  };
  const kindLabel = { overlap: 'redondance', replaces: 'remplacement', conflict: 'incompatibilité' };
  return [
    ...prio.map((r) => {
      const loser = r.participants.find((p) => p !== r.priority);
      return `<li><div class="prio"><b>${esc(nm(r.priority))}</b>${icon('arrow')}<span>prioritaire sur <b>${esc(nm(loser))}</b></span></div><div class="gline">${esc(r.reason)} · ${tag(kindLabel[r.kind] ?? r.kind, 'muted')} ${st(r)}</div>${fix(r)}</li>`;
    }),
    ...comp.map((r) => `<li><div class="prio ok">${icon('check')}<span><b>${esc(names(r.participants))}</b> se complètent</span></div><div class="gline">${esc(r.reason)} · ${st(r)}</div></li>`),
    ...other.map((r) => `<li><div class="prio">${icon('swap')}<span><b>${esc(names(r.participants))}</b></span></div><div class="gline">${esc(r.reason)} · ${tag(kindLabel[r.kind] ?? r.kind, 'muted')} ${st(r)}</div></li>`),
  ];
}

// Barre du bas de l'écran Graphismes : nombre de mods, adéquation matérielle, conflits, Appliquer.
function gfxStatus() {
  const sel = profile.selection.filter((x) => gfxIds().includes(x));
  const tier = gpuTier();
  const rels = gfxRelations(sel);
  const confirmed = E.pairsOf(idx, sel).filter((p) => p.tech === 'confirmed_conflict').length;
  const toCheck = rels.filter((x) => x.includes('à vérifier')).length;
  const premiumNeeded = sel.some((id) => gfxModes().every((md) => md.gpu === 'premium' || !md.mods.some((x) => x.mod === id)));
  const gpuFit = !tier ? '<b class="faint">à préciser</b>' : premiumNeeded && tier !== 'premium' ? '<b class="bad">insuffisant (path tracing)</b>' : '<b class="okc">adapté</b>';
  return `<div class="facts">
      <span><b>${sel.length}</b> mods graphiques</span>
      <span>GPU : ${gpuFit}</span>
      <span>Conflits : <b class="${confirmed ? 'badc' : ''}">${confirmed}</b>${toCheck ? ` · <b class="warnc">${toCheck}</b> arbitrages à vérifier` : ''}</span>
      <span class="faint">${profile.selection.length} mods au total</span>
    </div>
    <div class="buttons"><button class="btn primary" data-plan>${icon('play')}Appliquer</button></div>`;
}

function viewGraphics() {
  const dom = idx.domains.get(GFX);
  const cur = currentMode(), rec = recommendedMode(), tier = gpuTier(), gpu = detectGpu();
  const sel = profile.selection.filter((x) => gfxIds().includes(x));
  const L = E.effectiveLevels(idx, profile.selection, profile.variants);
  const fits = (md) => !tier || md.gpu === 'normal' || tier === 'premium';
  const modes = gfxModes().map((md) => `<button class="mode ${cur?.id === md.id ? 'on' : ''}" data-mode="${md.id}" aria-pressed="${cur?.id === md.id}">
      <span class="mode-gpu">${esc(md.label)}</span><b>${esc(md.name)}</b><span class="mode-sum">${esc(md.summary)}</span>
      <span class="mode-f">${md.mods.length} mods ${md.id === rec ? tag('recommandé pour votre GPU', 'ok') : ''}${!fits(md) ? tag('GPU insuffisant', 'warn') : ''}</span></button>`).join('');
  const gpuLine = `<label class="gpu">GPU ${gpu ? `<b>${esc(gpu.name)}</b>` : '<span class="faint">non détecté par le navigateur</span>'}
      <select id="gpu-select" aria-label="Classe de GPU"><option value="auto" ${profile.gpu === 'auto' ? 'selected' : ''}>${gpu ? `auto : ${gpu.tier === 'premium' ? 'Premium' : 'Normal'}` : 'choisir…'}</option><option value="normal" ${profile.gpu === 'normal' ? 'selected' : ''}>Normal</option><option value="premium" ${profile.gpu === 'premium' ? 'selected' : ''}>Premium (path tracing)</option></select></label>`;
  const custom = cur ? '' : `<div class="presetbar">${icon('sliders')}<span>Combo <b>personnalisé</b>${profile.gfxMode ? ` (base : ${esc(modeName(profile.gfxMode))})` : ''} : barres et apports recalculés.</span>${profile.gfxMode ? `<button class="btn small" data-mode="${profile.gfxMode}">Revenir au mode</button>` : ''}</div>`;
  const byImpact = (a, b) => (idx.mods.get(b).visual?.impact ?? 0) - (idx.mods.get(a).visual?.impact ?? 0);
  const inList = sel.slice().sort(byImpact).map((id) => gfxRow(id, L, true)).join('');
  const outIds = gfxIds().filter((id) => !sel.includes(id)).sort(byImpact);
  const rels = gfxRelations(sel);
  return `<div class="modules"><div class="mmain gfx" data-scroll="mmain">
    <div class="mhead">${icon(DOMAIN_ICON[GFX], 'big')}<div><h1>${esc(dom.module)}</h1><p>${esc(dom.intent.label)}</p></div>${gpuLine}</div>
    <div class="modes">${modes}</div>
    ${custom}
    <div class="mgrid">
      <section class="card delta-card"><header class="card-h"><h2>Avant / après <span>(vanilla → avec ce combo)</span></h2></header>
        <div class="delta">${deltaBlock(moduleDeltaGroups(GFX))}</div></section>
      <div class="gcol">
        <section class="card"><header class="card-h">${icon('monitor')}<h2>Mods retenus <span>(${sel.length})</span></h2><span class="hint">impact visuel /10 · estimations</span></header>
          <ul class="glist">${inList || '<li class="empty">Aucun mod : jeu de base.</li>'}</ul>
          ${outIds.length ? `<details class="gout"><summary>Non retenus (${outIds.length})</summary><ul class="glist">${outIds.map((id) => gfxRow(id, L, false)).join('')}</ul></details>` : ''}
        </section>
        <section class="card"><header class="card-h">${icon('link')}<h2>Priorités et associations</h2></header>
          <ul class="grel">${rels.join('') || '<li class="empty">Aucune association documentée entre ces mods.</li>'}</ul>
          <div class="reserve">${icon('alert')}<span>Prise en charge de Cyberpunk ${esc(profile.build)}, dépendances et variantes à vérifier avant application. Aucune compatibilité n'est confirmée.</span></div>
        </section>
      </div>
    </div>
  </div></div>`;
}

function viewModules() {
  if (isModes(ui.domain)) return viewGraphics();
  const dom = idx.domains.get(ui.domain);
  const rec = recs[ui.domain];
  const nav = '';
  const head = `<div class="mhead">${icon(DOMAIN_ICON[ui.domain], 'big')}<div><h1>${esc(dom.module ?? dom.label)}</h1>
      <p>${dom.intent ? esc(dom.intent.label) : 'Aucune donnée pour ce domaine dans le catalogue de démonstration.'}</p></div></div>`;

  const delta = `<section class="card delta-card">
      <header class="card-h"><h2>Impact sur le jeu <span>(vanilla → avec la sélection)</span></h2></header>
      <div class="delta">${deltaBlock(moduleDeltaGroups(ui.domain))}</div>
    </section>`;
  const mods = `<section class="card">
      <header class="card-h"><h2>Mods du module <span>(rôle et choix)</span></h2><span class="hint">cocher = choisir</span></header>
      ${modTable(rec)}
    </section>`;
  const hidden = moduleIds(ui.domain).length - visibleIds(ui.domain).length;
  const presetNote = activePreset() && hidden ? `<div class="presetbar">${icon('layers')}<span>Preset <b>${esc(activePreset().name)}</b> : ${visibleIds(ui.domain).length} mod${visibleIds(ui.domain).length > 1 ? 's' : ''} disponible${visibleIds(ui.domain).length > 1 ? 's' : ''} dans ce module, ${hidden} hors preset masqué${hidden > 1 ? 's' : ''}.</span></div>` : '';
  if (dom.intent && !visibleIds(ui.domain).length) {
    return `<div class="modules">${nav}<div class="mmain" data-scroll="mmain">${head}${presetNote}<div class="mgrid single">${delta}
      <section class="card"><div class="empty">Aucun mod de ce module dans le preset ${esc(activePreset()?.name ?? '')}. Choisissez « Aucun » dans Preset pour voir tout le catalogue.</div></section></div></div></div>`;
  }
  const body = dom.intent
    ? `${presetNote}<div class="mgrid">
        ${delta}
        <section class="card combo-card">${comboCard(rec)}</section>
        ${mods}
        <section class="card">${assocCard(rec)}</section>
        <section class="card why-card">${whyCard(rec)}</section>
      </div>`
    : `<div class="mgrid single">${delta}${mods}</div>`;
  return `<div class="modules">${nav}<div class="mmain" data-scroll="mmain">${head}${body}</div></div>`;
}

function modTable(rec) {
  const ids = visibleIds(ui.domain);
  if (!ids.length) return '<div class="empty">Aucun mod de ce domaine dans le catalogue de démonstration.</div>';
  if (!ui.selectedMod || !ids.includes(ui.selectedMod)) ui.selectedMod = ids[0];
  const blkSel = selectionBlockers();
  const decision = (id) => {
    // Un mod COCHÉ qui bloque l'installation l'emporte sur son statut par rapport au combo.
    if (blkSel.has(id)) { const b = blkSel.get(id); return { decision: b.kind, tone: 'bad', text: `${b.text} — à retirer avant d'installer` }; }
    return rec?.decisions.get(id) ?? { decision: 'non évalué', tone: 'warn', text: 'module sans objectif défini' };
  };
  const order = ['conflit', 'retenu', 'ajoutable', 'conflit suspecté', 'incompatible', 'redondant', 'remplacé', 'exclu', 'non évalué'];
  const sorted = [...ids].sort((a, b) => order.indexOf(decision(a).decision) - order.indexOf(decision(b).decision));
  const rows = sorted.map((id) => {
    const m = idx.mods.get(id), d = decision(id);
    const inSel = profile.selection.includes(id), inst = profile.installed.includes(id), pinned = profile.pinned.includes(id);
    const sel = id === ui.selectedMod;
    const state = inSel && !inst ? 'à installer' : !inSel && inst ? 'à retirer' : inst ? 'installé' : '';
    return `<tr class="mrow${sel ? ' sel' : ''}" data-select="${id}" tabindex="0" aria-selected="${sel}">
        <td class="c-mod"><div class="mcell"><input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} ${pinned ? 'disabled title="Épinglé"' : ''} aria-label="Proposer ${esc(m.name)}">
          ${icon(modIcon(id))}<span class="name">${esc(m.name)} ${studyTag(m)}</span>${pinned ? `<span class="pinmark" title="Épinglé">${icon('pin')}</span>` : ''}</div></td>
        <td class="c-role">${esc(m.role)}</td>
        <td class="c-contrib">${contribBar(ui.domain, id)}</td>
        <td class="c-choice"><span class="choice ${DECISION_TONE[d.decision]}">${DECISION_LABEL[d.decision]}</span></td>
      </tr>${sel ? `<tr class="why-row"><td colspan="4">${state ? `${tag(state, state === 'à retirer' ? 'warn' : state === 'installé' ? 'plain' : 'active')} ` : ''}${esc(d.text)} <button class="linkbtn" data-sheet="${id}">Fiche et associations ›</button></td></tr>` : ''}`;
  }).join('');
  return `<table class="mods"><thead><tr><th>Mod</th><th>Apporte (en bref)</th><th title="Points de note du module apportés par ce mod">Apport</th><th>Avec le combo</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function techSummary(pairs) {
  if (!pairs.length) return { tone: 'plain', text: 'aucune association à évaluer', worst: null };
  const worst = pairs.map((p) => p.tech).sort((a, b) => E.TECH[b].severity - E.TECH[a].severity)[0];
  const undocumented = pairs.filter((p) => p.tech === 'unknown').length;
  return { tone: E.TECH[worst].tone, text: E.TECH[worst].label, undocumented, worst };
}

const checkLine = (tone, text) => `<li class="${tone}">${icon(tone === 'ok' ? 'check' : tone === 'bad' ? 'x' : tone === 'muted' ? 'minus' : 'alert')}<span>${text}</span></li>`;

function comboCard(rec) {
  const head = (score) => `<header class="card-h">${icon('trophy')}<h2>Combinaison recommandée</h2>${score}</header>`;
  if (!rec?.main) return head('') + `<ul class="checks">${checkLine('bad', 'Aucun combo viable : contraintes impossibles.')}</ul>`;
  const m = rec.main;
  const score = m.score ? `<span class="score ${m.score.low >= 70 ? '' : 'low'}" title="Note de démonstration, coefficients non calibrés : ni compatibilité ni stabilité">${esc(E.fmtScore(m.score))}<small>/100</small><em>démo</em></span>` : '';
  const chips = m.mods.map((id) => chip(id, profile.pinned.includes(id) ? 'pinned' : '')).join('<span class="plus">+</span>');
  const intentSet = rec.intent.caps.map((c) => c.cap);
  const reached = intentSet.filter((c) => m.levels.get(c).low > (idx.caps.get(c).vanilla ?? 0)).map((c) => E.capLabel(idx, c).toLowerCase());
  const shared = intentSet.filter((c) => m.levels.get(c).contributors.filter((w) => m.mods.includes(w.mod)).length > 1).map((c) => E.capLabel(idx, c).toLowerCase());
  const inner = techSummary(m.pairs.filter((p) => m.mods.includes(p.a) && m.mods.includes(p.b)));
  const withProfile = techSummary(m.pairs);
  // Pas de répétition (§ maquette) : la couverture et la redondance sont dans « Pourquoi ».
  const others = profile.selection.filter((x) => !m.mods.includes(x)).length;
  const lines = [
    m.mods.length > 1
      ? checkLine(inner.tone === 'ok' ? 'ok' : inner.tone === 'bad' ? 'bad' : 'warn', `Entre eux : ${esc(inner.text)} <span class="fict">(démo)</span>`)
      : '',
    m.mods.length && others ? checkLine('warn', `Avec vos ${others} autres mods : compatibilité non documentée`) : '',
    !m.mods.length ? checkLine('muted', 'Aucun mod ne fait mieux que le jeu de base ici.') : '',
  ];
  const sel = profile.selection.filter((id) => moduleIds(ui.domain).includes(id));
  const plus = sel.filter((x) => !m.mods.includes(x)), minus = m.mods.filter((x) => !sel.includes(x));
  const diff = sameSet(sel, m.mods) ? '' : `<div class="diffbar">${icon('alert')}<span>Votre sélection diffère${plus.length ? ` : + ${esc(names(plus))}` : ''}${minus.length ? ` − ${esc(names(minus))}` : ''}</span>
      <button class="btn small" data-apply="main">Revenir au combo recommandé</button></div>`;
  const links = `<div class="card-links"><button class="linkbtn" data-score-detail>Détail de la note</button>${rec.alternatives.length ? `<button class="linkbtn" data-alternatives>Alternatives (${rec.alternatives.length})</button>` : ''}${!rec.optimal ? tag('optimum non garanti', 'warn') : ''}</div>`;
  return head(score) + `<div class="chips">${chips}</div><ul class="checks">${lines.join('')}</ul>${diff}${links}`;
}

function scoreDetailHtml(m) {
  const w = E.SCORE_WEIGHTS;
  const rows = [
    ['C', 'couverture de l\'objectif', range(m.C.low, m.C.high, dec2), `+${w.C}`],
    ['D', 'profondeur / exposition utile', range(m.D.low, m.D.high, dec2), `+${w.D}`],
    ['E', 'solidité des preuves (combo)', dec2(m.E), `+${w.E}`],
    ['R', 'redondance résiduelle', dec2(m.R), `−${w.R}`],
    ['M', 'charge de maintenance', dec2(m.M), `−${w.M}`],
    ['P', 'coût technique estimé', range(m.P.low, m.P.high, dec2), `−${w.P}`],
  ];
  return `<p class="lead">Note = 100 × somme pondérée, bornée à 0–1. Coefficients proposés, <b>non calibrés</b>. Ce n'est ni un pourcentage de compatibilité ni une prédiction de stabilité. Si deux combos sont à ${E.DECISION_MARGIN} points ou moins, le plus court l'emporte. Données de démonstration fictives.</p>
    <table class="t"><thead><tr><th></th><th>Composante</th><th>Valeur</th><th>Poids</th></tr></thead><tbody>${rows.map((r) => `<tr><td><b>${r[0]}</b></td><td>${esc(r[1])}</td><td class="num">${esc(r[2])}</td><td class="num">${esc(r[3])}</td></tr>`).join('')}</tbody></table>
    <p class="lead" style="margin-top:10px">Note : <b>${esc(E.fmtScore(m.score))}/100</b> · couverture ${esc(range(m.C.low, m.C.high, pct))}${m.C.exact ? '' : ' (fourchette)'}.</p>`;
}

function altGainText(rec, mods) {
  const cmp = E.compare(idx, uniq([...rec.fixed, ...rec.main.mods]), uniq([...rec.fixed, ...mods]));
  const g = cmp.gains.map((r) => E.capLabel(idx, r.cap).toLowerCase());
  const l = cmp.losses.map((r) => E.capLabel(idx, r.cap).toLowerCase());
  return { gains: g, losses: l };
}

function alternativesHtml(rec) {
  return `<ul class="alts">${rec.alternatives.map((a, i) => {
    const added = a.mods.filter((x) => !rec.main.mods.includes(x)), removed = rec.main.mods.filter((x) => !a.mods.includes(x));
    const { gains, losses } = altGainText(rec, a.mods);
    return `<li><div class="chips">${a.mods.map((id) => chip(id)).join('<span class="plus">+</span>')}</div>
      <div class="ad">${added.length ? `+ ${esc(names(added))} ` : ''}${removed.length ? `− ${esc(names(removed))} ` : ''}— ${gains.length ? `gagne : ${esc(gains.join(', '))}` : ''}${gains.length && losses.length ? ' ; ' : ''}${losses.length ? `perd : ${esc(losses.join(', '))}` : ''}${!gains.length && !losses.length ? 'même couverture' : ''} · note ${esc(E.fmtScore(a.score))}</div>
      <div class="actions"><button class="btn small" data-compare-alt="${i}">Comparer</button><button class="btn small" data-apply="${i}" data-close-after>Appliquer à la sélection</button></div></li>`;
  }).join('')}</ul>`;
}

// ------------------------------------------------------------ associations (vue claire)

function assocCard(rec) {
  const mine = visibleIds(ui.domain);
  const sel = profile.selection;
  // 1. Se complètent : relations documentées entre mods sélectionnés, dont au moins un du module.
  const comp = idx.cat.relations.filter((r) => (r.kind === 'complements' || r.kind === 'synergy') &&
    r.participants.every((p) => sel.includes(p)) && r.participants.some((p) => mine.includes(p)));
  // 2. Ajoutables : optionnels, compatibles avec le combo retenu (apport propre, aucun conflit connu).
  const mainMods = rec?.main?.mods ?? [];
  const fit = (id) => rec?.decisions.get(id)?.fit;
  const blk = selectionBlockers();
  const extras = mine.filter((id) => fit(id) === 'addable' && !mainMods.includes(id) && !blk.has(id));
  // 3. À éviter avec ce combo : incompatibles, conflits suspectés, redondants, remplacés.
  const out = mine.filter((id) => fit(id) === 'avoid' && !mainMods.includes(id) && !blk.has(id));
  // 0. Bloquant : ce que la sélection contient réellement et qui empêche le plan.
  const conflicts = E.pairsOf(idx, sel).filter((p) => p.tech === 'confirmed_conflict' && (mine.includes(p.a) || mine.includes(p.b)));
  const badVersion = mine.filter((id) => sel.includes(id) && E.versionStatus(idx, id, profile.build) === 'unsupported');
  const selTag = (id) => (sel.includes(id) ? ` ${tag('coché', 'active')}` : '');
  // Sélectionnés hors combo retenu, signalés avec leur relation au combo.
  const techTag = (t) => tag(E.TECH[t].label, E.TECH[t].tone);
  const worstWith = (id, others) => techSummary(others.filter((o) => o !== id).map((o) => E.pairStatus(idx, id, o)));

  const g0 = conflicts.map((p) => `<li><div class="chips">${chip(p.a)}<span class="plus">×</span>${chip(p.b)}</div>
      <div class="gline">${esc(p.rels.find((r) => r.technical_status === 'confirmed_conflict')?.reason ?? 'conflit confirmé')} · ${tag('conflit confirmé', 'bad')}</div></li>`).join('') +
    badVersion.map((id) => `<li><div class="chips">${chip(id)}</div><div class="gline">${tag(`version ${profile.build} non prise en charge`, 'bad')}</div></li>`).join('');
  const g1 = comp.map((r) => `<li><div class="chips">${r.participants.map((p) => chip(p)).join('<span class="plus">+</span>')}</div>
      <div class="gline">${esc(r.reason)} · ${techTag(r.technical_status ?? 'unknown')}</div></li>`).join('');
  const g2 = extras.map((id) => {
    const { gains } = altGainText(rec, [...rec.main.mods, id]);
    const t = worstWith(id, rec.main.mods);
    const unk = idx.mods.get(id).claims.some((c) => c.level === null);
    const gain = gains.length ? `+ ${esc(gains.join(', '))}` : unk ? 'gain non évalué (niveaux inconnus)' : 'aucun gain sur ce module';
    // « inconnu » est déjà dit par le titre du groupe : on n'affiche que les statuts documentés.
    const tech = t.worst && t.worst !== 'unknown' ? ` · ${tag(t.text, t.tone)}` : '';
    return `<li><div class="chips">${chip(id)}</div><div class="gline">${gain}${tech}${selTag(id)}</div></li>`;
  }).join('');
  const g3 = out.map((id) => {
    const d = rec.decisions.get(id);
    let why;
    if (d.decision === 'remplacé') why = `${icon('arrow')} remplacé par ${esc(nm(d.by))}`;
    else if (d.decision === 'redondant') why = `<span>${esc(d.text)}</span>`;
    else why = `${icon(d.decision === 'conflit suspecté' ? 'alert' : 'x')} ${esc(d.text)}`;
    return `<li class="${d.decision === 'incompatible' ? 'is-bad' : ''}"><div class="chips">${chip(id, 'dim')}</div><div class="gline">${tag(DECISION_LABEL[d.decision], DECISION_TONE[d.decision])} ${why}${selTag(id)}</div></li>`;
  }).join('');
  const g = E.groupReserve(idx, sel);
  const unknown = E.pairsOf(idx, sel).filter((p) => p.tech === 'unknown' || p.tech === 'suspected_conflict').length;
  const group = (cls, ic, title, sub, items) => items ? `<div class="agroup ${cls}"><div class="ag-h">${icon(ic)}<b>${title}</b> <span>${sub}</span></div><ul>${items}</ul></div>` : '';
  return `<header class="card-h">${icon('link')}<h2>Associations <span>(vue claire)</span></h2></header>
    ${group('bad', 'x', 'Bloquant', '(dans votre sélection)', g0)}
    ${group('ok', 'check', 'Se complètent', '(relation documentée)', g1)}
    ${group('ok', 'plus', 'Ajoutables au combo', '(optionnels, technique à vérifier)', g2)}
    ${group('muted', 'x', 'À éviter avec ce combo', '', g3)}
    ${!g0 && !g1 && !g2 && !g3 ? '<div class="empty">Aucune association à afficher pour ce module.</div>' : ''}
    <div class="reserve">${icon('alert')}<span>Ces ${sel.length} mods n'ont jamais été vérifiés ensemble : une paire compatible ne garantit pas l'ensemble.</span></div>`;
}

// ------------------------------------------------------------ pourquoi cette combinaison ?

function whyCard(rec) {
  if (!rec?.main) return '';
  const m = rec.main;
  const caps = rec.intent.caps;
  const full = caps.filter((c) => m.levels.get(c.cap).low >= c.target).map((c) => E.capLabel(idx, c.cap).toLowerCase());
  const partial = caps.filter((c) => m.levels.get(c.cap).low < c.target).map((c) => E.capLabel(idx, c.cap).toLowerCase());
  const shared = caps.filter((c) => m.levels.get(c.cap).contributors.filter((w) => m.mods.includes(w.mod)).length > 1).map((c) => E.capLabel(idx, c.cap).toLowerCase());
  const cov = Math.round(m.C.low * 100);
  const card1 = { tone: partial.length ? 'warn' : 'ok', title: `Couverture ${cov} %${m.C.exact ? '' : '+'}`, text: `${full.length ? `Atteint : ${full.join(', ')}.` : ''}${partial.length ? ` Partiel : ${partial.join(', ')}.` : ''}` };
  const card2 = m.useless.length
    ? { tone: 'warn', title: 'Redondance', text: `${names(m.useless)} n'apporte rien de propre.` }
    : { tone: 'ok', title: 'Peu de redondance', text: shared.length ? `Chaque mod a un rôle distinct ; ${shared.join(', ')} compté une fois.` : 'Chaque mod a un rôle distinct.' };
  let card3;
  const alt = rec.alternatives.find((a) => a.mods.length > m.mods.length);
  if (alt) {
    const add = alt.mods.filter((x) => !m.mods.includes(x));
    const d = rec.decisions.get(add[0]);
    const { gains } = altGainText(rec, alt.mods);
    const unk = add.some((x) => idx.mods.get(x).claims.some((c) => c.level === null));
    card3 = { tone: 'ok', title: 'Évolutive', text: `${names(add)} ajouterait ${gains.join(', ') || (unk ? 'un gain non évalué' : 'peu')} — écarté : ${(d?.text.split('ne compense pas : ')[1] ?? 'gain trop faible pour son coût')}.` };
  } else {
    const opt = visibleIds(ui.domain).find((id) => rec.decisions.get(id)?.fit === 'addable');
    card3 = opt ? { tone: 'ok', title: 'Évolutive', text: `Peut ajouter ${nm(opt)} si vous voulez ${(altGainText(rec, [...m.mods, opt]).gains.join(', ') || 'plus de variété')}.` }
      : { tone: 'muted', title: 'Pas d\'alternative proche', text: 'Les autres combinaisons sont nettement moins bonnes.' };
  }
  const card = (c) => `<div class="why">${icon(c.tone === 'ok' ? 'check' : c.tone === 'muted' ? 'minus' : 'alert', c.tone)}<div><b>${esc(c.title)}</b><p>${esc(c.text)}</p></div></div>`;
  return `<header class="card-h">${icon('bulb')}<h2>Pourquoi cette combinaison ?</h2></header><div class="whys">${card(card1)}${card(card2)}${card(card3)}</div>`;
}

// ------------------------------------------------------------ fiche d'un mod (inspecteur complet)

const KIND_TONE = { complements: 'ok', synergy: 'ok', overlap: 'muted', replaces: 'muted', technical: 'plain' };

function relItem(r, focus) {
  const others = r.participants.filter((p) => p !== focus);
  const pair = r.kind === 'replaces' ? `${nm(r.direction)} → ${names(r.participants.filter((p) => p !== r.direction))}` : `${nm(focus)} + ${names(others)}`;
  const k = E.RELATION_KINDS[r.kind];
  const tech = r.technical_status ?? 'unknown';
  const outside = others.filter((o) => !profile.selection.includes(o));
  return `<li>
    <div class="pair">${esc(pair)}${outside.length ? ` ${tag('hors sélection', 'plain')}` : ''}</div>
    <div class="rel">${tag(k.label, KIND_TONE[r.kind])} ${esc(r.reason)}</div>
    <div class="tech">Technique : ${tag(E.TECH[tech].label, E.TECH[tech].tone)} · preuve : ${r.evidence === 'demo-only' ? 'démo (fictive)' : esc(r.evidence ?? 'aucune')} · portée : ${esc((r.scope ?? []).map((c) => E.capLabel(idx, c).toLowerCase()).join(', ') || '—')}</div>
    ${r.kind === 'replaces' ? '<div class="hint">Remplacement fonctionnel : ne démontre pas à lui seul un conflit technique.</div>' : ''}
    ${r.kind === 'overlap' ? '<div class="hint">Recoupement : même mécanique, pas forcément incompatible.</div>' : ''}
  </li>`;
}

function sheetHtml(id) {
  const m = idx.mods.get(id);
  const pinned = profile.pinned.includes(id), excluded = profile.excluded.includes(id), inSel = profile.selection.includes(id);
  const dom = m.domains.find((d) => recs[d]) ?? m.domains[0];
  const d = recs[dom]?.decisions.get(id);
  const vs = { supported: tag('version déclarée (démo)', 'ok'), unknown: tag('prise en charge inconnue', 'warn'), unsupported: tag('version non prise en charge', 'bad') }[E.versionStatus(idx, id, profile.build)];
  const caps = m.claims.map((c) => `<li>${icon(CAP_ICON[c.cap] ?? 'cube')}<span>${esc(E.capLabel(idx, c.cap))}</span><b class="${c.level === null ? 'unk' : ''}">${esc(E.levelLabel(c.level))}</b></li>`).join('');
  const scope = `<span class="seg" role="group" aria-label="Portée">
      <button data-scope="combo" aria-pressed="${ui.scope === 'combo'}">Avec la sélection</button>
      <button data-scope="mod" aria-pressed="${ui.scope === 'mod'}">Toutes ses relations</button></span>`;
  let body;
  if (ui.scope === 'combo') {
    const partners = profile.selection.filter((x) => x !== id);
    const statuses = partners.map((p) => E.pairStatus(idx, id, p));
    const documented = statuses.filter((s) => s.documented).sort((a, b) => E.TECH[b.tech].severity - E.TECH[a.tech].severity);
    const undocumented = statuses.filter((s) => !s.documented);
    const items = documented.flatMap((s) => s.rels.map((r) => relItem(r, id)));
    if (undocumented.length) items.push(`<li><div class="pair">Sans association documentée</div><div class="rel">${esc(undocumented.map((s) => nm(s.b)).join(', '))}</div>
      <div class="tech">Technique : ${tag('inconnu — à vérifier', 'warn')} · « aucun conflit connu » ne veut pas dire compatible.</div></li>`);
    const g = E.groupReserve(idx, [id, ...partners]);
    if (g && g.status !== 'tested_compatible') items.push(`<li><div class="pair">Ensemble de ${partners.length + 1} mods</div><div class="tech">${tag('non certifié', 'warn')} Aucune preuve portant sur l'ensemble.</div></li>`);
    body = `<div class="legend" style="margin-bottom:6px">Référence : sélection actuelle${inSel ? '' : ', si ce mod était ajouté'}.</div><ul class="assoc">${items.join('') || '<li class="empty">Aucun autre mod dans la sélection.</li>'}</ul>`;
  } else {
    const rels = idx.relsByMod.get(id) ?? [];
    body = rels.length ? `<ul class="assoc">${rels.map((r) => relItem(r, id)).join('')}</ul>` : '<div class="empty">Aucune relation documentée. Technique : inconnue.</div>';
  }
  return `<div class="sheet-top">
      <div>${d ? `<span class="choice ${DECISION_TONE[d.decision]}">${DECISION_LABEL[d.decision]}</span>${FIT_LABEL[d.fit] ? ` <b class="fit ${d.fit}">${FIT_LABEL[d.fit]}</b>` : ''} <span class="sheet-why">${esc(d.text)}</span>` : ''}</div>
      <div class="sheet-meta">${esc(m.role)} · version ${esc(m.release.version)} · ${vs} · ${esc(requiresText(m))}${m.note ? ` · ${esc(m.note)}` : ''}</div>
      ${m.visual ? `<div class="study">${icon('monitor')}<span><b>Impact visuel ${m.visual.impact}/10</b> — ${esc(m.visual.improves)} · FPS ${esc(m.visual.fps)} · VRAM ${esc(vramOf(m.id) ?? m.visual.vram)} <span class="fict">(estimations)</span></span></div>` : ''}
      ${m.study ? `<div class="study">${icon('star')}<span><b>Votre étude</b> · innovation ${studyTag(m)} — ${esc(m.study.value)}</span></div>` : ''}
      <ul class="capl">${caps}</ul>
      <div class="row-actions">
        <button class="btn small" data-toggle-sheet="${id}" ${pinned ? 'disabled' : ''}>${inSel ? 'Retirer de la sélection' : 'Proposer'}</button>
        <button class="btn small" data-pin="${id}">${pinned ? 'Désépingler' : 'Épingler'}</button>
        <button class="btn small" data-exclude="${id}" ${pinned ? 'disabled' : ''}>${excluded ? 'Réintégrer' : 'Exclure'}</button>
        ${m.nexus_id ? `<a class="btn small" href="https://www.nexusmods.com/cyberpunk2077/mods/${m.nexus_id}" target="_blank" rel="noopener noreferrer">Page Nexus ↗</a>` : tag('mod d\'exemple, sans page', 'warn')}
      </div></div>
    <h3 class="sub">Associations ${scope}</h3>${body}`;
}

function openSheet(id) {
  ui.sheet = id;
  ui.selectedMod = idx.mods.get(id)?.domains.includes(ui.domain) ? id : ui.selectedMod;
  openModal(nm(id), sheetHtml(id));
}

// ------------------------------------------------------------ pied de fenêtre

function profileFacts() {
  const cmp = E.compare(idx, profile.installed, profile.selection, []);
  const plan = E.preparePlan(idx, profile);
  const pairs = E.pairsOf(idx, profile.selection);
  const unknown = pairs.filter((p) => p.tech === 'unknown' || p.tech === 'suspected_conflict').length;
  return { adds: cmp.added.length, removes: cmp.removed.length, blocking: plan.blocking.length, unknown, plan };
}

function statusbar() {
  if (ui.tab === 'modules' && isModes(ui.domain)) return gfxStatus();
  const f = profileFacts();
  const s = (n, one, many) => `${n} ${n > 1 ? many : one}`;
  return `<div class="facts">
      <span><b>${profile.selection.length}</b> mods choisis</span>
      ${f.adds ? `<span><b>${f.adds}</b> à installer</span>` : ''}
      ${f.removes ? `<span class="warn"><b>${f.removes}</b> à retirer</span>` : ''}
      ${f.blocking ? `<button class="sb-bad" data-plan>${icon('x')}<b>${f.blocking}</b> ${f.blocking > 1 ? 'problèmes' : 'problème'} à corriger</button>` : `<span class="sb-ok">${icon('check')}aucun conflit bloquant</span>`}
      <span class="faint" title="« Aucun conflit connu » ne veut pas dire compatible : ${f.unknown} paires de mods sans relation documentée.">compatibilité d'ensemble non vérifiée</span>
    </div>
    <div class="buttons"><button class="btn primary" data-plan>${icon('play')}Installer la sélection (${profile.selection.length})</button></div>`;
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

const loadWord = (x) => (x < 1 ? 'faible' : x < 2.5 ? 'moyen' : 'élevé');
const loadLabel = (lo, hi) => (loadWord(lo) === loadWord(hi) ? loadWord(lo) : `${loadWord(lo)} à ${loadWord(hi)}`);

function costOf(ids) {
  const mods = ids.map((id) => idx.mods.get(id));
  const known = mods.reduce((a, m) => a + (m.tech_cost ?? 0), 0);
  const unk = mods.filter((m) => m.tech_cost === null || m.tech_cost === undefined).length;
  return { low: known, high: known + 0.5 * unk, unknown: unk, maint: mods.reduce((a, m) => a + (m.maintenance ?? 0), 0) };
}

function compareView(labelA, A, labelB, B) {
  const cmp = E.compare(idx, A, B);
  const capsShown = cmp.rows.filter((r) => !idx.caps.get(r.cap).anchor_only);
  const changed = capsShown.filter((r) => r.direction !== 'same');
  const same = capsShown.filter((r) => r.direction === 'same');
  const lv = (x) => (x.level === null ? `non évalué (${E.levelLabel(x.low)}–${E.levelLabel(x.high)})` : E.levelLabel(x.level));
  const dirTag = { up: tag('gain', 'ok'), down: tag('perte', 'warn'), unknown: tag('incertain', 'warn') };
  const ca = costOf(A), cb = costOf(B);
  const ua = E.pairsOf(idx, A).filter((p) => p.tech !== 'tested_compatible' && p.tech !== 'author_declared_compatible').length;
  const ub = E.pairsOf(idx, B).filter((p) => p.tech !== 'tested_compatible' && p.tech !== 'author_declared_compatible').length;
  const replaced = cmp.removed.flatMap((r) => (idx.relsByMod.get(r) ?? []).filter((x) => x.kind === 'replaces' && x.direction !== r && B.includes(x.direction)).map((x) => `${nm(x.direction)} remplace ${nm(r)}`));
  return `<div class="cols2">
      <div><h3 style="margin:0 0 4px;font-size:12px;color:var(--muted)">${esc(labelA)}</h3><div>${esc(names(A)) || '<span class="empty">aucun mod</span>'}</div></div>
      <div><h3 style="margin:0 0 4px;font-size:12px;color:var(--muted)">${esc(labelB)}</h3><div>${esc(names(B)) || '<span class="empty">aucun mod</span>'}</div></div>
    </div>
    <dl class="kv" style="margin-top:12px">
      <dt>Ajoute</dt><dd>${esc(names(cmp.added)) || '—'}</dd>
      <dt>Retire</dt><dd>${esc(names(cmp.removed)) || '—'}</dd>
      <dt>Remplace</dt><dd>${esc(replaced.join(' ; ')) || '—'}</dd>
      <dt>Coût technique</dt><dd>${esc(range(ca.low, ca.high, dec2))} → ${esc(range(cb.low, cb.high, dec2))}${cb.unknown ? ` (${cb.unknown} coût${cb.unknown > 1 ? 's' : ''} inconnu${cb.unknown > 1 ? 's' : ''})` : ''} · maintenance ${dec2(ca.maint)} → ${dec2(cb.maint)}</dd>
      <dt>Paires sans preuve</dt><dd>${ua} → ${ub}</dd>
    </dl>
    <table class="t"><thead><tr><th>Mécanique</th><th>Domaine</th><th>${esc(labelA)}</th><th>${esc(labelB)}</th><th>Évolution</th></tr></thead><tbody>
      ${changed.map((r) => `<tr><td>${esc(E.capLabel(idx, r.cap))}</td><td>${esc(idx.domains.get(idx.caps.get(r.cap).domain)?.label ?? '')}</td><td>${esc(lv(r.before))}</td><td>${esc(lv(r.after))}</td><td>${dirTag[r.direction]}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Aucune mécanique modifiée.</td></tr>'}
    </tbody></table>
    <details style="margin-top:8px"><summary>Inchangées : ${same.length} mécaniques (dont la campagne principale)</summary>
      <div style="color:var(--muted);margin-top:4px">${esc(same.map((r) => E.capLabel(idx, r.cap)).join(', '))}, Campagne principale.</div></details>`;
}

// Installer = ce que l'utilisateur a choisi, et c'est tout. Le prototype web n'écrit rien dans le jeu :
// la liste est affichée, exportable, et peut être marquée comme installée (simulation).
function openPlan() {
  const plan = E.preparePlan(idx, profile);
  const toInstall = plan.actions.filter((a) => a.type !== 'retirer');
  const toRemove = plan.actions.filter((a) => a.type === 'retirer');
  const blk = selectionBlockers();
  const mark = (a) => (blk.has(a.mod) ? icon('x', 'bad') : icon('check', 'ok'));
  const bad = (a) => (blk.has(a.mod) ? ` ${tag(blk.get(a.mod).kind === 'conflit' ? 'conflit' : `incompatible ${plan.build}`, 'bad')}` : '') + (a.mod.startsWith('demo:') ? ` ${tag('exemple fictif', 'muted')}` : '');
  const body = `<p class="lead">Prototype web : rien n'est téléchargé ni écrit dans le jeu. Voici ce qui serait installé.</p>
    ${plan.blocking.length ? `<div class="notice bad"><b>À corriger avant d'installer :</b><ul style="margin:4px 0 0;padding-left:18px">${plan.blocking.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
    <h3 class="sub">Mods (${toInstall.length})</h3>
    <ul class="inst">${toInstall.map((a) => `<li>${mark(a)}<span>${esc(a.name)}</span>${E.variantOf(idx, a.mod, profile.variants) ? ` ${tag(E.variantOf(idx, a.mod, profile.variants).name, 'plain')}` : ''}${bad(a)}</li>`).join('') || '<li class="empty">Aucun mod choisi.</li>'}</ul>
    ${toRemove.length ? `<h3 class="sub">Retirés (${toRemove.length})</h3><ul class="inst">${toRemove.map((a) => `<li>${icon('minus')}<span>${esc(a.name)}</span></li>`).join('')}</ul>` : ''}
    ${plan.frameworks.length ? `<h3 class="sub">Installés avec (dépendances)</h3><p class="deps">${plan.frameworks.map((f) => esc(f.label)).join(' · ')}</p>` : ''}`;
  const foot = `<button class="btn" data-export-plan>Exporter la liste</button>
    <button class="btn primary" data-commit-profile ${plan.blocking.length ? 'disabled title="Corrigez d\'abord les points bloquants"' : ''}>Marquer comme installé</button>`;
  openModal('Installer la sélection', body, foot);
}

// ------------------------------------------------------------ autres onglets

function viewProfil() {
  const list = (ids, action, label) => ids.length ? `<ul class="list-plain">${ids.map((id) => `<li>${esc(nm(id))}${action ? ` <button class="btn small" data-${action}="${id}">${label}</button>` : ''}</li>`).join('')}</ul>` : '<div class="empty">Aucun.</div>';
  return `<div class="page">
    <h1>Profil</h1>
    <p class="lead">Le profil conserve vos intentions, mods épinglés, exclusions, votre sélection et l'historique de vos décisions. Il est stocké dans ce navigateur. Exportez-le pour le garder ailleurs.</p>
    <div class="grid2">
      <div>
        <h3>Identité</h3>
        <label>Nom <input type="text" id="profile-name" value="${esc(profile.name)}" maxlength="60"></label>
        <p class="lead" style="margin-top:8px">Version du jeu cible : <b>${esc(profile.build)}</b> (modifiable en haut à droite). La détection réelle de l'installation n'existe pas dans cette version web.</p>
        <h3>Profil actuel (déclaré installé)</h3>${list(profile.installed)}
        <h3>Épinglés</h3>${list(profile.pinned, 'pin', 'Désépingler')}
        <h3>Exclus</h3>${list(profile.excluded, 'exclude', 'Réintégrer')}
      </div>
      <div>
        <h3>Presets</h3>
        ${presets().map((pr) => `<div class="notice info"><b style="color:var(--text)">${esc(pr.name)}</b> ${activePreset()?.id === pr.id ? tag('actif', 'ok') : ''} — ${esc(pr.description ?? '')} Le preset fixe la liste des mods disponibles ; le moteur choisit automatiquement les combos parmi eux.
          <div style="margin-top:4px">${esc(names(pr.mods))}</div>
          <div class="row-actions"><button class="btn small" data-preset="${esc(pr.id)}">Appliquer ${esc(pr.name)}</button></div></div>`).join('') || '<div class="empty">Aucun preset.</div>'}
        <h3>Sauvegarde</h3>
        <div class="row-actions">
          <button class="btn" data-export-profile>Exporter le profil (JSON)</button>
          <label class="btn">Importer… <input type="file" id="import-file" accept="application/json,.json" hidden></label>
          <button class="btn" data-reset>Réinitialiser la démo</button>
        </div>
        <h3>Journal des décisions</h3>
        ${profile.journal.length ? `<table class="t"><thead><tr><th>Date</th><th>Type</th><th>Décision</th></tr></thead><tbody>${profile.journal.slice(0, 60).map((j) => `<tr><td class="num">${esc(fmtDate(j.date))}</td><td>${esc(j.type)}</td><td>${esc(j.text)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Vide.</div>'}
      </div>
    </div></div>`;
}

function domainChips() {
  return `<div class="row-actions">${intentDomains().filter((d) => recs[d.id]).map((d) => `<button class="btn small ${d.id === ui.domain ? 'primary' : ''}" data-domain="${d.id}">${esc(d.module)}</button>`).join('')}</div>`;
}

function viewCombos() {
  if (!recs[ui.domain]) ui.domain = intentDomains()[0].id;
  const rec = recs[ui.domain];
  const excl = [...rec.excluded].map(([id, x]) => `${nm(id)} (${x.text})`);
  const status = (e) => (e === rec.main ? tag('retenu', 'ok') : rec.alternatives.includes(e) ? tag('alternative', 'warn') : tag('non dominé', 'plain'));
  return `<div class="page">
    <h1>Combinaisons — ${esc(idx.domains.get(ui.domain).module)}</h1>
    ${domainChips()}
    <p class="lead">${rec.evaluated} combinaisons évaluées par recherche ${rec.optimal ? 'exhaustive (optimum garanti sur ce catalogue)' : 'bornée (optimum non garanti)'}. ${rec.skippedConflicts.length} écartées pour conflit confirmé. Seules les combinaisons <b>non dominées</b> (frontière de Pareto) sont listées : aucune autre ne fait mieux sur tous les axes à la fois.${excl.length ? ` Hors course : ${esc(excl.join(' ; '))}.` : ''}</p>
    <table class="t"><thead><tr><th>Combo</th><th>Mods</th><th title="Couverture de l'objectif">C</th><th title="Profondeur / exposition">D</th><th title="Solidité des preuves">E</th><th title="Redondance résiduelle">R</th><th title="Maintenance">M</th><th title="Coût technique">P</th><th>Note démo</th><th>Statut</th><th></th></tr></thead><tbody>
    ${rec.front.map((e, i) => `<tr class="${e === rec.main ? 'main' : ''}"><td>${esc(names(e.mods) || 'aucun mod (vanilla)')}</td><td class="num">${e.mods.length}</td>
      <td class="num">${esc(range(e.C.low, e.C.high, dec2))}</td><td class="num">${esc(range(e.D.low, e.D.high, dec2))}</td><td class="num">${dec2(e.E)}</td><td class="num">${dec2(e.R)}</td><td class="num">${dec2(e.M)}</td><td class="num">${esc(range(e.P.low, e.P.high, dec2))}</td>
      <td class="num">${esc(E.fmtScore(e.score))}</td><td>${status(e)}</td>
      <td><button class="btn small" data-apply-front="${i}">Appliquer</button></td></tr>`).join('')}
    </tbody></table>
    <p class="legend">Note = 100 × (0,65·C + 0,20·D + 0,15·E − 0,15·R − 0,10·M − 0,10·P), bornée. Coefficients non calibrés. Valeurs en fourchette quand une donnée est inconnue. Données de démonstration fictives.</p>
  </div>`;
}

function viewImpact() {
  const groups = idx.cat.domains.map((d) => ({ title: d.label, caps: idx.cat.capabilities.filter((c) => c.domain === d.id).map((c) => c.id), prefix: 'g:' }));
  groups.forEach((g) => { g.hideSame = true; });
  groups.push({ title: '', caps: ['story.main'] });
  const ca = costOf([]), cb = costOf(profile.selection);
  return `<div class="page" data-scroll="impact">
    <div class="mhead">${icon(TAB_ICON.impact, 'big')}<div><h1>Vue d'ensemble</h1><p>Ce que le jeu devient avec la sélection complète, toutes mécaniques confondues.</p></div></div>
    <section class="card"><header class="card-h"><h2>Impact global <span>(vanilla → avec la sélection)</span></h2></header>
    <div class="grid2 pad"><div class="delta">${deltaBlock(groups)}</div>
    <div>
      <h3 style="margin-top:0">Charge technique</h3>
      <dl class="kv big"><dt>Mods</dt><dd><b>${profile.selection.length}</b></dd>
      <dt>Dépendances</dt><dd><b>${E.preparePlan(idx, profile).frameworks.length}</b> frameworks</dd>
      <dt>Poids estimé</dt><dd><b>${esc(loadLabel(cb.low, cb.high))}</b>${cb.unknown ? ` <span class="faint">· ${cb.unknown} mod${cb.unknown > 1 ? 's' : ''} non renseigné${cb.unknown > 1 ? 's' : ''}</span>` : ''}</dd>
      <dt>Entretien</dt><dd><b>${esc(loadLabel(cb.maint, cb.maint))}</b> <span class="faint">· mises à jour à suivre</span></dd></dl>
      <div class="notice info">Estimation de démonstration, pas une mesure de FPS ni de mémoire.</div>
    </div></div></section></div>`;
}

function viewEvolution() {
  const snap = profile.snapshots[0];
  let body;
  if (!snap) {
    body = `<div class="notice info">Aucun snapshot. Pour en créer un : <b>Installer la sélection</b>, puis <b>Marquer comme installé</b>. Au retour, cet écran ne montrera que les changements utiles à ce profil.</div>`;
  } else {
    const sameCatalog = snap.catalog_version === idx.cat.catalog_version;
    const changes = intentDomains().map((d) => {
      const rec = recs[d.id];
      const was = snap.mods.filter((id) => moduleIds(d.id).includes(id));
      if (!rec?.main || sameSet(was, rec.main.mods)) return null;
      const cmp = E.compare(idx, snap.mods, uniq([...snap.mods.filter((x) => !moduleIds(d.id).includes(x)), ...rec.main.mods]), d.intent.caps.map((c) => c.cap));
      const g = cmp.gains.map((r) => E.capLabel(idx, r.cap).toLowerCase());
      const l = cmp.losses.map((r) => E.capLabel(idx, r.cap).toLowerCase());
      return `<li><div class="pair">${esc(d.module)} — changement possible</div>
        <div class="rel">${esc(names(was) || 'aucun mod')} → ${esc(names(rec.main.mods))}</div>
        <div class="tech">${g.length ? `gagne : ${esc(g.join(', '))}` : ''}${g.length && l.length ? ' ; ' : ''}${l.length ? `perd : ${esc(l.join(', '))}` : ''}${!g.length && !l.length ? 'même couverture, autre compromis' : ''}</div>
        <div class="row-actions"><button class="btn small" data-evo-compare="${d.id}">Comparer</button></div></li>`;
    }).filter(Boolean);
    body = `<dl class="kv"><dt>Dernier snapshot</dt><dd>${esc(fmtDate(snap.date))} · jeu ${esc(snap.build)} · ${snap.mods.length} mods</dd>
        <dt>Catalogue</dt><dd>${esc(snap.catalog_version)} ${sameCatalog ? tag('identique', 'plain') : tag('modifié depuis', 'warn')}</dd>
        <dt>Moteur</dt><dd>${esc(snap.engine_version)}</dd></dl>
      ${sameCatalog ? '<div class="notice info">Catalogue inchangé depuis le snapshot : aucune nouvelle sortie à analyser.</div>' : ''}
      <h3>Changements pertinents pour ce profil</h3>
      ${changes.length ? `<ul class="assoc">${changes.join('')}</ul>` : '<div class="empty">Aucun : les combos retenus correspondent au snapshot. Les mods épinglés restent en place.</div>'}
      <p class="legend">Rien n'est remplacé sans validation. Les changements proviennent de la version du jeu, de vos préférences ou du catalogue.</p>
      <h3>Snapshots</h3><table class="t"><thead><tr><th>Date</th><th>Jeu</th><th>Mods</th><th>Catalogue</th></tr></thead><tbody>
      ${profile.snapshots.map((s) => `<tr><td class="num">${esc(fmtDate(s.date))}</td><td>${esc(s.build)}</td><td>${esc(names(s.mods))}</td><td>${esc(s.catalog_version)}</td></tr>`).join('')}</tbody></table>`;
  }
  return `<div class="page"><h1>Évolution</h1><p class="lead">Retour après plusieurs mois : seulement ce qui change pour votre profil, sans relire le catalogue.</p>${body}</div>`;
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
    journal('sélection', `${t.checked ? 'Proposé' : 'Retiré de la proposition'} : ${nm(id)}.`);
    ui.selectedMod = id;
    return update();
  }
  if (ds.tab) { ui.tab = ds.tab; save(); return render(); }
  if (ds.mode) { applyMode(ds.mode); return update(); }
  if (ds.setVariant) { profile.variants[ds.setVariant] = ds.value; journal('graphismes', `${nm(ds.setVariant)} : variante ${ds.value}.`); return update(); }
  if (ds.navDomain) { ui.tab = 'modules'; ui.domain = ds.navDomain; save(); return render(); }
  if (ds.domain) { ui.domain = ds.domain; save(); return render(); }
  if (ds.scope) { ui.scope = ds.scope; save(); return render(); }
  if (ds.sheet) return openSheet(ds.sheet);
  if (ds.toggleSheet) {
    const id = ds.toggleSheet, on = !profile.selection.includes(id);
    profile.selection = on ? uniq([...profile.selection, id]) : profile.selection.filter((x) => x !== id);
    journal('sélection', `${on ? 'Proposé' : 'Retiré de la proposition'} : ${nm(id)}.`);
    return update();
  }
  if (ds.select !== undefined && !e.target.closest('input')) { ui.selectedMod = ds.select; return render(); }
  if ('scoreDetail' in ds) { ui.sheet = null; return openModal('Détail de la note — ' + idx.domains.get(ui.domain).module, scoreDetailHtml(recs[ui.domain].main)); }
  if ('alternatives' in ds) { ui.sheet = null; return openModal('Alternatives — ' + idx.domains.get(ui.domain).module, alternativesHtml(recs[ui.domain])); }
  if (ds.pin) {
    const id = ds.pin;
    if (profile.pinned.includes(id)) { profile.pinned = profile.pinned.filter((x) => x !== id); journal('épinglage', `Désépinglé : ${nm(id)}.`); }
    else { profile.pinned.push(id); profile.excluded = profile.excluded.filter((x) => x !== id); profile.selection = uniq([...profile.selection, id]); journal('épinglage', `Épinglé : ${nm(id)}.`); }
    return update();
  }
  if (ds.exclude) {
    const id = ds.exclude;
    if (profile.excluded.includes(id)) { profile.excluded = profile.excluded.filter((x) => x !== id); journal('exclusion', `Réintégré : ${nm(id)}.`); }
    else { profile.excluded.push(id); profile.selection = profile.selection.filter((x) => x !== id); journal('exclusion', `Exclu : ${nm(id)}.`); }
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
  if (ds.compareAlt !== undefined) {
    const rec = recs[ui.domain], a = rec.alternatives[+ds.compareAlt];
    return openModal('Comparer : combo retenu / alternative', compareView('Combo retenu', uniq([...rec.fixed, ...rec.main.mods]), 'Alternative', uniq([...rec.fixed, ...a.mods])),
      `<button class="btn primary" data-apply="${ds.compareAlt}" data-close-after>Appliquer l'alternative</button>`);
  }
  if ('compareSel' in ds) {
    const rec = recs[ui.domain];
    return openModal('Comparer : combo retenu / ma sélection', compareView('Combo retenu', uniq([...rec.fixed, ...rec.main.mods]), 'Ma sélection', profile.selection));
  }
  if (ds.evoCompare) {
    const d = ds.evoCompare, snap = profile.snapshots[0], rec = recs[d];
    const after = uniq([...snap.mods.filter((x) => !moduleIds(d).includes(x)), ...rec.main.mods]);
    return openModal(`Évolution — ${idx.domains.get(d).module}`, compareView('Snapshot', snap.mods, 'Combo retenu aujourd\'hui', after),
      `<button class="btn primary" data-evo-apply="${d}">Appliquer à la sélection</button>`);
  }
  if (ds.evoApply) { applyCombo(ds.evoApply, recs[ds.evoApply].main.mods); $('#modal').close(); return update(); }
  if (ds.preset) { applyPreset(ds.preset); return update(); }
  if ('plan' in ds) return openPlan();
  if ('exportPlan' in ds) return download(`mem-plan-${profile.build}.json`, { ...E.preparePlan(idx, profile), variants: profile.variants });
  if ('commitProfile' in ds) {
    const before = [...profile.installed];
    profile.installed = [...profile.selection];
    profile.snapshots.unshift({ date: now(), build: profile.build, mods: [...profile.selection], pinned: [...profile.pinned], catalog_version: idx.cat.catalog_version, engine_version: E.ENGINE_VERSION });
    const cmp = E.compare(idx, before, profile.installed, []);
    journal('installation', `Marqué comme installé (simulation, aucun fichier modifié) : +${cmp.added.length} / −${cmp.removed.length}. Snapshot créé.`);
    $('#modal').close();
    return update();
  }
  if ('exportProfile' in ds) return download(`mem-profil-${profile.name.replace(/\W+/g, '-')}.json`, { ...profile, exported_at: now(), catalog_version: idx.cat.catalog_version });
  if ('reset' in ds) {
    if (!confirm('Réinitialiser le profil de démonstration ? Le journal et les snapshots seront perdus.')) return;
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

function onChange(e) {
  if (e.target.id === 'preset-select') {
    applyPreset(e.target.value);
    return update();
  }
  if (e.target.dataset.variant) {
    profile.variants[e.target.dataset.variant] = e.target.value;
    journal('graphismes', `${nm(e.target.dataset.variant)} : variante ${e.target.value}.`);
    return update();
  }
  if (e.target.id === 'gpu-select') { profile.gpu = e.target.value; return update(); }
  if (e.target.id === 'build-select') {
    profile.build = e.target.value;
    journal('version', `Version du jeu cible : ${profile.build}.`);
    return update();
  }
  if (e.target.id === 'profile-name') { profile.name = e.target.value.trim().slice(0, 60) || 'Profil'; journal('profil', `Renommé : ${profile.name}.`); return update(); }
  if (e.target.id === 'import-file') {
    const f = e.target.files[0];
    if (!f) return;
    f.text().then((txt) => {
      let p = null;
      try { p = sanitizeProfile(JSON.parse(txt)); } catch { p = null; }
      if (!p) { alert('Fichier de profil non reconnu (schéma attendu : ' + PROFILE_SCHEMA + ').'); return; }
      profile = p;
      journal('import', `Profil importé depuis ${f.name}.`);
      update();
    });
  }
}

// ------------------------------------------------------------ démarrage

async function boot() {
  let cat;
  try {
    const res = await fetch('data/catalog.demo.json', { cache: 'no-cache' });
    cat = await res.json();
    idx = E.indexCatalog(cat);
  } catch (err) {
    $('#view').innerHTML = `<div class="page"><div class="notice bad">Catalogue illisible : ${esc(err.message)}</div></div>`;
    return;
  }
  $('#demo-flag').hidden = !idx.fixture;
  $('#build-select').innerHTML = cat.game.builds.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('');
  const savedUi = load(UISTORE);
  if (savedUi) ui = { ...ui, ...savedUi };
  if (!['modules', 'impact', 'profil', 'combinaisons'].includes(ui.tab)) ui.tab = 'modules';
  if (!idx.domains.get(ui.domain) || !moduleIds(ui.domain).length) ui.domain = 'population';
  profile = sanitizeProfile(load(STORE)) ?? defaultProfile();
  $('#modal').addEventListener('close', () => { ui.sheet = null; });
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  document.addEventListener('change', onChange);
  update();
}

boot();
