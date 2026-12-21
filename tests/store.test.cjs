const test = require("node:test");
const assert = require("node:assert/strict");
const { createZotero, loadPlugin, sleep } = require("./helpers.cjs");

function setup(libraryID = 1) {
  let Zotero = createZotero();
  let { NoteStore } = loadPlugin(Zotero, ["search.js", "store.js"]);
  let changes = [];
  let store = new NoteStore(libraryID, change => changes.push(JSON.parse(JSON.stringify(change))));
  return { Zotero, store, changes };
}

test("only standalone notes of the library that are not in the trash are loaded", async () => {
  let { Zotero, store, changes } = setup();
  let kept = Zotero.addNote("<h1>Gardée</h1><p>texte</p>", { tags: ["lecture", "Écriture"] });
  let book = Zotero.addNote("", { type: "book" });
  Zotero.addNote("<p>enfant</p>", { parentID: book });
  Zotero.addNote("<h1>Autre bibliothèque</h1>", { libraryID: 2 });
  let trashed = Zotero.addNote("<h1>Corbeille</h1>");
  Zotero.rows.get(trashed).deleted = true;
  await store.load();
  assert.deepEqual([...store.notes.keys()], [kept]);
  let entry = store.notes.get(kept);
  assert.equal(entry.title, "Gardée");
  assert.equal(entry.key, "KEY" + kept);
  assert.ok(entry.haystack.includes("ecriture"));
  assert.equal(entry.modified, Date.parse(Zotero.rows.get(kept).modified.replace(" ", "T") + "Z"));
  assert.equal(store.loaded, true);
  assert.deepEqual(changes, [{ reset: true, changed: [], removed: [] }]);
});

test("added, edited, trashed, restored and erased notes follow through the notifier", async () => {
  let { Zotero, store, changes } = setup();
  let first = Zotero.addNote("<h1>Un</h1>");
  await store.load();
  changes.length = 0;

  let second = Zotero.addNote("<h1>Deux</h1>");
  await sleep(5);
  assert.deepEqual([...store.notes.keys()], [first, second]);
  assert.deepEqual(changes.pop(), { reset: false, changed: [second], removed: [] });

  let before = store.notes.get(first);
  Zotero.editNote(first, { note: "<h1>Un bis</h1>" });
  await sleep(5);
  assert.equal(store.notes.get(first).title, "Un bis");
  assert.notEqual(store.notes.get(first), before);

  await Zotero.Items.trashTx([second]);
  await sleep(5);
  assert.deepEqual([...store.notes.keys()], [first]);
  assert.deepEqual(changes.pop(), { reset: false, changed: [], removed: [second] });

  Zotero.editNote(second, { deleted: false });
  await sleep(5);
  assert.ok(store.notes.has(second));

  Zotero.eraseNote(first);
  await sleep(5);
  assert.deepEqual([...store.notes.keys()], [second]);
});

test("a note that gains a parent or leaves the library is dropped", async () => {
  let { Zotero, store } = setup();
  let moved = Zotero.addNote("<h1>Déplacée</h1>"), attached = Zotero.addNote("<h1>Rattachée</h1>");
  await store.load();
  Zotero.editNote(moved, { libraryID: 2 });
  Zotero.editNote(attached, { parentID: 99 });
  await sleep(5);
  assert.equal(store.notes.size, 0);
});

test("the events of one save are read from the database once", async () => {
  let { Zotero, store, changes } = setup();
  let id = Zotero.addNote("<h1>Un</h1>", { notify: false });
  await store.load();
  Zotero.queries.length = 0;
  changes.length = 0;
  Zotero.Notifier.trigger("modify", "item", [id]);
  Zotero.Notifier.trigger("refresh", "item", [id]);
  Zotero.Notifier.trigger("modify", "item", [id, 12345]);
  await sleep(5);
  // The notes, their tags and their collections: three queries for one read.
  assert.equal(Zotero.queries.length, 3);
  assert.equal(changes.length, 1);
  // Events that cannot concern notes cost nothing.
  Zotero.Notifier.trigger("redraw", "item", [id]);
  Zotero.Notifier.trigger("modify", "collection", [id]);
  await sleep(5);
  assert.equal(Zotero.queries.length, 3);
});

test("large batches are read in chunks and odd ids are ignored", async () => {
  let { Zotero, store } = setup();
  await store.load();
  let ids = Array.from({ length: 1200 }, (_, index) => Zotero.addNote(`<h1>Note ${index}</h1>`, { notify: false }));
  Zotero.queries.length = 0;
  await store.refresh([...ids, "abc", 1.5, null, ids[0]]);
  assert.equal(store.notes.size, 1200);
  assert.equal(Zotero.queries.length, 9);
  for (let sql of Zotero.queries) assert.ok(/IN \(\d+(,\d+){0,499}\)/.test(sql));
  await store.refresh(["abc"]);
  assert.equal(Zotero.queries.length, 9);
});

