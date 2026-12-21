# CBModTune (anciennement MOD EXPERIENCE MANAGER, MEM)
## Cahier des charges fonctionnel et technique — dossier de transmission à un LLM

**Version du document :** 1.0 — 12 décembre 2026  
**Statut :** conception, aucun moteur de décision ni installateur opérationnel validé.  
**Nom :** CBModTune depuis le 18/12/2026 (§20 point 35) ; nom de travail d'origine : Mod Experience Manager (MEM). Les points datés du §20 gardent le nom de leur époque.  
**Cible initiale :** Cyberpunk 2077, Windows 10/11, profil de référence Cyberpunk 2.5 (version cible demandée, à détecter et vérifier réellement).  
**Ambition ultérieure :** moteur réutilisable pour d'autres jeux, sans développer le multijeu dans le MVP.

## 0. Instructions de reprise pour le LLM

Ce document contient les décisions de conception, les exigences et des propositions d'implémentation. Ne pas repartir de zéro ni transformer le produit en un gestionnaire de mods conventionnel. Les maquettes antérieures sont des références visuelles, pas une preuve de compatibilité ni une application fonctionnelle. Les valeurs 94/100 et les deltas numériques montrés dans les maquettes sont fictifs. Ne pas les intégrer comme données réelles.

Priorité absolue : faire comprendre rapidement **ce que le jeu devient, quelle combinaison est pertinente, pourquoi un mod est retenu plutôt qu'un autre, et ce qui peut réellement cohabiter**. L'utilisateur ne veut pas refaire le tri du catalogue à chaque retour au jeu. Les choix techniques ci-dessous sont des propositions, à modifier si nécessaire en expliquant la raison, sans perdre les invariants UX.

## 1. Problème et proposition de valeur

Aujourd'hui, le joueur parcourt des centaines de fiches, compare des promesses, vérifie les versions, dépendances, conflits et recoupements, installe manuellement, puis recommence après quelques mois. Les gestionnaires traditionnels traitent principalement des fichiers et des listes de mods. Le problème est en amont : la décision fonctionnelle.

CBModTune inverse cette logique : le joueur sélectionne des **modules d'expérience**, puis le logiciel compose et explique un ensemble de mods adapté à ses intentions, à son installation et à ses contraintes. Il conserve les décisions dans un profil évolutif. Le joueur peut reprendre le contrôle à tout moment.

Cas fondateur : jouer à Cyberpunk avec AI Companions (LLM), éventuellement enrichir les interactions, la population, les conséquences des actions et les événements. La fidélité absolue au vanilla n'est pas une obligation : les transformations sont bienvenues lorsqu'elles sont pertinentes. Le joueur ne veut ni fonctionnalités marketing sans effet tangible, ni dix mods qui réalisent la même chose, ni une campagne spoilée par le catalogue.

**Promesse :** moins de recherche, moins de redondance, plus de compréhension et de valeur nette. Le bon résultat n'est pas nécessairement celui qui contient le plus de mods.

### Hors objectifs

- Ne pas devenir un catalogue Nexus avec une nouvelle apparence.
- Ne pas promettre une compatibilité universelle ou une stabilité non testée.
- Ne pas substituer un score opaque à la décision humaine.
- Ne pas imposer un LLM en temps réel au joueur ; l'application doit fonctionner localement avec son catalogue déjà disponible.
- Ne pas réécrire les mods, fusionner arbitrairement leurs scripts ni distribuer leurs fichiers sans autorisation.
- Ne pas imposer le respect du vanilla : proposer ce critère comme préférence facultative.

## 2. Terminologie fondamentale

| Terme | Définition |
|---|---|
| Module d'expérience | Objectif fonctionnel, par exemple Population vivante. Ce n'est pas un mod téléchargeable. |
| Domaine | Famille de modules : population, relations, factions, criminalité, etc. |
| Capacité | Mécanique atomique observable, par exemple gangs motorisés ou mémoire des relations. |
| Mod | Projet externe identifié par une source et un identifiant stable. |
| Variante | Configuration/version optionnelle d'un mod, susceptible de changer ses capacités et ses compatibilités. |
| Combo | Ensemble de mods, versions, variantes et dépendances qui répond à une intention. |
| Profil | Intentions, mods actifs/épinglés, versions, configurations et historique du joueur. |
| Delta | Différence de couverture et d'intensité entre deux configurations. |
| Valeur marginale | Apport net d'une modification relativement au profil actuel, pas au jeu vide. |
| Recoupement | Deux mods interviennent sur une mécanique commune, sans nécessairement être incompatibles. |
| Remplacement | A rend B inutile pour les capacités demandées ; relation directionnelle et contextualisée. |
| Synergie | Deux mods produisent des apports complémentaires, éventuellement une interaction supplémentaire documentée. |
| Conflit technique | Association susceptible de dysfonctionner à cause d'une incompatibilité de versions, fichiers, scripts ou comportements. |

## 3. Invariants ergonomiques (choix déjà validés)

- Application de bureau Qt/Windows, sombre, sobre, fonctionnelle. Aucun décor Cyberpunk publicitaire, néon, personnage, gradient décoratif ou grande image d'arrière-plan.
- Une fenêtre principale, navigation stable, panneaux plats, lignes lisibles, boutons standards, tailles ajustables, support DPI Windows.
- L'écran principal doit permettre une décision sans passer par six écrans différents.
- Conserver les **Delta Stats** : barres avant/après, valeurs ou niveaux, direction du changement, mécanique concernée et provenance du gain.
- Conserver un aperçu du combo retenu et des alternatives, avec note contextualisée si des données suffisantes existent.
- Pas de matrice de compatibilité NxN en vue principale. Pas de graphe de nœuds ambigu avec des sigles à déchiffrer. Un tableau simple des mods eux-mêmes est acceptable.
- Explications courtes, lisibles sans ouvrir une fiche détaillée ; noms de mods complets ; un clic permet d'approfondir.
- Montrer clairement qui a priorité sur qui et pour quelle raison. Ne pas confondre remplacement et conflit.
- Couleur parcimonieuse : vert = apport favorable ; ambre = réserve/incertitude ; rouge = conflit identifié ; gris = inchangé ou écarté pour redondance ; bleu = sélection active. Toujours une étiquette textuelle, pas de dépendance exclusive à la couleur.
- Informations narratives masquées par défaut : décrire la nature d'un changement, non les événements précis, personnages secrets, lieux, surprises ou solutions de quêtes.

## 4. Écran principal — Module 04 : Population vivante

