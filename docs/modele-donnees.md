# Modèle de données — catalogue JSON (phase 0)

Fichier : `site/data/catalog.demo.json`. Validé au chargement par `validateCatalog()` : un catalogue invalide est refusé
(`indexCatalog()` lève une erreur qui liste tous les défauts).

Colonnes des tableaux : **Oblig.** = le code lit le champ sans valeur par défaut (absent = erreur ou plantage) ;
« non » = facultatif, avec le comportement indiqué. **Validation** = ce que `validateCatalog()` contrôle réellement ;
« aucune » signifie que la règle n'est qu'une convention, à respecter à la main.

## Langue : champs `_en` (spec §20 point 37)

L'interface est en anglais par défaut, en français au choix. Chaque texte visible du catalogue est écrit en français
dans `<champ>` et en anglais dans `<champ>_en`, **clé placée juste après** la clé française :
`"label": "Gens et gangs", "label_en": "People & gangs"`. Le code lit `loc(obj, 'label')` (`site/js/i18n.js`) :
`label_en` en anglais s'il existe et n'est pas vide, sinon `label`. Une liste se traduit en liste de même longueur
(`anchors` → `anchors_en`, 4 chaînes ; une case vide en français reste vide en anglais). Les identifiants, valeurs codées
et noms propres ne se traduisent pas. Le test `tests/engine-en.test.mjs` vérifie que chaque champ ci-dessous a son `_en`
non vide, bien placé, sans lettre accentuée française.

| Objet | Champs traduits (`<champ>_en`) |
|---|---|
| `domains[]` | `label`, `module`, `intent.label` |
| `domains[].modes[]` | `name` (`Nice` / `Superb` / `Spectacular`), `label`, `summary`, `mods[].conditional` |
| `capabilities[]` | `label`, `anchors` (→ `anchors_en`, 4 chaînes) |
| `mods[]` | `role`, `note`, `study.innovation`, `study.value`, `visual.improves`, `variants[].note`, `install.files[].what` |
| `mods[].install.choices[]` | `label`, `question`, `options[].label`, `options[].pitch`, `options[].files[].what`, `defaults[].why` |
| `frameworks[]` | `nexus_id_note`, `install.files[].what` |
| `tools[]` | `label`, `install.files[].what` |
| `relations[]` | `reason` |
| `presets[]` | `description` |

