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

Prérequis : node ≥ 18 (npx), git, zip, accès réseau la première fois (CLI et binaires Neutralino).
Le script est idempotent : il repart de zéro à chaque fois, sauf `bin/` (binaires téléchargés une fois par version).

Étapes :

1. `bin/` : binaires Neutralino de la version `cli.binaryVersion` (`neu update` si absents ; non commités).
2. `build/launcher/` : copie de `site/` + `version.json` + `neutralino.config.json` portant la version.
   `site/` n'est jamais modifié.
3. `neu build` dans cette copie, puis sorties dans `dist/launcher/` :

| Fichier | Rôle |
|---|---|
| `MEM-launcher-win-x64.zip` | `MEM/MEM.exe` + `MEM/resources.neu` : à dézipper, puis double-clic sur `MEM.exe` |
| `resources.neu` | les ressources seules (format asar de Neutralino : `site/` + config) |
| `resources.neu.b64` | les mêmes en base64 : c'est ce fichier que le launcher télécharge (voir plus bas) |
| `manifest.json` | manifeste de mise à jour |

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
    "size": 599008,
    "resourcesBase64URL": "http://100.117.232.60:8328/update/resources.neu.b64",
    "download": "MEM-launcher-win-x64.zip"
  }
}
```

Le champ `version` reste au premier niveau (lu aussi par la page de téléchargement).

## Publication attendue

| Adresse | Fichier |
|---|---|
| `/download/MEM-launcher-win-x64.zip` | le zip |
| `/update/manifest.json` | `dist/launcher/manifest.json` |
| `/update/resources.neu` | `dist/launcher/resources.neu` |
| `/update/resources.neu.b64` | `dist/launcher/resources.neu.b64` (**indispensable** au launcher) |
| `/prototype/version.json` | `version.json` de la même construction (pour le bouton côté navigateur) |

Les quatre fichiers de mise à jour viennent **de la même construction** (l'empreinte du manifeste doit
correspondre). Le manifeste est publié en dernier.

## Utiliser sous Windows

- Windows 10 ou 11, x64. Le launcher utilise **WebView2** (Edge), présent sur Windows 11 et sur Windows 10 à jour ;
  sinon installer « WebView2 Runtime Evergreen » de Microsoft.
- Dézipper où l'on veut (un dossier où l'utilisateur peut écrire, pas `C:\Program Files`), lancer `MEM.exe`.
- L'exe n'est pas signé : SmartScreen peut afficher « Windows a protégé votre ordinateur » → « Informations
  complémentaires » → « Exécuter quand même ».
- Fenêtre 1440×900, redimensionnable (minimum 900×600), taille et position mémorisées.
- Les liens externes (page Nexus) s'ouvrent dans le navigateur par défaut.

## Le bouton « Mettre à jour »

Code : `site/js/updater.js` (importé par `main.js`). Le bouton est dans la barre du haut ; la version actuelle
est en texte faible à côté et dans l'infobulle.

### Dans le launcher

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

- `nativeAllowList` : `app.exit`, `os.execCommand`, `net.request`, `filesystem.writeBinaryFile`, `filesystem.move`.
  Tout le reste de l'API native est refusé.
- `filesystemScopes` : écriture autorisée sur **deux chemins seulement**, `<dossier de l'app>/resources.neu` et
  `resources.neu.new` ; aucune lecture de fichier.
- `commandAllowList` : seul un programme dont le nom finit par `MEM.exe` peut être lancé ; les commandes avec
  `;`, `|`, `&`, `>`, `$`… sont refusées.
- `tokenSecurity: one-time` : un autre client (navigateur) ne peut pas utiliser l'API native.
- Serveur local sur `127.0.0.1:47328` (port fixe, pour que le profil enregistré dans le navigateur intégré
  survive aux relances).

## Ce qui est vérifié, ce qui ne l'est pas

Vérifié sous Linux (`npm run test:all`, puis à la main) : l'exe est un PE32+ x86-64 ; le zip et `resources.neu`
contiennent ce qu'il faut ; avec le **binaire Linux** de la même version (mode `cloud`, piloté par Chromium),
le parcours complet marche : version affichée, « Déjà à jour », page HTML → « Vérification impossible »,
empreinte fausse → rien d'écrit, écriture hors des deux chemins refusée, autre commande refusée,
mise à jour → `resources.neu` remplacé, redémarrage, nouvelle version affichée.

Non vérifié : l'exe Windows lui-même (pas de Windows ici), en particulier WebView2, la relance par `cmd.exe`
et la reprise du port 47328 par la nouvelle instance au redémarrage.

## Limites

- **Pas de signature** : la mise à jour passe en HTTP sur l'adresse Tailscale privée. L'empreinte SHA-256 détecte
  un fichier abîmé ou incomplet, **pas** un serveur ou un réseau malveillant (qui changerait aussi le manifeste).
  La sécurité repose sur le réseau Tailscale. Une vraie signature (clé publique dans l'exe) serait la suite.
- La mise à jour ne remplace que les ressources (`site/` + configuration). Changer de version de Neutralino,
  le nom de l'exe ou les droits natifs du binaire demande de retélécharger le zip.
- WebView2 garde son profil (stockage du navigateur intégré, cache) dans `%APPDATA%\MEM.exe` ; Neutralino garde
  la taille de la fenêtre dans `.tmp/` à côté de l'exe. Rien d'autre n'est écrit, et rien dans le jeu.
- Si le port 47328 est déjà pris, le launcher ne démarre pas (message d'erreur Neutralino).
- Exe non signé (SmartScreen) ; pas d'installeur ; Windows x64 seulement (les autres binaires construits ne sont pas livrés).