### Organisation de la fenêtre

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ CBModTune — Cyberpunk 2077                 Version du jeu : détectée     _ □ × │
├──────────────────────────────────────────────────────────────────────────────┤
│ Profil     Modules     Combinaisons     Impact global     Évolution          │
├──────────────┬───────────────────────────────────┬───────────────────────────┤
│ Population ● │ POPULATION VIVANTE               │ COMBO RETENU               │
│ Relations    │ Delta Stats     [Actuel / Vanilla] │ Night City Alive          │
│ Factions     │ Gangs motorisés  ○━━━━●           │ + Crowd Gangers           │
│ Événements   │ Gangs piétons    ○━━━●            │ 2 mods · score explicable   │
│ Criminalité  │ Affrontements    ○━━━━●           │ Rôles distincts            │
│ Carrière     │ Campagne         ●   inchangé     │ Technique : preuves ↗      │
│ Combat       ├───────────────────────────────────┼───────────────────────────┤
│ Survie       │ MODS DU MODULE                    │ ASSOCIATIONS DE LA SÉLECTION│
│ Mobilité     │ ☑ Night City Alive   Motorisés    │ Référence : combo actuel   │
│ Économie     │ ☑ Crowd Gangers      Piétons      │ + World Events             │
│              │ ☐ World Events       Imprévus     │   Ajout : diversité         │
│              │ ☐ Gangs of Night City Alternative │   Technique : à vérifier   │
│              │                                   │ ↔ Gangs of Night City       │
│              │                                   │   Recoupement : population  │
│              │                                   │   Préférer le combo retenu  │
├──────────────┴───────────────────────────────────┴───────────────────────────┤
│ 2 ajouts proposés · 1 réserve technique      [Comparer] [Préparer le plan]   │
└──────────────────────────────────────────────────────────────────────────────┘
```

Schéma de structure, non rendu pixel-perfect. Fenêtre de référence 1440 × 900 ; minimum proposé 1100 × 720, avec panneaux redimensionnables et défilement raisonnable. Pas de répétition de la même conclusion dans plusieurs cartes.

### A. Navigation

Barre supérieure : Profil, Modules, Combinaisons, Impact global, Évolution. Installation accessible après préparation du plan (onglet facultatif). Colonne gauche : domaines d'expérience, état activé/non activé et signal si une décision reste à prendre. Pas de gros compteurs décoratifs.

### B. Delta Stats — outil central

Lignes nommées par des mécaniques, pas par des concepts vagues. Pour chaque ligne : niveau avant, niveau après, segment du changement, provenance (mod responsable au survol ou clic). Choix de baseline : **mon profil actuel** par défaut pour une décision ; **vanilla** pour mesurer la transformation totale. Afficher les régressions et mécaniques importantes inchangées. Si absence de données, afficher « non évalué ».

Échelle qualitative recommandée : absent / limité / développé / majeur. Elle peut être mappée sur quatre positions visuelles sans prétendre être une mesure quantitative. Une note numérique n'est utilisable que si elle repose sur une grille explicite ; ne jamais présenter des points arbitraires comme des FPS ou pourcentages de gameplay mesurés. La charge technique est une métrique distincte de l'enrichissement.

### C. Combo retenu

Nom complet des mods, nombre de mods, une phrase expliquant le compromis, état technique et note comparative lorsqu'elle est calculable. Les alternatives s'affichent au clic « Comparer » ou dans une courte liste, non en grandes cartes concurrentes. Le joueur peut épingler un mod (AI Companions par exemple) ; le solveur le conserve sauf conflit bloquant, qu'il signale explicitement.

### D. Mods du module

Liste compacte : case d'inclusion proposée, nom, rôle concret, décision (retenu / option / alternative / remplacé / bloqué). Une ligne sélectionnée met à jour le panneau droit. Distinguer une proposition d'un mod réellement installé. Aucune case ne déclenche un déploiement immédiat.

### E. Inspecteur d'associations — remplace le tableau de compatibilité

Deux portées explicites : « avec le combo actuel » ou « avec le mod sélectionné ». Affichage par relations lisibles et nommées. Ne pas laisser entendre qu'un groupe vert signifie que toutes les paires sont compatibles. Par défaut, montrer seulement les associations pertinentes et les obstacles à la décision.

Exemple de présentation :

- **Crowd Gangers + Night City Alive** : se complètent — piétons et véhicules. Technique : statut et preuve distincts.
- **World Events + combo actuel** : apport supplémentaire — autres imprévus ; recoupement sur les affrontements ; technique : à vérifier si non établie.
- **Night City Remembers → Faction Extinction** : remplacement fonctionnel (si confirmé sur les versions concernées), raison : capacités déjà couvertes. Cela ne démontre pas à lui seul un conflit technique.

Une association doit afficher les deux noms (ou le combo de référence), le type de relation, la raison en 3 à 10 mots, le statut technique avec niveau de preuve. Pour une relation au combo, afficher le partenaire précis à l'origine d'un risque, pas seulement une alerte générique. Les relations à trois mods ou plus doivent être prises en compte : les paires seules ne garantissent pas la stabilité de l'ensemble.

### F. Pied de fenêtre

Profil, modifications proposées, conflits bloquants connus, incertitudes restantes ; bouton « Comparer », bouton « Préparer le plan ». Un nombre de conflits connus égal à zéro n'autorise jamais le libellé « stable » si des associations restent inconnues.

## 5. Parcours utilisateur

1. Détection du jeu et sélection de la version cible ; import ou création d'un profil. L'utilisateur peut utiliser l'application hors ligne avec un catalogue local.
2. Épingler les mods essentiels, sélectionner un domaine et une intention (ex. enrichir les interactions sociales ou rendre les gangs plus présents).
3. Le moteur génère quelques combos non dominés compatibles avec les contraintes connues. Afficher la proposition, Delta Stats et raisons des exclusions.
4. Le joueur clique sur un candidat ou modifie une case ; recalcul instantané de la couverture, des recoupements et des risques ; aucun fichier modifié.
5. Comparer les alternatives : ce que le combo supplémentaire ajoute, perd, remplace, coûte, et ce qu'il laisse inchangé.
6. Préparer un plan : versions exactes, dépendances, téléchargements nécessaires, actions de déploiement et réserves. Validation explicite avant exécution.
7. Conserver un snapshot du profil et un journal de décisions.
8. Lors d'un retour plusieurs mois plus tard : écran Évolution, ne montrer que les changements utiles au profil, les incompatibilités nouvellement connues et les remplacements réellement meilleurs. Aucun remplacement silencieux.

## 6. Taxonomie fonctionnelle initiale

| Domaine | Capacités candidates (à formaliser au niveau atomique) |
|---|---|
| Population | densité/variété, gangs piétons, gangs motorisés, comportements de foule, interactions spontanées |
| Relations | dialogues génératifs, mémoire personnelle, relations, compagnons physiques, communications |
| Factions | réputation collective, affiliations, effectifs persistants, rivalités individuelles, représailles |
| Événements | rencontres émergentes, diversité, fréquence, réactions en chaîne |
| Criminalité | identification, recherche policière, poursuites, conséquences durables |
| Carrière | contrats renouvelables, vol automobile, chasse aux primes, progression métier |
| Combat | IA ennemie, tactiques, archétypes, difficulté, renforts |
| Survie | besoins, fatigue, dépendances, cyberpsychose |
| Mobilité | véhicules, trafic, conduite, déplacement |
| Économie | transactions, récompenses, dépenses, marchés |
| Technique | correctifs, charge CPU/GPU/RAM, dépendances, stabilité — ne pas agréger comme une mécanique ludique |

Une capacité a un identifiant stable (ex. `population.gangs.motorized`), un parent, un libellé sans spoiler et une grille d'intensité spécifique. Un mod peut affecter plusieurs domaines ; son installation est globale au profil et ne doit pas être dupliquée. Les catégories ne sont pas exclusives. La taxonomie doit pouvoir évoluer sans invalider les anciens profils.

## 7. Modèle de données (proposition SQLite)

| Entité | Champs essentiels |
|---|---|
| Game | id, nom, identifiants magasins, adaptateur |
| GameBuild | game_id, version, build_id, plateforme, date de détection |
| Mod | id interne, source, external_id, nom, URL, auteur, état de disponibilité |
| ModRelease | mod_id, version brute, file_id, date, hash si disponible, contraintes de versions du jeu, statut, date de vérification |
| Variant | release_id, options, fonctionnalités activées/désactivées, conditions |
| Capability | id, parent_id, domaine, libellé, description sans spoiler, grille de niveaux |
| CapabilityClaim | release/variant, capability_id, opération (ajoute/étend/remplace/supprime), niveau, fréquence/exposition, scope, conditions, evidence_id |
| Relation | participants (versions/variantes), type, direction, conditions, statut technique éventuel, justification, evidence_id |
| Dependency | release_id, cible, contrainte, obligatoire/facultative, ordre ou patch si nécessaire |
| Evidence | type de preuve, référence autorisée, date, versions testées, portée, conclusion, provenance, statut de révision |
| Profile | id, game_build, intentions/poids, mods épinglés/exclus, contraintes, paramètres |
| ProfileEntry | profile_id, release_id, variant, état demandé/installé/déployé, configuration, empreinte fichiers |
| Decision | profil, baseline, combo candidat, score détaillé, explications, version du moteur/catalogue, date |
| Snapshot / Deployment | état antérieur, plan, manifeste, sauvegardes autorisées, opérations, résultat, journal |

Relations : N participants (table de liaison), direction si remplacement ou dépendance, portée au niveau de la capacité, de la version, de la variante et du contexte. Un recoupement et une compatibilité annoncée peuvent coexister pour une même paire.

### Exemple JSON de données de démonstration

```json
{
  "fixture": true,
  "mod": {"id":"nexus:cyberpunk2077:10395", "name":"Night City Alive"},
  "release": {"version":"DEMO", "game_compatibility":"unknown"},
  "claims": [
    {"capability":"population.gangs.motorized", "operation":"extend", "level":3,
     "evidence":"demo-only"}
  ],
  "relations": [
    {"target":"nexus:cyberpunk2077:38686", "kind":"complements",
     "scope":"population.gangs", "technical_status":"unknown", "evidence":"demo-only"}
  ]
}
```

Toute fixture doit porter un indicateur `fixture=true` et ne jamais alimenter un véritable plan de déploiement. Les identifiants de mods ci-dessus servent de repères ; les versions et niveaux sont fictifs.

## 8. Moteur de décision : trois axes indépendants

### 8.1 Couverture fonctionnelle

Décomposer les promesses en capacités vérifiables. Distinguer ajout d'une nouvelle mécanique, enrichissement d'une mécanique existante, réglage numérique, variation visuelle, remplacement et retrait. Dédupliquer les capacités communes et leurs sous-capacités (pas de double comptage parent/enfant). Ne pas compter les réglages, traductions ou variantes comme de nouvelles mécaniques sauf effet fonctionnel démontré.

Pour chaque capacité atomique, calculer le niveau effectif de la configuration à partir du vanilla, des opérations et variantes des mods, des priorités et des règles de composition. Par défaut, les contributions concurrentes ne s'additionnent pas : retenir le niveau applicable le plus élevé si cela est justifié, sinon signaler une composition inconnue. Une synergie peut étendre la couverture seulement si elle est étayée. Un remplacement peut aussi supprimer des capacités : le delta n'est donc pas nécessairement positif.

### 8.2 Compatibilité technique

Évaluer séparément : build du jeu, versions des frameworks, dépendances manquantes, variantes, ordre de chargement, conflits de fichiers, accès concurrents à un même système, patches requis, conflits multi-mods. Un chevauchement de fichier ne prouve pas automatiquement une incompatibilité ; un contrôle de fichiers sans collision ne prouve pas la compatibilité des scripts.

États techniques recommandés : `tested_compatible`, `author_declared_compatible`, `conditional`, `unknown`, `suspected_conflict`, `confirmed_conflict`. Ajouter date, preuves, version du jeu et versions des mods. Une mise à jour récente ne constitue pas une preuve de support. Une déclaration ancienne devient à revalider si une version pertinente change. « Aucun conflit connu » ne signifie pas « compatible testé ».

### 8.3 Valeur ajoutée et pertinence

L'innovation correspond à une capacité ou un comportement réellement nouveau, pas à la longueur d'une description. L'impact perceptible dépend du contexte d'utilisation : un système automatique rencontré pendant les déplacements est différent d'une carrière que le joueur ne lance jamais. L'impact peut être élevé même avec une seule capacité. Évaluer fréquence, profondeur, utilité dans le profil, persistance, portée et preuve disponible. Distinguer nouveauté relative au vanilla et nouveauté relative au profil actuel.

Un mod peut être excellent mais redondant ici. Un mod spécialisé peut battre un overhaul si le joueur veut précisément cette spécialité. Un mod populaire ou récent n'est pas automatiquement meilleur. Les recoupements peuvent être bénéfiques s'ils créent une interaction documentée ; ne pas les pénaliser mécaniquement.

## 9. Delta Stats et notation : spécification calculable

### Échelle et normalisation

Niveaux 0 à 3, avec des ancres propres à chaque capacité. Exemple générique : 0 absent, 1 mécanisme limité, 2 enrichissement notable, 3 mécanique majeure. Ne pas extrapoler une intensité réelle à partir de ces chiffres ordinaux. Afficher les niveaux textuels en priorité. Une valeur inconnue reste `null` ; jamais zéro par défaut.

Pour une intention, définir des capacités c, un poids utilisateur w(c) > 0, un niveau cible t(c) > 0. Soit L(c,S) le niveau effectif du combo S. Couverture d'objectif normalisée :

`C(S) = somme(w(c) * min(L(c,S) / t(c), 1)) / somme(w(c))`

Le calcul exact n'est possible que pour les niveaux connus. Si des niveaux sont inconnus, fournir une fourchette (borne basse et haute) et le taux de couverture des preuves, ou afficher « score non évalué ». Ne pas remplacer un inconnu par une certitude artificielle.

Delta pour chaque capacité : `L(c,S_après) - L(c,S_avant)`. Apport marginal d'un mod m : `C(S + m) - C(S)` ; recalculer également pertes, nouvelles capacités hors objectif, risques et contraintes. Pour une capacité déjà couverte, ne pas ajouter de crédit deux fois. Les capacités hors objectif sont visibles mais ne gonflent pas artificiellement la note.

### Proposition de score combo, à calibrer

Préfiltrer les contraintes bloquantes, puis comparer les combos sur les axes couverture utile, complémentarité, maturité des preuves, coût en ressources, maintenance et redondance. Représenter aussi la frontière de Pareto : des combos peuvent être meilleurs sur différents axes sans vainqueur absolu.

Pour une note facultative /100, utiliser par exemple :

`Score = 100 * clamp(0.65*C + 0.20*D + 0.15*E - 0.15*R - 0.10*M - 0.10*P, 0, 1)`

Où C = couverture de l'intention, D = profondeur/exposition utile mesurée par une grille indépendante de C, E = solidité des preuves, R = recoupement non utile résiduel, M = charge de maintenance, P = coût technique estimé ; toutes les composantes sont entre 0 et 1 et documentées. Coefficients proposés, non calibrés ; vérifier les doubles comptages et ajuster par tests. Si coût technique inconnu, afficher l'incertitude et calculer un intervalle plutôt qu'une pénalité arbitraire. Le score n'est ni un pourcentage de compatibilité ni une prédiction de stabilité. Un conflit confirmé non résolu exclut le combo, même si sa couverture est excellente.

Expliquer en langage naturel les différences de score. Montrer notamment pourquoi un combo à trois mods peut perdre contre un combo à deux : son gain marginal ne compense pas ses coûts ou son incertitude. Ne pas noter la popularité dans le MVP.

## 10. Algorithme de composition

Entrées : profil existant, intentions, build du jeu, catalogue versionné, options, budget et préférences. Sorties : combos candidats, deltas, associations, explications, dépendances, incertitudes et plans éventuels.

```text
1. Charger les mods épinglés et capacités du profil.
2. Sélectionner les variantes qui répondent aux capacités demandées.
3. Résoudre les dépendances et contraintes de versions.
4. Éliminer les candidats avec conflits confirmés non résolus.
5. Générer des ensembles candidats (recherche bornée pour le MVP).
6. Évaluer la couverture atomique globale et les règles multi-mods.
7. Calculer le delta, l'apport marginal, les coûts et les incertitudes.
8. Retirer les combos dominés ; classer selon les préférences.
9. Retourner 1 proposition principale et quelques alternatives.
10. Générer une explication pour chaque mod retenu ou écarté.
```

Approche MVP : recherche exhaustive pour un petit module puis beam search/recherche bornée déterministe pour les ensembles plus grands. Prévoir une limite de calcul et signaler si l'optimum n'est pas garanti. Plus tard : CP-SAT ou solveur de contraintes si la combinatoire le justifie. Ne pas utiliser un LLM comme solveur de dépendances non déterministe.

Un choix manuel doit être conservé lorsque possible. Si le joueur force une variante incertaine, elle reste marquée comme telle ; pas de contournement silencieux des blocages. Le solveur doit raisonner sur le profil entier, pas seulement sur les mods visibles dans le module.

## 11. Catalogue initial de référence — 18 mods

Ce jeu de données représente le périmètre de discussion, non une base de compatibilité validée. Les associations et capacités doivent être confirmées sur des versions précises avant toute recommandation réelle. Identifiants provenant des échanges précédents ; vérifier leur correspondance avant ingestion en production. URL Nexus : `https://www.nexusmods.com/cyberpunk2077/mods/<id>`.

