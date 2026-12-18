// Moteur de décision CBModTune — fonctions pures, aucune dépendance au DOM.
// Spécification : docs/cahier-des-charges.md §8, §9, §10.
// Toutes les valeurs « inconnues » restent null : jamais de zéro par défaut.

export const ENGINE_VERSION = '0.1.0';

// Mots simples affichés ; LEVEL_TERMS garde les termes de la spec (§4.B) pour les infobulles.
export const LEVEL_LABELS = ['Rien', 'Basique', 'Boosté', 'Max'];
export const LEVEL_TERMS = ['absent', 'limité', 'développé', 'majeur'];

// Grille d'exposition (§8.3) : à quelle fréquence le joueur rencontre la mécanique.
export const EXPOSURE = { frequent: 1, occasional: 0.6, rare: 0.3 };
export const EXPOSURE_LABELS = { frequent: 'souvent', occasional: 'de temps en temps', rare: 'rarement' };

// États techniques (§8.2). weight = contribution à la solidité des preuves E.
// severity sert à retenir le pire statut d'une paire.
// label : phrase simple affichée ; term : terme technique (infobulles, export).
export const TECH = {
  tested_compatible:          { label: "marchent ensemble, c'est testé",     term: 'testé compatible',          weight: 1,   severity: 0, tone: 'ok' },
  author_declared_compatible: { label: "marchent ensemble, d'après l'auteur", term: "compatible selon l'auteur", weight: 0.7, severity: 1, tone: 'ok' },
  conditional:                { label: 'marchent ensemble sous condition',    term: 'conditionnel',              weight: 0.5, severity: 2, tone: 'warn' },
  unknown:                    { label: 'jamais testés ensemble',              term: 'non documenté',             weight: 0,   severity: 3, tone: 'warn' },
  suspected_conflict:         { label: 'risquent de se disputer',             term: 'conflit suspecté',          weight: 0,   severity: 4, tone: 'warn' },
  confirmed_conflict:         { label: "se disputent, c'est sûr",             term: 'conflit confirmé',          weight: 0,   severity: 5, tone: 'bad' },
};

export const RELATION_KINDS = {
  complements: { label: 'se complètent',                 term: 'complémentarité',          symbol: '+' },
  synergy:     { label: 'font mieux à deux',             term: 'synergie documentée',      symbol: '+' },
  overlap:     { label: 'font en partie la même chose',  term: 'recoupement',              symbol: '↔' },
  replaces:    { label: "l'un remplace l'autre",         term: 'remplacement fonctionnel', symbol: '→' },
  technical:   { label: 'lien technique',                term: 'association technique',    symbol: '×' },
};

// Coefficients de la note facultative (§9) — proposés, NON calibrés.
export const SCORE_WEIGHTS = { C: 0.65, D: 0.20, E: 0.15, R: 0.15, M: 0.10, P: 0.10 };

const VERSION_EVIDENCE = { supported: 0.7, unknown: 0, unsupported: 0 };

