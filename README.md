# Note Explorer pour Zotero

**Français** · [English](README.en.md)

Un explorateur de notes dans Zotero, à la manière de Notational Velocity et de nvALT : un seul champ pour chercher et pour créer, une liste filtrée à chaque frappe, et l'éditeur de notes de Zotero à côté.

![Démonstration animée : la saisie de « carnet » réduit la liste et ouvre la note ; « carnet phare » puis ↓ ouvre une note avec ses liens ; « # » propose les marqueurs et Tab écrit le premier ; un titre inconnu suivi de ↵ crée une note](docs/images/demo.gif)

Les captures de cette page montrent des notes fictives, dans un profil Zotero de test.

## Installation

Il faut Zotero 10.

1. Télécharger `ZoteroNoteExplorer-0.4.0.xpi` depuis la page [Releases](https://github.com/theochass/ZoteroNoteExplorer/releases) du dépôt, ou le construire (voir [Développement](#développement)).
2. Dans Zotero : **Outils → Extensions**, roue dentée, **Install Plugin From File…**, puis choisir le fichier.

L'explorateur s'ouvre ensuite par **Outils → Explorateur de notes**, par le bouton en forme de note à droite de la barre d'onglets, ou par ⇧⌘E (Ctrl+Maj+E sous Windows et Linux).

**Mises à jour.** L'extension indique à Zotero où trouver la dernière version publiée sur GitHub : Zotero propose ensuite les nouvelles versions de lui-même, comme pour ses autres extensions.

Si une future version de Zotero ne fournit plus ce dont l'explorateur a besoin, l'extension l'annonce par un message au démarrage au lieu de s'ouvrir à moitié.

## Utilisation

L'explorateur est un onglet « Notes ». Il liste les notes indépendantes de la bibliothèque, c'est-à-dire celles qui ne sont rattachées à aucun document ; les notes rattachées s'ajoutent sur demande (voir [Ce que la liste couvre](#ce-que-la-liste-couvre)). Les notes de la corbeille n'y figurent pas.

Tout part du champ en haut :

- **Chercher** : la liste se réduit à chaque frappe aux notes qui contiennent tous les mots tapés, dans le titre, le texte ou les marqueurs. Les passages trouvés sont surlignés dans la liste et dans la note ouverte.
- **Ouvrir** : si un titre commence par le texte tapé, cette note est sélectionnée et affichée. ↵ place le curseur dans son texte.
- **Créer** : si aucune note n'est sélectionnée, ↵ crée une note dont le titre est le texte tapé, et place le curseur dessous.

![L'onglet Notes : la recherche « note » réduit la liste à cinq notes, dont une épinglée ; les passages trouvés sont surlignés dans la liste et dans la note ouverte](docs/images/explorer.png)

La note affichée est modifiable sur place ; c'est l'éditeur habituel de Zotero, avec ses marqueurs et ses connexes, et l'enregistrement est automatique. Une note en cours de modification reste dans la liste même si elle ne correspond plus à la recherche.

### Recherche

| Saisie | Résultat |
| --- | --- |
| `carnet bord` | notes contenant les deux mots, où qu'ils soient |
| `"carnet de bord"` | notes contenant l'expression exacte |
| `oeuvre`, `eckmuhl`, `l'ete` | trouvent aussi « œuvre », « Eckmühl », « l’été » : casse, accents et typographie sont ignorés |
| `carnet -brouillon` | notes contenant « carnet » mais pas « brouillon » |
| `marées \| phare`, `marées OU phare` | notes contenant l'un ou l'autre mot |
| `#lecture` | notes portant un marqueur qui contient « lecture » |
| `-#lecture` | notes sans un tel marqueur |
| `#"à lire"`, `-"mer calme"` | les guillemets servent aussi pour un marqueur ou une exclusion en plusieurs mots |
| `>2026-11`, `<2026-12-15`, `=2025` | notes datées depuis novembre 2026, avant le 15 décembre 2026, de l'année 2025 |
| `>7j`, `<2s` | notes datées des 7 derniers jours ; notes plus anciennes que 2 semaines |

Un mot est trouvé même au milieu d'un autre : `lecture` trouve « relecture », et `#lect` trouve le marqueur « relecture ». Les notes dont le titre correspond passent avant celles où seul le texte correspond.

![La recherche « #lecture carnet | marées » ne garde que les notes qui portent le marqueur « lecture » et contiennent « carnet » ou « marées »](docs/images/explorer-filtres.png)

Précisions :

- **Ou** : `|` s'écrit entre deux mots, avec ou sans espaces ; `OU` et `OR` s'écrivent en majuscules. `carnet marées | phare` cherche « carnet » avec « marées » ou « phare ».
- **Dates** : la date comparée est celle que la liste affiche, soit la date de modification, soit la date de création quand la liste est triée par date de création. Les durées s'écrivent avec `j` (jours), `s` (semaines), `m` (mois de 30 jours) ou `a` (années) ; `d`, `w` et `y` sont acceptés aussi.
- **Signes** : `-` et `#` ne comptent qu'au début d'un mot : `sous-titre` et `C#` se cherchent tels quels. Entre guillemets, tout est pris à la lettre : `"-5 %"` cherche ce texte. Un `#` ou un `-` seul en fin de saisie ne filtre encore rien.
- **Création** : les filtres ne font pas partie du titre d'une note créée par ↵. `#lecture Marées` crée la note « Marées », et lui donne le marqueur « lecture » s'il existe déjà sous ce nom exact.

**Marqueurs proposés.** Dès qu'un `#` est tapé, les marqueurs les plus utilisés s'affichent sous le champ, puis ceux qui contiennent les lettres tapées. Tab écrit le premier, un clic écrit celui qu'on choisit.

![Après « carnet # », six marqueurs sont proposés sous le champ ; le premier porte le signe de la touche Tab](docs/images/explorer-marqueurs.png)

**Orthographes proches.** Quand rien ne correspond à la saisie telle qu'elle est écrite, l'explorateur cherche les mots voisins : une lettre de trop, en moins, changée, ou deux lettres interverties. Le compteur affiche alors « ≈ 2 sur 17 » et aucune note n'est ouverte d'office. La tolérance est d'une faute pour un mot de 5 à 8 lettres, de deux au-delà ; la première lettre doit être juste, et les mots de moins de 5 lettres ne sont pas concernés. Dans une très grande bibliothèque (plus de 8 millions de caractères de notes), seuls les titres sont comparés de cette façon. Ce comportement se désactive dans les préférences.

![« bibliotheqes », mal orthographié, trouve tout de même deux notes contenant « bibliothèque »](docs/images/explorer-orthographe.png)

### Ce que la liste couvre

Le bouton ⋯ à droite du champ règle ce que la liste contient :

- **Inclure les notes rattachées aux documents** : les notes filles s'ajoutent à la liste, avec le titre de leur document après une flèche ↳. Chercher le titre du document trouve ses notes.
- **Bibliothèque** : une bibliothèque à la fois, ou **Toutes les bibliothèques** ensemble. Une bibliothèque de groupe en lecture seule peut être consultée, pas modifiée.
- **Collection** : limite la liste aux notes d'une collection, de ses sous-collections et des documents qui s'y trouvent. Ce choix n'est proposé que pour une bibliothèque seule.

Une note créée par ↵ est rangée dans la collection choisie, dans la bibliothèque choisie en dernier.

![Les notes de la collection « Voyages » : deux notes rattachées au document « Atlas des Pyrénées » et deux notes indépendantes](docs/images/explorer-notes-rattachees.png)

### Plusieurs notes à la fois

⌘-clic (Ctrl-clic) ajoute ou retire une note de la sélection, Maj-clic sélectionne jusqu'à la note cliquée. Au clavier, dans la liste : Maj+↑ ou ↓ étend la sélection, ⌘A sélectionne tout. Le clic droit propose alors, pour toutes les notes sélectionnées, d'épingler, de copier en Markdown, d'exporter, de convertir le Markdown ou de mettre à la corbeille ; ⌫ les met à la corbeille après une seule confirmation.

![Quatre notes sélectionnées dans la liste ; à droite, le rappel des actions disponibles par clic droit](docs/images/explorer-selection.png)

### Liens entre notes

Écrire `[[Titre d'une note]]` dans une note en fait un lien, affiché en bleu. ⌘-clic (Ctrl-clic) sur le lien cherche ce titre : la note s'ouvre si elle existe, sinon ↵ la crée. Par clic droit sur une note, **Copier le lien [[…]] vers cette note** prépare le lien à coller ailleurs, et **Notes qui renvoient ici** liste les notes qui la citent.

![La note « Sommaire » ouverte : trois liens entre doubles crochets en bleu, et les mots cherchés surlignés dans le texte](docs/images/explorer-liens.png)

![« Notes qui renvoient ici » pour « Carnet de bord » : deux notes le citent, dont une rattachée à un document](docs/images/explorer-renvois.png)

Les liens et le surlignage ne sont qu'un affichage : rien n'est ajouté au contenu de la note.

### Raccourcis

| Touche | Action |
| --- | --- |
| ⇧⌘E | ouvrir l'explorateur ou y revenir |
| ⌘L | aller au champ de recherche, depuis la liste comme depuis l'éditeur |
| ↑ ↓ | parcourir la liste sans quitter le champ |
| ↵ | modifier la note sélectionnée, ou créer la note |
| Tab | écrire le marqueur proposé ; sinon passer du champ à l'éditeur, quand une note est sélectionnée |
| Échap | depuis l'éditeur : retour au champ ; dans le champ : effacer la recherche |
| Maj+↑ Maj+↓, ⌘A | dans la liste : étendre la sélection, tout sélectionner |
| Suppr ou ⌫ | dans la liste : mettre la sélection à la corbeille, après confirmation |
| ⌘-clic sur `[[…]]` | suivre un lien vers une autre note |
| ⌘ + molette | agrandir ou réduire le texte sous le pointeur |
| ⌘+ ⌘− | agrandir ou réduire le texte de la liste et de la note ensemble |
| ⌘0 | rétablir la taille normale du texte |

Sous Windows et Linux, Ctrl remplace ⌘.

### Taille du texte

⌘ (ou Ctrl) avec la molette, ou un pincement au trackpad, change la taille du texte qui se trouve sous le pointeur : celui de la liste et du champ de recherche, ou celui de la note. Les deux tailles sont indépendantes et mémorisées.

Au clavier, ⌘+ et ⌘− changent les deux tailles en même temps, de 10 % à chaque appui, quand l'onglet Notes est affiché. ⌘0, ou « Rétablir la taille du texte » dans le menu ⋯, revient à la taille normale.

![Texte agrandi : la liste à 120 % et la note à 150 %](docs/images/explorer-zoom.png)

Ce réglage est propre à l'explorateur : la taille de police des notes choisie dans Zotero ne change pas.

### Options d'affichage

Le bouton ⋯ propose aussi :

- le tri par date de modification, par date de création ou par titre ;
- la disposition, liste à gauche ou liste en haut ;
- « Afficher les extraits » : décoché, la liste ne montre plus que les titres et les dates, comme la barre latérale de nvALT. La recherche porte toujours sur le texte ;
- « Exporter les notes listées en Markdown… » (voir [Export](#export-en-fichiers-markdown)).

La séparation entre la liste et l'éditeur se déplace à la souris.

![Liste de titres seuls, extraits masqués, avec deux notes épinglées en tête](docs/images/explorer-titres.png)

![Disposition « liste en haut »](docs/images/explorer-liste-en-haut.png)

L'explorateur suit le thème clair ou sombre de Zotero.

![L'explorateur en thème sombre](docs/images/explorer-sombre.png)

### Clic droit sur une note

- **Afficher dans la bibliothèque**, **Modifier dans une fenêtre séparée**, **Mettre à la corbeille…**
- **Épingler en tête de liste** : la note reste en haut de la liste quel que soit le tri, avec une épingle devant son titre. Dans une recherche, elle passe devant les notes de même rang, sans doubler celles dont le titre correspond mieux. « Ne plus épingler » la remet à sa place.
- **Copier le lien [[…]] vers cette note**, **Notes qui renvoient ici** : voir [Liens entre notes](#liens-entre-notes).
- **Copier en Markdown** : copie la note dans le presse-papiers, mise en forme traduite en Markdown (titres, gras, italique, listes, citations, tableaux, liens, code). Une note déjà rédigée en Markdown est copiée telle qu'elle a été tapée.
- **Exporter en fichiers Markdown…** : voir [Export](#export-en-fichiers-markdown).
- **Convertir le Markdown en texte mis en forme** : pour une note rédigée en Markdown brut, remplace les signes par la mise en forme de Zotero. Voir ci-dessous.

### Préférences

Le panneau **Note Explorer** des réglages de Zotero réunit les réglages durables. Chacun s'applique aussitôt, sans redémarrer.

![Le panneau Note Explorer des réglages de Zotero](docs/images/preferences.png)

- **Contenu de la liste** : notes rattachées, toutes les bibliothèques (les mêmes choix que dans le menu ⋯).
- **Recherche** : orthographes proches, surlignage des mots cherchés dans la note ouverte.
- **Notes épinglées** : par défaut, les épingles sont enregistrées sur cet ordinateur. En indiquant un marqueur, par exemple `épinglée`, épingler une note lui donne ce marqueur : les épingles suivent alors la synchronisation de Zotero, et toute note portant ce marqueur est épinglée. La date de modification de la note n'est pas changée.
- **Markdown** : conversion des images (voir ci-dessous).
- **Clavier** : la lettre du raccourci d'ouverture. Zotero se réserve A, C, F, G, I, K, L, N, O, R, S, X, Y et Z avec Maj et ⌘ ; une autre lettre, comme J, fonctionne.

### Notes rédigées en Markdown

L'éditeur de Zotero n'interprète pas le Markdown : une note tapée avec des `#`, des `**` et des `-` s'affiche telle quelle. « Convertir le Markdown en texte mis en forme » la transforme une fois pour toutes, pour une note ou pour toutes les notes sélectionnées :

| Markdown | Devient |
| --- | --- |
| `# Titre` à `###### Titre` | titres de niveau 1 à 6 |
| `**gras**`, `*italique*`, `~~barré~~`, `` `code` `` | gras, italique, barré, code |
| `[texte](https://…)`, adresse seule | lien |
| `- point`, `1. point`, avec retraits | listes à puces et numérotées, à plusieurs niveaux |
| `- [ ] à faire`, `- [x] fait` | points de liste précédés de ☐ ou ☑ |
| `> citation` | citation |
| lignes entre deux ```` ``` ```` | bloc de code |
| lignes `\| A \| B \|` avec leur ligne `\| --- \| --- \|` | tableau |
| `---` | ligne de séparation |
| `![texte](https://…)` | image, si l'option est cochée dans les préférences |

| Avant | Après |
| --- | --- |
| ![Une note tapée en Markdown : dièses, astérisques, tirets et barres verticales affichés tels quels](docs/images/markdown-avant.png) | ![La même note après conversion : titres, gras, liste à deux niveaux, citation et tableau](docs/images/markdown-apres.png) |

Seuls les paragraphes de texte simple sont convertis ; ce qui est déjà mis en forme, les citations de documents et les formules ne sont pas touchés, et une note sans Markdown reste inchangée.

**Images.** Par défaut, `![texte](adresse)` reste tel quel. Avec l'option « Convertir aussi ![texte](https://…) en images », chaque image JPEG ou PNG est téléchargée depuis son adresse et une copie est gardée dans la note, comme lors d'un collage dans Zotero. Une image qui ne répond pas, ou d'un autre format, reste écrite en Markdown.

**Annulation.** Tant que la note n'a pas été modifiée depuis, la même commande devient **Annuler la conversion du Markdown** et rend le texte d'origine, y compris après un redémarrage de Zotero. Les 40 dernières conversions sont ainsi gardées, dans le fichier `note-explorer-conversions.json` du profil Zotero.

### Export en fichiers Markdown

« Exporter en fichiers Markdown… » (clic droit, pour la sélection) et « Exporter les notes listées en Markdown… » (menu ⋯, pour toute la liste affichée) écrivent un fichier `.md` par note dans le dossier choisi. Chaque fichier porte le titre de la note, sans les caractères interdits dans un nom de fichier, et la date de modification de la note. Un fichier existant n'est jamais remplacé : le nouveau reçoit un numéro (`Carnet de bord 2.md`).

## Limites

- La recherche porte sur le texte des notes, leurs marqueurs et le titre de leur document ; le contenu des images et des annotations insérées n'est pas cherché.
- Le surlignage dans la note ouverte est abandonné pour une note de plus de 600 000 caractères.
- Le texte est affiché par l'éditeur de Zotero : une note rédigée en Markdown brut apparaît telle quelle tant qu'elle n'a pas été convertie, et un lien `[[…]]` ne se suit que par ⌘-clic.
- Un lien `[[…]]` désigne une note par son titre : renommer la note ne met pas à jour les liens qui la citent.
- L'export et « Copier en Markdown » ne reprennent ni les images enregistrées dans Zotero ni les marqueurs ; une citation de document est copiée sous forme de texte.
- Sans marqueur d'épingle indiqué dans les préférences, les épingles ne sont pas synchronisées.
- Testé avec Zotero 10.0.11 sous macOS, en français et en anglais. Windows, Linux et les autres versions de Zotero n'ont pas été essayés ; Zotero 9 refuse d'installer l'extension.
- L'extension s'appuie sur des éléments internes de Zotero (onglets, éditeur de notes) qu'une version future peut modifier. La suite de vérifications décrite ci-dessous sert à le détecter.

## Développement

Le plugin n'a aucune dépendance. Python 3 sert à construire le paquet, Node.js à lancer les tests.

```sh
node --test tests/*.test.cjs    # tests unitaires, sans Zotero
python3 scripts/build.py        # construit dist/ZoteroNoteExplorer-<version>.xpi, updates.json et SHA256SUMS.txt
python3 tests/runtime/run.py    # vérifications dans un vrai Zotero
```

**Vérifications dans Zotero.** `tests/runtime/run.py` lance Zotero sans fenêtre sur un profil et un dossier de données créés pour l'occasion dans un dossier temporaire, y installe le paquet construit, exécute les scénarios de `tests/runtime/checks/` (installation, recherche, création, périmètre de la liste, sélection et Markdown, éditeur, préférences), puis quitte Zotero et supprime le profil. Votre bibliothèque n'est ni lue ni modifiée, et le profil de test n'a pas d'accès au réseau.

```sh
python3 tests/runtime/run.py --locale en-US     # dans une autre langue
python3 tests/runtime/run.py 02 05              # seulement certains scénarios
python3 tests/runtime/run.py --zotero /chemin/vers/zotero --keep
```

Le lanceur n'a été essayé que sous macOS. C'est le moyen le plus rapide de savoir si une nouvelle version de Zotero convient.

| Fichier | Rôle |
| --- | --- |
| `bootstrap.js` | démarrage et arrêt du plugin dans chaque fenêtre de Zotero |
| `explorer.js`, `explorer.css` | l'onglet : champ, liste, éditeur, raccourcis, menus |
| `search.js` | recherche, filtres, orthographes proches, classement, extraits et surlignage |
| `highlight.js` | surlignage et liens dans la note ouverte |
| `markdown.js` | copie d'une note en Markdown, conversion du Markdown en texte mis en forme |
| `store.js` | copie en mémoire des notes, tenue à jour par les notifications de Zotero |
| `strings.js` | textes de l'interface, en français et en anglais |
| `prefs.js`, `prefs.xhtml`, `locale/` | valeurs par défaut, panneau de préférences et ses textes |
| `tests/runtime/` | vérifications dans un vrai Zotero |

Les notes sont lues une fois à l'ouverture de l'onglet, puis la recherche se fait en mémoire ; rien n'est écrit en dehors des notes elles-mêmes, des préférences du plugin et du fichier d'historique des conversions.

**Publier une version** : changer le numéro dans `manifest.json`, construire, puis créer sur GitHub une release nommée `v<version>` avec les trois fichiers de `dist/` : le `.xpi`, `updates.json` et `SHA256SUMS.txt`.

## Licence

[AGPL-3.0-or-later](LICENSE).
