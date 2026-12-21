const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { ROOT, createZotero, createWindow, loadPlugin, sleep, key } = require("./helpers.cjs");

const GROUP = { libraryID: 2, libraryType: "group", name: "Groupe", editable: false };
const USER = { libraryID: 1, libraryType: "user", name: "Ma bibliothèque", editable: true };

function setup({ libraries, prefs = {}, notes = [] } = {}) {
  let Zotero = createZotero(libraries ? { libraries } : undefined);
  for (let [name, value] of Object.entries(prefs)) Zotero.Prefs.set("noteExplorer." + name, value);
  let ids = notes.map(note => (typeof note === "string"
    ? Zotero.addNote(note, { notify: false })
    : Zotero.addNote(note.note, { ...note, notify: false })));
  let window = createWindow(Zotero);
  let scope = loadPlugin(Zotero);
  let explorer = new scope.NoteExplorer(window, "jar:file:///plugin.xpi!/", "0.1.0");
  explorer.confirm = () => true;
  return { Zotero, window, document: window.document, tabs: window.Zotero_Tabs, scope, explorer, ids };
}

async function opened(options) {
  let context = setup(options);
  context.explorer.init();
  context.explorer.open();
  context.explorer.list.clientHeight = 600;
  await sleep(10);
  return context;
}

function type(explorer, text) {
  explorer.input.value = text;
  explorer.input.dispatchEvent({ type: "input" });
}

// Values built by the plugin belong to its own realm: copy them before comparing.
const plain = value => JSON.parse(JSON.stringify(value));
const titles = explorer => plain(explorer.results.map(entry => entry.title));
const selectedTitle = explorer => explorer.store.notes.get(explorer.selectedID)?.title ?? null;
// Rows are positioned by offset, so their order in the document means nothing.
const rows = explorer => [...explorer.spacer.elements].sort((a, b) => a._index - b._index);
const shownRows = explorer => rows(explorer).map(row => row.querySelector(".znx-title").textContent);

const NOTES = [
  "<h1>Carnet de bord</h1><p>Au soir, le phare d’Eckmühl enfin visible.</p>",
  "<h1>Bibliographie à compléter</h1><p>Relire le chapitre sur les carnets.</p>",
  "<h1>L’œuvre et son double</h1><p>Notes de lecture.</p>",
  "<h1>Liste de courses</h1><p>Pain, café, carnet neuf.</p>"
];

test("init adds the button, the menu item and the shortcut, and destroy removes them", () => {
  let { explorer, document, tabs, Zotero } = setup();
  let state = tabs.getState;
  explorer.init();
  let toolbar = document.getElementById("zotero-tabs-toolbar");
  assert.equal(toolbar.firstChild.id, "znx-open");
  assert.equal(toolbar.firstChild.getAttribute("tooltiptext"), "Explorateur de notes (⇧⌘E)");
  assert.equal(document.getElementById("menu_ToolsPopup").firstChild.id, "znx-menu-open");
  let shortcut = document.getElementById("znx-key-open");
  assert.equal(shortcut.getAttribute("modifiers"), "accel shift");
  assert.ok(shortcut.hasAttribute("oncommand"));
  assert.equal(shortcut.parentNode.id, "znx-keyset");
  assert.ok(document.documentElement.querySelector("link").getAttribute("href").endsWith("explorer.css?v=0.1.0"));
  for (let name of ["refocus", "focusFirst", "restoreState", "getTitle"]) {
    assert.equal(typeof tabs.tabHooks[name].noteexplorer, "function");
  }
  assert.equal(tabs._tabs.length, 1, "no tab until asked for");
  assert.equal(Zotero.Notifier.count, 1);

  explorer.destroy();
  explorer.destroy();
  for (let id of ["znx-open", "znx-menu-open", "znx-keyset", "znx-key-open"]) assert.equal(document.getElementById(id), null);
  assert.equal(document.documentElement.querySelector("link"), null);
  for (let name of ["refocus", "focusFirst", "restoreState", "getTitle"]) assert.equal("noteexplorer" in tabs.tabHooks[name], false);
  assert.equal(tabs.getState, state);
  assert.equal(Zotero.Notifier.count, 0);
  explorer.open();
  assert.equal(tabs._tabs.length, 1);
});

test("the button, the menu item and the shortcut all open the same tab", async () => {
  let { explorer, document, tabs } = setup();
  explorer.init();
  document.getElementById("znx-open").doCommand();
  assert.equal(tabs._tabs.length, 2);
  let tab = tabs._tabs[1];
  assert.equal(tab.type, "noteexplorer");
  assert.equal(tab.type.includes("-"), false, "Zotero splits tab types on hyphens");
  assert.equal(tab.title, "Notes");
  assert.equal(tab.data.icon, "note");
  assert.equal(tabs.selectedID, tab.id);
  assert.equal(document.activeElement, explorer.input);

  tabs.select("zotero-pane");
  document.getElementById("znx-menu-open").doCommand();
  assert.equal(tabs._tabs.length, 2);
  assert.equal(tabs.selectedID, tab.id);
  tabs.select("zotero-pane");
  document.getElementById("znx-key-open").doCommand();
  assert.equal(tabs._tabs.length, 2);
  assert.equal(tabs.selectedID, tab.id);
  assert.equal(document.activeElement, explorer.input);
  await sleep(5);
});

test("the tab stays out of Zotero's saved session and hides the context pane only while selected", async () => {
  let { explorer, document, tabs, Zotero } = await opened();
  assert.deepEqual(tabs.getState().map(tab => tab.type), ["library"]);
  assert.equal(tabs._tabs.length, 2);
  assert.equal(document.documentElement.hasAttribute("znx-active"), true);
  assert.equal(Zotero.Prefs.get("noteExplorer.tabOpen"), true);
  assert.equal(Zotero.Prefs.get("noteExplorer.tabActive"), true);
  tabs.select("zotero-pane");
  assert.equal(document.documentElement.hasAttribute("znx-active"), false);
  assert.equal(Zotero.Prefs.get("noteExplorer.tabActive"), false);
  tabs.select(explorer.tab.id);
  assert.equal(document.documentElement.hasAttribute("znx-active"), true);
  // Zotero's own restore hook must get an answer for this tab type.
  assert.deepEqual(plain(await tabs.tabHooks.restoreState.noteexplorer()), { itemID: null });
  assert.equal(await tabs.tabHooks.getTitle.noteexplorer(), "Notes");
});