export const fmtScore = (s) => (!s ? 'pas de note' : s.low === s.high ? `${s.low}` : `${s.low}–${s.high}`);
// Un mot pour lire la note /100 (milieu de la fourchette). Simple lecture, sans effet sur le calcul.
export function scoreWord(s) {
  if (!s) return 'pas de note';
  const m = (s.low + s.high) / 2;
  return m >= 85 ? 'excellent' : m >= 70 ? 'très bien' : m >= 50 ? 'bien' : m >= 30 ? 'moyen' : 'faible';
}
export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const round = (x, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

// ---------------------------------------------------------------- catalogue

export function validateCatalog(cat) {
  const errors = [];
  if (typeof cat.fixture !== 'boolean') errors.push('fixture: indicateur booléen obligatoire');
  const caps = new Set(cat.capabilities.map((c) => c.id));
  const mods = new Set(cat.mods.map((m) => m.id));
  const domains = new Set(cat.domains.map((d) => d.id));
  const lvl = (l) => l === null || (Number.isInteger(l) && l >= 0 && l <= 3);
  for (const c of cat.capabilities) {
    if (!lvl(c.vanilla)) errors.push(`${c.id}: niveau vanilla hors échelle`);
    if (c.domain && !domains.has(c.domain)) errors.push(`${c.id}: domaine inconnu ${c.domain}`);
  }
  for (const m of cat.mods) {
    for (const d of m.domains) if (!domains.has(d)) errors.push(`${m.name}: domaine inconnu ${d}`);
    for (const cl of m.claims) {
      if (!caps.has(cl.cap)) errors.push(`${m.name}: capacité inconnue ${cl.cap}`);
      if (!lvl(cl.level)) errors.push(`${m.name}: niveau hors échelle sur ${cl.cap}`);
      if (cl.exposure && !(cl.exposure in EXPOSURE)) errors.push(`${m.name}: exposition inconnue`);
    }
  }
  for (const r of cat.relations) {
    if (r.participants.length < 2) errors.push(`${r.id}: au moins deux participants`);
    for (const p of r.participants) if (!mods.has(p)) errors.push(`${r.id}: mod inconnu ${p}`);
    if (!(r.kind in RELATION_KINDS)) errors.push(`${r.id}: type inconnu ${r.kind}`);
    if (r.technical_status && !(r.technical_status in TECH)) errors.push(`${r.id}: statut technique inconnu`);
    if (r.kind === 'replaces' && !r.participants.includes(r.direction)) errors.push(`${r.id}: direction absente`);
  }
  for (const pr of cat.presets ?? []) {
    if (!pr.id || !pr.name || !Array.isArray(pr.mods) || !pr.mods.length) errors.push(`preset ${pr.id ?? '?'} : id, nom et mods obligatoires`);
    for (const m of pr.mods ?? []) if (!mods.has(m)) errors.push(`preset ${pr.name} : mod inconnu ${m}`);
  }
  for (const m of cat.mods) for (const v of m.variants ?? []) for (const cl of v.claims ?? []) {
    if (!caps.has(cl.cap)) errors.push(`${m.name} (${v.name}) : capacité inconnue ${cl.cap}`);
  }
  for (const r of cat.relations) if (r.priority && !r.participants.includes(r.priority)) errors.push(`${r.id}: prioritaire absent des participants`);
  validateInstallData(cat, errors);
  for (const d of cat.domains) {
    for (const md of d.modes ?? []) for (const x of md.mods) {
      if (!mods.has(x.mod)) errors.push(`${d.id} mode ${md.name} : mod inconnu ${x.mod}`);
      const m = cat.mods.find((y) => y.id === x.mod);
      if (x.variant && !(m?.variants ?? []).some((v) => v.name === x.variant)) errors.push(`${d.id} mode ${md.name} : variante inconnue ${x.variant}`);
    }
    for (const ic of d.intent?.caps ?? []) {
      if (!caps.has(ic.cap)) errors.push(`${d.id}: capacité d'intention inconnue ${ic.cap}`);
      if (!(ic.weight > 0) || !(ic.target > 0)) errors.push(`${d.id}: poids et cible doivent être > 0`);
    }
  }
  return errors;
}

export function indexCatalog(cat) {
  const errors = validateCatalog(cat);
  if (errors.length) throw new Error('Catalogue invalide :\n' + errors.join('\n'));
  const relsByPair = new Map();
  const relsByMod = new Map();
  for (const r of cat.relations) {
    for (let i = 0; i < r.participants.length; i++) {
      const a = r.participants[i];
      if (!relsByMod.has(a)) relsByMod.set(a, []);
      relsByMod.get(a).push(r);
      for (let j = i + 1; j < r.participants.length; j++) {
        const k = pairKey(a, r.participants[j]);
        if (!relsByPair.has(k)) relsByPair.set(k, []);
        relsByPair.get(k).push(r);
      }
    }
  }
  return {
    cat,
    fixture: cat.fixture === true,
    mods: new Map(cat.mods.map((m) => [m.id, m])),
    caps: new Map(cat.capabilities.map((c) => [c.id, c])),
    domains: new Map(cat.domains.map((d) => [d.id, d])),
    // Outils nécessaires (frameworks dans le jeu, tools hors du jeu), cités par requires[].
    deps: new Map([
      ...(cat.frameworks ?? []).map((f) => [f.id, { ...f, kind: 'framework', place: f.place ?? 'game' }]),
      ...(cat.tools ?? []).map((t) => [t.id, { ...t, kind: 'tool', place: t.place ?? 'outside' }]),
    ]),
    relsByPair,
    relsByMod,
  };
}

export const modName = (idx, id) => idx.mods.get(id)?.name ?? id;
export const capLabel = (idx, id) => idx.caps.get(id)?.label ?? id;
export const levelLabel = (l) => (l === null || l === undefined ? 'pas encore noté' : LEVEL_LABELS[l]);
export const levelTerm = (l) => (l === null || l === undefined ? 'non évalué' : LEVEL_TERMS[l]);
export const modulesMods = (idx, domainId) => idx.cat.mods.filter((m) => m.domains.includes(domainId)).map((m) => m.id);

export function versionStatus(idx, modId, build) {
  const builds = idx.mods.get(modId)?.release?.game_builds;
  if (!Array.isArray(builds)) return 'unknown';
  return builds.includes(build) ? 'supported' : 'unsupported';
}

// ------------------------------------------------------- couverture (§8.1)

// Niveau effectif de chaque capacité pour un ensemble de mods.
// Règle par défaut : les contributions concurrentes ne s'additionnent pas,
// on retient le plus haut niveau connu ; une contribution inconnue ouvre
// une fourchette [bas, 3] ; ajout + retrait simultanés = composition inconnue.
// Variante d'un mod (ex. HD Reworked « Ultra », Nova City 2 « No Custom Rain ») :
// elle remplace les capacités déclarées si elle en porte ; sinon celles du mod.
export function variantOf(idx, id, variants) {
  const m = idx.mods.get(id);
  if (!m?.variants?.length) return null;
  return m.variants.find((v) => v.name === variants?.[id]) ?? m.variants[0];
}
export function claimsOf(idx, id, variants) {
  return variantOf(idx, id, variants)?.claims ?? idx.mods.get(id).claims;
}

export function effectiveLevels(idx, modIds, variants = null) {
  const set = new Set(modIds);
  const out = new Map();
  for (const c of idx.caps.values()) out.set(c.id, { cap: c.id, vanilla: c.vanilla, contributors: [] });
  for (const id of set) {
    const m = idx.mods.get(id);
    if (!m) continue;
    for (const cl of claimsOf(idx, id, variants)) out.get(cl.cap).contributors.push({ mod: id, level: cl.level, op: cl.op, exposure: cl.exposure ?? null });
  }
  for (const r of idx.cat.relations) {
    if (r.kind !== 'synergy' || !r.effect) continue;
    if (!r.participants.every((p) => set.has(p))) continue;
    out.get(r.effect.cap).contributors.push({ mod: null, pair: [...r.participants], relation: r.id, level: r.effect.level, op: 'synergy', exposure: r.effect.exposure ?? null });
  }
  for (const e of out.values()) {
    const removes = e.contributors.filter((c) => c.op === 'remove');
    const adds = e.contributors.filter((c) => c.op !== 'remove');
    e.unknownComposition = false;
    if (removes.length && adds.length) {
      e.unknownComposition = true;
      e.level = null; e.low = 0; e.high = 3;
    } else if (removes.length) {
      e.level = 0; e.low = 0; e.high = 0;
    } else {
      const base = e.vanilla;
      const known = adds.filter((c) => c.level !== null).map((c) => c.level);
      const anyUnknown = adds.some((c) => c.level === null) || base === null;
      const low = Math.max(base ?? 0, ...known);
      e.low = low;
      e.high = anyUnknown ? 3 : low;
      e.level = anyUnknown ? null : low;
    }
    const top = Math.max(-1, ...adds.filter((c) => c.level !== null).map((c) => c.level));
    e.winners = top > (e.vanilla ?? 0) ? adds.filter((c) => c.level === top) : [];
    e.overlap = adds.filter((c) => c.mod !== null).length > 1;
  }
  return out;
}

export function coverage(levels, intentCaps) {
  let sw = 0, low = 0, high = 0, known = 0;
  for (const { cap, weight, target } of intentCaps) {
    const l = levels.get(cap);
    sw += weight;
    low += weight * Math.min(l.low / target, 1);
    high += weight * Math.min(l.high / target, 1);
    if (l.level !== null) known += weight;
  }
  if (sw === 0) return { low: null, high: null, exact: false, evidenceRate: 0 };
  return { low: round(low / sw), high: round(high / sw), exact: known === sw, evidenceRate: round(known / sw) };
}

// Profondeur/exposition utile D : grille indépendante des niveaux.
function depth(levels, intentCaps) {
  let sw = 0, low = 0, high = 0;
  for (const { cap, weight } of intentCaps) {
    const l = levels.get(cap);
    sw += weight;
    const exps = l.winners.map((w) => EXPOSURE[w.exposure] ?? null);
    const knownExp = exps.filter((x) => x !== null);
    const best = knownExp.length ? Math.max(...knownExp) : 0;
    low += weight * best;
    const unknownContrib = l.contributors.some((c) => c.level === null || EXPOSURE[c.exposure] === undefined);
    high += weight * (unknownContrib ? 1 : best);
  }
  return sw ? { low: round(low / sw), high: round(high / sw) } : { low: 0, high: 0 };
}

// --------------------------------------------------- associations (§8.2)

export function pairStatus(idx, a, b) {
  const rels = idx.relsByPair.get(pairKey(a, b)) ?? [];
  let tech = 'unknown';
  const withStatus = rels.filter((r) => r.technical_status);
  if (withStatus.length) {
    tech = withStatus.map((r) => r.technical_status).sort((x, y) => TECH[y].severity - TECH[x].severity)[0];
  }
  return { a, b, rels, tech, documented: rels.length > 0 };
}

export function pairsOf(idx, modIds, extra = []) {
  const ids = [...new Set(modIds)];
  const others = [...new Set(extra)].filter((x) => !ids.includes(x));
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) out.push(pairStatus(idx, ids[i], ids[j]));
    for (const o of others) out.push(pairStatus(idx, ids[i], o));
  }
  return out;
}