| ID | Mod | Axe à analyser |
|---:|---|---|
| 35436 | AI Companions | dialogue LLM, relations ; mod à épingler dans le profil initial |
| 27625 | Night City Allies | compagnons physiques |
| 40195 | Street Life | comportements sociaux de foule |
| 34409 | NightCityNet | IA sociale, communications |
| 38830 | Edgerunner Expanded | systèmes transversaux, options à inventorier |
| 35847 | CyberBane | rivalités et conséquences individuelles |
| 29008 | Night City Remembers | persistance des factions |
| 39715 | WANTED | police et conséquences criminelles |
| 27507 | Faction Extinction | extinction des factions |
| 2217 | Lifepath Bonuses and Gang-Corp Traits | origines, traits et combat |
| 39914 | NightShift | contrats renouvelables et carrières |
| 39609 | BOOSTED | vol automobile |
| 39933 | Black Ledger | chasse aux primes |
| 40937 | World Events | événements dynamiques |
| 10395 | Night City Alive | gangs motorisés |
| 7233 | The Gangs of Night City | présence/affiliation des factions |
| 38686 | Crowd Gangers | gangs piétons |
| 24243 | Reinforcements – Gang Vs Gang | escalade des affrontements |

### Hypothèses à vérifier (pas des règles de production)

- Night City Remembers peut remplacer Faction Extinction ; vérifier périmètre/version et distinction redondance/conflit.
- AI Companions et NightCityNet peuvent se recouper ; mesurer les apports exclusifs, ne pas décréter un remplacement complet sans preuve.
- AI Companions + Night City Allies : vérifier intégration explicite, versions et conditions.
- Night City Alive + Crowd Gangers : vérifier complémentarité motorisés/piétons et support technique.
- CyberBane + Night City Remembers : analyser mémoire individuelle vs collective.
- NightShift vs BOOSTED/Black Ledger : comparer couverture générale et mécaniques exclusives ; un mod spécialisé peut rester préférable.
- Edgerunner Expanded : analyser ses variantes/options et leurs effets au lieu d'exclure ou accepter tout le mod en bloc.
- World Events : mesurer la diversité supplémentaire et les risques de recoupement avec les systèmes de population.

## 12. Sources, preuves et contrainte Nexus Mods

La base de connaissances est le principal actif et le principal obstacle du produit. Le code de l'interface ne suffit pas à produire de bonnes recommandations. Construire un catalogue de données structurées avec provenance, droits d'usage et niveau de preuve.

Sources envisageables : fiches structurées fournies par les auteurs avec autorisation, données de tests internes, manifests locaux, retours communautaires autorisés, données d'API dans la limite de leurs conditions, sources ouvertes avec licence compatible. Une affirmation doit pouvoir être corrigée et reliée à une version. Les retours isolés sont des signaux, pas des certifications.

**Contrainte importante :** les conditions Nexus Mods consultées le 12 décembre 2026 interdisent notamment la collecte massive non autorisée, le scraping et certaines formes d'analyse automatisée de leurs données. L'existence d'une API ne constitue pas une autorisation générale d'extraire ou d'analyser leurs descriptions par IA. Ne pas construire de pipeline LLM sur ces données sans permission explicite couvrant l'usage. Utiliser uniquement les accès et finalités autorisés ; prévoir un catalogue manuel indépendant et/ou des contributions d'auteurs consentants. Ne pas contourner les limites de téléchargement, quotas ou autorisations. Réévaluer les conditions avant intégration publique.

Références :
- Conditions d'utilisation : https://help.nexusmods.com/article/18-terms-of-service
- Politique d'usage de l'API : https://help.nexusmods.com/article/114-api-acceptable-use-policy
- Documentation API GraphQL : https://graphql.nexusmods.com/
- Documentation API v3 : https://github.com/Nexus-Mods/Vortex/blob/master/packages/nexus-api-v3/schema/openapi.yaml

Le LLM est facultatif : assistance à la normalisation de données autorisées, production d'un résumé sans spoiler, suggestion de capacités et relations candidates, jamais validation autonome de la compatibilité. Toute sortie est structurée, contrôlée et révisable. Pas d'envoi de clés API, sauvegardes ou données privées vers un fournisseur LLM sans accord.

## 13. Architecture logicielle proposée

- **Interface :** Python 3 + PySide6 (Qt Widgets), thème sombre sobre, modèles Qt model/view, tâches asynchrones via workers/signaux ; aucune opération longue dans le thread UI. Vérifier les licences des dépendances et obligations de distribution Qt.
- **Domaine métier :** Python pur, objets typés, validation des données (par exemple Pydantic), aucune dépendance GUI dans le moteur.
- **Persistance :** SQLite local, migrations de schéma, transactions, import/export JSON versionnés ; clés externes et contraintes d'intégrité.
- **Moteur :** déterministe, fonctions pures pour couverture/score, cache indexé par empreinte profil + catalogue + règles. Tests unitaires et scénarios de régression.
- **Adaptateur jeu :** détection de version, inventaire local, règles de déploiement et frameworks propres au jeu ; interface générique prête à évoluer.
- **Adaptateurs source :** interfaces séparées, aucun scraper, gestion des droits, cache et quotas selon permissions. Catalogue manuel au départ.
- **Installation :** couche indépendante, optionnelle ; ne pas écrire dans le jeu durant le MVP de décision. Envisager Vortex ou un gestionnaire existant via une intégration réellement supportée ; sinon produire un manifeste d'actions et des liens. Ne pas supposer l'existence d'une API d'import.
- **Distribution :** application Windows empaquetée (PyInstaller ou alternative après tests), journal local, mise à jour explicite, pas de télémétrie par défaut.

```text
mem/
  app/                 # démarrage, configuration, composition des services
  ui/                  # fenêtre, modules, Delta Stats, inspecteur, comparaison
  domain/              # entités, capacités, relations, profils, preuves
  engine/              # contraintes, couverture, scoring, explications
  storage/             # SQLite, migrations, repositories, exports
  catalog/             # imports autorisés, édition, validation, versionnement
  adapters/
    games/cyberpunk/    # détection, inventaire, frameworks, règles
    sources/           # fournisseurs autorisés
    deployment/        # planification, intégrations, rollback
  tests/               # unités, scénarios, intégration, UI
  fixtures/            # données explicitement fictives
  docs/                # cahier des charges, modèle, décisions, UX
```

Contrats publics suggérés : `evaluate(profile, candidate) -> Evaluation`, `recommend(profile, intent) -> RecommendationSet`, `explain_relation(participants, context) -> RelationView`, `diff_catalog(old, new, profile) -> RelevantChanges`, `prepare_plan(profile, target) -> DeploymentPlan`. Les résultats portent leur contexte de versions, preuve, statut et raison ; la couche UI ne réinvente pas les calculs.

## 14. Installation, sécurité et rollback (phase ultérieure)

Avant déploiement : détecter chemin et build, dépendances installées, inventaire des fichiers gérés, présence de mods externes, versions des frameworks (p. ex. CET, RED4ext, redscript, ArchiveXL, TweakXL, Codeware selon besoin réel). Ne pas installer tous les frameworks par défaut. Ne pas présumer que deux gestionnaires peuvent déployer simultanément sans conflit.

Plan en lecture seule : ajouter, mettre à jour, retirer, conserver, installer un patch, changer une option ; montrer impact sur les fichiers et compatibilité des sauvegardes lorsque connue. L'utilisateur approuve explicitement. Les téléchargements passent par des flux autorisés. Vérifier intégrité, chemins d'archives (traversée de répertoires), collisions et espace disque ; ne jamais exécuter des scripts téléchargés sans consentement. Stocker les secrets via mécanisme sécurisé de l'OS.

Déploiement journalisé avec staging, sauvegarde des fichiers gérés et manifeste précis. Éviter la suppression de fichiers étrangers ; en cas d'échec, restaurer les fichiers gérés précédents et vérifier l'état. Un rollback de fichiers ne garantit pas de récupérer une sauvegarde de jeu modifiée par un mod : avertir, sauvegarder séparément si autorisé, tester les migrations. Verrouiller le déploiement si le jeu tourne. En cas d'état ambigu, arrêter avec diagnostic.

## 15. Évolution : supprimer la course aux mods

Conserver pour chaque profil : version du jeu, versions des mods, intentions, variantes, décisions, versions de catalogue et moteur. Comparer un nouveau catalogue au snapshot. Distinguer : correctif technique utile, nouveau complément, remplacement potentiellement meilleur, régression, incompatibilité nouvelle, nouveauté hors sujet.

La vue Évolution propose des changements pertinents, pas la liste de toutes les sorties. Exemple : « Population — 1 amélioration possible : plus de diversité ; impact technique inconnu ». Un clic montre le Delta Stats et l'ancien/nouveau combo. Les mods épinglés restent en place. Ne rien modifier sans validation. Un retour après six mois doit être gérable sans relire des dizaines de fiches.

## 16. Roadmap et périmètre MVP

**Phase 0 — Prototype local décisionnel (priorité immédiate).** Créer la fenêtre Qt fidèle aux invariants UX ; catalogue de démonstration explicitement marqué ; module Population, Relations, Factions ; liste interactive, Delta Stats, inspecteur directionnel, choix de baseline, combo et alternatives. Aucun téléchargement, aucune modification du jeu.

**Phase 1 — Moteur fiable.** SQLite, capacités atomiques, relations contextualisées, preuves, résolveur de dépendances, score explicable, profils persistants, import/export JSON, tests. Éditeur de catalogue manuel et contrôle de cohérence. Étendre aux 18 mods après vérification des données autorisées.

