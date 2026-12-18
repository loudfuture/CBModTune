// Onglet Téléchargements par loadout (spec §20 point 39) : regroupement, avancement d'un groupe, pause / reprise.
// Logique pure : site/js/dl-core.js (et rowStatus / buildCurlConfig de downloads.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  groupOf, groupItems, itemPercent, groupProgress, controls, resumePlan, resumeFailed, readPause, GROUP_ORDER,
} from '../site/js/dl-core.js';
import { rowStatus, buildCurlConfig } from '../site/js/downloads.js';

const mod = (key, extra = {}) => ({ key, kind: 'mod', label: key, nexusId: 1, ...extra });
const fw = (key, extra = {}) => ({ key: `fw:${key}`, kind: 'framework', label: key, nexusId: 2, ...extra });

test('groupOf : le groupe donné par main.js, sinon outil pour un framework, « autre » pour un lien nxm, preset pour un mod', () => {
  assert.equal(groupOf(mod('a', { group: 'graphics' })), 'graphics');
  assert.equal(groupOf(fw('cet')), 'tools');
  assert.equal(groupOf({ key: 'nxm:99', kind: 'mod', nexusId: 99 }), 'other');
  assert.equal(groupOf(mod('a')), 'preset');
  assert.equal(groupOf(mod('a', { group: 'n-importe-quoi' })), 'preset', 'un groupe inconnu retombe sur preset');
});

test('groupItems : preset, graphismes, outils puis autres ; groupes vides absents ; nom repris du premier élément', () => {
  const items = [
    fw('cet', { group: 'tools' }),
    mod('a', { group: 'preset', groupName: 'ESSENTIALS' }),
    mod('g1', { group: 'graphics', groupName: 'Beau' }),
    mod('b', { group: 'preset', groupName: 'ESSENTIALS' }),
    { key: 'nxm:5', kind: 'mod', nexusId: 5 },
  ];
  const g = groupItems(items);
  assert.deepEqual(g.map((x) => x.id), ['preset', 'graphics', 'tools', 'other']);
  assert.deepEqual(g[0].items.map((i) => i.key), ['a', 'b'], 'ordre de la liste gardé dans un groupe');
  assert.equal(g[0].name, 'ESSENTIALS');
  assert.equal(g[1].name, 'Beau');
  assert.equal(g[2].name, '');
  assert.deepEqual(groupItems([mod('a', { group: 'graphics', groupName: 'Superbe' })]).map((x) => x.id), ['graphics']);
  assert.deepEqual(groupItems([]), []);
  assert.deepEqual(GROUP_ORDER, ['preset', 'graphics', 'tools', 'other']);
});

test('itemPercent : prêt = 100 ; sinon moyenne des fichiers cochés (fichier terminé = 100) ; rien commencé = 0', () => {
  assert.equal(itemPercent('done', []), 100);
  assert.equal(itemPercent('link-ready', []), 100);
  assert.equal(itemPercent('downloading', [{ status: 'done' }, { status: 'downloading', progress: 50 }]), 75);
  assert.equal(itemPercent('paused', [{ status: 'queued', progress: 40 }]), 40, 'un fichier en pause garde son avancement affiché');
  assert.equal(itemPercent('idle', [{ status: 'idle', progress: null }]), 0);
  assert.equal(itemPercent('idle', []), 0);
});

test('groupProgress : « N / M prêts » sur les éléments qui ont un lien Nexus ; barre = moyenne ; complet seulement si tout est prêt', () => {
  const e = (status, percent, linked = true) => ({ status, percent, linked });
  const p = groupProgress([e('done', 100), e('downloading', 50), e('idle', 0), e('nolink', 0, false)]);
  assert.deepEqual(p, { ready: 1, total: 3, percent: 50, complete: false });
  assert.deepEqual(groupProgress([e('done', 100), e('link-ready', 100)]), { ready: 2, total: 2, percent: 100, complete: true });
  assert.deepEqual(groupProgress([e('nolink', 0, false)]), { ready: 0, total: 0, percent: 0, complete: false }, 'sans lien Nexus : jamais « complet »');
  assert.equal(groupProgress([e('paused', 99), e('done', 100)]).complete, false, 'un fichier en pause n\'est pas prêt');
  assert.equal(groupProgress([e('paused', 99), e('done', 100)]).ready, 1);
});

test('« Installé par toi » (self) compte comme prêt dans son groupe', () => {
  assert.equal(itemPercent('self', []), 100);
  const p = groupProgress([{ status: 'self', percent: 0, linked: true }, { status: 'idle', percent: 0, linked: true }]);
  assert.deepEqual(p, { ready: 1, total: 2, percent: 50, complete: false });
  assert.equal(groupProgress([{ status: 'self', percent: 0, linked: true }, { status: 'done', percent: 100, linked: true }]).complete, true);
});

