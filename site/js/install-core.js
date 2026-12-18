// Installation réelle : la partie PURE (aucun accès au disque, aucun DOM), testée par tests/install.test.mjs.
// Le côté natif (site/js/install.js) lit le disque, appelle ces fonctions, puis exécute ce qu'elles décident.
// Voir docs/launcher.md, section « Installation ».
//
// Principes (spec §14, §20 points 21 et 30) :
// - la racine du mod dans l'archive est détectée d'après les dossiers connus du jeu, sans règle par mod ;
//   si la forme n'est pas reconnue, rien n'est copié et on le dit ;
// - chaque fichier écrit est noté dans un manifeste AVANT d'être copié ; un fichier du jeu remplacé est
//   d'abord sauvegardé ; désinstaller rend l'état exact d'avant, et ne touche jamais un fichier qui a changé depuis ;
// - jamais d'écriture hors du dossier du jeu choisi et du dossier de CBModTune (isInside).
import { tr } from './i18n.js';

export const GAME_EXE_REL = 'bin/x64/Cyberpunk2077.exe';
// Emplacements courants (proposés seulement s'ils contiennent le jeu).
export const COMMON_GAME_DIRS = [
  'C:/GOG Games/Cyberpunk 2077',
  'C:/Program Files (x86)/GOG Galaxy/Games/Cyberpunk 2077',
  'C:/Program Files (x86)/Steam/steamapps/common/Cyberpunk 2077',
  'C:/Program Files/Epic Games/Cyberpunk2077',
];

