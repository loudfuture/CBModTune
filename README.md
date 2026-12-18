<div align="center">

# CBModTune

### Tu choisis l'expérience. Il choisit les mods.

Le launcher Cyberpunk 2077 qui compose le meilleur combo de mods,<br>l'installe et lance le jeu.

**[Télécharger pour Windows](https://github.com/loudfuture/CBModTune/releases/latest)**

Windows 10 et 11 · un seul fichier · rien à installer

</div>

![CBModTune : une page de module](landing/img/launcher-module.png)

## L'idée

Les gestionnaires de mods installent ce que tu leur donnes.
**CBModTune part de ce que tu veux vivre** : des rues plus vivantes, des combats plus durs, une image de cinéma.
Il garde les mods qui se complètent, écarte les doublons et ceux qui se disputent, et te dit pourquoi.

## Un bouton qui dit la vérité

```mermaid
flowchart LR
    A["Tu choisis"] --> B["Installer (12)"]
    B --> C["✓ Installé · Jouer"]
    C -- "tu changes un choix" --> D["Réinstaller (2)"]
    D --> C
```

Le chiffre, c'est l'écart entre tes choix et ton jeu. Vert : ton jeu est exactement ce que tu as choisi.

## Pourquoi lui faire confiance

- **Tout est réversible.** Chaque fichier remplacé est sauvegardé ; « Tout annuler » rend le jeu comme avant.
- **Ton compte Nexus.** Premium ou gratuit, par l'API officielle ; ta clé reste sur ton PC.
- **Il dit quand il ne sait pas.** Les notes et compatibilités ne sont pas encore vérifiées sur chaque version du jeu : il le dit, et montre ce qui sera copié, et où.

## Démarrer

1. [Télécharge l'exe](https://github.com/loudfuture/CBModTune/releases/latest) et range-le dans un dossier à toi.
2. Lance-le : ESSENTIALS et l'image Beau sont déjà choisis pour toi.
3. Dans Réglages : ta clé Nexus et le dossier du jeu. Puis **Installer**, puis **Jouer**.

Les mises à jour se font depuis le launcher.

<details>
<summary>Windows bloque le premier lancement ?</summary>

L'exe n'est pas encore signé. Une seule fois :
- **Navigateur** : liste des téléchargements, trois points, **Conserver**.
- **Windows** : « Windows a protégé votre ordinateur » → **Informations complémentaires** → **Exécuter quand même**.
- Rien ne s'ouvre : clic droit sur l'exe → **Propriétés** → **Débloquer**.

Pour repartir de zéro : `Reinitialiser-CBModTune.cmd` (dans la release), à côté de l'exe.
</details>

<details>
<summary>Voir d'autres écrans</summary>

![Presets](landing/img/launcher-presets.png)
![Graphismes](landing/img/launcher-graphismes.png)
</details>

---

<sub>[Développer](docs/developpement.md) · [Cahier des charges](docs/cahier-des-charges.md) · [Launcher et mises à jour](docs/launcher.md)</sub>
