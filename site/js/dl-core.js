// Onglet Téléchargements par loadout (spec §20 point 39) : la partie PURE, testée par tests/dl-loadout.test.mjs.
// Aucun DOM, aucun disque, aucun texte affiché (les mots sont dans downloads.js, traduits à chaque appel).
//
// L'onglet ne montre pas une liste de téléchargements : il montre l'ensemble choisi, en groupes qui se complètent —
// le preset actif (ses mods), le mode graphique (ses mods), les outils qu'ils demandent, et les mods ajoutés par un
// lien nxm:// collé. Chaque groupe a son avancement (« N / M prêts » et une barre).

export const GROUP_ORDER = ['preset', 'graphics', 'tools', 'other'];

// Groupe d'un élément : celui que donne main.js (downloadItems : group), sinon d'après sa nature.
export function groupOf(item) {
  if (GROUP_ORDER.includes(item?.group)) return item.group;
  if (item?.kind === 'framework') return 'tools';
  if (String(item?.key ?? '').startsWith('nxm:')) return 'other';
  return 'preset';
}

// [{ id, name, items }] dans l'ordre preset → graphismes → outils → autres ; groupes vides absents.
// name : groupName du premier élément du groupe (nom du preset, du mode graphique), '' sinon.
export function groupItems(items) {
  const by = new Map(GROUP_ORDER.map((id) => [id, []]));
  for (const it of items ?? []) by.get(groupOf(it)).push(it);
  return GROUP_ORDER.filter((id) => by.get(id).length).map((id) => {
    const list = by.get(id);
    return { id, name: list.find((i) => typeof i.groupName === 'string' && i.groupName)?.groupName ?? '', items: list };
  });
}

// Prêt : téléchargé (application), lien prêt (navigateur) ou « Installé par toi » (rien à télécharger).
const READY = new Set(['done', 'link-ready', 'self']);

// Avancement d'un élément (0 à 100) : prêt = 100 ; sinon la moyenne de ses fichiers cochés (terminé = 100).
// files : [{ status, progress }] des fichiers cochés.
export function itemPercent(status, files) {
  if (READY.has(status)) return 100;
  const list = files ?? [];
  if (!list.length) return 0;
  return Math.floor(list.reduce((a, f) => a + (f.status === 'done' ? 100 : Number(f.progress) || 0), 0) / list.length);
}

// Avancement d'un groupe : entries = [{ status, percent, linked }] (linked = l'élément a un lien Nexus).
// Un élément sans lien Nexus ne peut pas être téléchargé : il est montré, mais ne compte pas.
// Rend { ready, total, percent, complete }.
export function groupProgress(entries) {
  const linked = (entries ?? []).filter((e) => e.linked);
  const ready = linked.filter((e) => READY.has(e.status)).length;
  const total = linked.length;
  const percent = total ? Math.floor(linked.reduce((a, e) => a + (READY.has(e.status) ? 100 : Number(e.percent) || 0), 0) / total) : 0;
  return { ready, total, percent, complete: total > 0 && ready === total };
}

// Le contrôle global, en haut de l'onglet (et dans la fenêtre d'Installer pendant les téléchargements).
// active : un travail tourne ou attend dans la file ; paused : l'utilisateur a mis en pause.
export function controls({ paused, active }) {
  if (paused) return ['resume', 'stop'];
  if (active) return ['pause', 'stop'];
  return ['all'];
}

// Reprendre un fichier partiel (.part) ? Seulement si la taille attendue est connue (la fin reste vérifiable) et que
// le morceau est plus petit qu'elle. Sinon on recommence le fichier depuis zéro.
// Rend 'fresh' (pas de morceau), 'resume' ou 'restart' (effacer le morceau, puis repartir de zéro).
export function resumePlan({ partBytes, expectedBytes }) {
  const part = Number(partBytes) || 0;
  if (part <= 0) return 'fresh';
  if (!Number.isFinite(expectedBytes) || expectedBytes <= 0) return 'restart';
  return part < expectedBytes ? 'resume' : 'restart';
}

// curl dit que le serveur ne sait pas reprendre : 33 (pas de plages d'octets), 36 (reprise impossible),
// 22 avec HTTP 416 (plage refusée). On recommence alors le fichier depuis zéro.
export function resumeFailed(code, done) {
  return code === 33 || code === 36 || (code === 22 && done?.http === 416);
}

// État de pause gardé entre deux lancements (mem.downloads.pause.v1) : { paused, keys } nettoyé.
export function readPause(raw) {
  const keys = raw && typeof raw === 'object' && raw.paused === true && Array.isArray(raw.keys)
    ? [...new Set(raw.keys.filter((k) => typeof k === 'string' && k))] : [];
  return { paused: keys.length > 0, keys };
}
