// Parties pures du compte Nexus et du gestionnaire de téléchargements (site/js/nexus.js, site/js/downloads.js).
// Les réponses de l'API utilisées ici suivent la forme documentée (API v1, node-nexus-api), sans vraie clé.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { errorDetail,
  parseNxm, nxmExpired, withReplaces, visibleFiles, fileSize, sizeMatches, formatSize, sanitizeFileName,
  normalizeHeaders, readQuota, quotaBlockedUntil, allowedDownloadUrl, nexusFilesPage, interpretResponse,
  nexusAccount, nexusRequiredMessage, NexusError,
} from '../site/js/nexus.js';
import {
  buildCurlConfig, curlCommand, curlProgress, parseCurlDone, curlErrorText, itemsFromSelection, CURL_WINDOWS,
} from '../site/js/downloads.js';
import { lang, useLang } from '../site/js/i18n.js';

// Les textes vérifiés ici sont en français ; l'anglais (langue par défaut) a ses tests à la fin du fichier.
useLang('fr');

const catalog = JSON.parse(fs.readFileSync(new URL('../site/data/catalog.demo.json', import.meta.url), 'utf8'));

test('lien nxm : lecture complète, refus des liens incomplets ou étrangers', () => {
  const l = parseNxm(' nxm://cyberpunk2077/mods/107/files/12345?key=Ab-c_9&expires=1900000000&user_id=42 ');
  assert.deepEqual(l, { game: 'cyberpunk2077', modId: 107, fileId: 12345, key: 'Ab-c_9', expires: 1900000000, userId: 42 });
  assert.equal(parseNxm('nxm://Cyberpunk2077/mods/1/files/2?key=k&expires=5').game, 'cyberpunk2077');
  assert.ok(parseNxm('https://www.nexusmods.com/cyberpunk2077/mods/107').error);
  assert.ok(parseNxm('nxm://cyberpunk2077/mods/107/files/12345').error, 'sans clé : pas utilisable');
  assert.ok(parseNxm('nxm://cyberpunk2077/mods/107/files/12345?key=a b&expires=1').error);
  assert.ok(parseNxm('nxm://cyberpunk2077/mods/107/files/12345?key=abc&expires=demain').error);
  assert.ok(parseNxm('nxm://../mods/1/files/2?key=a&expires=1').error);
  assert.ok(parseNxm('').error);
  assert.equal(nxmExpired({ expires: 100 }, 100_001), true);
  assert.equal(nxmExpired({ expires: 100 }, 99_000), false);
});

const files = [
  { file_id: 1, category_id: 1, category_name: 'MAIN', name: 'Vieux', uploaded_timestamp: 100, size_kb: 10 },
  { file_id: 2, category_id: 1, category_name: 'MAIN', name: 'Récent', uploaded_timestamp: 300, size_in_bytes: 5000, size_kb: 5 },
  { file_id: 3, category_id: 3, category_name: 'OPTIONAL', name: 'Option', uploaded_timestamp: 400 },
  { file_id: 4, category_id: 4, category_name: 'OLD_VERSION', name: 'Ancienne', uploaded_timestamp: 500 },
  { file_id: 5, category_id: 7, category_name: 'ARCHIVED', name: 'Archivée', uploaded_timestamp: 600 },
];

test('fichier par défaut : le dernier MAIN ; anciennes versions et archives cachées', () => {
  assert.deepEqual(visibleFiles(files).map((f) => f.file_id), [2, 1, 3]);
  assert.deepEqual(withReplaces([{ file_id: 9 }, { file_id: 8 }], [{ old_file_id: 7, new_file_id: 9 }, null]), [{ file_id: 9, replaces: [7] }, { file_id: 8 }]);
  assert.deepEqual(withReplaces([{ file_id: 9 }], undefined), [{ file_id: 9 }]);
});

test('taille : octets exacts si fournis, sinon Ko × 1024 avec tolérance', () => {
  assert.deepEqual(fileSize(files[1]), { bytes: 5000, exact: true });
  assert.deepEqual(fileSize(files[0]), { bytes: 10240, exact: false });
  assert.equal(fileSize({}), null);
  assert.equal(sizeMatches({ bytes: 5000, exact: true }, 5000), true);
  assert.equal(sizeMatches({ bytes: 5000, exact: true }, 4999), false);
  assert.equal(sizeMatches({ bytes: 10240, exact: false }, 10500), true);
  assert.equal(sizeMatches({ bytes: 10240, exact: false }, 12000), false);
  assert.equal(sizeMatches(null, 1), true);
  assert.equal(formatSize(3 * 1024 * 1024 + 300000), '3,3 Mo');
  assert.equal(formatSize(2048), '2 Ko');
});