test("changes announced during the first load are applied after it", async () => {
  let { Zotero, store } = setup();
  let id = Zotero.addNote("<h1>Avant</h1>");
  let loading = store.load();
  Zotero.editNote(id, { note: "<h1>Après</h1>" });
  let late = Zotero.addNote("<h1>Tardive</h1>");
  await loading;
  await sleep(5);
  assert.equal(store.notes.get(id).title, "Après");
  assert.ok(store.notes.has(late));
});

test("a destroyed store stops listening", async () => {
  let { Zotero, store, changes } = setup();
  await store.load();
  assert.equal(Zotero.Notifier.count, 1);
  store.destroy();
  store.destroy();
  assert.equal(Zotero.Notifier.count, 0);
  changes.length = 0;
  Zotero.addNote("<h1>Ignorée</h1>");
  await store.refresh([1]);
  await sleep(5);
  assert.deepEqual(changes, []);
  assert.equal(store.notes.size, 0);
});

test("a failed read is logged and does not block later ones", async () => {
  let { Zotero, store } = setup();
  let id = Zotero.addNote("<h1>Un</h1>", { notify: false });
  await store.load();
  let query = Zotero.DB.queryAsync;
  Zotero.DB.queryAsync = async () => { throw new Error("database busy"); };
  Zotero.editNote(id, { note: "<h1>Deux</h1>" });
  await sleep(5);
  assert.equal(Zotero.errors.length, 1);
  await assert.rejects(store.refresh([id]), /database busy/);
  assert.equal(Zotero.errors.length, 2);
  assert.equal(store.notes.get(id).title, "Un");
  Zotero.DB.queryAsync = query;
  Zotero.editNote(id, { note: "<h1>Trois</h1>" });
  await sleep(5);
  assert.equal(store.notes.get(id).title, "Trois");
  assert.equal(Zotero.errors.length, 2);
});

test("a query that names its items is not kept prepared by Zotero", async () => {
  let { Zotero, store } = setup();
  let id = Zotero.addNote("<h1>Un</h1>", { notify: false });
  await store.load();
  assert.equal(Zotero.DB.uncached, undefined, "the query of a whole library is the same every time");
  Zotero.editNote(id, { note: "<h1>Un bis</h1>" });
  await sleep(5);
  assert.equal(Zotero.DB.uncached, 3);
});

test("a long load is cut into slices, and stops if the store is destroyed meanwhile", async () => {
  let Zotero = createZotero();
  let { NoteStore } = loadPlugin(Zotero, ["search.js", "store.js"]);
  // Every note is a slice of its own.
  NoteStore.SLICE = -1;
  for (let index = 0; index < 40; index++) Zotero.addNote(`<h1>Note ${index}</h1>`, { notify: false });
  let changes = [], pauses = 0, delay = Zotero.Promise.delay;
  Zotero.Promise.delay = ms => { pauses++; return delay(ms); };
  let store = new NoteStore(1, change => changes.push(change));
  await store.load();
  assert.equal(store.notes.size, 40);
  assert.equal(pauses, 40);
  assert.equal(changes.length, 1);

  let other = new NoteStore(1, change => changes.push(change));
  let loading = other.load();
  await sleep(2);
  other.destroy();
  await loading;
  assert.equal(other.loaded, false);
  assert.equal(changes.length, 1, "a destroyed store reports nothing");
  assert.equal(Zotero.errors.length, 0);
});

// ---- Version 0.4 ---------------------------------------------------------------

function scoped(scope, libraries) {
  let Zotero = createZotero(libraries ? { libraries } : undefined);
  let { NoteStore } = loadPlugin(Zotero, ["search.js", "store.js"]);
  let changes = [];
  let store = new NoteStore(scope, change => changes.push(JSON.parse(JSON.stringify(change))));
  return { Zotero, store, changes };
}
const titlesOf = store => [...store.notes.values()].map(entry => entry.title).sort();

