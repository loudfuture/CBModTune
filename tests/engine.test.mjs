// Tests d'acceptation du moteur — cahier des charges §17.
// Lancer : node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../site/engine/engine.js';

const demo = () => E.indexCatalog(JSON.parse(fs.readFileSync(new URL('../site/data/catalog.demo.json', import.meta.url), 'utf8')));

// Catalogue synthétique minimal : capacités X, Y, Z ; mods A, B, C.
function mini({ mods = {}, relations = [], intent = null } = {}) {
  const caps = ['x', 'y', 'z'].map((id) => ({ id, domain: 'd', parent: null, label: id.toUpperCase(), vanilla: 0 }));
  const base = (id, claims, extra = {}) => ({ id, name: id, role: '', domains: ['d'], release: { version: '1', game_builds: null }, requires: [], tech_cost: 0.1, maintenance: 0.1, claims, ...extra });
  const defs = {
    A: base('A', [{ cap: 'x', op: 'add', level: 3, exposure: 'frequent' }]),
    B: base('B', [{ cap: 'y', op: 'add', level: 3, exposure: 'frequent' }]),
    C: base('C', [{ cap: 'x', op: 'add', level: 3, exposure: 'frequent' }]),
    ...mods,
  };
  return E.indexCatalog({
    fixture: true, catalog_version: 't', game: { builds: ['2.5'] }, frameworks: [],
    domains: [{ id: 'd', label: 'D', module: 'D', intent: intent ?? { label: 'i', caps: [{ cap: 'x', weight: 1, target: 3 }, { cap: 'y', weight: 1, target: 3 }] } }],
    capabilities: caps, mods: Object.values(defs), relations,
  });
}
const P = (o = {}) => ({ build: '2.5', installed: [], selection: [], pinned: [], excluded: [], ...o });

test('A couvre X, B couvre Y : A+B couvre X et Y, attribution à chacun', () => {
  const idx = mini();
  const L = E.effectiveLevels(idx, ['A', 'B']);
  assert.equal(L.get('x').level, 3);
  assert.equal(L.get('y').level, 3);
  assert.deepEqual(L.get('x').winners.map((w) => w.mod), ['A']);
  assert.deepEqual(L.get('y').winners.map((w) => w.mod), ['B']);
});

test('A et C couvrent X sans synergie : pas de double comptage, recoupement signalé', () => {
  const idx = mini();
  const L = E.effectiveLevels(idx, ['A', 'C']);
  assert.equal(L.get('x').level, 3, 'pas d\'addition des niveaux');
  assert.equal(L.get('x').overlap, true);
  const ev = E.evaluate(idx, { build: '2.5' }, ['A', 'C'], idx.domains.get('d').intent.caps);
  assert.equal(ev.C.low, 0.5);
  assert.deepEqual(ev.useless.sort(), ['A', 'C'], 'chacun est redondant avec l\'autre');
  const r = E.recommend(idx, P(), 'd');
  assert.ok(!(r.main.mods.includes('A') && r.main.mods.includes('C')), 'le combo retenu ne garde pas les deux');
  const loser = r.main.mods.includes('A') ? 'C' : 'A';
  assert.equal(r.decisions.get(loser).decision, 'redondant');
});

test('A remplace B mais B a Z exclusif : remplacement conditionnel, perte Z visible', () => {
  const idx = mini({
    mods: { B: { id: 'B', name: 'B', role: '', domains: ['d'], release: { version: '1', game_builds: null }, requires: [], tech_cost: 0.1, maintenance: 0.1,
      claims: [{ cap: 'x', op: 'add', level: 2, exposure: 'frequent' }, { cap: 'z', op: 'add', level: 2, exposure: 'rare' }] } },
    relations: [{ id: 'rep', participants: ['A', 'B'], kind: 'replaces', direction: 'A', scope: ['x'], reason: 'X déjà couvert', technical_status: 'unknown' }],
    intent: { label: 'i', caps: [{ cap: 'x', weight: 1, target: 3 }] },
  });
  const r = E.recommend(idx, P(), 'd');
  assert.ok(r.main.mods.includes('A'));
  const d = r.decisions.get('B');
  assert.equal(d.decision, 'remplacé');
  assert.match(d.text, /perdrait : z/i);
  const cmp = E.compare(idx, ['B'], ['A']);
  assert.ok(cmp.losses.some((l) => l.cap === 'z'), 'retirer B fait perdre Z');
});

