# Launcher Windows (Neutralinojs)

Le prototype de `site/` est aussi livré en application Windows : une fenêtre native (WebView2) qui affiche
exactement les mêmes fichiers, avec un bouton **Mettre à jour** en haut à droite.
Comme le prototype web, le launcher **n'écrit rien dans le jeu** et n'installe aucun mod.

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
| `MEM.exe` | **l'application en un seul fichier** (ressources intégrées) : on la télécharge et on double-clique |
| `MEM.exe.b64` | le même en base64 : c'est ce que télécharge le bouton Mettre à jour de `MEM.exe` |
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
    "exe": { "name": "MEM.exe", "sha256": "<empreinte de MEM.exe>", "size": 3104768,
             "base64URL": "http://100.117.232.60:8328/update/MEM.exe.b64" },
    "download": "MEM.exe"
  }
}
```

Le champ `version` reste au premier niveau (lu aussi par la page de téléchargement).

## Publication attendue

| Adresse | Fichier |
|---|---|
| `/download/MEM.exe` | l'exe autonome |
| `/download/MEM-sources.zip` | le code source du commit publié (fait par `build-web.sh`) |
| `/update/MEM.exe.b64` | `dist/launcher/MEM.exe.b64` (**indispensable** à `MEM.exe`) |
| `/update/manifest.json` | `dist/launcher/manifest.json` |
| `/update/resources.neu` | `dist/launcher/resources.neu` |
| `/update/resources.neu.b64` | `dist/launcher/resources.neu.b64` (anciennes installations en zip) |
| `/prototype/version.json` | `version.json` de la même construction (pour le bouton côté navigateur) |

Les fichiers de mise à jour viennent **de la même construction** (l'empreinte du manifeste doit
correspondre). Le manifeste est publié en dernier.

## Utiliser sous Windows

- Windows 10 ou 11, x64. Le launcher utilise **WebView2** (Edge), présent sur Windows 11 et sur Windows 10 à jour ;
  sinon installer « WebView2 Runtime Evergreen » de Microsoft.
- Télécharger `MEM.exe`, le ranger dans un dossier où l'utilisateur peut écrire (par ex. `Documents\MEM`, pas
  `C:\Program Files`), double-cliquer. **Garder le nom `MEM.exe`** : c'est ce fichier que la mise à jour remplace.
- Premier lancement (exe non signé), expliqué sur la page de téléchargement : le navigateur peut dire que le fichier
  n'est pas souvent téléchargé → « Conserver » ; SmartScreen « Windows a protégé votre ordinateur » →
  « Informations complémentaires » → « Exécuter quand même » ; si rien ne s'ouvre : Propriétés → « Débloquer ».
- Fenêtre 1440×900, redimensionnable (minimum 900×600), taille et position mémorisées.
- Les liens externes (page Nexus) s'ouvrent dans le navigateur par défaut.

## Le bouton « Mettre à jour »

Code : `site/js/updater.js` (importé par `main.js`). Le bouton est dans la barre du haut ; la version actuelle
est en texte faible à côté et dans l'infobulle.

### Dans le launcher

Deux cas, selon `NL_RESMODE` :

- **`embedded`** (`MEM.exe` autonome, cas normal) : Neutralino lit **uniquement** les ressources intégrées à l'exe
  (vérifié dans `resources.cpp` de la 6.11 : le mode intégré passe avant `resources.neu`), donc on remplace l'exe
  entier. Après la vérification (étapes 1 à 3 ci-dessous, sur `data.exe` et `MEM.exe.b64`) : écriture de
  `MEM.exe.new`, l'exe en cours est renommé `MEM.exe.old` (Windows permet de renommer un programme qui tourne, pas de
  l'écraser), `MEM.exe.new` devient `MEM.exe`, relance. Si la mise en place échoue, l'ancien exe est remis.
  `MEM.exe.old` est effacé au lancement suivant. Si le fichier lancé ne s'appelle pas `MEM.exe` (un navigateur peut
  l'avoir enregistré en « MEM (1).exe »), le bouton demande de le renommer.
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
5. **Redémarrage…** : relance de `MEM.exe` avec les mêmes arguments, puis fermeture.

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

## Ce que le launcher a le droit de faire (`neutralino.config.json`)

- `nativeAllowList` : `app.exit`, `os.execCommand`, `net.request`, `filesystem.writeBinaryFile`, `filesystem.move`,
  `filesystem.remove`.
  Tout le reste de l'API native est refusé.
- `filesystemScopes` : écriture autorisée sur **cinq chemins seulement** du dossier de l'exe : `MEM.exe`,
  `MEM.exe.new`, `MEM.exe.old`, `resources.neu`, `resources.neu.new` ; aucune lecture de fichier.
- `commandAllowList` : seul un programme dont le nom finit par `MEM.exe` peut être lancé ; les commandes avec
  `;`, `|`, `&`, `>`, `$`… sont refusées.
- `tokenSecurity: one-time` : un autre client (navigateur) ne peut pas utiliser l'API native.
- `nativeAllowList` comprend aussi `storage.getData` et `storage.setData` (profil gardé, voir ci-dessous) et
  `os.getEnv` (nom du PC, pour le canal dev).

## Canal dev : le même bouton, sur le PC du développeur

Il n'y a qu'un bouton « Mettre à jour ». Dans l'application, si le nom Windows du PC (`COMPUTERNAME`, lu par
`os.getEnv`, droit ajouté pour cela) est dans `DEV_PCS` de `site/js/updater.js` (aujourd'hui `DESKTOP-IV1TLLB`,
comparé sans casse en confondant 1 / I / l, le nom ayant été relevé sur une capture), ce bouton installe la
**dernière construction du dossier de développement** (canal dev, `/update/dev/manifest.json`), même non commitée
ni publiée. Sur tout autre PC, il installe la version publiée (`/update/manifest.json`). L'infobulle du bouton le
dit sur le PC de dev. Ce n'est pas une protection, seulement un aiguillage.

- Côté serveur : `bash scripts/publish-dev.sh` construit l'état actuel du dossier (`MEM_CHANNEL=dev`, version
  `<version>+<commit>-dev.<horodatage UTC>`) dans `dist/launcher-dev/` et le met en ligne sous `/update/dev/`
  (`MEM.exe.b64` puis `manifest.json`), sans toucher au canal normal ni au reste du site.
- Même parcours que la mise à jour normale : empreinte et taille vérifiées, remplacement de l'exe, relance.
- `scripts/publish.sh` efface `dist/launcher-dev/` : après une publication normale, le canal dev = le canal normal.

Vérifié avec le binaire Linux (COMPUTERNAME simulé, version précédente à deux boutons ; l'aiguillage est le même) :
reconnaissance du nom, installation du canal dev, relance, nouvelle version affichée, ancien exe effacé.

## Remise à zéro « premier lancement »

`scripts/Reinitialiser-MEM.cmd` (fins de ligne CRLF, `.gitattributes`), publié sur `/download/` à côté de `MEM.exe`.
Posé à côté de l'exe et lancé : il montre ce qu'il va effacer, demande O / N (`/oui` pour ne rien demander), refuse si
MEM est ouvert, puis efface `.storage\` (profil, clé Nexus), `.tmp\` (profil WebView2 `chromedata`, état de la
fenêtre) et les restes d'une mise à jour (`MEM.exe.old`, `MEM.exe.new`, `resources.neu.new`). Ne touche ni au jeu,
ni à `MEM.exe`, ni aux mods téléchargés. Repris de la session locale du 18/12/2026, où il visait l'exe Tauri
(dossiers sous `%LOCALAPPDATA%`) ; adapté ici à Neutralino, qui range tout à côté de l'exe (`dataLocation: app`).

## Port et données (correctif NE_CL_IVCTOKN, 18/12/2026)

Symptôme signalé sous Windows : barre rouge « NE_CL_IVCTOKN: Neutralinojs application cannot connect with the
framework core using NL_TOKEN ». Cause : le port était fixe (47328) et le serveur de Neutralino ouvre son port avec
`set_reuse_addr(true)` (vérifié dans `server/neuserver.cpp` de la 6.11). Sous Windows, cette option laisse une
deuxième instance prendre le même port (MEM lancé deux fois, ou relance après mise à jour pendant que l'ancienne
instance se ferme) : la fenêtre parle alors au mauvais serveur, son jeton est refusé.

Correctif :
- `"port": 0` : un port libre différent à chaque lancement, donc jamais deux serveurs sur le même port ;
- `localStorage` dépend de l'adresse (port compris) et repart donc vide à chaque lancement : `site/js/persist.js`
  recopie toutes les clés `mem.*` dans `Neutralino.storage` (fichier dans `.storage/`, à côté de l'exe) à chaque
  écriture, et les remet au démarrage avant que l'application ne lise son profil. Dans le navigateur, rien ne change ;
- le client `neutralino.js` est chargé avec une adresse unique (`?t=…`, jamais de copie en cache portant un ancien
  jeton) ; sans jeton (page rechargée alors que le serveur l'a déjà donné), il n'est pas initialisé : pas de barre
  rouge, MEM reste utilisable sans ses fonctions natives (« Vérification impossible ici » sur le bouton).

Vérifié avec le binaire Linux de la même construction : deux lancements simultanés sur deux ports, aucune barre
rouge, page rechargée sans jeton sans barre rouge, profil gardé après relance sur un autre port. Le chevauchement de
ports lui-même n'est pas reproductible sous Linux (`SO_REUSEADDR` n'y permet pas deux serveurs) : c'est la lecture
du code de Neutralino et le comportement documenté de Windows qui l'expliquent.

Le profil des versions précédentes (gardé à l'adresse `127.0.0.1:47328`) n'est pas repris : il repart à zéro une fois.

## Ce qui est vérifié, ce qui ne l'est pas

Vérifié sous Linux (`npm run test:all`, puis à la main) : l'exe est un PE32+ x86-64 ; `resources.neu`
contiennent ce qu'il faut ; avec le **binaire Linux** de la même version (mode `cloud`, piloté par Chromium),
le parcours complet marche : version affichée, « Déjà à jour », page HTML → « Vérification impossible »,
empreinte fausse → rien d'écrit, écriture hors des deux chemins refusée, autre commande refusée,
mise à jour → `resources.neu` remplacé, redémarrage, nouvelle version affichée.

Exe autonome (18/12/2026), avec le binaire Linux de la même construction (ressources intégrées, mêmes droits) :
`NL_RESMODE` = `embedded`, version affichée, « Déjà à jour », empreinte fausse → exe intact et rien d'écrit,
mise à jour → l'exe est remplacé par le nouveau, relancé, nouvelle version affichée, `MEM.exe.old` effacé.
(Sous Linux, la relance automatique bute sur le bit « exécutable » du fichier écrit ; Windows n'en a pas.
Le test vérifie qu'elle vise le bon fichier, puis relance à sa place.)

Non vérifié : l'exe Windows lui-même (pas de Windows ici), en particulier WebView2, la relance par `cmd.exe`
et le renommage de l'exe en cours
d'exécution (comportement documenté de Windows, utilisé par d'autres outils qui se mettent à jour seuls).

## Limites

- **Pas de signature** : la mise à jour passe en HTTP sur l'adresse Tailscale privée. L'empreinte SHA-256 détecte
  un fichier abîmé ou incomplet, **pas** un serveur ou un réseau malveillant (qui changerait aussi le manifeste).
  La sécurité repose sur le réseau Tailscale. Une vraie signature (clé publique dans l'exe) serait la suite.
- `MEM.exe` se met à jour en entier (binaire compris). Les anciennes installations en zip ne remplacent que leurs
  ressources : pour passer à l'exe unique, il faut télécharger `MEM.exe` une fois.
- Chaque mise à jour télécharge l'exe entier (~3 Mo, ~4 Mo en base64).
- WebView2 garde son cache dans `%APPDATA%\MEM.exe` ; Neutralino garde la taille de la fenêtre dans `.tmp/` et le
  profil de MEM dans `.storage/`, à côté de l'exe. Rien d'autre n'est écrit, et rien dans le jeu.
- Exe non signé (SmartScreen au premier lancement) ; pas d'installeur ni de raccourci créé ; Windows x64 seulement
  (les autres binaires construits ne sont pas livrés).