test("notes are listed most recently modified first, with a count", async () => {
  let { explorer } = await opened({ notes: NOTES });
  assert.deepEqual(titles(explorer), ["Liste de courses", "L’œuvre et son double", "Bibliographie à compléter", "Carnet de bord"]);
  assert.deepEqual(shownRows(explorer), titles(explorer));
  assert.equal(explorer.count.textContent, "4 notes");
  assert.equal(explorer.selectedID, null);
  assert.equal(explorer.root.getAttribute("data-note"), "none");
  assert.equal(explorer.hint.hidden, true);
  assert.equal(explorer.clearButton.hidden, true);
  assert.equal(explorer.emptyTitle.textContent, "Tapez pour rechercher dans vos notes");
});

test("typing filters on titles and text, and selects the note whose title starts with it", async () => {
  let { explorer } = await opened({ notes: NOTES });
  type(explorer, "carnet");
  assert.deepEqual(titles(explorer), ["Carnet de bord", "Liste de courses", "Bibliographie à compléter"]);
  assert.equal(selectedTitle(explorer), "Carnet de bord");
  assert.equal(explorer.count.textContent, "3 sur 4");
  assert.equal(explorer.hint.hidden, true);
  assert.equal(explorer.clearButton.hidden, false);
  assert.equal(explorer.editor.item, null, "the editor follows after a pause");
  await sleep(130);
  assert.equal(explorer.editor.item.id, explorer.selectedID);
  assert.equal(explorer.editor.mode, "edit");
  assert.equal(explorer.editor.viewMode, "library");
  assert.equal(explorer.root.getAttribute("data-note"), "shown");

  // Accents and typography are ignored; a match in the text selects nothing.
  type(explorer, "l'oe");
  assert.equal(selectedTitle(explorer), "L’œuvre et son double");
  type(explorer, "eckmuhl");
  assert.deepEqual(titles(explorer), ["Carnet de bord"]);
  assert.equal(explorer.selectedID, null);
  assert.equal(explorer.root.getAttribute("data-note"), "none");
  assert.equal(explorer.hint.hidden, false);
  assert.equal(explorer.emptyTitle.textContent, "Aucune note n’est intitulée « eckmuhl »");
  assert.ok(explorer.emptyText.textContent.includes("ouvrir la note correspondante"));
  let row = rows(explorer)[0];
  assert.deepEqual(row.querySelectorAll("mark").map(mark => mark.textContent), ["Eckmühl"]);

  type(explorer, "zzz");
  assert.deepEqual(titles(explorer), []);
  assert.equal(explorer.spacer.elements.length, 0);
  assert.equal(explorer.count.textContent, "0 sur 4");
});

test("titles and excerpts are inserted as text, never parsed as markup", async () => {
  let { explorer } = await opened({ notes: ["<h1>a &lt;img src=x onerror=alert(1)&gt; b</h1><p>&lt;b&gt;gras&lt;/b&gt;</p>"] });
  type(explorer, "img");
  let row = rows(explorer)[0];
  assert.equal(row.querySelector(".znx-title").textContent, "a <img src=x onerror=alert(1)> b");
  assert.equal(row.querySelector(".znx-excerpt").textContent, "<b>gras</b>");
  assert.deepEqual(row.querySelectorAll("img"), []);
  assert.deepEqual(row.querySelectorAll("b"), []);
  assert.equal(fs.readFileSync(path.join(ROOT, "explorer.js"), "utf8").includes("innerHTML"), false);
});

test("Enter creates a note titled with the search text when none is selected", async () => {
  let { explorer, Zotero, document } = await opened({ notes: NOTES });
  type(explorer, "  Idée <neuve> & test ");
  assert.equal(explorer.selectedID, null);
  explorer.input.dispatchEvent(key("Enter"));
  explorer.input.dispatchEvent(key("Enter"));
  await sleep(40);
  let created = [...Zotero.rows.values()].filter(row => row.note.includes("neuve"));
  assert.equal(created.length, 1, "a second Enter while saving does not create a second note");
  assert.equal(created[0].note, "<h1>Idée &lt;neuve&gt; &amp; test</h1>\n<p></p>");
  assert.equal(created[0].libraryID, 1);
  assert.equal(explorer.selectedID, created[0].id);
  assert.equal(selectedTitle(explorer), "Idée <neuve> & test");
  assert.equal(explorer.editor.item.id, created[0].id);
  assert.equal(explorer.editor.focused, 1);
  assert.equal(document.activeElement, explorer.editor);
  assert.equal(explorer.root.getAttribute("data-focus"), "editor");
  assert.equal(explorer.hint.hidden, true);
  assert.equal(Zotero.errors.length, 0);
  await sleep(80);
  assert.deepEqual(explorer.editor.frame.caret, ["all", "end"], "the caret goes under the new title");
});

test("Enter edits the selected note; Escape comes back to the field, then clears it", async () => {
  let { explorer, Zotero, document } = await opened({ notes: NOTES });
  type(explorer, "liste");
  let enter = key("Enter");
  explorer.input.dispatchEvent(enter);
  assert.equal(enter.defaultPrevented, true);
  await sleep(20);
  assert.equal(Zotero.rows.size, NOTES.length, "nothing was created");
  assert.equal(document.activeElement, explorer.editor);
  assert.equal(explorer.editor.item.id, explorer.selectedID);

  // Zotero's editor has already handled the key when it reaches the window.
  let inText = { classList: { contains: name => name === "ProseMirror" } };
  explorer.editor.dispatchEvent(key("Escape", { target: inText, defaultPrevented: true }));
  assert.equal(document.activeElement, explorer.input);
  assert.equal(explorer.input.selectedAll, true);
  assert.equal(explorer.input.value, "liste");

  // Escape in one of the editor's popups is left to the popup.
  await explorer.focusEditor();
  let inPopup = { classList: { contains: () => false } };
  explorer.editor.dispatchEvent(key("Escape", { target: inPopup, defaultPrevented: true }));
  assert.equal(document.activeElement, explorer.editor);

  explorer.focusSearch();
  explorer.input.dispatchEvent(key("Escape"));
  assert.equal(explorer.input.value, "");
  assert.equal(explorer.selectedID, null);
  assert.equal(explorer.results.length, NOTES.length);
  let again = key("Escape");
  explorer.input.dispatchEvent(again);
  assert.equal(again.defaultPrevented, true);
});

test("the search shortcuts work from the editor, which keeps its own find", async () => {
  let { explorer, document } = await opened({ notes: NOTES });
  type(explorer, "liste");
  await explorer.focusEditor();
  let find = key("f", { metaKey: true });
  explorer.editor.dispatchEvent(find);
  assert.equal(document.activeElement, explorer.editor);
  assert.notEqual(find.defaultPrevented, true);
  let go = key("l", { metaKey: true });
  explorer.editor.dispatchEvent(go);
  assert.equal(document.activeElement, explorer.input);
  assert.equal(go.defaultPrevented, true);
  explorer.list.focus();
  explorer.list.dispatchEvent(key("f", { metaKey: true }));
  assert.equal(document.activeElement, explorer.input);
  // Other shortcuts are left alone.
  let other = key("l", { metaKey: true, shiftKey: true });
  explorer.list.dispatchEvent(other);
  assert.notEqual(other.defaultPrevented, true);
});

