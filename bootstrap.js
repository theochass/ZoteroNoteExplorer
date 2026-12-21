/* SPDX-License-Identifier: AGPL-3.0-or-later */
var scope;

async function startup({ id, rootURI, version }) {
  scope = { Zotero, Services, rootURI, version };
  for (let file of ["strings.js", "search.js", "markdown.js", "store.js", "highlight.js", "explorer.js"]) {
    Services.scriptloader.loadSubScript(rootURI + file, scope);
  }
  // Zotero takes the pane away itself when the plugin stops.
  try {
    Zotero.PreferencePanes?.register({
      pluginID: id, src: rootURI + "prefs.xhtml", label: "Note Explorer", image: "chrome://zotero/skin/20/universal/note.svg"
    });
  }
  catch (error) {
    Zotero.logError(error);
  }
  for (let window of Zotero.getMainWindows()) await onMainWindowLoad({ window });
}

// This Zotero lacks something the explorer is built on: say so, once, in
// place of failing in ways nobody could make sense of.
function reportUnsupported(window, lacking) {
  let language = String(Zotero.locale || "en").slice(0, 2).toLowerCase();
  let strings = scope.NoteExplorerStrings[language] || scope.NoteExplorerStrings.en;
  let message = strings.unsupported.replace("{what}", lacking.join(", "));
  Zotero.logError(new Error(message));
  if (scope.reported) return;
  scope.reported = true;
  try { Services.prompt.alert(window, "Note Explorer", message); }
  catch (error) { Zotero.logError(error); }
}

// A main window opened later is announced before it has drawn its tab bar,
// and a tab added then is left without content.
async function tabBarReady(window) {
  for (let tries = 0; tries < 400; tries++) {
    if (window.closed) return false;
    let bar = window.document.getElementById("tab-bar-container");
    if (!bar || bar.querySelector(".tab")) return true;
    await Zotero.Promise.delay(25);
  }
  return false;
}

async function onMainWindowLoad({ window }) {
  await window.Zotero?.uiReadyPromise;
  if (!await tabBarReady(window)) return;
  if (!scope || window.closed || window.ZoteroNoteExplorer) return;
  let lacking = scope.NoteExplorer.missing(window);
  if (lacking.length) {
    reportUnsupported(window, lacking);
    return;
  }
  try {
    let controller = new scope.NoteExplorer(window, scope.rootURI, scope.version);
    window.ZoteroNoteExplorer = controller;
    controller.init();
  }
  catch (error) {
    Zotero.logError(error);
    try { window.ZoteroNoteExplorer?.destroy(); }
    catch (cleanupError) { Zotero.logError(cleanupError); }
    finally { delete window.ZoteroNoteExplorer; }
  }
}

function onMainWindowUnload({ window }) {
  window.ZoteroNoteExplorer?.destroy(true);
  delete window.ZoteroNoteExplorer;
}

function shutdown(data, reason) {
  // Zotero is quitting: the windows are going away, and the session it saves
  // on the way out must still be filtered by the explorer.
  if (reason === 2 /* APP_SHUTDOWN */) return;
  for (let window of Zotero.getMainWindows()) {
    window.ZoteroNoteExplorer?.destroy();
    delete window.ZoteroNoteExplorer;
  }
  scope = null;
}

function install() {}
function uninstall() {}
