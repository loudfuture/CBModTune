# Modèle de données — catalogue JSON (phase 0)

Fichier : `site/data/catalog.demo.json`. Validé au chargement par `validateCatalog()` : un catalogue invalide est refusé
(`indexCatalog()` lève une erreur qui liste tous les défauts).

Colonnes des tableaux : **Oblig.** = le code lit le champ sans valeur par défaut (absent = erreur ou plantage) ;
« non » = facultatif, avec le comportement indiqué. **Validation** = ce que `validateCatalog()` contrôle réellement ;
« aucune » signifie que la règle n'est qu'une convention, à respecter à la main.

## Racine

| Clé | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `fixture` | booléen | oui | `true` = démonstration : déploiement interdit (`preparePlan` renvoie `deployAllowed: false`). | doit être un booléen |
| `catalog_version` | chaîne | oui | version du catalogue, recopiée dans le journal, les snapshots et le plan. | aucune |
| `notice` | chaîne | non | avertissement lisible sur la nature fictive des données. Non affiché par l'interface. | aucune |
| `game` | objet | oui | `id`, `name`, `builds[]` (versions proposées dans le sélecteur), `default_build`. | aucune |
| `frameworks[]` | liste | oui | `id`, `label` : dépendances techniques citées par `mods[].requires`. | aucune |
| `domains[]` | liste | oui | modules d'expérience (voir plus bas). | voir Domaines |
| `capabilities[]` | liste | oui | mécaniques atomiques. | voir Capacités |
| `mods[]` | liste | oui | mods du catalogue. | voir Mods |
| `relations[]` | liste | oui | associations entre mods. | voir Relations |
| `presets[]` | liste | non | listes de mods disponibles. Absent = aucun preset. | voir Presets |
| `study_scale[]` | liste de chaînes | non | échelle d'innovation de l'étude utilisateur, de la plus forte à la plus faible (`Exceptionnelle` … `Dépassée`). Référence documentaire : le code ne la lit pas. | aucune |

## Domaines (`domains[]`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `id` | chaîne | oui | identifiant stable (`population`, `graphismes`…). | aucune (unicité non contrôlée) |
| `label` | chaîne | oui | nom court, affiché dans la barre latérale. | aucune |
| `module` | chaîne ou null | oui | titre du module d'expérience (« Population vivante »). | aucune |
| `intent` | objet | non | objectif du module. Sans `intent` : pas de recommandation, pas de note ; les mods sont « non évalué ». | voir ci-dessous |
| `decision` | chaîne | non | `"modes"` : le module se décide par modes prédéfinis au lieu de la recherche de combos. Seule valeur reconnue. | aucune |
| `modes[]` | liste | si `decision: "modes"` | modes prédéfinis (voir ci-dessous). | voir ci-dessous |

Un module n'apparaît dans la barre latérale que s'il contient au moins un mod.

