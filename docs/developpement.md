# Développer CBModTune (anciennement MEM)

> Notes techniques du projet, reprises de l'ancien README (certaines sections datent : la référence reste `docs/cahier-des-charges.md`, `docs/launcher.md` et `docs/fiche-technique-desktop.md`).

Application Windows (`CBModTune.exe`, interface dans `site/`) de l'écran de décision décrit dans `docs/cahier-des-charges.md`
(Cyberpunk 2077). On choisit des **modules d'expérience** ; le moteur compose,
note et explique un combo de mods, montre le **Delta Stats** et les
**associations** (complément, recoupement, remplacement, conflit) avec leur niveau de preuve.

**Pas d'installation, pas de téléchargement, aucune écriture dans le jeu.**
Le catalogue est un jeu de **données de démonstration fictives** (`fixture: true`) :
niveaux, versions, coûts et statuts techniques ne décrivent pas les mods réels.

En ligne : http://100.117.232.60:8328/ (accueil et téléchargement de `CBModTune.exe`). Plus de version navigateur publiée
(18/12/2026) : `npm run serve` ne sert qu'au développement et aux tests.

## Lancer

```sh
npm run serve          # http://localhost:8000  (python3 -m http.server sur site/)
npm test               # tests d'acceptation du moteur (node ≥ 18, aucune dépendance)
npm run test:ui        # tests d'interface (Playwright)
scripts/build-web.sh   # assemble dist/www/ (accueil, téléchargement, mise à jour), sans réseau
scripts/publish.sh     # build-launcher.sh s'il existe, build-web.sh, puis publier-site.sh CYBERLAUNCHER1 dist/www
```

Aucune étape de build : HTML, CSS et modules ES servis tels quels.

## Site publié et launcher Windows

`scripts/publish.sh` publie `dist/www/` (assemblé par `scripts/build-web.sh`, non versionné) :

- `/` : accueil, un bouton « Télécharger le launcher » (sources dans `landing/`) ;
- `/download/` : présentation du launcher (le problème, les 3 étapes, captures, confiance, mise à jour) et téléchargement
  de l'exe unique `CBModTune.exe` (rien à dézipper, aide au premier lancement face aux avertissements de Windows) et du code
  source (`CBModTune-sources.zip`), « Pas encore disponible » si l'exe n'a pas été construit. Les captures
  (`landing/img/`) sont produites par `npm run screens` (`scripts/screens.mjs`, sert `site/` en local) ;
- `/update/` : `manifest.json`, `CBModTune.exe.b64`, `resources.neu` et `resources.neu.b64`, lus par le bouton Mettre à jour du launcher.

Le launcher (Windows 10/11 64 bits, WebView2) est construit par `scripts/build-launcher.sh` dans `dist/launcher/`. Détails : `docs/launcher.md`.
Une fois installé, il se met à jour lui-même : pas besoin de revenir sur la page de téléchargement.

## Ce qui est utilisable

- **Modules** : une page par module, en deux colonnes. À gauche, l'action : la liste des mods à cocher
  (apport en points, statut), la recommandation en une phrase au-dessus, les relations utiles en phrases dessous.
  À droite, le résultat : le Delta Stats, toujours comparé au **jeu vanilla**, avec une phrase grise sous chaque barre.
  En haut à droite, la note de **votre** sélection (et celle du combo recommandé si elle diffère).
  Cliquer une ligne affiche la raison et le lien vers la fiche.
- **Composition** : pas de cartes, d'icônes décoratives ni de pastilles ; hiérarchie par la typographie et les filets,
  statut en mot coloré.
- **Fiche d'un mod** : inspecteur d'associations à deux portées (avec la sélection, toutes les relations), partenaires
  exacts, statut technique, réserve sur les ensembles de 3 mods ou plus ; épingler, exclure, lien Nexus si l'identifiant est connu.
- **Alternatives** (lien sous la recommandation) : comparées au combo retenu, applicables à la sélection.
- **Presets** (sélecteur en haut) : un preset **impose la liste des mods disponibles** ; la sélection reste
  **automatique** (combos retenus par le moteur parmi ces mods). ESSENTIALS = 12 mods ; COMPLETE = les 18 mods
  étudiés (§11). Les mods hors preset sont masqués des modules ; les graphismes ne sont pas restreints.
- **Votre étude** (innovation, valeur ajoutée) est affichée sur les 18 mods étudiés. Elle n'entre pas dans la note du moteur.
- **Version du jeu cible** (2.5 / 2.1) : bloque les mods déclarés non pris en charge.
- **Barre d'action** (spec §20 point 32), la même sur tous les écrans : un seul bouton **Installer**, dont le libellé et
  le nombre disent l'écart entre tes choix et le jeu (« Installer (N) », « Installer en + (N) », « Réinstaller (N) »),
  plus « Jouer sans les modifications » et « Installer puis Jouer » ; tout conforme → « ✓ Installé » et un gros « Jouer »
  vert. Dans l'application, un clic télécharge, prépare, retire et copie ; dans le navigateur, rien n'est installé.
