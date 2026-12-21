# Launcher Windows (Neutralinojs) — CBModTune

CBModTune s'appelait MEM (Mod Experience Manager) jusqu'au 18/12/2026 : voir « Renommage en CBModTune » pour ce qui
garde l'ancien nom et la migration de `MEM.exe`.

Le prototype de `site/` est aussi livré en application Windows : une fenêtre native (WebView2) qui affiche
exactement les mêmes fichiers, avec un bouton **Mettre à jour** en haut à droite.
Depuis le 18/12/2026 (spec §20 point 30), le launcher **installe pour de vrai** les mods téléchargés dans le dossier
du jeu choisi, avec des garde-fous (sauvegarde, manifeste, désinstallation exacte) : voir « Installation dans le jeu ».
Le prototype web, lui, n'installe rien.

Outil : [Neutralinojs](https://neutralino.js.org/) 6.11.0 (binaire ~2,5 Mo, pas de Chromium embarqué),
CLI `@neutralinojs/neu` 11.8.0 via `npx`. Pas de compilation ni de wine : les binaires officiels sont
téléchargés précompilés.

## Construire

```sh
bash scripts/build-launcher.sh
```

Prérequis : node ≥ 18 (npx), git, accès réseau la première fois (CLI et binaires Neutralino).
Le script est idempotent : il repart de zéro à chaque fois, sauf `bin/` (binaires téléchargés une fois par version).

Étapes :

1. `bin/` : binaires Neutralino de la version `cli.binaryVersion` (`neu update` si absents ; non commités).
2. `build/launcher/` : copie de `site/` + `version.json` + `neutralino.config.json` portant la version.
   `site/` n'est jamais modifié.
3. `neu build` dans cette copie (ressources seules), puis `neu build --embed-resources` (exe autonome), sorties dans
   `dist/launcher/` :

| Fichier | Rôle |
|---|---|
| `CBModTune.exe` | **l'application en un seul fichier** (ressources intégrées) : on la télécharge et on double-clique |
| `CBModTune.exe.b64` | le même en base64 : c'est ce que télécharge le bouton Mettre à jour (adresse donnée par le manifeste) |
| `MEM.exe.b64` | copie identique sous l'ancien nom (adresse connue des anciens clients ; le manifeste pointe vers `CBModTune.exe.b64`) |
| `resources.neu` | les ressources seules (format asar : `site/` + config), pour les anciennes installations en zip |
| `resources.neu.b64` | les mêmes en base64 (téléchargées par ces anciennes installations) |
| `manifest.json` | manifeste de mise à jour |

Pourquoi un exe unique : l'utilisateur veut télécharger un fichier et le lancer, sans dézipper (§20 point 25).

**Version** : `<version de package.json>+<git rev-parse --short HEAD>` (ex. `0.1.0+f06c851`). Elle est inscrite
dans la configuration Neutralino (`NL_APPVERSION`) et dans `version.json` à la racine des ressources.
Le script prévient si `site/` a des modifications non commitées (la version ne décrirait pas ce qui est construit).

`manifest.json` :

```json
{
  "applicationId": "mem.cyberlauncher1.launcher",
  "version": "0.1.0+f06c851",
  "resourcesURL": "http://100.117.232.60:8328/update/resources.neu",
  "data": {
    "sha256": "<empreinte SHA-256 de resources.neu>",
    "size": 605255,
    "resourcesBase64URL": "http://100.117.232.60:8328/update/resources.neu.b64",
    "exe": { "name": "CBModTune.exe", "sha256": "<empreinte de CBModTune.exe>", "size": 3104768,
             "base64URL": "http://100.117.232.60:8328/update/CBModTune.exe.b64" },
    "download": "CBModTune.exe"
  }
}
```

Le champ `version` reste au premier niveau (lu aussi par la page de téléchargement).

## Publication attendue

| Adresse | Fichier |
|---|---|
| `/download/CBModTune.exe` | l'exe autonome |
| `/download/CBModTune-sources.zip` | le code source du commit publié (fait par `build-web.sh`) |
| `/update/CBModTune.exe.b64` | `dist/launcher/CBModTune.exe.b64` (**indispensable** : adresse du manifeste) |
| `/update/MEM.exe.b64` | `dist/launcher/MEM.exe.b64`, même fichier sous l'ancien nom |
| `/update/manifest.json` | `dist/launcher/manifest.json` |
| `/update/resources.neu` | `dist/launcher/resources.neu` |
| `/update/resources.neu.b64` | `dist/launcher/resources.neu.b64` (anciennes installations en zip) |

Les fichiers de mise à jour viennent **de la même construction** (l'empreinte du manifeste doit
correspondre). Le manifeste est publié en dernier.

## Utiliser sous Windows

- Windows 10 ou 11, x64. Le launcher utilise **WebView2** (Edge), présent sur Windows 11 et sur Windows 10 à jour ;
  sinon installer « WebView2 Runtime Evergreen » de Microsoft.
- Télécharger `CBModTune.exe`, le ranger dans un dossier où l'utilisateur peut écrire (par ex. `Documents\CBModTune`, pas
  `C:\Program Files`), double-cliquer. La mise à jour installe toujours sous `CBModTune.exe` (elle accepte aussi un
  exe lancé sous l'ancien nom `MEM.exe` ou en « … (1).exe », qui est alors remplacé).
- Premier lancement (exe non signé), expliqué sur la page de téléchargement : le navigateur peut dire que le fichier
  n'est pas souvent téléchargé → « Conserver » ; SmartScreen « Windows a protégé votre ordinateur » →
  « Informations complémentaires » → « Exécuter quand même » ; si rien ne s'ouvre : Propriétés → « Débloquer ».
- Fenêtre 1440×900, redimensionnable (minimum 900×600), taille et position mémorisées.
- La sauvegarde (profil, dossier du jeu, clé Nexus) est dans `%APPDATA%\mem.cyberlauncher1.launcher\.storage\` ;
  Profil → ligne « Sauvegarde » donne le chemin exact, « Tout réinitialiser » repart de zéro (« Remise à zéro »).
- Les liens externes (page Nexus) s'ouvrent dans le navigateur par défaut.

## Le bouton « Mettre à jour »

Code : `site/js/updater.js` (importé par `main.js`). Le bouton est dans la barre du haut ; la version actuelle
est en texte faible à côté et dans l'infobulle.

### Dans le launcher

Deux cas, selon `NL_RESMODE` :

- **`embedded`** (`CBModTune.exe` autonome, cas normal) : Neutralino lit **uniquement** les ressources intégrées à l'exe
  (vérifié dans `resources.cpp` de la 6.11 : le mode intégré passe avant `resources.neu`), donc on remplace l'exe
  entier. Après la vérification (étapes 1 à 3 ci-dessous, sur `data.exe` et `CBModTune.exe.b64`) : écriture de
  `CBModTune.exe.new`, l'exe en cours est renommé `<son nom>.old` (Windows permet de renommer un programme qui tourne,
  pas de l'écraser), `CBModTune.exe.new` devient `CBModTune.exe`, relance de `CBModTune.exe`. Si la mise en place
  échoue, tout est remis comme avant. Les `.old` (des deux noms) sont effacés au lancement suivant. Noms acceptés pour
  l'exe lancé : `CBModTune.exe`, `MEM.exe` et leurs copies « (1) » d'un navigateur ; sinon le bouton demande de le
  renommer en `CBModTune.exe`. Lancé sous un autre nom que `CBModTune.exe`, un `CBModTune.exe` déjà présent (qui ne
  tourne pas) est mis de côté en `.old` lui aussi.
- **`bundle`** (anciennes installations en zip, `MEM.exe` + `resources.neu`) : remplacement de `resources.neu`,
  décrit ci-dessous. Après cette mise à jour, elles ont le nouveau code et continuent de la même façon.

L'application est reconnue à son user agent (`modes.window.extendUserAgentWith` = `MEM-launcher/neutralino`) ;
alors seulement `js/neutralino.js` est chargé (le serveur Neutralino le préfixe des variables `NL_*`).

1. **Recherche…** : lit `http://100.117.232.60:8328/update/manifest.json` par `Neutralino.net.get` (requête
   native). Réponse absente, non JSON (le serveur renvoie sa page d'accueil en 200 pour une adresse inconnue),
   sans `version`, ou d'une autre application → « Vérification impossible ici. » ; pas de réseau → message clair.
2. Même version que `NL_APPVERSION` → « Déjà à jour (version …). »
3. **Téléchargement…** : `resources.neu.b64` par `Neutralino.net.get`, décodé ; taille et **SHA-256** comparées
   au manifeste. Différence, ou manifeste sans empreinte → rien n'est écrit.
4. Écriture de `resources.neu.new` à côté de l'exe, puis renommage en `resources.neu`.
5. **Redémarrage…** : relance de l'exe avec les mêmes arguments, puis fermeture.

Pourquoi pas `Neutralino.updater.checkForUpdates()` / `install()` (mécanisme officiel) : dans la version 6.11 ils
sont écrits en JavaScript avec `fetch()`. La page du launcher est servie par `http://127.0.0.1:47328`, le serveur
de mise à jour est une autre origine et n'envoie pas d'en-tête CORS : `fetch()` échoue (`NE_UP_CUPDERR`,
vérifié). `Neutralino.net` passe par le binaire, sans CORS, mais renvoie le corps en texte : un fichier binaire
y serait abîmé, d'où `resources.neu.b64`. Si un jour le serveur envoie `Access-Control-Allow-Origin` sur
`/update/`, le launcher sait aussi télécharger `resources.neu` directement (utilisé quand le manifeste n'a pas
`resourcesBase64URL`). Et `Neutralino.app.restartProcess()` passe le chemin Windows de l'exe sans guillemets :
avec `commandAllowList`, il serait refusé ; d'où la relance maison, chaque argument entre guillemets.

### Dans le navigateur (prototype web)

Pas de client Neutralino. Le bouton lit `../update/manifest.json` et `version.json` du site (sans cache) :
même version → « Déjà à jour » ; version différente → rafraîchit le cache des fichiers puis recharge la page
(`?v=<version>`) ; déjà rechargé pour cette version et toujours en retard → « pas encore en ligne » ;
fichiers absents ou non JSON (tests locaux qui servent `site/`) → « Vérification impossible ici. », sans erreur JS.

## Téléchargements Nexus (compte personnel)

Code : `site/js/nexus.js` (compte, appels à l'API, fonctions pures), `site/js/downloads.js` (gestionnaire par mod),
`site/css/downloads.css`, logique pure de l'onglet dans `site/js/dl-core.js`. Deux pages, liens en bas de la barre
latérale : **Réglages** (compte Nexus) et **Téléchargements** (l'ensemble choisi, groupé par preset, mode graphique et
outils, voir « L'onglet par loadout » ci-dessous). Télécharger n'écrit rien dans le jeu : c'est
le bouton « Installer » de la barre d'action qui copie (sections « Installation dans le jeu » et « Le bouton Installer et le bouton Jouer »).

### Règles suivies (documentation Nexus lue le 18/12/2026)

Sources : API v1 (`https://app.swaggerhub.com/apis-docs/NexusMods/nexus-mods_public_api_params_in_form_data/1.0`),
client officiel `https://github.com/Nexus-Mods/node-nexus-api`, politique d'usage de l'API
(`https://help.nexusmods.com/article/114-api-acceptable-use-policy`).

- **Seulement l'API officielle** `https://api.nexusmods.com/v1`, avec la clé personnelle de l'utilisateur (en-tête
  `apikey`). Aucune page du site n'est lue, aucun scraping (spec §12).
- **Identification** : `Application-Name: CBModTune` et `Application-Version: x.y.z` (version de `package.json`) à chaque
  appel, comme la politique l'exige ; dans l'exe aussi `User-Agent: CBModTune/x.y.z (Windows; Neutralino 6.11.0)`
  (un navigateur interdit de changer le User-Agent).
- **Chaque appel part d'un clic** (Vérifier, Fichiers, Tout télécharger, Reprendre, Réessayer, Utiliser ce lien,
  Installer) :
  la politique interdit d'utiliser la clé sans action de l'utilisateur. Aucun appel au démarrage ; une seule
  demande à la fois (file d'attente).
- **Quotas** : 2 500 demandes par 24 h, puis 100 par heure ; Nexus les renvoie dans les en-têtes `X-RL-Daily-*` et
  `X-RL-Hourly-*`. CBModTune les lit après chaque réponse, les affiche (« 2 488 sur 2 500 aujourd'hui, 96 sur 100 cette
  heure ») et ne demande plus rien quand les deux sont épuisés, jusqu'à la remise à zéro. Une réponse 429 arrête la file.
  `users/validate.json` ne compte pas dans le quota horaire (documentation).
- **Compte gratuit** : `download_link.json` exige `key` et `expires`, qui viennent **uniquement** d'un lien `nxm://`
  donné par le bouton « Mod Manager Download » du site (Nexus : « cela garantit que les membres non premium passent
  par le site »). CBModTune ne les fabrique pas et ne contourne rien : il l'explique et demande de coller le lien.
- **Diffusion publique** : la clé personnelle n'est tolérée que pour un usage personnel ou des essais. Avant de donner
  CBModTune à d'autres joueurs : écrire à `support@nexusmods.com` avec une version d'essai (et de préférence le code
  source), fournir nom, description et logo ; Nexus enregistre l'application et donne un « slug » pour son
  **SSO** (connexion sans copier de clé). Une clé personnelle dans une application publique est interdite.
  Aujourd'hui CBModTune est un outil personnel : chacun utilise sa propre clé.

### Ce qui se passe

| Appel (GET) | Quand | Usage |
|---|---|---|
| `/v1/users/validate.json` | « Vérifier » dans Réglages | nom, `is_premium` |
| `/v1/games/cyberpunk2077/mods/{mod}/files.json` | « Fichiers » (fenêtre des fichiers), premier « Tout télécharger », ou Installer (élément à installer dont la liste n'est pas lue ou a plus d'un jour, avant l'étape options) | liste des fichiers |
| `/v1/games/cyberpunk2077/mods/{mod}/files/{fichier}/download_link.json` | « Tout télécharger » / « Reprendre » / Installer (premium) ou lien nxm collé (gratuit, avec `key` et `expires`) | lien du CDN |

- **Liste** : la liste générique `[{ key, label, nexusId|null, parent?, hints? }]` vient du plan d'installation
  (`resolveInstall().items` : les outils dans l'ordre, puis les mods). Sans identifiant Nexus : « Sans lien Nexus ».
- **Parties de mods (plusieurs fichiers par mod)** : « Fichiers » ouvre la fenêtre des fichiers du mod (la première
  fois, la liste est lue chez Nexus ; seul endroit où l'on voit et coche ses fichiers, point 38) ; elle liste les **vrais** fichiers du mod donnés par `files.json` (principal, optionnels, divers, mises à jour),
  avec une case chacun. Coché par défaut : le dernier fichier `MAIN` mis en ligne, plus les fichiers non principaux
  dont le nom contient un choix d'installation de l'utilisateur (`hints`, par ex. « Pocket », « Omni Voices »,
  « Français » ; accents et casse ignorés, 3 lettres au moins ; `defaultFileChoice` dans `nexus.js`). Rien n'est
  inventé : seuls les identifiants renvoyés par l'API sont utilisés. Anciennes versions, fichiers supprimés et
  archivés cachés. Chaque fichier coché est téléchargé avec **son propre état** (file, lien, %, terminé, erreur) ;
  l'état de la ligne résume ceux des fichiers cochés. Les cases sont gardées (`mem.downloads.v2`, qui reprend
  `mem.downloads.v1`).
- **Premium** : « Tout télécharger » met tout l'ensemble en file → un lien par fichier coché, donné par l'API →
  téléchargement ; un fichier déjà téléchargé n'est pas repris. Plus de bouton par ligne (Télécharger, Annuler,
  Télécharger à nouveau) : seul « Réessayer » reste sur une ligne en erreur.
- **Gratuit** : « Ouvrir sur Nexus » ouvre la page des fichiers du mod dans le navigateur ; l'utilisateur clique
  « Mod Manager Download » (une fois par fichier voulu), copie le lien `nxm://…` et le colle **sur la ligne du mod** (champ
  qui apparaît quand la ligne dit « Compte gratuit : à ouvrir sur Nexus »), ou dans le champ « Lien nxm:// » en haut
  (n'importe quel mod, hors de la liste compris ; étapes en info-bulle). CBModTune vérifie le lien (jeu, mod, fichier, clé, expiration), coche ce fichier sur la ligne du mod (ou
  ajoute une ligne « Mod Nexus n°… »), puis demande le lien de téléchargement avec `key` et `expires`. La vitesse reste celle que Nexus donne aux comptes gratuits.
- **Lien accepté** : `https` et hôte `*.nexus-cdn.com` ou `*.nexusmods.com` seulement ; sinon rien n'est téléchargé.
- **Fichier déjà là (18/12/2026, spec §20 point 38)** : avant de demander un lien, CBModTune regarde dans
  `<dossier de CBModTune>/downloads/` s'il y a déjà un fichier au nom qu'il lui donnerait (nom Nexus nettoyé par
  `sanitizeFileName`, ou la forme préfixée `<mod>-<fichier> nom`) et à la **taille annoncée par Nexus** (`sizeMatches`) :
  il l'adopte (« téléchargé ») sans réseau. Sans taille annoncée par Nexus, rien n'est adopté (rien à vérifier).
  « Télécharger à nouveau » et un lien nxm collé passent outre. Logique pure : `localNames`, `canAdopt`
  (`site/js/options-core.js`).
- **« J'ai déjà ce fichier »** (fenêtre des fichiers et étape options, application seulement) : l'utilisateur choisit
  l'archive sur son PC (`os.showOpenDialog`) ; si sa taille n'est pas celle annoncée par Nexus, CBModTune le dit
  (« Ce n'est pas le bon fichier : il fait …, Nexus annonce … ») et refuse ; sinon il la **copie** dans `downloads/`
  sous le nom qu'il lui donne (l'original reste où il est ; aucune écriture hors de `downloads/`), la note téléchargée
  et la coche. Fonction testable sans la fenêtre native : `importOwnFile(clé, fichier, chemin)` (`downloads.js`).
- **Fenêtre des fichiers** (« Voir les fichiers » sur la ligne d'un mod) : les choix du mod (voix, langues…, avec le
  conseil et sa raison courte), ses fichiers Nexus cochables avec leur état — « Déjà dans le jeu » (manifestes de
  CBModTune), « Déjà téléchargé », « À télécharger (taille) » —, « J'ai déjà ce fichier » et, pour le mod, « Je l'ai déjà
  installé moi-même » (absent si CBModTune l'a installé). La liste est lue si besoin, les fichiers déjà là adoptés.
- **« Je l'ai déjà installé moi-même »** : l'élément devient « Installé par toi » : ni téléchargé (ni par Installer, ni
  par « Tout télécharger »), ni installé, ni compté dans « Installer (N) », et CBModTune ne retire rien de lui
  (`self` dans `pendingChanges` / `syncPlan`, `sync-core.js`). Ses outils manquants ne sont pas signalés comme tels
  quand c'est un outil. Réversible (« Le confier à CBModTune »). Gardé dans `mem.selfinstalled.v1`. CBModTune ne
  vérifie pas ce qu'il y a dans le jeu : c'est la parole de l'utilisateur.

### Dans l'exe : curl

`Neutralino.net` rend du texte (un binaire serait abîmé) et `fetch()` est bloqué par CORS : CBModTune lance donc
**curl.exe**, livré avec Windows 10 (1803 et plus récents) et 11.

- Commande **toujours identique** : `"C:\Windows\System32\curl.exe" --config -`. L'adresse et le fichier de
  destination passent sur **l'entrée standard** (format de configuration de curl, guillemets et `\` échappés, retours
  à la ligne refusés). Raison : sous Windows, Neutralino lance `cmd.exe /c "…"`, qui interpréterait les `%` et `&`
  des adresses du CDN ; rien de variable ne passe donc par la ligne de commande.
- Options : `proto =https` et `proto-redir =https` (pas de http, même après redirection), `fail`, `max-redirs 5`,
  `max-filesize` (taille annoncée + 1 Mo), délais, `create-dirs`, `progress-bar` (lue pour la progression),
  `write-out` (code HTTP et octets reçus).
- Fichiers : `<dossier de CBModTune.exe>/downloads/<nom nettoyé>.part`, renommé à la fin. Nom nettoyé : pas de chemin,
  lettres, chiffres, espace, `. _ - ( ) +` seulement, pas de nom réservé Windows, 120 caractères au plus ; préfixé
  `<mod>-<fichier> ` si un autre téléchargement porte déjà ce nom.
- Erreur : la phrase simple est suivie d'un **détail** (code de sortie de curl et dernière ligne utile de sa sortie
  d'erreur, `processDetail`), pour comprendre un échec sous Windows. La clé n'y est jamais (elle n'est pas donnée à
  curl) et toute suite `key=` / `expires=` / `md5=` d'une adresse est masquée.
- Vérification : code HTTP 2xx et **taille** égale à celle annoncée par Nexus (`size_in_bytes` exacte si fournie,
  sinon `size_kb` à 1 Ko près). La liste des fichiers ne donne pas d'empreinte : pas de vérification d'empreinte.
  Taille différente, erreur, ou « Arrêter » : le `.part` est effacé ; « Pause » le garde.
- « Pause » et « Arrêter » arrêtent le processus (`os.updateSpawnedProcess(id, 'exit')` ; sous Windows, Neutralino
  termine aussi les processus enfants de `cmd.exe`, d'après le code de tiny-process-library de la 6.11).
- **Reprise** (`continue-at = "-"`, ajouté par `buildCurlConfig({ resume: true })`) : curl repart de la taille du
  `.part`. Seulement si la taille attendue est connue et que le morceau est plus petit (`resumePlan`) ; sinon le
  morceau est effacé et le fichier recommence. Si le serveur ne sait pas reprendre (curl 33 ou 36, HTTP 416 ;
  `resumeFailed`), le morceau est effacé et le fichier recommence aussitôt, une fois. La taille vérifiée à la fin est
  celle du fichier entier (morceau + suite). Le lien du CDN est redemandé à l'API à chaque départ (les liens
  expirent) : c'est le même fichier Nexus (même `file_id`), donc la suite colle.
- Les téléchargements terminés sont notés dans `mem.downloads.v2` (localStorage) et réaffichés « Prêt » ; un fichier
  en pause n'y est jamais noté.

**Droits natifs ajoutés** (`neutralino.config.json`), et pourquoi :

| Droit | Pourquoi |
|---|---|
| `os.spawnProcess` | lancer curl et suivre sa sortie (progression, fin) |
| `os.updateSpawnedProcess` | envoyer la demande sur l'entrée standard de curl, l'arrêter (« Pause », « Arrêter ») |
| `commandAllowList` : `C:\Windows\System32\curl.exe` | seul ce programme, à ce chemin exact, en plus de `*CBModTune.exe` |
| (écriture dans `${NL_PATH}/downloads`) | renommer `.part` en fichier final, effacer un `.part` ; depuis l'installation réelle, plus de `filesystemScopes` (voir « Installation dans le jeu ») |

`net.request` (déjà présent pour la mise à jour) sert aux appels à l'API : requête native, en-têtes de quota lisibles.

### L'onglet par loadout, Pause / Reprendre / Arrêter (18/12/2026, spec §20 point 39)

Demande de l'utilisateur : « pouvoir stop / pause les téléchargements, pas pouvoir retirer mods par mods car auto, et
présenter pas en liste normale de DL comme n'importe quel manager mais montrer sous la forme de presets/graphismes
choisis qui se complètent ».

- **Groupes** (`groupItems`, `site/js/dl-core.js`) : **Preset** + son nom (ESSENTIALS, COMPLETE, Custom) et ses mods,
  **Graphismes** + le mode (Beau, Superbe, Spectaculaire, Perso) et ses mods, **Outils nécessaires** (« pour N mods »,
  liste en info-bulle), puis **Ajoutés par lien nxm://** s'il y en a. Groupe vide : absent. Les groupes viennent de
  `downloadItems()` (`site/js/main.js`) : chaque élément porte `group` (`preset` | `graphics` | `tools`) et `groupName`
  (nom du preset ou du mode, lu à chaque appel, donc dans la langue choisie) ; un mod est « graphics » s'il est dans
  le module Graphismes. `initDownloads({ groupLinks })` donne la cible du lien « Changer » de chaque groupe
  (Presets ; module Graphismes).
- **Avancement d'un groupe** (`groupProgress`) : « N / M prêts » et une barre (moyenne des éléments : prêt = 100 %,
  sinon l'avancement de ses fichiers cochés) ; vert avec « ✓ » quand tout est prêt. Un élément sans lien Nexus est
  montré (« Sans lien Nexus ») mais ne compte pas : il ne pourrait jamais être prêt.
- **Ligne compacte** : nom, n° Nexus, état en un mot (Prêt ou Installé par toi, vert ; N % ou En pause N % gris avec
  une barre ; À télécharger ; Dans la file ; Compte gratuit : à ouvrir sur Nexus, ambre ; Erreur, rouge, avec la
  phrase ; Arrêté ; Lien prêt avec « Télécharger le fichier » dans le navigateur), « Fichiers » (ouvre la fenêtre des
  fichiers du mod, `showFiles`, la seule où l'on voit et coche ses fichiers) ; « Réessayer » en erreur, « Ouvrir sur
  Nexus » pour un compte gratuit. **Aucun bouton qui retire ou annule un seul mod** : la liste suit les choix, on la
  change dans Presets / Graphismes. Les choix d'un mod (voix, langues…) tiennent en une ligne sous son nom (« Voix :
  Pocket · Packs de langue : English », `choicesSummary` de `main.js`) ; un clic ouvre la même fenêtre, où ils se
  changent (sans compte Nexus aussi : elle s'ouvre alors sans lire la liste). Ils sont aussi demandés dans l'étape
  options d'Installer (point 38).
- **« Installé par toi »** (`self`, point 38) : ligne verte, comptée prête dans son groupe, jamais en file ni en pause,
  sans autre bouton que « Fichiers » (la fenêtre permet de le confier de nouveau à CBModTune).
- **Un seul contrôle, en haut** (`controls`) : au repos « Tout télécharger » ; en cours « Pause » + « Arrêter » ; en
  pause « En pause », « Reprendre » + « Arrêter ». Le même contrôle (sans « Tout télécharger ») apparaît dans la
  fenêtre d'Installer pendant l'étape de téléchargement : `ensureDownloads` le pose sous la ligne de progression
  (`[data-inst-progress]`), sans toucher `install.js`.
  - **Pause** : plus rien ne part ; la file est gardée ; le processus curl en cours est arrêté et son `.part`
    gardé ; le fichier reprend sa place en tête de file. Une demande à l'API déjà partie finit, puis la file
    s'arrête. La pause est gardée entre deux lancements (`mem.downloads.pause.v1` : `{ paused, keys }`, les lignes qui
    attendaient) ; après un redémarrage, ces lignes disent « En pause » et « Reprendre » les remet en file.
  - **Reprendre** : la file repart, le fichier interrompu reprend son `.part` (voir « Reprise » plus haut).
  - **Arrêter** : la file est vidée, le téléchargement en cours arrêté, les `.part` effacés (aussi ceux d'une pause
    gardée) ; les lignes redeviennent « À télécharger » ; les fichiers finis restent.
  - Un lien nxm collé ou « Réessayer » pendant une pause attend « Reprendre » (en pause, rien ne part).
- **Installer pendant une pause** : choix fait, Installer **reprend** les téléchargements (cliquer Installer, c'est
  demander les fichiers) ; `downloadsBusy()` est faux en pause, donc Installer ne dit plus « un téléchargement est en
  cours ». Pause depuis la fenêtre d'Installer : l'installation attend (« Reprendre » dans la fenêtre ou dans
  l'onglet) ; « Arrêter » la laisse continuer avec ce qui est prêt, les autres fichiers passent dans la fenêtre des
  problèmes (« pas téléchargé »). Fermer la fenêtre pendant une pause laisse l'installation en attente (barre
  « Installation… ») jusqu'à Reprendre ou Arrêter dans Téléchargements.
- **Barre d'action** : le nombre N compare les choix et le jeu (`pendingChanges`), il ne dépend pas des
  téléchargements ; Installer ne copie que les fichiers notés dans `mem.downloads.v2`, où un fichier en pause n'est
  jamais : un fichier en pause n'est donc jamais pris pour prêt.

Essais : `tests/dl-loadout.test.mjs` (groupes, avancement, contrôle, reprise, pause gardée, `rowStatus` en pause,
`continue-at`) ; `tests/ui/telechargements.test.mjs` (groupes, nom du preset et du mode, changer de preset ou de mode
change les groupes, aucun bouton par mod, Pause / Reprendre avec la file gardée et un rechargement, Arrêter, en
anglais, 390 px). Bout en bout (18/12/2026), binaire Linux de la version d'essai lancé sous `CBModTune.exe` en mode
cloud, faux Nexus qui sert lentement deux archives de 4 Mo (l'une accepte `Range`, l'autre l'ignore) : Pause → curl
arrêté, `.part` gardé et figé, rien dans `mem.downloads.v2`, compte de la barre inchangé ; Reprendre → `Range:
bytes=<taille du .part>-`, fichier identique octet par octet ; Arrêter → curl arrêté, `.part` effacé, ligne « À
télécharger », fichiers finis gardés ; pause gardée après un redémarrage ; Installer pendant la pause → reprend, Pause
/ Arrêter dans sa fenêtre, Pause puis Reprendre depuis la fenêtre ; serveur sans reprise → fichier recommencé,
identique ; installation menée jusqu'au récap. Non vérifié sous Windows (arrêt de curl à travers `cmd.exe`, reprise
sur le vrai CDN de Nexus).

### Dans le navigateur (prototype web)

Vérifié le 18/12/2026 (`curl -I` avec un en-tête `Origin`, sans clé) : l'API répond `Access-Control-Allow-Origin: *`
et accepte en pré-vérification `apikey`, `application-name`, `application-version`. Le compte et la liste des
fichiers marchent donc aussi dans le navigateur. Mais `Access-Control-Expose-Headers` est vide : les quotas ne sont
pas lisibles (la page le dit). Le téléchargement devient un lien « Télécharger le fichier » que le navigateur
enregistre dans son dossier habituel ; le suivi ligne par ligne est dans l'application.

### La clé d'API

- Gardée dans `localStorage` sous `mem.nexus.v1` (clé, nom, premium, date de vérification). Dans l'exe, ce stockage
  est recopié par `site/js/persist.js` dans le stockage Neutralino, dans AppData
  (`%APPDATA%\mem.cyberlauncher1.launcher\.storage\`, voir « Remise à zéro ») : **en clair**. Dans le navigateur : le profil du navigateur, en clair aussi.
- Jamais dans le profil (ni dans son export JSON), jamais dans l'historique, jamais dans le dépôt ; envoyée seulement
  dans l'en-tête `apikey` à `api.nexusmods.com` (jamais à curl ni au CDN, dont les liens sont déjà signés). Seule la
  fin (4 caractères) est affichée. « Se déconnecter » l'efface ; une clé refusée n'est pas gardée.
- Limite : Neutralino n'a pas d'accès au coffre de l'OS. La suite serait le Gestionnaire d'identifiants de Windows
  (Credential Manager, par exemple via Tauri, fiche technique §5.1).

### Liens nxm:// cliqués sur le site : pas de gestionnaire de protocole (choix)

CBModTune ne s'enregistre **pas** comme gestionnaire de `nxm://` : on colle le lien (fiable partout, navigateur compris).
Raisons, avec Neutralino 6.11 :

- l'enregistrement (`HKCU\Software\Classes\nxm`) demande `reg.exe` dans `commandAllowList`, et `tokenizeCommand`
  refuse les `\` hors guillemets : il faudrait passer par `reg.exe import` d'un fichier écrit par CBModTune. Autoriser
  `reg.exe` donne à la page le droit de modifier **toute** la base de registre de l'utilisateur (démarrage
  automatique compris) : trop large pour ce confort ;
- Neutralino n'a ni instance unique ni liens profonds : chaque clic lancerait un second CBModTune complet (WebView2,
  fenêtre) qui devrait déposer le lien dans un dossier « boîte aux lettres » surveillé par le premier, puis se fermer ;
  avec le port 0 il ouvrirait sinon une seconde fenêtre. Fragile, lent, et impossible à vérifier sans Windows ;
- Tauri 2 (fiche technique §5.1) fournit liens profonds et instance unique : c'est là qu'il faudra le faire.

### Essais (sans clé Nexus, sans Windows)

- `npm test` : `tests/nexus.test.mjs` (liens nxm, choix du fichier MAIN, tailles, noms nettoyés, quotas, adresses
  acceptées, réponses de l'API, configuration curl, progression, erreurs, liste à télécharger).
- `npm run test:ui` : `tests/ui/telechargements.test.mjs`, API imitée par `page.route` (forme documentée) : sans clé
  → erreur rouge et bouton Réglages, clé invalide / premium / gratuite, en-têtes, la clé ne part nulle part
  ailleurs, liste et choix du fichier, lien prêt, collage nxm (mauvais, expiré, bon, mod hors liste), 429, 390 px.
- Bout en bout (18/12/2026) : version d'essai construite avec
  `MEM_NEXUS_API_BASE=http://127.0.0.1:8957 MEM_VERSION=… MEM_OUT=… bash scripts/build-launcher.sh`, binaire Linux
  `build/launcher/CBModTune-linux_x64-embedded` en mode cloud piloté par Chromium, faux serveur Nexus local (mêmes
  réponses et en-têtes `X-RL-*`, CDN qui envoie 3 Mo par morceaux). Vérifié : clé premium et gratuite par requête
  native, quotas lus, en-têtes d'identification, progression suivie (0 à 100 %), fichier identique octet par octet
  dans `downloads/`, pas de `.part` restant, taille différente → effacé, 404 → message, rien d'écrit hors de
  `downloads/`, Annuler → processus arrêté et `.part` effacé, gratuit + lien nxm → `key`/`expires` transmis et
  fichier téléchargé, autre programme refusé (`NE_OS_CMDNALW`), déplacement hors de `downloads/` refusé
  (`NE_FS_SCOPERR`), clé absente du journal et jamais envoyée au CDN. La version d'essai seule autorise
  `/usr/bin/curl`, le http et l'origine du faux serveur.
- Piège trouvé : dans le client 6.11, `Neutralino.net.request` prend `(url, méthode, options)`, pas un objet ;
  CBModTune utilise `net.get(url, { headers, params, timeout })`.

**Non vérifié** : aucun appel au vrai Nexus (pas de clé) ; formes de réponse d'après la documentation, textes
exacts des erreurs 403 inconnus (traités par code). Hôtes réels des liens du CDN (si Nexus en utilise un autre,
CBModTune refuse et le dit : ajuster `allowedDownloadUrl`). Format exact du lien `nxm://` du site (d'après le client
officiel : `key`, `expires`, `user_id`) et façon de le copier sur la page de Nexus. Sous Windows : présence de
`curl.exe`, passage de l'entrée standard à travers `cmd.exe /c`, événements de processus, Annuler, chemins avec `/`,
ouverture des liens `target=_blank` dans le navigateur par défaut. Les `nexus_id` du catalogue de démo ne sont pas vérifiés.

### Connexion à l'API : deux voies, erreur affichée en entier (18/12/2026)

Premier essai réel sous Windows : « Pas de réponse de Nexus », sans détail. Avec le binaire Linux, la même requête
native (`net.request`, TLS par mbedtls) répond normalement (401 pour une fausse clé) ; sous Windows, Neutralino charge
les certificats racine du magasin Windows (`CertOpenSystemStoreW`) dans mbedtls, ce qui peut échouer (antivirus qui
inspecte le HTTPS, certificat illisible…). Donc :
- si la requête native échoue, CBModTune réessaie par `fetch` du navigateur intégré (WebView2, pile réseau de Windows).
  L'API Nexus l'autorise (`Access-Control-Allow-Origin: *`, en-têtes `apikey`, `application-name`,
  `application-version` permis) ; les en-têtes de quota n'y sont pas lisibles ;
- si les deux échouent, le message montre le détail des deux (`Détail : NE_NW_…, message ; navigateur intégré : …`),
  sans jamais la clé (`errorDetail` dans `site/js/nexus.js`).
Vérifié avec le binaire Linux : requête native forcée en échec → la seconde voie répond (clé refusée, message
normal) ; les deux en échec → détail affiché. Pas encore vérifié sous Windows.

## Installation dans le jeu (18/12/2026, spec §20 point 30)

Demande de l'utilisateur : « que les téléchargements de mod, parties de mods et installation soient fonctionnels »,
« un récap de où a été copié quoi, d'avoir bien les dépendances installées, de quelles alternatives choisir ».
Code : `site/js/install-core.js` (tout ce qui décide, **pur**, `tests/install.test.mjs`), `site/js/install.js` (disque,
processus, fenêtres), branché dans `main.js` (bouton « Installer ») et `downloads.js` (fichiers téléchargés).


### Vérification du dossier du jeu (correctif du 18/12/2026)

Premier essai sous Windows : `M:\CYBERPUNK\Cyberpunk 2077` refusé sans explication. MEM vérifie maintenant de deux
façons (`filesystem.getStats` du fichier, puis la liste de `bin\x64` sans tenir compte des majuscules) et, en cas
d'échec, dit ce qu'il voit : « dans ce dossier, MEM voit : … » (8 premiers noms), ou « MEM ne peut pas ouvrir ce
dossier », avec le code Neutralino (`NE_FS_…`). Vérifié avec le binaire Linux (bon dossier, mauvais dossier,
dossier absent).

Affichage (retour de l'utilisateur : « Vérifier » avec le champ vide donnait une erreur alors que le dossier était
bon) : à chaque ouverture de Réglages, CBModTune contrôle le dossier enregistré et l'écrit dans le titre
(« ✓ jeu trouvé » en vert, « introuvable » en rouge avec le détail). « Vérifier » avec le champ vide contrôle le
dossier enregistré ; le champ s'appelle « Ou un autre dossier » et son exemple ne ressemble plus à une valeur saisie.
Vérifié avec le binaire Linux (6 cas, dont le dossier qui disparaît).

### Le parcours

1. **Réglages → Dossier du jeu** : « Choisir le dossier… » (`os.showFolderDialog`), « Chercher le jeu » (essaie
   `C:\GOG Games\Cyberpunk 2077`, `C:\Program Files (x86)\GOG Galaxy\Games\Cyberpunk 2077`,
   `C:\Program Files (x86)\Steam\steamapps\common\Cyberpunk 2077`, `C:\Program Files\Epic Games\Cyberpunk2077` et ne
   propose que ceux qui contiennent le jeu), ou coller le chemin. Accepté seulement s'il contient
   `bin\x64\Cyberpunk2077.exe`, sinon message rouge. Gardé dans `mem.game.v1` (recopié par `persist.js`).
2. **Installer** (barre d'action ; depuis le 18/12/2026 un seul clic, sans confirmation : voir « Le bouton Installer et
   le bouton Jouer ») : vérifie dans l'ordre le compte Nexus (erreur rouge existante), le
   dossier du jeu (rouge « Choisis le dossier du jeu dans Réglages. » + bouton), qu'aucun téléchargement ne tourne,
   que le jeu est fermé (rouge sinon), qu'il y a des fichiers téléchargés (rouge + bouton Téléchargements).
3. **Préparation** (rien n'est écrit dans le jeu) : chaque fichier téléchargé et coché est ouvert dans
   `<CBModTune>/staging/<date>/<n°>/` ; la racine du mod est détectée (`detectLayout`) ; chaque fichier cible est comparé
   au jeu (déjà là ou pas).
4. ~~**Confirmation**~~ (retirée le 18/12/2026, spec §20 point 32 : une fenêtre « à vérifier » ne s'ouvre que s'il y a
   un problème ; ce qui suit décrit l'ancienne fenêtre) : la liste **exacte** des fichiers qui seront copiés, élément par élément, dans l'ordre, avec
   pour chacun « remplace un fichier du jeu (sauvegardé) », « remplace un fichier installé avant par CBModTune » ou
   « remplace un fichier copié juste avant : <autre mod> » ; ce qui ne sera pas installé et pourquoi (forme
   d'archive non reconnue, variantes, FOMOD) ; les outils manquants en rouge ; les garde-fous en clair. Remplace,
   dans l'application, la section « Ce qui sera copié, et où » faite des fichiers inventés du catalogue (le
   navigateur la garde, présentée comme « prévu par la liste de CBModTune »). « Annuler » efface le dossier de travail.
5. **Copie** (après le retrait de ce qui n'est plus choisi) : outils d'abord (dans l'ordre du moteur), puis le fichier principal de
   chaque mod, puis leurs parties (optionnels, correctifs : ils peuvent remplacer des fichiers du principal)
   (`installOrder`). À la première erreur, l'élément en cours est remis comme avant et la copie s'arrête.
6. **Récap** : « Installé : N fichiers copiés », fichiers du jeu remplacés (sauvegardés), ce qui a échoué et
   pourquoi, **copié où** (vrais chemins, par élément), **dépendances** « présent » ou **« manque » en rouge**
   (présent = installé par CBModTune, maintenant ou avant), ce qui n'a pas été installé (pas téléchargé, pas de lien),
   **tes choix**. Gardé dans `profile.lastInstall` (forme `real: true` ; un ancien récap d'essai est oublié),
   rouvrable depuis Profil. `profile.installed` et `installedDeps` suivent désormais les manifestes : ce que CBModTune a
   vraiment installé (AI Companions « noté installé » par défaut disparaît donc à la première vraie installation).
7. **Téléchargements → « Installé dans le jeu par CBModTune »** : une ligne par mod ou outil installé, « Désinstaller »
   par ligne (toutes ses parties), « Tout annuler » (tout, du plus récent au plus ancien, avec confirmation).

### Racine du mod dans l'archive (`detectLayout`, sans règle par mod)

- Dossiers connus du jeu : `archive/`, `bin/`, `r6/`, `red4ext/`, `engine/`, `mods/` (casse ignorée). Le premier
  dossier connu de chaque chemin donne une racine possible : s'il n'y en a qu'une (`""` ou `Mon Mod 1.2/`), tout ce
  qui est sous un dossier connu est copié tel quel dans le jeu, le reste (lisez-moi, images) est « laissé de côté ».
- Sinon, des fichiers `.archive` (et `.xl` d'ArchiveXL) **dans un seul dossier** → `archive/pc/mod/`.
- Rien n'est copié (et c'est dit) si : plusieurs racines (variantes « Version A / Version B »), installateur FOMOD
  (`fomod/ModuleConfig.xml`, pas encore lu), forme inconnue, archive vide, chemin dangereux (absolu, `..`, `:`,
  nom réservé Windows), lien symbolique ou fichier spécial dans l'archive. `__MACOSX`, `Thumbs.db`… ignorés.

### Extraction

- Windows : `"C:\Windows\System32\tar.exe" -x -f "downloads/<nom>" -C "staging/<date>/<n°>"` (tar de Windows 10
  1803+ et 11 = libarchive : zip, 7z, rar le plus souvent ; refuse `..` et les chemins absolus par défaut). Si tar
  échoue et que `C:\Program Files\7-Zip\7z.exe` existe : `"…7z.exe" x -y -o"staging/…" -- "downloads/<nom>"`.
  Sinon : « Format non pris en charge : installe 7-Zip (7-zip.org), puis réessaie. » suivi du détail (code, sortie).
- Les chemins variables sont **relatifs** au dossier de CBModTune, passé en `cwd` à `os.spawnProcess` (que Neutralino passe
  à `cmd.exe /c "…"` sous Windows, d'après ses sources 6.11), et faits seulement de lettres, chiffres, espace et `. _ - ( ) + /` (noms nettoyés par
  `sanitizeFileName`) : rien que `cmd.exe /c` puisse interpréter (`% & ^ ! "`). `extractCommand` refuse tout le reste.
- Jeu ouvert : `"C:\Windows\System32\tasklist.exe" /FI "IMAGENAME eq Cyberpunk2077.exe" /FO CSV /NH`, commande
  entièrement fixe ; une ligne `"Cyberpunk2077.exe",…` = ouvert (refus) ; réponse illisible = avertissement dans la
  fenêtre « à vérifier ». Revérifié juste avant la copie et avant une désinstallation.

### Garde-fous

- **Manifeste** `<CBModTune>/installs/NNNNNN.json`, un par fichier téléchargé installé, écrit **avant** toute copie
  (statut « en cours » : chaque fichier qui sera écrit, et pour ceux déjà présents l'endroit de leur sauvegarde,
  plus les dossiers du jeu qui seront créés), puis réécrit à la fin (statut « installé », taille et date de chaque
  fichier relevées dans le jeu). Relu prudemment (`readManifest` : chemins sûrs, sauvegardes sous `backups/`).
- **Sauvegarde** de tout fichier déjà présent dans le jeu (du jeu, d'un autre outil ou d'un mod installé avant) dans
  `<CBModTune>/backups/<date>/<n°>/<chemin>`, taille vérifiée, **avant** de le remplacer.
- **Désinstaller** (`uninstallPlan`) : fichier toujours celui de CBModTune (même taille, date à 2 s près) → sauvegarde
  remise, ou fichier retiré s'il était nouveau ; fichier **changé depuis** (par l'utilisateur, le jeu ou un autre
  outil) → laissé tel quel, dit, et sa sauvegarde reste dans CBModTune ; dossiers créés par CBModTune retirés s'ils sont vides.
  Installation interrompue (« en cours ») : chaque sauvegarde faite est remise, chaque nouveau fichier présent retiré.
  Désinstaller un mod dont un fichier a été remplacé **ensuite** par un autre mod est refusé (« Désinstalle d'abord
  X ») : sinon l'état ne serait plus exact (`uninstallBlockers`). « Tout annuler » va du plus récent au plus ancien.
- **Jamais rien effacé hors du manifeste** dans le jeu : `removeFile` n'efface qu'un fichier (jamais un dossier),
  `removeEmptyDir` qu'un dossier vide ; un dossier entier n'est effacé que sous `<CBModTune>/staging/` ou `<CBModTune>/backups/`.
- **Jamais d'écriture hors du dossier du jeu choisi et du dossier de CBModTune** : `guard()` vérifie le chemin (normalisé,
  sans `..`, casse ignorée sous Windows) avant **chaque** écriture, copie, création ou effacement.
- Avertissement affiché : une sauvegarde de partie modifiée par un mod n'est pas remise par la désinstallation.

### Droits natifs (`neutralino.config.json`) : ce qui a été choisi, et pourquoi

Le problème : `filesystemScopes` est lu **une fois au démarrage** (`permission::init`, `auth/permission.cpp` de la
6.11) et n'accepte que des constantes (`${NL_PATH}`, `${NL_OSDATAPATH}`, `${NL_OSHOMEPATH}`… : `fs::applyPathConstants`).
Le dossier du jeu, choisi à l'exécution, ne peut pas y figurer. Possibilités étudiées dans les sources 6.11 :

| Piste | Verdict |
|---|---|
| Variable dans un scope | impossible : seules les constantes ci-dessus sont remplacées |
| Changer la configuration au lancement (`--config-file`, arguments `--…`) | la configuration vient des ressources intégrées ; aucun argument ne touche aux scopes ; `--path` changerait `NL_PATH` pour tout CBModTune |
| Scopes sur les emplacements courants (GOG, Steam, Epic) | le jeu peut être n'importe où (`D:\Jeux\…`) : installation impossible pour beaucoup |
| Copier par un programme de Windows (robocopy avec fichier de travail, tar) | `commandAllowList` ne vérifie **que le nom du programme** (`hasCommandExecutionAccess` : premier mot), pas ses arguments : autoriser robocopy, c'est lui permettre d'écrire ou d'effacer partout (`/MIR`, `/PURGE`), donc pas plus sûr ; et intestable ici (pas de Windows) |
| **Pas de `filesystemScopes`** (absence = tout permis, `hasFileSystemPathAccess`) et limite dans le code de CBModTune | **retenu** |

Choix : `filesystemScopes` est **retiré** ; les méthodes de fichiers restent limitées par `nativeAllowList` à celles
qui servent : `getStats`, `readDirectory`, `readFile` (manifestes), `writeFile` (manifestes), `createDirectory`,
`copy`, `move`, `remove`, `writeBinaryFile` (mise à jour). La limite « dossier du jeu + dossier de CBModTune » est tenue par
`guard()` dans `install.js`, vérifiée avant chaque écriture, testée (unitaires et bout en bout).

Limites, écrites : la garantie vient désormais du code de CBModTune, plus du binaire Neutralino. Un script étranger qui
tournerait dans la page aurait les mêmes droits que CBModTune. Ce n'était déjà guère mieux avant : `curl.exe`, autorisé
pour les téléchargements, accepte des arguments libres (`-o` n'importe où). Protections : `tokenSecurity: one-time`
(un autre client ne peut pas parler au binaire), toute donnée venue de Nexus est échappée avant affichage, et la page
déclare `Content-Security-Policy: script-src 'self'; object-src 'none'; base-uri 'none'` (`index.html`) : seul le
code de CBModTune peut s'exécuter, pas un texte injecté. La suite plus sûre : Tauri 2 (fiche technique §5.1), dont les
droits de fichiers se règlent à l'exécution.

| Droit ajouté | Pourquoi |
|---|---|
| `os.showFolderDialog` | « Choisir le dossier… » du jeu |
| `os.showOpenDialog` | « J'ai déjà ce fichier » : choisir une archive déjà téléchargée (lue, puis copiée dans `downloads/`) |
| `filesystem.getStats`, `readDirectory`, `readFile`, `writeFile`, `createDirectory`, `copy` | vérifier le jeu, lister l'archive ouverte, manifestes, copier, sauvegarder, remettre |
| `commandAllowList` : `C:\Windows\System32\tar.exe` | ouvrir les archives (programme de Windows) |
| `commandAllowList` : `C:\Program Files\7-Zip\7z.exe` | second choix si tar n'y arrive pas (7-Zip déjà installé par l'utilisateur) |
| `commandAllowList` : `C:\Windows\System32\tasklist.exe` | savoir si le jeu est ouvert (commande fixe) |
| `commandAllowList` : `*\bin\x64\Cyberpunk2077.exe` | bouton Jouer (18/12/2026, voir « Le bouton Installer et le bouton Jouer ») |
| retrait de `filesystemScopes` | écrire dans le dossier du jeu choisi à l'exécution (voir ci-dessus) |

Pas de `reg.exe`, pas de PowerShell, pas de `cmd.exe` autorisé en tant que programme.

### Dossiers de CBModTune

`downloads/` (fichiers téléchargés), `staging/` (archives ouvertes pendant une installation, effacé à la fin ou à
« Annuler »), `installs/` (manifestes), `backups/` (fichiers du jeu remplacés ; une sauvegarde est effacée quand elle
a été remise ; gardée si son fichier a changé depuis). « Tout réinitialiser » et `Reinitialiser-CBModTune.bat` les
gardent (le `.bat` efface seulement `staging\`). Il faut **garder** `installs\` et `backups\` : sans eux, CBModTune ne pourrait plus désinstaller ce qu'il a copié dans le jeu (les manifestes
sont relus du disque, même après une remise à zéro du profil ; la désinstallation utilise le dossier du jeu noté dans
chaque manifeste).

### Dans le navigateur

« Installer » dit « L'installation se fait dans l'application CBModTune.exe. » (après l'erreur rouge du compte Nexus s'il
manque). Réglages et Profil le disent aussi pour le dossier du jeu. Rien n'est noté installé.

### Essais (sans Windows, sans vraie clé)

- `npm test` : `tests/install.test.mjs` (chemins, racine d'archive, ordre, plan de copie, dossiers à créer,
  manifeste, désinstallation exacte et interrompue, blocage, commandes, jeu lancé, fichiers cochés par défaut,
  migration des téléchargements, état d'une ligne, détail d'erreur sans clé).
- `npm run test:ui` : plusieurs fichiers par mod (cases, état par fichier, lien par fichier, liste lue une fois),
  compte gratuit et nxm par fichier, « Installer » dans le navigateur, ancien récap d'essai oublié, 390 px.
- Bout en bout (18/12/2026, script et captures dans `~/.claude/jobs/d72c6104/tmp/install-reel/`) : version d'essai
  `MEM_NEXUS_API_BASE=http://127.0.0.1:8958 …` (binaire Linux, autorise aussi `/usr/bin/unzip` et `/usr/bin/pgrep`),
  faux Nexus servant de **vraies archives zip** (outils, mods, partie optionnelle, archive à racine dans un
  sous-dossier, `.archive` seul, archive sans forme reconnue, archive à variantes, deux mods écrivant le même
  fichier), faux dossier de jeu. Vérifié : mauvais dossier refusé, jeu « ouvert » refusé, Tout télécharger avec
  parties (principal + « Pocket voices » coché par le choix Pocket, « Omni Voices » non), rien écrit dans le jeu
  avant confirmation, liste exacte affichée, fichiers au bon endroit, racine retirée, lisez-moi laissés, fichier du
  jeu remplacé sauvegardé, un manifeste par fichier, staging nettoyé, récap (vrais chemins, échecs, dépendances,
  choix), profil = réalité, désinstallation bloquée par un mod installé après, **Tout annuler → arborescence du jeu
  identique octet par octet**, réinstallation puis fichier modifié par l'utilisateur laissé intact (le reste retiré,
  dossiers vides compris), autre programme refusé, clé absente du journal et du CDN, 1440 et 390 px sans
  débordement, aucune erreur JS.

**Non vérifié** (aucun Windows, aucune vraie clé) : `tar.exe` et `7z.exe` réels (formats, codes de sortie, noms non
ASCII), `tasklist.exe` (sortie réelle, localisée), `os.showFolderDialog` sous Windows, chemins Windows rendus par
Neutralino (`C:/…`), casse des chemins NTFS, `filesystem.copy` sur un fichier en lecture seule ou ouvert, date
`ChangeTime` lue par Neutralino sous Windows (`getStats`), vraies archives de Nexus (formes réelles des mods, FOMOD),
vitesse sur de grosses archives (le serveur Neutralino traite une demande à la fois : la fenêtre reste utilisable,
les autres appels natifs attendent).

## Le bouton Installer et le bouton Jouer (18/12/2026, spec §20 point 32)

Demande de l'utilisateur : un seul bouton Installer (plus de « Installer la sélection » ni de « Appliquer »), deux
boutons Jouer, et que ces boutons seuls fassent comprendre si le jeu suit les choix du launcher. Code :
`site/js/sync-core.js` (**pur**, `tests/sync.test.mjs`), `site/js/install.js` (`startSync`, `launchGame`),
`site/js/downloads.js` (`desiredFiles`, `ensureDownloads`), barre dans `main.js` (`statusbar()`).

### Le nombre N

`pendingChanges(choisi, installé)` compare, élément par élément (outils dans le jeu, puis mods, comme la liste de
Téléchargements), les fichiers Nexus cochés aux manifestes de CBModTune (élément + `fileId`) :

| Cas | Compte |
|---|---|
| élément pas dans le jeu | ses fichiers cochés (au moins 1 ; liste des fichiers pas encore lue = 1, le principal) |
| élément dans le jeu, plus choisi | ses fichiers installés |
| des deux côtés | fichiers ajoutés + retirés ; **un fichier remplacé par un autre compte 1** (variante, voix : un seul choix changé) |
| installation interrompue (« en cours ») | 1 (à refaire) |
| outil hors du jeu, mod ajouté par lien `nxm://` collé | 0 (CBModTune ne l'installe pas / on ne peut pas le décocher) |

Exemple : AI Companions installé avec « Principal » et « Pocket voices » ; l'utilisateur prend la voix Omni (Pocket
décoché, Omni coché tout seul) et coche « Patch audio » → 1 remplacement + 1 ajout = 2 → « Réinstaller (2) ».
Dans le navigateur, « installé » = `profile.installed` (on ne connaît pas les fichiers : un élément présent est conforme).

### Les libellés (`actionState`)

| Écart | Bouton principal | À côté |
|---|---|---|
| rien d'installé par CBModTune, N > 0 | **Installer (N)** (rose, N en badge) | Jouer sans les modifications (discret), Installer puis Jouer |
| seulement des ajouts | **Installer en + (N)** | idem |
| au moins un retrait ou un remplacement | **Réinstaller (N)** | idem |
| N = 0 | **✓ Installé** (calme, vert ; rouvre le dernier récap) | un seul gros **Jouer** vert |

Grisés : Installer et Installer puis Jouer s'il y a un problème bloquant (« Règle d'abord les problèmes en rouge. ») ;
tout ce qui lance ou copie si le jeu tourne (« Le jeu est déjà ouvert. », « Ferme le jeu pour installer. ») ; tout
pendant une installation. Le compteur est recalculé à chaque rendu : cocher un mod, changer de preset, de mode
graphique, de variante, de choix, cocher une partie dans Téléchargements, finir de lire une liste de fichiers.

### Un clic sur Installer

1. Vérifications : compte Nexus, application, dossier du jeu (avec `bin\x64\Cyberpunk2077.exe`), aucun
   téléchargement en cours, jeu fermé. Sinon, erreur rouge au-dessus de la barre, avec le bouton vers Réglages.
2. `syncPlan` : quoi retirer, quoi ajouter (un élément « installé par toi » : rien). Un manifeste plus récent, gardé, qui a écrasé un fichier d'un manifeste
   retiré est **retiré puis remis** (sans cela la désinstallation exacte serait impossible, `uninstallBlockers`) ; une
   partie gardée est remise après un nouveau fichier principal du même mod (`installOrder`).
3. **Étape options** (18/12/2026, spec §20 point 38), avant tout téléchargement : pour les éléments à ajouter,
   CBModTune lit la liste des fichiers Nexus si elle ne l'est pas (ou a plus d'un jour : un nouveau fichier doit se
   voir), rien d'autre ; adopte les fichiers déjà dans `downloads/` ; puis, s'il y a quelque chose à décider (un
   choix du catalogue, ou plus d'un fichier sur Nexus) **qui n'a jamais été confirmé**, ou si un nouveau fichier
   (marqué « Nouveau ») ou un nouveau point de choix est apparu depuis, la fenêtre « Installation : options » montre,
   par mod, le bloc de la fenêtre des fichiers (choix, fichiers et leur état, « J'ai déjà ce fichier », « Je l'ai déjà
   installé moi-même »), pré-rempli avec les choix actuels. « Continuer » garde la confirmation
   (`mem.downloads.v2`, `confirmed` : fichiers vus et points de choix) et poursuit ; « Annuler » ou la croix arrêtent
   tout, rien n'est téléchargé ni écrit. Décision pure : `needsOptions` (`options-core.js`).
4. Téléchargement de ce qui manque (`ensureDownloads` : la file habituelle, un appel à la fois, liste des fichiers
   d'abord) avec la progression dans la fenêtre « Installation ». Compte gratuit : les fichiers restent « À ouvrir sur
   Nexus » (seule voie permise) et sont signalés.
5. Préparation (archives ouvertes dans `staging/`, rien n'est écrit dans le jeu). Si quelque chose ne va pas (archive
   non reconnue, variantes, FOMOD, pas téléchargé, outil manquant, fichier à remettre impossible à préparer) : fenêtre
   « Installation : à vérifier », « Installer le reste » / « Annuler ». Un fichier à remettre qui n'a pas pu être
   préparé n'est pas retiré, ni ce qu'il a écrasé (`keepFailedReinstalls`).
6. Sans problème, ou après « Installer le reste » : retrait (désinstallation exacte, du plus récent au plus ancien),
   puis copie, puis récap (avec « Retiré du jeu »). **Pas de fenêtre de confirmation** : le nombre sur le bouton dit
   ce qui va changer, le récap dit ce qui a changé, « Tout annuler » et les sauvegardes rendent tout réversible.
7. « Installer puis Jouer » : le jeu n'est lancé que si rien n'a échoué et rien n'a été laissé de côté ; sinon le
   récap commence par « Jeu pas lancé : l'installation n'a pas tout fait. »

### Jouer : comment le jeu est lancé, et pourquoi ainsi

`launchGame` lance `<dossier du jeu>\bin\x64\Cyberpunk2077.exe`, dossier de travail `bin\x64` (comme le raccourci
du jeu), par `os.spawnProcess`. Le chemin est **reconstruit** par `playCommand` depuis le dossier du jeu vérifié dans
Réglages (jamais une chaîne venue d'ailleurs) et revérifié (`getStats`) juste avant.

Pistes étudiées dans les sources de Neutralino 6.11 (`api/os/os.cpp`, `helpers.cpp`, `auth/permission.cpp`) :

| Piste | Verdict |
|---|---|
| `os.open(chemin)` | Windows : `ShellExecute(0, 0, chemin, …)`, lancerait bien l'exe, mais il faudrait autoriser `os.open`, qui ouvre **n'importe quel** fichier ou programme ; Linux : `xdg-open`, qui n'exécute pas. Écarté |
| `explorer.exe "…\Cyberpunk2077.exe"` | même portée que `os.open` (n'importe quoi), écarté |
| `os.spawnProcess` + `commandAllowList` avec un chemin exact | impossible : le dossier est choisi à l'exécution |
| **`os.spawnProcess` + motif `*\bin\x64\Cyberpunk2077.exe`** | **retenu** : `hasCommandExecutionAccess` compare le premier mot de la commande aux motifs par `globalMatch` (`*` = n'importe quoi, le reste littéral) ; seul un fichier nommé `Cyberpunk2077.exe` dans un dossier `bin\x64` peut être lancé |

Précautions : sous Windows, Neutralino passe toute commande à `cmd.exe /c "…"` (`os::spawnProcess`, y compris pour
tar, curl et tasklist) ; le chemin est entre guillemets et `playCommand` refuse tout dossier qui contient
`% ! ^ & " < > |`, `` ` `` ou `$` (message rouge : renommer le dossier) ; le découpage de Neutralino refuse déjà `\`,
`;`, `|`, `&`… hors guillemets. Jeu ouvert ? : `tasklist.exe` (déjà autorisé) au démarrage, quand CBModTune revient au
premier plan, toutes les 10 s et juste après un lancement.

Limites, écrites : (1) un script étranger dans la page pourrait lancer un autre `…\bin\x64\Cyberpunk2077.exe` (pas
pire que curl, déjà autorisé) ; (2) version Epic : le jeu lancé directement peut demander le lanceur d'Epic, la
version Steam peut passer par Steam (non vérifié) ; (3) le jeu est un processus enfant de `cmd.exe`, lui-même lancé par
CBModTune : sous Windows il continue quand CBModTune se ferme (pas de « job object » dans la bibliothèque de processus de
Neutralino), **non vérifié** faute de Windows ; (4) `REDprelauncher.exe` (lanceur de CD Projekt) n'est pas utilisé,
comme Vortex et Mod Organizer.

### Dans le navigateur

Installer : erreur rouge du compte Nexus s'il manque, sinon « L'installation se fait dans l'application CBModTune.exe. » ;
Jouer : « Le jeu se lance depuis l'application CBModTune.exe. » La barre marche avec `profile.installed`.

### Essais

- `npm test` : `tests/sync.test.mjs` (chaque cas de `pendingChanges`, libellés, grisés, `syncPlan` avec écrasement
  et parties, `keepFailedReinstalls`, `playCommand` Windows et Linux et caractères refusés, variante parmi plusieurs
  fichiers principaux, choix qui changent les cases).
- `npm run test:ui` : `tests/ui/barre.test.mjs` (même barre partout, plus d'ancien bouton, compteur qui bouge avec un
  mod, un mode graphique, un preset, une partie cochée ; vert « ✓ Installé » + « Jouer » ; « Réinstaller » ; erreurs
  du navigateur ; problème bloquant ; 390 px) et `installation.test.mjs` (choix dans Téléchargements).
- Bout en bout (18/12/2026, script et captures dans `~/.claude/jobs/d72c6104/tmp/boutons/`), binaire Linux de la
  version d'essai (motif `*/bin/x64/Cyberpunk2077.exe` en plus), faux Nexus servant de vraies archives zip, faux jeu
  dont l'exe est un script : « Installer (16) » → un clic télécharge tout seul (progression), fenêtre « à vérifier »
  (variantes, archive non reconnue), rien d'écrit avant « Installer le reste », récap → « Installer en + (2) » ;
  graphismes Vanilla → « Réinstaller (1) » → un clic retire → « ✓ Installé » + « Jouer » ; décocher Night City Alive →
  retiré, Crowd Gangers (installé après, qui l'avait écrasé) remis ; partie cochée → « Installer en + (1) » ; partie
  décochée → « Réinstaller (1) » ; voix changée → « Réinstaller (1) » ; « Installer puis Jouer » → installé puis faux
  jeu lancé dans `bin/x64` ; Jouer grisé tant que le jeu tourne, puis cliquable ; Installer grisé jeu ouvert ;
  « Jouer sans les modifications » ne copie rien ; Tout annuler → jeu identique octet par octet ; 1440 et 390 px sans
  débordement ; aucune erreur JS.

**Non vérifié** (pas de Windows) : le lancement réel de `Cyberpunk2077.exe` par `cmd.exe /c` (motif de
`commandAllowList`, dossier de travail, jeu qui survit à la fermeture de CBModTune), Steam/Epic/GOG lancés directement,
`tasklist.exe` réel.

## Ce que le launcher a le droit de faire (`neutralino.config.json`)

- `nativeAllowList` : `app.exit`, `os.execCommand`, `net.request`, `filesystem.writeBinaryFile`, `filesystem.move`,
  `filesystem.remove`, pour les téléchargements Nexus `os.spawnProcess`, `os.updateSpawnedProcess`, et pour
  l'installation `os.showFolderDialog`, `os.showOpenDialog` (« J'ai déjà ce fichier »), `filesystem.getStats`, `readDirectory`, `readFile`, `writeFile`,
  `createDirectory`, `copy` (voir « Installation dans le jeu »). Tout le reste de l'API native est refusé.
- **Plus de `filesystemScopes`** depuis l'installation réelle : le dossier du jeu est choisi à l'exécution et
  Neutralino ne sait pas l'ajouter ; la limite (dossier du jeu + dossier de CBModTune) est tenue par le code de CBModTune
  (`guard()`), raisons et limites dans « Installation dans le jeu ». Avant : écriture sur cinq chemins du dossier de
  l'exe (`CBModTune.exe`, `CBModTune.exe.new`, `CBModTune.exe.old`, `resources.neu`, `resources.neu.new`) et `downloads/`.
- `commandAllowList` : seul un programme dont le nom finit par `CBModTune.exe` ou `MEM.exe` (relance pendant la
  transition, voir « Renommage en CBModTune »), ou exactement `C:\Windows\System32\curl.exe`
  (téléchargements), `C:\Windows\System32\tar.exe`, `C:\Program Files\7-Zip\7z.exe` (ouvrir les archives),
  `C:\Windows\System32\tasklist.exe` (jeu ouvert ?), ou un fichier `Cyberpunk2077.exe` dans un dossier `bin\x64`
  (motif `*\bin\x64\Cyberpunk2077.exe`, bouton Jouer) peut être lancé ; les commandes avec
  `;`, `|`, `&`, `>`, `$`… hors guillemets sont refusées. Neutralino ne vérifie que le nom du programme, pas ses
  arguments : CBModTune n'envoie que des commandes fixes ou des chemins relatifs nettoyés.
- `tokenSecurity: one-time` : un autre client (navigateur) ne peut pas utiliser l'API native.
- `nativeAllowList` comprend aussi `storage.getData` et `storage.setData` (profil gardé, voir ci-dessous),
  `os.getEnv` (nom du PC, pour le canal dev) et `os.getPath` (chemin réel de la sauvegarde dans AppData, ligne
  « Sauvegarde », voir « Remise à zéro »).

## Options des mods, page par page

Spec §20 point 42. Vérifié de bout en bout avec le binaire Linux et un faux Nexus (21/12/2026) : page des langues ouverte
dès le clic sur Installer ; rien n'est demandé (lien) avant le bouton Installer de la dernière page ; archive déjà dans
`downloads/` reconnue ; Pocket installé et pas Omni ; options rouvertes depuis le récap, Omni ajouté, « Installer en + 1 »,
sans redemander les options. Pas essayé sous Windows ni avec les vraies listes de Nexus.

## Canal dev : le même bouton, sur le PC du développeur

Il n'y a qu'un bouton « Mettre à jour ». Dans l'application, si le nom Windows du PC (`COMPUTERNAME`, lu par
`os.getEnv`, droit ajouté pour cela) est dans `DEV_PCS` de `site/js/updater.js` (aujourd'hui `DESKTOP-IV1TLLB`,
comparé sans casse en confondant 1 / I / l, le nom ayant été relevé sur une capture), ce bouton installe la
**dernière construction du dossier de développement** (canal dev, `/update/dev/manifest.json`), même non commitée
ni publiée. Sur tout autre PC, il installe la version publiée (`/update/manifest.json`). L'infobulle du bouton le
dit sur le PC de dev. Ce n'est pas une protection, seulement un aiguillage.
Le même nom fait apparaître le bouton « Copy » de l'étape options d'Installer (`onDevPc()`, spec §20 point 41).

- Côté serveur : `bash scripts/publish-dev.sh` construit l'état actuel du dossier (`MEM_CHANNEL=dev`, version
  `<version>+<commit>-dev.<horodatage UTC>`) dans `dist/launcher-dev/` et le met en ligne sous `/update/dev/`
  (`CBModTune.exe.b64` et sa copie `MEM.exe.b64`, puis `manifest.json`), sans toucher au canal normal ni au reste
  du site. Un ancien `MEM.exe` sur le PC de dev suit le même chemin que les autres : il installe la construction dev
  sous `MEM.exe`, qui se renomme en `CBModTune.exe` au démarrage (voir « Renommage en CBModTune »).
- Même parcours que la mise à jour normale : empreinte et taille vérifiées, remplacement de l'exe, relance.
- `scripts/publish.sh` efface `dist/launcher-dev/` : après une publication normale, le canal dev = le canal normal.

Vérifié avec le binaire Linux (COMPUTERNAME simulé, version précédente à deux boutons ; l'aiguillage est le même) :
reconnaissance du nom, installation du canal dev, relance, nouvelle version affichée, ancien exe effacé.

## Remise à zéro « premier lancement » (19/12/2026, spec §20 point 40)

Signalé sous Windows : « le .bat ne réinitialise pas vraiment, car le chemin [du dossier du jeu] est encore là » ;
« le profil s'appelle encore "Profil démo" » ; « où se stocke la save du launcher ? » ; puis « je préfère AppData pour
la save launcher ».

### Où est la sauvegarde

| Quoi | Où (Windows) | Qui l'efface |
|---|---|---|
| **La sauvegarde** : toutes les clés `mem.*` (profil, choix, historique, dossier du jeu, clé Nexus **en clair**, langue, liste des téléchargements) recopiées par `site/js/persist.js` | `%APPDATA%\mem.cyberlauncher1.launcher\.storage\mem_local.neustorage` (dossier `.storage` caché) | bouton et `.bat` |
| Ancienne sauvegarde (versions jusqu'au 18/12/2026) | `<dossier de l'exe>\.storage\mem_local.neustorage`, puis `….migre` après reprise | bouton et `.bat` |
| Données du navigateur intégré (WebView2 : cache, `localStorage` par adresse) | `%APPDATA%\<nom de l'exe>` (`CBModTune.exe`, `MEM.exe`, `CBModTune (1).exe`…) | `.bat` |
| Taille et position de la fenêtre | `<dossier de l'exe>\.tmp\window_state.config.json` | `.bat` |
| Archives, manifestes, fichiers du jeu remplacés, travail d'installation | `<dossier de l'exe>\downloads`, `installs`, `backups`, `staging` | jamais (`staging` : `.bat`) |

Établi en lisant le code de Neutralino **6.11.0** (tag `v6.11.0`) et les chaînes du binaire Windows :
- `settings.cpp` : `NL_PATH` = dossier de `argv[0]` (le dossier courant seulement si `argv[0]` n'a pas de dossier) ;
  `systemDataPath = sago::getDataHome() + "/" + applicationId` ; `dataLocation` choisit `NL_DATAPATH` (ici `app` :
  `NL_PATH`) : il ne gouverne que `.tmp/` (état de la fenêtre, `auth_info.json`) et le journal (désactivé).
- `api/storage/storage.cpp` : `storageLocation: "system"` → `<systemDataPath>/.storage`, sinon `<NL_PATH>/.storage` ;
  sous Windows le dossier `.storage` est marqué **caché** (`SetFileAttributesA(…, FILE_ATTRIBUTE_HIDDEN)`).
- `lib/platformfolders` : `getDataHome()` = `FOLDERID_RoamingAppData` (`%APPDATA%`, Roaming) sous Windows,
  `$XDG_DATA_HOME` ou `~/.local/share` sous Linux. C'est aussi ce que rend `os.getPath('data')`.
- `lib/webview/webview.h` : dossier de données WebView2 = `%APPDATA%\<nom du fichier exe>` (repli `%TEMP%` sans
  `APPDATA`) ; `.tmp/chromedata` ne sert qu'au mode `chrome`.

Depuis le 19/12/2026 (demande de l'utilisateur) : `"storageLocation": "system"` ; `dataLocation` reste `app` (rien de
lourd ni de personnel dans `.tmp/`). `downloads/`, `installs/`, `backups/`, `staging/` restent à côté de l'exe : gros
fichiers et manifestes, liés à cette copie de CBModTune ; l'utilisateur parlait de « la save ».

**Reprise de l'ancienne sauvegarde** (`migrateOldSave`, `persist.js`) : au démarrage, si la sauvegarde AppData n'existe
pas encore et que `<NL_PATH>/.storage/mem_local.neustorage` existe et se lit (JSON), elle est recopiée dans AppData
(`filesystem.readFile` puis `storage.setData`), puis l'ancienne est renommée `mem_local.neustorage.migre` (filet de
sécurité, jamais relu). Écriture dans AppData impossible : l'ancienne reste en place et sert quand même. Une
sauvegarde AppData déjà présente (même `{}` après une remise à zéro) n'est jamais remplacée par l'ancienne.

**Ligne « Sauvegarde »** (Profil, « Données de CBModTune ») : le chemin de la sauvegarde, construit à l'exécution
avec `os.getPath('data')` (même fonction que Neutralino), `NL_APPID`, et le dossier de l'exe (`NL_PATH`) pour
`downloads`, `installs`, `backups`. Droit ajouté pour cela : `os.getPath` (lecture seule ; `os.getEnv('APPDATA')`
aurait été une supposition). Dans le navigateur : « dans ce navigateur ».

### Deux façons de tout réinitialiser

1. **Dans CBModTune** (sûre, recommandée) : Profil → **Tout réinitialiser** (« Reset everything »), confirmation
   (`confirm`, comme « Tout annuler »). `resetEverything` (`persist.js`) bloque toute écriture `mem.*`, efface les clés
   `mem.*` de `localStorage`, réécrit la sauvegarde AppData en `{}` (`storage.setData` ; `storage.clear` et
   `removeData` ne sont pas autorisés et ne sont pas nécessaires), efface l'ancienne sauvegarde à côté de l'exe et sa
   copie `.migre`, puis relance l'exe (`relaunchApp`, même mécanisme que la mise à jour). Relance impossible : message
   « Ferme CBModTune puis relance-le », rien n'est réécrit d'ici là. Dans le navigateur : la page se recharge.
   Au redémarrage : « My profile », aucun dossier du jeu, aucune clé Nexus, anglais. Garde `downloads/` (archives
   reconnues par nom et taille), `installs/` et `backups/` (désinstallation). L'ancien bouton « Tout remettre à zéro »
   devient « Remettre le profil à zéro » (choix et historique seulement).
2. **`scripts/Reinitialiser-CBModTune.bat`** (publié sur `/download/`), quand l'application ne démarre plus. ASCII
   seulement, CRLF (`.gitattributes`), sans changement de page de code, sans bloc `( … )` (tout en `goto`), chemins
   affichés entre guillemets. Posé à côté de l'exe, **ou** l'exe (ou son dossier) glissé dessus ; reconnaît
   `CBModTune.exe`, `MEM.exe` et les copies « (1) » d'un navigateur ; sinon « ECHEC : CBModTune.exe n'est pas dans ce
   dossier », rien effacé. CBModTune ouvert : propose de le fermer (`taskkill`), sinon s'arrête. Puis O / N
   (`/oui` : aucune question, ferme CBModTune) et efface ligne par ligne (« efface », « absent », « ECHEC ») :
   `%APPDATA%\mem.cyberlauncher1.launcher` (la sauvegarde), `.storage`, `.tmp`, `staging`, `<exe>.WebView2`, les
   restes de mise à jour, `%APPDATA%` et `%LOCALAPPDATA%` `\CBModTune.exe`, `\MEM.exe`, `\CBModTune (n).exe`,
   `\MEM (n).exe`, `%LOCALAPPDATA%\mem.cyberlauncher1.launcher` ; montre `installs`, `backups`, `downloads` gardés ;
   vérifie que plus aucune `.storage` n'existe (AppData et dossier de l'exe) ; résumé, `pause` (sauf `/oui`).
   Remplace `Reinitialiser-CBModTune.cmd`.

### Pourquoi l'ancien `.cmd` n'a pas suffi (analyse, sans Windows)

Sûr : rien dans CBModTune ne remplit seul le dossier du jeu ni le nom du profil (le dossier du jeu ne vient que de
`mem.game.v1`) ; ils ne pouvaient revenir que de la sauvegarde `.storage`. Le `.cmd` n'avait donc pas effacé la
sauvegarde que cet exe lisait. « Profil démo » est le nom par défaut des versions du 18/12/2026 entre 02:09 (profil
recopié dans `.storage`) et 02:44 (« Mon profil ») : ce profil-là venait de `.storage`.
Hypothèses, par ordre de vraisemblance : (1) le `.cmd` n'était pas à côté de l'exe lancé (autre dossier, ou exe
renommé « CBModTune (1).exe » par le navigateur, nom qu'il ne reconnaissait pas) : il disait « n'est pas dans ce
dossier » et n'effaçait rien ; le dossier `.storage`, caché, ne se voyait pas dans l'Explorateur ; (2) CBModTune
encore ouvert : refus ; (3) lecture du fichier UTF-8 après `chcp 65001` (lignes accentuées mal découpées par cmd.exe
sur certaines versions de Windows). Écarté : une sauvegarde ailleurs (Neutralino 6.11 rangeait `.storage` dans
`NL_PATH`, dossier de l'exe, même lancé d'ailleurs : vérifié avec le binaire Linux, dossier courant différent) et un
`localStorage` WebView2 qui survivrait (son adresse change avec le port à chaque lancement ; il est de toute façon
dans `%APPDATA%\CBModTune.exe`, que le `.cmd` effaçait). Le bouton dans l'application ne dépend d'aucune de ces
conditions ; la ligne « Sauvegarde » donne le chemin exact.

### Anciens noms de profil

« Profil démo » (et « Profil demo », « Demo profile ») s'affichent comme le nom par défaut traduit (« Mon profil » /
« My profile », `DEFAULT_NAMES` dans `main.js`) ; le nom gardé n'est pas réécrit. Un nom choisi par l'utilisateur
reste tel quel.

### Essais

`tests/reset.test.mjs` (chemins, configuration, `.bat` : CRLF, ASCII, pas de `chcp` ni de `!`, pas de bloc, variables
affichées entre guillemets, étiquettes, chemins traités, `installs/backups/downloads` jamais effacés) ;
`tests/ui/reset.test.mjs` (ligne Sauvegarde FR/EN, Tout réinitialiser confirmé puis refusé, « Profil démo »).
Bout en bout avec le binaire Linux (script `/tmp/e2e-reset/t.mjs` de la passe, voir « Ce qui est vérifié »).

## Port et données (correctif NE_CL_IVCTOKN, 18/12/2026)

Symptôme signalé sous Windows : barre rouge « NE_CL_IVCTOKN: Neutralinojs application cannot connect with the
framework core using NL_TOKEN ». Cause : le port était fixe (47328) et le serveur de Neutralino ouvre son port avec
`set_reuse_addr(true)` (vérifié dans `server/neuserver.cpp` de la 6.11). Sous Windows, cette option laisse une
deuxième instance prendre le même port (CBModTune lancé deux fois, ou relance après mise à jour pendant que l'ancienne
instance se ferme) : la fenêtre parle alors au mauvais serveur, son jeton est refusé.

Correctif :
- `"port": 0` : un port libre différent à chaque lancement, donc jamais deux serveurs sur le même port ;
- `localStorage` dépend de l'adresse (port compris) et repart donc vide à chaque lancement : `site/js/persist.js`
  recopie toutes les clés `mem.*` dans `Neutralino.storage` (fichier `.storage/mem_local.neustorage`, à côté de l'exe
  jusqu'au 18/12/2026, dans AppData depuis : « Remise à zéro ») à chaque
  écriture, et les remet au démarrage avant que l'application ne lise son profil. Dans le navigateur, rien ne change ;
- le client `neutralino.js` est chargé avec une adresse unique (`?t=…`, jamais de copie en cache portant un ancien
  jeton) ; sans jeton (page rechargée alors que le serveur l'a déjà donné), il n'est pas initialisé : pas de barre
  rouge, CBModTune reste utilisable sans ses fonctions natives (« Vérification impossible ici » sur le bouton).

Vérifié avec le binaire Linux de la même construction : deux lancements simultanés sur deux ports, aucune barre
rouge, page rechargée sans jeton sans barre rouge, profil gardé après relance sur un autre port. Le chevauchement de
ports lui-même n'est pas reproductible sous Linux (`SO_REUSEADDR` n'y permet pas deux serveurs) : c'est la lecture
du code de Neutralino et le comportement documenté de Windows qui l'expliquent.

Le profil des versions précédentes (gardé à l'adresse `127.0.0.1:47328`) n'est pas repris : il repart à zéro une fois.

## Renommage en CBModTune (18/12/2026, spec §20 point 35)

Demande de l'utilisateur : « REBRANDE POUR "CBModTune" et non plus "MEM" ». Le nom affiché change partout (fenêtre,
page, logo, messages, récap, pages du site, en-tête Nexus `Application-Name: CBModTune`, Neutralino `applicationName`,
`modes.window.title`, `description`, `cli.binaryName`), l'exe devient `CBModTune.exe`, la remise à zéro
`Reinitialiser-CBModTune.cmd` (aujourd'hui `Reinitialiser-CBModTune.bat`).

### Ce qui garde l'ancien nom, et pourquoi

| Identifiant | Pourquoi il ne change pas |
|---|---|
| clés `localStorage` `mem.*` (`mem.profile.v1`, `mem.nexus.v1`, `mem.game.v1`, `mem.downloads.v2`…) | profil, clé Nexus, dossier du jeu, cases des téléchargements : les renommer les perdrait |
| clé `Neutralino.storage` `mem_local` (fichier `.storage/mem_local.neustorage`, dans AppData depuis le 19/12/2026) | copie du profil (« Port et données ») : même raison |
| `applicationId` `mem.cyberlauncher1.launcher` | nom du dossier de la sauvegarde dans AppData ; les anciens clients refusent un manifeste d'une autre application (`manifest.applicationId !== NL_APPID`) : la mise à jour casserait |
| marque d'agent `MEM-launcher/neutralino` (`extendUserAgentWith`) | `inLauncher()` la cherche ; aucun intérêt à la changer, et rien ne la montre |
| variables `MEM_*` des scripts (`MEM_VERSION`, `MEM_OUT`, `MEM_UPDATE_BASE`, `MEM_CHANNEL`, `MEM_NEXUS_API_BASE`, `MEM_WWW`, `MEM_CHROME`) | noms internes, utilisés par d'autres scripts et par les essais |
| dossiers `downloads/ installs/ backups/ staging/ .tmp/` à côté de l'exe (et l'ancien `.storage/`) | leur nom ne dépend pas de celui de l'exe : rien à déplacer, rien de perdu |
| manifestes d'installation existants (`installs/*.json`) | format inchangé : ils restent lisibles et désinstallables par CBModTune |
| `*MEM.exe` dans `commandAllowList` (à côté de `*CBModTune.exe`) | relance d'un exe encore nommé `MEM.exe` (anciennes installations en zip, renommage impossible) |
| `/update/MEM.exe.b64` (copie de `CBModTune.exe.b64`) | ancienne adresse ; les anciens clients suivent le manifeste, la copie évite toute surprise |
| marque `MEMDONE` dans la sortie de curl | marqueur interne, jamais montré |

### Migration de l'exe installé : un clic sur « Mettre à jour » depuis l'ancien `MEM.exe`

L'ancien code (jusqu'à 00cfe9e) ne sait se mettre à jour que sous le nom `MEM.exe` : il lit `/update/manifest.json`,
télécharge `data.exe.base64URL` (désormais `CBModTune.exe.b64`), vérifie taille et SHA-256, écrit `MEM.exe.new`,
renomme l'exe en cours `MEM.exe.old`, met le nouveau en place **sous `MEM.exe`** et relance `MEM.exe`. Le reste se fait
dans le nouveau code :

1. Au démarrage, avant de lire ou d'écrire le profil (`migrateExeName`, `site/js/updater.js`, appelé en premier par
   `boot()` dans `main.js`) : en mode `embedded`, si l'exe lancé s'appelle `MEM.exe` ou « MEM (n).exe », et si
   `CBModTune.exe` n'existe pas dans son dossier, il se renomme en `CBModTune.exe` (`filesystem.move` ; Windows
   permet de renommer un programme qui tourne, comme la mise à jour le fait déjà) puis se relance sous ce nom
   (mêmes arguments, chemin écrit comme celui de lancement : `siblingPath`) et se ferme. La fenêtre affiche
   « Passage au nouveau nom, CBModTune… » pendant ce temps.
2. `CBModTune.exe` démarre : `cleanupOldExe` efface `MEM.exe.old`, `CBModTune.exe.old` et les `… (n).exe.old`
   (liste du dossier ; rien d'autre). Profil, clé Nexus, dossier du jeu, téléchargements et installations sont relus
   tels quels (voir le tableau). Résultat : `CBModTune.exe`, plus de `MEM.exe`, en un seul clic.
3. Cas particuliers : `CBModTune.exe` déjà présent → pas de renommage (l'utilisateur garde les deux ; le prochain
   « Mettre à jour » lancé depuis `MEM.exe` installe sous `CBModTune.exe` et met `MEM.exe` de côté en `.old`) ;
   renommage refusé (fichier verrouillé) → CBModTune continue sous `MEM.exe`, rien n'est perdu ; relance impossible
   après le renommage → l'application reste ouverte, le prochain lancement se fait par `CBModTune.exe`. Les anciennes
   installations en zip (`bundle`) ne sont pas renommées (l'exe Neutralino y va avec `resources.neu`) : elles
   relancent `MEM.exe`, toujours autorisé.
4. Le nouveau code accepte les deux noms pour se mettre à jour et installe toujours sous `CBModTune.exe`.

Le cache WebView2 suit le nom de l'exe (`%APPDATA%\MEM.exe` → `%APPDATA%\CBModTune.exe`) : il repart vide, ce qui ne
perd rien (le profil est dans la sauvegarde `.storage/`). L'ancien dossier reste ; `Reinitialiser-CBModTune.bat` efface les deux.

Canal dev : `publish-dev.sh` publie `CBModTune.exe.b64` (et la copie `MEM.exe.b64`) puis le manifeste dev qui pointe
vers `CBModTune.exe.b64` ; l'ancien `MEM.exe` du PC de dev suit donc le même chemin.

Essais : `tests/updater.test.mjs` (noms reconnus, chemin de relance, restes à effacer, identifiants internes gardés)
et bout en bout avec le binaire Linux (script et captures dans `~/.claude/jobs/d72c6104/tmp/rebrand/`, résultat
dans « Ce qui est vérifié »).

## Ce qui est vérifié, ce qui ne l'est pas

Vérifié sous Linux (`npm run test:all`, puis à la main) : l'exe est un PE32+ x86-64 ; `resources.neu`
contiennent ce qu'il faut ; avec le **binaire Linux** de la même version (mode `cloud`, piloté par Chromium),
le parcours complet marche : version affichée, « Déjà à jour », page HTML → « Vérification impossible »,
empreinte fausse → rien d'écrit, écriture hors des deux chemins refusée, autre commande refusée,
mise à jour → `resources.neu` remplacé, redémarrage, nouvelle version affichée.

Exe autonome (18/12/2026), avec le binaire Linux de la même construction (ressources intégrées, mêmes droits) :
`NL_RESMODE` = `embedded`, version affichée, « Déjà à jour », empreinte fausse → exe intact et rien d'écrit,
mise à jour → l'exe est remplacé par le nouveau, relancé, nouvelle version affichée, `CBModTune.exe.old` effacé.
(Sous Linux, la relance automatique bute sur le bit « exécutable » du fichier écrit ; Windows n'en a pas.
Le test vérifie qu'elle vise le bon fichier, puis relance à sa place.)

Renommage en CBModTune (18/12/2026), avec les binaires Linux de trois constructions (ancien code 00cfe9e en
0.1.0+aaaaaaa, nouveau en 0.1.0+bbbbbbb, canal dev en 0.1.0+ccccccc-dev) et un faux `/update/` local (scripts
`e2e-migration.mjs`, `e2e-variante.mjs` et captures dans `~/.claude/jobs/d72c6104/tmp/rebrand/`) : ancien `MEM.exe`,
profil rempli (nom, clé Nexus factice, mod décoché), `installs/`, `backups/`, `downloads/` présents → un clic
« Mettre à jour » → l'ancien code met le nouvel exe sous `MEM.exe` (`MEM.exe.old` = l'ancien) → au démarrage, le
nouveau code se renomme en `CBModTune.exe` et se relance seul (le processus `MEM.exe` se ferme) → `CBModTune.exe`
seul dans le dossier, `MEM.exe.old` effacé, version 0.1.0+bbbbbbb, titre et logo CBModTune (titre de fenêtre de l'exe
vérifié dans ses ressources), profil et clé gardés, `installs/ backups/ downloads/` identiques octet par octet,
« Déjà à jour », aucune erreur JS. Puis mise à jour suivante depuis `CBModTune.exe` → remplacé, relancé, version
suivante, `.old` effacé. Même parcours sur le canal dev (`COMPUTERNAME=DESKTOP-IV1TLLB`, `/update/dev/`).
« MEM (1).exe » → renommé et relancé ; `.old` des deux noms effacés, autre `.old` gardé. Limite connue sous Linux :
le fichier écrit par la mise à jour n'a pas le bit exécutable, donc la relance faite par l'**ancien** code échoue ;
le test fait `chmod` puis lance `MEM.exe` comme l'ancien code l'aurait fait. La relance faite par le **nouveau** code
après le renommage, elle, marche aussi sous Linux (le renommage garde le bit). Non vérifié : le renommage d'un exe
en cours d'exécution sous Windows (comportement documenté, déjà utilisé par la mise à jour) et `Reinitialiser-CBModTune.bat`
(pas de Windows ni de wine ici : relu ligne à ligne et vérifié par `tests/reset.test.mjs`).

Remise à zéro et sauvegarde dans AppData (19/12/2026, spec §20 point 40), binaire Linux embarqué lancé sous le nom
`CBModTune.exe` (`--mode=cloud`, dossier « app dossier » avec une espace, lancé depuis un autre dossier courant,
`XDG_DATA_HOME` d'essai ; script `/tmp/e2e-reset/t.mjs`) : ancienne sauvegarde à côté de l'exe (nom « Ancien Profil »,
langue FR, dossier du jeu, compte Nexus) → reprise : nom, langue, dossier du jeu et compte affichés, sauvegarde à
`$XDG_DATA_HOME/mem.cyberlauncher1.launcher/.storage/mem_local.neustorage`, ancienne renommée `.migre`, plus rien écrit
à côté de l'exe ni dans le dossier courant ; ligne « Sauvegarde » = ce chemin exact, « Dossier » = celui de l'exe ;
nom, dossier du jeu, clé factice et FR remplis puis **Tout réinitialiser** : confirmation, ancien processus fermé,
relance sur un autre port, sauvegarde réécrite `{}`, ancienne et `.migre` effacées ; après relance : anglais,
« My profile », dossier du jeu « not set », champ de clé Nexus vide, sauvegarde sans rien de l'ancien profil ;
`installs/`, `backups/`, `downloads/` identiques (empreintes) ; aucune erreur JS.

Options pendant Installer et fichiers déjà présents (18/12/2026, spec §20 point 38), binaire Linux d'essai (faux Nexus
servant de vraies archives zip, script `main.mjs` et captures dans `~/.claude/jobs/d72c6104/tmp/install-choix/`) :
`downloads/` contient déjà « AI Companions 1.0.zip » (bonne taille) et un « AIC Pocket voices.zip » d'une autre taille,
sans aucun état CBModTune → premier Installer : liste Nexus lue, étape « Installation : options » avec AI Companions
seul (ses outils n'ont qu'un fichier), principal « Déjà téléchargé », Pocket « À télécharger » (pas adopté), aucune
demande de lien avant « Continuer », rien d'écrit dans le jeu ; « J'ai déjà ce fichier » (appelé par
`importOwnFile`) : archive tronquée refusée (« il fait 50 octets, Nexus annonce 164 octets », rien copié), bonne
archive copiée dans `downloads/` (original laissé) et montrée « Déjà téléchargé », cochée ; « Continuer » → liens
demandés seulement pour les outils et Pocket, **aucun pour le principal adopté ni pour le fichier donné** ; installé ;
fenêtre des fichiers : « Déjà dans le jeu » ; Tout annuler puis Installer → **pas d'étape** et rien demandé à Nexus ;
nouveau fichier sur Nexus (liste de plus d'un jour) → l'étape revient, seul le nouveau fichier « Nouveau » ;
« Annuler » → rien d'écrit ; « Je l'ai déjà installé moi-même » → « Installer 6 » devient « Installer 3 », Installer
n'installe que les outils, rien demandé à Nexus pour AI Companions, récap sans outil « manque », ligne « Installé par
toi » ; aucune demande pour l'outil hors du jeu `aic-local-llm` (sans lien Nexus) ; 1440 et 390 px sans débordement ;
aucune erreur JS. Non vérifié : `os.showOpenDialog` réel sous Windows (la fenêtre native ne se pilote pas).

Non vérifié : l'exe Windows lui-même (pas de Windows ici), en particulier WebView2, la relance par `cmd.exe`
et le renommage de l'exe en cours
d'exécution (comportement documenté de Windows, utilisé par d'autres outils qui se mettent à jour seuls).

## Limites

- **Pas de signature** : la mise à jour passe en HTTP sur l'adresse Tailscale privée. L'empreinte SHA-256 détecte
  un fichier abîmé ou incomplet, **pas** un serveur ou un réseau malveillant (qui changerait aussi le manifeste).
  La sécurité repose sur le réseau Tailscale. Une vraie signature (clé publique dans l'exe) serait la suite.
- `CBModTune.exe` se met à jour en entier (binaire compris). Les anciennes installations en zip ne remplacent que leurs
  ressources : pour passer à l'exe unique, il faut télécharger `CBModTune.exe` une fois.
- Chaque mise à jour télécharge l'exe entier (~3 Mo, ~4 Mo en base64).
- WebView2 garde son cache dans `%APPDATA%\CBModTune.exe` (`%APPDATA%\MEM.exe` pour un exe lancé sous l'ancien nom ;
  ce n'est qu'un cache) ; la sauvegarde (profil, clé Nexus, dossier du jeu) est dans
  `%APPDATA%\mem.cyberlauncher1.launcher\.storage\` ; Neutralino garde la taille de la fenêtre dans `.tmp/`, à côté
  de l'exe. Les mods téléchargés vont dans `downloads/`, les manifestes dans
  `installs/`, les sauvegardes dans `backups/`, le travail d'installation dans `staging/`, à côté de l'exe. Dans le
  jeu, seulement ce que le bouton Installer a annoncé (son nombre) et que le récap détaille, fichier par fichier.
- Exe non signé (SmartScreen au premier lancement) ; pas d'installeur ni de raccourci créé ; Windows x64 seulement
  (les autres binaires construits ne sont pas livrés).