### Objectif (`intent`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `label` | chaîne | oui | l'objectif en une phrase, affiché sous le titre du module. | aucune |
| `caps[]` | liste | oui | capacités visées : `{cap, weight, target}`. | voir lignes suivantes |
| `caps[].cap` | id de capacité | oui | mécanique visée. | doit exister dans `capabilities[]` |
| `caps[].weight` | nombre | oui | poids w(c) dans la couverture C. | `> 0` |
| `caps[].target` | nombre | oui | niveau cible t(c) ; atteint = couverture pleine pour cette capacité. En pratique 1 à 3 (une cible > 3 n'est jamais atteinte). | `> 0` |

Les capacités du domaine absentes de `intent.caps` sont affichées (« Autres mécaniques du domaine ») mais n'entrent pas dans la note.

### Modes (`modes[]`, domaines `decision: "modes"`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `id` | chaîne | oui | identifiant, mémorisé dans le profil (`gfxMode`). L'interface attend `essential` et `premium` pour la recommandation selon le GPU. | aucune |
| `name` | chaîne | oui | nom affiché : `Essential`, `Premium Normal`, `Premium Full`. | aucune |
| `label` | chaîne | non | libellé de la classe de GPU (« Normal GPU »). Non affiché actuellement. | aucune |
| `gpu` | `"normal"` ou `"premium"` | oui | classe de GPU requise. Un mod qui n'apparaît dans aucun mode `normal` est réputé exiger un GPU premium (adéquation GPU de la barre du bas). | aucune |
| `summary` | chaîne | oui | une phrase sous le nom du mode. | aucune |
| `mods[]` | liste | oui | composition du mode : `{mod, variant?, conditional?}`. | voir lignes suivantes |
| `mods[].mod` | id de mod | oui | mod inclus dans le mode. Il devrait appartenir au domaine (non contrôlé). | doit exister dans `mods[]` |
| `mods[].variant` | chaîne | non | variante imposée par le mode. Absent = première variante du mod (ou aucune). | doit être un `name` de `variants[]` du mod |
| `mods[].conditional` | chaîne | non | condition à vérifier par l'utilisateur ; affichée « conditionnel » avec la phrase en infobulle. Sans effet sur le calcul. | aucune |

Appliquer un mode remplace les mods du domaine dans la sélection et fixe leurs variantes. Cocher ou décocher ensuite
donne un « combo personnalisé ». Mode recommandé : Premium Normal (`premium`) si le GPU est premium, sinon Essential
(`essential`) ; Premium Full n'est jamais recommandé d'office. Un domaine à modes n'est pas passé à `recommend()` par l'interface.
L'écran dédié est aujourd'hui câblé sur le seul domaine `graphismes`.

## Capacités (`capabilities[]`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `id` | chaîne | oui | identifiant stable (`population.gangs.motorized`). | aucune (unicité non contrôlée) |
| `domain` | id de domaine ou null | oui | domaine de rattachement ; null pour un repère transversal (`story.main`). | si non null, doit exister |
| `parent` | chaîne ou null | non | capacité parente. Non lu par le moteur : pas de déduplication parent/enfant (§8.1) à ce stade. | aucune |
| `label` | chaîne | oui | libellé sans spoiler. | aucune |
| `vanilla` | entier 0..3 ou null | oui | niveau du jeu de base ; null = inconnu (fourchette). | entier 0..3 ou null |
| `anchors[4]` | 4 chaînes | oui | sens de chaque niveau pour cette capacité ; l'ancre du niveau atteint forme la phrase grise sous la barre. | aucune |
| `anchor_only` | booléen | non | repère, pas une mécanique : une ligne discrète au lieu d'une barre (campagne principale). | aucune |

## Mods (`mods[]`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `id` | chaîne | oui | `nexus:cyberpunk2077:<id>` ; `demo:<nom>` quand `nexus_id` est null. | aucune (format et unicité non contrôlés) |
| `nexus_id` | entier ou null | oui | identifiant Nexus. **null autorisé** : mod réel dont l'identifiant n'est pas connu. Il est interdit de le chercher sur Nexus (§12) ; l'utilisateur le fournira. Sans identifiant, aucun lien vers une page n'est affiché. | aucune |
| `name` | chaîne | oui | nom complet. | aucune |
| `role` | chaîne | oui | rôle concret en quelques mots. | aucune |
| `domains[]` | ids de domaines | oui | modules où le mod apparaît ; un mod peut en avoir plusieurs (The Gangs of Night City, Reinforcements). | chaque id doit exister |
| `release` | objet | oui | `version` (chaîne, `DEMO` en démonstration) ; `game_builds[]` = versions du jeu prises en charge, **null = inconnu** (réserve, pas de blocage). Une version absente de la liste bloque le mod. | aucune |
| `requires[]` | ids de frameworks ou null | oui | dépendances ; **null = non renseigné** (réserve dans le plan), `[]` = aucune. | aucune (ids non contrôlés) |
| `tech_cost` | nombre 0..1 ou null | oui (null admis) | coût technique estimé. **null ou absent = inconnu** : la composante P devient une fourchette (+0,5 sur la borne haute par mod inconnu). | aucune |
| `maintenance` | nombre 0..1 | non | charge de maintenance ; absent = 0. | aucune |
| `claims[]` | liste | oui | capacités déclarées (voir Claims). | voir Claims |
| `note` | chaîne | non | remarque affichée dans la fiche du mod. | aucune |
| `study` | objet | non | étude de l'utilisateur (voir ci-dessous). | aucune |
| `visual` | objet | non | données d'impact visuel (mods graphiques, voir ci-dessous). | aucune |
| `variants[]` | liste | non | variantes du mod (voir ci-dessous). | voir ci-dessous |

### Claims (`claims[]`, aussi dans `variants[].claims`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `cap` | id de capacité | oui | mécanique touchée. | doit exister |
| `op` | `add` / `extend` / `replace` / `remove` | oui | opération. Seul `remove` est traité à part (niveau ramené à 0) ; les trois autres comptent comme un apport. | aucune |
| `level` | entier 0..3 ou null | oui | niveau atteint ; **null = non évalué** (fourchette [bas, 3]). Le catalogue de démonstration n'en contient plus. | entier 0..3 ou null (claims du mod seulement) |
| `exposure` | `frequent` / `occasional` / `rare` | non | fréquence de rencontre, poids 1 / 0,6 / 0,3 dans D. Absent = exposition inconnue (fourchette sur D). | valeur connue si présent (claims du mod seulement) |

### Variantes (`variants[]`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `name` | chaîne | oui | nom de la variante (`Balanced`, `Ultra`, `No Custom Rain`, `PTNext`, `4K`). | aucune (unicité non contrôlée) |
| `claims[]` | liste de claims | non | si présent, **remplace entièrement** les `claims` du mod ; absent = les claims du mod s'appliquent. | chaque `cap` doit exister ; niveau et exposition **non contrôlés** |
| `vram` | chaîne | non | coût VRAM propre à la variante ; remplace `visual.vram` à l'affichage. | aucune |
| `note` | chaîne | non | remarque (« laisse la pluie à Nova Rain »). Non affichée actuellement. | aucune |

Variante active (`variantOf`) : celle nommée dans `profile.variants[modId]`, sinon la **première** de la liste.
`claimsOf` renvoie les claims de la variante active s'il y en a, sinon ceux du mod.

Règle de composition : les claims d'une variante entrent dans `effectiveLevels` comme ceux d'un mod. Plusieurs mods sur
la même capacité donnent le **maximum, jamais la somme** ; une variante ne s'ajoute pas au mod, elle le remplace.

Portée : les variantes sont prises en compte par `effectiveLevels`, `evaluate` (via `ctx.variants`), `moduleScore` et
`modContribution`. Elles ne le sont pas par `recommend` (le contexte ne transmet pas les variantes), `compare`, ni par
les raisons « redondant » et « remplacé » d'`explainMod`, qui lisent les claims du mod. Sans conséquence aujourd'hui :
seuls des mods graphiques ont des variantes, et leur domaine ne passe pas par `recommend`.

### Impact visuel (`visual`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `impact` | entier 1..10 | oui dans `visual` | impact visuel perceptible, estimation de l'utilisateur. Sert au tri de la liste ; n'entre pas dans la note. | aucune (le test exige 1..10 pour les mods graphiques) |
| `improves` | chaîne | oui dans `visual` | ce que le mod améliore, en quelques mots. | aucune |
| `fps` | `nul` / `faible` / `moyen` / `élevé` | oui dans `visual` | coût en FPS, estimation de démonstration. | aucune |
| `vram` | même échelle | oui dans `visual` | coût VRAM par défaut (une variante peut le remplacer). | aucune |
| `source` | chaîne | oui dans `visual` | provenance des estimations. | aucune |

### Étude (`study`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `innovation` | chaîne | oui dans `study` | un degré de `study_scale`. | aucune |
| `value` | chaîne | oui dans `study` | valeur ajoutée en une phrase. | aucune |
| `source` | chaîne | oui dans `study` | auteur et date de l'étude. | aucune |

Affichée dans le tableau et la fiche, **jamais utilisée dans la note**. Présente sur les 18 mods du §11.

## Relations (`relations[]`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `id` | chaîne | oui | identifiant. | aucune |
| `participants[]` | ids de mods | oui | mods concernés. | au moins 2 ; chacun doit exister |
| `kind` | `complements` / `synergy` / `overlap` / `replaces` / `technical` | oui | nature fonctionnelle. | valeur connue |
| `direction` | id de mod | si `replaces` | le mod qui remplace l'autre. | doit être un participant (pour `replaces`) |
| `scope[]` | ids de capacités | non | capacités concernées, affichées dans la fiche. | aucune |
| `reason` | chaîne | oui | raison en 3 à 10 mots. | aucune (longueur non contrôlée) |
| `technical_status` | un des 6 états | non | statut technique ; absent = `unknown`. | état connu si présent |
| `evidence` | chaîne | non | provenance de la preuve ; `demo-only` est affiché « fictive », absent « aucune ». | aucune |
| `effect` | `{cap, level, exposure}` | si `synergy` documentée | niveau ajouté sur `cap` quand **tous** les participants sont présents. | **aucune** (une capacité inconnue fait échouer le calcul) |
| `priority` | id de mod | non | qui passe avant l'autre dans un recoupement (« Nova Rain passe avant Nova City 2 »). Affichage seulement : n'entre ni dans les niveaux ni dans la note ; compté comme « arbitrage à vérifier ». | doit être un participant |
| `requires_variant` | `{mod, variant}` | non | la priorité suppose cette variante ; si la variante active diffère, l'écran propose « Appliquer » pour la choisir. | aucune |

États techniques : `tested_compatible`, `author_declared_compatible`, `conditional`, `unknown`, `suspected_conflict`, `confirmed_conflict`.
Une paire sans relation est `unknown`, jamais compatible. Plusieurs relations sur une paire : le statut le plus grave l'emporte.

## Presets (`presets[]`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `id` | chaîne | oui | identifiant, mémorisé dans le profil (`preset`). | non vide |
| `name` | chaîne | oui | nom affiché (`ESSENTIALS`, `COMPLETE`). | non vide |
| `description` | chaîne | non | phrase affichée dans l'onglet Profil. | aucune |
| `mods[]` | ids de mods | oui | **liste des mods disponibles**, explicite et figée : un mod ajouté au catalogue n'y entre pas tout seul. | non vide ; chaque id doit exister |

Un preset ne coche rien : il fixe le pool de candidats (`profile.pool` passé à `recommend`). Pool = mods du preset
+ mods épinglés + tous les mods graphiques (un preset ne restreint pas les graphismes). Hors pool : exclu avec la raison
« hors du preset » et masqué des modules. Appliquer ou retirer un preset relance la **sélection automatique** (combos
retenus de chaque module, jusqu'à stabilité). Les modifications manuelles ultérieures conservent le preset.

## Règles du moteur (`site/engine/engine.js`)

- Niveau effectif d'une capacité = max(vanilla, niveaux connus), **sans addition**. Une contribution inconnue → fourchette [bas, 3].
  Un ajout et un retrait simultanés → composition inconnue. Les variantes actives remplacent les claims du mod.
- Une synergie n'étend la couverture que si tous ses participants sont présents.
- `C = Σ w·min(L/t, 1) / Σ w`, calculée en bornes basse/haute. D = meilleure exposition des mods qui portent le niveau.
- E (combo seul) = moyenne des poids techniques des paires internes (1 / 0,7 / 0,5 / 0 / 0 / 0) et des versions
  (prise en charge 0,7, inconnue ou non prise en charge 0) ; combo vide → 0. R = part des mods sans apport propre (hors épinglés).
  M = min(1, Σ maintenance / 2). P = min(1, Σ tech_cost / 2), en fourchette si un coût est inconnu.
- Note = `100·clamp(0,65C + 0,20D + 0,15E − 0,15R − 0,10M − 0,10P)`. Coefficients non calibrés ;
  aucune note si un conflit est confirmé ou si une version n'est pas prise en charge.
- `recommend` : recherche exhaustive (≤ 12 candidats par module, sinon optimum non garanti), candidats hors pool, exclus,
  non pris en charge ou en conflit confirmé avec le profil écartés ; filtre de Pareto ; marge d'indécision ±2 → combo le plus court.
  Jusqu'à 3 alternatives non dominées, à 20 points au plus sous le combo retenu.
- Statut de chaque mod non retenu (`explainMod`) : **ajoutable** (apport propre, aucun conflit connu) ou **à éviter**
  (incompatible, conflit suspecté, redondant, remplacé) ; « exclu » pour un mod exclu par l'utilisateur ou hors preset.
- `moduleScore` : note de la **sélection actuelle** du module (pas du combo recommandé), avec variantes ; null si bloquée.
- `modContribution` : apport d'un mod en points de note du module = note de la sélection avec ce mod − sans lui
  (coché : ce qu'on perd en le retirant ; non coché : ce qu'on gagne en l'ajoutant). Les autres mods bloquants sont
  écartés de la base ; `blocked` si le mod lui-même bloque.
- `preparePlan` : lecture seule ; actions ajouter / retirer / conserver par rapport au profil installé, frameworks requis,
  points bloquants (version, conflit confirmé), réserves (version inconnue, dépendances non renseignées, paires non
  prouvées, ensemble de 3 mods ou plus sans preuve). `deployAllowed` est toujours `false`.

## Profil (localStorage `mem.profile.v1`, export JSON)

`schema: 1`, `name`, `build`, `installed[]` (profil actuel déclaré), `selection[]` (proposition), `pinned[]`, `excluded[]`,
`preset` (id ou null), `variants` (`{modId: nom de variante}`), `gpu` (`auto` / `normal` / `premium`), `gfxMode` (id de mode ou null),
`journal[]` `{date, type, text, catalog_version, engine_version}`, `snapshots[]` `{date, build, mods, pinned, catalog_version, engine_version}`.
À l'import, les ids inconnus du catalogue, les variantes inexistantes et les valeurs hors liste sont écartés.
L'état d'affichage (onglet, module, portée de l'inspecteur) est rangé à part, dans `mem.ui.v1`.