test('Paires compatibles mais triple inconnu : pas de certification de l\'ensemble', () => {
  const ok = (id, a, b) => ({ id, participants: [a, b], kind: 'complements', scope: [], reason: 'ok', technical_status: 'tested_compatible' });
  const idx = mini({ relations: [ok('ab', 'A', 'B'), ok('ac', 'A', 'C'), ok('bc', 'B', 'C')] });
  const g = E.groupReserve(idx, ['A', 'B', 'C']);
  assert.equal(g.status, 'unknown');
  const plan = E.preparePlan(idx, P({ selection: ['A', 'B', 'C'] }));
  assert.ok(plan.reserves.some((r) => /les 3 mods ensemble/i.test(r)));
});

test('Conflit confirmé : combo exclu', () => {
  const idx = mini({ relations: [{ id: 'k', participants: ['A', 'B'], kind: 'technical', scope: [], reason: 'k', technical_status: 'confirmed_conflict' }] });
  const r = E.recommend(idx, P(), 'd');
  assert.ok(!(r.main.mods.includes('A') && r.main.mods.includes('B')));
  assert.ok(r.skippedConflicts.length > 0);
  const ev = E.evaluate(idx, { build: '2.5' }, ['A', 'B'], idx.domains.get('d').intent.caps);
  assert.equal(ev.score, null, 'aucune note pour un combo bloqué');
  assert.equal(ev.blockers[0].type, 'conflict');
});

test('Version du jeu incompatible : candidat bloqué, aucune note ne contourne', () => {
  const idx = mini({ mods: { A: { id: 'A', name: 'A', role: '', domains: ['d'], release: { version: '1', game_builds: ['2.1'] }, requires: [], tech_cost: 0, maintenance: 0, claims: [{ cap: 'x', op: 'add', level: 3, exposure: 'frequent' }] } } });
  const r = E.recommend(idx, P(), 'd');
  assert.ok(!r.main.mods.includes('A'));
  assert.equal(r.decisions.get('A').decision, 'incompatible');
});

test('Support inconnu (même récent) : statut inconnu, jamais compatible', () => {
  const idx = mini();
  assert.equal(E.versionStatus(idx, 'A', '2.5'), 'unknown');
  assert.equal(E.pairStatus(idx, 'A', 'B').tech, 'unknown');
  assert.equal(E.pairStatus(idx, 'A', 'B').documented, false);
});

test('Mod épinglé : conservé, conflit explicite si solution impossible', () => {
  const idx = mini({ relations: [{ id: 'k', participants: ['A', 'B'], kind: 'technical', scope: [], reason: 'k', technical_status: 'confirmed_conflict' }] });
  const r = E.recommend(idx, P({ pinned: ['A', 'B'], selection: ['A', 'B'] }), 'd');
  // Les deux épinglés sont en conflit : aucun combo viable, le conflit est remonté, pas contourné.
  assert.equal(r.evaluated, 0);
  assert.ok(r.skippedConflicts.every((s) => s.conflict.tech === 'confirmed_conflict'));
  const r2 = E.recommend(idx, P({ pinned: ['B'], selection: ['B'] }), 'd');
  assert.ok(r2.main.mods.includes('B'), 'l\'épinglé reste');
  assert.equal(r2.decisions.get('A').decision, 'incompatible');
});

test('Retrait d\'un mod qui apporte une capacité : delta négatif visible', () => {
  const idx = mini();
  const cmp = E.compare(idx, ['A', 'B'], ['B']);
  const x = cmp.rows.find((r) => r.cap === 'x');
  assert.equal(x.delta, -3);
  assert.equal(x.direction, 'down');
});

test('Preuves manquantes : niveau inconnu = fourchette, jamais un faux zéro', () => {
  const idx = mini({ mods: { C: { id: 'C', name: 'C', role: '', domains: ['d'], release: { version: '1', game_builds: null }, requires: [], tech_cost: null, maintenance: 0, claims: [{ cap: 'y', op: 'add', level: null }] } } });
  const L = E.effectiveLevels(idx, ['C']);
  assert.equal(L.get('y').level, null);
  assert.equal(L.get('y').low, 0);
  assert.equal(L.get('y').high, 3);
  const ev = E.evaluate(idx, { build: '2.5' }, ['C'], idx.domains.get('d').intent.caps);
  assert.ok(ev.C.low < ev.C.high, 'couverture en intervalle');
  assert.equal(ev.C.exact, false);
  assert.ok(ev.score.low < ev.score.high, 'note en intervalle');
  assert.ok(ev.P.high > ev.P.low, 'coût technique inconnu = intervalle');
});

