/* SPDX-License-Identifier: AGPL-3.0-or-later */
var scope;

async function startup({ rootURI, version }) {
  scope = { Zotero, Services, rootURI, version };
  for (let file of ["strings.js", "search.js", "store.js", "explorer.js"]) {
    Services.scriptloader.loadSubScript(rootURI + file, scope);
  }
  for (let window of Zotero.getMainWindows()) await onMainWindowLoad({ window });
}

async function onMainWindowLoad({ window }) {
  await window.Zotero?.uiReadyPromise;
  if (!scope || window.closed || window.ZoteroNoteExplorer) return;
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