test("with attached notes asked for, a note comes with its document's title", async () => {
  let { Zotero, store } = scoped({ libraries: [1], children: true });
  let book = Zotero.addDocument("Atlas des Pyrénées", { collections: [7] });
  let gone = Zotero.addDocument("Document à la corbeille");
  Zotero.rows.get(gone).deleted = true;
  let child = Zotero.addNote("<h1>Fiche de lecture</h1><p>texte</p>", { parentID: book, notify: false });
  Zotero.addNote("<h1>Orpheline</h1>", { parentID: gone, notify: false });
  let alone = Zotero.addNote("<h1>Seule</h1>", { collections: [3], notify: false });
  await store.load();
  assert.deepEqual(titlesOf(store), ["Fiche de lecture", "Seule"], "the note of a trashed document is left out");
  let entry = store.notes.get(child);
  assert.equal(entry.parentID, book);
  assert.equal(entry.parent, "Atlas des Pyrénées");
  assert.ok(entry.haystack.includes("atlas des pyrenees"));
  // An attached note is in the collections of its document.
  assert.deepEqual([...entry.collections], [7]);
  assert.deepEqual([...store.notes.get(alone).collections], [3]);
  assert.equal(store.notes.get(alone).parentID, null);

  // The document is renamed, or moved: its notes follow.
  Zotero.rows.get(book).title = "Atlas des Alpes";
  Zotero.Notifier.trigger("modify", "item", [book]);
  await sleep(5);
  assert.equal(store.notes.get(child).parent, "Atlas des Alpes");
  Zotero.file(book, 9);
  await sleep(5);
  assert.deepEqual([...store.notes.get(child).collections].sort(), [7, 9]);
  // The document goes to the trash: its notes leave the list, and come back with it.
  Zotero.rows.get(book).deleted = true;
  Zotero.Notifier.trigger("trash", "item", [book]);
  await sleep(5);
  assert.deepEqual(titlesOf(store), ["Seule"]);
  Zotero.rows.get(book).deleted = false;
  Zotero.Notifier.trigger("modify", "item", [book]);
  await sleep(5);
  assert.deepEqual(titlesOf(store), ["Fiche de lecture", "Seule"]);
  assert.equal(Zotero.errors.length, 0);
});

test("without attached notes, documents and their notes are not even looked up", async () => {
  let { Zotero, store } = scoped({ libraries: [1], children: false });
  let book = Zotero.addDocument("Atlas");
  Zotero.addNote("<h1>Fiche</h1>", { parentID: book, notify: false });
  Zotero.addNote("<h1>Seule</h1>", { notify: false });
  await store.load();
  assert.deepEqual(titlesOf(store), ["Seule"]);
  assert.equal(Zotero.queries.some(sql => sql.includes("itemDataValues")), false);
  Zotero.queries.length = 0;
  Zotero.Notifier.trigger("modify", "item", [book]);
  await sleep(5);
  assert.equal(Zotero.queries.some(sql => sql.includes("parentItemID IN")), false);
  assert.deepEqual(titlesOf(store), ["Seule"]);
});

test("several libraries are read together, each note knowing its own", async () => {
  let libraries = [
    { libraryID: 1, libraryType: "user", name: "Ma bibliothèque", editable: true },
    { libraryID: 2, libraryType: "group", name: "Groupe", editable: false },
    { libraryID: 3, libraryType: "group", name: "Autre", editable: true }
  ];
  let { Zotero, store } = scoped({ libraries: [1, 2] }, libraries);
  let mine = Zotero.addNote("<h1>La mienne</h1>", { notify: false });
  let theirs = Zotero.addNote("<h1>Celle du groupe</h1>", { libraryID: 2, notify: false });
  Zotero.addNote("<h1>Ailleurs</h1>", { libraryID: 3, notify: false });
  await store.load();
  assert.deepEqual(titlesOf(store), ["Celle du groupe", "La mienne"]);
  assert.equal(store.notes.get(mine).libraryID, 1);
  assert.equal(store.notes.get(theirs).libraryID, 2);
  assert.equal(store.notes.get(theirs).pin, "2/KEY" + theirs);
  // A bare number still means one library.
  let single = scoped(2, libraries);
  single.Zotero.addNote("<h1>Une</h1>", { libraryID: 2, notify: false });
  single.Zotero.addNote("<h1>Pas celle-ci</h1>", { notify: false });
  await single.store.load();
  assert.deepEqual(titlesOf(single.store), ["Une"]);
});

test("a note filed in a collection, or taken out of it, is read again", async () => {
  let { Zotero, store, changes } = scoped({ libraries: [1] });
  let id = Zotero.addNote("<h1>Fiche</h1>", { notify: false });
  await store.load();
  changes.length = 0;
  Zotero.file(id, 4);
  await sleep(5);
  assert.deepEqual([...store.notes.get(id).collections], [4]);
  assert.deepEqual(changes, [{ reset: false, changed: [id], removed: [] }]);
  Zotero.file(id, 4, false);
  await sleep(5);
  assert.deepEqual([...store.notes.get(id).collections], []);
  // An event about something that is no item of a collection costs nothing.
  Zotero.queries.length = 0;
  Zotero.Notifier.trigger("add", "collection-item", ["x-y", "12"]);
  await sleep(5);
  assert.equal(Zotero.queries.length, 0);
  assert.equal(Zotero.errors.length, 0);
});

test("tags are counted over the notes that are listed", async () => {
  let { Zotero, store } = scoped({ libraries: [1] });
  Zotero.addNote("<h1>Un</h1>", { tags: ["lecture", "À lire"], notify: false });
  Zotero.addNote("<h1>Deux</h1>", { tags: ["lecture"], notify: false });
  Zotero.addNote("<h1>Trois</h1>", { notify: false });
  await store.load();
  assert.deepEqual(JSON.parse(JSON.stringify([...store.tagCounts()].sort())), [["lecture", 2], ["À lire", 1]]);
});