**Phase 2 — Adaptateur Cyberpunk.** Détection version et installation, inventaire local en lecture seule, détection de recoupements fichiers, plan de déploiement. Tests sur environnement isolé. Validation technique par versions et variantes, sans prétendre couvrir tous les mods.

**Phase 3 — Évolution et déploiement.** Sources autorisées, actualisation ciblée, diff du catalogue, snapshots, rollback, intégration gestionnaire si faisable, plan réellement exécutable après confirmation.

**Phase 4 — Extension.** Catalogue communautaire vérifié, plus de modules, autres jeux, solveur avancé, mesure réelle des performances et tests de compatibilité multi-mods. Ne pas retarder la phase 0 pour cette ambition.

## 17. Tests d'acceptation et garde-fous

| Test | Résultat exigé |
|---|---|
| A couvre X ; B couvre Y | A+B couvre X et Y ; attribution claire à chacun |
| A et B couvrent X sans synergie | Pas de double comptage ; redondance expliquée |
| A remplace B, mais B a Z exclusif | Remplacement conditionnel ; perte Z visible si B retiré |
| A+B compatibles, A+C compatibles, B+C compatibles, mais ABC inconnu | Pas de certification du triple ; réserve affichée |
| A+B conflit confirmé | Combo exclu ou bloqué jusqu'à patch applicable |
| Version du jeu incompatible | Candidat bloqué ; aucune note ne contourne le blocage |
| Dernière mise à jour récente, support inconnu | Statut inconnu, jamais « compatible » automatique |
| Nouveau patch du jeu ou du mod | Preuves concernées marquées à revalider |
| Mod essentiel épinglé | Conservé ; conflit explicite si solution impossible |
| Retrait d'un mod qui apporte une capacité | Delta négatif visible |
| B plus complet mais coûteux et hors besoin | A peut rester recommandé ; raison lisible |
| Changer baseline vanilla / actuel | Calcul et affichage cohérents ; pas de confusion |
| Preuves manquantes | Niveau/score inconnu ou intervalle, pas de faux zéro |
| Import de fixture | Mode démo visible, déploiement interdit |
| Retour après plusieurs mois | Seulement les évolutions pertinentes au profil |
| Survol ou clic association | Partenaires exacts, raison, preuves et versions visibles |
| Mode sans spoiler | Aucun détail narratif sensible en vue principale |
| Échec de déploiement futur | Arrêt, journal, restauration vérifiable des fichiers gérés |

Objectifs UX proposés : comprendre le combo, une exclusion et un gain en moins de 10 secondes lors d'un test utilisateur ; recalcul local du petit module en moins de 300 ms sur la machine cible, à mesurer ; navigation clavier et texte lisible sans couleur. Ne pas traiter ces cibles comme des résultats déjà atteints.

## 18. Critères de réussite et décisions ouvertes

Le projet réussit si le joueur n'a plus besoin de parcourir individuellement la majorité des mods, comprend les décisions sans lire de descriptions longues, peut conserver son installation pendant les mises à jour et distingue clairement redondance, complémentarité, conflit et incertitude.

Indicateurs à mesurer : temps de décision, nombre de fiches ouvertes, précision des relations validées, proportion de recommandations expliquées, nombre de modifications inutiles évitées, temps de reprise d'un profil ancien, erreurs de déploiement et rollback vérifié.

Décisions encore ouvertes : nom final ; stack et licence de distribution ; autorisations des fournisseurs de données ; modalités de contribution et révision du catalogue ; pondérations du score ; niveau d'automatisation du déploiement (Vortex écarté, voir §20 point 21) ; calibration des niveaux et performance sur matériel réel. La RTX 3060 12 Go / 32 Go constitue un profil de test possible, pas une configuration minimale universelle.

## 19. Première mission à donner au LLM développeur

1. Lire intégralement ce cahier des charges et identifier les invariants. Ne pas confondre exemples et faits certifiés.
2. Produire une application Windows Qt locale, démarrable avec une commande documentée, centrée sur l'écran Module 04.
3. Utiliser des fixtures explicites, implémenter réellement la sélection, la comparaison avant/après, les alternatives et l'inspecteur d'associations. Aucune commande ne doit toucher au jeu à ce stade.
4. Séparer moteur, modèle de données et interface ; écrire les tests de couverture, redondance, contraintes et preuves inconnues avant d'étendre le catalogue.
5. Livrer sources, README, instructions Windows, schéma de données, tests et limites. Ne pas fabriquer de données de compatibilité ou de scores réels.
6. Après validation du prototype, passer à la phase suivante sans modifier les fondamentaux visuels et fonctionnels sans raison explicite.

**Principe directeur :** ne pas aider le joueur à collectionner des mods. L'aider à construire, comprendre et maintenir l'expérience de jeu qu'il veut, avec le minimum de composants nécessaires et le maximum de valeur démontrable.

## 20. Écarts validés par l'utilisateur (13/12/2026)

Décisions prises en cours de route sur le prototype web (phase 0), et état du code à cette date. Elles priment sur les
paragraphes cités ; le reste du document, et en particulier les invariants du §3, est inchangé.

### Décisions appliquées

1. **Navigation** (§4 schéma, §4.A) : barre latérale à gauche au lieu de la barre d'onglets du haut. On y trouve
   Vue d'ensemble, puis la liste des modules (seulement ceux qui ont des mods), avec le nombre de mods choisis et un
   point ambre si la sélection diffère de la recommandation. Profil (le lien porte le nom du profil) et Combinaisons
   sont des liens discrets en bas. La barre du haut ne garde que le drapeau « données fictives », le preset et la version du jeu.
2. **Référence unique : le jeu vanilla** (§4.B, §17 « Changer baseline ») : le Delta Stats compare toujours la sélection
   au jeu sans mod. Le choix « profil actuel / vanilla » est supprimé, ainsi que tout bouton « Comparer » (la fenêtre
   Alternatives dit en une ligne ce que chaque alternative change, gagne ou perd).
3. **Un seul bouton « Installer la sélection »** (§4 schéma, §4.F, §5 étape 6) au lieu de « Comparer » et « Préparer le plan ».
   (Remplacé le 18/12/2026 par le bouton Installer de la barre d'action, point 32.)
   La fenêtre liste les mods (avec variante), les retraits, les dépendances et les points bloquants ; export JSON ;
   « Marquer comme installé » est une simulation qui met à jour la liste des mods déclarés installés. Rien n'est téléchargé ni écrit dans le jeu.
   Sur l'écran Graphismes, le même bouton s'intitule « Appliquer ».
4. **Plus de lignes dépliables** (§4.B) : sous chaque barre du Delta Stats, une phrase grise dit ce que le niveau
   signifie en jeu (ancre de la capacité) et quel mod l'apporte ; les mods qui font pareil sont signalés « non additionné ».
5. **Écran Évolution retiré** (§4.A, §5 étape 8, §15) : son code et les snapshots sont supprimés.
   Un ancien profil contenant des snapshots se relit sans erreur.
6. **Ni tuiles récapitulatives ni carte « Pourquoi cette combinaison ? »** (§4.C) : la recommandation tient en une
   phrase au-dessus de la liste (« Recommandé : A + B, N % de l'objectif »), avec les liens Détail (composantes de la
   note) et Alternatives, et « Revenir au recommandé » si la sélection diffère. La Vue d'ensemble montre l'impact global
   et la charge technique, sans résumé par module.
7. **Composition** (§4 schéma) : pas de cartes, d'icônes décoratives ni de pastilles. Deux colonnes : l'action (liste
   des mods, relations utiles en phrases dessous) à gauche, le résultat (Delta Stats) à droite. Le statut d'un mod est
   un mot coloré précédé d'un point.
8. **Note affichée** (§3, §4.C) : en haut à droite d'un module, la note de **la sélection de l'utilisateur** ; celle du
   combo recommandé vient en second, seulement si elle diffère. L'écran Graphismes n'affiche pas de note de module.
9. **Apport de chaque mod en points** (§9, apport marginal) : colonne « Apport », barre divergente (gain vert, perte ambre)
   et valeur en points de note du module. Coché : ce qu'on perdrait en le retirant ; non coché : ce qu'on gagnerait en
   l'ajoutant ; « bloque » si le mod empêche toute note (version, conflit confirmé). Présente dans les modules et dans Graphismes.
10. **Statut par rapport au combo retenu** (§4.D) : chaque mod non retenu est « ajoutable » (apport propre, aucun conflit
    connu) ou « à éviter » (incompatible, conflit suspecté, redondant, remplacé) ; un mod exclu ou hors preset est
    « exclu ». Un mod coché qui bloque l'installation est marqué « Conflit » ou « Incompatible ». Cela vaut pour les
    modules à recommandation ; Graphismes, décidé par modes, indique à la place l'apport de chaque mod retenu dans le
    combo (seul à apporter, partagé, redondant) et ce qu'ajouterait chaque mod non retenu.
11. **Graphismes par modes** (§2 Variante, §10 étape 2) : trois modes prédéfinis, Beau (ex-Essential, GPU normal, sans path
    tracing obligatoire), Superbe (ex-Premium Normal) et Spectaculaire (ex-Premium Full) (GPU premium). Le mode recommandé dépend du GPU, lu via WebGL
    si le navigateur le permet, sinon choisi à la main : Superbe pour un GPU premium, Beau sinon.
    Les variantes (HD Reworked Balanced / Ultra, Nova City 2 No Custom Rain, Ultra Plus X PTNext, ETO 4K) changent les
    niveaux, sans addition. Priorités affichées en phrases : Nova Rain avant Nova City 2 (avec correction de variante
    en un clic), ETO avant HD Reworked, Ultra Plus X avant Render Tweaks et avant Improved LODs. Impact /10 = estimation
    de l'utilisateur ; FPS, VRAM et niveaux = estimations de démonstration. Cocher ou décocher donne un combo personnalisé.
12. **Presets ESSENTIALS / COMPLETE** : un preset est la liste des mods disponibles, pas une sélection. La sélection
    reste automatique (combos retenus par le moteur parmi ces mods). ESSENTIALS = 12 mods, COMPLETE = les 18 mods du §11.
    Les mods hors preset sont masqués ; les graphismes ne sont jamais restreints par un preset.
13. **« Non évalué » éliminé dans les données** (§9) : tous les niveaux et coûts techniques du catalogue de démonstration
    sont renseignés (valeurs de démonstration). Le moteur sait toujours traiter une valeur inconnue en fourchette.
    Restent inconnues : les versions du jeu prises en charge et, pour beaucoup de mods, les dépendances ; elles
    apparaissent en réserves dans la fenêtre d'installation.
14. **Modules ajoutés avec objectif** (§6) : Caméra (nouveau, vue à la troisième personne), Survie, Mobilité, Économie.
    Leurs mods, comme ceux ajoutés en Combat et Carrière, sont des mods réels sans identifiant Nexus connu
    (`nexus_id: null`, id `demo:…`), avec des niveaux de démonstration, hors presets. L'identifiant n'est pas cherché sur Nexus (§12).

15. **Lisible par un enfant de 8 ans** (§4) : textes de l'interface et du catalogue en mots simples, tutoiement,
    une phrase d'usage par section, aide « Comment ça marche » masquable (phrases d'usage et aide retirées au point 34). Les termes techniques restent en infobulle,
    dans la fiche et dans « Comment la note est calculée » ; aucune donnée retirée. Les avis de l'étude gardent
    les mots de l'utilisateur.
