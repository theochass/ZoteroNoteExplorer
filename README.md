# Note Explorer pour Zotero

Un explorateur de notes indépendantes dans Zotero, à la manière de Notational Velocity et de nvALT : un seul champ pour chercher et pour créer, une liste filtrée à chaque frappe, et l'éditeur de notes de Zotero à côté.

![L'onglet Notes : champ de recherche, liste filtrée et éditeur](docs/images/explorer.png)

## Installation

Il faut Zotero 10.

1. Récupérer `ZoteroNoteExplorer-0.2.0.xpi` (dossier `dist/` après construction, voir plus bas).
2. Dans Zotero : **Outils → Extensions**, roue dentée, **Install Plugin From File…**, puis choisir le fichier.

L'explorateur s'ouvre ensuite par **Outils → Explorateur de notes**, par le bouton en forme de note à droite de la barre d'onglets, ou par ⇧⌘E (Ctrl+Maj+E sous Windows et Linux).

## Utilisation

L'explorateur est un onglet « Notes ». Il liste les notes indépendantes de la bibliothèque, c'est-à-dire celles qui ne sont rattachées à aucun document. Les notes filles et celles de la corbeille n'y figurent pas.

Tout part du champ en haut :

- **Chercher** : la liste se réduit à chaque frappe aux notes qui contiennent tous les mots tapés, dans le titre, le texte ou les marqueurs. Les passages trouvés sont surlignés.
- **Ouvrir** : si un titre commence par le texte tapé, cette note est sélectionnée et affichée. ↵ place le curseur dans son texte.
- **Créer** : si aucune note n'est sélectionnée, ↵ crée une note dont le titre est le texte tapé, et place le curseur dessous.

La note affichée est modifiable sur place ; c'est l'éditeur habituel de Zotero, avec ses marqueurs et ses connexes, et l'enregistrement est automatique. Une note en cours de modification reste dans la liste même si elle ne correspond plus à la recherche.

### Recherche

| Saisie | Résultat |
| --- | --- |
| `carnet bord` | notes contenant les deux mots, où qu'ils soient |
| `"carnet de bord"` | notes contenant l'expression exacte |
| `oeuvre`, `eckmuhl`, `l'ete` | trouvent aussi « œuvre », « Eckmühl », « l’été » : casse, accents et typographie sont ignorés |

Un mot est trouvé même au milieu d'un autre : `lecture` trouve « relecture ». Les notes dont le titre correspond passent avant celles où seul le texte correspond.

### Raccourcis

| Touche | Action |
| --- | --- |
| ⇧⌘E | ouvrir l'explorateur ou y revenir |
| ⌘L | aller au champ de recherche, depuis la liste comme depuis l'éditeur |
| ↑ ↓ | parcourir la liste sans quitter le champ |
| ↵ | modifier la note sélectionnée, ou créer la note |
| Tab | passer du champ à l'éditeur, quand une note est sélectionnée |
| Échap | depuis l'éditeur : retour au champ ; dans le champ : effacer la recherche |
| Suppr ou ⌫ | dans la liste : mettre la note à la corbeille, après confirmation |
| ⌘ + molette | agrandir ou réduire le texte sous le pointeur |

Sous Windows et Linux, Ctrl remplace ⌘.

### Taille du texte

⌘ (ou Ctrl) avec la molette, ou un pincement au trackpad, change la taille du texte qui se trouve sous le pointeur : celui de la liste et du champ de recherche, ou celui de la note. Les deux tailles sont indépendantes et mémorisées. « Rétablir la taille du texte », dans le menu ⋯, revient à la taille normale.

Ce réglage est propre à l'explorateur : la taille de police des notes choisie dans Zotero ne change pas.

### Options

Le bouton ⋯ à droite du champ propose :

- le tri par date de modification, par date de création ou par titre ;
- la disposition, liste à gauche ou liste en haut ;
- « Afficher les extraits » : décoché, la liste ne montre plus que les titres et les dates, comme la barre latérale de nvALT. La recherche porte toujours sur le texte ;
- le choix de la bibliothèque, s'il y en a plusieurs. Une bibliothèque de groupe en lecture seule peut être consultée, pas modifiée.

La séparation entre la liste et l'éditeur se déplace à la souris. Un clic droit sur une note permet de l'afficher dans la bibliothèque, de l'ouvrir dans une fenêtre séparée ou de la mettre à la corbeille.

![Liste de titres seuls, extraits masqués](docs/images/explorer-titres.png)

![Disposition « liste en haut »](docs/images/explorer-liste-en-haut.png)

## Limites

- Seules les notes indépendantes sont listées, une bibliothèque à la fois.
- La recherche porte sur le texte des notes ; les images et les annotations insérées ne sont pas cherchées.
- Le texte est affiché par l'éditeur de Zotero : une note rédigée en Markdown brut apparaît telle quelle.
- La lettre du raccourci d'ouverture se change dans l'éditeur de configuration de Zotero (`extensions.zotero.noteExplorer.shortcutKey`), avec effet au redémarrage.
- Testé avec Zotero 10.0.11 sous macOS. Windows et Linux n'ont pas été essayés.

## Développement

Le plugin n'a aucune dépendance. Python 3 sert à construire le paquet, Node.js à lancer les tests.

```sh
node --test tests/*.test.cjs   # tests
python3 scripts/build.py       # construit dist/ZoteroNoteExplorer-<version>.xpi
```

| Fichier | Rôle |
| --- | --- |
| `bootstrap.js` | démarrage et arrêt du plugin dans chaque fenêtre de Zotero |
| `explorer.js`, `explorer.css` | l'onglet : champ, liste, éditeur, raccourcis |
| `search.js` | recherche, classement, extraits et surlignage |
| `store.js` | copie en mémoire des notes, tenue à jour par les notifications de Zotero |
| `strings.js` | textes de l'interface, en français et en anglais |

Les notes sont lues une fois à l'ouverture de l'onglet, puis la recherche se fait en mémoire ; rien n'est écrit en dehors des notes elles-mêmes et des préférences du plugin.

## Licence

[AGPL-3.0-or-later](LICENSE).
