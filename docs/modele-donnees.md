# Modèle de données — catalogue JSON (phase 0)

Fichier : `site/data/catalog.demo.json`. Validé au chargement par `validateCatalog()` : un catalogue invalide est refusé.

| Clé | Contenu |
|---|---|
| `fixture` | **obligatoire**, booléen. `true` = démonstration : déploiement interdit. |
| `catalog_version` | version du catalogue, recopiée dans les snapshots et le journal. |
| `game` | `builds` proposés, `default_build`. |
| `frameworks[]` | `id`, `label`. |
| `domains[]` | `id`, `label`, `module` (nom du module ou null), `intent` : `label`, `caps[]` = `{cap, weight > 0, target 1..3}`. |
| `capabilities[]` | `id` stable (`population.gangs.motorized`), `domain`, `parent`, `label` sans spoiler, `vanilla` 0..3 ou null, `anchors[4]` (grille propre à la capacité). |
| `mods[]` | `id` (`nexus:cyberpunk2077:<id>`), `nexus_id`, `name`, `role`, `domains[]`, `release` `{version, game_builds[] ou null = inconnu}`, `requires[]` (ou null = non renseigné), `tech_cost` 0..1 ou null, `maintenance` 0..1, `claims[]`. |
| `claims[]` | `cap`, `op` (add / extend / replace / remove), `level` 0..3 ou **null = non évalué**, `exposure` (frequent / occasional / rare). |
| `mods[].study` | évaluation de l'utilisateur : `innovation` (échelle `study_scale`), `value`, `source`. Affichée, jamais utilisée dans la note. |
| `presets[]` | `id`, `name`, `description`, `mods[]` (liste explicite, figée : un mod ajouté au catalogue n'y entre pas tout seul). |
| `relations[]` | `id`, `participants[]` (≥ 2), `kind` (complements / synergy / overlap / replaces / technical), `direction` (pour replaces), `scope[]`, `reason` (3 à 10 mots), `technical_status`, `evidence`, `effect` (synergie : `{cap, level, exposure}`). |

États techniques : `tested_compatible`, `author_declared_compatible`, `conditional`, `unknown`, `suspected_conflict`, `confirmed_conflict`.
Une paire sans relation est `unknown`, jamais compatible.

## Règles du moteur (`site/engine/engine.js`)

- Niveau effectif d'une capacité = max(vanilla, niveaux connus), **sans addition**. Une contribution inconnue → fourchette [bas, 3].
  Un ajout et un retrait simultanés → composition inconnue.
- Une synergie n'étend la couverture que si tous ses participants sont présents.
- `C = Σ w·min(L/t, 1) / Σ w`, calculée en bornes basse/haute.
- Note = `100·clamp(0,65C + 0,20D + 0,15E − 0,15R − 0,10M − 0,10P)`. Coefficients non calibrés ;
  aucune note si un conflit est confirmé ou si une version n'est pas prise en charge.
- Recherche exhaustive (≤ 12 candidats par module), filtre de Pareto, marge d'indécision ±2 → combo le plus court.

## Profil (localStorage `mem.profile.v1`, export JSON)

`schema: 1`, `name`, `build`, `installed[]` (profil actuel déclaré), `selection[]` (proposition), `pinned[]`, `excluded[]`,
`journal[]` `{date, type, text, catalog_version, engine_version}`, `snapshots[]` `{date, build, mods, pinned, catalog_version, engine_version}`.