// Relations à 3 mods ou plus : sans preuve explicite portant sur l'ensemble,
// la stabilité de l'ensemble n'est jamais certifiée par les paires.
export function groupReserve(idx, modIds) {
  const ids = [...new Set(modIds)];
  if (ids.length < 3) return null;
  const set = new Set(ids);
  const groupEvidence = idx.cat.relations.find(
    (r) => r.participants.length >= 3 && r.participants.length === ids.length && r.participants.every((p) => set.has(p)) && r.technical_status
  );
  if (groupEvidence) return { status: groupEvidence.technical_status, relation: groupEvidence };
  return { status: 'unknown', relation: null, size: ids.length };
}

// ---------------------------------------------------------- évaluation

export function uniqueContributions(idx, modIds, fixed = [], levels = null) {
  const all = [...new Set([...modIds, ...fixed])];
  const L = levels ?? effectiveLevels(idx, all);
  const out = new Map();
  for (const m of modIds) {
    const without = effectiveLevels(idx, all.filter((x) => x !== m));
    const gains = [];
    for (const [cap, l] of L) {
      const w = without.get(cap);
      if (l.low > w.low || l.high > w.high) gains.push({ cap, from: w, to: l });
    }
    out.set(m, gains);
  }
  return out;
}

export function evaluate(idx, ctx, modIds, intentCaps) {
  const { build, pinned = [], fixed = [] } = ctx;
  const S = [...new Set(modIds)];
  const all = [...new Set([...S, ...fixed])];
  const levels = effectiveLevels(idx, all, ctx.variants ?? null);
  const C = coverage(levels, intentCaps);
  const D = depth(levels, intentCaps);
  const pairs = pairsOf(idx, S, fixed);
  const versions = S.map((m) => ({ mod: m, status: versionStatus(idx, m, build) }));

  // E ne porte que sur le combo lui-même (paires internes + versions) : sinon
  // la moyenne se dilue quand le profil grossit et la recommandation d'un
  // module dépendrait de l'ordre de calcul des autres. Les paires avec le
  // reste du profil restent exposées (pairs) et listées dans les réserves.
  const inner = pairs.filter((p) => S.includes(p.a) && S.includes(p.b));
  const items = [...inner.map((p) => TECH[p.tech].weight), ...versions.map((v) => VERSION_EVIDENCE[v.status])];
  // Combo vide : aucune preuve à faire valoir (E = 0). Lui donner 1 favorisait le statu quo.
  const E = items.length ? round(items.reduce((a, b) => a + b, 0) / items.length) : 0;

  const unique = uniqueContributions(idx, S, fixed, levels);
  const useless = S.filter((m) => unique.get(m).length === 0 && !pinned.includes(m));
  const R = S.length ? round(useless.length / S.length) : 0;

  const mods = S.map((m) => idx.mods.get(m));
  const M = round(clamp01(mods.reduce((a, m) => a + (m.maintenance ?? 0), 0) / 2));
  const knownCost = mods.reduce((a, m) => a + (m.tech_cost ?? 0), 0);
  const unknownCost = mods.filter((m) => m.tech_cost === null || m.tech_cost === undefined);
  const P = { low: round(clamp01(knownCost / 2)), high: round(clamp01((knownCost + 0.5 * unknownCost.length) / 2)), unknown: unknownCost.map((m) => m.id) };

  const blockers = [];
  for (const v of versions) if (v.status === 'unsupported') blockers.push({ type: 'version', mods: [v.mod], text: `${modName(idx, v.mod)} ne marche pas avec la version ${build} du jeu` });
  for (const p of pairs) if (p.tech === 'confirmed_conflict') blockers.push({ type: 'conflict', mods: [p.a, p.b], text: `${modName(idx, p.a)} et ${modName(idx, p.b)} se disputent : ils ne marchent pas ensemble` });

  const w = SCORE_WEIGHTS;
  const raw = (c, d, p) => 100 * clamp01(w.C * c + w.D * d + w.E * E - w.R * R - w.M * M - w.P * p);
  const score = blockers.length || C.low === null ? null : { low: Math.round(raw(C.low, D.low, P.high)), high: Math.round(raw(C.high, D.high, P.low)) };

  return {
    mods: S, fixed, levels, C, D, E, R, M, P, pairs, versions, unique, useless, blockers, score,
    group: groupReserve(idx, all),
    unknownPairs: pairs.filter((p) => p.tech === 'unknown' || p.tech === 'suspected_conflict'),
  };
}

