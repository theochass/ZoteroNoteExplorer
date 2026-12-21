# Note Explorer for Zotero

[Français](README.md) · **English**

A note explorer inside Zotero, in the manner of Notational Velocity and nvALT: one field to search and to create, a list filtered at every keystroke, and Zotero's own note editor beside it.

![Animated demonstration: typing "carnet" narrows the list and opens the note; "carnet phare" then ↓ opens a note with its links; "#" offers the tags and Tab writes the first one; an unknown title followed by ↵ creates a note](docs/images/demo.gif)

The captures on this page show fictional notes in a test Zotero profile, with Zotero running in French. The interface is in English when Zotero runs in any other language than French.

## Install

Zotero 10 is required.

1. Download `ZoteroNoteExplorer-0.4.0.xpi` from the repository's [Releases](https://github.com/theochass/ZoteroNoteExplorer/releases) page, or build it (see [Development](#development)).
2. In Zotero: **Tools → Plugins**, gear menu, **Install Plugin From File…**, then choose the file.

Open the explorer with **Tools → Note Explorer**, with the note-shaped button at the right of the tab bar, or with ⇧⌘E (Ctrl+Shift+E on Windows and Linux).

**Updates.** The plugin tells Zotero where the latest version published on GitHub is: Zotero then offers new versions by itself, as it does for its other plugins.

If a future Zotero no longer provides what the explorer is built on, the plugin says so in a message at startup instead of opening half-working.

## Use