test("arrow keys browse the list from the field and from the list", async () => {
  let { explorer, document } = await opened({ notes: NOTES });
  explorer.input.dispatchEvent(key("ArrowUp"));
  assert.equal(explorer.selectedID, null);
  explorer.input.dispatchEvent(key("ArrowDown"));
  assert.equal(selectedTitle(explorer), "Liste de courses");
  explorer.input.dispatchEvent(key("ArrowDown"));
  assert.equal(selectedTitle(explorer), "L’œuvre et son double");
  assert.equal(explorer.input.value, "", "browsing does not change the search text");
  explorer.input.dispatchEvent(key("ArrowUp"));
  explorer.input.dispatchEvent(key("ArrowUp"));
  assert.equal(selectedTitle(explorer), "Liste de courses");
  assert.deepEqual(rows(explorer).map(row => row.classList.contains("znx-selected")), [true, false, false, false]);

  explorer.list.focus();
  explorer.list.dispatchEvent(key("End"));
  assert.equal(selectedTitle(explorer), "Carnet de bord");
  explorer.list.dispatchEvent(key("Home"));
  assert.equal(selectedTitle(explorer), "Liste de courses");
  explorer.list.dispatchEvent(key("b"));
  assert.equal(document.activeElement, explorer.input, "typing over the list continues in the field");
  await sleep(130);
  assert.equal(explorer.editor.item.id, explorer.selectedID);
});

test("a click selects a note at once and a double click edits it", async () => {
  let { explorer, document } = await opened({ notes: NOTES });
  let row = rows(explorer)[2];
  row.querySelector(".znx-title").dispatchEvent({ type: "mousedown", button: 0 });
  assert.equal(selectedTitle(explorer), "Bibliographie à compléter");
  await sleep(5);
  assert.equal(explorer.editor.item.id, explorer.selectedID);
  rows(explorer)[3].dispatchEvent({ type: "mousedown", button: 2 });
  assert.equal(selectedTitle(explorer), "Bibliographie à compléter");
  row.dispatchEvent({ type: "dblclick" });
  await sleep(5);
  assert.equal(document.activeElement, explorer.editor);
});

test("trashing asks first, then selects the neighbouring note", async () => {
  let { explorer, Zotero } = await opened({ notes: NOTES });
  explorer.list.focus();
  explorer.list.dispatchEvent(key("ArrowDown"));
  explorer.list.dispatchEvent(key("ArrowDown"));
  let asked = [];
  explorer.confirm = (title, text) => { asked.push([title, text]); return false; };
  explorer.list.dispatchEvent(key("Backspace"));
  await sleep(10);
  assert.deepEqual(plain(asked), [["Mettre à la corbeille", "Mettre « L’œuvre et son double » à la corbeille ?"]]);
  assert.equal(explorer.results.length, 4);

  explorer.confirm = () => true;
  explorer.list.dispatchEvent(key("Delete"));
  await sleep(10);
  assert.equal([...Zotero.rows.values()].filter(row => row.deleted).length, 1);
  assert.deepEqual(titles(explorer), ["Liste de courses", "Bibliographie à compléter", "Carnet de bord"]);
  assert.equal(selectedTitle(explorer), "Bibliographie à compléter");
  assert.equal(explorer.editor.item.id, explorer.selectedID);
  assert.equal(explorer.count.textContent, "3 notes");

  // The last note of the list falls back on the one before it.
  explorer.list.dispatchEvent(key("End"));
  explorer.list.dispatchEvent(key("Delete"));
  await sleep(10);
  assert.equal(selectedTitle(explorer), "Bibliographie à compléter");
  explorer.list.dispatchEvent(key("Delete"));
  explorer.list.dispatchEvent(key("Home"));
  await sleep(10);
  explorer.list.dispatchEvent(key("Delete"));
  await sleep(10);
  assert.equal(explorer.selectedID, null);
  assert.equal(explorer.root.getAttribute("data-note"), "none");
  assert.equal(explorer.count.textContent, "0 notes");
});

test("a note being edited stays listed when it stops matching the search", async () => {
  let { explorer, Zotero, ids } = await opened({ notes: NOTES });
  type(explorer, "liste");
  assert.equal(explorer.selectedID, ids[3]);
  Zotero.editNote(ids[3], { note: "<h1>Courses</h1><p>Pain.</p>" });
  Zotero.editNote(ids[0], { note: "<h1>Liste des escales</h1>" });
  await sleep(10);
  assert.deepEqual(titles(explorer), ["Liste des escales", "Courses"]);
  assert.equal(explorer.selectedID, ids[3]);
  assert.deepEqual(shownRows(explorer), ["Liste des escales", "Courses"]);
  // Once another search is typed, the note is filtered like any other.
  type(explorer, "liste d");
  assert.deepEqual(titles(explorer), ["Liste des escales"]);
});

test("notes that arrive from elsewhere appear without disturbing the selection", async () => {
  let { explorer, Zotero } = await opened({ notes: NOTES });
  explorer.input.dispatchEvent(key("ArrowDown"));
  let selected = explorer.selectedID;
  Zotero.addNote("<h1>Synchronisée</h1>", { modified: Date.UTC(2027, 0, 1) });
  await sleep(10);
  assert.equal(titles(explorer)[0], "Synchronisée");
  assert.equal(explorer.selectedID, selected);
  assert.equal(explorer.count.textContent, "5 notes");
});

test("text typed while the notes are loading is applied once they are there", async () => {
  let context = setup({ notes: NOTES });
  let { explorer } = context;
  explorer.init();
  explorer.open();
  assert.equal(explorer.count.textContent, "Chargement des notes…");
  type(explorer, "biblio");
  assert.equal(explorer.selectedID, null);
  assert.equal(explorer.hint.hidden, true, "nothing can be created before the notes are known");
  explorer.input.dispatchEvent(key("Enter"));
  await sleep(10);
  assert.equal(context.Zotero.rows.size, NOTES.length);
  assert.equal(selectedTitle(explorer), "Bibliographie à compléter");
});

