// MEM — interface web (phase 0). Toute la logique de décision vit dans
// engine/engine.js ; ce fichier n'affiche que ce que le moteur calcule.
import * as E from '../engine/engine.js';

const STORE = 'mem.profile.v1';
const UISTORE = 'mem.ui.v1';
const PROFILE_SCHEMA = 1;
const DECISION_ORDER = ['retenu', 'alternative', 'option', 'redondant', 'remplacé', 'bloqué', 'exclu', 'non évalué'];

let idx = null;
let profile = null;
let recs = {};
let lastMs = 0;
let ui = { tab: 'modules', domain: 'population', baseline: 'current', selectedMod: null, scope: 'combo', expanded: null, scoreDetail: false };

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
function save() { store(STORE, profile); store(UISTORE, { tab: ui.tab, domain: ui.domain, baseline: ui.baseline, scope: ui.scope }); }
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
    journal: [], snapshots: [],
  };
  profile = p;
  journal('création', 'Profil créé. AI Companions déclaré installé et épinglé.');
  // Point fixe : chaque module dépend du reste du profil ; on itère jusqu'à stabilité.
  for (let pass = 0; pass < 4; pass++) {
    const before = [...profile.selection].sort().join();
    for (const d of intentDomains()) applyCombo(d.id, E.recommend(idx, profile, d.id)?.main?.mods ?? [], false);
    if ([...profile.selection].sort().join() === before) break;
  }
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
  };
}

function applyCombo(domainId, mods, log = true) {
  const mine = moduleIds(domainId);
  profile.selection = uniq([...profile.selection.filter((id) => !mine.includes(id)), ...mods, ...profile.pinned]);
  if (log) journal('sélection', `${idx.domains.get(domainId).module} : sélection = ${names(mods) || 'aucun mod'}.`);
}

// ------------------------------------------------------------ calcul

function recompute() {
  const t = performance.now();
  recs = {};
  for (const d of intentDomains()) recs[d.id] = E.recommend(idx, profile, d.id);
  lastMs = performance.now() - t;
}

function update() { recompute(); save(); render(); }

// ------------------------------------------------------------ rendu général

function render() {
  const scrolls = {};
  document.querySelectorAll('[data-scroll]').forEach((el) => { scrolls[el.dataset.scroll] = el.scrollTop; });
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === ui.tab)));
  const views = { profil: viewProfil, modules: viewModules, combinaisons: viewCombos, impact: viewImpact, evolution: viewEvolution };
  $('#view').innerHTML = views[ui.tab]();
  $('#statusbar').innerHTML = statusbar();
  $('#build-select').value = profile.build;
  document.querySelectorAll('[data-scroll]').forEach((el) => { if (scrolls[el.dataset.scroll]) el.scrollTop = scrolls[el.dataset.scroll]; });
}

// ------------------------------------------------------------ Delta Stats

const pos = (l) => `calc(6px + (100% - 12px) * ${l / 3})`;

function deltaRow(cap, a, b, opts = {}) {
  const c = idx.caps.get(cap);
  const key = `${opts.prefix ?? ''}${cap}`;
  const open = ui.expanded === key;
  let dir = 'same';
  if (a.level === null || b.level === null) dir = 'unknown';
  else if (b.level > a.level) dir = 'up';
  else if (b.level < a.level) dir = 'down';
  const ticks = [0, 1, 2, 3].map((l) => `<span class="tick" style="left:${pos(l)}"></span>`).join('');
  let segs = '';
  const aL = a.level ?? a.low, bL = b.level ?? b.low;
  if (dir === 'up') segs = `<span class="seg-up" style="left:${pos(aL)};width:calc((100% - 12px) * ${(bL - aL) / 3})"></span>`;
  if (dir === 'down') segs = `<span class="seg-down" style="left:${pos(bL)};width:calc((100% - 12px) * ${(aL - bL) / 3})"></span>`;
  if (b.level === null) segs += `<span class="seg-unk" style="left:${pos(b.low)};width:calc((100% - 12px) * ${(b.high - b.low) / 3})"></span>`;
  const dots = (dir === 'same' ? '' : `<span class="dot before" style="left:${pos(aL)}"></span>`) + `<span class="dot after ${dir}" style="left:${pos(bL)}"></span>`;
  const lv = (x) => (x.level === null ? `non évalué (${E.levelLabel(x.low)} à ${E.levelLabel(x.high)})` : E.levelLabel(x.level));
  const text = {
    same: `<b>${esc(lv(b))}</b> · inchangé`,
    up: `${esc(lv(a))} → <b>${esc(lv(b))}</b> <span class="up">▲ gain</span>`,
    down: `${esc(lv(a))} → <b>${esc(lv(b))}</b> <span class="down">▼ régression</span>`,
    unknown: `${esc(lv(a))} → <b class="unk">${esc(lv(b))}</b>`,
  }[dir];
  const title = provenanceTitle(b);
  return `<button class="drow" data-expand="${esc(key)}" aria-expanded="${open}" title="${esc(title)}">
      <span class="cap">${esc(c.label)}${opts.note ? `<small>${esc(opts.note)}</small>` : ''}</span>
      <span class="track" aria-hidden="true">${ticks}${segs}${dots}</span>
      <span class="dtext">${text}</span>
    </button>${open ? provenance(cap, a, b) : ''}`;
}

