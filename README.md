# MEM — Mod Experience Manager (prototype web, phase 0)

Version **web** de l'écran de décision décrit dans `docs/cahier-des-charges.md`
(Cyberpunk 2077). On choisit des **modules d'expérience** ; le moteur compose,
note et explique un combo de mods, montre le **Delta Stats** et les
**associations** (complément, recoupement, remplacement, conflit) avec leur niveau de preuve.

**Pas d'installation, pas de téléchargement, aucune écriture dans le jeu.**
Le catalogue est un jeu de **données de démonstration fictives** (`fixture: true`) :
niveaux, versions, coûts et statuts techniques ne décrivent pas les mods réels.

En ligne : http://100.117.232.60:8328/

## Lancer

```sh
npm run serve          # http://localhost:8000  (python3 -m http.server sur site/)
npm test               # tests d'acceptation du moteur (node ≥ 18, aucune dépendance)
~/bin/publier-site.sh CYBERLAUNCHER1 site   # copie site/ vers /var/www/cyberlauncher1
```

Aucune étape de build : HTML, CSS et modules ES servis tels quels.

## Ce qui est utilisable

- **Modules** (Population, Relations, Factions, Graphismes, Criminalité, Carrière, Combat) : cocher/décocher recalcule tout instantanément.
  Le Delta Stats compare toujours la sélection au **jeu vanilla** (référence unique) ; sous chaque barre, une phrase grise dit ce que le niveau veut dire en jeu et quel mod l'apporte.
  Chaque mod affiche sa décision (retenu, alternative, option, redondant, remplacé, bloqué) et la raison.
- **Combinaison recommandée** : mods en pastilles, note démo, trois constats (couverture, complémentarité, technique) ;
  détail de la note et alternatives au clic. Bandeau **« Pourquoi cette combinaison ? »** en trois cartes.
- **Associations (vue claire)** : se complètent / en plus / écartés. La **fiche d'un mod** (clic sur son nom ou une pastille)
  donne l'inspecteur complet.
- **Inspecteur d'associations** : deux portées (avec la sélection, toutes les relations), partenaires exacts,
  statut technique, réserve sur les ensembles de 3 mods ou plus.
- **Presets** (sélecteur en haut) : un preset **impose la liste des mods disponibles** ; la sélection reste
  **automatique** (combos retenus par le moteur parmi ces mods). ESSENTIALS = les 12 mods de départ ; COMPLETE = les
  18 mods étudiés (§11). Les mods graphiques d'exemple sont exclus des deux ; les mods hors preset sont masqués des modules.
- **Votre étude** (innovation, valeur ajoutée) est affichée sur chaque mod réel. Elle n'entre pas dans la note du moteur.
- **Épingler / exclure** un mod ; **version du jeu cible** (2.5 / 2.1) qui bloque les mods non pris en charge.
- **Installer la sélection** : un seul bouton. Liste ce qui serait installé (mods choisis + dépendances) et ce qui
  bloque ; export JSON ; « Marquer comme installé » est une simulation. Rien n'est téléchargé ni écrit dans le jeu.
- **Combinaisons** (frontière de Pareto), **Vue d'ensemble** (impact global),
  **Profil** (journal, import/export JSON). Le profil est stocké dans le navigateur (localStorage).

## Structure

```
site/
  index.html, css/app.css
  js/main.js              interface : affiche, ne calcule pas
  engine/engine.js        moteur pur (couverture, score, Pareto, explications, plan)
  data/catalog.demo.json  catalogue fictif — fixture: true
tests/engine.test.mjs     tests d'acceptation (§17)
docs/                     cahier des charges, modèle de données
```

## Écarts assumés par rapport au cahier des charges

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
- Pas de variantes de mods, pas de détection de l'installation, pas de déploiement.
- Graphismes : mods **d'exemple** (« … (exemple) », `demo:graphismes:*`, sans page Nexus) en attendant une liste de vrais mods.
- Domaines Événements, Survie, Mobilité, Économie : « non évalué ».
- Edgerunner Expanded : ses 9 modules (variantes) ne sont pas modélisés ; niveaux non évalués.

## Statut d'un mod par rapport au combo retenu

Chaque mod non retenu d'un module est classé par rapport au combo actuel :

- **Ajoutable** (optionnel) : apport propre, aucun conflit connu avec le combo ; technique à vérifier.
- **À éviter** : **Incompatible** (version non prise en charge, conflit confirmé), **Conflit suspecté**,
  **Redondant** (son apport principal est déjà couvert), **Remplacé**.

## Navigation

Barre latérale : **Vue d'ensemble** (impact global), la liste des **modules**. Le **profil** et les **combinaisons** (tableau détaillé de la frontière de Pareto) sont des liens discrets
en bas de la barre. Le magenta n'habille que la navigation et les boutons d'action ; la sémantique des couleurs du §3
(vert, ambre, rouge, gris, bleu = sélection active) est inchangée.

## Graphismes : trois modes

Un seul écran de décision : en haut, **Essential** (GPU normal, sans path tracing obligatoire), **Premium Normal**
et **Premium Full** (GPU premium) ; à gauche le Delta Stats avant/après ; à droite les mods retenus (impact visuel /10,
ce qu'ils améliorent, FPS/VRAM, apport dans le combo) et les priorités (Nova Rain > Nova City 2, ETO > HD Reworked,
Ultra Plus X > Render Tweaks et LODs) ; en bas, nombre de mods, adéquation GPU, conflits, **Appliquer**.
Les variantes (HD Reworked Balanced/Ultra, Nova City 2 No Custom Rain…) changent les niveaux. Impact /10 = estimation
de l'utilisateur ; FPS/VRAM et niveaux = estimations de démonstration ; aucune compatibilité n'est présentée comme confirmée.
Le GPU est lu via WebGL quand le navigateur le permet, sinon choisi à la main. Un preset ne restreint pas les graphismes.