test("a read-only library can be searched but not written to", async () => {
  let { explorer, Zotero } = await opened({
    libraries: [USER, GROUP], prefs: { libraryID: 2 },
    notes: [{ note: "<h1>Note du groupe</h1>", libraryID: 2 }, { note: "<h1>Note personnelle</h1>" }]
  });
  assert.deepEqual(titles(explorer), ["Note du groupe"]);
  type(explorer, "nouvelle");
  assert.equal(explorer.hint.hidden, true);
  assert.equal(explorer.emptyText.textContent, "Cette bibliothèque est en lecture seule");
  explorer.input.dispatchEvent(key("Enter"));
  await sleep(10);
  assert.equal(Zotero.rows.size, 2);

  type(explorer, "note");
  await sleep(130);
  assert.equal(explorer.editor.mode, "view");
  let asked = 0;
  explorer.confirm = () => { asked++; return true; };
  explorer.list.dispatchEvent(key("Delete"));
  await sleep(10);
  assert.equal(asked, 0);
  assert.equal([...Zotero.rows.values()].some(row => row.deleted), false);
  rows(explorer)[0].dispatchEvent({ type: "contextmenu", screenX: 1, screenY: 1 });
  assert.equal(explorer.rowMenu.querySelector('[data-action="trash"]').disabled, true);
});

test("the options menu sorts, changes the layout and switches library", async () => {
  let { explorer, Zotero } = await opened({
    libraries: [USER, { ...GROUP, editable: true }],
    notes: [...NOTES, { note: "<h1>Note du groupe</h1>", libraryID: 2 }]
  });
  let choose = (group, value) => {
    explorer.optionsButton.dispatchEvent({ type: "click" });
    let item = explorer.optionsMenu.querySelector(`[data-group="${group}"][data-value="${value}"]`);
    item.dispatchEvent({ type: "command" });
  };
  explorer.optionsButton.dispatchEvent({ type: "click" });
  let items = explorer.optionsMenu.querySelectorAll("menuitem");
  assert.deepEqual(items.map(item => item.getAttribute("label")), [
    "Trier par date de modification", "Trier par date de création", "Trier par titre",
    "Liste à gauche", "Liste en haut", "Afficher les extraits", "Ma bibliothèque", "Groupe", "Rétablir la taille du texte"
  ]);
  assert.deepEqual(items.filter(item => item.hasAttribute("checked")).map(item => item.getAttribute("data-value") || item.getAttribute("data-group")),
    ["modified", "side", "previews", "1"]);
  assert.equal(items.at(-1).getAttribute("disabled"), "true", "nothing to reset at the normal size");

  explorer.input.dispatchEvent(key("ArrowDown"));
  let selected = explorer.selectedID;
  choose("sort", "title");
  assert.deepEqual(titles(explorer), ["Bibliographie à compléter", "Carnet de bord", "L’œuvre et son double", "Liste de courses"]);
  assert.equal(explorer.selectedID, selected);
  assert.equal(Zotero.Prefs.get("noteExplorer.sort"), "title");

  assert.equal(explorer.listPane.style.flexBasis, "320px");
  assert.equal(explorer.spacer.style.height, 4 * 66 + "px");
  choose("layout", "stack");
  assert.equal(explorer.root.getAttribute("data-layout"), "stack");
  assert.equal(explorer.listPane.style.flexBasis, "220px");
  assert.equal(explorer.spacer.style.height, 4 * 28 + "px");
  assert.equal(rows(explorer)[1].style.transform, "translateY(28px)");
  assert.equal(Zotero.Prefs.get("noteExplorer.layout"), "stack");

  type(explorer, "carnet");
  choose("library", "2");
  await sleep(10);
  assert.equal(explorer.input.value, "");
  assert.deepEqual(titles(explorer), ["Note du groupe"]);
  assert.equal(explorer.selectedID, null);
  assert.equal(Zotero.Prefs.get("noteExplorer.libraryID"), 2);
  assert.equal(Zotero.Notifier.count, 2, "the previous library's store stopped listening");
  type(explorer, "Dans le groupe");
  explorer.input.dispatchEvent(key("Enter"));
  await sleep(40);
  assert.equal([...Zotero.rows.values()].find(row => row.note.includes("Dans le groupe")).libraryID, 2);
});

test("the row menu shows the note in the library or opens it in a window", async () => {
  let { explorer, Zotero, window, tabs, ids } = await opened({ notes: NOTES });
  let row = rows(explorer)[1];
  let event = { type: "contextmenu", screenX: 10, screenY: 10 };
  row.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(explorer.selectedID, ids[2]);
  assert.equal(explorer.rowMenu.opened, true);
  assert.equal(explorer.rowMenu.querySelector('[data-action="trash"]').disabled, false);
  explorer.rowMenu.querySelector('[data-action="window"]').dispatchEvent({ type: "command" });
  await sleep(5);
  assert.deepEqual(plain(Zotero.Notes.opened), [[ids[2], { openInWindow: true }]]);
  explorer.rowMenu.querySelector('[data-action="show"]').dispatchEvent({ type: "command" });
  await sleep(5);
  assert.equal(tabs.selectedID, "zotero-pane");
  assert.deepEqual(plain(window.ZoteroPane.selected), [ids[2]]);
});

test("only the rows in view exist, however many notes there are", async () => {
  let notes = Array.from({ length: 2000 }, (_, index) => `<h1>Note ${String(index).padStart(4, "0")}</h1><p>texte ${index}</p>`);
  let { explorer } = await opened({ notes, prefs: { sort: "title" } });
  assert.equal(explorer.results.length, 2000);
  assert.equal(explorer.spacer.style.height, 2000 * 66 + "px");
  assert.ok(explorer.spacer.elements.length <= 20, `${explorer.spacer.elements.length} rows`);
  assert.equal(shownRows(explorer)[0], "Note 0000");

  explorer.list.scrollTop = 1000 * 66;
  explorer.list.dispatchEvent({ type: "scroll" });
  await sleep(10);
  assert.ok(explorer.spacer.elements.length <= 20);
  assert.ok(shownRows(explorer).includes("Note 1000"));
  assert.equal(shownRows(explorer).includes("Note 0000"), false);
  let row = explorer.spacer.elements.find(item => item.querySelector(".znx-title").textContent === "Note 1000");
  assert.equal(row.style.transform, `translateY(${1000 * 66}px)`);

  // Moving the selection scrolls it into view.
  explorer.list.dispatchEvent(key("End"));
  assert.equal(explorer.list.scrollTop, 2000 * 66 - 600);
  assert.ok(shownRows(explorer).includes("Note 1999"));
  type(explorer, "note 0042");
  assert.equal(explorer.list.scrollTop, 0);
  assert.deepEqual(shownRows(explorer), ["Note 0042"]);
});

// The explorer as it is laid out on screen: list on the left, note on the right.
function place(explorer) {
  explorer.list.rect = { left: 0, top: 50, width: 320, height: 600 };
  explorer.editorPane.rect = { left: 320, top: 50, width: 480, height: 550 };
  explorer.editor.frame.rect = { left: 320, top: 90, width: 480, height: 400 };
}
const wheel = (init = {}) => ({ type: "wheel", deltaY: -100, deltaMode: 0, clientX: 10, clientY: 50, ...init });
// A wheel event that started in the editor's frame: its target and its coordinates belong to the frame.
const inFrame = (init = {}) => wheel({ target: { ownerGlobal: {}, ownerDocument: {} }, clientX: 100, clientY: 100, ...init });
const fiftyNotes = Array.from({ length: 50 }, (_, index) => `<h1>Note ${String(index).padStart(2, "0")}</h1><p>texte</p>`);