- **Vue d'ensemble** (impact global et charge technique), **Profil** (presets, journal, import/export JSON). Le profil est stocké dans le navigateur (localStorage).
- **Versions des loadouts** (spec §20 point 36) : un loadout (preset ou Custom) modifié puis quitté garde sa version ;
  au retour, sa carte dans Presets propose « Reprendre ma version (N changements) » ou « Version d'origine ». Logique pure
  dans `site/js/loadout-core.js` (comparaison, départ, reprise, relecture du profil) ; `main.js` ne fait que l'appeler.

## Structure

```
site/
  index.html, css/app.css
  js/main.js              interface : affiche, ne calcule pas
  js/sync-core.js         barre d'action : écart entre les choix et le jeu (pur)
  js/loadout-core.js      versions gardées des loadouts (pur)
  engine/engine.js        moteur pur (couverture, score, Pareto, explications, plan)
  data/catalog.demo.json  catalogue fictif — fixture: true
tests/engine.test.mjs     tests d'acceptation (§17)
docs/                     cahier des charges, modèle de données
```

## Écarts assumés par rapport au cahier des charges

Les décisions d'interface prises en cours de route sont consignées au §20 du cahier des charges.

- **Web au lieu de Qt/PySide6** : demande explicite (visuel + utilisable sans installation).
  Le moteur reste séparé de l'interface pour pouvoir être porté.
- **JSON au lieu de SQLite** : suffisant en phase 0 ; le schéma est décrit dans `docs/modele-donnees.md`.
- **Solidité des preuves E** calculée sur le combo seul (paires internes + versions). Sinon la moyenne
  se dilue quand le profil grossit et la recommandation d'un module dépend de l'ordre de calcul des autres.
  Les paires avec le reste du profil restent affichées et listées dans les réserves du plan.
- **Marge d'indécision ±2 points** : à note quasi égale, le combo le plus court est retenu ; à taille égale,
  celui aux preuves les plus solides, puis à l'incertitude la plus faible.

## Limites

- Données fictives ; aucune relation, version ni coût n'est vérifié. Aucune source Nexus n'est interrogée
  (voir §12 : pas de scraping, pas d'analyse automatisée sans autorisation).
- Versions du jeu prises en charge et dépendances souvent non renseignées : elles apparaissent en réserves.
- 9 mods réels sans identifiant Nexus connu (`nexus_id: null`, id `demo:…`) en Caméra, Survie, Mobilité, Économie,
  Combat et Carrière : niveaux de démonstration, hors presets, pas de lien. L'identifiant n'est pas cherché sur Nexus.
- Variantes modélisées pour les mods graphiques seulement. Edgerunner Expanded : ses 9 modules ne sont pas modélisés ;
  niveaux de démonstration pour la configuration par défaut.
- Pas d'écran Évolution, pas de détection de l'installation, pas de déploiement ni de restauration.

## Statut d'un mod par rapport au combo retenu

Chaque mod non retenu d'un module est classé par rapport au combo actuel :

- **Ajoutable** (optionnel) : apport propre, aucun conflit connu avec le combo ; technique à vérifier.
- **À éviter** : **Incompatible** (version non prise en charge, conflit confirmé), **Conflit suspecté**,
  **Redondant** (son apport principal est déjà couvert), **Remplacé**.

Un mod coché qui empêche l'installation est marqué **Conflit** ou **Incompatible**.

## Navigation

Barre latérale : **Vue d'ensemble** (impact global), la liste des **modules**. Le **profil** et les **combinaisons** (tableau détaillé de la frontière de Pareto) sont des liens discrets
en bas de la barre. Le magenta n'habille que la navigation et les boutons d'action ; la sémantique des couleurs du §3
(vert, ambre, rouge, gris, bleu = sélection active) est inchangée.

## Graphismes : trois modes

Un seul écran de décision : en haut, **Beau** (GPU normal, sans path tracing obligatoire), **Superbe**
et **Spectaculaire** (GPU premium) ; à gauche les mods retenus (impact visuel /10, ce qu'ils améliorent, FPS/VRAM,
apport en points et dans le combo), les non retenus repliés dessous, puis les priorités (Nova Rain > Nova City 2,
ETO > HD Reworked, Ultra Plus X > Render Tweaks et LODs) ; à droite le Delta Stats par rapport au jeu de base ;
en bas, la même barre d'action que partout (Installer, Jouer).
Les variantes (HD Reworked Balanced/Ultra, Nova City 2 No Custom Rain…) changent les niveaux. Impact /10 = estimation
de l'utilisateur ; FPS/VRAM et niveaux = estimations de démonstration ; aucune compatibilité n'est présentée comme confirmée.
Le GPU est lu via WebGL quand le navigateur le permet, sinon choisi à la main ; le mode recommandé en dépend.
Un preset ne restreint pas les graphismes.
