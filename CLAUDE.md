# CYBERLAUNCHER1 — MEM (Mod Experience Manager), prototype web

- **Spec** : `docs/cahier-des-charges.md` (source de vérité). Les invariants UX du §3 ne se négocient pas.
- **Code** : `site/` (statique, sans build). Moteur pur dans `site/engine/engine.js` ; l'UI (`site/js/main.js`) ne recalcule rien elle-même.
- **Tests** : `npm test` doit passer avant chaque commit.
- **Publier** : `publier-site.sh CYBERLAUNCHER1 site` → http://100.117.232.60:8328/
- **Données** : catalogue fictif (`fixture: true`). Ne jamais présenter de compatibilité, de version ou de score comme réels.
  Pas de scraping Nexus ni d'analyse automatisée de leurs données (§12).
- **Aucune installation** : rien n'écrit dans le jeu ; le plan est en lecture seule.
- **Commits** : toute passe (auto ou manuelle) se termine par un commit dont le message dit le type de passe.
  Ne rien pousser sans demande explicite.