function provenanceTitle(l) {
  if (!l.contributors.length) return 'Niveau vanilla, aucun mod';
  return 'Provenance : ' + l.contributors.map((c) => (c.mod ? nm(c.mod) : names(c.pair))).join(', ');
}

function contribLine(l, c) {
  const who = c.mod ? nm(c.mod) : `${names(c.pair)} (synergie documentée)`;
  const isWinner = l.winners.includes(c);
  const role = c.level === null ? 'niveau non évalué' : isWinner ? (l.winners.length > 1 ? 'niveau retenu, à égalité' : 'niveau retenu') : 'recoupement, niveau inférieur : non additionné';
  const exp = c.exposure ? ` · exposition ${E.EXPOSURE_LABELS[c.exposure]}` : '';
  return `<li><b>${esc(who)}</b> — ${esc(E.levelLabel(c.level))} (${esc(c.op)})${esc(exp)} — ${esc(role)}</li>`;
}

function provenance(cap, a, b) {
  const c = idx.caps.get(cap);
  const after = b.contributors.length ? `<ul>${b.contributors.map((x) => contribLine(b, x)).join('')}</ul>` : '<div>Niveau vanilla : aucun mod sélectionné n\'agit sur cette mécanique.</div>';
  const grid = c.anchor_only ? '' : `<div class="legend">Grille : ${c.anchors.map((t, i) => `${i} ${esc(t)}`).join(' · ')} (ordinale, pas une mesure).</div>`;
  const comp = b.unknownComposition ? '<div class="unk">Composition inconnue : un mod ajoute, un autre retire.</div>' : '';
  return `<div class="prov">${after}${comp}${grid}</div>`;
}

function deltaBlock(groups) {
  const baseSet = ui.baseline === 'vanilla' ? [] : profile.installed;
  const LA = E.effectiveLevels(idx, baseSet);
  const LB = E.effectiveLevels(idx, profile.selection);
  return groups.filter((g) => g.caps.length).map((g) =>
    (g.title ? `<div class="dsep">${esc(g.title)}</div>` : '') +
    g.caps.map((cap) => deltaRow(cap, LA.get(cap), LB.get(cap), { note: g.note?.(cap), prefix: g.prefix })).join('')
  ).join('');
}

function baselineToggle() {
  return `<span class="seg" role="group" aria-label="Référence de comparaison">
    <button data-baseline="current" aria-pressed="${ui.baseline === 'current'}" title="Avant = profil actuel (mods déclarés installés)">Profil actuel</button>
    <button data-baseline="vanilla" aria-pressed="${ui.baseline === 'vanilla'}" title="Avant = jeu sans mod">Vanilla</button>
  </span>`;
}

