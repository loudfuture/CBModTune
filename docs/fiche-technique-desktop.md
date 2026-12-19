# CBModTune : fiche technique complète, pour construire l'application de bureau (exe Windows)

**Destinataire :** un LLM développeur qui reprend le projet pour en faire le vrai launcher de bureau.
**Date :** 18/12/2026. **État du dépôt décrit :** commit `5a24341` et suivants, branche `main`.
**Langue du produit :** français, tutoiement, mots simples.

Ce document dit **ce qui existe, ce qu'il faut construire, et pourquoi chaque choix a été fait**. Il ne
remplace pas les sources de vérité, il les relie :

| Document | Rôle | Priorité |
|---|---|---|
| `docs/cahier-des-charges.md` | spec d'origine (§0 à §19) + décisions de l'utilisateur (§20) | **§20 prime sur le reste ; §3 ne se négocie pas** |
| `docs/modele-donnees.md` | format du catalogue JSON, règles du moteur, profil | référence du format |
| `docs/launcher.md` | launcher Windows actuel (Neutralinojs) et sa mise à jour | référence de l'exe actuel |
| `CLAUDE.md` | règles de travail du dépôt | obligatoire |
| ce fichier | synthèse + justification + cahier de l'exe de bureau | guide de reprise |

En cas de doute entre ce fichier et le §20 de la spec, **le §20 gagne** (c'est la parole de l'utilisateur).

---

## 1. Le produit en 30 secondes

CBModTune (anciennement MEM, Mod Experience Manager ; renommé le 18/12/2026, spec §20 point 35) est un launcher de mods pour **Cyberpunk 2077** qui **choisit à la place du
joueur le meilleur combo de mods** pour l'expérience qu'il veut. Le joueur ne parcourt plus des centaines de
fiches : il choisit ce qu'il veut changer (des « modules » : gens et gangs, combat, graphismes…), et CBModTune :

1. garde les mods qui vont bien ensemble et apportent vraiment quelque chose ;
2. met les autres sur **OFF en disant pourquoi** (moins bon, doublon, remplacé, ne marche pas) ;
3. montre ce que le jeu devient par rapport au **jeu de base** (Delta Stats) ;
4. installe le tout (dans CBModTune.exe depuis le 18/12/2026 : copie réelle avec sauvegarde, manifeste et désinstallation ;
   le navigateur n'installe rien).

Principe directeur (spec §19) : *ne pas aider le joueur à collectionner des mods, l'aider à construire,
comprendre et maintenir l'expérience qu'il veut, avec le minimum de composants.*

Cas fondateur : **AI Companions** (mod LLM), toujours gardé (épinglé) par défaut.

---

## 2. Ce qui existe aujourd'hui

### 2.1 Arborescence

```text
site/                     l'application (statique, sans build) : c'est l'UI du launcher
  index.html
  css/app.css             thème sombre plat
  js/main.js              UI (≈1100 lignes) : rendu, événements, profil ; ne calcule rien elle-même
  js/updater.js           bouton « Mettre à jour » (navigateur + exe)
  js/neutralino.js        client Neutralino 6.11 (chargé seulement dans l'exe)
  engine/engine.js        moteur PUR (≈600 lignes), sans DOM : notes, combos, explications, plan
  data/catalog.demo.json  catalogue FICTIF (fixture: true) : 37 mods, 12 domaines, 21 relations, 2 presets
  fonts/                  Inter 4.1 variable (+ licence OFL)
landing/                  pages publiées : accueil (2 boutons) et /download/ (présentation + téléchargement)
scripts/
  build-launcher.sh       construit l'exe Neutralino → dist/launcher/
  build-web.sh            assemble dist/www/ (accueil, /download/, /update/)
  publish.sh              build-launcher + build-web + publier-site.sh → http://100.117.232.60:8328/
  screens.mjs             refait les captures de la page de présentation (Playwright)
tests/engine.test.mjs     28 tests du moteur (node --test)
tests/ui/*.test.mjs       12 tests d'interface (Playwright, sert site/ en local)
neutralino.config.json    configuration de l'exe
docs/                     spec, modèle de données, launcher, ce fichier
```

Commandes : `npm test` (moteur, obligatoire avant chaque commit), `npm run test:all` (moteur + interface),
`npm run screens`, `bash scripts/build-launcher.sh`, `bash scripts/publish.sh` (depuis le dépôt principal).

### 2.2 Ce que fait le prototype (fonctionnel, vérifié par les tests)

- **Navigation** (barre latérale gauche) : Vue d'ensemble, Presets (affiche le preset actif), Graphismes
  (affiche le mode actif, « Perso » si mélange), puis section Modules (Gens et gangs, Personnages, Groupes
  rivaux, Surprises, Crimes et police, Métier, Combat, Caméra, Survie, Véhicules, Argent), puis liens discrets
  Profil (Combinaisons retiré le 18/12/2026, §20 point 28).
- **Barre du haut** : drapeau « Données inventées pour la démo », version du jeu (2.5 / 2.1), bouton
  « Mettre à jour » (+ version en texte faible).
- **Module** : deux colonnes. À gauche les mods (case à cocher, nom complet, rôle, statut en mot coloré,
  apport en points de note), relations utiles en phrases. À droite le **Delta Stats** (« Ce qui change dans le
  jeu ») : une barre par mécanique, trait blanc = niveau du jeu de base, texte « Jeu de base : X → avec tes
  mods : Y » toujours affiché. Note de la sélection en haut à droite.
- **Presets** : 4 offres côte à côte : **Vanilla**, ESSENTIALS (12 mods), COMPLETE (18), **Custom** (tous, tout
  à droite). Un preset est une **liste de mods permis**, pas une sélection : le moteur y choisit le combo
  parfait, le reste est visible sur OFF avec la raison. À droite, la liste de toutes les catégories avec
  « N on sur M ».
- **Graphismes** : 4 offres : **Vanilla**, Beau, Superbe, Spectaculaire. Mode conseillé selon la carte
  graphique (lue via WebGL, sinon choisie à la main). Variantes de mods (HD Reworked Balanced/Ultra…),
  priorités de chargement en phrases.
- **Barre d'action** (spec §20 point 32) : un seul bouton Installer (« Installer (N) », « Installer en + (N) »,
  « Réinstaller (N) », ou « ✓ Installé » + « Jouer »), N = écart entre les fichiers choisis et les manifestes
  (`site/js/sync-core.js`, pur et testé) ; « Jouer sans les modifications », « Installer puis Jouer ». Les choix
  d'installation sont dans Téléchargements, l'export JSON dans Profil.
