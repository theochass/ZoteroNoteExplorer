// Notes are listed and found: words, accents, exclusions, tags, alternatives, dates, close spellings.
errors();
let voyages = new Zotero.Collection({ libraryID: Zotero.Libraries.userLibraryID, name: "Voyages" });
await voyages.saveTx();
await note("<h1>Carnet de bord</h1><p>Vent d’ouest, mer calme. Au soir, le phare d’Eckmühl.</p>", { tags: ["lecture"], collections: [voyages.id] });
await note("<h1>Le temps long des bibliothèques</h1><p>Une bibliothèque se lit comme une ville. Voir l’œuvre de Perec.</p>", { tags: ["À lire"] });
await note("<h1>Brouillon</h1><p>Carnet à reprendre.</p>", { tags: ["brouillons"] });
await note("<h1>Sommaire</h1><p>Voir [[Carnet de bord]] et [[Note à écrire]].</p>");
await note("<p># Fiche marées</p><p>**Source** : cours du 12 mars</p><p>- vive-eau</p><p>- morte-eau</p>");
let book = new Zotero.Item("book");
book.setField("title", "Atlas des Pyrénées");
book.setCollections([voyages.id]);
let bookID = await book.saveTx();
await note("<h1>Fiche de lecture</h1><p>Cols et refuges.</p>", { parentID: bookID });
await until(() => x.store.notes.size === 5);
await clear();
same("standalone notes are listed, attached ones are not", titles().slice().sort(),
  ["# Fiche marées", "Brouillon", "Carnet de bord", "Le temps long des bibliothèques", "Sommaire"]);
same("every word must be there", (await search("carnet bord")).slice().sort(), ["Carnet de bord", "Sommaire"]);
same("a title that starts with the text comes first and is selected", [(await search("carnet de"))[0], byTitle("Carnet de bord").id === x.selectedID], ["Carnet de bord", true]);
same("case, accents and typography are ignored", [await search("eckmuhl"), await search("OEUVRE"), await search("d'ouest")],
  [["Carnet de bord"], ["Le temps long des bibliothèques"], ["Carnet de bord"]]);
same("a quoted phrase is looked for as written", (await search('"carnet à"')), ["Brouillon"]);
same("-word leaves notes out", (await search("carnet -reprendre")).slice().sort(), ["Carnet de bord", "Sommaire"]);
same("#tag keeps the notes with such a tag", await search("#lect"), ["Carnet de bord"]);
same("-#tag leaves them out", (await search("carnet -#lecture")).slice().sort(), ["Brouillon", "Sommaire"]);
same("| reads as or", (await search("perec | phare")).slice().sort(), ["Carnet de bord", "Le temps long des bibliothèques"]);
same("OU reads as or too", (await search("perec OU phare")).length, 2);
same("a date filter keeps recent notes", [(await search(">1j")).length, (await search("<1j")).length], [5, 0]);
same("a sign alone at the end narrows nothing", [(await search("#")).length, (await search("carnet -")).length], [5, 3]);
await search("carnet #");
check("tags are offered while one is typed", !x.tagBar.hidden && x.tagBar.children.length === 3, [...x.tagBar.children].map(chip => chip.textContent));
let offered = x.suggest.names[0];
key("Tab");
await sleep(50);
same("Tab writes the first one out", [x.input.value, x.tagBar.hidden], ["carnet " + (/\s/.test(offered) ? `#"${offered}" ` : `#${offered} `), true]);
same("nothing matches a misspelt word as written", await search("bibliotheqes"), []);
await until(() => x.fuzzy, 2000);
same("close spellings are then looked for", [titles(), x.count.textContent],
  [["Le temps long des bibliothèques"], x.t("countNear", { m: 1, n: 5 })]);
check("and no note is opened by itself", x.selectedID == null);
await clear();
same("no error was logged", errors(), []);
return results;