function moduleDeltaGroups(domainId) {
  const dom = idx.domains.get(domainId);
  const intentCaps = dom.intent ? dom.intent.caps.map((c) => c.cap) : [];
  const domainCaps = idx.cat.capabilities.filter((c) => c.domain === domainId && !intentCaps.includes(c.id)).map((c) => c.id);
  // Mécaniques hors domaine touchées par les mods de ce module et modifiées.
  const baseSet = ui.baseline === 'vanilla' ? [] : profile.installed;
  const LA = E.effectiveLevels(idx, baseSet), LB = E.effectiveLevels(idx, profile.selection);
  const touched = uniq(moduleIds(domainId).flatMap((m) => idx.mods.get(m).claims.map((c) => c.cap)));
  // N'afficher que ce que les mods SÉLECTIONNÉS de ce module modifient eux-mêmes.
  const mineSel = moduleIds(domainId).filter((m) => profile.selection.includes(m));
  const outside = touched.filter((c) => !intentCaps.includes(c) && !domainCaps.includes(c) &&
    (LA.get(c).low !== LB.get(c).low || LA.get(c).high !== LB.get(c).high) &&
    LB.get(c).contributors.some((x) => mineSel.includes(x.mod)));
  return [
    { title: dom.intent ? '' : 'Mécaniques du domaine', caps: intentCaps.length ? intentCaps : domainCaps },
    { title: 'Autres mécaniques du domaine', caps: intentCaps.length ? domainCaps : [] },
    { title: 'Hors objectif — visible, ne gonfle pas la note', caps: outside, note: (c) => idx.domains.get(idx.caps.get(c).domain)?.label ?? '' },
    { title: 'Référence', caps: ['story.main'] },
  ];
}

// ------------------------------------------------------------ écran Modules

function domainState(d) {
  if (!d.intent) return `<span class="dstate">non évalué</span>`;
  const sel = profile.selection.filter((id) => moduleIds(d.id).includes(id));
  const rec = recs[d.id];
  const todo = rec?.main && !sameSet(sel, rec.main.mods);
  if (todo) return `<span class="dstate todo" title="Votre sélection diffère du combo retenu">● à décider</span>`;
  return sel.length ? `<span class="dstate on">● actif</span>` : `<span class="dstate">inactif</span>`;
}

function viewModules() {
  const dom = idx.domains.get(ui.domain);
  const rec = recs[ui.domain];
  const left = `<nav class="domains" aria-label="Domaines d'expérience" data-scroll="domains">${idx.cat.domains.map((d) =>
    `<button data-domain="${d.id}" aria-current="${d.id === ui.domain}" class="${d.intent ? '' : 'none'}"><span class="dlabel">${esc(d.label)}</span>${domainState(d)}</button>`).join('')}</nav>`;

  const center = `<section class="col split">
    <div class="pane" data-scroll="delta">
      <h2 class="ph">Delta Stats<span class="sp"></span>${baselineToggle()}</h2>
      <div class="module-title">${esc(dom.module ?? dom.label)}</div>
      <p class="intent">${dom.intent ? `Objectif : ${esc(dom.intent.label)}` : 'Aucune donnée pour ce domaine dans le catalogue de démonstration : non évalué.'}</p>
      <div class="delta">${deltaBlock(moduleDeltaGroups(ui.domain))}</div>
      <div class="legend">○ avant (${ui.baseline === 'vanilla' ? 'vanilla' : 'profil actuel'}) · ● après (sélection) · niveaux ordinaux absent / limité / développé / majeur · clic : provenance</div>
    </div>
    <div class="pane" data-scroll="mods">
      <h2 class="ph">Mods du module<span class="sp"></span><span class="hint" style="text-transform:none;letter-spacing:0;color:var(--faint)">cocher = proposer, rien n'est installé</span></h2>
      ${modList(rec)}
    </div>
  </section>`;

  const right = `<section class="col split">
    <div class="pane" data-scroll="combo">${comboPanel(rec)}</div>
    <div class="pane" data-scroll="assoc">${inspector()}</div>
  </section>`;
  return `<div class="modules">${left}${center}${right}</div>`;
}