// Dossiers de premier niveau du jeu qu'un mod peut contenir (forme reconnue par les gestionnaires connus).
export const KNOWN_ROOTS = ['archive', 'bin', 'r6', 'red4ext', 'engine', 'mods'];
const JUNK = /(^|\/)(__MACOSX(\/|$)|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

// Textes lus au moment de l'appel (langue choisie, site/js/i18n.js) : getters, jamais de tr() au chargement.
export const LAYOUT_TXT = {
  get empty() { return tr('L\'archive est vide : rien à copier.', 'The archive is empty: nothing to copy.'); },
  get unsafe() { return tr('L\'archive contient des chemins dangereux (qui sortent du dossier). Rien n\'est copié.', 'The archive contains dangerous paths (that point outside the folder). Nothing is copied.'); },
  get fomod() { return tr('Cette archive a un installateur à choix (FOMOD), que CBModTune ne sait pas encore lire. Rien n\'est copié.', 'This archive has an installer with choices (FOMOD), which CBModTune can\'t read yet. Nothing is copied.'); },
  get unknown() { return tr('CBModTune ne reconnaît pas la forme de cette archive (pas de dossier archive, bin, r6, red4ext, engine ou mods, ni de fichier .archive). Rien n\'est copié.', 'CBModTune doesn\'t recognize this archive\'s layout (no archive, bin, r6, red4ext, engine or mods folder, and no .archive file). Nothing is copied.'); },
  ambiguous: (list) => tr(`L'archive contient plusieurs variantes (${list}) : CBModTune ne sait pas laquelle choisir. Rien n'est copié.`,
    `The archive contains several variants (${list}): CBModTune doesn't know which one to pick. Nothing is copied.`),
};
const rootName = () => tr('(racine)', '(root)');

// ---------------------------------------------------------------- chemins

// Chemin normalisé : séparateurs « / », sans « . » ni « // », sans « / » final (sauf racine).
// null si le chemin contient « .. » (jamais accepté) ou est vide.
export function normPath(p) {
  const s = String(p ?? '').replace(/\\/g, '/');
  if (!s) return null;
  const abs = s.startsWith('/');
  const drive = /^[A-Za-z]:(\/|$)/.test(s) ? s.slice(0, 2) : null;
  const rest = drive ? s.slice(2) : s;
  const segs = [];
  for (const seg of rest.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    segs.push(seg);
  }
  if (drive) return `${drive}/${segs.join('/')}`;
  if (abs) return `/${segs.join('/')}`;
  return segs.length ? segs.join('/') : null;
}

// path est-il le dossier root ou à l'intérieur ? ci : sans tenir compte de la casse (Windows).
export function isInside(path, root, ci = false) {
  let p = normPath(path), r = normPath(root);
  if (!p || !r) return false;
  if (ci) { p = p.toLowerCase(); r = r.toLowerCase(); }
  if (p === r) return true;
  return p.startsWith(r.endsWith('/') ? r : `${r}/`);
}

export function joinPath(root, rel) {
  const r = normPath(root);
  const s = safeRelPath(rel);
  if (!r || !s) return null;
  return r.endsWith('/') ? r + s : `${r}/${s}`;
}

// Chemin RELATIF sûr (venu d'une archive ou d'un manifeste) : pas absolu, pas de lecteur, pas de « .. »,
// pas de « : », pas de caractère de contrôle, pas de nom réservé de Windows, pas de segment finissant par
// un point ou une espace. Renvoie le chemin normalisé ou null.
export function safeRelPath(rel) {
  const s = String(rel ?? '').replace(/\\/g, '/');
  if (!s || s.startsWith('/') || /^[A-Za-z]:/.test(s) || /[\u0000-\u001f\u007f:*?"<>|]/.test(s)) return null;
  const segs = s.split('/').filter((x) => x && x !== '.');
  if (!segs.length) return null;
  for (const seg of segs) {
    if (seg === '..' || RESERVED.test(seg) || /[ .]$/.test(seg)) return null;
  }
  return segs.join('/');
}

export const relKey = (rel) => String(rel).toLowerCase();

// Chemin relatif d'un fichier à l'intérieur d'un dossier (les deux absolus, normalisés) ; null s'il est dehors.
export function relativeTo(path, root, ci = false) {
  const p = normPath(path), r = normPath(root);
  if (!p || !r || !isInside(p, r, ci) || p.length === r.length) return null;
  return p.slice(r.length + (r.endsWith('/') ? 0 : 1));
}

// ---------------------------------------------------------------- forme de l'archive

const ext = (p) => (/\.([^./]+)$/.exec(p)?.[1] ?? '').toLowerCase();
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);

// Où vont les fichiers d'une archive extraite. files : chemins relatifs des FICHIERS extraits (« / »).
// Rend { ok: true, kind: 'root' | 'archive', prefix, files: [{ from, to }], skipped: [chemins] }
// ou { ok: false, reason, message }.
// - 'root' : un dossier connu du jeu (archive/, bin/, r6/, red4ext/, engine/, mods/) au même niveau ; tout ce qui
//   est dedans est copié tel quel dans le jeu, le reste (lisez-moi, images) est laissé de côté ;
// - 'archive' : aucun dossier connu, mais des fichiers .archive (et .xl d'ArchiveXL) dans un seul dossier :
//   ils vont dans archive/pc/mod/ ;
// - sinon, ou s'il y a plusieurs variantes, ou un installateur FOMOD : rien n'est copié.
export function detectLayout(files) {
  const list = [];
  for (const f of files ?? []) {
    const s = safeRelPath(f);
    if (!s) return { ok: false, reason: 'unsafe', message: LAYOUT_TXT.unsafe };
    if (!JUNK.test(s)) list.push(s);
  }
  if (!list.length) return { ok: false, reason: 'empty', message: LAYOUT_TXT.empty };
  if (list.some((p) => /(^|\/)fomod\/moduleconfig\.xml$/i.test(p))) return { ok: false, reason: 'fomod', message: LAYOUT_TXT.fomod };

  // Pour chaque fichier, le premier dossier connu de son chemin donne une racine possible (ce qui le précède).
  const cand = new Map(); // préfixe → profondeur
  for (const p of list) {
    const segs = p.split('/');
    const i = segs.findIndex((x, k) => k < segs.length - 1 && KNOWN_ROOTS.includes(x.toLowerCase()));
    if (i >= 0) cand.set(segs.slice(0, i).join('/'), i);
  }
  if (cand.size) {
    if (cand.size > 1) {
      const names = [...cand.keys()].map((k) => k || rootName()).slice(0, 4).join(', ');
      return { ok: false, reason: 'ambiguous', message: LAYOUT_TXT.ambiguous(names) };
    }
    const [prefix] = [...cand.keys()];
    const out = [], skipped = [];
    for (const p of list) {
      const rest = prefix ? (p.startsWith(`${prefix}/`) ? p.slice(prefix.length + 1) : null) : p;
      const top = rest?.split('/')[0]?.toLowerCase();
      if (rest && rest.includes('/') && KNOWN_ROOTS.includes(top)) out.push({ from: p, to: rest });
      else skipped.push(p);
    }
    return { ok: true, kind: 'root', prefix, files: out, skipped };
  }

  const archives = list.filter((p) => ['archive', 'xl'].includes(ext(p)));
  if (!archives.length) return { ok: false, reason: 'unknown', message: LAYOUT_TXT.unknown };
  const dirs = [...new Set(archives.map(dirOf))];
  if (dirs.length > 1) return { ok: false, reason: 'ambiguous', message: LAYOUT_TXT.ambiguous(dirs.map((d) => d || rootName()).slice(0, 4).join(', ')) };
  return {
    ok: true, kind: 'archive', prefix: dirs[0],
    files: archives.map((p) => ({ from: p, to: `archive/pc/mod/${baseOf(p)}` })),
    skipped: list.filter((p) => !archives.includes(p)),
  };
}

// ---------------------------------------------------------------- ordre et plan de copie

const CAT_ORDER = { MAIN: 0, UPDATE: 1, PATCH: 2, OPTIONAL: 3, OPTION: 3, MISCELLANEOUS: 4 };
export const catRank = (c) => CAT_ORDER[String(c ?? '').toUpperCase()] ?? 5;
const KIND_RANK = { framework: 0, tool: 0, mod: 1 };

// Ordre d'installation : outils (dépendances, dans l'ordre du moteur) d'abord, puis le fichier principal de
// chaque mod, puis leurs parties (optionnels, correctifs…), qui peuvent remplacer des fichiers du principal.
// units : [{ kind, order (rang de l'élément dans le plan), category }] ; rend une copie triée.
export function installOrder(units) {
  const phase = (u) => (KIND_RANK[u.kind] === 0 ? 0 : catRank(u.category) === 0 ? 1 : 2);
  return [...units].sort((a, b) => phase(a) - phase(b) || a.order - b.order || catRank(a.category) - catRank(b.category) || (a.fileId ?? 0) - (b.fileId ?? 0));
}

// Ce que chaque copie va faire, pour l'afficher avant d'écrire : simulation dans l'ordre.
// units : [{ id, label, files: [{ from, to }] }] (dans l'ordre d'installation)
// existing : Set des chemins relatifs (relKey) déjà présents dans le jeu
// owned : Map relKey → libellé d'un élément déjà installé par CBModTune (manifestes)
// Rend { units: [{ ...unit, ops: [{ from, to, action, by? }] }], replaced, total }
// action : 'new' (nouveau fichier) | 'replace-game' (fichier du jeu ou d'un autre outil, sauvegardé)
//        | 'replace-mem' (installé avant par CBModTune) | 'replace-run' (copié plus tôt dans cette installation).
export function planCopies(units, existing = new Set(), owned = new Map()) {
  const now = new Map(); // relKey → libellé de l'élément de cette installation qui l'a écrit
  let replaced = 0, total = 0;
  const out = units.map((u) => {
    const ops = u.files.map((f) => {
      const k = relKey(f.to);
      let action = 'new', by;
      if (now.has(k)) { action = 'replace-run'; by = now.get(k); }
      else if (owned.has(k)) { action = 'replace-mem'; by = owned.get(k); }
      else if (existing.has(k)) action = 'replace-game';
      if (action !== 'new') replaced++;
      total++;
      now.set(k, u.label);
      return { from: f.from, to: f.to, action, ...(by ? { by } : {}) };
    });
    return { ...u, ops };
  });
  return { units: out, replaced, total };
}

// Dossiers du jeu à créer pour ces fichiers (du moins profond au plus profond), d'après ceux qui existent déjà.
// exists(relDir) → boolean. Les dossiers créés sont notés dans le manifeste et retirés s'ils sont vides à la désinstallation.
export function dirsToCreate(tos, exists) {
  const need = [];
  const seen = new Set();
  for (const to of tos) {
    const segs = to.split('/');
    for (let i = 1; i < segs.length; i++) {
      const d = segs.slice(0, i).join('/');
      const k = relKey(d);
      if (seen.has(k)) continue;
      seen.add(k);
      if (!exists(d)) need.push(d);
    }
  }
  return need.sort((a, b) => a.split('/').length - b.split('/').length);
}

// ---------------------------------------------------------------- manifeste

export const MANIFEST_SCHEMA = 1;

// Horodatage lisible et sûr pour un nom de dossier : 2026-12-18_14-03-22.
export const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
};

export const manifestName = (seq) => `${String(seq).padStart(6, '0')}.json`;
export const backupRel = (run, seq, to) => `backups/${run}/${seq}/${to}`;

// Manifeste écrit AVANT toute copie (status « en cours ») : la liste complète de ce qui va être écrit,
// avec pour chaque fichier déjà présent l'endroit de sa sauvegarde (dans le dossier de CBModTune).
// Après la copie, status « installé » et, pour chaque fichier, taille et date relevées dans le jeu.
export function newManifest({ seq, run, date, unit, gameDir, ops, existing, dirs }) {
  return {
    schema: MANIFEST_SCHEMA, seq, run, date, status: 'en cours', gameDir,
    key: unit.key, kind: unit.kind, label: unit.label, nexusId: unit.nexusId ?? null,
    fileId: unit.fileId ?? null, fileLabel: unit.fileLabel ?? null, archive: unit.archiveName ?? null,
    category: unit.category ?? null,
    layout: unit.layout ?? null,
    files: ops.map((o) => ({ to: o.to, backup: existing.has(relKey(o.to)) ? backupRel(run, seq, o.to) : null, size: null, modifiedAt: null })),
    dirs,
  };
}

// Relecture d'un manifeste du disque : forme vérifiée, chemins sûrs ; null s'il est illisible.
export function readManifest(obj) {
  if (!obj || typeof obj !== 'object' || obj.schema !== MANIFEST_SCHEMA) return null;
  if (!Number.isInteger(obj.seq) || obj.seq < 1 || typeof obj.gameDir !== 'string' || !normPath(obj.gameDir)) return null;
  if (!['en cours', 'installé'].includes(obj.status) || typeof obj.key !== 'string' || !Array.isArray(obj.files) || !Array.isArray(obj.dirs)) return null;
  const files = [];
  for (const f of obj.files) {
    const to = safeRelPath(f?.to);
    if (!to) return null;
    let backup = null;
    if (f.backup !== null && f.backup !== undefined) {
      backup = safeRelPath(f.backup);
      if (!backup || !backup.startsWith('backups/')) return null;
    }
    files.push({ to, backup, size: Number.isFinite(f.size) ? f.size : null, modifiedAt: Number.isFinite(f.modifiedAt) ? f.modifiedAt : null });
  }
  const dirs = [];
  for (const d of obj.dirs) { const s = safeRelPath(d); if (!s) return null; dirs.push(s); }
  return {
    ...obj, files, dirs,
    label: typeof obj.label === 'string' ? obj.label.slice(0, 200) : obj.key,
    kind: ['framework', 'tool', 'mod'].includes(obj.kind) ? obj.kind : 'mod',
  };
}

// Même fichier que celui que CBModTune a écrit ? (taille identique, date à 2 s près : certains disques arrondissent)
export function sameStats(cur, rec) {
  if (!cur || !rec || !Number.isFinite(rec.size)) return false;
  if (cur.size !== rec.size) return false;
  if (!Number.isFinite(rec.modifiedAt) || !Number.isFinite(cur.modifiedAt)) return true;
  return Math.abs(cur.modifiedAt - rec.modifiedAt) <= 2000;
}

// Ce que la désinstallation d'UN manifeste va faire. current : Map relKey → { size, modifiedAt } | null (absent).
// - fichier toujours celui de CBModTune → remis comme avant : sauvegarde recopiée, ou fichier retiré s'il était nouveau ;
// - fichier changé depuis (par toi ou un autre outil) → laissé tel quel, et dit (sa sauvegarde reste dans CBModTune) ;
// - fichier disparu → la sauvegarde est remise s'il y en a une ;
// - installation interrompue (« en cours ») : pas de taille relevée, on remet chaque sauvegarde et on retire les nouveaux.
// Puis les dossiers créés par CBModTune, du plus profond au moins profond, s'ils sont vides.
export function uninstallPlan(m, current) {
  const ops = [];
  for (const f of [...m.files].reverse()) {
    const cur = current.get(relKey(f.to)) ?? null;
    const done = m.status === 'installé';
    if (done && cur && !sameStats(cur, f)) { ops.push({ type: 'keep', to: f.to, backup: f.backup }); continue; }
    if (f.backup) ops.push({ type: 'restore', to: f.to, backup: f.backup });
    else if (cur) ops.push({ type: 'remove', to: f.to });
  }
  const dirs = [...m.dirs].sort((a, b) => b.split('/').length - a.split('/').length);
  return { ops, dirs, kept: ops.filter((o) => o.type === 'keep').map((o) => o.to) };
}

// Désinstaller ces manifestes laisserait-il un état faux ? Oui si un manifeste plus récent, qu'on garde,
// a écrit le même fichier par-dessus (il faudrait l'enlever d'abord). Rend la liste de ces manifestes.
export function uninstallBlockers(all, removing) {
  const ids = new Set(removing.map((m) => m.seq));
  const blockers = [];
  for (const m of removing) {
    const mine = new Set(m.files.map((f) => relKey(f.to)));
    for (const o of all) {
      if (ids.has(o.seq) || o.seq <= m.seq) continue;
      if (o.files.some((f) => mine.has(relKey(f.to))) && !blockers.includes(o)) blockers.push(o);
    }
  }
  return blockers;
}

// ---------------------------------------------------------------- programmes lancés

// Toujours les mêmes programmes, à ces chemins exacts (commandAllowList de neutralino.config.json).
// Les chemins variables sont RELATIFS au dossier de CBModTune (cwd) et faits de caractères sûrs : rien que
// cmd.exe puisse interpréter (% & ^ ! " ( ) hors guillemets).
export const TAR_WINDOWS = 'C:\\Windows\\System32\\tar.exe';
export const SEVENZIP_WINDOWS = 'C:\\Program Files\\7-Zip\\7z.exe';
export const SEVENZIP_PATH = 'C:/Program Files/7-Zip/7z.exe';
export const TASKLIST_WINDOWS = 'C:\\Windows\\System32\\tasklist.exe';
export const UNZIP_LINUX = '/usr/bin/unzip';   // version d'essai seulement (binaire Linux, tests)
export const PGREP_LINUX = '/usr/bin/pgrep';   // version d'essai seulement

const SAFE_REL = /^[A-Za-z0-9 ._()+\-/]{1,240}$/;
function cmdRel(p) {
  const s = safeRelPath(p);
  if (!s || !SAFE_REL.test(s) || s !== String(p)) throw new Error('chemin refusé pour la commande');
  return s;
}

// Commande d'extraction. tool : 'tar' (tar.exe de Windows, libarchive : zip, 7z, rar le plus souvent),
// '7z' (7-Zip installé, second choix) ou 'unzip' (version d'essai Linux). archive et dest : relatifs au dossier de CBModTune.
export function extractCommand(tool, archive, dest) {
  const a = cmdRel(archive), d = cmdRel(dest);
  if (tool === 'tar') return `"${TAR_WINDOWS}" -x -f "${a}" -C "${d}"`;
  if (tool === '7z') return `"${SEVENZIP_WINDOWS}" x -y -o"${d}" -- "${a}"`;
  if (tool === 'unzip') return `"${UNZIP_LINUX}" -q -o "${a}" -d "${d}"`;
  throw new Error('outil inconnu');
}
// Codes de sortie qui veulent dire « extrait » (7-Zip : 1 = avertissement ; unzip : 1 = avertissement).
export const extractOk = (tool, code) => code === 0 || ((tool === '7z' || tool === 'unzip') && code === 1);

export function gameRunningCommand(os) {
  return os === 'Windows'
    ? `"${TASKLIST_WINDOWS}" /FI "IMAGENAME eq Cyberpunk2077.exe" /FO CSV /NH`
    : `"${PGREP_LINUX}" -x "Cyberpunk2077.e"`; // nom de processus tronqué à 15 caractères sous Linux
}
// true : le jeu tourne ; false : non ; null : on ne sait pas.
export function parseGameRunning(os, code, out) {
  if (os === 'Windows') {
    if (code !== 0) return null;
    return /"cyberpunk2077\.exe"/i.test(String(out ?? ''));
  }
  if (code === 0) return true;
  if (code === 1) return false;
  return null;
}

// ---------------------------------------------------------------- textes

export const ACTION_FR = {
  get 'new'() { return tr('nouveau', 'new'); },
  get 'replace-game'() { return tr('remplace un fichier du jeu (sauvegardé)', 'replaces a game file (backed up)'); },
  get 'replace-mem'() { return tr('remplace un fichier installé avant par CBModTune (sauvegardé)', 'replaces a file CBModTune installed earlier (backed up)'); },
  get 'replace-run'() { return tr('remplace un fichier copié juste avant (sauvegardé)', 'replaces a file copied just before (backed up)'); },
};