test('B plus complet mais hors besoin et coûteux : A reste recommandé', () => {
  const idx = mini({
    mods: { B: { id: 'B', name: 'B', role: '', domains: ['d'], release: { version: '1', game_builds: null }, requires: [], tech_cost: 1, maintenance: 1,
      claims: [{ cap: 'x', op: 'add', level: 3, exposure: 'frequent' }, { cap: 'z', op: 'add', level: 3, exposure: 'frequent' }] } },
    intent: { label: 'i', caps: [{ cap: 'x', weight: 1, target: 3 }] },
  });
  const r = E.recommend(idx, P(), 'd');
  assert.ok(r.main.mods.includes('A') && !r.main.mods.includes('B'));
});

test('Baseline vanilla / actuel : deltas cohérents', () => {
  const idx = mini();
  const vanilla = E.compare(idx, [], ['A', 'B']);
  const actuel = E.compare(idx, ['A'], ['A', 'B']);
  assert.equal(vanilla.rows.find((r) => r.cap === 'x').delta, 3);
  assert.equal(actuel.rows.find((r) => r.cap === 'x').delta, 0, 'X déjà présent dans le profil actuel');
  assert.equal(actuel.rows.find((r) => r.cap === 'y').delta, 3);
});

test('Fixture : déploiement interdit', () => {
  const plan = E.preparePlan(demo(), P({ selection: ['nexus:cyberpunk2077:10395'] }));
  assert.equal(plan.fixture, true);
  assert.equal(plan.deployAllowed, false);
});

test('Catalogue invalide refusé (fixture manquante, niveau hors échelle)', () => {
  assert.throws(() => E.indexCatalog({ catalog_version: 'x', domains: [], capabilities: [], mods: [], relations: [] }), /fixture/);
  assert.throws(() => mini({ mods: { A: { id: 'A', name: 'A', role: '', domains: ['d'], release: {}, requires: [], claims: [{ cap: 'x', op: 'add', level: 7 }] } } }), /hors échelle/);
});

test('Synergie documentée : n\'étend la couverture que si les deux mods sont présents', () => {
  const idx = mini({ relations: [{ id: 's', participants: ['A', 'B'], kind: 'synergy', scope: ['z'], reason: 's', effect: { cap: 'z', level: 2, exposure: 'frequent' }, technical_status: 'conditional' }] });
  assert.equal(E.effectiveLevels(idx, ['A']).get('z').level, 0);
  assert.equal(E.effectiveLevels(idx, ['A', 'B']).get('z').level, 2);
});

// --- Catalogue de démonstration : comportements visibles dans l'interface

test('Démo Population : combo court retenu, Street Life écarté, raison lisible, Reinforcements bloqué', () => {
  const idx = demo();
  const r = E.recommend(idx, P({ pinned: ['nexus:cyberpunk2077:35436'], selection: ['nexus:cyberpunk2077:35436'] }), 'population');
  assert.deepEqual(r.main.mods.map((m) => E.modName(idx, m)).sort(), ['Crowd Gangers', 'Night City Alive']);
  assert.match(r.decisions.get('nexus:cyberpunk2077:40195').why, /ne vaut pas le coup/);
  assert.equal(r.decisions.get('nexus:cyberpunk2077:24243').decision, 'incompatible');
});

test('Démo Factions : Faction Extinction remplacé avec perte visible', () => {
  const idx = demo();
  const r = E.recommend(idx, P(), 'factions');
  const d = r.decisions.get('nexus:cyberpunk2077:27507');
  assert.equal(d.decision, 'remplacé');
  assert.match(d.text, /perdrait/);
});

test('Recalcul d\'un module en moins de 300 ms', () => {
  const idx = demo();
  const t = performance.now();
  for (const d of ['population', 'relations', 'factions']) E.recommend(idx, P(), d);
  assert.ok(performance.now() - t < 300);
});