function modList(rec) {
  const ids = moduleIds(ui.domain);
  if (!ids.length) return '<div class="empty">Aucun mod de ce domaine dans le catalogue de démonstration.</div>';
  if (!ui.selectedMod || !ids.includes(ui.selectedMod)) ui.selectedMod = ids[0];
  const decision = (id) => rec?.decisions.get(id) ?? { decision: 'non évalué', tone: 'warn', text: 'domaine sans objectif défini' };
  const sorted = [...ids].sort((a, b) => DECISION_ORDER.indexOf(decision(a).decision) - DECISION_ORDER.indexOf(decision(b).decision));
  return `<div class="modlist" role="listbox" aria-label="Mods du module">${sorted.map((id) => {
    const m = idx.mods.get(id);
    const d = decision(id);
    const inSel = profile.selection.includes(id), inst = profile.installed.includes(id), pinned = profile.pinned.includes(id);
    const state = inSel && inst ? tag('installé', 'plain', 'Déclaré dans le profil actuel') : inSel ? tag('ajout proposé', 'active') : inst ? tag('retrait proposé', 'warn') : '';
    return `<div class="mrow" role="option" tabindex="0" data-select="${id}" aria-selected="${id === ui.selectedMod}">
      <input type="checkbox" data-toggle="${id}" ${inSel ? 'checked' : ''} ${pinned ? 'disabled title="Épinglé : désépinglez-le pour le retirer"' : ''} aria-label="Proposer ${esc(m.name)}">
      <div><span class="name">${esc(m.name)}</span><span class="role">${esc(m.role)}</span></div>
      <div class="flags">${pinned ? tag('épinglé', 'active') : ''}${state}${tag(d.decision, d.tone)}</div>
      <div class="why">${esc(d.text)}</div>
    </div>`;
  }).join('')}</div>`;
}

function techSummary(pairs) {
  if (!pairs.length) return { tone: 'plain', text: 'aucune association à évaluer' };
  const worst = pairs.map((p) => p.tech).sort((a, b) => E.TECH[b].severity - E.TECH[a].severity)[0];
  const undocumented = pairs.filter((p) => p.tech === 'unknown').length;
  return { tone: E.TECH[worst].tone, text: E.TECH[worst].label + (undocumented ? ` · ${undocumented} paire${undocumented > 1 ? 's' : ''} sans preuve` : '') };
}

function comboPanel(rec) {
  if (!rec) return `<h2 class="ph">Combo retenu</h2><div class="empty">Non évalué : aucun objectif défini pour ce domaine.</div>`;
  if (!rec.main) return `<h2 class="ph">Combo retenu</h2><div class="notice bad">Aucun combo viable : ${esc(rec.skippedConflicts[0] ? `conflit confirmé ${names([rec.skippedConflicts[0].conflict.a, rec.skippedConflicts[0].conflict.b])}` : 'contraintes impossibles')}.</div>`;
  const m = rec.main;
  const intentSet = new Set(rec.intent.caps.map((c) => c.cap));
  const roles = m.mods.map((id) => {
    const g = (m.unique.get(id) ?? []).filter((x) => intentSet.has(x.cap)).map((x) => E.capLabel(idx, x.cap).toLowerCase());
    return profile.pinned.includes(id) && !g.length ? `${nm(id)} : épinglé` : `${nm(id)} → ${g.join(', ') || '—'}`;
  });
  const shared = rec.intent.caps.filter((c) => m.levels.get(c.cap).contributors.filter((w) => m.mods.includes(w.mod)).length > 1).map((c) => E.capLabel(idx, c.cap).toLowerCase());
  const why = `Rôles distincts : ${roles.join(' ; ')}.${shared.length ? ` Recoupement sans double comptage sur : ${shared.join(', ')}.` : ''}`;
  const comboPairs = m.pairs.filter((p) => m.mods.includes(p.a) && m.mods.includes(p.b));
  const tech = techSummary(comboPairs);
  const withProfile = techSummary(m.pairs);
  const sel = profile.selection.filter((id) => moduleIds(ui.domain).includes(id));
  const plus = sel.filter((x) => !m.mods.includes(x)), minus = m.mods.filter((x) => !sel.includes(x));
  const diff = sameSet(sel, m.mods)
    ? `<div class="notice info">Votre sélection correspond au combo retenu.</div>`
    : `<div class="notice warn">Votre sélection diffère du combo retenu${plus.length ? ` : + ${esc(names(plus))}` : ''}${minus.length ? `${plus.length ? ',' : ' :'} − ${esc(names(minus))}` : ''}.
         <div class="row-actions"><button class="btn small" data-apply="main">Revenir au combo retenu</button><button class="btn small" data-compare-sel>Comparer avec ma sélection</button></div></div>`;
  const detail = ui.scoreDetail ? scoreDetail(m) : '';
  const alts = rec.alternatives.length ? `<h2 class="ph" style="margin-top:12px">Alternatives</h2><ul class="alts">${rec.alternatives.map((a, i) => altItem(rec, a, i)).join('')}</ul>` : '';
  return `<h2 class="ph">Combo retenu<span class="sp"></span><button class="btn small ghost" data-score-detail aria-expanded="${ui.scoreDetail}">${ui.scoreDetail ? 'Masquer la note' : 'Détail de la note'}</button></h2>
    <div class="combo-names">${esc(names(m.mods))}</div>
    <div class="combo-meta">${m.mods.length} mod${m.mods.length > 1 ? 's' : ''} · note démo ${esc(E.fmtScore(m.score))}/100 · couverture de l'objectif ${esc(range(m.C.low, m.C.high, pct))}${m.C.exact ? '' : ' (fourchette)'}</div>
    <p class="combo-why">${esc(why)}</p>
    <dl class="kv">
      <dt>Technique (combo)</dt><dd>${tag(tech.text, tech.tone)}</dd>
      <dt>Avec le profil</dt><dd>${tag(withProfile.text, withProfile.tone)}</dd>
      <dt>Preuves</dt><dd>démonstration uniquement ${tag('fictif', 'warn')}</dd>
      <dt>Charge technique</dt><dd>${esc(range(m.P.low, m.P.high, dec2))} sur 1 · maintenance ${esc(dec2(m.M))} <span style="color:var(--faint)">(métrique distincte de l'enrichissement)</span></dd>
    </dl>
    ${detail}${!rec.optimal ? '<div class="notice warn">Recherche bornée : optimum non garanti.</div>' : ''}${diff}${alts}`;
}