test('nom de fichier : pas de chemin, pas de caractère spécial, pas de nom réservé', () => {
  assert.equal(sanitizeFileName('Cyber Engine Tweaks-107-1-32-1-1715627869.zip'), 'Cyber Engine Tweaks-107-1-32-1-1715627869.zip');
  assert.equal(sanitizeFileName('..\\..\\Windows\\evil.zip'), 'evil.zip');
  assert.equal(sanitizeFileName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFileName('a:b*c?"<>|.7z'), 'a_b_c_____.7z');
  assert.equal(sanitizeFileName('Écran été.rar'), 'Ecran ete.rar');
  assert.equal(sanitizeFileName('CON.zip', 'secours.zip'), 'secours.zip');
  assert.equal(sanitizeFileName('...', 'secours.zip'), 'secours.zip');
  assert.equal(sanitizeFileName(null, 'nexus-1-2.zip'), 'nexus-1-2.zip');
  assert.equal(sanitizeFileName('x.part'), 'x.part_');
  assert.equal(sanitizeFileName('NotMEM.exe'), 'NotMEM.exe_');
  const long = sanitizeFileName('a'.repeat(300) + '.zip');
  assert.ok(long.length <= 120 && long.endsWith('.zip'));
});

test('quotas : en-têtes documentés X-RL-*, sous toutes les formes reçues', () => {
  const h = {
    'X-RL-Hourly-Limit': '100', 'X-RL-Hourly-Remaining': '96', 'X-RL-Hourly-Reset': '2019-02-01T12:00:00+00:00',
    'X-RL-Daily-Limit': '2500', 'X-RL-Daily-Remaining': '2488', 'X-RL-Daily-Reset': '2019-02-02 00:00:00 +0000',
  };
  const q = readQuota(h);
  assert.deepEqual(q, {
    dailyLimit: 2500, dailyRemaining: 2488, dailyReset: '2019-02-02T00:00:00.000Z',
    hourlyLimit: 100, hourlyRemaining: 96, hourlyReset: '2019-02-01T12:00:00.000Z',
  });
  assert.deepEqual(readQuota(Object.entries(h)), q, 'liste de paires');
  assert.deepEqual(readQuota(new Headers(h)), q, 'Headers de fetch');
  assert.equal(readQuota({ 'content-type': 'application/json' }), null);
  assert.equal(readQuota(null), null);
  assert.deepEqual(normalizeHeaders({ 'A-B': 1 }), { 'a-b': '1' });

  const now = Date.parse('2019-02-01T11:00:00Z');
  assert.equal(quotaBlockedUntil(q, now), null);
  assert.equal(quotaBlockedUntil({ ...q, dailyRemaining: 0 }, now), null, 'jour épuisé mais heure disponible');
  assert.equal(quotaBlockedUntil({ ...q, dailyRemaining: 0, hourlyRemaining: 0 }, now), '2019-02-01T12:00:00.000Z');
  assert.equal(quotaBlockedUntil({ ...q, dailyRemaining: 0, hourlyRemaining: 0 }, Date.parse('2019-02-01T12:30:00Z')), null, 'remise à zéro passée');
});

test('liens de téléchargement : https et Nexus seulement (sauf faux serveur de la version d\'essai)', () => {
  assert.equal(allowedDownloadUrl('https://supporter-files.nexus-cdn.com/3333/107/x.zip?md5=a&expires=1'), true);
  assert.equal(allowedDownloadUrl('https://files.nexusmods.com/x.zip'), true);
  assert.equal(allowedDownloadUrl('http://supporter-files.nexus-cdn.com/x.zip'), false);
  assert.equal(allowedDownloadUrl('https://nexus-cdn.com.evil.example/x.zip'), false);
  assert.equal(allowedDownloadUrl('https://evilnexus-cdn.com/x.zip'), false);
  assert.equal(allowedDownloadUrl('https://user:pw@files.nexus-cdn.com/x.zip'), false);
  assert.equal(allowedDownloadUrl('file:///C:/Windows/x'), false);
  assert.equal(allowedDownloadUrl('pas une adresse'), false);
  assert.equal(allowedDownloadUrl('http://127.0.0.1:9000/cdn/x.zip'), false);
  assert.equal(allowedDownloadUrl('http://127.0.0.1:9000/cdn/x.zip', 'http://127.0.0.1:9000'), true);
  assert.equal(allowedDownloadUrl('http://127.0.0.1:9001/cdn/x.zip', 'http://127.0.0.1:9000'), false);
  assert.equal(nexusFilesPage('cyberpunk2077', 107, 12), 'https://www.nexusmods.com/cyberpunk2077/mods/107?tab=files&file_id=12');
});