The explorer is a "Notes" tab. It lists the standalone notes of the library, that is, those attached to no item; attached notes are added on request (see [What the list covers](#what-the-list-covers)). Notes in the trash are not listed.

Everything starts from the field at the top:

- **Search**: at every keystroke the list narrows to the notes that hold all the words typed, in their title, text or tags. Matches are highlighted in the list and in the open note.
- **Open**: if a title starts with the text typed, that note is selected and shown. ↵ puts the caret in its text.
- **Create**: if no note is selected, ↵ creates a note whose title is the text typed, and puts the caret below it.

![The Notes tab: searching for "note" narrows the list to five notes, one of them pinned; the matches are highlighted in the list and in the open note](docs/images/explorer.png)

The note shown can be edited in place; it is Zotero's usual editor, with its tags and related items, and it saves by itself. A note being edited stays in the list even when it no longer matches the search.

### Search

| Typed | Result |
| --- | --- |
| `carnet bord` | notes holding both words, wherever they are |
| `"carnet de bord"` | notes holding the exact phrase |
| `oeuvre`, `eckmuhl`, `l'ete` | also find "œuvre", "Eckmühl", "l’été": case, accents and typography are ignored |
| `carnet -brouillon` | notes holding "carnet" but not "brouillon" |
| `marées \| phare`, `marées OR phare` | notes holding either word |
| `#lecture` | notes with a tag that contains "lecture" |
| `-#lecture` | notes without such a tag |
| `#"à lire"`, `-"mer calme"` | quotation marks also serve for a tag or an exclusion of several words |
| `>2026-11`, `<2026-12-15`, `=2025` | notes dated since November 2026, before 15 December 2026, in the year 2025 |
| `>7d`, `<2w` | notes dated in the last 7 days; notes older than 2 weeks |

A word is found even inside another: `lecture` finds "relecture", and `#lect` finds the tag "relecture". Notes whose title matches come before those where only the text matches.

![The search "#lecture carnet | marées" keeps only the notes tagged "lecture" that hold "carnet" or "marées"](docs/images/explorer-filtres.png)

Details:

- **Or**: `|` goes between two words, with or without spaces; `OR` and `OU` are written in capitals. `carnet marées | phare` looks for "carnet" with "marées" or "phare".
- **Dates**: the date compared is the one the list shows, the date modified, or the date created when the list is sorted by date created. Durations are written with `d` (days), `w` (weeks), `m` (months of 30 days) or `y` (years); the French `j`, `s` and `a` are accepted too.
- **Signs**: `-` and `#` only count at the start of a word: `sous-titre` and `C#` are searched as written. Between quotation marks everything is taken literally: `"-5 %"` looks for that text. A `#` or a `-` alone at the end of the text filters nothing yet.
- **Creation**: filters are not part of the title of a note created with ↵. `#lecture Marées` creates the note "Marées", and gives it the tag "lecture" if a tag of that exact name already exists.

**Tags offered.** As soon as a `#` is typed, the most used tags appear under the field, then those that contain the letters typed. Tab writes the first one, a click writes the one chosen.

![After "carnet #", six tags are offered under the field; the first carries the sign of the Tab key](docs/images/explorer-marqueurs.png)

**Close spellings.** When nothing matches the text as written, the explorer looks for neighbouring words: one letter too many, missing or changed, or two letters swapped. The counter then reads "≈ 2 of 17" and no note is opened by itself. One slip is forgiven in a word of 5 to 8 letters, two beyond that; the first letter must be right, and words of fewer than 5 letters are not concerned. In a very large library (more than 8 million characters of notes), only titles are compared this way. This can be switched off in the preferences.

!["bibliotheqes", misspelt, still finds two notes holding "bibliothèque"](docs/images/explorer-orthographe.png)

### What the list covers

The ⋯ button at the right of the field sets what the list holds:

- **Include Notes Attached to Documents**: child notes join the list, with the title of their item after an arrow ↳. Searching for the item's title finds its notes.
- **Library**: one library at a time, or **All Libraries** together. A read-only group library can be read, not changed.
- **Collection**: limits the list to the notes of a collection, of its subcollections and of the items filed there. This choice is only offered for a single library.

A note created with ↵ is filed in the collection chosen, in the library chosen last.

![The notes of the collection "Voyages": two notes attached to the item "Atlas des Pyrénées" and two standalone notes](docs/images/explorer-notes-rattachees.png)

### Several notes at once

⌘-click (Ctrl-click) adds a note to the selection or takes it out, Shift-click selects up to the note clicked. With the keyboard, in the list: Shift+↑ or ↓ extends the selection, ⌘A selects everything. The right-click menu then offers, for all the selected notes, to pin, copy as Markdown, export, convert Markdown or move to the trash; ⌫ moves them to the trash after a single confirmation.

![Four notes selected in the list; on the right, a reminder of the actions offered by a right click](docs/images/explorer-selection.png)

### Links between notes

Writing `[[Title of a note]]` in a note makes it a link, shown in blue. ⌘-click (Ctrl-click) on the link searches for that title: the note opens if it exists, otherwise ↵ creates it. From the right-click menu of a note, **Copy [[Link]] to This Note** prepares the link to paste elsewhere, and **Notes Linking Here** lists the notes that mention it.

![The note "Sommaire" open: three links between double brackets in blue, and the searched words highlighted in the text](docs/images/explorer-liens.png)

!["Notes Linking Here" for "Carnet de bord": two notes mention it, one of them attached to an item](docs/images/explorer-renvois.png)

Links and highlights are display only: nothing is added to the content of the note.

### Shortcuts

| Key | Action |
| --- | --- |
| ⇧⌘E | open the explorer or come back to it |
| ⌘L | go to the search field, from the list as from the editor |
| ↑ ↓ | move through the list without leaving the field |
| ↵ | edit the selected note, or create the note |
| Tab | write the tag offered; otherwise go from the field to the editor, when a note is selected |
| Esc | from the editor: back to the field; in the field: clear the search |
| Shift+↑ Shift+↓, ⌘A | in the list: extend the selection, select everything |
| Delete or ⌫ | in the list: move the selection to the trash, after confirmation |
| ⌘-click on `[[…]]` | follow a link to another note |
| ⌘ + wheel | enlarge or reduce the text under the pointer |
| ⌘+ ⌘− | enlarge or reduce the text of the list and of the note together |
| ⌘0 | restore the normal text size |

On Windows and Linux, Ctrl replaces ⌘.

### Text size

⌘ (or Ctrl) with the wheel, or a pinch on a trackpad, changes the size of the text under the pointer: that of the list and search field, or that of the note. The two sizes are independent and remembered.

With the keyboard, ⌘+ and ⌘− change both sizes at once, by 10% at each press, while the Notes tab is shown. ⌘0, or "Reset Text Size" in the ⋯ menu, restores the normal size.

![Enlarged text: the list at 120% and the note at 150%](docs/images/explorer-zoom.png)

This setting belongs to the explorer: the note font size chosen in Zotero does not change.

### Display options

The ⋯ button also offers:

- sorting by date modified, by date created or by title;
- the layout, list on the left or list on top;
- "Show Note Previews": unticked, the list shows only titles and dates, like nvALT's sidebar. The search still covers the text;
- "Export Listed Notes as Markdown…" (see [Export](#export-to-markdown-files)).

The divider between the list and the editor can be dragged.

![A list of titles only, previews hidden, with two pinned notes at the top](docs/images/explorer-titres.png)

!["List on top" layout](docs/images/explorer-liste-en-haut.png)

The explorer follows Zotero's light or dark theme.

![The explorer in the dark theme](docs/images/explorer-sombre.png)

### Right click on a note

- **Show in Library**, **Edit in a Separate Window**, **Move to Trash…**
- **Pin to Top**: the note stays at the top of the list whatever the order, with a pin before its title. In a search it comes before the notes of the same rank, without overtaking those whose title matches better. "Unpin" puts it back in its place.
- **Copy [[Link]] to This Note**, **Notes Linking Here**: see [Links between notes](#links-between-notes).
- **Copy as Markdown**: copies the note to the clipboard, its formatting translated into Markdown (headings, bold, italics, lists, quotes, tables, links, code). A note already written in Markdown is copied as it was typed.
- **Export as Markdown Files…**: see [Export](#export-to-markdown-files).
- **Convert Markdown to Formatted Text**: for a note written in raw Markdown, replaces the signs with Zotero's formatting. See below.

### Preferences

The **Note Explorer** pane of Zotero's settings gathers the lasting settings. Each applies at once, without a restart.

![The Note Explorer pane of Zotero's settings](docs/images/preferences.png)

- **What the list shows**: attached notes, all libraries (the same choices as in the ⋯ menu).
- **Search**: close spellings, highlighting of the searched words in the open note.
- **Pinned notes**: by default, pins are stored on this computer. With a tag named there, for example `pinned`, pinning a note gives it that tag: pins then follow Zotero's sync, and every note with that tag is pinned. The note's date modified is not changed.
- **Markdown**: conversion of images (see below).
- **Keyboard**: the letter of the shortcut that opens the explorer. Zotero keeps A, C, F, G, I, K, L, N, O, R, S, X, Y and Z for itself with Shift and ⌘; another letter, such as J, works.

### Notes written in Markdown

Zotero's editor does not interpret Markdown: a note typed with `#`, `**` and `-` is shown as it is. "Convert Markdown to Formatted Text" transforms it once and for all, for one note or for all the selected notes:

| Markdown | Becomes |
| --- | --- |
| `# Heading` to `###### Heading` | headings of level 1 to 6 |
| `**bold**`, `*italic*`, `~~struck~~`, `` `code` `` | bold, italic, strikethrough, code |
| `[text](https://…)`, a bare address | link |
| `- item`, `1. item`, with indents | bulleted and numbered lists, at several levels |
| `- [ ] to do`, `- [x] done` | list items preceded by ☐ or ☑ |
| `> quote` | block quote |
| lines between two ```` ``` ```` | code block |
| lines `\| A \| B \|` with their `\| --- \| --- \|` line | table |
| `---` | horizontal rule |
| `![text](https://…)` | image, if the option is ticked in the preferences |

| Before | After |
| --- | --- |
| ![A note typed in Markdown: hashes, asterisks, dashes and vertical bars shown as they are](docs/images/markdown-avant.png) | ![The same note after conversion: headings, bold, a two-level list, a quote and a table](docs/images/markdown-apres.png) |

Only paragraphs of plain text are converted; what is already formatted, citations of items and formulas are left alone, and a note without Markdown stays unchanged.

**Images.** By default, `![text](address)` stays as it is. With the option "Also convert ![text](https://…) into images", each JPEG or PNG image is downloaded from its address and a copy is kept in the note, as when pasting into Zotero. An image that does not answer, or of another format, stays written in Markdown.

**Undo.** As long as the note has not been changed since, the same command becomes **Undo Markdown Conversion** and gives the original text back, even after Zotero has been restarted. The last 40 conversions are kept this way, in the file `note-explorer-conversions.json` of the Zotero profile.

### Export to Markdown files

"Export as Markdown Files…" (right click, for the selection) and "Export Listed Notes as Markdown…" (⋯ menu, for the whole list shown) write one `.md` file per note in the folder chosen. Each file is named after the note's title, without the characters a file name cannot hold, and carries the note's date modified. An existing file is never replaced: the new one gets a number (`Carnet de bord 2.md`).

## Limits

- The search covers the text of notes, their tags and the title of their item; the content of images and of inserted annotations is not searched.
- Highlighting in the open note is given up for a note of more than 600,000 characters.
- The text is shown by Zotero's editor: a note written in raw Markdown appears as it is until it is converted, and a `[[…]]` link is only followed with ⌘-click.
- A `[[…]]` link names a note by its title: renaming the note does not update the links that mention it.
- Export and "Copy as Markdown" carry neither the images stored in Zotero nor the tags; a citation of an item is copied as text.
- Without a pin tag named in the preferences, pins are not synced.
- Tested with Zotero 10.0.11 on macOS, in French and in English. Windows, Linux and other versions of Zotero have not been tried; Zotero 9 refuses to install the plugin.
- The plugin relies on internal parts of Zotero (tabs, note editor) that a future version may change. The checks described below are there to detect it.

## Development

The plugin has no dependency. Python 3 builds the package, Node.js runs the tests.

```sh
node --test tests/*.test.cjs    # unit tests, without Zotero
python3 scripts/build.py        # builds dist/ZoteroNoteExplorer-<version>.xpi, updates.json and SHA256SUMS.txt
python3 tests/runtime/run.py    # checks inside a real Zotero
```

**Checks inside Zotero.** `tests/runtime/run.py` starts Zotero without a window on a profile and a data directory made for the occasion in a temporary folder, installs the built package there, runs the scenarios of `tests/runtime/checks/` (install, search, creation, scope of the list, selection and Markdown, editor, preferences), then quits Zotero and deletes the profile. Your library is neither read nor changed, and the test profile has no network access.

```sh
python3 tests/runtime/run.py --locale en-US     # in another language
python3 tests/runtime/run.py 02 05              # only some scenarios
python3 tests/runtime/run.py --zotero /path/to/zotero --keep
```

The runner has only been tried on macOS. It is the quickest way to know whether a new version of Zotero suits the plugin.

| File | Role |
| --- | --- |
| `bootstrap.js` | starting and stopping the plugin in each Zotero window |
| `explorer.js`, `explorer.css` | the tab: field, list, editor, shortcuts, menus |
| `search.js` | search, filters, close spellings, ranking, excerpts and highlights |
| `highlight.js` | highlights and links in the open note |
| `markdown.js` | copying a note as Markdown, converting Markdown to formatted text |
| `store.js` | in-memory copy of the notes, kept up to date by Zotero's notifications |
| `strings.js` | interface texts, in French and in English |
| `prefs.js`, `prefs.xhtml`, `locale/` | default values, preference pane and its texts |
| `tests/runtime/` | checks inside a real Zotero |

Notes are read once when the tab opens, then the search runs in memory; nothing is written apart from the notes themselves, the plugin's preferences and the conversion history file.

**Publishing a version**: change the number in `manifest.json`, build, then create a GitHub release named `v<version>` with the three files of `dist/`: the `.xpi`, `updates.json` and `SHA256SUMS.txt`.

## Licence

[AGPL-3.0-or-later](LICENSE).