function scoreDetail(m) {
  const w = E.SCORE_WEIGHTS;
  const rows = [
    ['C', 'couverture de l\'objectif', range(m.C.low, m.C.high, dec2), `+${w.C}`],
    ['D', 'profondeur / exposition utile', range(m.D.low, m.D.high, dec2), `+${w.D}`],
    ['E', 'solidité des preuves', dec2(m.E), `+${w.E}`],
    ['R', 'redondance résiduelle', dec2(m.R), `−${w.R}`],
    ['M', 'charge de maintenance', dec2(m.M), `−${w.M}`],
    ['P', 'coût technique estimé', range(m.P.low, m.P.high, dec2), `−${w.P}`],
  ];
  return `<div class="score-detail notice info">Note = 100 × (somme pondérée), bornée 0–1. Coefficients proposés, <b>non calibrés</b>. Ce n'est ni un pourcentage de compatibilité ni une prédiction de stabilité. Écart ≤ ${E.DECISION_MARGIN} pts : le combo le plus court est préféré.
    <table>${rows.map((r) => `<tr><td><b>${r[0]}</b></td><td>${esc(r[1])}</td><td class="num">${esc(r[2])}</td><td class="num">${esc(r[3])}</td></tr>`).join('')}</table></div>`;
}

function altItem(rec, a, i) {
  const m = rec.main;
  const added = a.mods.filter((x) => !m.mods.includes(x)), removed = m.mods.filter((x) => !a.mods.includes(x));
  const cmp = E.compare(idx, [...rec.fixed, ...m.mods], [...rec.fixed, ...a.mods]);
  const gains = cmp.gains.map((r) => E.capLabel(idx, r.cap).toLowerCase());
  const losses = cmp.losses.map((r) => E.capLabel(idx, r.cap).toLowerCase());
  const parts = [];
  if (added.length) parts.push(`+ ${names(added)}`);
  if (removed.length) parts.push(`− ${names(removed)}`);
  const effect = [gains.length ? `gagne : ${gains.join(', ')}` : '', losses.length ? `perd : ${losses.join(', ')}` : ''].filter(Boolean).join(' ; ') || 'aucune mécanique modifiée';
  return `<li><div class="an">${esc(names(a.mods))}</div>
    <div class="ad">${esc(parts.join(' · '))} — ${esc(effect)} · note ${esc(E.fmtScore(a.score))}</div>
    <div class="actions"><button class="btn small" data-compare-alt="${i}">Comparer</button><button class="btn small" data-apply="${i}">Appliquer à la sélection</button></div></li>`;
}