test('réponses de l\'API → données ou phrase simple', () => {
  assert.deepEqual(interpretResponse(200, JSON.stringify({ user_id: 1, key: 'x', name: 'V', is_premium: true, is_supporter: false, email: 'e', profile_url: 'p' }), 'validate'),
    { name: 'V', premium: true, supporter: false });
  assert.throws(() => interpretResponse(401, '{"message":"x"}', 'validate'), (e) => e instanceof NexusError && /ne marche pas/.test(e.userMessage));
  assert.throws(() => interpretResponse(403, '{}', 'link'), (e) => /Mod Manager Download/.test(e.userMessage));
  assert.throws(() => interpretResponse(403, '{}', 'link-nxm'), (e) => /plus valable/.test(e.userMessage));
  assert.throws(() => interpretResponse(429, '{}', 'files'), (e) => e.status === 429);
  assert.throws(() => interpretResponse(404, '{}', 'files'), (e) => /ne trouve pas/.test(e.userMessage));
  assert.throws(() => interpretResponse(200, '<html>', 'files'), (e) => /inattendu/.test(e.userMessage));
  assert.deepEqual(interpretResponse(200, '{"files":[],"file_updates":[]}', 'files'), []);
  assert.equal(interpretResponse(200, '[{"name":"Paris","short_name":"Paris","URI":"https://a.nexus-cdn.com/f"}]', 'link')[0].URI, 'https://a.nexus-cdn.com/f');
  assert.throws(() => interpretResponse(200, '[]', 'link'));
});

test('compte : sans clé, pas connecté, et le message rouge le dit en toutes lettres', () => {
  assert.deepEqual(nexusAccount(), { connected: false, premium: false, name: null });
  assert.equal(nexusRequiredMessage(), 'Pas de compte Nexus : ajoute ta clé dans Réglages.');
});

test('curl : commande fixe, demande sur l\'entrée standard, https imposé, guillemets échappés', () => {
  assert.equal(curlCommand('Windows'), `"${CURL_WINDOWS}" --config -`);
  assert.equal(curlCommand('Linux'), '"/usr/bin/curl" --config -');
  assert.equal(CURL_WINDOWS, 'C:\\Windows\\System32\\curl.exe');
  const cfg = buildCurlConfig({ url: 'https://a.nexus-cdn.com/f.zip?md5=x&expires=1', output: 'C:/MEM/downloads/f "1".zip.part', maxBytes: 2048 });
  assert.match(cfg, /^url = "https:\/\/a\.nexus-cdn\.com\/f\.zip\?md5=x&expires=1"$/m);
  assert.match(cfg, /^output = "C:\/MEM\/downloads\/f \\"1\\"\.zip\.part"$/m);
  assert.match(cfg, /^proto = "=https"$/m);
  assert.match(cfg, /^proto-redir = "=https"$/m);
  assert.match(cfg, /^max-filesize = 2048$/m);
  assert.match(cfg, /^fail$/m);
  assert.match(buildCurlConfig({ url: 'u', output: 'C:\\x\\y' }), /^output = "C:\\\\x\\\\y"$/m);
  assert.match(buildCurlConfig({ url: 'http://127.0.0.1/x', output: 'o', allowHttp: true }), /^proto = "=http,https"$/m);
  assert.throws(() => buildCurlConfig({ url: 'https://a/x\noutput = "C:/Windows/x"', output: 'o' }), 'pas de retour à la ligne glissé dans la demande');
});

test('curl : progression, fin, erreurs en mots simples', () => {
  assert.equal(curlProgress('\r#####      17.5%\r##########   69.9%'), 69.9);
  assert.equal(curlProgress('\r##### 100.0%'), 100);
  assert.equal(curlProgress('rien'), null);
  assert.deepEqual(parseCurlDone('MEMDONE 200 3000000\n'), { http: 200, size: 3000000 });
  assert.equal(parseCurlDone(''), null);
  // Messages de downloads.js lus en français ; leur anglais est vérifié dans tests/downloads.test.mjs.
  const prevLang = lang();
  useLang('fr');
  try {
    assert.match(curlErrorText(22, { http: 403 }), /expiré/);
    assert.match(curlErrorText(6, null), /connexion/);
    assert.match(curlErrorText(23, null), /écrire/);
    assert.match(curlErrorText(63, null), /plus gros/);
    assert.match(curlErrorText(1, null, "'C:\\Windows\\System32\\curl.exe' n'est pas reconnu"), /introuvable/);
  } finally { useLang(prevLang); }
});