test('rowStatus : « self » passe avant tout, jamais en pause', () => {
  assert.equal(rowStatus({ nexusId: 1, listing: false, rowQueued: true, error: null, checked: new Set([1]), states: new Map(), paused: true, pausedKey: true, self: true }), 'self');
});

test('controls : un seul contrôle global — Tout télécharger au repos, Pause + Arrêter en cours, Reprendre + Arrêter en pause', () => {
  assert.deepEqual(controls({ paused: false, active: false }), ['all']);
  assert.deepEqual(controls({ paused: false, active: true }), ['pause', 'stop']);
  assert.deepEqual(controls({ paused: true, active: false }), ['resume', 'stop']);
  assert.deepEqual(controls({ paused: true, active: true }), ['resume', 'stop'], 'pause demandée, fin du travail en cours : Reprendre');
});

test('resumePlan : reprise du .part seulement si la taille attendue est connue et que le morceau est plus petit ; sinon on recommence', () => {
  assert.equal(resumePlan({ partBytes: 0, expectedBytes: 1000 }), 'fresh');
  assert.equal(resumePlan({ partBytes: null, expectedBytes: 1000 }), 'fresh');
  assert.equal(resumePlan({ partBytes: 400, expectedBytes: 1000 }), 'resume');
  assert.equal(resumePlan({ partBytes: 400, expectedBytes: null }), 'restart', 'taille inconnue : la fin ne serait pas vérifiable');
  assert.equal(resumePlan({ partBytes: 1000, expectedBytes: 1000 }), 'restart', 'morceau déjà complet ou trop gros : on recommence');
  assert.equal(resumePlan({ partBytes: 2000, expectedBytes: 1000 }), 'restart');
});

test('resumeFailed : codes de curl qui disent que le serveur ne reprend pas (33, 36, 416) → recommencer le fichier', () => {
  assert.equal(resumeFailed(33, null), true);
  assert.equal(resumeFailed(36, null), true);
  assert.equal(resumeFailed(22, { http: 416 }), true);
  assert.equal(resumeFailed(22, { http: 404 }), false);
  assert.equal(resumeFailed(0, { http: 206 }), false);
  assert.equal(resumeFailed(28, null), false);
});

test('readPause : état de pause gardé (mem.downloads.pause.v1), tout ce qui est mal formé est écarté', () => {
  assert.deepEqual(readPause({ paused: true, keys: ['a', 'fw:cet', 3, '', null] }), { paused: true, keys: ['a', 'fw:cet'] });
  assert.deepEqual(readPause({ paused: true, keys: [] }), { paused: false, keys: [] }, 'pause sans rien à reprendre = pas de pause');
  assert.deepEqual(readPause(null), { paused: false, keys: [] });
  assert.deepEqual(readPause('x'), { paused: false, keys: [] });
  assert.deepEqual(readPause({ paused: false, keys: ['a'] }), { paused: false, keys: [] });
});

test('rowStatus : en pause, une ligne qui attendait (file, fichier interrompu, clé gardée) dit « paused », jamais « done »', () => {
  const st = (o) => new Map(Object.entries(o).map(([k, v]) => [Number(k), { status: v }]));
  const base = { nexusId: 1, listing: false, rowQueued: false, error: null };
  assert.equal(rowStatus({ ...base, paused: true, checked: new Set([1, 2]), states: st({ 1: 'done', 2: 'queued' }) }), 'paused');
  assert.equal(rowStatus({ ...base, paused: true, rowQueued: true, checked: new Set([1]), states: st({}) }), 'paused');
  assert.equal(rowStatus({ ...base, paused: true, pausedKey: true, checked: new Set([1]), states: st({ 1: 'idle' }) }), 'paused', 'après redémarrage');
  assert.equal(rowStatus({ ...base, paused: true, pausedKey: true, checked: new Set([1]), states: st({ 1: 'done' }) }), 'done', 'tout fini : prêt');
  assert.equal(rowStatus({ ...base, paused: true, checked: new Set([1]), states: st({ 1: 'downloading' }) }), 'downloading', 'le processus n\'est pas encore arrêté');
  assert.equal(rowStatus({ ...base, paused: true, checked: new Set([1]), states: st({ 1: 'error' }) }), 'error');
  assert.equal(rowStatus({ ...base, paused: false, checked: new Set([1]), states: st({ 1: 'queued' }) }), 'queued');
});

test('buildCurlConfig : reprise du fichier partiel par « continue-at = - » seulement si demandé', () => {
  const plain = buildCurlConfig({ url: 'https://a.nexus-cdn.com/f.zip', output: '/x/f.zip.part' });
  assert.ok(!/continue-at/.test(plain));
  const resumed = buildCurlConfig({ url: 'https://a.nexus-cdn.com/f.zip', output: '/x/f.zip.part', resume: true });
  assert.match(resumed, /^continue-at = "-"$/m);
});