test('Recommandation stable : appliquer les combos retenus ne change pas les recommandations', () => {
  const idx = demo();
  const AIC = 'nexus:cyberpunk2077:35436';
  const prof = P({ pinned: [AIC], selection: [AIC], installed: [AIC] });
  const domains = ['relations', 'population', 'factions', 'evenements', 'criminalite', 'carriere', 'combat'];
  for (const d of domains) {
    const mine = E.modulesMods(idx, d);
    prof.selection = [...new Set([...prof.selection.filter((x) => !mine.includes(x)), ...E.recommend(idx, prof, d).main.mods])];
  }
  for (const d of domains) {
    const mine = E.modulesMods(idx, d);
    const sel = prof.selection.filter((x) => mine.includes(x)).sort();
    assert.deepEqual(E.recommend(idx, prof, d).main.mods.slice().sort(), sel, `module ${d} stable`);
  }
});

const N = (n) => `nexus:cyberpunk2077:${n}`;

test('Graphismes : trois modes valides, du plus léger au plus complet', () => {
  const idx = demo();
  const modes = idx.domains.get('graphismes').modes;
  assert.deepEqual(modes.map((m) => m.name), ['Essential', 'Premium Normal', 'Premium Full']);
  assert.equal(modes[0].gpu, 'normal');
  assert.ok(!modes[0].mods.some((x) => x.mod === N(10490)), 'Essential : pas de path tracing obligatoire (Ultra Plus X absent)');
  const ids = (m) => m.mods.map((x) => x.mod);
  assert.ok(ids(modes[0]).every((id) => ids(modes[1]).includes(id)) && ids(modes[1]).every((id) => ids(modes[2]).includes(id)), 'chaque mode inclut le précédent');
  for (const m of idx.cat.mods.filter((x) => x.domains.includes('graphismes'))) assert.ok(m.visual?.impact >= 1 && m.visual.impact <= 10, `${m.name} : impact /10`);
});

test('Graphismes : les variantes changent les niveaux (HD Reworked Ultra, Nova City 2 No Custom Rain)', () => {
  const idx = demo();
  const HDR = N(7652), NC2 = N(12490), RAIN = N(13483);
  assert.equal(E.effectiveLevels(idx, [HDR], { [HDR]: 'Balanced' }).get('graphics.textures').level, 2);
  assert.equal(E.effectiveLevels(idx, [HDR], { [HDR]: 'Ultra' }).get('graphics.textures').level, 3);
  // Mode Full : la pluie vient de Nova Rain seul ; Nova City 2 en No Custom Rain ne la touche plus.
  const L = E.effectiveLevels(idx, [NC2, RAIN], { [NC2]: 'No Custom Rain' }).get('graphics.rain');
  assert.equal(L.level, 3);
  assert.deepEqual(L.contributors.map((c) => c.mod), [RAIN]);
  // Pas d'addition naïve : deux mods sur les textures donnent le max, pas la somme.
  assert.equal(E.effectiveLevels(idx, [HDR, N(13372)], { [HDR]: 'Ultra' }).get('graphics.textures').level, 3);
});

test('Plus de « non évalué » dans le catalogue : niveaux et coûts renseignés, chaque module a un objectif', () => {
  const idx = demo();
  for (const m of idx.cat.mods) {
    assert.ok(m.claims.every((c) => c.level !== null), `${m.name} : niveau manquant`);
    assert.ok(m.tech_cost !== null && m.tech_cost !== undefined, `${m.name} : coût manquant`);
  }
  for (const d of idx.cat.domains) if (E.modulesMods(idx, d.id).length) assert.ok(d.intent, `${d.id} : objectif manquant`);
});

test('Preset ESSENTIALS : impose la liste des mods, la sélection reste automatique', () => {
  const idx = demo();
  const pr = idx.cat.presets.find((p) => p.name === 'ESSENTIALS');
  const ids = [35436, 34409, 27625, 10395, 38686, 40937, 7233, 40195, 24243, 29008, 27507, 35847].map((n) => `nexus:cyberpunk2077:${n}`).sort();
  assert.deepEqual([...pr.mods].sort(), ids, 'les 12 mods d\'origine, aucun mod d\'exemple');
  const prof = P({ pool: pr.mods });
  // Population : le moteur choisit toujours le combo court, pas « tous les mods ».
  const pop = E.recommend(idx, prof, 'population');
  assert.deepEqual(pop.main.mods.map((m) => E.modName(idx, m)).sort(), ['Crowd Gangers', 'Night City Alive']);
});

