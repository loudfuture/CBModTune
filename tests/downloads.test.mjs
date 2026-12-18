// Gestionnaire de téléchargements (site/js/downloads.js) : textes en anglais (langue par défaut) et en français.
// Les parties pures (curl, liste à télécharger) sont testées dans tests/nexus.test.mjs et tests/install.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curlErrorText, processDetail } from '../site/js/downloads.js';
import { useLang } from '../site/js/i18n.js';

test('erreurs de curl en anglais (langue par défaut)', () => {
  useLang(null);
  assert.equal(curlErrorText(22, { http: 403 }), 'The Nexus link has expired. Click "Retry".');
  assert.equal(curlErrorText(22, { http: 500 }), 'Nexus\'s server refused the file (code 500).');
  assert.equal(curlErrorText(22, null), 'Nexus\'s server refused the file (code unknown).');
  assert.equal(curlErrorText(6, null), 'The connection dropped during the download. Try again.');
  assert.equal(curlErrorText(23, null), 'CBModTune couldn\'t write the file to its downloads folder.');
  assert.equal(curlErrorText(63, null), 'The file is bigger than Nexus announced. It was deleted.');
  assert.equal(curlErrorText(1, null), 'The link isn\'t safe (not https). Nothing was downloaded.');
  assert.equal(curlErrorText(1, null, "'C:\\Windows\\System32\\curl.exe' is not recognized"), 'Windows\' curl program can\'t be found. You need an up-to-date Windows 10 or Windows 11.');
  assert.equal(curlErrorText(99, null), 'The download failed (code 99). Try again.');
  assert.equal(processDetail(22, 'curl: (22) error: 403\n'), 'code 22: curl: (22) error: 403');
});

test('les mêmes en français au choix', () => {
  useLang('fr');
  try {
    assert.equal(curlErrorText(22, { http: 403 }), 'Le lien de Nexus a expiré. Clique sur « Réessayer ».');
    assert.equal(curlErrorText(99, null), 'Le téléchargement a échoué (code 99). Réessaie.');
    assert.equal(processDetail(22, 'curl: (22) error: 403\n'), 'code 22 : curl: (22) error: 403');
  } finally { useLang(null); }
});