- **Profil** : stocké dans `localStorage` (`mem.profile.v1`), export/import JSON, journal des décisions.

### 2.3 Ce que fait l'exe actuel (Neutralinojs)

C'est **le même `site/`** affiché dans une fenêtre native WebView2, plus la mise à jour en un clic. Il
**n'installe aucun mod**. Détails complets : `docs/launcher.md`. Résumé :

- Un seul fichier `CBModTune.exe` (~3,1 Mo, ressources intégrées), téléchargé directement, rien à dézipper.
  (Les premières versions étaient un zip `MEM.exe` + `resources.neu` ; elles se mettent encore à jour.)
- Serveur local `127.0.0.1` sur un port libre différent à chaque lancement (correctif NE_CL_IVCTOKN), profil gardé
  par `site/js/persist.js` dans `Neutralino.storage` (dans `%APPDATA%\mem.cyberlauncher1.launcher\.storage\` depuis le 19/12/2026, `docs/launcher.md` « Remise à zéro ») ; fenêtre 1440×900 (min 900×600), liens externes dans le navigateur.
- Droits natifs minimaux : `app.exit`, `os.execCommand` (seulement `*CBModTune.exe` et `*MEM.exe`), `net.request`,
  `filesystem.remove`, écriture **uniquement** de `CBModTune.exe`, `CBModTune.exe.new`, `CBModTune.exe.old`, `resources.neu`,
  `resources.neu.new` dans le dossier de l'exe. `tokenSecurity: one-time`.
- Mise à jour : lit `http://100.117.232.60:8328/update/manifest.json`, compare à `NL_APPVERSION`, télécharge
  `CBModTune.exe.b64`, vérifie **taille + SHA-256**, écrit `CBModTune.exe.new`, renomme l'exe en cours en `CBModTune.exe.old`
  (Windows permet de renommer un programme qui tourne), met le nouveau à sa place, relance ; `.old` est effacé
  au lancement suivant. Noms acceptés : `CBModTune.exe` et l'ancien `MEM.exe`, qui se renomme seul en `CBModTune.exe`
  au démarrage (`docs/launcher.md` « Renommage en CBModTune »).
- Version = `<package.json version>+<commit court>` (ex. `0.1.0+5a24341`).
- **Jamais testé sur un vrai Windows** (construit et vérifié depuis Linux avec le binaire Linux de la même
  version). Premier lancement réel, WebView2, relance par `cmd.exe` et reprise du port : à vérifier.

### 2.4 Site publié (http://100.117.232.60:8328/, nginx, réseau Tailscale privé)

| Adresse | Contenu |
|---|---|
| `/` | accueil : « Télécharger le launcher » (plus de version navigateur depuis le 18/12/2026) |
| `/download/` | page de présentation et de téléchargement (captures réelles) |
| `/download/` (fichiers) | `CBModTune.exe`, `CBModTune-sources.zip` (code source du commit publié) |
| `/update/` | `manifest.json`, `CBModTune.exe.b64` (+ `MEM.exe.b64`, même fichier), `resources.neu`, `resources.neu.b64` |

Piège connu : nginx a `try_files … /index.html` → une adresse absente renvoie **l'accueil en HTML avec un
code 200**, jamais un 404. Tout client doit traiter « pas du JSON / pas de `version` » comme « vérification
impossible ».

---

## 3. Les choix faits, et pourquoi

Chaque ligne : **décision → raison**. Les décisions marquées (U) viennent de l'utilisateur et ne se
rediscutent pas sans lui ; (T) sont des choix techniques de l'équipe, révisables avec une raison écrite.

### 3.1 Produit et UX

| Décision | Pourquoi |
|---|---|
| (U) Modules d'expérience au lieu d'une liste de mods (spec §1) | Le problème est la **décision**, pas la gestion de fichiers. Les gestionnaires existants listent des fichiers ; CBModTune part de ce que le joueur veut vivre. |
| (U) Thème sombre, plat, sobre ; pas de néon, ni d'image Cyberpunk, ni de cartes ombrées, ni d'icônes décoratives, ni de pastilles (spec §3, §20 pt 7) | L'utilisateur a jugé les premières versions « très IA » (cartes, icônes, tuiles, pastilles). Ce qui compte : lire et décider vite. |
| (U) Couleurs à sens fixe : vert = gain, ambre = réserve, rouge = conflit, gris = inchangé/écarté, **bleu = sélection active**, magenta = seulement le bouton d'action principal ; **toujours un mot avec la couleur** | Accessibilité (daltonisme) et cohérence : une couleur ne doit jamais être la seule information. |
| (U) **Référence unique : le jeu de base (vanilla)**, trait blanc sur chaque barre, texte « Jeu de base : X → avec tes mods : Y » partout (§20 pt 2, 17) | Une seule base de comparaison évite la confusion « par rapport à quoi ? ». L'utilisateur l'a exigé « peu importe où ». |
| (U) Échelle Rien / Basique / Boosté / Max (valeurs 0 à 3) (§20 pt 16) | Les anciens termes (absent / limité / développé / majeur) étaient jugés plats ; même échelle, mots plus parlants. |
| (U) Lisible par un enfant de 8 ans, sans perdre de données (§20 pt 15) | Le public est large ; les termes techniques restent en infobulle et dans les fiches. |
| (U) Un seul bouton « Installer la sélection » ; pas de « Comparer » (§20 pt 3) | Un geste, une action. Les alternatives disent en une ligne ce qu'elles changent. |
| (U) Pas de lignes dépliables : une phrase grise sous chaque barre (§20 pt 4) | Tout se lit sans cliquer. |
| (U) Écran Évolution retiré (§20 pt 5) | Jugé inutile dans le prototype ; le besoin (« ne montrer que les changements utiles ») reste pour plus tard. |
| (U) Note affichée = celle de **la sélection du joueur** ; celle du recommandé seulement si différente (§20 pt 8) | Le joueur veut savoir ce que vaut **son** choix. |
| (U) Apport de chaque mod en points (§20 pt 9) | Rend visible pourquoi un mod est ON ou OFF, sans lire de texte. |
| (U) Presets = **liste de mods permis**, le moteur choisit le combo parfait, le reste est **visible sur OFF avec la raison** (§20 pt 12, 20) | L'utilisateur : « le but c'est pas de tout cocher mais d'avoir le combo parfait ; le user voit et comprend qu'ils sont moins bons car OFF ». Une version qui cochait tout a été rejetée. |
| (U) Presets et modes graphiques choisis par des **« offres »** au même design ; noms distincts (ESSENTIALS/COMPLETE vs Beau/Superbe/Spectaculaire) ; Custom tout à droite (§20 pt 19, 20) | Un seul geste visuel à apprendre ; les noms ne doivent pas se confondre ; « Choisir » visible pour qu'on comprenne qu'il faut cliquer. |
| (U) **Vanilla en premier choix** dans Presets et Graphismes (§20 pt 24) | Pouvoir revenir au jeu de base d'un clic, avant toute formule. |
| (U) Pas de matrice de compatibilité NxN ni de graphe de nœuds (spec §3) | Illisible ; les relations s'écrivent en phrases nommées. |
| (U) Sans spoiler par défaut (spec §3) | Le catalogue ne doit pas gâcher la campagne. |

### 3.2 Données et honnêteté

| Décision | Pourquoi |
|---|---|
| (U) Catalogue **fictif** marqué `fixture: true`, drapeau visible, jamais présenté comme réel (CLAUDE.md, spec §0) | Aucune compatibilité, version ou note n'est prouvée aujourd'hui. Présenter de fausses certitudes détruirait la confiance, qui est le produit. |
| (U) **Pas de scraping Nexus**, pas d'analyse automatisée de leurs données, pas de pipeline LLM sur leurs descriptions sans autorisation écrite (spec §12) | Conditions d'utilisation de Nexus Mods lues le 12/12/2026. L'existence d'une API n'autorise pas tout usage. |
| (T) « Inconnu » est une fourchette, jamais un faux zéro ; aucune note si conflit confirmé ou version non prise en charge (modele-donnees) | Spec §17 : pas de « compatible » automatique, pas de faux zéro. |
| (T) Niveau effectif = **max** des contributions, jamais une addition | Deux mods qui font la même chose n'en font pas deux fois plus ; c'est la base de la détection de redondance. |
| (T) `recommend` : recherche exhaustive (≤ 12 candidats par module), filtre de Pareto, marge ±2 → combo le plus court | Petit catalogue : l'exhaustif est exact et explicable. À revoir au-delà (solveur). |

### 3.3 Architecture

| Décision | Pourquoi |
|---|---|
| (T) **Moteur pur** (`engine.js`), l'UI ne recalcule rien | Spec §13 : la logique doit être testable seule et réutilisable par n'importe quelle interface (web, exe, plus tard un autre jeu). |
| (T) Prototype **web statique sans build** au lieu de Qt/PySide6 prévu par la spec §13 | Itérer vite sur l'UX avec l'utilisateur (20+ décisions d'écran en quelques jours), publier une URL, tester avec Playwright. **Le choix final Qt ou web n'a pas été tranché par l'utilisateur** (spec §18 « stack et licence » ouvert) ; voir §5.1. |
| (T) Exe actuel en **Neutralinojs** | Contraintes du serveur de développement : ~5 Go libres (Electron/Tauri + chaînes de compilation trop lourds), Linux sans Windows ni wine. Neutralino fournit des binaires Windows précompilés (~2,5 Mo), utilise WebView2 déjà présent sur Windows 10/11, et réutilise `site/` sans aucune modification. C'était le plus court chemin vers « un exe qui se met à jour ». |
| (T) Mise à jour maison au lieu de `Neutralino.updater` | Vérifié : le mécanisme officiel passe par `fetch()` depuis `127.0.0.1:<port>` vers un autre domaine sans CORS → échec `NE_UP_CUPDERR`. `Neutralino.net` contourne CORS mais rend du texte → fichier `.b64`. `app.restartProcess()` ne met pas de guillemets au chemin → refusé par `commandAllowList` → relance maison. |
| (T) Empreinte SHA-256 + taille vérifiées avant d'écrire, écriture `.new` puis renommage | Ne jamais laisser un launcher cassé par un téléchargement incomplet. |
| (T) Port libre à chaque lancement + profil recopié dans `Neutralino.storage` | D'abord un port fixe (47328) pour garder `localStorage` (son origine inclut le port). Erreur NE_CL_IVCTOKN sous Windows : Neutralino ouvre le port avec `reuse_addr`, une 2e instance prenait le même port. Port 0 + `persist.js` garde le profil sans ce risque. |
| (T) Version = `package.json` + commit court | Chaque commit publié est une version distincte que le bouton sait détecter, sans gestion manuelle de numéros. |
| (U) **Pas de Vortex** ; installation générique, **aucun code par mod** (§20 pt 21) | L'utilisateur : « on veut que le launcher installe tout parfaitement » et « comment avoir un truc auto et pas un truc ficelé par mod ». Une exception = une règle de données, jamais du code. |
| (U) La mise à jour se fait **dans le launcher** ; la page de téléchargement sert à la première installation (§20 pt 22) | L'utilisateur : « à jour ou non on s'en fout, la maj se fait dans le launcher ». |

---

## 4. Ce que l'exe de bureau doit faire (cahier pour le prochain LLM)

Ordre conseillé = ordre des sections. Chaque étape se termine par des tests et un commit
(« passe manuelle : … »), sans pousser (CLAUDE.md).

### 4.1 Garder l'interface actuelle

- **Réutiliser `site/` tel quel** comme interface (toutes les décisions UX du §3 y sont déjà, avec 12 tests
  d'interface). Ne pas réécrire l'UI dans un autre toolkit sans accord explicite de l'utilisateur.
- Garder le moteur pur. Le côté natif (fichiers, réseau, processus) ne fait **aucun calcul de décision** :
  il exécute un plan produit par le moteur.
- Plus de version navigateur publiée (18/12/2026, « on reste uniquement sur le desktop »). `site/` doit
  toutefois continuer de s'ouvrir sans la partie native (détection `inLauncher()`) : les tests Playwright et les
  captures s'en servent.

### 4.2 Détecter le jeu (lecture seule)

- Emplacements à essayer (**à vérifier sur une vraie machine**) : GOG Galaxy (registre
  `HKLM\SOFTWARE\WOW6432Node\GOG.com\Games\1423049311`, valeur `path`), Steam (app 1091500, bibliothèques
  dans `steamapps/libraryfolders.vdf`), Epic (manifestes dans
  `C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests`), sinon choix du dossier à la main.
- Version du jeu : version de fichier de `bin\x64\Cyberpunk2077.exe`, ramenée à un build du catalogue
  (`game.builds`, aujourd'hui `2.5`, `2.1`). Build inconnu → le dire, ne rien bloquer en silence.
- Inventaire en lecture seule des dossiers de mods connus (voir 4.5) pour signaler les **mods étrangers**
  (installés hors CBModTune). Ne jamais les toucher.
- Verrouiller toute écriture si le jeu tourne (spec §14).

### 4.3 Résolveur de dépendances (générique, piloté par les données)

**Ce qui existe déjà (spec §20 point 26)** : `resolveInstall(idx, profile, ctx)` dans le moteur, testé
(`tests/engine.test.mjs`, `tests/ui/installation.test.mjs`). Il résout les points de choix des mods
(`install.choices`, « un parmi » ou « plusieurs », défaut par règles `gpu` / `lang`, choix de l'utilisateur dans
`profile.installChoices`), les outils requis transitivement par les mods et par les options choisies
(`frameworks[]` dans le jeu, `tools[]` hors du jeu, `requires` entre outils), dans l'ordre d'installation, avec état
`installed` / `to_install` (`profile.installedDeps`) et réserves (outil inconnu, boucle, dépendances non renseignées).
Il produit `items[]` (`{key, kind, label, nexus_id, parent?, files[]}`), la liste que l'exe téléchargera puis
installera, et `byFolder[]`, le récap par dossier. Format complet : `docs/modele-donnees.md`. Reste à faire
ci-dessous : `provides` / `conflicts`, la règle « clé d'API présente », et les vraies données.

Spec §20 point 21 (a). À ajouter au moteur (pur, testé), pas au code natif :

- chaque mod ou outil déclare `provides`, `requires`, `conflicts` ;
- emplacements **« un parmi »** pour les alternatives (exemple réel : le service d'IA d'AI Companions, qui
  propose plusieurs choix de LLM) ; choix par défaut **calculé par règles** (matériel, clé d'API présente…),
  présenté à l'utilisateur comme un point de choix ;
- possibilité d'installer **plusieurs alternatives** quand elles ne s'excluent pas ;
- le résultat est un plan ordonné (frameworks d'abord : CET, RED4ext, redscript, ArchiveXL, TweakXL,
  Codeware **seulement si un mod choisi en a besoin**, spec §14).
- La vraie liste des dépendances d'AI Companions et de ses alternatives n'a **pas encore été fournie** par
  l'utilisateur : modéliser le mécanisme avec des données de démonstration, ne rien inventer comme réel.

### 4.4 Télécharger (seulement par les voies autorisées)

**Fait dans l'exe actuel (18/12/2026, spec §20 point 27)**, détails et raisons dans `docs/launcher.md`
« Téléchargements Nexus » :

- page **Réglages** (compte Nexus : clé personnelle, Vérifier, Premium / gratuit, Se déconnecter) et page
  **Téléchargements** (une ligne par mod et par outil demandé, fichier MAIN le plus récent par défaut, progression,
  Annuler / Réessayer, Tout télécharger, quota) : `site/js/nexus.js`, `site/js/downloads.js` ;
- API officielle v1 avec la clé de l'utilisateur (`users/validate.json`, `files.json`, `download_link.json`),
  en-têtes `Application-Name` / `Application-Version`, quotas `X-RL-*` lus, affichés et respectés, un appel par clic ;
- premium : lien direct de l'API ; gratuit : lien `nxm://` du bouton « Mod Manager Download » **collé** dans CBModTune
  (`key` et `expires` transmis à l'API), rien n'est contourné ;
- dans l'exe, curl.exe de Windows (commande fixe, demande sur l'entrée standard, https seulement) écrit dans
  `<dossier de CBModTune.exe>/downloads/`, jamais dans le jeu ; taille vérifiée (Nexus ne donne pas d'empreinte dans la
  liste des fichiers) ; dans le navigateur, un lien que le navigateur télécharge ;
- fonctions prêtes pour la fenêtre d'installation : `nexusAccount()` → `{ connected, premium, name }` et
  `nexusRequiredMessage()` (erreur rouge « Pas de compte Nexus »). La liste à télécharger est générique
  (`[{ key, label, nexusId, parent? }]`) : elle pourra venir de `resolveInstall(...).items`.

Reste à faire pour le vrai launcher :

- **Coffre de l'OS** pour la clé (spec §14) : aujourd'hui elle est en clair dans le stockage de l'application
  (Neutralino n'a pas d'accès au Gestionnaire d'identifiants de Windows).
- **Gestionnaire du protocole `nxm`** et **instance unique** (un lien cliqué sur Nexus arrive dans la fenêtre
  ouverte) : pas fait avec Neutralino (il faudrait autoriser `reg.exe` et lancer un second CBModTune à chaque clic),
  à faire avec Tauri 2 (§5.1) qui fournit les deux.
- **Diffusion publique** : enregistrer l'application auprès de Nexus (`support@nexusmods.com`, version d'essai,
  nom, description, logo) puis utiliser leur **SSO** au lieu de la clé personnelle (interdite dans une application
  publique d'après la politique d'usage de l'API).
- Vérifier sur un vrai Windows avec un vrai compte (rien n'a pu l'être ici : ni clé, ni Windows) : formes réelles
  des réponses, hôtes du CDN, curl.exe, Annuler.
- Espace disque avant téléchargement.

**Fait ensuite (18/12/2026, spec §20 point 30)** : plusieurs fichiers par mod (parties : principal, optionnels,
correctifs), une case et un état par fichier, MAIN le plus récent coché par défaut, fichiers optionnels pré-cochés
d'après les choix d'installation (`defaultFileChoice`) ; détail des erreurs de curl (code et sortie, sans la clé).

### 4.5 Installer (générique, par type d'élément)

**Fait dans l'exe actuel (18/12/2026, spec §20 point 30)**, détails, droits et limites dans `docs/launcher.md`
« Installation dans le jeu » :

- dossier du jeu dans Réglages (sélecteur, emplacements GOG / Steam / Epic courants, vérification de
  `bin\x64\Cyberpunk2077.exe`, clé `mem.game.v1`) ;
- archives ouvertes par `tar.exe` de Windows (7-Zip en second choix) dans `<CBModTune>/staging/` ; racine du mod détectée
  d'après les dossiers connus (`archive`, `bin`, `r6`, `red4ext`, `engine`, `mods`) ou `.archive` seuls →
  `archive/pc/mod/` ; variantes, FOMOD, formes inconnues et chemins dangereux refusés et dits
  (`site/js/install-core.js`, pur et testé) ;
- un clic sur Installer : téléchargement de ce qui manque, préparation, retrait de ce qui n'est plus choisi, copie,
  sans confirmation (fenêtre seulement s'il y a un problème, §20 point 32) ; ordre outils → mods → parties ; sauvegarde de tout
  fichier remplacé (`<CBModTune>/backups/<date>/`), manifeste écrit avant la copie (`<CBModTune>/installs/`) ; jeu fermé exigé ;
  arrêt et remise en état à la première erreur ;
- récap réel (où a été copié quoi, dépendances présentes ou manquantes en rouge, choix) ; `profile.installed` =
  ce que les manifestes disent ; « Désinstaller » par mod et « Tout annuler » rendent l'état exact d'avant (un
  fichier changé depuis est laissé et signalé ; désinstallation refusée si un mod installé après a remplacé ses
  fichiers).

Reste à faire : FOMOD (aujourd'hui refusé), outils hors du jeu (non installés), empreintes dans le manifeste (taille
et date seulement), vérification des outils déjà présents hors de CBModTune (seuls ceux installés par CBModTune comptent),
Vanilla (§4.6) par les manifestes, essais sur un vrai Windows (tar.exe, tasklist.exe, 7-Zip, sélecteur de dossier,
fichiers en lecture seule ou ouverts) et avec de vraies archives de Nexus.

Ce qui suit est le cahier d'origine.

**Ce qui existe déjà (spec §20 point 26)** : le plan d'installation est complet côté moteur et affiché :
`resolveInstall().items` dit quoi installer et dans quel ordre, chaque élément avec ses `files[]` (`{to, what, place}`,
`place` = `game` ou `outside`) ; un mod sans `install.files` est rangé dans « dossiers détectés à l'installation »
(c'est là que l'exe devra lire la racine de l'archive). Le bouton « Installer (essai) » simule : il note les outils
présents (`installedDeps`) et garde un récap (`profile.lastInstall`, rouvrable depuis Profil). L'exe remplacera cette
simulation par l'écriture réelle (staging, manifeste, journal) et vérifiera la présence réelle des outils au lieu de
les déclarer présents. Les fichiers et dossiers du catalogue de démo sont **inventés** (`install.demo: true`).

Spec §20 point 21 (b) et (c), spec §14 :

- **Types** : archive de mod (racine détectée d'après les dossiers connus du jeu), installateur **FOMOD**
  embarqué (choix lus dans l'archive, présentés à l'utilisateur), **outil externe** hors du jeu
  (téléchargement, vérification de présence, configuration). Une exception = une règle de données.
- Dossiers connus de Cyberpunk (**à vérifier**) : `archive/pc/mod`, `mods/` (REDmod), `bin/x64/plugins`
  (CET), `red4ext/`, `r6/scripts` (redscript), `r6/tweaks` (TweakXL), `engine/config/platform/pc`.
- **Staging** (copie de travail hors du jeu), **manifeste** de chaque fichier géré (chemin, empreinte, mod
  d'origine), **journal**, **rollback** vérifiable. Jamais de suppression de fichier étranger. Refuser les
  chemins d'archive qui sortent du dossier cible (traversée de répertoires). Aucun script téléchargé exécuté
  sans consentement.
- ~~Plan montré avant toute écriture, approbation explicite.~~ Choix de l'utilisateur (18/12/2026, §20 point 32) :
  le bouton Installer, dont le nombre montre l'écart, agit en un clic ; rien n'est écrit avant que tout soit préparé,
  une fenêtre arrête tout s'il y a un problème, le récap et « Tout annuler » rendent tout réversible. Avertir : un rollback de fichiers ne restaure pas une sauvegarde de
  jeu modifiée par un mod.
- ~~Tant que le catalogue est fictif (`fixture: true`), le déploiement reste interdit (spec §17).~~ Levé par
  l'utilisateur le 18/12/2026 (spec §20 point 30) : on copie les **vrais** fichiers des archives téléchargées par
  l'utilisateur, montrés avant toute écriture ; le catalogue fictif ne décide que de la liste des mods, et ses notes
  et compatibilités restent présentées comme non vérifiées.

### 4.6 Vanilla pour de vrai

Constat (§20 pt 24) : décocher « lancer avec les mods » dans GOG Galaxy ou le launcher CD Projekt ne coupe que
**REDmod** (`-modded`). Les archives de `archive/pc/mod`, CET, RED4ext, redscript, TweakXL/ArchiveXL,
ReShade et les réglages modifiés se chargent quand même.

Donc dans l'exe : choisir **Vanilla** = retirer de façon réversible **tous les fichiers gérés par CBModTune** (grâce
au manifeste) puis lancer le jeu ; revenir à un preset = les redéployer. Si des mods étrangers sont présents,
le dire clairement : « Vanilla » n'est alors pas complet. Ne pas tenter de système de fichiers virtuel
(complexe et fragile) sans accord.

### 4.7 Mise à jour de l'exe

À garder : bouton « Mettre à jour » en haut à droite, états « Recherche… / Téléchargement… / Redémarrage… »,
messages simples, réponse non JSON = « Vérification impossible ici », rien n'est écrit si la vérification
échoue, relance automatique.

À améliorer (limites actuelles, `docs/launcher.md`) :

1. **Signature** : aujourd'hui seule l'empreinte est vérifiée, ce qui ne protège pas d'un serveur malveillant.
   Il faut une signature (clé publique dans l'exe, clé privée hors du dépôt).
2. **HTTPS et adresse publique** : `100.117.232.60` est une adresse **Tailscale privée**. Un joueur hors de ce
   réseau ne peut ni télécharger ni mettre à jour. Une diffusion publique demande un hébergement public en HTTPS.
3. Mettre à jour aussi le **binaire** (aujourd'hui seules les ressources sont remplacées).
4. Exe non signé → avertissement SmartScreen ; signature de code Windows à prévoir pour une diffusion large.

### 4.8 Profil et stockage

Aujourd'hui `localStorage` (`mem.profile.v1`). Pour l'exe : un fichier de profil (JSON, puis SQLite si besoin,
spec §13) dans le dossier de données de l'utilisateur, avec migration depuis `localStorage` au premier
lancement. Garder l'export/import JSON. Les ids inconnus sont écartés à l'import (déjà fait par `sanitizeProfile`).

### 4.9 Mode autonome du catalogue (demande de l'utilisateur, **décisions en attente**)

Demande (14/12/2026) : que le launcher **s'adapte seul aux nouveaux mods et aux nouvelles versions du jeu**
(2.5, 2.51, « celle dans 10 ans »), que les mods retenus soient **ceux qui détrônent les autres**, pas une
liste imposée, sans que l'utilisateur ait à entretenir des listes, et que ça marche **même si les sites changent**.

Proposition faite (non validée) :

- **Trois couches qui vieillissent différemment** : le launcher (mis à jour par le bouton), le moteur de
  décision (générique, ne connaît aucun mod d'avance), la **connaissance** (catalogue, mise à jour en continu,
  versionnée à part : `catalog_version` existe déjà).
- Deux modes : **Instantané « 2.5 · 13/12/2026 »** (la liste actuelle, figée, hors ligne) et **Autonome**.
- Boucle : découvrir (API officielles uniquement, jamais de lecture de pages) → classer dans les mécaniques
  existantes avec des niveaux en fourchette → départager (le moteur le fait déjà) → prouver (retours
  d'installation des utilisateurs, s'ils acceptent) → vieillir (un mod non mis à jour perd en confiance).
- Robustesse : adresses des sources dans un fichier téléchargé (pas dans le code), plusieurs sources
  indépendantes, repli sur le dernier catalogue connu. Aucun système ne garantit 10 ans sans personne ; le but
  est de se dégrader proprement au lieu de casser.

**Bloquant :** la spec §12 interdit d'analyser automatiquement les données Nexus par IA sans autorisation.
Quatre décisions attendent l'utilisateur : (1) demander une autorisation écrite à Nexus ou se limiter à
l'usage permis ; (2) retours anonymes des utilisateurs (opt-in) oui/non ; (3) classement des nouveaux mods par
IA en ligne, IA locale, ou sans IA ; (4) collecte sur le serveur (qui publie le catalogue) et/ou dans chaque
launcher. **Ne rien construire de cette partie avant ces réponses.**

---

## 5. Choix de pile pour l'exe de bureau

### 5.1 Recommandation (à faire confirmer par l'utilisateur, spec §18 « stack » est ouvert)

**Garder l'interface web (`site/`) et changer le socle natif pour Tauri 2**, construit sur une machine ou un
runner **Windows**.

Pourquoi :

- même moteur d'affichage que l'exe actuel (WebView2) → `site/` réutilisé sans réécriture, tests Playwright
  conservés ;
- un vrai côté natif (Rust) pour ce que Neutralino fait mal : extraction d'archives, copies en masse,
  manifeste et rollback, registre Windows, coffre de secrets ;
- des briques officielles qui couvrent les besoins listés plus haut : **mise à jour signée** (règle la
  limite n°1 du §4.7), liens profonds `nxm://`, **instance unique**, permissions par périmètre de fichiers ;
- exe léger, sans Chromium embarqué.

Coûts : chaîne Rust à installer, construction Windows à prévoir (le serveur actuel, Linux avec ~5 Go libres,
ne convient pas : c'est la raison du choix de Neutralino au départ).

### 5.2 Essai Tauri 2 de la session locale (18/12/2026) : non fusionné

Une session sur le PC Windows de l'utilisateur a construit un exe Tauri 2 (`src-tauri/`, 5 Mo, 3 commandes, CSP
stricte, 12 tests Rust), à partir de `5a24341`. Il est conservé hors du dépôt (zip
`MEM-apport-session-locale-2026-12-18.zip` remis par l'utilisateur, patchs 0003 à 0010).
**Pas fusionné**, parce que l'utilisateur a ensuite tranché (18/12/2026) : « Mettre à jour, c'est pas par le
dossier puis page GitHub mais du VPS ». Or toute la mise à jour de cet essai passait par GitHub (ouvrir la page des
releases), sa construction n'est possible que sous Windows (pas de publication depuis le VPS), et l'exe Neutralino
publié fait déjà la mise à jour automatique depuis le VPS, avec le canal dev du PC du développeur.
Repris de cette session : correctifs des tests sous Windows (favicon, débordement du nom de carte graphique,
Chrome/Edge trouvés par le banc), test des fins de ligne, `.gitattributes`, et `Reinitialiser-MEM.cmd` (aujourd'hui `Reinitialiser-CBModTune.bat`) adapté à
Neutralino. Si l'on passe un jour à Tauri, repartir de cet essai, mais avec la mise à jour depuis le VPS.

### 5.2 Alternatives écartées ou possibles

| Option | Verdict | Raison |
|---|---|---|
| Rester sur Neutralino + extension native (processus séparé en Go/Rust/Python) | possible | Moins de changements, mais deux processus, mise à jour maison sans signature, pas d'instance unique ni de `nxm://` prêts à l'emploi. |
| Electron | écarté | ~150 Mo et plus par version, Chromium embarqué ; aucun besoin qui le justifie. |
| Qt / PySide6 (spec §13 d'origine) | à éviter sauf demande | Obligerait à refaire toute l'UI validée (24 décisions du §20) et ses tests ; obligations de licence Qt à vérifier. |
| Vortex / gestionnaire tiers | **interdit** | Décision de l'utilisateur (§20 pt 21). |

---

## 6. Contrats à ne pas casser

- **Moteur** (`site/engine/engine.js`) : `indexCatalog`, `validateCatalog`, `effectiveLevels`, `evaluate`,
  `recommend`, `moduleScore`, `modContribution`, `compare`, `preparePlan`, `resolveInstall` (voir `docs/modele-donnees.md` ;
  les champs de `resolveInstall().items` sont le contrat du futur gestionnaire de téléchargements).
  `preparePlan` reste en lecture seule ; un futur `executePlan` vit côté natif et ne fait qu'exécuter.
- **Catalogue** : format de `docs/modele-donnees.md` ; tout ajout (`provides`, `requires`, `conflicts`,
  règles d'installation) est documenté là et validé par `validateCatalog`.
- **Profil** : `schema: 1` ; changer de schéma = migration + relecture des anciens profils sans erreur.
- **Mise à jour** : `manifest.json` garde `version` au premier niveau (lu aussi par `/download/`) ;
  manifeste publié en dernier ; tous les fichiers de `/update/` viennent de la même construction.
- **Sélecteurs d'interface** testés : `data-tab`, `data-nav-domain`, `data-preset`, `data-mode`,
  `data-toggle`, `.mrow`, `.pmod`, `data-plan`, `data-commit-profile`, `data-ichoice-mod` / `data-ichoice-id`,
  `data-open-last-install` (voir `tests/ui/`).

## 7. Règles de travail du dépôt (rappel)

- Lire `CLAUDE.md` et `.claude/rules/` s'ils existent.
- `npm test` passe avant chaque commit ; `npm run test:all` avant de publier.
- **Chaque passe se termine par un commit** dont le message dit le type (« passe manuelle : … » ou
  « passe auto : … »). **Ne jamais pousser** sans demande explicite.
- Rien n'écrit dans le jeu tant que l'utilisateur ne l'a pas décidé et que le catalogue est fictif.
- Publier avec `bash scripts/publish.sh` depuis le dépôt principal ; refaire les captures
  (`npm run screens`) quand l'interface change.
- Écrire pour un enfant de 8 ans : phrases courtes, pas de jargon à l'écran, pas de tirets cadratins.

## 8. Questions encore ouvertes (à poser à l'utilisateur, pas à deviner)

1. Pile de l'exe : Tauri 2 recommandé (§5) et essayé (§5.2), mais la mise à jour doit venir du VPS ; on reste en
   Neutralino tant que la construction Windows de Tauri n'est pas possible depuis le VPS.
2. Les 4 décisions du mode autonome (§4.9).
3. Liste réelle des dépendances d'AI Companions et de ses alternatives (voix Omni Voices / Pocket, packs de langue,
   service d'IA) : le mécanisme existe (spec §20 point 26), les données de démo sont inventées.
4. Rôle de NightCoop et SPARKY Protocol ; conflit réel de Street Life ; identifiants Nexus des 9 mods
   ajoutés le 13/12/2026 (spec §20 « Non fait »).
5. Diffusion : rester sur Tailscale (usage privé) ou hébergement public HTTPS (§4.7).
6. Signature de code Windows (SmartScreen) : oui/non, et qui détient la clé.
