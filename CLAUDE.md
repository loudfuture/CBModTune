# CYBERLAUNCHER1 — CBModTune (anciennement MEM, Mod Experience Manager), launcher Windows

- **Spec** : `docs/cahier-des-charges.md` (source de vérité). Les invariants UX du §3 ne se négocient pas.
- **Desktop uniquement** (choix de l'utilisateur, 18/12/2026) : plus de version navigateur publiée. `site/` est
  l'interface embarquée dans `CBModTune.exe` ; le mode navigateur ne sert plus qu'aux tests Playwright et aux captures.
- **Code** : `site/` (statique, sans build). Moteur pur dans `site/engine/engine.js` ; l'UI (`site/js/main.js`) ne recalcule rien elle-même.
- **Tests** : `npm test` doit passer avant chaque commit.
- **Publier** : `scripts/publish.sh` (depuis le dépôt principal) → http://100.117.232.60:8328/
  Construit le launcher si `scripts/build-launcher.sh` existe, assemble `dist/www/` (`scripts/build-web.sh`), puis
  `publier-site.sh CYBERLAUNCHER1 dist/www`. Site publié : `/` accueil à un bouton (sources dans `landing/`),
  `/download/` présentation, `CBModTune.exe` (exe unique) et `CBModTune-sources.zip` (
  captures dans `landing/img/`, à refaire avec `npm run screens` quand l'interface change),
  `/update/` `manifest.json` + `CBModTune.exe.b64` (+ `MEM.exe.b64`, copie pour les anciens clients) + `resources.neu` (+ `.b64`) lus par le bouton Mettre à jour du launcher. `dist/` n'est pas versionné.
- **Launcher Windows** : Neutralinojs ; `bash scripts/build-launcher.sh` produit `dist/launcher/` (`CBModTune.exe` autonome,
  `CBModTune.exe.b64`, `resources.neu(.b64)` pour les anciennes installations en zip, `manifest.json`) ; construction, mise à jour et limites dans `docs/launcher.md`.
  Canal dev : `bash scripts/publish-dev.sh` met l'état actuel du dossier sous `/update/dev/` ; sur le PC
  `DESKTOP-IV1TLLB`, le bouton « Mettre à jour » installe ce canal (ailleurs : la version publiée).
- **Nom : CBModTune** (spec §20 point 35, ancien nom MEM). Ne jamais renommer les identifiants internes : clés `mem.*`,
  `mem_local`, `applicationId` `mem.cyberlauncher1.launcher`, marque `MEM-launcher/neutralino`, variables `MEM_*`,
  dossiers à côté de l'exe, manifestes. Un ancien `MEM.exe` mis à jour se renomme seul en `CBModTune.exe`
  (`migrateExeName`, `site/js/updater.js`) ; liste et raisons dans `docs/launcher.md` « Renommage en CBModTune ».
- **Exe de bureau (reprise par un autre LLM)** : `docs/fiche-technique-desktop.md` (état, choix et raisons, cahier de l'exe).
- **Données** : catalogue fictif (`fixture: true`). Plus de mention « démo » dans l'interface (choix de l'utilisateur, 18/12/2026) ;
  ne jamais affirmer qu'une compatibilité, une version ou un score est vérifié (la page de téléchargement dit « pas encore vérifiées »).
  Pas de scraping Nexus ni d'analyse automatisée de leurs données (§12).
- **Installation réelle, seulement dans CBModTune.exe, avec garde-fous** (spec §20 points 30 et 32) : un clic sur Installer
  (barre d'action) télécharge, prépare, retire ce qui n'est plus choisi puis copie, sans confirmation ; rien n'est écrit
  dans le jeu avant que tout soit préparé, et une fenêtre arrête tout s'il y a un problème ; sauvegarde de tout fichier remplacé (`backups/`), manifeste
  (`installs/`), désinstallation exacte ; jamais d'écriture hors du dossier du jeu choisi et du dossier de CBModTune (seule la
  sauvegarde du profil, écrite par Neutralino, est dans `%APPDATA%\mem.cyberlauncher1.launcher`, spec §20 point 40), jamais
  d'effacement hors du manifeste, jeu fermé. Le navigateur n'installe rien. Détails : `docs/launcher.md` « Installation dans le jeu ».
- **Barre d'action** (spec §20 point 32) : un seul bouton Installer dont le libellé et le nombre disent l'écart entre
  les choix de CBModTune et le jeu (« Installer (N) », « Installer en + (N) », « Réinstaller (N) », « ✓ Installé » + « Jouer ») ;
  calcul pur dans `site/js/sync-core.js`. Ne pas ajouter de phrase « à jour » : les boutons suffisent.
- **GitHub** : https://github.com/loudfuture/CBModTune (public, remote `origin`, compte `gh` connecté sur ce serveur).
  L'exe va dans une **Release** (`gh release create v<version avec - au lieu de +> dist/launcher/<exe>`), jamais dans le
  code. La mise à jour automatique reste servie par le VPS (`/update/`). Bouton « Page GitHub » à côté de « Mettre à jour ».
  **Pousser sur GitHub après chaque passe, sans demander** (consigne de l'utilisateur, 18/12/2026, obligatoire) :
  `git push origin main` après le commit ; quand l'exe a été republié sur le VPS, créer aussi la release.
- **Commits** : toute passe (auto ou manuelle) se termine par un commit dont le message dit le type de passe.
  Pousser sur `origin` (GitHub) après chaque commit : autorisé et obligatoire (voir GitHub ci-dessus).