16. **Échelle des niveaux** (§8) : Rien / Basique / Boosté / Max au lieu de absent / limité / développé / majeur
    (mêmes 4 crans, mêmes valeurs 0 à 3).
17. **Jeu de base toujours situé** (§4.B) : sur chaque barre de niveau, sur toutes les pages, un trait blanc marque le
    niveau vanilla, et le texte donne toujours les deux niveaux (jeu de base → avec tes mods), même quand rien ne change.
18. **Navigation** : Vue d'ensemble, Presets et Graphismes en haut, hors de la section Modules. L'onglet Presets
    compare Custom (tous les mods) et chaque preset dans un tableau façon grille tarifaire, avec un ✓ par mod.

19. **Choix par « offres »** : les presets se choisissent uniquement dans l'onglet Presets (plus de menu déroulant en
    haut ; le menu latéral affiche le preset actif). Presets et modes graphiques utilisent le même composant : une carte
    cliquable avec nom, phrase, chiffre clé et bouton « Choisir », la carte active en bleu « ton choix actuel ».
    Les modes graphiques sont renommés Beau / Superbe / Spectaculaire pour ne pas se confondre avec les presets
    ESSENTIALS / COMPLETE.

20. **Onglet Presets composé comme Graphismes** : offres en haut (Custom, ESSENTIALS, COMPLETE ; chiffre clé = mods
    activés), puis à gauche les mods de la liste active par module, ON s'ils sont dans le combo parfait, OFF sinon avec
    la raison (moins bon, doublon, remplacé, ne marche pas) et leurs points ; à droite la liste simple de toutes les catégories (même vides) avec le nombre de mods ON
    sur le nombre disponible. Le détail de ce qui change dans le jeu reste dans Vue d'ensemble.
    Un preset n'active jamais toute sa liste : le moteur garde le meilleur combo, le reste est visible sur OFF.
    (Remplace la grille à ✓, qui laissait croire que tous les mods de la liste étaient activés.)