const vec = (ev) => [ev.C.low, ev.C.high, ev.D.low, ev.E, -ev.R, -ev.M, -ev.P.high];
export function dominates(a, b) {
  const va = vec(a), vb = vec(b);
  let strict = false;
  for (let i = 0; i < va.length; i++) {
    if (va[i] < vb[i]) return false;
    if (va[i] > vb[i]) strict = true;
  }
  return strict;
}

const mid = (s) => (s ? (s.low + s.high) / 2 : -1);

// Apport d'un mod à son module, en points de note : sélection actuelle du module
// avec ce mod, moins sans lui. Coché : ce qu'on perdrait en le retirant ;
// non coché : ce qu'on gagnerait en l'ajoutant. null si l'un des deux cas est bloqué.
// Note de la sélection actuelle d'un module (et non du combo recommandé). null si bloquée.
export function moduleScore(idx, profile, domainId) {
  const dom = idx.domains.get(domainId);
  if (!dom?.intent) return null;
  const mine = modulesMods(idx, domainId);
  const ctx = { build: profile.build, pinned: profile.pinned ?? [], fixed: profile.selection.filter((m) => !mine.includes(m)), variants: profile.variants ?? null };
  return evaluate(idx, ctx, profile.selection.filter((m) => mine.includes(m)), dom.intent.caps).score;
}

export function modContribution(idx, profile, domainId, id) {
  const dom = idx.domains.get(domainId);
  if (!dom?.intent) return null;
  const mine = modulesMods(idx, domainId);
  // Les AUTRES mods qui bloquent (version, conflit confirmé) sont écartés de la base :
  // sinon un seul mod bloquant ferait afficher « bloque » sur tout le module.
  const raw = profile.selection.filter((m) => mine.includes(m));
  const blocks = (m) => versionStatus(idx, m, profile.build) === 'unsupported' || raw.some((o) => o !== m && pairStatus(idx, m, o).tech === 'confirmed_conflict');
  const sel = raw.filter((m) => m === id || !blocks(m));
  const ctx = { build: profile.build, pinned: profile.pinned ?? [], fixed: profile.selection.filter((m) => !mine.includes(m)), variants: profile.variants ?? null };
  const withM = evaluate(idx, ctx, [...new Set([...sel, id])], dom.intent.caps);
  const without = evaluate(idx, ctx, sel.filter((m) => m !== id), dom.intent.caps);
  if (!withM.score || !without.score) return { blocked: true, checked: sel.includes(id) };
  return { delta: Math.round(mid(withM.score) - mid(without.score)), checked: sel.includes(id) };
}

// Marge d'indécision : la note n'est pas calibrée (§9). Si un combo plus long
// ne dépasse le meilleur plus court que de MARGIN points ou moins, ou si les
// intervalles se chevauchent, son gain ne compense pas ses composants en plus :
// on retient le plus court. « Le bon résultat n'est pas celui qui contient le
// plus de mods. »
export const DECISION_MARGIN = 2;
export function withinMargin(a, b) {
  if (!a.score || !b.score) return false;
  const overlap = a.score.low <= b.score.high && b.score.low <= a.score.high;
  return overlap || Math.abs(mid(a.score) - mid(b.score)) <= DECISION_MARGIN;
}
function pickMain(front) {
  if (!front.length) return null;
  const best = front[0];
  const close = front.filter((e) => e === best || withinMargin(e, best));
  const n = Math.min(...close.map((e) => e.mods.length));
  const pick = close.filter((e) => e.mods.length === n).sort((a, b) => mid(b.score) - mid(a.score))[0];
  // Parmi les combos de même taille dans la marge du choix : preuves plus
  // solides, puis moindre incertitude, puis note.
  const width = (e) => e.score.high - e.score.low;
  const peers = front.filter((e) => e.mods.length === n && (e === pick || withinMargin(e, pick)));
  return peers.sort((a, b) => b.E - a.E || width(a) - width(b) || mid(b.score) - mid(a.score))[0];
}
function rank(idx, a, b) {
  return mid(b.score) - mid(a.score) || a.mods.length - b.mods.length ||
    a.mods.map((m) => modName(idx, m)).join().localeCompare(b.mods.map((m) => modName(idx, m)).join());
}

// --------------------------------------------------------- composition (§10)

export function recommend(idx, profile, domainId, opts = {}) {
  const limit = opts.limit ?? 12;
  const dom = idx.domains.get(domainId);
  if (!dom?.intent) return null;
  const intentCaps = dom.intent.caps;
  const build = profile.build;
  const moduleIds = modulesMods(idx, domainId);
  const fixed = profile.selection.filter((id) => !moduleIds.includes(id));
  const forced = moduleIds.filter((id) => profile.pinned.includes(id));

  const excluded = new Map();
  for (const id of moduleIds) {
    if (forced.includes(id)) continue;
    // Preset : il impose la liste des mods disponibles ; le reste n'est pas candidat.
    if (Array.isArray(profile.pool) && !profile.pool.includes(id)) { excluded.set(id, { type: 'preset', text: 'pas dans la liste de mods choisie' }); continue; }
    if (profile.excluded.includes(id)) { excluded.set(id, { type: 'excluded', text: 'mis de côté par toi' }); continue; }
    if (versionStatus(idx, id, build) === 'unsupported') {
      excluded.set(id, { type: 'version', text: `ne marche pas avec la version ${build} du jeu` }); continue;
    }
    const clash = [...forced, ...fixed].find((o) => pairStatus(idx, id, o).tech === 'confirmed_conflict');
    if (clash) excluded.set(id, { type: 'conflict', with: clash, text: `se dispute avec ${modName(idx, clash)}` });
  }
  let candidates = moduleIds.filter((id) => !forced.includes(id) && !excluded.has(id));
  let optimal = true;
  if (candidates.length > limit) { candidates = candidates.slice(0, limit); optimal = false; }

  const ctx = { build, pinned: profile.pinned, fixed };
  const evals = [];
  const skippedConflicts = [];
  for (let mask = 0; mask < 1 << candidates.length; mask++) {
    const S = [...forced, ...candidates.filter((_, i) => mask & (1 << i))];
    const conflict = pairsOf(idx, S).find((p) => p.tech === 'confirmed_conflict');
    if (conflict) { skippedConflicts.push({ mods: S, conflict }); continue; }
    evals.push(evaluate(idx, ctx, S, intentCaps));
  }
  // Un mod épinglé en conflit avec le reste du profil reste en place : le combo est bloqué, signalé.
  const viable = evals.filter((e) => !e.blockers.length);
  const pool = viable.length ? viable : evals;
  const front = pool.filter((e) => !pool.some((o) => o !== e && dominates(o, e))).sort((a, b) => rank(idx, a, b));
  const main = pickMain(front);
  // Alternatives : non dominées, non vides, et pas hors course (> 20 points sous le combo retenu).
  const alternatives = front.filter((e) => e !== main && e.mods.length > forced.length && (!main?.score || mid(e.score) >= mid(main.score) - 20)).slice(0, 3);

  const decisions = new Map();
  for (const id of moduleIds) decisions.set(id, explainMod(idx, id, { main, alternatives, excluded, forced, intentCaps, ctx }));

  return { domain: domainId, intent: dom.intent, main, alternatives, front, evaluated: evals.length, optimal, excluded, decisions, fixed, forced, skippedConflicts };
}