// ------------------------------------------------------------ inspecteur d'associations

const KIND_TONE = { complements: 'ok', synergy: 'ok', overlap: 'muted', replaces: 'muted', technical: 'plain' };

function relItem(r, focus) {
  const others = r.participants.filter((p) => p !== focus);
  let pair;
  if (r.kind === 'replaces') pair = `${nm(r.direction)} → ${names(r.participants.filter((p) => p !== r.direction))}`;
  else pair = `${nm(focus)} + ${names(others)}`;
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

function inspector() {
  const id = ui.selectedMod;
  if (!id || !idx.mods.has(id)) return `<h2 class="ph">Associations</h2><div class="empty">Sélectionnez un mod.</div>`;
  const m = idx.mods.get(id);
  const pinned = profile.pinned.includes(id), excluded = profile.excluded.includes(id);
  const inSel = profile.selection.includes(id);
  const head = `<div class="inspector-head"><span class="nm">${esc(m.name)}</span>
      <button class="btn small" data-pin="${id}">${pinned ? 'Désépingler' : 'Épingler'}</button>
      <button class="btn small" data-exclude="${id}" ${pinned ? 'disabled' : ''}>${excluded ? 'Réintégrer' : 'Exclure'}</button>
      <a class="btn small" href="https://www.nexusmods.com/cyberpunk2077/mods/${m.nexus_id}" target="_blank" rel="noopener noreferrer">Fiche ↗</a></div>
    <div class="legend" style="margin:-4px 0 8px">Version ${esc(m.release.version)} · jeu ${esc(profile.build)} : ${esc({ supported: 'déclarée prise en charge (démo)', unknown: 'prise en charge inconnue', unsupported: 'non prise en charge' }[E.versionStatus(idx, id, profile.build)])} · requiert ${esc((m.requires ?? []).map((f) => idx.cat.frameworks.find((x) => x.id === f)?.label ?? f).join(', ') || 'rien')}${m.note ? ` · ${esc(m.note)}` : ''}</div>`;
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
      <div class="tech">Technique : ${tag('inconnu — à vérifier', 'warn')} · aucune preuve ; « aucun conflit connu » ne veut pas dire compatible.</div></li>`);
    const g = E.groupReserve(idx, [id, ...partners]);
    if (g && g.status !== 'tested_compatible') items.push(`<li><div class="pair">Ensemble de ${partners.length + 1} mods</div><div class="tech">${tag('non certifié', 'warn')} Aucune preuve portant sur l'ensemble : les paires seules ne garantissent pas sa stabilité.</div></li>`);
    body = `<div class="legend" style="margin-bottom:6px">Référence : sélection actuelle (${partners.length} autre${partners.length > 1 ? 's' : ''} mod${partners.length > 1 ? 's' : ''})${inSel ? '' : ' — si ce mod était ajouté'}.</div>
      ${items.length ? `<ul class="assoc">${items.join('')}</ul>` : '<div class="empty">Aucun autre mod dans la sélection.</div>'}`;
  } else {
    const rels = idx.relsByMod.get(id) ?? [];
    body = rels.length ? `<ul class="assoc">${rels.map((r) => relItem(r, id)).join('')}</ul>` : '<div class="empty">Aucune relation documentée dans le catalogue. Technique : inconnue.</div>';
  }
  return `<h2 class="ph">Associations<span class="sp"></span>${scope}</h2>${head}${body}`;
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
  const f = profileFacts();
  return `<div class="facts">
      <span>${esc(profile.name)} · jeu ${esc(profile.build)}</span>
      <span><b>${f.adds}</b> ajout${f.adds > 1 ? 's' : ''} proposé${f.adds > 1 ? 's' : ''}</span>
      <span><b>${f.removes}</b> retrait${f.removes > 1 ? 's' : ''}</span>
      <span class="${f.blocking ? 'bad' : ''}"><b>${f.blocking}</b> conflit${f.blocking > 1 ? 's' : ''} bloquant${f.blocking > 1 ? 's' : ''} connu${f.blocking > 1 ? 's' : ''}</span>
      <span class="${f.unknown ? 'warn' : ''}"><b>${f.unknown}</b> association${f.unknown > 1 ? 's' : ''} sans preuve</span>
      <span title="Temps de recalcul local de tous les modules">recalcul ${lastMs.toFixed(0)} ms</span>
    </div>
    <div class="buttons"><button class="btn" data-compare-profile>Comparer</button><button class="btn primary" data-plan>Préparer le plan</button></div>`;
}

