// Le dépôt est en fins de ligne LF (comme sur le VPS) ; un éditeur Windows ne doit pas les changer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEXT = /\.(m?js|json|css|html|md|rs|toml|sh|txt)$|^\.gitignore$/;

test('fichiers texte suivis : aucune fin de ligne CRLF', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n')
    .filter((f) => f && TEXT.test(path.basename(f)) && fs.existsSync(path.join(ROOT, f)));
  assert.ok(files.length > 20, `liste de fichiers inattendue (${files.length})`);
  const crlf = files.filter((f) => fs.readFileSync(path.join(ROOT, f)).includes('\r\n'));
  assert.deepEqual(crlf, []);
});
