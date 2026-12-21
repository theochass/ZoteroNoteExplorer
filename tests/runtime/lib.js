// SPDX-License-Identifier: AGPL-3.0-or-later
// Helpers shared by the checks. Each check file is the body of an async
// function that ends with `return results;`. Given by the runner: Zotero, win
// (the main window), ROOT (the temporary folder), XPI, VERSION and PLUGIN_ID.
const doc = win.document;
const results = [];
const check = (label, passed, detail) => {
  let text = "";
  if (!passed) {
    try { text = typeof detail === "string" ? detail : JSON.stringify(detail) ?? ""; }
    catch { text = String(detail); }
  }
  results.push([label, !!passed, text]);
};
const same = (label, actual, expected) => check(label, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
const sleep = ms => new Promise(resolve => win.setTimeout(resolve, ms));
const until = async (test, ms = 5000) => {
  for (let end = Date.now() + ms; Date.now() < end; await sleep(25)) if (await test()) return true;
  return !!(await test());
};
// The explorer of the main window, once the plugin is installed.
const x = win.ZoteroNoteExplorer;
// Errors that Zotero logged since the previous call, less three that Zotero
// logs by itself here: its message for a request that could not be sent (the
// profile has no network); the one its note editor logs when its own text
// file does not exist in Zotero's language; and the bare "uncaught exception:
// undefined" that Zotero 10.0 in English logs each time the language files
// of a plugin, whatever they hold, are added or taken away.
const offline = Zotero.getString("sync.error.checkConnection");
const errors = () => {
  let all = Zotero.getErrors(true).map(error => String(error).slice(0, 300));
  let from = Zotero.__noteExplorerErrors || 0;
  Zotero.__noteExplorerErrors = all.length;
  return all.slice(from).filter(error => !error.includes(offline) && !/proxy|NS_ERROR_(PROXY|NET|UNKNOWN_HOST|CONNECTION)/i.test(error)
    && !/uncaught exception: Object.*xpcom\/file\.js/.test(error) && error !== '[JavaScript Error: "uncaught exception: undefined"]');
};
const titles = () => x.results.map(entry => entry.title);
const byTitle = title => [...x.store.notes.values()].find(entry => entry.title === title);
// What the search field would show after this text was typed.
const search = async text => {
  x.focusSearch();
  x.input.value = text;
  x.input.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertText" }));
  await sleep(30);
  return titles();
};
const clear = async () => {
  x.focusSearch();
  x.clearQuery();
  x.select(null);
  await sleep(30);
};
// Key presses as the keyboard sends them, routed by Zotero to whatever has focus.
const keyboard = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
keyboard.beginInputTransactionForTests(win);
const key = (name, { meta = false, shift = false } = {}) => {
  let held = [];
  for (let [wanted, modifier, code] of [[meta, Zotero.isMac ? "Meta" : "Control", Zotero.isMac ? "MetaLeft" : "ControlLeft"], [shift, "Shift", "ShiftLeft"]]) {
    if (!wanted) continue;
    let event = new win.KeyboardEvent("", { key: modifier, code });
    keyboard.keydown(event);
    held.push(event);
  }
  let init = { key: name };
  if (name.length === 1) {
    init.code = /[a-z]/i.test(name) ? "Key" + name.toUpperCase() : name === " " ? "Space" : "";
    init.keyCode = name.toUpperCase().charCodeAt(0);
  }
  let event = new win.KeyboardEvent("", init);
  keyboard.keydown(event);
  keyboard.keyup(event);
  for (let modifier of held.reverse()) keyboard.keyup(modifier);
};
const typeKeys = text => { for (let character of text) key(character); };
const note = async (html, { tags = [], parentID = null, collections = [], libraryID = Zotero.Libraries.userLibraryID } = {}) => {
  let item = new Zotero.Item("note");
  item.libraryID = libraryID;
  if (parentID) item.parentID = parentID;
  item.setNote(html);
  for (let tag of tags) item.addTag(tag);
  if (collections.length) item.setCollections(collections);
  return item.saveTx();
};
const html = id => Zotero.Items.get(id).getNote();