test('Preset COMPLETE : les 18 mods étudiés, chacun avec son évaluation ; chaque module retient au moins un mod', () => {
  const idx = demo();
  const pr = idx.cat.presets.find((p) => p.name === 'COMPLETE');
  const real = idx.cat.mods.filter((m) => m.study).map((m) => m.id).sort();
  assert.equal(pr.mods.length, 18);
  assert.deepEqual([...pr.mods].sort(), real);
  for (const id of pr.mods) assert.ok(idx.mods.get(id).study?.innovation, `évaluation manquante : ${id}`);
  const prof = P({ pool: pr.mods });
  for (const d of ['population', 'relations', 'factions', 'criminalite', 'carriere', 'combat']) {
    assert.ok(E.recommend(idx, prof, d).main.mods.length > 0, `module ${d} vide`);
  }
});

test('Combo vide : aucune preuve, il ne gagne pas par défaut contre un mod utile', () => {
  const idx = mini();
  const ev = E.evaluate(idx, { build: '2.5' }, [], idx.domains.get('d').intent.caps);
  assert.equal(ev.E, 0);
});

test('Ajoutable / à éviter : chaque mod non retenu est classé par rapport au combo actuel', () => {
  const idx = demo();
  const AIC = 'nexus:cyberpunk2077:35436';
  const r = E.recommend(idx, P({ pinned: [AIC], selection: [AIC] }), 'population');
  const d = (n) => r.decisions.get(`nexus:cyberpunk2077:${n}`);
  assert.equal(d(40195).fit, 'addable', 'Street Life : ajoutable (comportements de foule, apport propre)');
  assert.ok(E.recommend(idx, P(), 'evenements').main.mods.includes('nexus:cyberpunk2077:40937'), 'World Events retenu dans Événements');
  assert.equal(d(7233).decision, 'redondant', 'The Gangs of Night City : gangs déjà couverts');
  assert.equal(d(24243).decision, 'incompatible', 'Reinforcements : version 2.5');
  for (const dom of ['population', 'relations', 'factions', 'evenements', 'criminalite', 'carriere', 'combat']) {
    const rr = E.recommend(idx, P({ pinned: [AIC], selection: [AIC] }), dom);
    for (const [, x] of rr.decisions) assert.ok(['retained', 'addable', 'avoid', 'excluded'].includes(x.fit), `${dom} : fit manquant`);
  }
  const f = E.recommend(idx, P(), 'factions');
  assert.equal(f.decisions.get('nexus:cyberpunk2077:27507').fit, 'avoid', 'Faction Extinction remplacé : à éviter');
});

test('Apport d\'un mod : points gagnés en le cochant, perdus en le retirant ; bloqué si incompatible', () => {
  const idx = demo();
  const NCA = 'nexus:cyberpunk2077:10395', CG = 'nexus:cyberpunk2077:38686', RF = 'nexus:cyberpunk2077:24243', TG = 'nexus:cyberpunk2077:7233';
  const prof = P({ selection: [NCA, CG] });
  const kept = E.modContribution(idx, prof, 'population', NCA);
  assert.ok(kept.checked && kept.delta > 0, 'Night City Alive coché : le retirer coûte des points');
  assert.ok(!E.modContribution(idx, prof, 'population', TG).checked);
  assert.ok(E.modContribution(idx, prof, 'population', TG).delta <= 0, 'The Gangs of Night City redondant : n\'ajoute rien');
  assert.ok(E.modContribution(idx, prof, 'population', RF).blocked, 'Reinforcements : version 2.5 non prise en charge');
  // Un mod bloquant coché ne contamine pas l'apport des autres.
  const withBad = P({ selection: [NCA, CG, RF] });
  assert.ok(E.modContribution(idx, withBad, 'population', NCA).delta > 0, 'Night City Alive garde son apport malgré Reinforcements coché');
});

test('Liste élargie : les mods demandés sont dans le catalogue, chacun dans un module', () => {
  const idx = demo();
  for (const n of ['Dark Future', 'Complete Third-person Overhaul', 'Let There Be Flight', 'Enemies of Night City', 'Vehicle Theft and Stock Market', 'Stealthrunner', 'Join Trauma Team', 'Wannabe Edgerunner', 'Vehicle Systems Simulation']) {
    const m = idx.cat.mods.find((x) => x.name === n);
    assert.ok(m, `${n} absent`);
    assert.ok(idx.domains.get(m.domains[0]).intent, `${n} : module sans objectif`);
  }
});