function explainMod(idx, id, { main, alternatives, excluded, forced, intentCaps, ctx }) {
  if (excluded.has(id)) {
    const x = excluded.get(id);
    const soft = x.type === 'excluded' || x.type === 'preset';
    return soft ? { decision: 'exclu', fit: 'excluded', tone: 'muted', text: x.text } : { decision: 'incompatible', fit: 'avoid', tone: 'bad', text: x.text };
  }
  if (!main) return { decision: 'non évalué', fit: 'excluded', tone: 'warn', text: 'aucun groupe de mods ne peut être noté' };
  if (main.mods.includes(id)) {
    const gains = main.unique.get(id) ?? [];
    const intentSet = new Set(intentCaps.map((c) => c.cap));
    const useful = gains.filter((g) => intentSet.has(g.cap));
    const shown = (useful.length ? useful : gains).map((g) => capLabel(idx, g.cap).toLowerCase());
    if (forced.includes(id)) return { decision: 'retenu', fit: 'retained', tone: 'active', pinned: true, text: 'épinglé : toujours gardé' };
    return { decision: 'retenu', fit: 'retained', tone: 'ok', text: shown.length ? `apporte : ${shown.join(', ')}` : 'choisi' };
  }
  // Remplacé : un mod du combo retenu le remplace fonctionnellement.
  for (const r of idx.relsByMod.get(id) ?? []) {
    if (r.kind === 'replaces' && r.direction !== id && main.mods.includes(r.direction)) {
      const loss = lossIfReplaced(idx, main, id);
      return { decision: 'remplacé', fit: 'avoid', tone: 'muted', by: r.direction, relation: r.id,
        text: `remplacé par ${modName(idx, r.direction)} : ${r.reason}` + (loss.length ? ` ; on perdrait : ${loss.join(', ')}` : '') };
    }
  }
  // Par rapport au combo retenu (et au reste du profil) : AJOUTABLE ou À ÉVITER.
  const with_ = evaluate(idx, ctx, [...main.mods, id], intentCaps);
  const inAlt = alternatives.some((a) => a.mods.includes(id));
  // 1. Incompatible : version non prise en charge, conflit confirmé avec le combo ou le profil.
  if (with_.blockers.length) return { decision: 'incompatible', fit: 'avoid', tone: 'bad', text: with_.blockers[0].text };
  // 2. Conflit suspecté avec un mod du combo ou du profil.
  const suspect = with_.pairs.find((p) => (p.a === id || p.b === id) && p.tech === 'suspected_conflict');
  if (suspect) {
    const other = suspect.a === id ? suspect.b : suspect.a;
    return { decision: 'conflit suspecté', fit: 'avoid', tone: 'warn', with: other, text: `risque de se disputer avec ${modName(idx, other)} : à vérifier avant de l'ajouter` };
  }
  // 3. Redondant : son apport principal (première capacité déclarée) est déjà couvert.
  const gains = with_.unique.get(id) ?? [];
  const primary = idx.mods.get(id).claims[0];
  const L = primary ? main.levels.get(primary.cap) : null;
  if (!gains.length || (primary && primary.level !== null && L.low >= primary.level)) {
    const by = coveringMods(idx, main, id);
    const extra = gains.map((g) => capLabel(idx, g.cap).toLowerCase());
    const main_ = primary ? capLabel(idx, primary.cap).toLowerCase() : null;
    const head = !main_ ? "n'apporte rien de plus"
      : by.length ? `${by.join(' et ')} ${by.length > 1 ? 'font' : 'fait'} déjà son travail principal (${main_})`
      : `son travail principal (${main_}) est déjà fait`;
    return { decision: 'redondant', fit: 'avoid', tone: 'muted', by,
      text: `${head}${extra.length ? ` ; il ajouterait seulement : ${extra.join(', ')}` : ''}${inAlt ? ' ; il peut prendre la place d\'un autre dans un autre choix' : ''}` };
  }
  // 4. Ajoutable : apport propre, aucun conflit connu avec le combo (technique à vérifier si non documentée).
  const own = gains.map((g) => capLabel(idx, g.cap).toLowerCase());
  return { decision: 'ajoutable', fit: 'addable', tone: 'active', alternative: inAlt, adds: gains.map((g) => g.cap),
    text: `ajouterait : ${own.join(', ')}`, why: marginalText(idx, main, with_, id, intentCaps) };
}

function coveringMods(idx, main, id) {
  const m = idx.mods.get(id);
  const names = new Set();
  for (const cl of m.claims) for (const w of main.levels.get(cl.cap).winners) if (w.mod && w.mod !== id) names.add(modName(idx, w.mod));
  return [...names];
}

