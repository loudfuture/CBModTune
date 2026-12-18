// Moteur et catalogue en anglais (langue par défaut, spec §20 point 37).
// Sous Node sans localStorage, la langue est l'anglais ; useLang('fr') sert à vérifier le retour au français.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../site/engine/engine.js';
import { useLang } from '../site/js/i18n.js';

const raw = () => JSON.parse(fs.readFileSync(new URL('../site/data/catalog.demo.json', import.meta.url), 'utf8'));
const demo = () => E.indexCatalog(raw());
const P = (o = {}) => ({ build: '2.5', installed: [], selection: [], pinned: [], excluded: [], ...o });
// Lettres accentuées du français : aucune ne doit rester dans une phrase anglaise (les noms de mods n'en ont pas).
const FRENCH = /[àâçéèêëîïôûùüÿœ]/i;

function mini({ mods = {}, relations = [], intent = null } = {}) {
  const caps = ['x', 'y', 'z'].map((id) => ({ id, domain: 'd', parent: null, label: `Capacité ${id}`, label_en: `Feature ${id}`, vanilla: 0 }));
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

test('anglais par défaut : niveaux, notes, états techniques et relations', () => {
  useLang(null);
  assert.deepEqual([0, 1, 2, 3].map(E.levelLabel), ['None', 'Basic', 'Boosted', 'Max']);
  assert.equal(E.levelLabel(null), 'not rated yet');
  assert.equal(E.levelTerm(3), 'major');
  assert.equal(E.scoreWord({ low: 90, high: 90 }), 'excellent');
  assert.equal(E.scoreWord({ low: 72, high: 74 }), 'very good');
  assert.equal(E.fmtScore(null), 'no score');
  assert.equal(E.TECH.unknown.label, 'never tested together');
  assert.equal(E.TECH.confirmed_conflict.term, 'confirmed conflict');
  assert.equal(E.RELATION_KINDS.overlap.label, 'partly do the same thing');
  assert.equal(E.EXPOSURE_LABELS.occasional, 'now and then');
});

test('la langue se lit à chaque appel, pas au chargement du module', () => {
  useLang('fr');
  assert.equal(E.TECH.unknown.label, 'jamais testés ensemble');
  assert.equal(E.levelLabel(2), 'Boosté');
  assert.equal(E.LEVEL_LABELS[2], 'Boosté');
  useLang('en');
  assert.equal(E.TECH.unknown.label, 'never tested together');
  assert.equal(E.LEVEL_LABELS[2], 'Boosted');
  assert.deepEqual([...E.LEVEL_LABELS], ['None', 'Basic', 'Boosted', 'Max']);
  useLang(null);
});

test('capLabel : label_en en anglais, label en français', () => {
  const idx = mini();
  useLang(null);
  assert.equal(E.capLabel(idx, 'x'), 'Feature x');
  useLang('fr');
  assert.equal(E.capLabel(idx, 'x'), 'Capacité x');
  useLang(null);
});

test('capLower : libellé en milieu de phrase, sigles anglais gardés (« enemy AI », pas « enemy ai »)', () => {
  const idx = demo();
  useLang(null);
  assert.equal(E.capLower(idx, 'combat.ai'), 'enemy AI');
  assert.equal(E.capLower(idx, 'relations.dialogue.generative'), 'AI-generated dialogue');
  assert.equal(E.capLower(idx, 'population.gangs.motorized'), 'gangs in cars');
  useLang('fr');
  assert.equal(E.capLower(idx, 'combat.ai'), 'intelligence des ennemis');
  useLang(null);
});

test('liste de noms en anglais : virgules puis « and »', () => {
  useLang(null);
  const caps = ['x'].map((id) => ({ id, domain: 'd', label: 'X', label_en: 'Feature x', vanilla: 0 }));
  const m = (id, level) => ({ id, name: id, role: '', domains: ['d'], release: { version: '1', game_builds: null }, requires: [], tech_cost: 0.1,
    claims: [{ cap: 'x', op: 'add', level, exposure: 'frequent' }] });
  const idx = E.indexCatalog({ fixture: true, catalog_version: 't', game: { builds: ['2.5'] }, frameworks: [],
    domains: [{ id: 'd', label: 'D', module: 'D', intent: { label: 'i', caps: [{ cap: 'x', weight: 1, target: 3 }] } }],
    capabilities: caps, mods: [m('A', 3), m('B', 3), m('C', 3), m('Z', 2)], relations: [] });
  const r = E.recommend(idx, { build: '2.5', installed: [], selection: [], pinned: ['A', 'B', 'C'], excluded: [] }, 'd');
  assert.match(r.decisions.get('Z').text, /^A, B and C already do its main job \(feature x\)/);
});

test('raisons du moteur en anglais : remplacé (avec perte), redondant', () => {
  useLang(null);
  const idx = mini({
    mods: { B: { id: 'B', name: 'B', role: '', domains: ['d'], release: { version: '1', game_builds: null }, requires: [], tech_cost: 0.1, maintenance: 0.1,
      claims: [{ cap: 'x', op: 'add', level: 2, exposure: 'frequent' }, { cap: 'z', op: 'add', level: 2, exposure: 'rare' }] } },
    relations: [{ id: 'rep', participants: ['A', 'B'], kind: 'replaces', direction: 'A', scope: ['x'], reason: 'X déjà couvert', reason_en: 'X already covered', technical_status: 'unknown' }],
    intent: { label: 'i', caps: [{ cap: 'x', weight: 1, target: 3 }] },
  });
  const r = E.recommend(idx, P(), 'd');
  const d = r.decisions.get('B');
  assert.equal(d.decision, 'remplacé', 'les identifiants de décision ne changent pas');
  assert.equal(d.text, 'replaced by A: X already covered; you would lose: feature z (Boosted → None, base game: None)');

  const red = E.recommend(mini(), P(), 'd');
  const loser = red.main.mods.includes('A') ? 'C' : 'A';
  const winner = loser === 'A' ? 'C' : 'A';
  assert.equal(red.decisions.get(loser).decision, 'redondant');
  assert.equal(red.decisions.get(loser).text, `${winner} already does its main job (feature x); it can take another mod's place in another option`);
});

test('blocages et réserves du plan en anglais', () => {
  useLang(null);
  const ok = (id, a, b) => ({ id, participants: [a, b], kind: 'complements', scope: [], reason: 'ok', technical_status: 'tested_compatible' });
  const plan = E.preparePlan(mini({ relations: [ok('ab', 'A', 'B'), ok('ac', 'A', 'C'), ok('bc', 'B', 'C')] }), P({ selection: ['A', 'B', 'C'] }));
  assert.ok(plan.reserves.includes('The 3 mods together: never all tested together'), plan.reserves.join(' | '));
  assert.ok(plan.reserves.includes('A: unknown if it works with version 2.5'));
  const k = mini({ relations: [{ id: 'k', participants: ['A', 'B'], kind: 'technical', scope: [], reason: 'k', technical_status: 'confirmed_conflict' }] });
  const ev = E.evaluate(k, { build: '2.5' }, ['A', 'B'], k.domains.get('d').intent.caps);
  assert.equal(ev.blockers[0].text, "A and B clash: they don't work together");
  assert.equal(E.preparePlan(k, P()).deployReason, 'Made-up sample data: nothing will be installed.');
});

test('installation : libellés, questions, raisons et fichiers en anglais (_en), en français sinon', () => {
  const idx = E.indexCatalog({
    fixture: true, catalog_version: 't', game: { builds: ['2.5'] }, frameworks: [],
    tools: [{ id: 'runner', label: 'Moteur local', label_en: 'Local engine', place: 'outside', install: { files: [{ to: 'tools/runner', what: 'le moteur', what_en: 'the engine' }] } }],
    domains: [{ id: 'd', label: 'D', module: 'D' }],
    capabilities: [{ id: 'x', domain: 'd', label: 'X', vanilla: 0 }],
    mods: [{ id: 'M', name: 'Mod M', role: '', domains: ['d'], release: { version: '1', game_builds: null }, requires: null, tech_cost: 0.1,
      claims: [{ cap: 'x', op: 'add', level: 3, exposure: 'frequent' }],
      install: { choices: [{ id: 'brain', label: 'Cerveau', label_en: 'Brain', question: 'Où ?', question_en: 'Where?', pick: 'one', options: [
        { id: 'cloud', label: 'En ligne', label_en: 'Online', pitch: 'clé', pitch_en: 'key' },
        { id: 'local', label: 'Sur ton PC', label_en: 'On your PC', pitch: 'gros', pitch_en: 'heavy', requires: ['runner'], files: [{ to: 'r6/M', what: 'réglages', what_en: 'settings' }] },
      ], defaults: [{ then: 'local', why: 'marche', why_en: 'works' }] }] } }],
    relations: [],
  });
  useLang(null);
  const r = E.resolveInstall(idx, P({ selection: ['M'] }), {});
  const c = r.choices[0];
  assert.deepEqual([c.label, c.question, c.why], ['Brain', 'Where?', 'works']);
  assert.deepEqual(c.options.map((o) => [o.label, o.pitch]), [['Online', 'key'], ['On your PC', 'heavy']]);
  assert.deepEqual(r.deps.map((d) => [d.label, d.neededBy]), [['Local engine', ['Mod M: On your PC']]]);
  assert.ok(r.items.some((i) => i.kind === 'option' && i.label === 'On your PC'));
  assert.ok(r.byFolder.some((f) => f.folder === 'r6/M' && f.entries[0].what === 'settings' && f.entries[0].from === 'Mod M: On your PC'));
  assert.ok(r.byFolder.some((f) => f.folder === 'tools/runner' && f.entries[0].what === 'the engine'));
  assert.ok(r.byFolder.some((f) => f.place === 'detected' && f.entries[0].what === "everything in the archive"));
  assert.deepEqual(r.reserves, ["Mod M: we don't know which tools it needs (dependencies not filled in)"]);
  useLang('fr');
  const f = E.resolveInstall(idx, P({ selection: ['M'] }), {});
  assert.deepEqual([f.choices[0].label, f.choices[0].why, f.deps[0].label], ['Cerveau', 'marche', 'Moteur local']);
  useLang(null);
});

test('démo en anglais : aucune raison de mod ni explication ne reste en français', () => {
  useLang(null);
  const idx = demo();
  const AIC = 'nexus:cyberpunk2077:35436';
  const prof = P({ pinned: [AIC], selection: [AIC] });
  const seen = [];
  for (const d of idx.cat.domains.filter((x) => x.intent && x.decision !== 'modes')) {
    const r = E.recommend(idx, prof, d.id);
    for (const dec of r.decisions.values()) seen.push(dec.text, dec.why ?? '');
    for (const e of [r.main, ...r.alternatives]) for (const b of e?.blockers ?? []) seen.push(b.text);
  }
  const plan = E.preparePlan(idx, P({ selection: idx.cat.mods.map((m) => m.id) }), { gpuTier: 'premium', lang: 'en-US' });
  seen.push(...plan.blocking, ...plan.reserves, plan.deployReason, ...plan.install.reserves);
  for (const c of plan.install.choices) seen.push(c.label, c.question, c.why, ...c.options.flatMap((o) => [o.label, o.pitch]));
  for (const g of plan.install.byFolder) for (const e of g.entries) seen.push(e.what, e.from);
  for (const d of plan.install.deps) seen.push(d.label, ...d.neededBy);
  const french = seen.filter((s) => FRENCH.test(s));
  assert.deepEqual(french, []);
  assert.ok(seen.length > 50);
});

// ---------------------------------------------------------------- catalogue : chaque texte visible a sa version anglaise
// Champs traduits (convention docs/modele-donnees.md) : la clé <champ>_en suit immédiatement <champ>.
// Restent tels quels (noms propres ou codes) : mods[].name, frameworks[].label, presets[].name, variants[].name,
// game.name, visual.fps / visual.vram (valeurs codées, traduites par l'interface), study.source, notice, study_scale.
function visibleFields(c) {
  const out = [];
  const add = (obj, field, where) => { if (obj && obj[field] !== undefined && obj[field] !== null) out.push({ obj, field, where }); };
  const files = (fs, where) => (fs ?? []).forEach((f, i) => add(f, 'what', `${where}.files[${i}]`));
  for (const f of c.frameworks ?? []) { add(f, 'nexus_id_note', `framework ${f.id}`); files(f.install?.files, `framework ${f.id}`); }
  for (const t of c.tools ?? []) { add(t, 'label', `tool ${t.id}`); files(t.install?.files, `tool ${t.id}`); }
  for (const d of c.domains) {
    for (const k of ['label', 'module']) add(d, k, `domain ${d.id}`);
    add(d.intent, 'label', `domain ${d.id}.intent`);
    for (const m of d.modes ?? []) {
      for (const k of ['name', 'label', 'summary']) add(m, k, `mode ${m.id}`);
      for (const x of m.mods) add(x, 'conditional', `mode ${m.id} ${x.mod}`);
    }
  }
  for (const k of c.capabilities) { add(k, 'label', `cap ${k.id}`); add(k, 'anchors', `cap ${k.id}`); }
  for (const m of c.mods) {
    const at = `mod ${m.name}`;
    add(m, 'role', at); add(m, 'note', at);
    add(m.study, 'innovation', `${at}.study`); add(m.study, 'value', `${at}.study`);
    add(m.visual, 'improves', `${at}.visual`);
    for (const v of m.variants ?? []) add(v, 'note', `${at} variant ${v.name}`);
    files(m.install?.files, at);
    for (const ch of m.install?.choices ?? []) {
      add(ch, 'label', `${at} choice ${ch.id}`); add(ch, 'question', `${at} choice ${ch.id}`);
      for (const o of ch.options) { add(o, 'label', `${at} option ${o.id}`); add(o, 'pitch', `${at} option ${o.id}`); files(o.files, `${at} option ${o.id}`); }
      ch.defaults.forEach((d, i) => add(d, 'why', `${at} choice ${ch.id} default ${i}`));
    }
  }
  for (const r of c.relations) add(r, 'reason', `relation ${r.id}`);
  for (const p of c.presets ?? []) add(p, 'description', `preset ${p.id}`);
  return out;
}

test('catalogue : chaque texte visible a son _en non vide, placé juste après le champ français', () => {
  const c = raw();
  assert.equal(c.fixture, true);
  const fields = visibleFields(c);
  assert.ok(fields.length >= 300, `${fields.length} champs seulement`); // 325 aujourd'hui (une liste d'ancres compte pour un)
  const bad = [];
  for (const { obj, field, where } of fields) {
    const fr = obj[field], en = obj[`${field}_en`];
    const keys = Object.keys(obj);
    if (keys[keys.indexOf(field) + 1] !== `${field}_en`) { bad.push(`${where} : ${field}_en absent ou mal placé`); continue; }
    if (Array.isArray(fr)) {
      if (!Array.isArray(en) || en.length !== fr.length || en.some((s, i) => typeof s !== 'string' || (fr[i] !== '' && !s.trim()))) bad.push(`${where} : ${field}_en incomplet`);
    } else if (typeof en !== 'string' || !en.trim()) bad.push(`${where} : ${field}_en vide`);
    else if (FRENCH.test(en)) bad.push(`${where} : ${field}_en encore en français (${en})`);
  }
  assert.deepEqual(bad, []);
});

test('catalogue : niveaux en anglais lisibles par loc (anchors_en), rien de « vérifié » affirmé', () => {
  const c = raw();
  const gangs = c.capabilities.find((k) => k.id === 'population.gangs.motorized');
  assert.equal(gangs.label_en, 'Gangs in cars');
  assert.equal(gangs.anchors_en.length, 4);
  const texts = visibleFields(c).flatMap(({ obj, field }) => [].concat(obj[`${field}_en`]));
  assert.deepEqual(texts.filter((s) => /\b(verified|certified|guaranteed)\b/i.test(s)), []);
  const modules = Object.fromEntries(c.domains.map((d) => [d.id, d.label_en]));
  assert.equal(modules.population, 'People & gangs');
  assert.equal(modules.graphismes, 'Graphics');
  assert.deepEqual(c.domains.find((d) => d.modes).modes.map((m) => m.name_en), ['Nice', 'Superb', 'Spectacular']);
});