Restent tels quels : `mods[].name`, `frameworks[].label`, `presets[].name`, `variants[].name`, `game.name` (noms
propres) ; `visual.fps` / `visual.vram` (valeurs codées `nul` / `faible` / `moyen` / `élevé`, que l'interface traduit) ;
`study.innovation` garde sa valeur française comme clé (couleur de l'étiquette), `innovation_en` sert à l'affichage ;
`study.source`, `notice`, `study_scale`, `install.note`, `frameworks[].note` (non affichés). Les messages de
`validateCatalog()` restent en français (ils s'adressent à qui écrit le catalogue).

Le moteur rend ses phrases dans la langue choisie (voir « Règles du moteur ») ; il recopie déjà la version de la langue
dans ses sorties (`resolveInstall` : `label`, `question`, `pitch`, `why`, `what`, libellés d'outils).

## Racine

| Clé | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `fixture` | booléen | oui | `true` = démonstration : déploiement interdit (`preparePlan` renvoie `deployAllowed: false`). | doit être un booléen |
| `catalog_version` | chaîne | oui | version du catalogue, recopiée dans le journal et le plan. | aucune |
| `notice` | chaîne | non | avertissement lisible sur la nature fictive des données. Non affiché par l'interface. | aucune |
| `game` | objet | oui | `id`, `name`, `builds[]` (versions proposées dans le sélecteur), `default_build`. | aucune |
| `frameworks[]` | liste | oui | outils **dans le jeu** (CET, RED4ext…) cités par `requires` (voir Outils). | voir Outils |
| `tools[]` | liste | non | outils **hors du jeu** (même forme que `frameworks`, `place: "outside"` par défaut). Absent = aucun. | voir Outils |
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
| `name` | chaîne | oui | nom affiché : `Beau`, `Superbe`, `Spectaculaire` (ids `essential`, `premium`, `full`). | aucune |
| `label` | chaîne | non | libellé de la classe de GPU (« Normal GPU »). Non affiché actuellement. | aucune |
| `gpu` | `"normal"` ou `"premium"` | oui | classe de GPU requise. Un mod qui n'apparaît dans aucun mode `normal` est réputé exiger un GPU premium (adéquation GPU de la barre du bas). | aucune |
| `summary` | chaîne | oui | une phrase sous le nom du mode. | aucune |
| `mods[]` | liste | oui | composition du mode : `{mod, variant?, conditional?}`. | voir lignes suivantes |
| `mods[].mod` | id de mod | oui | mod inclus dans le mode. Il devrait appartenir au domaine (non contrôlé). | doit exister dans `mods[]` |
| `mods[].variant` | chaîne | non | variante imposée par le mode. Absent = première variante du mod (ou aucune). | doit être un `name` de `variants[]` du mod |
| `mods[].conditional` | chaîne | non | condition à vérifier par l'utilisateur ; affichée « conditionnel » avec la phrase en infobulle. Sans effet sur le calcul. | aucune |

Appliquer un mode remplace les mods du domaine dans la sélection et fixe leurs variantes. Cocher ou décocher ensuite
donne un « combo personnalisé ». Mode recommandé : Superbe (`premium`) si le GPU est premium, sinon Beau
(`essential`) ; Spectaculaire n'est jamais recommandé d'office. Un domaine à modes n'est pas passé à `recommend()` par l'interface.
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
| `requires[]` | ids de `frameworks` / `tools`, ou null | oui | dépendances directes ; **null = non renseigné** (réserve dans le plan), `[]` = aucune. Les dépendances des outils eux-mêmes sont suivies par `resolveInstall`. | aucune (un id inconnu donne une réserve à la résolution, pas une erreur de catalogue) |
| `tech_cost` | nombre 0..1 ou null | oui (null admis) | coût technique estimé. **null ou absent = inconnu** : la composante P devient une fourchette (+0,5 sur la borne haute par mod inconnu). | aucune |
| `maintenance` | nombre 0..1 | non | charge de maintenance ; absent = 0. | aucune |
| `claims[]` | liste | oui | capacités déclarées (voir Claims). | voir Claims |
| `note` | chaîne | non | remarque affichée dans la fiche du mod. | aucune |
| `study` | objet | non | étude de l'utilisateur (voir ci-dessous). | aucune |
| `visual` | objet | non | données d'impact visuel (mods graphiques, voir ci-dessous). | aucune |
| `variants[]` | liste | non | variantes du mod (voir ci-dessous). | voir ci-dessous |
| `install` | objet | non | ce qui est copié et les points de choix à l'installation (voir Installation). Absent = « dossiers détectés à l'installation ». | voir Installation |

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

## Outils (`frameworks[]`, `tools[]`)

Les deux listes ont la même forme ; un identifiant ne peut pas être dans les deux.

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `id` | chaîne | oui | identifiant cité par `requires` (`cet`, `red4ext`…). | non vide, unique sur les deux listes |
| `label` | chaîne | oui | nom affiché. | non vide |
| `place` | `game` ou `outside` | non | `game` = dans le dossier du jeu (défaut des `frameworks`), `outside` = hors du jeu, dans un dossier de CBModTune (défaut des `tools`). | valeur connue si présent |
| `requires[]` | ids d'outils | non | dépendances entre outils (ArchiveXL, TweakXL, Codeware → RED4ext). Absent = aucune. | liste si présent ; ids non contrôlés |
| `nexus_id` | entier ou null | non | identifiant Nexus. Ceux des six frameworks sont donnés **de mémoire**, jamais cherchés sur Nexus (§12). | entier ou null si présent |
| `nexus_id_note` | chaîne | non | réserve sur le numéro (« à vérifier par l'utilisateur ») ; l'interface affiche « (à vérifier) ». | aucune |
| `demo` | booléen | non | `true` = l'outil lui-même est inventé pour la démo (affiché « exemple inventé »). | aucune |
| `note` | chaîne | non | remarque. Non affichée. | aucune |
| `install.files[]` | liste | non | fichiers copiés (voir Installation) ; `install.demo: true` = fichiers inventés. | voir Installation |

Démo : les six frameworks ont `place: "game"` et des fichiers de démonstration ; `tools[]` contient deux outils
**inventés** (`aic-local-llm` « Moteur d'IA sur ton PC », `omni-voices-engine` « Moteur de voix Omni Voices »), hors du jeu.

## Installation (`mods[].install`)

Principe (spec §20 point 21) : aucune logique écrite pour un mod. Tout est donné par les données et résolu par
`resolveInstall`. Ces données servent au plan affiché dans le navigateur ; l'installation réelle de CBModTune.exe (spec §20
point 30) ne s'en sert pas pour copier : elle lit les vrais fichiers des archives téléchargées et détecte leur racine.

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `demo` | booléen | non | `true` = fichiers, dossiers et choix **inventés** pour la démo ; affichés « exemple inventé ». | aucune |
| `note` | chaîne | non | remarque sur la nature des données. Non affichée. | aucune |
| `files[]` | liste | non | `{to, what, place?}` : `to` = dossier de destination (relatif au jeu, ou chemin hors du jeu), `what` = ce qui y est copié, en mots simples ; `place` = `game` (défaut pour un mod ou une option) ou `outside`. | `to` et `what` non vides ; `place` connue |
| `choices[]` | liste | non | points de choix (voir ci-dessous). | voir ci-dessous |

Dossiers du jeu utilisés par la démo (à vérifier sur une vraie installation) : `archive/pc/mod`, `mods/<nom>` (REDmod),
`bin/x64/plugins/cyber_engine_tweaks/mods/<nom>`, `red4ext/plugins/<nom>`, `r6/scripts/<nom>`, `r6/tweaks/<nom>`,
`engine/config/platform/pc`, plus `bin/x64`, `red4ext`, `engine/tools` pour les outils. Hors du jeu :
`%LOCALAPPDATA%\CBModTune\tools\<outil>`.

### Points de choix (`install.choices[]`)

| Champ | Type | Oblig. | Sens | Validation |
|---|---|---|---|---|
| `id` | chaîne | oui | identifiant, clé dans `profile.installChoices[modId]`. | non vide, unique dans le mod |
| `label` | chaîne | oui | nom court (« Voix »). | non vide |
| `question` | chaîne | oui | la question posée (« Quelle voix pour les personnages ? »). | non vide |
| `pick` | `one` ou `many` | oui | `one` = un seul parmi les options ; `many` = plusieurs, quand elles ne s'excluent pas. | valeur connue |
| `min` | entier | non | `many` seulement : nombre minimum d'options (défaut 0). `one` vaut toujours exactement 1. | 0 ≤ min ≤ nombre d'options |
| `options[]` | liste | oui | `{id, label, pitch?, requires?[], files?[]}` : `pitch` = une phrase simple ; `requires` = outils ajoutés si l'option est choisie ; `files` = ce qu'elle copie. | au moins une ; ids uniques ; `requires` liste |
| `defaults[]` | liste | oui | règles `{if?, then, why}`, lues dans l'ordre ; la **première** dont toutes les conditions sont vraies donne le défaut. La dernière, **sans `if`**, est le repli. `if` : `gpu` (`normal` / `premium`) et/ou `lang` (code de langue court, `fr`). `then` : un id (`one`) ou une liste d'ids (`many`, au moins `min`). `why` : la raison, en mots simples. | dernier défaut sans `if` ; clés et valeurs de `if` connues (sauf `lang`, libre) ; `then` valide |

Démo : AI Companions porte trois points de choix, **inventés** sauf les noms Omni Voices et Pocket (donnés par
l'utilisateur) : Voix (Omni Voices contre Pocket, `one`, Omni Voices si GPU premium) ; Packs de langue (`many`, `min: 1`,
langue du navigateur + English, sinon English) ; Cerveau de l'IA (service en ligne avec clé d'API, ou modèle sur le PC
qui demande l'outil `aic-local-llm` hors du jeu ; local si GPU premium). Sept autres mods ont des `files` de démonstration.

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

- Langue : le moteur importe `tr` / `loc` de `site/js/i18n.js` et lit la langue **à chaque appel** (sous Node sans
  stockage : anglais ; `useLang('fr')` pour les tests). Phrases rendues : `text` / `why` d'`explainMod`, `text` des
  exclusions et des `blockers`, `blocking` / `reserves` / `deployReason` du plan, `reserves` et libellés de
  `resolveInstall`, `fmtScore(null)`, `scoreWord`, `levelLabel`, `levelTerm`, `capLabel` / `capLower`, et les tables
  `LEVEL_LABELS`, `LEVEL_TERMS`, `EXPOSURE_LABELS`, `TECH[x].label|term`, `RELATION_KINDS[x].label|term` (getters).
  Les identifiants (`decision: 'retenu'`, `'redondant'`…, `type`, `tone`, `fit`) ne changent jamais.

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
- `preparePlan(idx, profile, ctx?)` : lecture seule ; actions ajouter / retirer / conserver par rapport au profil installé,
  frameworks directement requis, points bloquants (version, conflit confirmé), réserves (version inconnue, dépendances
  non renseignées, paires non prouvées, ensemble de 3 mods ou plus sans preuve). `deployAllowed` est toujours `false`.
  Expose aussi `install = resolveInstall(idx, profile, ctx)`.
- `resolveInstall(idx, profile, ctx)` : lecture seule. `ctx = {gpuTier: 'normal' | 'premium' | null, lang: 'fr-FR'…}`
  (l'interface passe la carte graphique choisie ou détectée et `navigator.language`). Renvoie :
  - `choices[]` : un par point de choix des mods sélectionnés : `{mod, modName, id, label, question, pick, min, demo,
    options: [{id, label, pitch, requires, files, selected, isDefaultOption}], selected[], default[], isDefault,
    userChoice, ignored, why, rule}`. Sélection = `profile.installChoices[modId][choiceId]` s'il est valide (ids
    connus, sans doublon, un seul pour `one`, au moins `min` pour `many`), sinon le défaut par règle (`ignored: true`
    si un choix enregistré était invalide). `why` = raison du défaut, même quand l'utilisateur a choisi autre chose.
  - `deps[]` : outils requis par les mods sélectionnés **et** par les options choisies, transitivement, dans l'ordre
    d'installation (un outil après ceux dont il a besoin ; sinon ordre de découverte) :
    `{id, kind: 'framework' | 'tool', label, place, nexus_id, nexus_id_note, neededBy[] (noms des demandeurs directs ;
    une option s'écrit « Mod : Option »), status: 'installed' | 'to_install', files[], demo, filesDemo}`.
    `installed` si l'id est dans `profile.installedDeps`.
  - `items[]` : tout ce qui serait installé, dans l'ordre : outils, puis chaque mod suivi de ses options choisies.
    `{key, kind: 'framework' | 'tool' | 'mod' | 'option', label, nexus_id | null, parent? (option), files[], filesKnown,
    demo, status}` ; une option a pour clé `modId#choiceId=optionId` et `parentLabel`. Contrat repris par le futur
    gestionnaire de téléchargements : garder ces noms.
  - `byFolder[]` : `{folder, place: 'game' | 'outside' | 'detected', entries: [{what, from, status, demo}]}`, dossiers du
    jeu puis hors du jeu (ordre alphabétique), puis une seule entrée `detected` (`folder: null`) pour les mods et outils
    sans `install.files` : « dossiers détectés à l'installation » (l'installateur réel lira la racine de l'archive).
  - `reserves[]` : dépendances non renseignées (`requires: null`, une seule ligne pour tous ces mods), outil inconnu
    des listes, boucle entre outils (chaque outil reste listé une fois) ; `missing[]` : `{id, neededBy}` des outils inconnus.
  - `demo` : vrai si un élément utilisé est marqué inventé.

## Profil (localStorage `mem.profile.v1`, export JSON)

`schema: 1`, `name`, `build`, `installed[]` (profil actuel déclaré), `selection[]` (proposition), `pinned[]`, `excluded[]`,
`preset` (id ou null), `variants` (`{modId: nom de variante}`), `gpu` (`auto` / `normal` / `premium`), `gfxMode` (id de mode ou null),
`journal[]` `{date, type, text, catalog_version, engine_version}`. (`snapshots[]`, présent dans d'anciens profils, est ignoré.)
Installation : `installChoices` (`{modId: {choiceId: id | [ids]}}`, choix faits sous la ligne du mod dans Téléchargements),
`installedDeps[]` (ids d'outils notés présents par le dernier essai), `lastInstall` (photo en mots du dernier essai :
`{date, build, added, removed, demo, choices: [{modName, label, selected[], isDefault, demo}], deps: [{label, place,
present, neededBy[]}], missing[], reserves[], byFolder}`, rouverte depuis Profil, « Dernière installation »).
À l'import, les ids inconnus du catalogue, les variantes inexistantes et les valeurs hors liste sont écartés ; pour
l'installation : mods, points de choix, options et outils inconnus écartés, `lastInstall` illisible (date invalide) oublié.
Un ancien profil sans ces champs se relit sans erreur (valeurs vides).
L'état d'affichage (onglet, module, portée de l'inspecteur) est rangé à part, dans `mem.ui.v1`.