function lossIfReplaced(idx, main, id) {
  const m = idx.mods.get(id);
  const out = [];
  for (const cl of m.claims) {
    const l = main.levels.get(cl.cap);
    if (cl.level !== null && cl.level > l.low) out.push(`${capLabel(idx, cl.cap).toLowerCase()} (${levelLabel(cl.level)} → ${levelLabel(l.level)}, jeu de base : ${levelLabel(idx.caps.get(cl.cap).vanilla)})`);
  }
  return out;
}

function marginalText(idx, main, with_, id, intentCaps = []) {
  if (with_.score && with_.score.high - with_.score.low > 4 * DECISION_MARGIN && withinMargin(with_, main)) {
    return `note très floue (${fmtScore(with_.score)} contre ${fmtScore(main.score)}) : des niveaux manquent, on garde le groupe le plus sûr`;
  }
  if (with_.score && main.score && mid(with_.score) > mid(main.score) && withinMargin(with_, main)) {
    const dC = Math.round((with_.C.low - main.C.low) * 100);
    return `${dC > 0 ? `+${dC} points d'objectif, ` : ''}note ${fmtScore(with_.score)} contre ${fmtScore(main.score)} : écart trop petit (${DECISION_MARGIN} points ou moins), on garde le groupe le plus court`;
  }
  const dC = with_.C.low - main.C.low;
  const intentGain = dC > 0.0005;
  const inIntent = new Set(intentCaps.map((c) => c.cap));
  const own = with_.unique.get(id) ?? [];
  const beyond = own.filter((g) => inIntent.has(g.cap)).map((g) => capLabel(idx, g.cap).toLowerCase());
  const outside = own.filter((g) => !inIntent.has(g.cap)).map((g) => capLabel(idx, g.cap).toLowerCase());
  const parts = [];
  parts.push(intentGain ? `+${Math.round(dC * 100)} points d'objectif` : 'ne rapproche pas de l\'objectif');
  if (beyond.length && !intentGain) parts.push(`en fait plus que demandé : ${beyond.join(', ')}`);
  if (outside.length && !intentGain) parts.push(`ajoute autre chose que l'objectif : ${outside.join(', ')}`);
  const costs = [];
  if (with_.E < main.E) costs.push('moins de preuves que ça marche');
  if (with_.P.unknown.includes(id)) costs.push('poids pour l\'ordinateur inconnu');
  else if (with_.P.high > main.P.high) costs.push('plus lourd pour l\'ordinateur');
  if (costs.length) parts.push(`ne vaut pas le coup : ${costs.join(', ')}`);
  return parts.join(' ; ');
}

// ---------------------------------------------------------------- comparaison

export function compare(idx, before, after, capIds = null) {
  const A = new Set(before), B = new Set(after);
  const LA = effectiveLevels(idx, [...A]);
  const LB = effectiveLevels(idx, [...B]);
  const caps = capIds ?? [...idx.caps.keys()];
  const rows = caps.map((cap) => {
    const a = LA.get(cap), b = LB.get(cap);
    const known = a.level !== null && b.level !== null;
    const delta = known ? b.level - a.level : null;
    return { cap, before: a, after: b, delta, direction: delta === null ? 'unknown' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'same' };
  });
  return {
    added: [...B].filter((m) => !A.has(m)),
    removed: [...A].filter((m) => !B.has(m)),
    kept: [...A].filter((m) => B.has(m)),
    rows,
    gains: rows.filter((r) => r.direction === 'up'),
    losses: rows.filter((r) => r.direction === 'down'),
    unchanged: rows.filter((r) => r.direction === 'same'),
    unknown: rows.filter((r) => r.direction === 'unknown'),
  };
}

// ---------------------------------------------------------------- installation (lecture seule)
// Spec §20 point 21 : aucune logique par mod. Tout vient des données : outils requis (requires),
// fichiers copiés (install.files) et points de choix (install.choices) avec défaut par règles.
// Rien n'est écrit : on calcule seulement ce qui serait installé, où, et pourquoi.

export const INSTALL_PLACES = ['game', 'outside'];
const PICKS = ['one', 'many'];
const RULE_KEYS = { gpu: ['normal', 'premium'], lang: null };
const nonEmpty = (s) => typeof s === 'string' && s.trim() !== '';

function validateFiles(files, where, errors) {
  if (files === undefined) return;
  if (!Array.isArray(files)) { errors.push(`${where} : install.files doit être une liste`); return; }
  for (const f of files) {
    if (!f || !nonEmpty(f.to) || !nonEmpty(f.what)) errors.push(`${where} : fichier sans « to » ou sans « what »`);
    if (f?.place !== undefined && !INSTALL_PLACES.includes(f.place)) errors.push(`${where} : place inconnue ${f.place}`);
  }
}

function validateChoice(c, where, errors) {
  const at = `${where}, choix ${c?.id ?? '?'}`;
  if (!c || !nonEmpty(c.id) || !nonEmpty(c.label) || !nonEmpty(c.question)) errors.push(`${at} : id, label et question obligatoires`);
  if (!PICKS.includes(c?.pick)) errors.push(`${at} : pick inconnu ${c?.pick} (one ou many)`);
  const opts = Array.isArray(c?.options) ? c.options : [];
  if (!opts.length) errors.push(`${at} : au moins une option`);
  const ids = opts.map((o) => o?.id);
  if (new Set(ids).size !== ids.length) errors.push(`${at} : options en double`);
  for (const o of opts) {
    if (!nonEmpty(o?.id) || !nonEmpty(o?.label)) errors.push(`${at} : option sans id ou sans label`);
    if (o?.requires !== undefined && !Array.isArray(o.requires)) errors.push(`${at} : requires d'option doit être une liste`);
    validateFiles(o?.files, `${at}, option ${o?.id}`, errors);
  }
  const min = c?.pick === 'many' ? c.min ?? 0 : 1;
  if (c?.pick === 'many' && (!Number.isInteger(min) || min < 0 || min > opts.length)) errors.push(`${at} : min hors limites`);
  const defs = Array.isArray(c?.defaults) ? c.defaults : [];
  if (!defs.length || defs.at(-1)?.if) errors.push(`${at} : le dernier défaut doit être sans « if » (repli)`);
  for (const d of defs) {
    for (const [k, v] of Object.entries(d?.if ?? {})) {
      if (!(k in RULE_KEYS)) errors.push(`${at} : règle de défaut inconnue ${k}`);
      else if (RULE_KEYS[k] && !RULE_KEYS[k].includes(v)) errors.push(`${at} : valeur de règle inconnue ${k}=${v}`);
    }
    const then = d?.then;
    const list = c?.pick === 'one' ? (typeof then === 'string' ? [then] : null) : Array.isArray(then) ? then : null;
    if (!list || !list.every((x) => ids.includes(x)) || new Set(list).size !== list.length || list.length < min)
      errors.push(`${at} : défaut invalide ${JSON.stringify(then)}`);
  }
}

