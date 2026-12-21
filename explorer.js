/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* One controller per Zotero main window: a "Notes" tab with a search-or-create
 * field, a live-filtered list of standalone notes and Zotero's own note editor. */
var NoteExplorer = class NoteExplorer {
  // Zotero_Tabs splits tab types on "-", so the type must not contain one.
  static TAB_TYPE = "noteexplorer";
  // Row heights at normal text size: with two lines of text, with one, without any.
  static ROW_HEIGHT = { side: 66, stack: 28, line: 28 };
  static MIN_LIST = 180;
  static ZOOM = { min: 60, max: 300 };
  // How long the editor is given to take the keyboard, in milliseconds.
  static EDITOR_WAIT = 4000;
  // Above this many characters of notes, near matches are looked for in titles only.
  static NEAR_LIMIT = 8000000;
  // The conversions of Markdown that can be undone: note id → what the note
  // said before. Shared by the windows, and kept in the profile between sessions.
  static history = { entries: new Map(), loading: null, writing: Promise.resolve() };
  static HISTORY_LIMIT = { notes: 40, size: 4000000 };

  static historyPath() {
    return PathUtils.join(PathUtils.profileDir, "note-explorer-conversions.json");
  }

  static loadHistory() {
    let history = NoteExplorer.history;
    history.loading ??= (async () => {
      try {
        let path = NoteExplorer.historyPath();
        if (!await IOUtils.exists(path)) return;
        let stored = await IOUtils.readJSON(path);
        for (let entry of Array.isArray(stored?.conversions) ? stored.conversions : []) {
          if (!entry || typeof entry.before !== "string" || typeof entry.text !== "string") continue;
          let id = Zotero.Items.getIDFromLibraryAndKey(Number(entry.libraryID), String(entry.key));
          if (!id || history.entries.has(id)) continue;
          history.entries.set(id, {
            before: entry.before, text: entry.text, libraryID: Number(entry.libraryID), key: String(entry.key), at: Number(entry.at) || 0
          });
        }
      }
      catch (error) {
        Zotero.logError(error);
      }
    })();
    return history.loading;
  }

  // Only the most recent conversions go to the file, which stays small.
  static saveHistory() {
    let history = NoteExplorer.history, limit = NoteExplorer.HISTORY_LIMIT;
    let conversions = [], size = 0;
    for (let entry of [...history.entries.values()].sort((a, b) => b.at - a.at)) {
      size += entry.before.length + entry.text.length;
      if (conversions.length >= limit.notes || size > limit.size) break;
      conversions.push({ libraryID: entry.libraryID, key: entry.key, at: entry.at, text: entry.text, before: entry.before });
    }
    history.writing = history.writing.then(async () => {
      let path = NoteExplorer.historyPath();
      await IOUtils.writeJSON(path, { version: 1, conversions }, { tmpPath: path + ".tmp" });
    }).catch(error => Zotero.logError(error));
    return history.writing;
  }

  // An image written by the conversion, and the kinds of image Zotero takes from the web.
  static WEB_IMAGE = /<img alt="([^"]*)" src="(https?:\/\/[^"]+)">/g;
  static IMAGE_TYPES = ["image/jpeg", "image/png"];

  // A file name for a note's title: no character a file system refuses.
  static fileName(title) {
    let name = String(title ?? "").normalize("NFC").replace(/[\/\\:*?"<>|\u0000-\u001f\u007f]+/g, " ")
      .replace(/\s+/g, " ").trim().replace(/^\.+/, "");
    name = Array.from(name).slice(0, 80).join("").replace(/[. ]+$/, "");
    return !name || /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? "note" : name;
  }

  // What this version of Zotero lacks of what the explorer needs, by name.
  static missing(window) {
    let tabs = window.Zotero_Tabs, lacking = [];
    let need = (name, ok) => {
      if (!ok) lacking.push(name);
    };
    need("Zotero_Tabs", !!tabs && ["add", "select", "close", "getState"].every(name => typeof tabs[name] === "function"));
    need("#zotero-tabs-toolbar", !!window.document.getElementById("zotero-tabs-toolbar"));
    need("Zotero.Notifier", typeof Zotero.Notifier?.registerObserver === "function");
    need("Zotero.DB", typeof Zotero.DB?.queryAsync === "function");
    need("Zotero.Items", typeof Zotero.Items?.getAsync === "function");
    return lacking;
  }

  static clampZoom(value) {
    value = Number(value);
    if (!Number.isFinite(value) || value <= 0) return 100;
    return Math.max(NoteExplorer.ZOOM.min, Math.min(NoteExplorer.ZOOM.max, value));
  }

  // Zoom ratio for one wheel event. A trackpad pinch reaches the window as
  // ctrl+wheel with small pixel deltas; a wheel reports lines, or larger ones.
  static zoomFactor(deltaY, deltaMode, pinch) {
    let pixels = deltaMode === 1 ? deltaY * 20 : deltaMode === 2 ? deltaY * 400 : deltaY;
    let step = -pixels * (pinch && deltaMode === 0 ? 0.01 : 0.002);
    return Math.exp(Math.max(-0.25, Math.min(0.25, step)));
  }

  constructor(window, rootURI, version) {
    this.window = window;
    this.doc = window.document;
    this.rootURI = rootURI;
    this.version = version;
    this.dead = false;
    this.chrome = [];
    this.tab = null;
    let language = String(Zotero.locale || "en").slice(0, 2).toLowerCase();
    this.strings = NoteExplorerStrings[language] || NoteExplorerStrings.en;
    let sort = this.getPref("sort"), layout = this.getPref("layout");
    this.sort = ["modified", "added", "title"].includes(sort) ? sort : "modified";
    this.layout = layout === "stack" ? "stack" : "side";
    this.previews = this.getPref("previews") !== false;
    // Text sizes in percent, one for the list and one for the note.
    this.zoom = {
      list: Math.round(NoteExplorer.clampZoom(this.getPref("listZoom"))),
      note: Math.round(NoteExplorer.clampZoom(this.getPref("noteZoom")))
    };
    // Unrounded, so that the small steps of a pinch add up.
    this.zoomExact = { ...this.zoom };
    this.sizes = {
      side: Math.max(NoteExplorer.MIN_LIST, Number(this.getPref("listWidth")) || 320),
      stack: Math.max(NoteExplorer.MIN_LIST, Number(this.getPref("listHeight")) || 220)
    };
    try { this.collator = new Intl.Collator(Zotero.locale, { numeric: true, sensitivity: "base" }); }
    catch { this.collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }); }
    // The notes pinned to the top of the list on this computer, as "libraryID/key".
    this.pinned = new Set();
    // With a pin tag, a pin is that tag on the note, and travels with the sync.
    this.pinTag = String(this.getPref("pinTag") || "").trim();
    this.pinTest = entry => this.isPinnedEntry(entry);
    this.compare = NoteSearch.comparator(this.sort, this.collator, this.pinTest);
    // What is listed: one library or all of them, with or without the notes
    // attached to a document, everywhere or in one collection.
    this.allLibraries = this.getPref("allLibraries") === true;
    this.children = this.getPref("children") === true;
    this.collectionID = 0;
    this.collectionSet = null;
    this.tolerant = this.getPref("fuzzy") !== false;
    this.highlight = this.getPref("highlight") !== false;
    // Notes whose Markdown was converted, with their text from before.
    this.conversions = NoteExplorer.history.entries;
    // The notes selected besides the one that is shown, and where a range starts.
    this.extra = new Set();
    this.anchorID = null;
    this.held = null;
  }

  getPref(name) {
    return Zotero.Prefs.get("noteExplorer." + name);
  }

  setPref(name, value) {
    Zotero.Prefs.set("noteExplorer." + name, value);
  }

  t(key, values = {}) {
    let text = this.strings[key] ?? NoteExplorerStrings.en[key] ?? key;
    return text.replace(/\{(\w+)\}/g, (match, name) => (name in values ? String(values[name]) : match));
  }

  el(tag, attributes = {}, children = []) {
    let node = this.doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
    for (let [name, value] of Object.entries(attributes)) {
      if (name === "text") node.textContent = value;
      else node.setAttribute(name, value);
    }
    node.append(...children);
    return node;
  }

  // One of Zotero's own icons. It is loaded by the window, not by the plugin's
  // stylesheet, which is not allowed to link to chrome:// images.
  icon(name) {
    return this.el("img", { class: "znx-img", src: `chrome://zotero/skin/16/universal/${name}.svg`, alt: "", draggable: "false" });
  }

  xul(tag, attributes = {}) {
    let node = this.doc.createXULElement(tag);
    for (let [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  }

  // ---- Main window integration -------------------------------------------

  init() {
    let doc = this.doc, tabs = this.window.Zotero_Tabs;
    let toolbar = doc.getElementById("zotero-tabs-toolbar");
    if (!tabs || !toolbar) throw new Error("Note Explorer: main window tabs unavailable");
    let type = NoteExplorer.TAB_TYPE;

    // A release-specific URL: Gecko keeps a stylesheet cached across updates.
    let style = this.el("link", { rel: "stylesheet", href: this.rootURI + "explorer.css?v=" + encodeURIComponent(this.version) });
    doc.documentElement.append(style);
    this.chrome.push(style);

    let { letter, label } = this.shortcut();
    let keyset = this.keyset = this.xul("keyset", { id: "znx-keyset" });
    // A <key> only fires with an oncommand attribute present.
    let key = this.xul("key", { id: "znx-key-open", modifiers: "accel shift", key: letter, oncommand: "//" });
    key.addEventListener("command", () => this.open());
    keyset.append(key);
    (doc.getElementById("mainKeyset")?.parentNode || doc.documentElement).append(keyset);
    this.chrome.push(keyset);

    let button = this.button = this.xul("toolbarbutton", {
      id: "znx-open", class: "zotero-tb-button", tabindex: "-1", image: "chrome://zotero/skin/20/universal/note.svg",
      tooltiptext: `${this.t("open")} (${label})`, "aria-label": this.t("open")
    });
    button.addEventListener("command", () => this.open());
    toolbar.insertBefore(button, toolbar.firstChild);
    this.chrome.push(button);

    let popup = doc.getElementById("menu_ToolsPopup");
    if (popup) {
      let item = this.xul("menuitem", { id: "znx-menu-open", label: this.t("open"), key: "znx-key-open" });
      item.addEventListener("command", () => this.open());
      popup.insertBefore(item, popup.firstChild);
      this.chrome.push(item);
    }

    this.hooks = {
      refocus: async () => this.restoreFocus(),
      focusFirst: async () => this.focusSearch(),
      // Without these, Zotero would fail on a tab type it does not know.
      restoreState: async () => ({ itemID: null }),
      getTitle: async () => this.t("tabTitle")
    };
    if (tabs.tabHooks) {
      for (let [name, hook] of Object.entries(this.hooks)) (tabs.tabHooks[name] ||= {})[type] = hook;
    }

    // Keep this tab out of Zotero's saved session: restoring a session that
    // names a tab type whose plugin is disabled or removed fails, and takes
    // the tabs after it down with it. The plugin reopens its own tab instead.
    let original = tabs.getState;
    let filtered = function () {
      return original.apply(this, arguments).filter(tab => tab.type !== type);
    };
    tabs.getState = filtered;
    this.statePatch = { original, filtered };

    this.tabObserverID = Zotero.Notifier.registerObserver({ notify: () => this.onTabEvent() }, ["tab"], "noteExplorerTabs");
    // Settings changed in the preferences, or in another window, apply at once.
    this.prefObservers = NoteExplorer.LIVE_PREFS.map(name =>
      Zotero.Prefs.registerObserver("noteExplorer." + name, () => this.onPrefChange(name)));
    // Zotero restores its own tabs; the explorer restores its own.
    if (this.getPref("tabOpen")) this.open({ select: !!this.getPref("tabActive") });
  }

  // windowClosing: the main window is going away, so leave it as it is.
  destroy(windowClosing = false) {
    if (this.dead) return;
    let tabs = this.window.Zotero_Tabs;
    if (this.tab) {
      if (windowClosing) this.teardownTab();
      else {
        // Closed by the plugin being disabled or updated, not by the user:
        // remember that the tab was open.
        this.keepOpenPref = true;
        try { tabs.close(this.tab.id); }
        catch (error) {
          Zotero.logError(error);
          this.teardownTab();
        }
      }
    }
    this.dead = true;
    Zotero.Notifier.unregisterObserver(this.tabObserverID);
    for (let symbol of this.prefObservers || []) Zotero.Prefs.unregisterObserver(symbol);
    this.prefObservers = [];
    if (windowClosing) return;
    if (tabs?.tabHooks) {
      for (let [name, hook] of Object.entries(this.hooks || {})) {
        if (tabs.tabHooks[name]?.[NoteExplorer.TAB_TYPE] === hook) delete tabs.tabHooks[name][NoteExplorer.TAB_TYPE];
      }
    }
    if (this.statePatch && tabs.getState === this.statePatch.filtered) tabs.getState = this.statePatch.original;
    for (let node of this.chrome) node.remove();
    this.chrome = [];
    this.doc.documentElement.removeAttribute("znx-active");
  }

  static LIVE_PREFS = ["children", "allLibraries", "fuzzy", "highlight", "pinTag", "shortcutKey"];

  shortcut() {
    let letter = String(this.getPref("shortcutKey") || "E").trim().slice(0, 1).toUpperCase() || "E";
    return { letter, label: Zotero.isMac ? "⇧⌘" + letter : "Ctrl+Shift+" + letter };
  }

  onPrefChange(name) {
    if (this.dead) return;
    let value = this.getPref(name);
    if (name === "children") this.setChildren(value === true);
    else if (name === "allLibraries") this.setAllLibraries(value === true);
    else if (name === "fuzzy") {
      this.tolerant = value !== false;
      if (!this.tab) return;
      this.stamp++;
      this.search(this.selectedID);
      this.paint();
    }
    else if (name === "highlight") {
      this.highlight = value !== false;
      this.marker?.schedule(0);
    }
    else if (name === "pinTag") {
      this.pinTag = String(value || "").trim();
      if (this.tab && this.store?.loaded) this.resort();
    }
    else if (name === "shortcutKey") {
      let { letter, label } = this.shortcut();
      this.button.setAttribute("tooltiptext", `${this.t("open")} (${label})`);
      // A key that changes is only taken into account when its keyset is put
      // in the document again.
      let parent = this.keyset.parentNode;
      this.keyset.firstChild.setAttribute("key", letter);
      this.keyset.remove();
      parent?.append(this.keyset);
    }
  }

  // A tab was added, selected or closed somewhere.
  onTabEvent() {
    if (this.dead) return;
    this.syncActive();
    if (!this.tab) return;
    let active = this.doc.documentElement.hasAttribute("znx-active");
    if (this.getPref("tabActive") !== active) this.setPref("tabActive", active);
  }

  // The context pane belongs to reader and note tabs; a stylesheet rule keyed
  // on this attribute keeps it away while the explorer is the selected tab.
  syncActive() {
    if (this.dead) return;
    let active = !!this.tab && this.window.Zotero_Tabs.selectedID === this.tab.id;
    this.doc.documentElement.toggleAttribute("znx-active", active);
    if (active) this.scheduleRender();
  }

  open({ select = true } = {}) {
    if (this.dead) return;
    try {
      if (select && this.tab) this.lastFocus = "search";
      if (!this.tab) this.createTab(select);
      else if (select) this.window.Zotero_Tabs.select(this.tab.id);
      if (select) this.focusSearch(true);
    }
    catch (error) {
      Zotero.logError(error);
    }
  }

  // ---- Tab ------------------------------------------------------------------

  createTab(select) {
    let id = "znx-tab-" + Zotero.Utilities.randomString(8);
    this.tab = { id, container: null };
    this.rows = new Map();
    this.results = [];
    this.positions = new Map();
    this.selectedID = null;
    this.extra = new Set();
    this.anchorID = null;
    this.reselect = null;
    this.tagCache = null;
    this.suggest = null;
    this.queryText = "";
    this.query = this.shown = NoteSearch.parseQuery("");
    this.fuzzy = false;
    this.total = 0;
    this.stamp = 0;
    this.editorToken = 0;
    this.lastFocus = "search";
    this.keepOpenPref = false;
    let tab = this.tab;
    try {
      let { container } = this.window.Zotero_Tabs.add({
        id, type: NoteExplorer.TAB_TYPE, title: this.t("tabTitle"), data: { icon: "note" }, select,
        onClose: () => this.onTabClosed(tab)
      });
      tab.container = container;
      this.build();
      if (!("mode" in this.editor)) throw new Error(this.t("unsupported", { what: "<note-editor>" }));
    }
    catch (error) {
      this.tab = null;
      // Nothing is left behind of a tab that could not be made.
      try { this.window.Zotero_Tabs.close(id); }
      catch {}
      throw error;
    }
    this.setPref("tabOpen", true);
    let libraryID = Number(this.getPref("libraryID"));
    if (!this.libraries().some(library => library.libraryID === libraryID)) libraryID = Zotero.Libraries.userLibraryID;
    this.pinned = this.loadPins();
    this.collectionID = Number(this.getPref("collectionID")) || 0;
    NoteExplorer.loadHistory();
    this.setLibrary(libraryID);
    this.syncActive();
  }

  onTabClosed(tab) {
    if (this.tab !== tab) return;
    this.teardownTab();
    if (this.keepOpenPref) return;
    // Zotero also closes the tabs of a main window that is going away, and the
    // tab is then to come back with the window. A window on its way out runs no
    // more timers, so the tab is only forgotten when it alone was closed.
    this.window.setTimeout(() => {
      if (!this.dead && !this.tab && !this.window.closed) this.setPref("tabOpen", false);
    }, 0);
  }

  teardownTab() {
    if (!this.tab) return;
    this.window.clearTimeout(this.editorTimer);
    this.window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.window.clearTimeout(this.noticeTimer);
    this.window.clearTimeout(this.fuzzyTimer);
    this.notice = null;
    this.releaseKeys(false);
    if (this.zoomTimer) this.saveZoom();
    this.marker?.destroy();
    this.marker = null;
    // Zotero removes the tab's content after this returns. The editor can only
    // hand over unsaved text, and shut down cleanly, while its frame is alive.
    try { this.editor?.destroy(); }
    catch (error) { Zotero.logError(error); }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.store?.destroy();
    this.store = null;
    // The notes themselves are let go of with the tab.
    this.rows.clear();
    this.results = [];
    this.positions = new Map();
    this.ordered = null;
    this.tab = null;
    this.syncActive();
  }

  libraries() {
    return Zotero.Libraries.getAll().filter(library => library.libraryType !== "feed");
  }

  // Whether a note can be created: in the chosen library, which with all
  // libraries listed is the one last chosen.
  canEdit() {
    return !!Zotero.Libraries.get(this.libraryID)?.editable;
  }

  // Whether these notes can be changed: each in its own library.
  editable(ids) {
    return ids.length > 0 && ids.every(id => {
      let entry = this.store?.notes.get(id);
      return !!entry && !!Zotero.Libraries.get(entry.libraryID)?.editable;
    });
  }

  setLibrary(libraryID) {
    this.libraryID = libraryID;
    this.setPref("libraryID", libraryID);
    this.reload();
  }

  // Read the notes again, for the libraries and the kinds of notes now wanted.
  // keep: come back to the selected note if it is still listed.
  reload({ keep = false } = {}) {
    this.store?.destroy();
    this.results = [];
    this.positions = new Map();
    this.ordered = null;
    this.bulk = null;
    this.tagCache = null;
    this.total = 0;
    this.collectionSet = this.collectionScope();
    this.loadFailed = false;
    this.reselect = keep ? this.selectedID : null;
    this.selectedID = null;
    this.extra.clear();
    this.anchorID = null;
    this.window.clearTimeout(this.editorTimer);
    this.window.clearTimeout(this.fuzzyTimer);
    this.showSelected();
    let libraries = this.allLibraries ? this.libraries().map(library => library.libraryID) : [this.libraryID];
    let store = this.store = new NoteStore({ libraries, children: this.children }, change => {
      if (this.store === store) this.onStoreChange(change);
    });
    // The store has logged the failure; the tab says that it has no notes to show.
    store.load().catch(() => {
      if (this.store !== store) return;
      this.loadFailed = true;
      this.updateChrome();
    });
    this.paint();
  }

  // The chosen collection and those inside it, or null for everywhere. A
  // collection that is gone, or of another library, is forgotten.
  collectionScope() {
    if (!this.collectionID) return null;
    let collection = null;
    try { collection = !this.allLibraries && Zotero.Collections.get(this.collectionID); }
    catch (error) { Zotero.logError(error); }
    if (!collection || collection.deleted || collection.libraryID !== this.libraryID) {
      this.collectionID = 0;
      this.setPref("collectionID", 0);
      return null;
    }
    let inside = [];
    try { inside = collection.getDescendents(false, "collection").map(child => child.id); }
    catch (error) { Zotero.logError(error); }
    return new Set([collection.id, ...inside]);
  }

  inScope(entry) {
    return !this.collectionSet || entry.collections.some(id => this.collectionSet.has(id));
  }

  // List the notes attached to documents as well, or the standalone ones only.
  setChildren(children) {
    children = !!children;
    if (children === this.children) return;
    this.children = children;
    if (this.getPref("children") !== children) this.setPref("children", children);
    if (this.tab) this.reload({ keep: true });
  }

  setAllLibraries(all) {
    all = !!all;
    if (all === this.allLibraries) return;
    this.allLibraries = all;
    if (this.getPref("allLibraries") !== all) this.setPref("allLibraries", all);
    if (this.tab) this.reload({ keep: true });
  }

  // Only the notes of one collection and of those inside it; 0 for all notes.
  setCollection(id) {
    id = Number(id) || 0;
    if (id === this.collectionID) return;
    this.collectionID = id;
    this.setPref("collectionID", id);
    this.collectionSet = this.collectionScope();
    this.ordered = null;
    this.stamp++;
    let best = this.search(this.selectedID);
    this.list.scrollTop = 0;
    // A note that is not in the collection does not stay selected.
    if (this.selectedID != null && !this.positions.has(this.selectedID)) this.select(this.query.active ? best : null, { reveal: false, now: true });
    else this.paint(this.selectedID);
  }

  tagCounts() {
    return this.tagCache ??= this.store.tagCounts();
  }

  // The #tag filters that name an existing tag in full: a new note is given them.
  namedTags() {
    if (!this.query.tags.length || !this.store?.loaded) return [];
    let names = new Map();
    for (let name of this.tagCounts().keys()) {
      let key = NoteSearch.fold(name).replace(/\s+/g, " ").trim();
      if (!names.has(key)) names.set(key, name);
    }
    return [...new Set(this.query.tags.map(tag => names.get(tag)).filter(Boolean))];
  }

  build() {
    let root = this.root = this.el("div", {
      id: "znx-root", "data-layout": this.layout, "data-previews": String(this.previews), "data-note": "none"
    });
    this.input = this.el("input", {
      class: "znx-query", type: "text", placeholder: this.t("placeholder"), "aria-label": this.t("placeholder"),
      spellcheck: "false", autocomplete: "off"
    });
    this.hint = this.el("span", { class: "znx-hint", text: this.t("createHint") });
    this.count = this.el("span", { class: "znx-count", role: "status" });
    this.clearButton = this.el("button", {
      class: "znx-icon znx-clear", type: "button", tabindex: "-1", title: this.t("clear"), "aria-label": this.t("clear")
    }, [this.icon("x-8")]);
    this.optionsButton = this.el("button", {
      class: "znx-icon znx-options", type: "button", title: this.t("options"), "aria-label": this.t("options"),
      "aria-haspopup": "menu"
    }, [this.icon("options")]);
    let bar = this.el("div", { class: "znx-bar" }, [
      this.el("div", { class: "znx-search" }, [this.icon("magnifier"), this.input, this.hint, this.count, this.clearButton]),
      this.optionsButton
    ]);

    this.spacer = this.el("div", { class: "znx-spacer" });
    this.list = this.el("div", { class: "znx-list", tabindex: "0", role: "listbox", "aria-label": this.t("listLabel") }, [this.spacer]);
    this.listPane = this.el("div", { class: "znx-list-pane" }, [this.list]);
    this.splitter = this.el("div", { class: "znx-splitter", role: "separator" });
    this.editor = this.xul("note-editor", { class: "znx-editor", flex: "1" });
    this.emptyTitle = this.el("div", { class: "znx-empty-title" });
    this.emptyText = this.el("div", { class: "znx-empty-text" });
    this.editorPane = this.el("div", { class: "znx-editor-pane" }, [
      this.editor, this.el("div", { class: "znx-empty" }, [this.emptyTitle, this.emptyText])
    ]);
    this.tagBar = this.el("div", { class: "znx-tags", role: "listbox", "aria-label": this.t("tagsLabel") });
    this.tagBar.hidden = true;
    root.append(bar, this.tagBar, this.el("div", { class: "znx-body" }, [this.listPane, this.splitter, this.editorPane]));

    this.optionsMenu = this.xul("menupopup", { id: "znx-options-menu" });
    this.optionsMenu.addEventListener("popupshowing", event => {
      if (event.target === this.optionsMenu) this.fillOptionsMenu();
    });
    this.optionsMenu.addEventListener("command", event => this.onOptionsCommand(event.target));
    this.rowMenu = this.xul("menupopup", { id: "znx-row-menu" });
    for (let [action, label] of [
      ["show", "showInLibrary"], ["window", "openInWindow"], [null], ["pin", "pin"], [null],
      ["link", "copyLink"], ["backlinks", "backlinks"], [null],
      ["copy", "copyMarkdown"], ["export", "exportMarkdown"], ["convert", "convertMarkdown"], [null], ["trash", "trash"]
    ]) {
      this.rowMenu.append(action
        ? this.xul("menuitem", { label: this.t(label), "data-action": action })
        : this.xul("menuseparator"));
    }
    this.rowMenu.addEventListener("popupshowing", () => {
      let ids = this.selectedIDs(), id = ids[0], many = ids.length > 1, editable = this.editable(ids);
      let item = action => this.rowMenu.querySelector(`[data-action="${action}"]`);
      let titled = !many && !!this.store?.notes.get(id)?.title;
      item("window").disabled = many;
      item("link").disabled = !titled;
      item("backlinks").disabled = !titled;
      item("trash").disabled = !editable;
      item("pin").setAttribute("label", this.t(ids.length && ids.every(one => this.isPinned(one)) ? "unpin" : "pin"));
      item("convert").setAttribute("label", this.t(!many && editable && this.canUndoConversion(id) ? "convertUndo" : "convertMarkdown"));
      item("convert").disabled = !editable;
    });
    this.rowMenu.addEventListener("command", event => this.onRowCommand(event.target.getAttribute("data-action")));
    let popups = this.xul("popupset");
    popups.append(this.optionsMenu, this.rowMenu);
    this.tab.container.append(root, popups);
    this.applySize();
    this.applyListZoom();
    this.applyNoteZoom();

    this.input.addEventListener("input", () => {
      this.setQuery(this.input.value);
      this.updateSuggestions();
    });
    this.input.addEventListener("keydown", event => this.onQueryKey(event));
    // The tags offered depend on where the caret is.
    for (let type of ["keyup", "click", "focus"]) this.input.addEventListener(type, () => this.updateSuggestions());
    this.input.addEventListener("blur", () => this.updateSuggestions(false));
    this.tagBar.addEventListener("mousedown", event => {
      // The field keeps the keyboard.
      event.preventDefault();
      let chip = event.target?.closest?.(".znx-tag");
      if (chip) this.completeTag(chip._name);
    });
    this.clearButton.addEventListener("click", () => {
      this.clearQuery();
      this.focusSearch();
    });
    this.optionsButton.addEventListener("click", () => this.optionsMenu.openPopup(this.optionsButton, "after_end", 0, 0, false, false));
    this.list.addEventListener("scroll", () => this.scheduleRender(), { passive: true });
    this.list.addEventListener("mousedown", event => this.onListMouseDown(event));
    this.list.addEventListener("dblclick", event => {
      if (this.rowAt(event.target)) this.focusEditor();
    });
    this.list.addEventListener("keydown", event => this.onListKey(event));
    this.list.addEventListener("contextmenu", event => this.onListContext(event));
    this.splitter.addEventListener("pointerdown", event => this.onSplitterDown(event));
    // Not passive: zooming must be able to cancel the scrolling. Capturing:
    // the wheel also arrives from inside the editor's frame.
    root.addEventListener("wheel", event => this.onWheel(event), { capture: true, passive: false });
    root.addEventListener("keydown", event => this.onRootKeyCapture(event), true);
    root.addEventListener("keydown", event => this.onRootKey(event));
    root.addEventListener("focusin", () => {
      this.lastFocus = this.editorFocused() ? "editor" : "search";
      root.setAttribute("data-focus", this.lastFocus);
    });
    this.resizeObserver = new this.window.ResizeObserver(() => this.scheduleRender());
    this.resizeObserver.observe(this.list);
    this.marker = new NoteHighlighter(this);
  }

  // ---- Data -------------------------------------------------------------------

  search(keepID) {
    let notes = this.store?.loaded ? this.store.notes : null;
    // The notes in list order, kept from one keystroke to the next.
    if (notes && (!this.ordered || (!this.collectionSet && this.ordered.length !== notes.size))) {
      let listed = Array.from(notes.values());
      this.ordered = (this.collectionSet ? listed.filter(entry => this.inScope(entry)) : listed).sort(this.compare);
    }
    this.total = notes ? this.ordered.length : 0;
    let { items, best } = NoteSearch.search(notes ? this.ordered : [], this.query, { keepID, sorted: true, sort: this.sort });
    this.window.clearTimeout(this.fuzzyTimer);
    this.shown = this.query;
    this.fuzzy = false;
    this.setResults(items);
    // Nothing holds exactly what was typed: after a pause, look for what
    // nearly does, a slip of the fingers allowed.
    if (notes && !items.length && this.tolerant && NoteSearch.tolerant(this.query)) {
      this.fuzzyTimer = this.window.setTimeout(() => this.searchNear(), 160);
    }
    return best;
  }

  setResults(items) {
    this.results = items;
    this.positions = new Map(items.map((entry, index) => [entry.id, index]));
  }

  searchNear() {
    if (!this.tab || !this.store?.loaded || !this.ordered || this.results.length) return;
    let query = NoteSearch.tolerant(this.query);
    if (!query) return;
    // In a very large library only the titles are compared, to stay quick.
    this.bulk ??= this.ordered.reduce((size, entry) => size + entry.haystack.length, 0);
    if (this.bulk > NoteExplorer.NEAR_LIMIT) query.fuzzy = "titles";
    let { items } = NoteSearch.search(this.ordered, query, { sorted: true, sort: this.sort });
    if (!items.length) return;
    this.shown = query;
    this.fuzzy = true;
    this.stamp++;
    this.setResults(items);
    this.list.scrollTop = 0;
    this.paint();
  }

  setQuery(text) {
    if (text === this.queryText) return;
    this.queryText = text;
    this.query = NoteSearch.parseQuery(text);
    this.stamp++;
    // As in Notational Velocity: typing selects the note whose title starts
    // with the text, and no note at all when there is none (Enter creates it).
    let best = this.search(null);
    this.list.scrollTop = 0;
    this.select(best, { reveal: false });
    // However the text changed (typed, cleared, written by a link), the tags
    // offered are those of the text as it now stands.
    this.updateSuggestions(this.doc.activeElement === this.input);
  }

  clearQuery() {
    this.input.value = "";
    this.setQuery("");
  }

  onStoreChange(change) {
    // A note that is gone has no conversion left to undo.
    let forgotten = false;
    for (let id of change.removed || []) forgotten = this.conversions.delete(id) || forgotten;
    if (forgotten) NoteExplorer.saveHistory();
    if (!this.tab) return;
    this.bulk = null;
    this.tagCache = null;
    let many = this.extra.size > 0;
    for (let id of this.extra) if (!this.store.notes.has(id)) this.extra.delete(id);
    if (change.reset) {
      this.prunePins();
      this.collectionSet = this.collectionScope();
    }
    if (change.reset || !this.ordered) this.ordered = null;
    else {
      let notes = this.store.notes;
      this.ordered = NoteSearch.reorder(this.ordered,
        change.changed.map(id => notes.get(id)).filter(entry => entry && this.inScope(entry)),
        change.changed.concat(change.removed), this.compare);
    }
    let before = this.positions.get(this.selectedID);
    let wasVisible = this.selectedVisible();
    let best = this.search(this.selectedID);
    if (change.reset && this.selectedID == null) {
      // The note that was selected before the notes were read again.
      let again = this.reselect;
      this.reselect = null;
      if (again != null && this.positions.has(again)) {
        this.select(again, { now: true });
        return;
      }
      if (best != null) {
        // Text typed while the notes were still loading.
        this.select(best, { reveal: false });
        return;
      }
    }
    if (this.selectedID != null && !this.store.notes.has(this.selectedID)) {
      // The selected note was trashed or deleted: move to its neighbour, and
      // out of the editor, so that typing does not carry on into another note.
      if (this.editorFocused()) this.focusSearch();
      let next = this.results[Math.min(before ?? 0, this.results.length - 1)];
      this.select(next ? next.id : null, { now: true });
      return;
    }
    // Down to one selected note again: it is shown.
    if (many && !this.extra.size) this.showSelected();
    this.paint(wasVisible ? this.selectedID : null);
    if (this.suggest) this.updateSuggestions();
  }

  setSort(sort) {
    this.sort = sort;
    this.setPref("sort", sort);
    this.compare = NoteSearch.comparator(sort, this.collator, this.pinTest);
    this.resort();
  }

  // The order of the list changed: sort it again, keeping the selected note in view.
  resort(revealID = this.selectedID) {
    this.ordered = null;
    this.stamp++;
    this.search(this.selectedID);
    this.paint(revealID);
  }

  setLayout(layout) {
    this.relayout(() => {
      this.layout = layout;
      this.setPref("layout", layout);
      this.root.setAttribute("data-layout", layout);
      this.applySize();
    });
    this.paint(this.selectedID);
  }

  // With previews each note shows some of its text; without, the list is a
  // plain column of titles, as in Notational Velocity's sidebar.
  setPreviews(previews) {
    let visible = this.selectedVisible();
    this.relayout(() => {
      this.previews = previews;
      this.setPref("previews", previews);
      this.root.setAttribute("data-previews", String(previews));
    });
    this.stamp++;
    this.paint(visible ? this.selectedID : null);
  }

  // Change something that alters the height of the rows, keeping in place the
  // row that is `offset` pixels below the top of the list.
  relayout(change, offset = 0) {
    let position = (this.list.scrollTop + offset) / this.rowHeight;
    change();
    this.applyListZoom();
    this.list.scrollTop = Math.max(0, Math.round(position * this.rowHeight - offset));
  }

  // ---- Pinned notes -----------------------------------------------------------

  // Pins are kept on this computer, by item key: { libraryID: [key, …] }.
  readPins() {
    try {
      let stored = JSON.parse(this.getPref("pins") || "{}");
      return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
    }
    catch {
      return {};
    }
  }

  loadPins() {
    let pinned = new Set();
    for (let [libraryID, keys] of Object.entries(this.readPins())) {
      if (Array.isArray(keys)) for (let key of keys) pinned.add(libraryID + "/" + key);
    }
    return pinned;
  }

  savePins() {
    let stored = {};
    for (let pin of this.pinned) {
      let at = pin.indexOf("/");
      (stored[pin.slice(0, at)] ||= []).push(pin.slice(at + 1));
    }
    this.setPref("pins", JSON.stringify(stored));
  }

  isPinnedEntry(entry) {
    return this.pinned.has(entry.pin) || (!!this.pinTag && entry.tags.includes(this.pinTag));
  }

  isPinned(id) {
    let entry = this.store?.notes.get(id);
    return !!entry && this.isPinnedEntry(entry);
  }

  // Pin these notes, or unpin them all when every one of them is pinned.
  togglePin(ids) {
    if (!Array.isArray(ids)) ids = [ids];
    ids = ids.filter(id => this.store?.notes.has(id));
    if (!ids.length) return undefined;
    return this.setPinned(ids, !ids.every(id => this.isPinned(id)));
  }

  async setPinned(ids, pinned) {
    let tagged = [];
    for (let id of ids) {
      let entry = this.store.notes.get(id);
      // With a pin tag, the pin is written on the note where the library allows.
      if (this.pinTag && this.editable([id])) {
        if (entry.tags.includes(this.pinTag) !== pinned) tagged.push(id);
        this.pinned.delete(entry.pin);
      }
      else if (pinned) this.pinned.add(entry.pin);
      else this.pinned.delete(entry.pin);
    }
    this.savePins();
    this.resort(ids[0]);
    // The list follows when Zotero reports the notes as changed.
    if (tagged.length) await this.tagNotes(tagged, this.pinTag, pinned);
  }

  // Add a tag to notes or take it off them, without touching their dates.
  async tagNotes(ids, tag, add) {
    try {
      await Zotero.DB.executeTransaction(async () => {
        for (let id of ids) {
          let item = await Zotero.Items.getAsync(id);
          if (!item) continue;
          await Zotero.Items.loadDataTypes([item]);
          if (add) item.addTag(tag);
          else item.removeTag(tag);
          await item.save({ skipDateModifiedUpdate: true });
        }
      });
    }
    catch (error) {
      Zotero.logError(error);
    }
  }

  // Forget the pins of notes that no longer exist. A note in the trash keeps
  // its pin, for the day it is restored; so does a note that is not listed now.
  prunePins() {
    if (!this.pinned.size) return;
    let listed = new Set(Array.from(this.store.notes.values(), entry => entry.pin));
    let libraries = new Set(this.store.libraries.map(String));
    let gone = [...this.pinned].filter(pin => {
      let at = pin.indexOf("/"), libraryID = pin.slice(0, at);
      return libraries.has(libraryID) && !listed.has(pin) && !Zotero.Items.getIDFromLibraryAndKey(Number(libraryID), pin.slice(at + 1));
    });
    if (!gone.length) return;
    for (let pin of gone) this.pinned.delete(pin);
    this.savePins();
  }

  // ---- Text size --------------------------------------------------------------

  // Ctrl or Cmd with the wheel, or a pinch, changes the size of the text under
  // the pointer: the list's or the note's.
  onWheel(event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.deltaY) return;
    let region = this.regionAt(event), offset = 0;
    if (region === "list" && event.target?.ownerDocument === this.doc) {
      offset = Math.max(0, Math.min(this.list.clientHeight, event.clientY - this.list.getBoundingClientRect().top));
    }
    let before = this.zoomExact[region];
    let value = before * NoteExplorer.zoomFactor(event.deltaY, event.deltaMode, event.ctrlKey);
    // A gesture that passes through the normal size stops there.
    if ((before - 100) * (value - 100) < 0) value = 100;
    this.setZoom(region, value, offset);
  }

  // One wheel gesture keeps the target it started on, so the pointer's
  // position decides, not the target.
  regionAt(event) {
    let x = event.clientX, y = event.clientY;
    let view = event.target?.ownerGlobal;
    if (view && view !== this.window) {
      // From the editor's frame, whose coordinates start at its own corner.
      let frame = this.editor.querySelector("#editor-view")?.getBoundingClientRect();
      if (!frame) return "note";
      x += frame.left;
      y += frame.top;
    }
    let rect = this.editorPane.getBoundingClientRect();
    return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom ? "note" : "list";
  }

  setZoom(region, value, offset = 0) {
    value = this.zoomExact[region] = NoteExplorer.clampZoom(value);
    let rounded = Math.round(value);
    if (rounded === this.zoom[region]) return;
    if (region === "list") {
      this.relayout(() => { this.zoom.list = rounded; }, offset);
      this.paint();
    }
    else {
      this.zoom.note = rounded;
      this.applyNoteZoom();
    }
    // A gesture is many steps: remember the size once it has settled.
    this.window.clearTimeout(this.zoomTimer);
    this.zoomTimer = this.window.setTimeout(() => this.saveZoom(), 400);
  }

  resetZoom() {
    this.setZoom("list", 100);
    this.setZoom("note", 100);
  }

  // One step from the keyboard: both sizes together, each from where it is.
  stepZoom(direction) {
    for (let region of ["list", "note"]) {
      let before = this.zoomExact[region], value = direction > 0 ? before * 1.1 : before / 1.1;
      if ((before - 100) * (value - 100) < 0) value = 100;
      this.setZoom(region, value);
    }
  }

  saveZoom() {
    this.window.clearTimeout(this.zoomTimer);
    this.zoomTimer = null;
    for (let [name, value] of [["listZoom", this.zoom.list], ["noteZoom", this.zoom.note]]) {
      if (this.getPref(name) !== value) this.setPref(name, value);
    }
  }

  applyListZoom() {
    this.root.style.setProperty("--znx-zoom", String(this.zoom.list / 100));
    this.root.style.setProperty("--znx-row", this.rowHeight + "px");
    this.spacer.style.height = this.results.length * this.rowHeight + "px";
  }

  // The note is zoomed through the text zoom of the editor's frame, which
  // leaves the editor's toolbar at its size and Zotero's own setting alone.
  applyNoteZoom() {
    try {
      let context = this.editor?.querySelector("#editor-view")?.browsingContext;
      if (context) context.textZoom = this.zoom.note / 100;
    }
    catch (error) {
      Zotero.logError(error);
    }
  }

  applySize() {
    this.listPane.style.flexBasis = this.sizes[this.layout] + "px";
  }

  // ---- List -------------------------------------------------------------------

  get rowHeight() {
    let base = NoteExplorer.ROW_HEIGHT[this.previews ? this.layout : "line"];
    return Math.max(12, Math.round(base * this.zoom.list / 100));
  }

  selectedVisible() {
    let index = this.positions.get(this.selectedID);
    return index !== undefined && this.isVisible(index);
  }

  isVisible(index) {
    let top = index * this.rowHeight;
    return top + this.rowHeight > this.list.scrollTop && top < this.list.scrollTop + this.list.clientHeight;
  }

  reveal(id) {
    let index = this.positions.get(id);
    if (index === undefined) return;
    let top = index * this.rowHeight, view = this.list.clientHeight;
    if (top < this.list.scrollTop) this.list.scrollTop = top;
    else if (top + this.rowHeight > this.list.scrollTop + view) this.list.scrollTop = top + this.rowHeight - view;
  }

  // Lay the list out again, optionally scrolling one note into view.
  paint(revealID = null) {
    if (!this.tab) return;
    this.spacer.style.height = this.results.length * this.rowHeight + "px";
    if (revealID != null) this.reveal(revealID);
    this.render();
    this.updateChrome();
    // The words marked in the open note follow the search.
    if (this.marked !== this.shown) {
      this.marked = this.shown;
      this.marker?.schedule();
    }
  }

  scheduleRender() {
    if (this.frame || !this.tab) return;
    this.frame = this.window.requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  // Only the rows in view exist; the spacer gives the scrollbar its range.
  render() {
    if (!this.tab) return;
    let rowHeight = this.rowHeight, count = this.results.length;
    this.spacer.style.height = count * rowHeight + "px";
    let top = this.list.scrollTop, height = this.list.clientHeight || 600;
    let first = Math.max(0, Math.floor(top / rowHeight) - 3);
    let last = Math.min(count - 1, Math.ceil((top + height) / rowHeight) + 3);
    let wanted = new Set();
    for (let index = first; index <= last; index++) {
      let entry = this.results[index];
      wanted.add(entry.id);
      let row = this.rows.get(entry.id);
      if (!row) {
        row = this.createRow(entry.id);
        this.rows.set(entry.id, row);
        this.spacer.append(row);
      }
      if (row._entry !== entry || row._stamp !== this.stamp) this.fillRow(row, entry);
      if (row._index !== index) {
        row._index = index;
        row.setAttribute("aria-posinset", index + 1);
      }
      // The offset also changes with the layout, which changes the row height.
      let offset = index * rowHeight;
      if (row._offset !== offset) {
        row._offset = offset;
        row.style.transform = `translateY(${offset}px)`;
      }
      let selected = entry.id === this.selectedID || this.extra.has(entry.id);
      if (row._selected !== selected) {
        row._selected = selected;
        row.classList.toggle("znx-selected", selected);
        row.setAttribute("aria-selected", selected);
      }
      if (row._count !== count) {
        row._count = count;
        row.setAttribute("aria-setsize", count);
      }
    }
    for (let [id, row] of this.rows) {
      if (wanted.has(id)) continue;
      row.remove();
      this.rows.delete(id);
    }
  }

  createRow(id) {
    let row = this.el("div", { class: "znx-row", role: "option", "data-id": id });
    row._title = this.el("span", { class: "znx-title" });
    row._pin = this.icon("pin");
    row._pin.classList.add("znx-pin");
    row._pin.hidden = true;
    // The document a note is attached to.
    row._parent = this.el("span", { class: "znx-parent" });
    row._parent.hidden = true;
    row._date = this.el("span", { class: "znx-date" });
    row._excerpt = this.el("span", { class: "znx-excerpt" });
    row.append(this.el("span", { class: "znx-head" }, [row._pin, row._title, row._parent]), row._date, row._excerpt);
    return row;
  }

  fillRow(row, entry) {
    let title = NoteSearch.title(entry, this.shown);
    row._title.classList.toggle("znx-untitled", !title.text);
    this.mark(row._title, title.text || this.t("untitled"), title.text ? title.ranges : []);
    if (this.previews) {
      let excerpt = NoteSearch.excerpt(entry, this.shown, 200);
      this.mark(row._excerpt, excerpt.text, excerpt.ranges);
    }
    else if (row._excerpt.firstChild) row._excerpt.textContent = "";
    row._date.textContent = this.formatDate(this.sort === "added" ? entry.added : entry.modified);
    let parent = entry.parentID != null ? entry.parent || this.t("untitledParent") : "";
    if (parent) {
      this.mark(row._parent, parent, entry.parent && this.shown.terms.length
        ? NoteSearch.ranges(NoteSearch.foldMap(parent), this.shown.terms, 0, Infinity, !!this.shown.fuzzy) : []);
    }
    else if (row._parent.firstChild) row._parent.textContent = "";
    row._parent.hidden = !parent;
    let pinned = this.isPinnedEntry(entry);
    if (row._pinned !== pinned) {
      row._pinned = pinned;
      row._pin.hidden = !pinned;
      row.classList.toggle("znx-pinned", pinned);
    }
    row._entry = entry;
    row._stamp = this.stamp;
  }

  // Text with the matched ranges wrapped in <mark>; never parsed as markup.
  mark(node, text, ranges) {
    node.textContent = "";
    let at = 0;
    for (let [start, end] of ranges) {
      if (start > at) node.append(text.slice(at, start));
      node.append(this.el("mark", { text: text.slice(start, end) }));
      at = end;
    }
    if (at < text.length) node.append(text.slice(at));
  }

  formatDate(time) {
    if (!time) return "";
    if (!this.dateFormats) {
      let make = options => {
        try { return new Intl.DateTimeFormat(Zotero.locale, options); }
        catch { return new Intl.DateTimeFormat(undefined, options); }
      };
      this.dateFormats = {
        time: make({ hour: "2-digit", minute: "2-digit" }),
        day: make({ day: "numeric", month: "short" }),
        full: make({ day: "2-digit", month: "2-digit", year: "numeric" })
      };
    }
    let date = new Date(time), now = new Date();
    if (date.toDateString() === now.toDateString()) return this.dateFormats.time.format(date);
    if (date.getFullYear() === now.getFullYear()) return this.dateFormats.day.format(date);
    return this.dateFormats.full.format(date);
  }

  updateChrome() {
    let loaded = !!this.store?.loaded;
    let total = loaded ? this.total : 0, shown = this.results.length;
    let number = value => value.toLocaleString(Zotero.locale || undefined);
    this.count.textContent = this.notice ?? (!loaded
      ? this.t(this.loadFailed ? "loadError" : "loading")
      : this.query.active
        ? this.t(this.fuzzy ? "countNear" : "countFiltered", { m: number(shown), n: number(total) })
        : total === 1 ? this.t("countOne") : this.t("count", { n: number(total) }));
    this.clearButton.hidden = !this.queryText;
    // A new note is named after the text typed, less its #tag and -word filters.
    let title = this.query.title;
    let creatable = loaded && !!title && this.selectedID == null && this.canEdit();
    this.hint.hidden = !creatable;
    if (this.extra.size) {
      this.emptyTitle.textContent = this.t("manyTitle", { n: number(this.extra.size + 1) });
      this.emptyText.textContent = this.t("manyText");
      return;
    }
    if (this.selectedID != null) return;
    if (!this.query.active) {
      this.emptyTitle.textContent = this.t("idleTitle");
      this.emptyText.textContent = this.t("idleText");
    }
    else if (creatable) {
      this.emptyTitle.textContent = this.t("createTitle", { q: NoteSearch.clip(title, 80) });
      this.emptyText.textContent = this.t("createText")
        + (shown ? "\n" + (shown === 1 ? this.t("browseOne") : this.t("browseText", { n: number(shown) })) : "");
    }
    else {
      this.emptyTitle.textContent = shown ? this.t("idleTitle") : this.t("noneTitle");
      this.emptyText.textContent = loaded && !this.canEdit() ? this.t("readOnlyText") : "";
    }
  }

  // ---- Selection and editor ------------------------------------------------

  // now: show the note at once. Otherwise the editor follows after a short
  // pause, so typing and holding an arrow key do not reload it at every step.
  select(id, { reveal = true, now = false } = {}) {
    let many = this.extra.size > 0;
    this.extra.clear();
    this.anchorID = id;
    if (id !== this.selectedID || many) {
      this.selectedID = id;
      this.window.clearTimeout(this.editorTimer);
      if (now || id == null) this.showSelected();
      else this.editorTimer = this.window.setTimeout(() => this.showSelected(), 90);
    }
    this.paint(reveal ? id : null);
  }

  // Every selected note, in the order of the list.
  selectedIDs() {
    if (this.selectedID == null) return [];
    if (!this.extra.size) return [this.selectedID];
    let place = id => this.positions.get(id) ?? Infinity;
    return [this.selectedID, ...this.extra].sort((a, b) => place(a) - place(b));
  }

  isSelected(id) {
    return id === this.selectedID || this.extra.has(id);
  }

  // The selection was changed by hand: the editor follows at once.
  selectionChanged(revealID = null) {
    this.window.clearTimeout(this.editorTimer);
    this.showSelected();
    this.paint(revealID);
  }

  // Cmd/Ctrl-click: add a note to the selection, or take it out.
  toggleSelect(id) {
    if (this.selectedID == null) return this.select(id, { now: true });
    if (id === this.selectedID) {
      if (!this.extra.size) return undefined;
      // Another selected note becomes the one arrows start from.
      let others = this.selectedIDs().filter(other => other !== id);
      this.selectedID = others[0];
      this.extra.delete(others[0]);
    }
    else if (!this.extra.delete(id)) {
      this.extra.add(this.selectedID);
      this.selectedID = id;
    }
    this.anchorID = this.selectedID;
    return this.selectionChanged();
  }

  // Shift-click, Shift-arrows: everything from where the range started to this note.
  selectRange(id) {
    let anchor = this.anchorID ?? this.selectedID;
    let from = this.positions.get(anchor), to = this.positions.get(id);
    if (from === undefined || to === undefined) return this.select(id, { now: true });
    this.extra = new Set(this.results.slice(Math.min(from, to), Math.max(from, to) + 1).map(entry => entry.id));
    this.extra.delete(id);
    this.selectedID = id;
    this.anchorID = anchor;
    return this.selectionChanged(id);
  }

  extend(delta) {
    let index = this.positions.get(this.selectedID);
    if (index === undefined) return this.move(delta);
    let next = this.results[Math.max(0, Math.min(this.results.length - 1, index + delta))];
    return this.selectRange(next.id);
  }

  selectAll() {
    if (!this.results.length) return;
    if (!this.positions.has(this.selectedID)) this.selectedID = this.results[0].id;
    this.extra = new Set(this.results.map(entry => entry.id));
    this.extra.delete(this.selectedID);
    this.anchorID = this.selectedID;
    this.selectionChanged();
  }

  move(delta) {
    let count = this.results.length;
    if (!count) return;
    let index = this.positions.get(this.selectedID);
    if (index === undefined) {
      // Nothing selected yet: count from above the first note.
      if (delta < 0) return;
      index = Math.min(count - 1, delta - 1);
    }
    else index = Math.max(0, Math.min(count - 1, index + delta));
    this.select(this.results[index].id);
  }

  get page() {
    return Math.max(1, Math.floor(this.list.clientHeight / this.rowHeight) - 1);
  }

  async showSelected() {
    let token = ++this.editorToken, id = this.selectedID;
    if (id == null || this.extra.size) {
      // The editor keeps its last note behind the placeholder, hidden, and
      // must not keep the keyboard there.
      if (this.root && this.editorFocused()) this.focusSearch();
      this.root?.setAttribute("data-note", id == null ? "none" : "many");
      return;
    }
    try {
      let item = await Zotero.Items.getAsync(id);
      // Zotero reads the items of a library when the library is first shown;
      // until then a note has no text to give the editor.
      if (item) await Zotero.Items.loadDataTypes([item]);
      if (this.dead || !this.tab || token !== this.editorToken || !item) return;
      this.editor.mode = item.isEditable() ? "edit" : "view";
      this.editor.viewMode = "library";
      this.editor.item = item;
      this.applyNoteZoom();
      this.root.setAttribute("data-note", "shown");
      this.marker?.noteChanged();
    }
    catch (error) {
      Zotero.logError(error);
    }
  }

  // Keys typed in the editor reach this window with a target inside the
  // editor's frame, so the focused element is what tells where they came from.
  editorFocused() {
    return this.editor.contains(this.doc.activeElement);
  }

  focusSearch(selectAll = false) {
    if (!this.tab) return;
    this.lastFocus = "search";
    this.input.focus();
    if (selectAll) this.input.select();
  }

  restoreFocus() {
    if (!this.tab) return;
    if (this.lastFocus === "editor" && this.selectedID != null) this.focusEditor();
    else this.focusSearch();
  }

  // Whether the editor is showing this note, still the selected one.
  showing(id) {
    return !this.dead && !!this.tab && this.selectedID === id
      && this.root.getAttribute("data-note") === "shown" && this.editor.item?.id === id;
  }

  async focusEditor({ end = false } = {}) {
    let id = this.selectedID;
    if (id == null || !this.tab || this.extra.size) return;
    this.window.clearTimeout(this.editorTimer);
    this.holdKeys();
    try {
      await this.showSelected();
      if (!this.showing(id)) return;
      this.lastFocus = "editor";
      await this.within(this.editor.focus(), NoteExplorer.EDITOR_WAIT);
      if (!this.showing(id)) {
        // Another note was chosen meanwhile: the keyboard does not stay in this one.
        if (this.tab && this.editorFocused()) this.focusSearch();
        return;
      }
      if (end) await this.caretToEnd();
      this.releaseKeys(true);
    }
    catch (error) {
      Zotero.logError(error);
    }
    finally {
      this.releaseKeys(false);
    }
  }

  // A promise that must settle within a delay: an editor that is replaced
  // while it starts never answers.
  within(promise, delay) {
    let timer;
    let late = new Promise((resolve, reject) => {
      timer = this.window.setTimeout(() => reject(new Error("Note Explorer: the note editor did not answer")), delay);
    });
    return Promise.race([promise, late]).finally(() => this.window.clearTimeout(timer));
  }

  // Between Enter and the moment the editor takes the keyboard, what is typed
  // is meant for the note: it is kept, then handed to the editor.
  holdKeys() {
    if (this.held) return;
    this.held = [];
    // Whatever becomes of the editor, the keyboard is given back.
    this.heldTimer = this.window.setTimeout(() => this.releaseKeys(false), 6000);
  }

  releaseKeys(deliver) {
    let held = this.held;
    if (!held) return;
    this.held = null;
    this.window.clearTimeout(this.heldTimer);
    if (!deliver || !held.length) return;
    try {
      this.editor.querySelector("#editor-view")?.contentDocument?.execCommand("insertText", false, held.join(""));
    }
    catch (error) {
      Zotero.logError(error);
    }
  }

  // Put the caret after the last block, ready to write under a new title.
  // The editor takes focus asynchronously and then restores its own caret
  // (the start of the note), so this waits until it has done so.
  async caretToEnd() {
    let frame = this.editor.querySelector("#editor-view");
    if (!frame) return;
    let pause = ms => new Promise(resolve => this.window.setTimeout(resolve, ms));
    await pause(60);
    for (let attempt = 0; attempt < 40 && this.tab; attempt++) {
      let content = frame?.contentDocument?.querySelector(".ProseMirror");
      if (content && frame.contentDocument.activeElement === content) {
        // Inside the last block, not after it: text put after it would open a
        // paragraph of its own under the empty one.
        let last = content.lastElementChild || content;
        frame.contentWindow.getSelection().collapse(last, last.textContent ? last.childNodes.length : 0);
        // The editor takes note of the caret a moment later.
        await pause(30);
        return;
      }
      await pause(25);
    }
  }

  // Enter in the search field or the list: edit the selected note, or create
  // one titled with the search text when no note is selected.
  activate() {
    if (this.extra.size) return undefined;
    if (this.selectedID != null) return this.focusEditor();
    let title = this.query.title;
    if (title && this.store?.loaded && this.canEdit()) return this.createNote(title);
    return undefined;
  }

  async createNote(title) {
    if (this.creating) return;
    this.creating = true;
    this.holdKeys();
    try {
      let escaped = title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      let item = new Zotero.Item("note");
      item.libraryID = this.libraryID;
      item.setNote(`<h1>${escaped}</h1>\n<p></p>`);
      // Filed where the list is looking: in the collection shown, and with
      // the tags that the search names in full.
      if (this.collectionSet && this.collectionID) item.addToCollection(this.collectionID);
      for (let name of this.namedTags()) item.addTag(name);
      let id = await item.saveTx();
      await this.store?.refresh([id]);
      if (this.dead || !this.tab || !this.store?.notes.has(id)) return;
      this.select(id, { now: true });
      await this.focusEditor({ end: true });
    }
    catch (error) {
      Zotero.logError(error);
    }
    finally {
      this.creating = false;
      this.releaseKeys(false);
    }
  }

  async trashSelected() {
    let ids = this.selectedIDs();
    if (!this.editable(ids)) return;
    let title = NoteSearch.clip(this.store.notes.get(ids[0])?.title || this.t("untitled"), 80);
    let text = ids.length > 1 ? this.t("trashManyText", { n: ids.length }) : this.t("trashText", { title });
    if (!this.confirm(this.t("trashTitle"), text)) return;
    try { await Zotero.Items.trashTx(ids); }
    catch (error) { Zotero.logError(error); }
  }

  confirm(title, text) {
    return Services.prompt.confirm(this.window, title, text);
  }

  // ---- Markdown ---------------------------------------------------------------

  // A note and what it says now: text the editor has not saved yet counts.
  async noteNow(id) {
    let item = await Zotero.Items.getAsync(id);
    if (!item) return null;
    await Zotero.Items.loadDataTypes([item]);
    return { item, html: this.unsaved(id) ?? item.getNote() };
  }

  unsaved(id) {
    if (!this.tab || this.editor.item?.id !== id) return null;
    try {
      let view = this.editor.querySelector("#editor-view")?.contentWindow;
      let data = (view?.wrappedJSObject ?? view)?.getDataSync?.(true);
      return typeof data?.html === "string" ? data.html : null;
    }
    catch (error) {
      Zotero.logError(error);
      return null;
    }
  }

  async copyMarkdown(ids) {
    let parts = [];
    for (let id of [].concat(ids)) {
      let note = await this.noteNow(id);
      if (note) parts.push(NoteMarkdown.fromNote(note.html));
    }
    if (!parts.length) return;
    // Several notes are parted by a rule.
    Zotero.Utilities.Internal.copyTextToClipboard(parts.length === 1 ? parts[0] : parts.map(text => text.trim()).join("\n\n---\n\n") + "\n");
    this.flash(parts.length === 1 ? this.t("copied") : this.t("copiedMany", { n: parts.length }));
  }

  // Turn the Markdown typed in notes into formatted text. The text from before
  // is kept, in the profile too, for "Undo Markdown Conversion".
  async convertMarkdown(ids) {
    ids = [].concat(ids).filter(id => this.editable([id]));
    if (!ids.length) return;
    let count = 0;
    for (let id of ids) if (await this.convertOne(id)) count++;
    if (count) NoteExplorer.saveHistory();
    this.flash(!count ? this.t("convertNone") : ids.length === 1 ? this.t("converted") : this.t("convertedMany", { n: count }));
  }

  async convertOne(id) {
    let note = await this.noteNow(id);
    if (!note) return false;
    let images = this.getPref("convertImages") === true;
    let start = this.unsaved(id) ?? note.item.getNote();
    let ready = NoteMarkdown.format(start, { images });
    let made = [];
    if (images && ready.changed) {
      let fetched = await this.importImages(note.item, ready.html);
      made = fetched.made;
      ready = { html: fetched.html, changed: fetched.html !== start };
    }
    let done = null;
    await Zotero.DB.executeTransaction(async () => {
      // Read once more inside the transaction, where no other save can slip in.
      let before = this.unsaved(id) ?? note.item.getNote(), html = ready.html;
      if (before !== start) {
        // The note changed meanwhile. Its images were fetched for a text that
        // is no longer there: nothing is written. Without images, it is
        // converted from what it says now.
        if (made.length) return;
        let again = NoteMarkdown.format(before);
        if (!again.changed) return;
        html = again.html;
      }
      else if (!ready.changed) return;
      note.item.setNote(html);
      await note.item.save();
      done = { before, text: NoteSearch.htmlToText(html), libraryID: note.item.libraryID, key: note.item.key, at: Date.now() };
    });
    if (done) this.conversions.set(id, done);
    else if (made.length) {
      try { await Zotero.Items.erase(made); }
      catch (error) { Zotero.logError(error); }
    }
    return !!done;
  }

  // The images that the conversion made out of Markdown point to the web, and
  // a note only shows the images Zotero holds. Each one is fetched and kept
  // with the note, as Zotero does for a pasted image; one that cannot be
  // fetched is put back as it was written.
  async importImages(item, html) {
    let made = [], out = "", at = 0;
    let writable = Zotero.Libraries.get(item.libraryID)?.filesEditable !== false;
    for (let match of html.matchAll(NoteExplorer.WEB_IMAGE)) {
      let [whole, alt, address] = match, key = null;
      try {
        if (writable) {
          let answer = await Zotero.HTTP.request("GET", NoteSearch.decode(address), { responseType: "blob", timeout: 20000 });
          let blob = answer.response;
          if (NoteExplorer.IMAGE_TYPES.includes(blob?.type)) {
            let attachment = await Zotero.Attachments.importEmbeddedImage({ blob, parentItemID: item.id });
            key = attachment.key;
            made.push(attachment.id);
          }
        }
      }
      catch (error) {
        // An address that does not answer is nothing unusual.
        Zotero.debug("Note Explorer: image not fetched: " + error);
      }
      out += html.slice(at, match.index) + (key ? `<img alt="${alt}" data-attachment-key="${key}">` : `![${alt}](${address})`);
      at = match.index + whole.length;
    }
    return { html: out + html.slice(at), made };
  }

  // The conversion can be undone for as long as the note reads as it left it.
  canUndoConversion(id) {
    let done = this.conversions.get(id);
    if (!done) return false;
    try {
      let item = Zotero.Items.get(id);
      return !!item && NoteSearch.htmlToText(this.unsaved(id) ?? item.getNote()) === done.text;
    }
    catch {
      return false;
    }
  }

  async undoConversion(id) {
    if (!this.editable([id]) || !this.canUndoConversion(id)) return;
    let { before } = this.conversions.get(id);
    let item = Zotero.Items.get(id);
    await Zotero.DB.executeTransaction(async () => {
      item.setNote(before);
      await item.save();
    });
    this.conversions.delete(id);
    NoteExplorer.saveHistory();
    this.flash(this.t("convertUndone"));
  }

  // Write notes as Markdown files, one each, in a folder that is asked for.
  // A file that exists is never replaced: the new one takes a number.
  async exportMarkdown(ids) {
    ids = [].concat(ids).filter(id => this.store?.notes.has(id));
    if (!ids.length) return;
    let folder = await this.pickFolder(this.t("exportTitle"));
    if (!folder) return;
    let used = new Set(), count = 0;
    try {
      for (let id of ids) {
        let note = await this.noteNow(id), entry = this.store?.notes.get(id);
        if (!note || !entry) continue;
        let base = NoteExplorer.fileName(entry.title || this.t("untitled")), name;
        for (let number = 1; ; number++) {
          name = (number === 1 ? base : `${base} ${number}`) + ".md";
          if (!used.has(name.toLowerCase()) && !await IOUtils.exists(PathUtils.join(folder, name))) break;
        }
        used.add(name.toLowerCase());
        let path = PathUtils.join(folder, name);
        await IOUtils.writeUTF8(path, NoteMarkdown.fromNote(note.html));
        // The file is dated as the note is.
        if (entry.modified) await IOUtils.setModificationTime(path, entry.modified).catch(() => {});
        count++;
      }
      this.flash(count === 1 ? this.t("exportedOne") : this.t("exported", { n: count }));
    }
    catch (error) {
      Zotero.logError(error);
      this.flash(this.t("exportError"));
    }
  }

  async pickFolder(title) {
    let { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
    let picker = new FilePicker();
    picker.init(this.window, title, picker.modeGetFolder);
    return (await picker.show()) === picker.returnOK ? picker.file : null;
  }

  // ---- Links between notes ----------------------------------------------------

  // [[Title]] in a note names another note. Following it searches for that
  // title: the note opens if there is one, and Enter creates it if there is none.
  followLink(title) {
    if (!this.tab || !title) return;
    this.input.value = title;
    this.setQuery(title);
    // The note that was found is shown without the pause that typing is given.
    if (this.selectedID != null) {
      this.window.clearTimeout(this.editorTimer);
      this.showSelected();
    }
    this.focusSearch();
  }

  copyLink(id) {
    let title = this.store?.notes.get(id)?.title;
    if (!title) return;
    Zotero.Utilities.Internal.copyTextToClipboard(`[[${title}]]`);
    this.flash(this.t("linkCopied"));
  }

  // The notes that hold a [[link]] to this one.
  showBacklinks(id) {
    let title = this.store?.notes.get(id)?.title;
    if (!title) return;
    let text = `"[[${title.replace(/"/g, " ")}]]"`;
    this.input.value = text;
    this.setQuery(text);
    this.focusSearch();
  }

  // ---- Tags offered while typing ----------------------------------------------

  // The tags that complete the #tag under the caret, under the search field.
  updateSuggestions(focused = true) {
    if (!this.tab) return;
    let token = null;
    if (focused && this.store?.loaded) token = NoteSearch.tagAt(this.input.value, this.input.selectionStart ?? this.input.value.length);
    let names = token ? NoteSearch.suggestTags(this.tagCounts(), token.value) : [];
    this.suggest = names.length ? { token, names } : null;
    let key = names.join("\n");
    if (key === (this.tagBar._key ?? "")) return;
    this.tagBar._key = key;
    this.tagBar.textContent = "";
    names.forEach((name, index) => {
      let chip = this.el("button", { class: "znx-tag", type: "button", tabindex: "-1", role: "option" }, [
        this.el("span", { text: "#" + name })
      ]);
      chip._name = name;
      // Tab writes the first one out.
      if (!index) chip.append(this.el("kbd", { text: "⇥" }));
      this.tagBar.append(chip);
    });
    this.tagBar.hidden = !names.length;
  }

  completeTag(name) {
    if (!this.suggest || name == null) return;
    let { text, caret } = NoteSearch.completeTag(this.input.value, this.suggest.token, name);
    this.input.value = text;
    try { this.input.setSelectionRange(caret, caret); }
    catch {}
    this.setQuery(text);
    this.updateSuggestions();
  }

  // A short message in the place of the note count.
  flash(text) {
    if (!this.tab) return;
    this.notice = text;
    this.window.clearTimeout(this.noticeTimer);
    this.noticeTimer = this.window.setTimeout(() => {
      this.notice = null;
      if (this.tab) this.updateChrome();
    }, 3500);
    this.updateChrome();
  }

  // ---- Events -----------------------------------------------------------------

  onQueryKey(event) {
    if (event.isComposing) return;
    let handled = true;
    switch (event.key) {
      case "ArrowDown": this.move(1); break;
      case "ArrowUp": this.move(-1); break;
      case "PageDown": this.move(this.page); break;
      case "PageUp": this.move(-this.page); break;
      case "Enter": this.activate(); break;
      case "Escape":
        if (this.queryText) this.clearQuery();
        break;
      case "Tab":
        if (!event.shiftKey && this.suggest) this.completeTag(this.suggest.names[0]);
        else if (event.shiftKey || this.selectedID == null || this.extra.size) handled = false;
        else this.focusEditor();
        break;
      default: handled = false;
    }
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  onListKey(event) {
    let accel = Zotero.isMac ? event.metaKey : event.ctrlKey;
    let handled = true;
    // With Shift the keys that move extend the selection.
    let go = delta => (event.shiftKey ? this.extend(delta) : this.move(delta));
    switch (event.key) {
      case "ArrowDown": go(1); break;
      case "ArrowUp": go(-1); break;
      case "PageDown": go(this.page); break;
      case "PageUp": go(-this.page); break;
      case "Home": go(-this.results.length); break;
      case "End": go(this.results.length); break;
      case "Enter": this.activate(); break;
      case "Delete":
      case "Backspace": this.trashSelected(); break;
      case "Escape": this.focusSearch(true); break;
      default:
        handled = false;
        if (accel && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "a") {
          handled = true;
          this.selectAll();
        }
        // Typing over the list continues in the search field.
        else if (event.key.length === 1 && !accel && !event.ctrlKey && !event.altKey) this.focusSearch();
    }
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  onRootKeyCapture(event) {
    if (this.held && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey
      && (event.key.length === 1 || event.key === "Backspace" || event.key === "Enter")) {
      // Typed ahead of the editor: kept for the note. Shortcuts and the keys
      // that move about act as usual, below and in their own handlers.
      if (event.key.length === 1) this.held.push(event.key);
      else if (event.key === "Backspace") this.held.pop();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    let accel = Zotero.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (!accel || event.altKey) return;
    let key = event.key.toLowerCase(), code = event.code;
    // Cmd/Ctrl with + or −, and with 0: the text size, as in a browser. The
    // digit is tested by its key as well, for the keyboards that shift it.
    let step = key === "+" || key === "=" || code === "NumpadAdd" ? 1
      : key === "-" || key === "_" || code === "NumpadSubtract" ? -1
        : key === "0" || code === "Digit0" || code === "Numpad0" ? 0 : null;
    if (step !== null) {
      event.preventDefault();
      event.stopPropagation();
      if (step) this.stepZoom(step);
      else this.resetZoom();
      return;
    }
    if (event.shiftKey) return;
    // Cmd/Ctrl-L goes to the search field from anywhere, as in Notational
    // Velocity; Cmd/Ctrl-F does too, except in the editor, which has its own find.
    if (key === "l" || (key === "f" && !this.editorFocused())) {
      event.preventDefault();
      event.stopPropagation();
      this.focusSearch(true);
    }
  }

  // Escape in a note's text returns to the search field. Zotero's editor
  // answers the key itself by moving focus to its toolbar, so the event arrives
  // already handled; Escape in one of the editor's popups is left to the popup.
  onRootKey(event) {
    if (event.key !== "Escape" || !this.editorFocused()) return;
    if (event.defaultPrevented && !event.target?.classList?.contains("ProseMirror")) return;
    event.preventDefault();
    this.focusSearch(true);
  }

  rowAt(target) {
    let row = target?.closest?.(".znx-row");
    return row ? Number(row.getAttribute("data-id")) : null;
  }

  onListMouseDown(event) {
    let id = this.rowAt(event.target);
    if (id == null || event.button !== 0) return;
    let accel = Zotero.isMac ? event.metaKey : event.ctrlKey;
    if (event.shiftKey) this.selectRange(id);
    else if (accel) this.toggleSelect(id);
    else this.select(id, { now: true });
  }

  onListContext(event) {
    let id = this.rowAt(event.target);
    if (id == null) return;
    event.preventDefault();
    // A click on one of several selected notes is about all of them.
    if (!this.isSelected(id)) this.select(id, { now: true });
    this.rowMenu.openPopupAtScreen(event.screenX, event.screenY, true);
  }

  async onRowCommand(action) {
    let ids = this.selectedIDs(), id = ids[0], many = ids.length > 1;
    if (id == null) return;
    try {
      if (action === "show") {
        this.window.Zotero_Tabs.select("zotero-pane");
        await this.window.ZoteroPane.selectItems(ids);
      }
      else if (action === "window") await Zotero.Notes.open(id, null, { openInWindow: true });
      else if (action === "pin") await this.togglePin(ids);
      else if (action === "link") this.copyLink(id);
      else if (action === "backlinks") this.showBacklinks(id);
      else if (action === "copy") await this.copyMarkdown(ids);
      else if (action === "export") await this.exportMarkdown(ids);
      else if (action === "convert") await (!many && this.canUndoConversion(id) ? this.undoConversion(id) : this.convertMarkdown(ids));
      else if (action === "trash") await this.trashSelected();
    }
    catch (error) {
      Zotero.logError(error);
    }
  }

  fillOptionsMenu() {
    let menu = this.optionsMenu;
    menu.replaceChildren();
    let radio = (group, value, label, checked, target = menu) => {
      let item = this.xul("menuitem", { type: "radio", name: "znx-" + group, label, "data-group": group, "data-value": value });
      if (checked) item.setAttribute("checked", "true");
      target.append(item);
    };
    let check = (group, label, checked) => {
      let item = this.xul("menuitem", { type: "checkbox", label, "data-group": group });
      if (checked) item.setAttribute("checked", "true");
      menu.append(item);
    };
    for (let [value, label] of [["modified", "sortModified"], ["added", "sortAdded"], ["title", "sortTitle"]]) {
      radio("sort", value, this.t(label), this.sort === value);
    }
    menu.append(this.xul("menuseparator"));
    for (let [value, label] of [["side", "layoutSide"], ["stack", "layoutStack"]]) {
      radio("layout", value, this.t(label), this.layout === value);
    }
    check("previews", this.t("previews"), this.previews);
    menu.append(this.xul("menuseparator"));
    check("children", this.t("children"), this.children);
    let libraries = this.libraries();
    if (libraries.length > 1) {
      menu.append(this.xul("menuseparator"));
      for (let library of libraries) {
        radio("library", library.libraryID, library.name, !this.allLibraries && library.libraryID === this.libraryID);
      }
      radio("library", "all", this.t("allLibraries"), this.allLibraries);
    }
    let collections = [];
    if (!this.allLibraries) {
      try { collections = Zotero.Collections.getByLibrary(this.libraryID, true) || []; }
      catch (error) { Zotero.logError(error); }
    }
    if (collections.length) {
      let current = this.collectionSet ? collections.find(collection => collection.id === this.collectionID) : null;
      let sub = this.xul("menu", { label: current ? this.t("collectionNamed", { name: current.name }) : this.t("collection") });
      let popup = this.xul("menupopup");
      radio("collection", 0, this.t("allCollections"), !current, popup);
      popup.append(this.xul("menuseparator"));
      for (let collection of collections) {
        radio("collection", collection.id, "\u2003".repeat(collection.level || 0) + collection.name, collection.id === current?.id, popup);
      }
      sub.append(popup);
      menu.append(this.xul("menuseparator"), sub);
    }
    menu.append(this.xul("menuseparator"));
    let exportAll = this.xul("menuitem", { label: this.t("exportListed"), "data-group": "export" });
    if (!this.results.length) exportAll.setAttribute("disabled", "true");
    menu.append(exportAll);
    let zoomed = this.zoom.list !== 100 || this.zoom.note !== 100;
    let reset = this.xul("menuitem", {
      label: zoomed ? this.t("zoomResetAt", { list: this.zoom.list, note: this.zoom.note }) : this.t("zoomReset"),
      "data-group": "zoom"
    });
    if (!zoomed) reset.setAttribute("disabled", "true");
    menu.append(reset);
  }

  onOptionsCommand(item) {
    let group = item.getAttribute("data-group"), value = item.getAttribute("data-value");
    if (group === "sort" && value !== this.sort) this.setSort(value);
    else if (group === "layout" && value !== this.layout) this.setLayout(value);
    else if (group === "previews") this.setPreviews(!this.previews);
    else if (group === "zoom") this.resetZoom();
    else if (group === "children") this.setChildren(!this.children);
    else if (group === "collection") this.setCollection(value);
    else if (group === "export") this.exportMarkdown(this.results.map(entry => entry.id));
    else if (group === "library" && value === "all") this.setAllLibraries(true);
    else if (group === "library" && (this.allLibraries || Number(value) !== this.libraryID)) {
      this.clearQuery();
      this.allLibraries = false;
      if (this.getPref("allLibraries") !== false) this.setPref("allLibraries", false);
      this.setLibrary(Number(value));
    }
  }

  onSplitterDown(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    let layout = this.layout, side = layout === "side";
    let direction = side && Zotero.rtl ? -1 : 1;
    let start = side ? event.clientX : event.clientY;
    let pane = this.listPane.getBoundingClientRect(), body = this.listPane.parentNode.getBoundingClientRect();
    let initial = side ? pane.width : pane.height;
    let limit = Math.max(NoteExplorer.MIN_LIST, (side ? body.width : body.height) - 240);
    let splitter = this.splitter, pointer = event.pointerId;
    let move = moved => {
      let delta = ((side ? moved.clientX : moved.clientY) - start) * direction;
      this.sizes[layout] = Math.round(Math.max(NoteExplorer.MIN_LIST, Math.min(limit, initial + delta)));
      this.applySize();
      this.scheduleRender();
    };
    let stop = () => {
      splitter.removeEventListener("pointermove", move);
      splitter.removeEventListener("pointerup", stop);
      splitter.removeEventListener("pointercancel", stop);
      try { splitter.releasePointerCapture(pointer); }
      catch {}
      this.root.classList.remove("znx-dragging");
      this.setPref(side ? "listWidth" : "listHeight", this.sizes[layout]);
    };
    // The editor is a frame: without capture it would swallow the drag.
    this.root.classList.add("znx-dragging");
    try { splitter.setPointerCapture(pointer); }
    catch {}
    splitter.addEventListener("pointermove", move);
    splitter.addEventListener("pointerup", stop);
    splitter.addEventListener("pointercancel", stop);
  }
};
