# Idées pour plus tard

Pistes notées le 22 décembre 2026, après la version 0.4.0. Aucune n'est commencée ni décidée : chacune reste à valider avant d'être réalisée.

## Recommandées en premier

Ces trois idées complètent des fonctions qui existent déjà.

### Importer un dossier de fichiers `.md` ou `.txt`

Créer une note Zotero par fichier, avec le nom du fichier comme titre. C'est le pendant de l'export en Markdown, utile à qui vient de nvALT ou de Notational Velocity avec un dossier de notes.

À régler :
- convertir le Markdown en texte mis en forme à l'import, ou le garder tel quel ;
- que faire quand une note du même titre existe déjà ;
- reprendre ou non la date de modification du fichier.

### Renommer sans casser les liens

Un `[[lien]]` désigne une note par son titre. Si le titre change, le lien ne mène plus nulle part. L'idée : quand le titre d'une note change, proposer de mettre à jour les liens des notes qui la citent.

À régler :
- le titre d'une note est sa première ligne, modifiée au fil de la frappe : il faut décider à quel moment le changement compte comme un renommage ;
- contrairement au surlignage et à l'affichage des liens, cette fonction écrit dans d'autres notes : demander confirmation.

### Renvois toujours visibles

Afficher sous la note ouverte la liste des notes qui la citent. Aujourd'hui, il faut passer par le clic droit, « Notes qui renvoient ici ».

À régler :
- l'emplacement, pour ne pas gêner les rubriques de Zotero (marqueurs, connexes) ;
- un réglage pour masquer la liste.

## Autres pistes

### Note rattachée au document sélectionné

Aujourd'hui, taper un titre puis ↵ crée toujours une note indépendante. L'idée : une commande qui crée la note sous le document sélectionné dans l'onglet de la bibliothèque.

Exemple : l'article « Atlas des Pyrénées » est sélectionné dans la bibliothèque ; dans l'onglet Notes, on tape « Fiche de lecture » ; la commande crée la note attachée à l'article. Elle apparaît sous lui dans la bibliothèque, et dans l'explorateur avec la mention « ↳ Atlas des Pyrénées ».

À régler :
- les notes rattachées ne sont listées que si « Inclure les notes rattachées aux documents » est coché : la note créée doit rester visible même quand cette option est décochée ;
- le choix de la commande : un raccourci voisin de ↵, ou une entrée du menu ⋯ ;
- variante : rattacher après coup une note indépendante au document sélectionné, par clic droit.

### Recherches enregistrées

Garder une recherche sous un nom et la rappeler d'un clic ou depuis le champ. Variante plus légère : un historique des dernières recherches.

### Note du jour et modèles

Un raccourci crée une note datée du jour, ou une note à partir d'un modèle. Les modèles pourraient être de simples notes portant un marqueur convenu.

### Recherche dans les annotations

Les surlignages de PDF et les légendes d'images insérés dans les notes ne sont pas cherchés aujourd'hui. L'idée : les ajouter au texte indexé.

### Export Markdown plus complet

Ajouter en tête de chaque fichier exporté les marqueurs et les dates, et exporter les images jointes à côté du fichier.

### Nom de la bibliothèque sur chaque ligne

Quand « Lister ensemble les notes de toutes les bibliothèques » est coché, rien n'indique de quelle bibliothèque vient une note. L'idée : l'afficher sur la ligne, comme le document parent des notes rattachées.

## Solidité

Ce ne sont pas des fonctions, mais elles comptent maintenant que le dépôt est public.

- **Tests automatiques sur GitHub** : lancer les tests unitaires à chaque envoi.
- **Windows et Linux** : l'extension n'a été essayée que sous macOS.
- **Autres versions de Zotero** : seule la version 10.0.11 a été essayée.
- **Identifiant de l'extension** : `note-explorer@local.zotero.plugins` ne pourra plus changer sans casser les mises à jour une fois que d'autres personnes auront installé l'extension. À confirmer ou à remplacer avant de l'annoncer.