function validateInstallData(cat, errors) {
  const seen = new Set();
  const lists = [['framework', cat.frameworks ?? []], ['outil', cat.tools ?? []]];
  if (cat.tools !== undefined && !Array.isArray(cat.tools)) errors.push('tools : doit être une liste');
  for (const [kind, list] of lists) for (const d of Array.isArray(list) ? list : []) {
    const at = `${kind} ${d?.id ?? '?'}`;
    if (!nonEmpty(d?.id) || !nonEmpty(d?.label)) errors.push(`${at} : id et label obligatoires`);
    if (seen.has(d?.id)) errors.push(`${at} : identifiant en double`);
    seen.add(d?.id);
    if (d?.place !== undefined && !INSTALL_PLACES.includes(d.place)) errors.push(`${at} : place inconnue ${d.place} (game ou outside)`);
    if (d?.requires !== undefined && !Array.isArray(d.requires)) errors.push(`${at} : requires doit être une liste`);
    if (d?.nexus_id !== undefined && d.nexus_id !== null && !Number.isInteger(d.nexus_id)) errors.push(`${at} : nexus_id entier ou null`);
    validateFiles(d?.install?.files, at, errors);
  }
  for (const m of cat.mods) {
    if (m.install === undefined) continue;
    validateFiles(m.install.files, m.name, errors);
    const ch = m.install.choices ?? [];
    if (!Array.isArray(ch)) { errors.push(`${m.name} : install.choices doit être une liste`); continue; }
    const ids = ch.map((c) => c?.id);
    if (new Set(ids).size !== ids.length) errors.push(`${m.name} : points de choix en double`);
    for (const c of ch) validateChoice(c, m.name, errors);
  }
}

const langOf = (l) => String(l ?? '').toLowerCase().split(/[-_]/)[0] || null;
const filesOf = (files, place) => (files ?? []).map((f) => ({ to: f.to, what: f.what, place: f.place ?? place }));

// Un point de choix : le choix de l'utilisateur s'il est valide, sinon le défaut donné par la première règle qui
// s'applique (carte graphique, langue) ; la dernière règle, sans condition, sert de repli.
function resolveChoice(m, c, profile, ctx) {
  const ids = c.options.map((o) => o.id);
  const min = c.pick === 'many' ? c.min ?? 0 : 1;
  const asList = (v) => (c.pick === 'one' ? (typeof v === 'string' ? [v] : null) : Array.isArray(v) ? v : null);
  const valid = (l) => !!l && l.every((x) => ids.includes(x)) && new Set(l).size === l.length && l.length >= min && (c.pick === 'many' || l.length === 1);
  const facts = { gpu: ctx.gpuTier ?? null, lang: langOf(ctx.lang) };
  const rule = c.defaults.find((d) => !d.if || Object.entries(d.if).every(([k, v]) => facts[k] === v)) ?? c.defaults.at(-1);
  const byOrder = (l) => ids.filter((x) => l.includes(x));
  const def = byOrder(asList(rule.then));
  const raw = profile.installChoices?.[m.id]?.[c.id];
  const user = asList(raw);
  const userChoice = valid(user);
  const selected = userChoice ? byOrder(user) : def;
  return {
    mod: m.id, modName: m.name, id: c.id, label: c.label, question: c.question, pick: c.pick, min,
    demo: m.install.demo === true,
    options: c.options.map((o) => ({ id: o.id, label: o.label, pitch: o.pitch ?? '', requires: o.requires ?? [], files: filesOf(o.files, 'game'),
      selected: selected.includes(o.id), isDefaultOption: def.includes(o.id) })),
    selected, default: def, isDefault: selected.length === def.length && selected.every((x) => def.includes(x)),
    userChoice, ignored: raw !== undefined && !userChoice, why: rule.why ?? '', rule: rule.if ?? null,
  };
}