// ------------------------------------------------------------ modales

function openModal(title, body, foot = '') {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = body;
  $('#modal-foot').innerHTML = foot + '<button class="btn" data-close>Fermer</button>';
  const d = $('#modal');
  if (!d.open) d.showModal();
}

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

function openPlan() {
  const plan = E.preparePlan(idx, profile);
  const typeTone = { ajouter: 'active', retirer: 'warn', conserver: 'plain' };
  const vs = { supported: tag('déclarée (démo)', 'ok'), unknown: tag('inconnue', 'warn'), unsupported: tag('non prise en charge', 'bad') };
  const body = `<div class="notice ${plan.fixture ? 'warn' : 'info'}"><b>${esc(plan.deployReason)}</b> Ce plan est en lecture seule : aucun téléchargement, aucun fichier du jeu modifié.</div>
    <h3 style="font-size:12px;color:var(--muted);text-transform:uppercase">Actions (jeu ${esc(plan.build)})</h3>
    <table class="t"><thead><tr><th>Action</th><th>Mod</th><th>Version</th><th>Prise en charge du jeu</th></tr></thead><tbody>
      ${plan.actions.map((a) => `<tr><td>${tag(a.type, typeTone[a.type])}</td><td>${esc(a.name)}</td><td>${esc(a.version ?? '?')}</td><td>${vs[a.versionStatus]}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Sélection vide.</td></tr>'}
    </tbody></table>
    <h3 style="font-size:12px;color:var(--muted);text-transform:uppercase;margin-top:14px">Dépendances (frameworks)</h3>
    <ul class="list-plain">${plan.frameworks.map((f) => `<li><b>${esc(f.label)}</b><span style="color:var(--muted)">requis par ${esc(f.neededBy.join(', '))}</span></li>`).join('') || '<li class="empty">Aucune.</li>'}</ul>
    <div class="legend">Dépendances du catalogue de démonstration. Seules les dépendances réellement requises sont listées.</div>
    ${plan.blocking.length ? `<div class="notice bad"><b>Bloquant :</b><ul style="margin:4px 0 0;padding-left:18px">${plan.blocking.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
    <details ${plan.reserves.length < 6 ? 'open' : ''} style="margin-top:10px"><summary>Réserves : ${plan.reserves.length}</summary>
      <ul style="margin:6px 0 0;padding-left:18px;color:var(--muted)">${plan.reserves.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></details>`;
  const foot = `<span class="grow">Catalogue ${esc(plan.catalog_version)} · moteur ${esc(plan.engine_version)}</span>
    <button class="btn" data-export-plan>Exporter le plan (JSON)</button>
    <button class="btn primary" data-commit-profile ${plan.blocking.length ? 'disabled title="Résolvez d\'abord les blocages"' : ''}>Enregistrer comme profil actuel</button>`;
  openModal('Plan préparé — lecture seule', body, foot);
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
  return `<div class="row-actions">${intentDomains().map((d) => `<button class="btn small ${d.id === ui.domain ? 'primary' : ''}" data-domain="${d.id}">${esc(d.module)}</button>`).join('')}</div>`;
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
  groups.push({ title: 'Référence', caps: ['story.main'], prefix: 'g:' });
  const ca = costOf(ui.baseline === 'vanilla' ? [] : profile.installed), cb = costOf(profile.selection);
  return `<div class="page" data-scroll="impact">
    <h1>Impact global</h1>
    <p class="lead">Ce que le jeu devient avec la sélection complète, toutes mécaniques confondues. Comparé à ${ui.baseline === 'vanilla' ? 'vanilla : transformation totale' : 'votre profil actuel : effet de la décision'}. ${baselineToggle()}</p>
    <div class="grid2"><div class="delta">${deltaBlock(groups)}</div>
    <div>
      <h3 style="margin-top:0">Charge technique — métrique distincte</h3>
      <dl class="kv"><dt>Mods</dt><dd>${(ui.baseline === 'vanilla' ? 0 : profile.installed.length)} → ${profile.selection.length}</dd>
      <dt>Coût estimé</dt><dd>${esc(range(ca.low, ca.high, dec2))} → ${esc(range(cb.low, cb.high, dec2))}${cb.unknown ? ` · ${cb.unknown} inconnu${cb.unknown > 1 ? 's' : ''}` : ''}</dd>
      <dt>Maintenance</dt><dd>${dec2(ca.maint)} → ${dec2(cb.maint)}</dd>
      <dt>Frameworks</dt><dd>${E.preparePlan(idx, profile).frameworks.length}</dd></dl>
      <div class="notice info">Grille de démonstration, pas une mesure de FPS ni de mémoire. Aucune performance n'a été mesurée.</div>
    </div></div></div>`;
}

function viewEvolution() {
  const snap = profile.snapshots[0];
  let body;
  if (!snap) {
    body = `<div class="notice info">Aucun snapshot. Pour en créer un : <b>Préparer le plan</b>, puis <b>Enregistrer comme profil actuel</b>. Au retour, cet écran ne montrera que les changements utiles à ce profil.</div>`;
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
  if (ds.domain) { ui.domain = ds.domain; ui.expanded = null; save(); return render(); }
  if (ds.baseline) { ui.baseline = ds.baseline; save(); return render(); }
  if (ds.scope) { ui.scope = ds.scope; save(); return render(); }
  if (ds.expand) { ui.expanded = ui.expanded === ds.expand ? null : ds.expand; return render(); }
  if (ds.select !== undefined && !e.target.closest('input')) { ui.selectedMod = ds.select; return render(); }
  if ('scoreDetail' in ds) { ui.scoreDetail = !ui.scoreDetail; return render(); }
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
  if ('compareProfile' in ds) return openModal('Comparer : profil actuel / sélection', compareView('Profil actuel', profile.installed, 'Sélection proposée', profile.selection));
  if (ds.evoCompare) {
    const d = ds.evoCompare, snap = profile.snapshots[0], rec = recs[d];
    const after = uniq([...snap.mods.filter((x) => !moduleIds(d).includes(x)), ...rec.main.mods]);
    return openModal(`Évolution — ${idx.domains.get(d).module}`, compareView('Snapshot', snap.mods, 'Combo retenu aujourd\'hui', after),
      `<button class="btn primary" data-evo-apply="${d}">Appliquer à la sélection</button>`);
  }
  if (ds.evoApply) { applyCombo(ds.evoApply, recs[ds.evoApply].main.mods); $('#modal').close(); return update(); }
  if ('plan' in ds) return openPlan();
  if ('exportPlan' in ds) return download(`mem-plan-${profile.build}.json`, E.preparePlan(idx, profile));
  if ('commitProfile' in ds) {
    const before = [...profile.installed];
    profile.installed = [...profile.selection];
    profile.snapshots.unshift({ date: now(), build: profile.build, mods: [...profile.selection], pinned: [...profile.pinned], catalog_version: idx.cat.catalog_version, engine_version: E.ENGINE_VERSION });
    const cmp = E.compare(idx, before, profile.installed, []);
    journal('profil actuel', `Plan enregistré comme profil actuel (aucun fichier modifié) : +${cmp.added.length} / −${cmp.removed.length}. Snapshot créé.`);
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
    else { ui.selectedMod = row.dataset.select; render(); document.querySelector(`[data-select="${CSS.escape(row.dataset.select)}"]`)?.focus(); }
  }
  if (row && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault();
    const sib = e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
    if (sib) { ui.selectedMod = sib.dataset.select; render(); document.querySelector(`[data-select="${CSS.escape(sib.dataset.select)}"]`)?.focus(); }
  }
}

function onChange(e) {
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
  if (!idx.domains.get(ui.domain)) ui.domain = 'population';
  profile = sanitizeProfile(load(STORE)) ?? defaultProfile();
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  document.addEventListener('change', onChange);
  update();
}

boot();