test('liste à télécharger : les outils demandés d\'abord, puis les mods ; sans identifiant Nexus → null', () => {
  const items = itemsFromSelection(catalog, ['nexus:cyberpunk2077:35436', 'demo:flight', 'inconnu']);
  const keys = items.map((i) => i.key);
  assert.deepEqual(keys, ['fw:cet', 'fw:red4ext', 'fw:redscript', 'nexus:cyberpunk2077:35436', 'demo:flight']);
  assert.equal(items.find((i) => i.key === 'nexus:cyberpunk2077:35436').nexusId, 35436);
  assert.equal(items.find((i) => i.key === 'demo:flight').nexusId, null);
  assert.deepEqual(items[0].parent, ['AI Companions']);
  assert.equal(items[0].label, 'Cyber Engine Tweaks');
  assert.deepEqual(itemsFromSelection(catalog, []), []);
});

test('errorDetail : code et message de l\'erreur réseau, jamais la clé', () => {
  assert.equal(errorDetail({ code: 'NE_NW_SSLLOAD', message: 'SSL certificate loading failed: -0x2700' }), 'Détail : NE_NW_SSLLOAD, SSL certificate loading failed: -0x2700.');
  assert.equal(errorDetail(new TypeError('Failed to fetch')), 'Détail : Failed to fetch.');
  assert.equal(errorDetail({ message: 'url ?apikey=SECRET123' }, 'SECRET123'), 'Détail : url ?apikey=•••.');
  assert.equal(errorDetail(undefined), 'Détail : aucun message.');
});

test('en anglais : erreurs, détail, tailles, lien nxm, compte requis', () => {
  useLang('en');
  try {
    assert.equal(errorDetail({ code: 'NE_NW_SSLLOAD', message: 'SSL certificate loading failed: -0x2700' }), 'Details: NE_NW_SSLLOAD, SSL certificate loading failed: -0x2700.');
    assert.equal(errorDetail({ message: 'url ?apikey=SECRET123' }, 'SECRET123'), 'Details: url ?apikey=•••.');
    assert.equal(errorDetail(undefined), 'Details: no message.');
    assert.equal(nexusRequiredMessage(), 'No Nexus account: add your key in Settings.');
    assert.throws(() => interpretResponse(401, '{}', 'validate'), (e) => e.userMessage === 'This key doesn\'t work. Check that you copied all of it.');
    assert.throws(() => interpretResponse(401, '{}', 'files'), (e) => e.userMessage === 'Nexus rejects your key. Check it in Settings.');
    assert.throws(() => interpretResponse(403, '{}', 'link'), (e) => /^Your account is free: .*"Mod Manager Download"/.test(e.userMessage));
    assert.throws(() => interpretResponse(410, '{}', 'link-nxm'), (e) => /no longer valid/.test(e.userMessage));
    assert.throws(() => interpretResponse(404, '{}', 'files'), (e) => e.userMessage === 'Nexus can\'t find this mod or file.');
    assert.throws(() => interpretResponse(500, '{}', 'files'), (e) => e.userMessage === 'Nexus returned an error (code 500). Try again later.');
    assert.throws(() => interpretResponse(200, '<html>', 'files'), (e) => /unexpected/.test(e.userMessage));
    assert.throws(() => interpretResponse(429, '{}', 'files'), (e) => e.userMessage === 'You\'ve made too many requests to Nexus. Try again later.');
    assert.equal(formatSize(3 * 1024 * 1024 + 300000), '3.3 MB');
    assert.equal(formatSize(2048), '2 KB');
    assert.equal(formatSize(NaN), 'unknown size');
    assert.match(parseNxm('https://www.nexusmods.com/x').error, /^That's not a complete Nexus "nxm:\/\/" link/);
    assert.match(parseNxm('nxm://cyberpunk2077/mods/1/files/2').error, /download key/);
    // Rien n'est figé au chargement : la langue se relit à chaque appel.
    useLang('fr');
    assert.equal(errorDetail(undefined), 'Détail : aucun message.');
  } finally { useLang('fr'); }
});