// Ce qui serait installé : points de choix résolus, outils requis (transitifs, dans l'ordre d'installation),
// éléments à installer (contrat repris par le gestionnaire de téléchargements) et récap par dossier.
// ctx = { gpuTier: 'normal' | 'premium' | null, lang: 'fr-FR'… }.
export function resolveInstall(idx, profile, ctx = {}) {
  const sel = (profile.selection ?? []).filter((id) => idx.mods.has(id));
  const haveDeps = new Set(profile.installedDeps ?? []);
  const haveMods = new Set(profile.installed ?? []);
  const reserves = [];
  const choices = [];
  const roots = [];
  const modItems = [];
  const unknownReq = [];
  for (const id of sel) {
    const m = idx.mods.get(id);
    const inst = m.install ?? null;
    const status = haveMods.has(id) ? 'installed' : 'to_install';
    const demo = inst?.demo === true;
    if (m.requires === null || m.requires === undefined) unknownReq.push(m.name);
    roots.push({ by: m.name, requires: m.requires ?? [] });
    modItems.push({ key: id, kind: 'mod', label: m.name, nexus_id: m.nexus_id ?? null, files: filesOf(inst?.files, 'game'), filesKnown: !!inst?.files?.length, demo, status });
    for (const c of inst?.choices ?? []) {
      const r = resolveChoice(m, c, profile, ctx);
      choices.push(r);
      for (const o of c.options.filter((x) => r.selected.includes(x.id))) {
        roots.push({ by: `${m.name} : ${o.label}`, requires: o.requires ?? [] });
        modItems.push({ key: `${id}#${c.id}=${o.id}`, kind: 'option', label: o.label, parentLabel: m.name, parent: id, choice: c.id,
          nexus_id: null, files: filesOf(o.files, 'game'), filesKnown: true, demo, status });
      }
    }
  }

  if (unknownReq.length) reserves.push(`${unknownReq.join(', ')} : on ne sait pas de quels outils ${unknownReq.length > 1 ? 'ils ont' : 'il a'} besoin (dépendances non renseignées)`);

  // Outils : parcours en profondeur, chaque outil placé après ceux dont il a besoin.
  const deps = new Map(), missing = new Map(), state = new Map(), order = [];
  const need = (id, by) => {
    const d = idx.deps.get(id);
    if (!d) {
      const x = missing.get(id) ?? { id, neededBy: [] };
      if (!x.neededBy.includes(by)) x.neededBy.push(by);
      missing.set(id, x);
      return;
    }
    if (!deps.has(id)) deps.set(id, { id, kind: d.kind, label: d.label, place: d.place, nexus_id: d.nexus_id ?? null, nexus_id_note: d.nexus_id_note ?? null,
      neededBy: [], status: haveDeps.has(id) ? 'installed' : 'to_install', files: filesOf(d.install?.files, d.place), demo: d.demo === true, filesDemo: d.install?.demo === true });
    const e = deps.get(id);
    if (!e.neededBy.includes(by)) e.neededBy.push(by);
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'visiting') { reserves.push(`${d.label} et ${by} ont besoin l'un de l'autre (boucle) : ordre d'installation à vérifier`); return; }
    state.set(id, 'visiting');
    for (const r of d.requires ?? []) need(r, d.label);
    state.set(id, 'done');
    order.push(id);
  };
  for (const r of roots) for (const id of r.requires) need(id, r.by);
  for (const x of missing.values()) reserves.push(`${x.id} : outil inconnu de la liste, nécessaire pour ${x.neededBy.join(', ')}`);

  const depList = order.map((id) => deps.get(id));
  const items = [
    ...depList.map((d) => ({ key: d.id, kind: d.kind, label: d.label, nexus_id: d.nexus_id, files: d.files, filesKnown: d.files.length > 0, demo: d.demo || d.filesDemo, status: d.status })),
    ...modItems,
  ];

  // Récap par dossier : dossiers du jeu, puis hors du jeu, puis ce qui sera trouvé en ouvrant l'archive.
  const groups = new Map(), detected = [];
  for (const it of items) {
    const from = it.kind === 'option' ? `${it.parentLabel} : ${it.label}` : it.label;
    if (it.kind !== 'option' && !it.files.length) { detected.push({ what: 'tout le contenu de l\'archive', from, status: it.status, demo: false }); continue; }
    for (const f of it.files) {
      const k = `${f.place}|${f.to}`;
      if (!groups.has(k)) groups.set(k, { folder: f.to, place: f.place, entries: [] });
      groups.get(k).entries.push({ what: f.what, from, status: it.status, demo: it.demo });
    }
  }
  const byFolder = [...groups.values()].sort((a, b) => INSTALL_PLACES.indexOf(a.place) - INSTALL_PLACES.indexOf(b.place) || a.folder.localeCompare(b.folder));
  if (detected.length) byFolder.push({ folder: null, place: 'detected', entries: detected });

  return { choices, deps: depList, items, byFolder, reserves, missing: [...missing.values()], demo: items.some((i) => i.demo) || choices.some((c) => c.demo) };
}

// ---------------------------------------------------------------- plan (lecture seule)

export function preparePlan(idx, profile, ctx = {}) {
  const cmp = compare(idx, profile.installed, profile.selection);
  const actions = [
    ...cmp.added.map((m) => ({ type: 'ajouter', mod: m })),
    ...cmp.removed.map((m) => ({ type: 'retirer', mod: m })),
    ...cmp.kept.map((m) => ({ type: 'conserver', mod: m })),
  ].map((a) => ({ ...a, name: modName(idx, a.mod), version: idx.mods.get(a.mod).release?.version ?? null, versionStatus: versionStatus(idx, a.mod, profile.build) }));
  const fw = new Map(idx.cat.frameworks.map((f) => [f.id, f]));
  const frameworks = [...new Set(profile.selection.flatMap((m) => idx.mods.get(m).requires ?? []))]
    .map((id) => ({ id, label: fw.get(id)?.label ?? id, neededBy: profile.selection.filter((m) => (idx.mods.get(m).requires ?? []).includes(id)).map((m) => modName(idx, m)) }));
  const pairs = pairsOf(idx, profile.selection);
  const blocking = [];
  const reserves = [];
  for (const m of profile.selection) {
    const v = versionStatus(idx, m, profile.build);
    if (v === 'unsupported') blocking.push(`${modName(idx, m)} ne marche pas avec la version ${profile.build} du jeu`);
    if (v === 'unknown') reserves.push(`${modName(idx, m)} : on ne sait pas s'il marche avec la version ${profile.build}`);
    if (idx.mods.get(m).requires === null || idx.mods.get(m).requires === undefined) reserves.push(`${modName(idx, m)} : on ne sait pas de quels outils il a besoin (dépendances)`);
  }
  for (const p of pairs) {
    if (p.tech === 'confirmed_conflict') blocking.push(`${modName(idx, p.a)} et ${modName(idx, p.b)} se disputent : ils ne marchent pas ensemble`);
    else if (p.tech !== 'tested_compatible' && p.tech !== 'author_declared_compatible')
      reserves.push(`${modName(idx, p.a)} et ${modName(idx, p.b)} : ${TECH[p.tech].label}`);
  }
  const g = groupReserve(idx, profile.selection);
  if (g && g.status !== 'tested_compatible') reserves.push(`Les ${profile.selection.length} mods ensemble : jamais testés tous ensemble`);
  return {
    fixture: idx.fixture,
    deployAllowed: false,
    deployReason: idx.fixture ? 'Données inventées pour la démo : rien ne sera installé.' : 'Version d\'essai : rien ne sera installé.',
    build: profile.build,
    actions, frameworks, blocking, reserves,
    install: resolveInstall(idx, profile, ctx),
    catalog_version: idx.cat.catalog_version,
    engine_version: ENGINE_VERSION,
  };
}