test("the zoom step follows the wheel, faster for a pinch, and is symmetrical", () => {
  let { NoteExplorer } = setup().scope;
  let near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value} is not ${expected}`);
  near(NoteExplorer.zoomFactor(-3, 1, false), Math.exp(0.12));
  near(NoteExplorer.zoomFactor(-3, 1, false) * NoteExplorer.zoomFactor(3, 1, false), 1);
  near(NoteExplorer.zoomFactor(-10, 0, true), Math.exp(0.1));
  near(NoteExplorer.zoomFactor(-10, 0, false), Math.exp(0.02));
  near(NoteExplorer.zoomFactor(-5000, 0, false), Math.exp(0.25));
  near(NoteExplorer.zoomFactor(1, 2, false), Math.exp(-0.25));
  assert.equal(NoteExplorer.zoomFactor(0, 0, true), 1);
  for (let [value, expected] of [[100, 100], [10, 60], [5000, 300], ["abc", 100], [undefined, 100], [-3, 100], ["150", 150]]) {
    assert.equal(NoteExplorer.clampZoom(value), expected);
  }
});

test("Ctrl or Cmd with the wheel over the list changes its text size and keeps the row under the pointer", async () => {
  let { explorer, Zotero } = await opened({ notes: fiftyNotes, prefs: { sort: "title" } });
  place(explorer);
  let plainWheel = wheel();
  rows(explorer)[0].dispatchEvent(plainWheel);
  assert.notEqual(plainWheel.defaultPrevented, true, "an ordinary scroll is left alone");
  assert.equal(explorer.zoom.list, 100);
  assert.equal(explorer.root.style["--znx-zoom"], "1");
  assert.equal(explorer.root.style["--znx-row"], "66px");

  explorer.list.scrollTop = 10 * 66;
  explorer.list.dispatchEvent({ type: "scroll" });
  await sleep(5);
  let zoom = wheel({ ctrlKey: true });
  rows(explorer)[0].dispatchEvent(zoom);
  assert.equal(zoom.defaultPrevented, true);
  assert.equal(explorer.zoom.list, 128);
  assert.equal(explorer.zoom.note, 100);
  assert.equal(explorer.root.style["--znx-zoom"], "1.28");
  assert.equal(explorer.root.style["--znx-row"], "84px");
  assert.equal(explorer.spacer.style.height, 50 * 84 + "px");
  assert.equal(explorer.list.scrollTop, 10 * 84, "the row at the pointer has not moved");
  assert.ok(shownRows(explorer).includes("Note 10"));
  for (let row of rows(explorer)) assert.equal(row.style.transform, `translateY(${row._index * 84}px)`);
  assert.equal(explorer.editor.frame.browsingContext.textZoom, 1);

  // Cmd with a wheel takes smaller steps than a pinch.
  explorer.list.dispatchEvent(wheel({ metaKey: true, deltaY: 100 }));
  assert.equal(explorer.zoom.list, 105);
  // A wheel with no vertical movement, or with Alt, changes nothing.
  let flat = wheel({ ctrlKey: true, deltaY: 0 });
  explorer.list.dispatchEvent(flat);
  assert.equal(flat.defaultPrevented, true);
  let alt = wheel({ ctrlKey: true, altKey: true });
  explorer.list.dispatchEvent(alt);
  assert.notEqual(alt.defaultPrevented, true);
  assert.equal(explorer.zoom.list, 105);

  assert.equal(Zotero.Prefs.get("noteExplorer.listZoom"), 100, "saved once the gesture has settled");
  await sleep(450);
  assert.equal(Zotero.Prefs.get("noteExplorer.listZoom"), 105);
  assert.equal(Zotero.Prefs.get("noteExplorer.noteZoom"), 100);
});

test("over the note, the wheel changes the size of the note's text only", async () => {
  let { explorer, Zotero } = await opened({ notes: NOTES });
  place(explorer);
  type(explorer, "liste");
  await sleep(130);
  let frame = explorer.editor.frame;
  let event = inFrame({ metaKey: true });
  explorer.editor.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true, "the note does not scroll while it is zoomed");
  assert.equal(explorer.zoom.note, 122);
  assert.equal(frame.browsingContext.textZoom, 1.22);
  assert.equal(explorer.zoom.list, 100);
  assert.equal(explorer.root.style["--znx-row"], "66px");

  // A gesture keeps the target it started on: the pointer's position decides.
  explorer.editor.dispatchEvent(inFrame({ ctrlKey: true, clientX: -281, clientY: 20 }));
  assert.equal(explorer.zoom.note, 122);
  assert.equal(explorer.zoom.list, 128);
  // Over the editor's own boxes under the frame, and over the empty pane.
  explorer.editor.dispatchEvent(inFrame({ metaKey: true, clientY: 450, deltaY: 100 }));
  assert.equal(explorer.zoom.note, 100);
  explorer.editorPane.dispatchEvent(wheel({ metaKey: true, clientX: 500, clientY: 300 }));
  assert.equal(explorer.zoom.note, 122);

  // The size follows from one note to the next.
  frame.browsingContext.textZoom = 1;
  type(explorer, "carnet");
  await sleep(130);
  assert.equal(frame.browsingContext.textZoom, 1.22);
  explorer.window.Zotero_Tabs.close(explorer.tab.id);
  assert.equal(Zotero.Prefs.get("noteExplorer.noteZoom"), 122, "closing the tab does not lose a size just chosen");
  assert.equal(Zotero.Prefs.get("noteExplorer.listZoom"), 128);
});

test("the text size stays within limits and stops at the normal size on its way through", async () => {
  let { explorer } = await opened({ notes: NOTES });
  place(explorer);
  for (let step = 0; step < 12; step++) explorer.list.dispatchEvent(wheel({ ctrlKey: true }));
  assert.equal(explorer.zoom.list, 300);
  for (let step = 0; step < 12; step++) explorer.list.dispatchEvent(wheel({ ctrlKey: true, deltaY: 100 }));
  assert.equal(explorer.zoom.list, 60);
  assert.equal(explorer.root.style["--znx-row"], "40px");

  explorer.setZoom("list", 110);
  explorer.list.dispatchEvent(wheel({ ctrlKey: true, deltaY: 100 }));
  assert.equal(explorer.zoom.list, 100);
  explorer.list.dispatchEvent(wheel({ ctrlKey: true, deltaY: 100 }));
  assert.equal(explorer.zoom.list, 78);
  // Small steps of a pinch add up even when each is under one percent.
  explorer.setZoom("note", 100);
  for (let step = 0; step < 10; step++) explorer.editor.dispatchEvent(inFrame({ ctrlKey: true, deltaY: -0.4 }));
  assert.equal(explorer.zoom.note, 104);
});

test("the menu resets both text sizes", async () => {
  let { explorer, Zotero } = await opened({ notes: NOTES });
  place(explorer);
  explorer.list.dispatchEvent(wheel({ ctrlKey: true }));
  explorer.editor.dispatchEvent(inFrame({ metaKey: true }));
  explorer.optionsButton.dispatchEvent({ type: "click" });
  let reset = explorer.optionsMenu.querySelector('[data-group="zoom"]');
  assert.equal(reset.getAttribute("label"), "Rétablir la taille du texte (liste 128 %, note 122 %)");
  assert.equal(reset.hasAttribute("disabled"), false);
  reset.dispatchEvent({ type: "command" });
  assert.deepEqual({ ...explorer.zoom }, { list: 100, note: 100 });
  assert.equal(explorer.root.style["--znx-zoom"], "1");
  assert.equal(explorer.root.style["--znx-row"], "66px");
  assert.equal(explorer.editor.frame.browsingContext.textZoom, 1);
  await sleep(450);
  assert.equal(Zotero.Prefs.get("noteExplorer.listZoom"), 100);
  assert.equal(Zotero.Prefs.get("noteExplorer.noteZoom"), 100);
});

test("text sizes and the previews setting are restored, and odd values ignored", async () => {
  let { explorer } = await opened({ notes: NOTES, prefs: { listZoom: 150, noteZoom: 200, previews: false } });
  assert.equal(explorer.root.getAttribute("data-previews"), "false");
  assert.equal(explorer.root.style["--znx-zoom"], "1.5");
  assert.equal(explorer.root.style["--znx-row"], "42px");
  assert.equal(rows(explorer)[1].style.transform, "translateY(42px)");
  type(explorer, "liste");
  await sleep(130);
  assert.equal(explorer.editor.frame.browsingContext.textZoom, 2);

  let odd = await opened({ notes: NOTES, prefs: { listZoom: "abc", noteZoom: 5000, previews: "no" } });
  assert.deepEqual({ ...odd.explorer.zoom }, { list: 100, note: 300 });
  assert.equal(odd.explorer.previews, true);
});

test("without previews the list is a column of titles, in either layout", async () => {
  let { explorer, Zotero } = await opened({ notes: fiftyNotes, prefs: { sort: "title" } });
  place(explorer);
  let choose = (group, value) => {
    explorer.optionsButton.dispatchEvent({ type: "click" });
    let selector = value ? `[data-group="${group}"][data-value="${value}"]` : `[data-group="${group}"]`;
    explorer.optionsMenu.querySelector(selector).dispatchEvent({ type: "command" });
  };
  let excerpts = () => rows(explorer).map(row => row.querySelector(".znx-excerpt").textContent);
  assert.equal(explorer.root.getAttribute("data-previews"), "true");
  assert.ok(excerpts().every(text => text === "texte"));

  explorer.list.scrollTop = 20 * 66;
  explorer.list.dispatchEvent({ type: "scroll" });
  await sleep(5);
  choose("previews");
  assert.equal(explorer.root.getAttribute("data-previews"), "false");
  assert.equal(Zotero.Prefs.get("noteExplorer.previews"), false);
  assert.equal(explorer.root.style["--znx-row"], "28px");
  assert.equal(explorer.spacer.style.height, 50 * 28 + "px");
  assert.equal(explorer.list.scrollTop, 20 * 28, "the list stays on the same notes");
  assert.ok(shownRows(explorer).includes("Note 20"));
  assert.ok(excerpts().every(text => text === ""));
  for (let row of rows(explorer)) assert.equal(row.style.transform, `translateY(${row._index * 28}px)`);
  explorer.optionsButton.dispatchEvent({ type: "click" });
  assert.equal(explorer.optionsMenu.querySelector('[data-group="previews"]').hasAttribute("checked"), false);

  // Searching still finds text that the list no longer shows.
  type(explorer, "texte");
  assert.equal(explorer.results.length, 50);
  type(explorer, "");
  choose("layout", "stack");
  assert.equal(explorer.root.style["--znx-row"], "28px");
  explorer.list.dispatchEvent(wheel({ ctrlKey: true }));
  assert.equal(explorer.root.style["--znx-row"], "36px");
  choose("previews");
  assert.equal(explorer.root.getAttribute("data-previews"), "true");
  assert.equal(explorer.root.style["--znx-row"], "36px");
  assert.ok(excerpts().every(text => text === "texte"), "rows drawn without previews get their text back");
  choose("layout", "side");
  assert.equal(explorer.root.style["--znx-row"], "84px");
});

test("when the note being written disappears, the keyboard leaves the editor", async () => {
  let { explorer, Zotero, document, ids } = await opened({ notes: NOTES });
  type(explorer, "liste");
  await explorer.focusEditor();
  assert.equal(document.activeElement, explorer.editor);
  await Zotero.Items.trashTx([ids[3]]);
  await sleep(10);
  assert.equal(explorer.selectedID, null, "nothing else matched");
  assert.equal(document.activeElement, explorer.input, "typing must not carry on into a hidden note");

  // With a neighbour to fall back on, it is shown but not given the keyboard.
  type(explorer, "");
  explorer.input.dispatchEvent(key("ArrowDown"));
  await explorer.focusEditor();
  let selected = explorer.selectedID;
  Zotero.eraseNote(selected);
  await sleep(10);
  assert.notEqual(explorer.selectedID, null);
  assert.notEqual(explorer.selectedID, selected);
  assert.equal(explorer.editor.item.id, explorer.selectedID);
  assert.equal(document.activeElement, explorer.input);
  assert.equal(explorer.root.getAttribute("data-focus"), "search");
});

test("the list order is kept up to date through any sequence of changes", async () => {
  let seed = 7;
  let random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let pick = list => list[Math.floor(random() * list.length)];
  let words = ["carnet", "Écrire", "œuvre", "liste", "Zotero", "index", "marée", "été", "Note 2", "note 10"];
  let note = () => `<h1>${pick(words)} ${pick(words)}</h1><p>${pick(words)}</p>`;
  let stamp = () => `2027-0${1 + Math.floor(random() * 9)}-1${Math.floor(random() * 9)} 10:00:00`;
  for (let sort of ["modified", "added", "title"]) {
    let { explorer, Zotero, scope } = await opened({ notes: Array.from({ length: 40 }, note), prefs: { sort } });
    let check = label => {
      let expected = scope.NoteSearch.search(explorer.store.list(), explorer.query, {
        sort, collator: explorer.collator, pinID: explorer.selectedID
      });
      assert.deepEqual(plain(explorer.results.map(entry => entry.id)), plain(expected.items.map(entry => entry.id)), `${sort}, ${label}`);
      assert.equal(explorer.ordered.length, explorer.store.notes.size);
    };
    check("at start");
    for (let step = 0; step < 60; step++) {
      let ids = [...explorer.store.notes.keys()];
      let action = pick(["edit", "edit", "edit", "add", "erase", "trash", "query"]);
      if (action === "edit") Zotero.editNote(pick(ids), { note: note(), modified: stamp() });
      else if (action === "add") Zotero.addNote(note(), { modified: Date.UTC(2027, Math.floor(random() * 9), 3) });
      else if (action === "erase" && ids.length > 5) Zotero.eraseNote(pick(ids));
      else if (action === "trash" && ids.length > 5) await Zotero.Items.trashTx([pick(ids)]);
      else type(explorer, pick(["", "carnet", "e", "note 1", "zz"]));
      await sleep(2);
      check(`step ${step} (${action})`);
    }
    // A large batch takes the other path: one sort instead of many insertions.
    for (let index = 0; index < 100; index++) Zotero.addNote(note(), { notify: false, modified: Date.UTC(2027, index % 9, 5) });
    Zotero.Notifier.trigger("add", "item", [...Zotero.rows.keys()]);
    await sleep(10);
    check("after a batch");
  }
});

test("a library that cannot be read says so instead of loading forever", async () => {
  let context = setup({ notes: NOTES });
  context.Zotero.DB.queryAsync = async () => { throw new Error("database is locked"); };
  context.explorer.init();
  context.explorer.open();
  assert.equal(context.explorer.count.textContent, "Chargement des notes…");
  await sleep(10);
  assert.equal(context.explorer.count.textContent, "Lecture des notes impossible");
  assert.equal(context.Zotero.errors.length, 1, "logged once");
  assert.equal(context.explorer.hint.hidden, true);
});

test("the active-tab preference is written only when it changes", async () => {
  let { explorer, tabs, Zotero } = await opened({ notes: NOTES });
  let writes = () => Zotero.Prefs.writes.filter(name => name === "noteExplorer.tabActive").length;
  assert.equal(writes(), 1);
  Zotero.Notifier.trigger("add", "tab", ["another"]);
  Zotero.Notifier.trigger("modify", "tab", ["another"]);
  assert.equal(writes(), 1);
  tabs.select("zotero-pane");
  tabs.select(explorer.tab.id);
  assert.equal(writes(), 3);
});

test("dragging the splitter resizes the list within limits and remembers the size", async () => {
  let { explorer, Zotero } = await opened({ notes: NOTES });
  let splitter = explorer.splitter;
  splitter.dispatchEvent({ type: "pointerdown", button: 0, clientX: 800, clientY: 0, pointerId: 1 });
  assert.equal(explorer.root.classList.contains("znx-dragging"), true);
  splitter.dispatchEvent({ type: "pointermove", clientX: 400, clientY: 0 });
  assert.equal(explorer.listPane.style.flexBasis, "400px");
  splitter.dispatchEvent({ type: "pointermove", clientX: -5000, clientY: 0 });
  assert.equal(explorer.listPane.style.flexBasis, "180px");
  splitter.dispatchEvent({ type: "pointermove", clientX: 5000, clientY: 0 });
  assert.equal(explorer.listPane.style.flexBasis, "560px");
  splitter.dispatchEvent({ type: "pointerup" });
  assert.equal(explorer.root.classList.contains("znx-dragging"), false);
  assert.equal(Zotero.Prefs.get("noteExplorer.listWidth"), 560);
  splitter.dispatchEvent({ type: "pointermove", clientX: 300, clientY: 0 });
  assert.equal(explorer.listPane.style.flexBasis, "560px");
});

test("coming back to the tab puts the focus back where it was", async () => {
  let { explorer, document, tabs } = await opened({ notes: NOTES });
  type(explorer, "liste");
  await explorer.focusEditor();
  tabs.select("zotero-pane");
  document.activeElement = null;
  tabs.select(explorer.tab.id);
  await sleep(5);
  assert.equal(document.activeElement, explorer.editor);
  explorer.focusSearch();
  tabs.select("zotero-pane");
  document.activeElement = null;
  tabs.select(explorer.tab.id);
  await sleep(5);
  assert.equal(document.activeElement, explorer.input);
});

test("closing the tab releases the editor and the store, and is remembered", async () => {
  let { explorer, tabs, Zotero, document } = await opened({ notes: NOTES });
  type(explorer, "liste");
  let editor = explorer.editor, id = explorer.tab.id;
  tabs.close(id);
  assert.equal(editor.destroyed, 1);
  assert.equal(explorer.tab, null);
  assert.equal(explorer.store, null);
  assert.equal(Zotero.Notifier.count, 1, "only the tab observer is left");
  assert.equal(Zotero.Prefs.get("noteExplorer.tabOpen"), false);
  assert.equal(document.documentElement.hasAttribute("znx-active"), false);
  await sleep(130);
  assert.equal(Zotero.errors.length, 0);
  Zotero.addNote("<h1>Après fermeture</h1>");
  await sleep(10);
  assert.equal(Zotero.errors.length, 0);

  explorer.open();
  await sleep(10);
  assert.notEqual(explorer.tab.id, id);
  assert.equal(explorer.input.value, "");
  assert.equal(explorer.results.length, NOTES.length + 1);
  assert.equal(Zotero.Prefs.get("noteExplorer.tabOpen"), true);
});

test("disabling the plugin closes the tab but remembers it was open", async () => {
  let { explorer, tabs, Zotero, document } = await opened({ notes: NOTES });
  let editor = explorer.editor, id = explorer.tab.id;
  explorer.destroy();
  assert.deepEqual(tabs.closed, [id]);
  assert.equal(tabs._tabs.length, 1);
  assert.equal(editor.destroyed, 1);
  assert.equal(Zotero.Prefs.get("noteExplorer.tabOpen"), true);
  assert.equal(Zotero.Notifier.count, 0);
  assert.equal(document.getElementById("znx-open"), null);
  assert.equal(document.documentElement.hasAttribute("znx-active"), false);
});

test("a closing window keeps its session filter and saves nothing about the tab", async () => {
  let { explorer, tabs, Zotero, document } = await opened({ notes: NOTES });
  let editor = explorer.editor;
  explorer.destroy(true);
  assert.equal(editor.destroyed, 1);
  assert.deepEqual(tabs.closed, []);
  assert.deepEqual(tabs.getState().map(tab => tab.type), ["library"], "the session Zotero saves on quit is still filtered");
  assert.equal(Zotero.Prefs.get("noteExplorer.tabOpen"), true);
  assert.equal(Zotero.Prefs.get("noteExplorer.tabActive"), true);
  assert.equal(Zotero.Notifier.count, 0);
  assert.notEqual(document.getElementById("znx-open"), null);
});

test("the tab is reopened at startup, and selected only if it was", async () => {
  for (let active of [true, false]) {
    let { explorer, tabs, document } = setup({ notes: NOTES, prefs: { tabOpen: true, tabActive: active } });
    explorer.init();
    await sleep(10);
    assert.equal(tabs._tabs.length, 2);
    assert.equal(tabs.selectedID === explorer.tab.id, active);
    assert.equal(document.activeElement === explorer.input, active);
    assert.equal(document.documentElement.hasAttribute("znx-active"), active);
    assert.equal(explorer.results.length, NOTES.length);
  }
});

test("unknown preference values fall back on the defaults", async () => {
  let { explorer, tabs } = await opened({
    notes: NOTES, prefs: { sort: "random", layout: "grid", listWidth: 12, listHeight: "x", libraryID: 77, shortcutKey: "" }
  });
  assert.equal(explorer.sort, "modified");
  assert.equal(explorer.layout, "side");
  assert.deepEqual({ ...explorer.sizes }, { side: 180, stack: 220 });
  assert.equal(explorer.libraryID, 1);
  assert.equal(tabs._tabs.length, 2);
});

test("English is used when Zotero's language has no translation", async () => {
  let context = setup({ notes: NOTES });
  context.Zotero.locale = "de-DE";
  context.Zotero.isMac = false;
  let explorer = new context.scope.NoteExplorer(context.window, "jar:file:///plugin.xpi!/", "0.1.0");
  explorer.init();
  assert.equal(context.document.getElementById("znx-open").getAttribute("tooltiptext"), "Note Explorer (Ctrl+Shift+E)");
  explorer.open();
  assert.equal(explorer.input.getAttribute("placeholder"), "Search or create…");
  await sleep(10);
});

test("both languages define the same texts with the same placeholders", () => {
  let { NoteExplorerStrings } = loadPlugin(createZotero(), ["strings.js"]);
  let holes = text => (text.match(/\{\w+\}/g) || []).sort().join();
  assert.deepEqual(Object.keys(NoteExplorerStrings.fr).sort(), Object.keys(NoteExplorerStrings.en).sort());
  for (let [name, text] of Object.entries(NoteExplorerStrings.en)) {
    assert.equal(holes(NoteExplorerStrings.fr[name]), holes(text), name);
  }
  let source = fs.readFileSync(path.join(ROOT, "explorer.js"), "utf8");
  let used = new Set([...source.matchAll(/\bt\("(\w+)"/g)].map(match => match[1]));
  for (let label of ["showInLibrary", "openInWindow", "trash", "sortModified", "sortAdded", "sortTitle", "layoutSide", "layoutStack"]) used.add(label);
  for (let name of used) assert.ok(name in NoteExplorerStrings.en, name);
});

function bootstrap() {
  let Zotero = createZotero();
  let windows = [createWindow(Zotero)];
  Zotero.getMainWindows = () => windows;
  let Services = {
    prompt: { confirm: () => true },
    scriptloader: {
      loadSubScript(url, target) {
        let context = vm.createContext({ Zotero, Services, console });
        vm.runInContext(fs.readFileSync(path.join(ROOT, url.replace("root/", "")), "utf8"), context);
        for (let name of ["NoteExplorerStrings", "NoteSearch", "NoteStore", "NoteExplorer"]) {
          if (context[name]) target[name] = context[name];
        }
        // The scripts refer to one another through the shared scope.
        Object.assign(context, target);
        loaded.push(context);
      }
    }
  };
  let loaded = [];
  let context = vm.createContext({ Zotero, Services, console });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "bootstrap.js"), "utf8"), context);
  let share = () => { for (let item of loaded) Object.assign(item, context.scope); };
  return { Zotero, windows, context, share };
}

test("the plugin starts in open windows, follows new ones and cleans up on shutdown", async () => {
  let { Zotero, windows, context, share } = bootstrap();
  await context.startup({ rootURI: "root/", version: "0.1.0" });
  share();
  let [first] = windows;
  assert.ok(first.ZoteroNoteExplorer);
  assert.notEqual(first.document.getElementById("znx-open"), null);
  await context.onMainWindowLoad({ window: first });
  assert.equal(first.document.documentElement.querySelectorAll("#znx-open").length, 1, "a window is set up once");

  let second = createWindow(Zotero);
  windows.push(second);
  await context.onMainWindowLoad({ window: second });
  assert.notEqual(second.document.getElementById("znx-open"), null);
  second.ZoteroNoteExplorer.open();
  await sleep(10);
  context.onMainWindowUnload({ window: second });
  windows.pop();
  assert.equal(second.ZoteroNoteExplorer, undefined);
  assert.equal(Zotero.Prefs.get("noteExplorer.tabOpen"), true);

  // Zotero quitting leaves the windows alone; disabling the plugin cleans them.
  context.shutdown({}, 2);
  assert.ok(first.ZoteroNoteExplorer);
  context.shutdown({}, 4);
  assert.equal(first.ZoteroNoteExplorer, undefined);
  assert.equal(first.document.getElementById("znx-open"), null);
  assert.equal(Zotero.Notifier.count, 0);
  assert.equal(Zotero.errors.length, 0);
});

test("a window without tabs is left untouched", async () => {
  let { Zotero, windows, context } = bootstrap();
  delete windows[0].Zotero_Tabs;
  await context.startup({ rootURI: "root/", version: "0.1.0" });
  assert.equal(windows[0].ZoteroNoteExplorer, undefined);
  assert.equal(windows[0].document.getElementById("znx-open"), null);
  assert.equal(windows[0].document.documentElement.querySelector("link"), null);
  assert.equal(Zotero.errors.length, 1);
  assert.equal(Zotero.Notifier.count, 0);
});

test("the package holds every file the plugin loads", () => {
  let build = fs.readFileSync(path.join(ROOT, "scripts", "build.py"), "utf8");
  let loaded = fs.readFileSync(path.join(ROOT, "bootstrap.js"), "utf8").match(/\[("[\w.]+"(, )?)+\]/)[0];
  for (let file of [...JSON.parse(loaded), "bootstrap.js", "manifest.json", "prefs.js", "explorer.css"]) {
    assert.ok(build.includes(`"${file}"`), file);
    assert.ok(fs.existsSync(path.join(ROOT, file)), file);
  }
  let manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  let rules = fs.readFileSync(path.join(ROOT, "explorer.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal(rules.includes("chrome://"), false,
    "a stylesheet in the package may not link to chrome:// images");
});
