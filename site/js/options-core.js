// Étape « options » d'Installer et fichiers déjà présents : la partie PURE, testée par tests/options.test.mjs.
// Aucun DOM, aucun disque. Voir docs/launcher.md « Options choisies pendant Installer » et la spec §20 point 38.
import { visibleFiles, fileSize, formatSize, sizeMatches, sanitizeFileName } from './nexus.js';
import { tr } from './i18n.js';

// Noms sous lesquels un fichier Nexus peut déjà être dans <CBModTune>/downloads/ : celui que CBModTune lui donne
// (nom Nexus nettoyé, comme targetName de downloads.js), puis la forme préfixée « <mod>-<fichier> nom » qu'il
// prend quand ce nom est déjà pris par un autre téléchargement.
export function localNames(file, nexusId) {
  const id = file?.file_id;
  const name = sanitizeFileName(file?.file_name, `nexus-${nexusId}-${id}.zip`);
  return [name, sanitizeFileName(`${nexusId}-${id} ${name}`, name)];
}

// Un fichier trouvé sur le disque peut-il passer pour ce fichier Nexus ? Seulement si Nexus annonce sa taille
// et qu'elle correspond (sizeMatches : exacte en octets, à 1 Ko près si Nexus ne donne que des Ko). Sans taille
// annoncée, rien ne permet de le vérifier : CBModTune le télécharge.
export function canAdopt(file, size) {
  const expected = fileSize(file);
  return !!expected && Number.isFinite(size) && sizeMatches(expected, size);
}

// « J'ai déjà ce fichier » : null si l'archive choisie a la taille annoncée par Nexus, sinon la raison du refus.
export function sizeProblem(file, size) {
  const expected = fileSize(file);
  if (!expected) return tr('Nexus ne donne pas la taille de ce fichier : CBModTune ne peut pas vérifier que c\'est le bon.', 'Nexus doesn\'t give this file\'s size: CBModTune can\'t check it\'s the right one.');
  if (canAdopt(file, size)) return null;
  // Deux tailles qui s'écriraient pareil (« 1 Ko ») : en octets, pour que la différence se voie.
  const same = formatSize(size) === formatSize(expected.bytes);
  const fmt = (n) => (same ? tr(`${n} octets`, `${n} bytes`) : formatSize(n));
  return tr(`Ce n'est pas le bon fichier : il fait ${fmt(size)}, Nexus annonce ${fmt(expected.bytes)}.`,
    `This is not the right file: it's ${fmt(size)}, Nexus says ${fmt(expected.bytes)}.`);
}

// État d'un fichier pour l'utilisateur : 'game' (dans le jeu, d'après les manifestes de CBModTune),
// 'downloaded' (déjà dans downloads/), 'todo' (à télécharger).
export function fileState(fileId, { inGame, downloaded } = {}) {
  if (inGame?.has(fileId)) return 'game';
  if (downloaded?.has(fileId)) return 'downloaded';
  return 'todo';
}

const seenIds = (files) => visibleFiles(files).map((f) => f.file_id);

// Ce que l'utilisateur a confirmé dans l'étape options : les fichiers qu'il a vus (sans anciennes versions ;
// null si la liste n'était pas lue) et les points de choix du catalogue.
export function confirmRecord(files, choiceIds, at) {
  return { at, files: Array.isArray(files) ? seenIds(files) : null, choices: [...(choiceIds ?? [])] };
}

// Fichiers apparus sur Nexus depuis la confirmation.
export function newFileIds(files, confirmed) {
  if (!confirmed || !Array.isArray(confirmed.files) || !Array.isArray(files)) return [];
  const seen = new Set(confirmed.files);
  return seenIds(files).filter((id) => !seen.has(id));
}

// Faut-il demander les options de cet élément avant de télécharger ?
// { choiceIds: points de choix du catalogue, files: liste Nexus (ou null), confirmed: confirmRecord | null, self }
// Oui s'il y a quelque chose à décider (un choix du catalogue, ou plus d'un fichier visible sur Nexus) ET que
// ce n'est pas déjà confirmé : jamais confirmé, un nouveau point de choix, un nouveau fichier sur Nexus, ou une
// confirmation faite sans la liste des fichiers (qui en a plusieurs). « Installé par toi » : jamais.
export function needsOptions({ choiceIds = [], files = null, confirmed = null, self = false } = {}) {
  if (self) return false;
  const nFiles = Array.isArray(files) ? seenIds(files).length : 0;
  if (!choiceIds.length && nFiles <= 1) return false;
  if (!confirmed) return true;
  if (choiceIds.some((id) => !(confirmed.choices ?? []).includes(id))) return true;
  if (!Array.isArray(files)) return false;
  if (!Array.isArray(confirmed.files)) return nFiles > 1;
  return newFileIds(files, confirmed).length > 0;
}