21. **Pas de Vortex** (§13 « Installation », §18 « intégration Vortex ») : décision de l'utilisateur, le launcher doit
    installer lui-même, sans gestionnaire tiers. Principe retenu : aucune logique écrite à la main par mod. Trois
    mécanismes génériques pilotés par les données : (a) résolveur de dépendances façon gestionnaire de paquets
    (`provides` / `requires` / `conflicts`, emplacements « un parmi » pour les alternatives, par ex. le service d'IA
    d'AI Companions) avec points de choix présentés à l'utilisateur et choix par défaut calculé par règles
    (matériel, clé d'API présente…), y compris « installer plusieurs alternatives » quand elles ne s'excluent pas ;
    (b) installation par type d'élément et non par mod : archive de mod (racine détectée d'après les dossiers connus
    du jeu), installateur FOMOD embarqué (choix lus dans l'archive), outil externe hors du jeu (téléchargement,
    vérification de présence, configuration) ; une exception = une règle de données, jamais du code ;
    (c) déploiement en staging, manifeste des fichiers gérés, journal et rollback (§14). Téléchargements Nexus
    uniquement par l'API officielle avec la clé de l'utilisateur et les liens « Mod Manager Download » (nxm://),
    jamais par scraping (§12). L'installation réelle demande une application locale (un navigateur ne peut pas écrire
    dans le dossier du jeu) : le prototype web n'écrit rien et montre seulement le plan et ses choix ; l'application
    MEM.exe installe pour de vrai depuis le point 30.

22. **Site publié : accueil à deux boutons** (13/12/2026) : http://100.117.232.60:8328/ devient une page d'accueil avec
    deux boutons de même poids, « Essayer dans le navigateur » et « Télécharger le launcher ». Le prototype web quitte la
    racine pour `/prototype/` (avec `version.json`). `/download/` présente le launcher et le fait télécharger : phrase
    forte et bouton (version, ou « Pas encore disponible » tant que l'exe n'est pas construit), puis en sections courtes
    le problème, les 3 étapes, ce qu'on voit à l'écran avec de vraies captures du prototype (`scripts/screens.mjs`),
    la confiance (il dit quand il ne sait pas), la mise à jour, l'installation (Windows 10/11 64 bits, WebView2) et
    la mention honnête (prototype, données inventées, rien n'est installé dans le jeu). Les mises à jour se font dans le launcher (bouton Mettre à jour), qui lit `/update/manifest.json`
    et `/update/resources.neu` : la page de téléchargement ne sert qu'à la première installation, qu'elle soit à jour ou non.
    Assemblage par `scripts/build-web.sh` dans `dist/www/`, publication par `scripts/publish.sh`.

23. **Launcher Windows et bouton « Mettre à jour »** (13/12/2026) : le prototype est aussi livré en application Windows
    (Neutralinojs ; depuis le point 25, un seul fichier `MEM.exe`). Un bouton « Mettre à jour » en haut à droite vérifie
    `/update/manifest.json` : dans l'application, il télécharge les nouvelles ressources, contrôle taille et empreinte
    SHA-256 avant de remplacer quoi que ce soit, puis relance le launcher ; dans le navigateur, il recharge la page.
    Version = version de `package.json` + commit court. Pas de signature : l'empreinte détecte un fichier abîmé, pas un
    serveur malveillant (adresse Tailscale privée). La barre du haut porte donc aussi ce bouton (complète le point 1).
    Détails : `docs/launcher.md`.

24. **Vanilla, premier choix** (14/12/2026) : dans Presets (avant ESSENTIALS) et dans Graphismes (avant Beau), une
    offre « Vanilla » = le jeu de base. Preset Vanilla : aucun mod coché, épinglés et graphismes compris ; tous les mods
    restent visibles sur OFF ; cocher un mod passe en Custom ; choisir ensuite un preset remet le mode graphique
    conseillé. Graphismes Vanilla : aucun mod graphique, le reste ne bouge pas.
    Pour le launcher réel : décocher « lancer avec les mods » dans GOG Galaxy (ou le launcher CD Projekt) ne coupe que
    REDmod (`-modded`) ; les archives de `archive/pc/mod`, CET, RED4ext, redscript, TweakXL/ArchiveXL, ReShade et les
    réglages modifiés se chargent quand même. Le vrai Vanilla devra donc retirer de façon réversible tous les fichiers
    que le launcher gère (staging et manifeste, point 21), puis les remettre.

25. **Un seul fichier `MEM.exe`, pas de zip** (18/12/2026) : la page de téléchargement donne directement l'exe autonome
    (ressources intégrées, `neu build --embed-resources`) et le code source à jour (`MEM-sources.zip`, `git archive`
    du commit publié). Une section « Premier lancement » explique comment passer, une seule fois, l'avertissement du
    navigateur (« Conserver ») et celui de Windows SmartScreen (« Informations complémentaires » puis « Exécuter
    quand même »), et « Débloquer » dans les propriétés si rien ne s'ouvre. La mise à jour remplace l'exe entier
    (Neutralino ignore un `resources.neu` externe quand les ressources sont intégrées) : `MEM.exe.new` vérifié,
    l'exe en cours renommé `MEM.exe.old`, le nouveau mis en place, relance, `.old` effacé au lancement suivant.
    Le fichier doit s'appeler `MEM.exe` pour se mettre à jour. Les anciennes installations en zip se mettent
    toujours à jour par `resources.neu`.

26. **Installer : tes choix, les outils, le récap** (18/12/2026, demande de l'utilisateur : « un recap de où a été copié
    quoi, d'avoir bien les dépendances installées, de quelles alternatives choisir ») : première pièce du point 21 (a),
    dans le moteur, pilotée par les données (`resolveInstall`, détail dans `docs/modele-donnees.md`). La fenêtre
    « Installer la sélection » montre dans l'ordre : **Tes choix** (chaque point de choix d'un mod : la question, les
    options, une seule ou plusieurs, le défaut marqué « conseillé pour toi » avec sa raison, calculé par règles sur la
    carte graphique et la langue du navigateur ; changer est gardé dans le profil et journalisé) ; **Les outils
    nécessaires** (dépendances transitives, outils entre eux compris, dans l'ordre d'installation, avec « nécessaire
    pour… », « dans le jeu » / « hors du jeu », « déjà installé » / « sera installé », réserves) ; les mods à installer,
    déjà installés, à enlever ; **Ce qui sera copié, et où**, groupé par dossier (jeu, puis hors du jeu, puis « dossiers
    trouvés à l'installation » pour les mods sans information). Le bouton devient « Installer (essai) » : il ouvre le
    **récap** (« Essai : rien n'a été écrit dans le jeu », copié où, dépendances vérifiées, présent ou manque en rouge,
    tes choix), gardé dans le profil et rouvrable depuis Profil, « Dernière installation ». Exemple : AI Companions avec
    trois points de choix (Voix : Omni Voices contre Pocket ; Packs de langue, plusieurs, au moins un ; Cerveau de l'IA :
    service en ligne avec clé d'API ou modèle sur le PC, qui ajoute un outil hors du jeu). Seuls les noms Omni Voices et
    Pocket viennent de l'utilisateur : dépendances, fichiers, dossiers et langues sont **inventés** et affichés
    « exemple inventé ». Numéros Nexus des six frameworks donnés de mémoire, « à vérifier ». Toujours rien d'écrit
    dans le jeu (CLAUDE.md).

27. **Téléchargements avec le compte Nexus de l'utilisateur, gestionnaire par mod** (18/12/2026). Demandes de
    l'utilisateur : « rend les téléchargements fonctionnels, surtout avec son compte perso pour avoir les avantages
    premium ou non », « un gestionnaire de téléchargement par mods dans le launcher », « dans les settings ! et
    erreur rouge si pas présent quand download ou install lancé ».
    - **Réglages** (lien en bas de la barre latérale) : coller sa clé personnelle Nexus (lien vers la page où la
      trouver), « Vérifier », nom et « Premium » ou « Compte gratuit » avec ce que ça change, « Se déconnecter ».
    - **Téléchargements** (lien en bas de la barre latérale) : une ligne par mod de la sélection et par outil qu'il
      demande ; fichier choisi (dernier fichier principal par défaut, modifiable), taille, état en mot (en attente,
      téléchargement en %, terminé avec l'emplacement, erreur en phrase simple, sans lien Nexus), Télécharger /
      Annuler / Réessayer, « Tout télécharger », demandes restantes (quota Nexus).
    - Sans clé valide, lancer un téléchargement affiche en rouge « Pas de compte Nexus : ajoute ta clé dans
      Réglages. » avec un bouton vers Réglages ; même erreur rouge sur « Installer (essai) » sans compte, qui alors
      n'installe rien. La liste des téléchargements suit le plan d'installation (`resolveInstall().items` : outils
      dans l'ordre, puis les mods ; les options d'un mod ne sont pas des fichiers à part) ; « Télécharger les
      fichiers » dans la fenêtre d'installation y mène.
    - Premium : un clic, MEM télécharge. Gratuit : « Ouvrir sur Nexus », « Mod Manager Download » sur le site, coller
      le lien `nxm://` dans MEM (seule voie permise par Nexus pour un compte gratuit, rien n'est contourné).
    - Uniquement l'API officielle avec la clé de l'utilisateur, en-têtes d'identification, quotas lus et respectés,
      chaque appel part d'un clic (spec §12). Fichiers dans `downloads/` à côté de `MEM.exe`, jamais dans le jeu,
      rien d'installé ; taille vérifiée. La clé reste sur l'ordinateur (en clair, pas de coffre de l'OS avec
      Neutralino), n'est envoyée qu'à Nexus, n'est ni dans le profil ni dans l'historique.
    - Outil personnel : une diffusion publique demandera d'enregistrer MEM auprès de Nexus (et son SSO).
      Pas de gestionnaire du protocole `nxm://` avec Neutralino (raisons dans `docs/launcher.md`).
    Détails : `docs/launcher.md` « Téléchargements Nexus ».

28. **Menu Combinaisons retiré** (18/12/2026) : on ne doit plus pouvoir agir par là. La liste des combinaisons d'un
    module (frontière de Pareto) et son bouton « Choisir » disparaissent ; les alternatives restent consultables dans
    chaque module (lien Alternatives, §20 point 6). Le moteur garde `recommend().front`.

29. **Départ ESSENTIALS + Beau, plus de mentions « démo »** (18/12/2026, demande de l'utilisateur : « ESSENTIALS et
    BEAU choisis de base ! et enlève les mentions de démo ! »). Un nouveau profil part du preset ESSENTIALS et du mode
    graphique Beau (même sur une carte premium ; « conseillé » reste calculé). Retirés de l'interface et des pages :
    « Données inventées pour la démo », « exemple inventé », « Exemples inventés », « Profil démo ». Les données restent
    fictives dans le catalogue (`fixture: true`, `demo: true`), seule la page de téléchargement garde une phrase :
    notes et compatibilités « pas encore vérifiées sur chaque version du jeu ».

30. **Installation réelle dans MEM.exe, avec garde-fous** (18/12/2026, demande de l'utilisateur : « que les
    téléchargements de mod, parties de mods et installation soient fonctionnels » ; « quand j'installe je veux un
    recap de où a été copié quoi, d'avoir bien les dépendances installées, de quelles alternatives choisir »).
    Remplace la règle « aucune installation, rien n'écrit dans le jeu » (CLAUDE.md) pour l'application seulement :
    - **Parties de mods** : chaque ligne de Téléchargements liste les vrais fichiers du mod (API `files.json`) avec
      une case chacun ; le MAIN le plus récent est coché, les fichiers dont le nom correspond à un choix
      d'installation aussi ; rien n'est inventé ; un état par fichier.
    - **Dossier du jeu** dans Réglages : sélecteur, emplacements GOG et Steam courants, vérification de
      `bin\x64\Cyberpunk2077.exe`, gardé dans `mem.game.v1`.
    - **Installation** : archives ouvertes par tar.exe (7-Zip en second choix), racine du mod détectée (fonction
      pure testée), ordre outils → mods → parties ; confirmation qui liste les vrais fichiers et où ils vont (retirée
      au point 32 : un clic installe, une fenêtre ne s'ouvre qu'en cas de problème) ;
      sauvegarde de tout fichier remplacé (`<MEM>/backups/<date>/`), manifeste (`<MEM>/installs/`) ;
      « Désinstaller » par mod et « Tout annuler » rendent l'état exact d'avant ; jamais rien effacé hors du
      manifeste, jamais d'écriture hors du dossier du jeu et de celui de MEM, jeu fermé exigé.
    - **Récap** : vrais chemins, dépendances présentes ou manquantes (rouge), choix faits ; `profile.installed`
      reflète ce qui est vraiment installé.
    - Sans compte Nexus : l'erreur rouge du point 27 ; sans dossier du jeu : erreur rouge « Choisis le dossier du jeu
      dans Réglages » avec un bouton ; dans le navigateur : « L'installation se fait dans l'application MEM.exe ».
    - Lève, pour ces vrais fichiers, la ligne « Import de fixture → déploiement interdit » du §17 : le catalogue
      fictif ne choisit que la liste des mods, et ses notes et compatibilités restent présentées comme non vérifiées.
    - Non pris en charge : FOMOD, outils hors du jeu, variantes dans une même archive (refusés et dits).
    Détails, droits natifs et limites : `docs/launcher.md` « Installation dans le jeu ».

31. **Desktop uniquement** (18/12/2026, demande de l'utilisateur : « Essayer dans le navigateur, oublie ça
    complètement, on reste uniquement sur le desktop ») : `/prototype/` n'est plus publié, l'accueil n'a plus qu'un
    bouton (télécharger), la page de téléchargement ne renvoie plus au navigateur. Rien de perdu : `MEM.exe` affiche
    la même interface (`site/`), avec en plus ce que le navigateur ne peut pas faire (téléchargements Nexus, mise à
    jour automatique, installation). Le mode navigateur reste dans le code pour les tests et les captures.

32. **Un seul bouton Installer, compteur de changements, Jouer** (18/12/2026, demande de l'utilisateur : « je veux pas de
    "Installer la sélection" et "Appliquer" [mais] un unique bouton, Installer. Deux autres boutons Jouer. Le bouton Installer
    change en "Réinstaller/Installer en +" (nombre de changements, compte aussi les sous-changements pour les variantes/choix
    au sein d'un mod en différents fichiers d'un mod) […] BIEN FAIRE COMPRENDRE AU USER CE QUI A ÉTÉ MODIFIÉ DANS LE
    LAUNCHER OU NON, SI BIEN EN CONCORDANCE AVEC LES CHOIX DU LAUNCHER, JUSTE VIA CES BOUTONS SANS LE DIRE ! »).
    Remplace les points 3 (« Installer la sélection », « Appliquer » sur Graphismes) et 26 (fenêtre « Installer la sélection »),
    et la confirmation avant copie du point 30.
    - **Une seule barre d'action**, la même sur tous les écrans : « N mods choisis », les problèmes bloquants (bouton
      « N problèmes à régler », qui ouvre leur liste, et qui grise Installer), puis les boutons. Retirés : « N à installer »,
      « N à enlever », les faits propres à Graphismes.
    - **N = écart entre les choix de MEM et le jeu** (`pendingChanges`, `site/js/sync-core.js`, pur et testé). Choisi =
      pour chaque élément de la liste de Téléchargements (outils dans le jeu, puis mods), les fichiers Nexus cochés (par
      défaut le fichier principal ; liste pas encore lue = 1 fichier). Installé = manifestes de MEM (élément + fichier) ;
      dans le navigateur, `profile.installed`. Par élément : absent du jeu → ses fichiers choisis (au moins 1) ; plus choisi
      → ses fichiers installés ; des deux côtés → fichiers ajoutés + retirés, **un fichier remplacé par un autre (variante,
      voix) compte une fois** : c'est un seul choix changé ; installation interrompue → 1. Exemple : AI Companions installé
      avec le principal et « Pocket voices » ; l'utilisateur prend la voix Omni et coche « Patch audio » → 2 (un
      remplacement, un ajout) → « Réinstaller (2) ». Ne comptent pas : les outils hors du jeu (MEM ne les installe pas) et
      un mod ajouté par un lien `nxm://` collé (on ne peut pas le décocher, seulement le désinstaller).
    - **Libellés** (`actionState`), le seul langage : rien d'installé par MEM → « Installer (N) » ; seulement des ajouts →
      « Installer en + (N) » ; un retrait ou un remplacement → « Réinstaller (N) » ; N en badge dans le bouton rose. À côté :
      « Jouer sans les modifications » (discret) et « Installer puis Jouer ». N = 0 → « ✓ Installé » (calme, vert, rouvre
      le dernier récap) et un seul gros bouton vert « Jouer ». Rose = il reste des changements, vert = le jeu suit les
      choix ; aucune phrase « à jour ». Le compteur bouge tout de suite (mod, preset, mode graphique, variante, choix,
      case d'une partie).
    - **Installer, un clic, sans confirmation** : compte Nexus, dossier du jeu, jeu fermé (erreurs rouges au-dessus de la
      barre, avec le bouton vers Réglages) → téléchargement de ce qui manque (progression) → préparation (rien n'est écrit)
      → retrait de ce qui n'est plus choisi (désinstallation exacte, du plus récent au plus ancien ; un mod installé après
      qui avait écrasé un fichier est retiré puis remis ; une partie gardée est remise après un nouveau fichier principal)
      → copie → récap (avec « Retiré du jeu »). Une fenêtre ne s'ouvre avant la copie que s'il y a un problème (archive
      non reconnue, variantes, FOMOD, outil manquant, pas téléchargé, compte gratuit) : « Installer le reste » / « Annuler ».
    - **Tes choix** (voix, langues…) : sous la ligne du mod dans Téléchargements, au-dessus de ses fichiers ; changer un
      choix décoche les fichiers de l'ancien et coche ceux du nouveau (`reapplyHints`). La variante d'un mod graphique coche
      aussi, par son nom, le fichier qui lui correspond (et choisit parmi plusieurs fichiers principaux). Cases et liste
      des fichiers gardées (`mem.downloads.v2`). « Enregistrer la liste » : page Profil.
    - **Jouer** : lance `<dossier du jeu>\bin\x64\Cyberpunk2077.exe` (chemin reconstruit depuis le dossier vérifié), par
      `os.spawnProcess` et le motif `*\bin\x64\Cyberpunk2077.exe` de `commandAllowList` ; grisé, avec info-bulle, si le jeu
      tourne. « Installer puis Jouer » ne lance le jeu que si l'installation a tout fait. Navigateur : « Le jeu se lance
      depuis l'application MEM.exe. » Détails et limites : `docs/launcher.md` « Le bouton Installer et le bouton Jouer ».

33. **Version du jeu reformulée, contenu non surlignable** (18/12/2026). En haut : « Ton jeu » et, dans la liste,
    « 2.5 · version prévue » / « 2.1 · ancienne » (info-bulle : MEM est pensé pour la 2.5 ; un jeu plus ancien écarte
    les mods qui n'y marchent pas). La souris ne surligne plus le texte ni les images de l'application ; les champs
    (clé Nexus, chemin du jeu) restent sélectionnables.

34. **Désencombrement** (18/12/2026, demande de l'utilisateur : « retirer les mentions ou éléments inutiles pour la
    compréhension, qui surchargent un poil trop le launcher ; on veut du fonctionnel et pas que de l'explicatif
    partout »). Règle : garder ce qui sert à agir ou à décider ; retirer les phrases qui expliquent l'interface, les
    doublons et les lignes « pareil ». Un texte utile mais secondaire passe en info-bulle. Retirés :
    - **partout** : l'aide « Comment ça marche » (et son lien), les phrases d'intro sous les titres, les sous-titres
      des pages (Presets, Vue d'ensemble, Profil, Téléchargements, Réglages) ; la légende des barres ne reste que sur
      Vue d'ensemble ;
    - **Delta Stats** : le préfixe « Jeu de base : X → avec tes mods : Y » (la barre le montre, l'info-bulle le dit) ;
      les lignes inchangées, « + N autres choses : pareil », « Histoire principale … (pareil) » ; si rien ne change :
      « Rien ne change par rapport au jeu de base. » ;
    - **Modules** : « note de ton choix » (gardé : « ton choix · conseillé : N » quand ils diffèrent) ; le lien
      « Comment la note est calculée » (un clic sur la note l'ouvre) ; l'étiquette « à installer » de la ligne
      dépliée ; la note « Tes N mods n'ont jamais été testés tous ensemble » ; la paire tient en « X et Y se
      complètent. » (raison en info-bulle ; un conflit garde sa raison, en rouge) ;
    - **Graphismes** : « Lui seul apporte : … » (restent les cas à surveiller : « À deux », « Fait doublon ») ;
      Fluidité et Mémoire sur une ligne ; « Rien n'est vérifié… » ; « Qui passe avant qui » n'apparaît que s'il y a
      un lien ;
    - **Presets** : « N dans la liste · N sur off » sous les cartes ; « Dans le combo parfait » sur les mods ON ;
      raison courte sur les mods OFF (« Fait doublon avec X », « Remplacé par X », « Moins utile que ceux choisis »),
      la raison complète en info-bulle ; « Par catégorie » sans les catégories à 0 ;
    - **Vue d'ensemble** : « C'est une estimation… » passe en info-bulle ;
    - **Profil** : « gardés dans ce navigateur », la ligne « Ton jeu » (doublon du haut), les phrases sous Mods
      installés, Toujours gardés, Mis de côté, Historique (en info-bulle) ;
    - **Téléchargements** : « Les fichiers restent dans ce dossier… » ; « Outil nécessaire pour A, B, C, D » devient
      « pour N mods » (liste en info-bulle ; un seul mod reste nommé) ;
    - **Réglages** : la note Premium / gratuit avant connexion (dite après, « Ce que ça change ») ; le quota (déjà dans
      Téléchargements) ; « Ta clé, en sécurité » et ses 4 puces deviennent une ligne (« écrite en clair » reste
      visible) ; « MEM est un outil personnel… » ; dans Dossier du jeu, l'intro et la note de sécurité passent en
      info-bulle.
    Gardés : le tuto de la clé Nexus, les erreurs rouges, les informations de la barre d'action, « pas encore
    vérifiées » sur la page de téléchargement. Test : `tests/ui/navigation.test.mjs` (« désencombrement »).

35. **Renommage en CBModTune** (18/12/2026, demande de l'utilisateur : « REBRANDE POUR "CBModTune" et non plus
    "MEM" » ; nom vérifié libre, aucun logiciel ni mod de ce nom). Partout où l'utilisateur le voit : titre de la
    fenêtre et de la page, logo, messages, info-bulles, récap, accueil et page de téléchargement, en-tête Nexus
    `Application-Name`, Neutralino (`applicationName`, titre, `description`, `cli.binaryName`), README, CLAUDE.md, docs.
    L'exe s'appelle `CBModTune.exe` (`/download/CBModTune.exe`, `/update/CBModTune.exe.b64`, plus `/update/MEM.exe.b64`,
    copie identique) ; `Reinitialiser-CBModTune.cmd` (aujourd'hui `.bat`, point 40) remplace `Reinitialiser-MEM.cmd` et reconnaît les deux noms.
    - **Gardés sous l'ancien nom** (sinon profil perdu ou mise à jour cassée) : clés `mem.*`, `mem_local`,
      `applicationId` `mem.cyberlauncher1.launcher`, marque `MEM-launcher/neutralino`, variables `MEM_*` des scripts,
      dossiers `downloads/ installs/ backups/ staging/ .storage/ .tmp/` (`.storage/` dans AppData depuis le point 40), manifestes d'installation.
    - **Migration en un clic** : l'ancien `MEM.exe` installe le nouvel exe sous `MEM.exe` (son code n'a pas changé) ;
      au démarrage, le nouvel exe voit qu'il s'appelle `MEM.exe` (ou « MEM (1).exe »), se renomme en `CBModTune.exe`
      si ce nom est libre, se relance ; `MEM.exe.old` est effacé au lancement suivant. La mise à jour accepte les
      deux noms et installe toujours sous `CBModTune.exe` ; `commandAllowList` : `*CBModTune.exe` et `*MEM.exe`.
    Détails : `docs/launcher.md` « Renommage en CBModTune ».

36. **Chaque loadout garde sa version** (18/12/2026, demande de l'utilisateur : « quand on part sur un loadout custom
    ou non et on change le loadout et ensuite revient dessus, le user devrait pouvoir choisir quand il revient sur des
    mods dont il était déjà parti »). Avant : revenir sur un preset recalculait sa sélection automatique, les mods
    cochés ou décochés à la main y étaient perdus (graphismes, variantes, épinglés, exclus et choix d'installation,
    communs, ne bougeaient pas).
    - **Ce qui est gardé** : par loadout (Vanilla, chaque preset, Custom), les mods cochés (graphismes compris), les
      variantes et le mode graphique. Restent communs à tous les loadouts, parce qu'ils disent « toujours » ou
      « jamais » quel que soit le loadout : épinglés (« Toujours gardé »), exclus (« Mis de côté »), choix d'installation
      et cases des fichiers (ils suivent le mod). Une version reprise les respecte (un mod exclu depuis n'y revient pas,
      un épinglé y est ajouté, hors de la liste du preset = écarté).
    - **Quand** : en quittant un loadout, si son état diffère de celui qu'il avait juste après avoir été choisi. Rien
      changé = rien de gardé : changer le mode graphique dans un autre loadout ne fait pas apparaître de « version ».
    - **Au retour**, sur la carte du loadout dans Presets, deux boutons au lieu de « Choisir » : « Reprendre ma version
      (N changements) » et « Version d'origine » (= l'ancien « Choisir »). N = mods cochés ou décochés et variantes
      différentes par rapport à la version d'origine actuelle. Sans version gardée, ou si elle est identique à
      l'origine : « Choisir », comme avant. Pas de fenêtre ni de phrase d'explication (point 34).
    - **« Version d'origine » n'efface pas la version gardée** : elle reste proposée tant qu'elle n'est pas remplacée
      par de nouveaux changements dans ce loadout (le plus simple et le moins surprenant : un clic ne perd rien).
      « Reprendre » remet la version et la garde de nouveau au départ suivant.
    - Cliquer la carte du loadout actif ne fait plus rien (avant : la sélection était recalculée, changements perdus).
      Cocher un mod en Vanilla passe toujours en Custom (point 24) ; ce Custom part de zéro et écrasera, au départ,
      l'ancienne version de Custom.
    - **Données** : `profile.loadoutSaves` (`{ clé: { mine, base } }`, clé = id du preset ou `custom`) et
      `profile.loadoutBase` (état du loadout actif juste après l'avoir choisi), dans `mem.profile.v1` comme le reste,
      donc recopiés par `persist.js` et présents dans l'export JSON ; un ancien profil sans ces champs n'a aucune
      version gardée. Logique pure et testée : `site/js/loadout-core.js` (`tests/loadout.test.mjs`) ; parcours :
      `tests/ui/loadouts.test.mjs`. La barre d'action suit la sélection reprise comme toute autre sélection.

37. **Langue : anglais par défaut, français au choix** (18/12/2026, demande de l'utilisateur : « LANGUE ON PEUT
    CHOISIR DANS LE LAUNCHER EN HAUT À DROITE, DANS LE LAUNCHER US PAR DÉFAUT, ET FR GITHUB »). Sélecteur English /
    Français en haut à droite (après « Page GitHub ») ; choix gardé dans `mem.lang.v1` (recopié par `persist.js`).
    Textes écrits `tr('français', 'english')`, champs du catalogue `loc(obj, 'name')` → `name_en` (`site/js/i18n.js`) ;
    jamais de `tr()` au chargement d'un module. Le changement de langue redessine tout (événement `mem:lang` pour les
    textes tenus hors du rendu). Les tests d'interface s'ouvrent en français (`open(viewport, { lang })` du harnais) ;
    la page GitHub reste française d'abord, version anglaise dessous.

38. **Options choisies pendant Installer, fichiers déjà présents reconnus** (18/12/2026, demande de l'utilisateur :
    « bizarre de pas choisir les variantes d'options au moment de faire installer directement avec le processus
    d'installer, j'ai déjà AI COMPANIONS LLM MAIS ça le redl !! […] ET VOIR AUSSI DANS la fenêtre qui existe déjà pour
    choisir variantes d'options/fichiers du mod sur nexus et montrer qui j'ai déjà qui j'ai pas déjà »).
    - **Cause du re-téléchargement** (vérifiée, reproduite avec le binaire Linux) : CBModTune ne connaissait que ce
      qu'il avait téléchargé lui-même (`done` dans `mem.downloads.v2`) et ce qu'il avait installé (manifestes
      `installs/`). (1) Un fichier déjà dans `downloads/` mais absent de cet état (état perdu, fichier posé à la main)
      était redemandé à Nexus et re-téléchargé par-dessus. (2) Un mod installé à la main (ou par un autre gestionnaire)
      est invisible : dans l'application, « installé » = manifestes seulement (la note « AI Companions installé » du
      profil de départ n'y compte pas), donc il était compté dans « Installer (N) », téléchargé, puis copié par-dessus
      (avec sauvegarde). L'outil hors du jeu `aic-local-llm` (sans lien Nexus, hors du jeu) n'y est pour rien : il n'est
      ni compté ni demandé.
    - **Fichier déjà là** : avant de demander un lien, un fichier de `downloads/` au nom que CBModTune lui donnerait et
      à la taille annoncée par Nexus est adopté (« téléchargé »), sans réseau ; sans taille annoncée, rien n'est adopté.
    - **« J'ai déjà ce fichier »** : archive choisie sur le PC, refusée si sa taille n'est pas celle de Nexus (dit en
      toutes lettres), sinon copiée dans `downloads/` (l'original reste). Droit `os.showOpenDialog`.
    - **« Je l'ai déjà installé moi-même »** (par mod, réversible) : « Installé par toi » ; ni téléchargé, ni installé,
      ni compté, rien retiré de lui (`self`, `sync-core.js`) ; compte comme présent pour les outils nécessaires.
      CBModTune ne prétend pas vérifier le jeu. Pas proposé quand CBModTune l'a lui-même installé. Choix : pas coché
      d'office pour AI Companions malgré la note du profil de départ — ce serait affirmer ce que CBModTune ne sait pas ;
      l'étape options le propose à l'endroit où ça compte.
    - **Étape options dans Installer**, avant tout téléchargement, dans la même fenêtre : seulement s'il y a quelque
      chose à décider (un choix du catalogue, ou plus d'un fichier sur Nexus) jamais confirmé, ou un nouveau fichier
      Nexus (« Nouveau ») ou un nouveau point de choix depuis la confirmation. Par mod : ses choix (conseil et raison
      courte), ses fichiers avec leur état (« Déjà dans le jeu », « Déjà téléchargé », « À télécharger (taille) »),
      « J'ai déjà ce fichier », « Je l'ai déjà installé moi-même » ; « Continuer » / « Annuler » (rien téléchargé ni
      écrit). La liste Nexus est lue avant si besoin, et relue si elle a plus d'un jour (sinon un nouveau fichier ne se
      verrait jamais) ; un seul appel par mod. Le reste du parcours d'Installer ne change pas (point 32).
    - **Fenêtre des fichiers** (« Voir les fichiers », toujours présent sur la ligne) : le même bloc, à tout moment ; les
      choix confirmés s'y changent. Données : `confirmed` dans `mem.downloads.v2`, `mem.selfinstalled.v1`.
    Logique pure : `site/js/options-core.js` (`tests/options.test.mjs`), `self` dans `tests/sync.test.mjs` ; interface :
    `tests/ui/options.test.mjs` ; bout en bout : `docs/launcher.md` « Ce qui est vérifié ».

39. **Téléchargements par loadout, Pause / Reprendre / Arrêter pour tout l'ensemble** (18/12/2026, demande de
    l'utilisateur : « POUVOIR STOP / PAUSE LES TÉLÉCHARGEMENTS, PAS POUVOIR RETIRER MODS PAR MODS CAR AUTO, ET PRÉSENTER
    PAS EN LISTE NORMALE DE DL COMME N'IMPORTE QUEL MANAGER MAIS MONTRER SOUS LA FORME DE PRESETS/GRAPHISMES CHOISIS QUI
    SE COMPLÈTENT »). Remplace, dans le point 27, la liste « une ligne par mod » et ses boutons Télécharger / Annuler /
    Réessayer / Télécharger à nouveau.
    - **Groupes** : Preset (nom, ses mods), Graphismes (mode, ses mods), Outils nécessaires (« pour N mods »), Ajoutés
      par lien nxm:// ; chacun avec « N / M prêts » et une barre (vert « ✓ » quand tout est prêt). Raison : montrer un
      ensemble qui se complète, comme l'utilisateur l'a choisi dans Presets et Graphismes. Les mods sans lien Nexus sont
      montrés mais ne comptent pas (sinon un groupe ne serait jamais complet).
    - **Pas de retrait mod par mod** : aucun bouton par ligne qui enlève ou annule un mod ; la liste suit les choix
      (« Changer » mène à Presets ou au module Graphismes, sans phrase). Restent sur une ligne : « Fichiers » (ouvre la
      fenêtre des fichiers du point 38, seul endroit pour voir et cocher les fichiers d'un mod), « Réessayer » en erreur,
      « Ouvrir sur Nexus » et le champ du lien `nxm://` (compte gratuit, sur la ligne du mod). Les choix d'un mod
      (voix, langues…) se résument en une ligne sous son nom (« Voix : Pocket · Packs de langue : English ») ; un clic
      ouvre la même fenêtre (remplace, dans l'onglet, le bloc « Tes choix » du point 32 : ils sont demandés dans l'étape
      options d'Installer et dans cette fenêtre). « Installé par toi » (point 38) compte comme prêt dans son groupe. Chaque appel à Nexus part toujours d'un clic (Tout télécharger, Reprendre, Installer…).
    - **Un seul contrôle global** en haut de l'onglet et dans la fenêtre d'Installer : Tout télécharger → Pause + Arrêter
      → En pause, Reprendre + Arrêter. Pause garde la file et le fichier partiel ; Reprendre reprend ce fichier quand
      c'est sûr (taille attendue connue et morceau plus petit ; serveur qui accepte la reprise), sinon le recommence ;
      Arrêter vide la file et efface les morceaux, les fichiers finis restent. La pause survit à un redémarrage.
    - **Installer pendant une pause reprend** les téléchargements (cliquer Installer, c'est demander les fichiers ;
      plus simple qu'un message à lire puis un deuxième clic). Un fichier en pause n'est jamais compté téléchargé : il
      n'est pas noté dans `mem.downloads.v2`, et la barre d'action ne dépend pas des téléchargements.
    Logique pure : `site/js/dl-core.js` (`tests/dl-loadout.test.mjs`) ; parcours : `tests/ui/telechargements.test.mjs` ;
    détails, reprise par curl et essais de bout en bout : `docs/launcher.md` « L'onglet par loadout, Pause / Reprendre /
    Arrêter ».

40. **Vraie remise à zéro, sauvegarde dans AppData** (19/12/2026, demandes de l'utilisateur : « le .bat ne
    réinitialise pas vraiment, car le chemin est encore là », « le profil s'appelle encore "Profil démo" », « il faut
    un vrai .bat qui reset réellement », « où se stocke la save du launcher ? », « je préfère AppData pour la save
    launcher »).
    - **La sauvegarde** (toutes les clés `mem.*` : profil, dossier du jeu, clé Nexus, langue, téléchargements) va dans
      `%APPDATA%\mem.cyberlauncher1.launcher\.storage\mem_local.neustorage` (`storageLocation: "system"`) ;
      l'ancienne, à côté de l'exe, est reprise une fois puis renommée `.migre`. `downloads/ installs/ backups/
      staging/ .tmp/` restent à côté de l'exe (gros fichiers, manifestes ; « la save » seulement).
    - **Profil → « Tout réinitialiser »** (« Reset everything »), confirmé : efface toutes les clés `mem.*` et la
      sauvegarde (et l'ancienne), relance l'exe ; au redémarrage « My profile », pas de dossier du jeu, pas de clé
      Nexus, anglais. Garde `downloads/` (archives reconnues par nom et taille), `installs/`, `backups/`. L'ancien
      bouton devient « Remettre le profil à zéro ».
    - **Ligne « Sauvegarde »** (« Save data ») dans Profil : chemin réel lu à l'exécution (`os.getPath('data')`), et le
      dossier de l'exe ; dans le navigateur « dans ce navigateur ».
    - **`Reinitialiser-CBModTune.bat`** remplace le `.cmd` : ASCII, CRLF, sans `chcp` ; à côté de l'exe ou exe glissé
      dessus ; propose de fermer CBModTune ; efface ligne par ligne (efface / absent / ECHEC) la sauvegarde AppData,
      l'ancienne `.storage`, `.tmp`, `staging`, les données WebView2 possibles ; vérifie, résume, `pause` ; `/oui`.
    - **Anciens noms par défaut** (« Profil démo ») affichés comme « Mon profil » / « My profile », sans réécriture.
    Détails, analyse de la cause et essais : `docs/launcher.md` « Remise à zéro ».

41. **Bouton « Copy » de l'étape options, PC de développement seulement** (21/12/2026, demande de l'utilisateur : « un
    bouton debug uniquement VPS / nom de mon PC, "Copy", pour te montrer ce qui est coché ou non et te questionner »).
    Dans « Installation : options », à gauche des boutons, si le nom du PC est dans `DEV_PCS` (`site/js/updater.js`) :
    copie en texte les choix et fichiers de chaque mod (`[x]` / `[ ]`, conseillé, état, taille, numéro Nexus), puis
    « Ma question : » à compléter. Ni clé Nexus, ni chemin du PC. Texte pur : `optionsReport` (`options-core.js`).

42. **Options des mods : une page par décision, contenu coché d'avance** (21/12/2026, demande de l'utilisateur : « trop
    de langues déjà cochées », fichiers principaux et extensions décochés (Night City Allies, Cyberbane, AI Companions),
    « je veux pas que le user passe à côté de content », « "Installation : options" comme un truc avec plusieurs pages,
    chaque page nous aide à cocher », « le plus tôt possible lui donner la possibilité de customiser »).
    Remplace la liste unique du point 38 (le reste du point 38 ne change pas).
    - **Causes vérifiées** : (1) quand l'auteur met un fichier à jour, Nexus remplace son identifiant ; la case partait
      avec l'ancien et le nouveau restait décoché, fichier principal compris ; (2) un seul fichier principal était pris,
      donc jamais les extensions rangées en « principal » ; (3) le choix « Pocket » cochait tout fichier dont le nom
      contient « Pocket », donc toutes les langues.
    - **Parcours** : langues (une seule question, pour tous les mods), une page par mod qui a quelque chose à décider,
      résumé (dès deux mods : fichiers, taille, « Modifier »), puis Installer. La fenêtre s'ouvre au clic : les listes
      Nexus se lisent pendant qu'on répond (trois à la fois, mods avant outils). « Prendre le conseillé partout » saute le
      reste. Un mod sans rien à décider, ou un outil (CET…), n'a pas de page.
    - **Sur une page** : « Conseillé », « Tout prendre », « Juste l'essentiel » ; fichiers rangés par rôle (le mod, une
      version parmi plusieurs, selon tes choix, dans tes langues, Personnages / Lieux / Animations…, contenu en plus, à
      toi de voir, compatibilité) ; repliés : autres langues, autre version du jeu, pour les créateurs. Description de
      l'auteur (Nexus) sous chaque nom. Principal décoché : dit en rouge.
    - **Coché d'avance** : principal, extensions, contenu « optionnel », langues choisies (voix : toutes ; traduction :
      une seule, deux écriraient les mêmes textes), compatibilité avec un mod choisi. Pas coché mais visible : « divers »
      et tout ce dont le rôle n'est pas sûr. Le rôle est lu dans le nom du fichier, sur le PC : un conseil, jamais
      présenté comme vérifié.
    - **Mises à jour** : la case suit le fichier remplaçant (`file_updates` de Nexus, sinon même nom) ; ce que
      l'utilisateur a coché ou décoché lui-même reste. Anciennes cases corrigées une fois, options redemandées une fois.
    - **À tout moment** : bouton « Options des mods » dans Téléchargements et dans le récap d'installation.
    Logique pure : `site/js/files-core.js` (`tests/files.test.mjs`, vraies listes de l'utilisateur) ; parcours :
    `runOptions` (`site/js/install.js`), `tests/ui/parcours-options.test.mjs`. Données : `mem.modlangs.v1`, `sug` et
    `confirmed.rules` dans `mem.downloads.v2`.

### Non fait / en attente

- NightCoop et SPARKY Protocol : non ajoutés, rôle à confirmer par l'utilisateur.
- Street Life : conflit à préciser. Le catalogue porte un conflit confirmé **fictif** avec The Gangs of Night City
  (« accès concurrent à l'apparition des foules »).
- Graphismes :
  - lors d'une mise à jour, ne présenter que les changements utiles (fonction de l'ancien écran Évolution, retiré) ;
  - restauration de l'état précédent (§14) ;
  - vérification réelle des dépendances et de la prise en charge de la version 2.5 (non renseignées pour les mods graphiques) ;
  - règle derrière « conditionnel » (Cyberpunk Render Tweaks en Spectaculaire) : aujourd'hui une phrase affichée, sans effet sur le calcul ;
  - interface Qt (§13) : le prototype reste web.
- Identifiants Nexus des 9 mods ajoutés le 13/12/2026 : à fournir par l'utilisateur (affichés « sans lien Nexus »).
- Installation (point 26) : vraies dépendances, vrais fichiers et vraies options d'AI Companions (voix, langues, service
  d'IA) à fournir par l'utilisateur ; numéros Nexus des six frameworks à confirmer ; `provides` / `conflicts` du point 21 (a)
  et règle « clé d'API présente » non encore modélisés.
