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
    // Keys of the notes pinned to the top of the list, in the shown library.
    this.pinned = new Set();
    this.compare = NoteSearch.comparator(this.sort, this.collator, this.pinned);
    // Notes whose Markdown was converted, with their text from before.
    this.conversions = new Map();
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

    let letter = String(this.getPref("shortcutKey") || "E").slice(0, 1).toUpperCase();
    let shortcut = Zotero.isMac ? "⇧⌘" + letter : "Ctrl+Shift+" + letter;
    let keyset = this.xul("keyset", { id: "znx-keyset" });
    // A <key> only fires with an oncommand attribute present.
    let key = this.xul("key", { id: "znx-key-open", modifiers: "accel shift", key: letter, oncommand: "//" });
    key.addEventListener("command", () => this.open());
    keyset.append(key);
    (doc.getElementById("mainKeyset")?.parentNode || doc.documentElement).append(keyset);
    this.chrome.push(keyset);

    let button = this.xul("toolbarbutton", {
      id: "znx-open", class: "zotero-tb-button", tabindex: "-1", image: "chrome://zotero/skin/20/universal/note.svg",
      tooltiptext: `${this.t("open")} (${shortcut})`, "aria-label": this.t("open")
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
    this.queryText = "";
    this.query = NoteSearch.parseQuery("");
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
    }
    catch (error) {
      this.tab = null;
      throw error;
    }
    this.setPref("tabOpen", true);
    let libraryID = Number(this.getPref("libraryID"));
    if (!this.libraries().some(library => library.libraryID === libraryID)) libraryID = Zotero.Libraries.userLibraryID;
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
    this.notice = null;
    this.releaseKeys(false);
    if (this.zoomTimer) this.saveZoom();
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

  canEdit() {
    return !!Zotero.Libraries.get(this.libraryID)?.editable;
  }

  setLibrary(libraryID) {
    this.store?.destroy();
    this.libraryID = libraryID;
    this.setPref("libraryID", libraryID);
    this.results = [];
    this.positions = new Map();
    this.ordered = null;
    this.pinned = new Set(this.readPins()[libraryID] || []);
    this.compare = NoteSearch.comparator(this.sort, this.collator, this.pinned);
    this.loadFailed = false;
    this.selectedID = null;
    this.window.clearTimeout(this.editorTimer);
    this.showSelected();
    let store = this.store = new NoteStore(libraryID, change => {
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
    root.append(bar, this.el("div", { class: "znx-body" }, [this.listPane, this.splitter, this.editorPane]));

    this.optionsMenu = this.xul("menupopup", { id: "znx-options-menu" });
    this.optionsMenu.addEventListener("popupshowing", event => {
      if (event.target === this.optionsMenu) this.fillOptionsMenu();
    });
    this.optionsMenu.addEventListener("command", event => this.onOptionsCommand(event.target));
    this.rowMenu = this.xul("menupopup", { id: "znx-row-menu" });
    for (let [action, label] of [
      ["show", "showInLibrary"], ["window", "openInWindow"], [null], ["pin", "pin"], [null],
      ["copy", "copyMarkdown"], ["convert", "convertMarkdown"], [null], ["trash", "trash"]
    ]) {
      this.rowMenu.append(action
        ? this.xul("menuitem", { label: this.t(label), "data-action": action })
        : this.xul("menuseparator"));
    }
    this.rowMenu.addEventListener("popupshowing", () => {
      let id = this.selectedID, editable = this.canEdit();
      let item = action => this.rowMenu.querySelector(`[data-action="${action}"]`);
      item("trash").disabled = !editable;
      item("pin").setAttribute("label", this.t(this.isPinned(id) ? "unpin" : "pin"));
      item("convert").setAttribute("label", this.t(editable && this.canUndoConversion(id) ? "convertUndo" : "convertMarkdown"));
      item("convert").disabled = !editable;
    });
    this.rowMenu.addEventListener("command", event => this.onRowCommand(event.target.getAttribute("data-action")));
    let popups = this.xul("popupset");
    popups.append(this.optionsMenu, this.rowMenu);
    this.tab.container.append(root, popups);
    this.applySize();
    this.applyListZoom();
    this.applyNoteZoom();

    this.input.addEventListener("input", () => this.setQuery(this.input.value));
    this.input.addEventListener("keydown", event => this.onQueryKey(event));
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
  }

  // ---- Data -------------------------------------------------------------------

  search(keepID) {
    let notes = this.store?.loaded ? this.store.notes : null;
    // The notes in list order, kept from one keystroke to the next.
    if (notes && this.ordered?.length !== notes.size) this.ordered = Array.from(notes.values()).sort(this.compare);
    let { items, best } = NoteSearch.search(notes ? this.ordered : [], this.query, { keepID, sorted: true });
    this.results = items;
    this.positions = new Map(items.map((entry, index) => [entry.id, index]));
    return best;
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
  }

  clearQuery() {
    this.input.value = "";
    this.setQuery("");
  }

  onStoreChange(change) {
    // A note that is gone has no conversion left to undo.
    for (let id of change.removed || []) this.conversions.delete(id);
    if (!this.tab) return;
    if (change.reset) this.prunePins();
    if (change.reset || !this.ordered) this.ordered = null;
    else {
      let notes = this.store.notes;
      this.ordered = NoteSearch.reorder(this.ordered, change.changed.map(id => notes.get(id)).filter(Boolean),
        change.changed.concat(change.removed), this.compare);
    }
    let before = this.positions.get(this.selectedID);
    let wasVisible = this.selectedVisible();
    let best = this.search(this.selectedID);
    if (change.reset && this.selectedID == null && best != null) {
      // Text typed while the notes were still loading.
      this.select(best, { reveal: false });
      return;
    }
    if (this.selectedID != null && !this.store.notes.has(this.selectedID)) {
      // The selected note was trashed or deleted: move to its neighbour, and
      // out of the editor, so that typing does not carry on into another note.
      if (this.editorFocused()) this.focusSearch();
      let next = this.results[Math.min(before ?? 0, this.results.length - 1)];
      this.select(next ? next.id : null, { now: true });
      return;
    }
    this.paint(wasVisible ? this.selectedID : null);
  }

  setSort(sort) {
    this.sort = sort;
    this.setPref("sort", sort);
    this.compare = NoteSearch.comparator(sort, this.collator, this.pinned);
    this.ordered = null;
    this.stamp++;
    this.search(this.selectedID);
    this.paint(this.selectedID);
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

  savePins() {
    let stored = this.readPins();
    if (this.pinned.size) stored[this.libraryID] = [...this.pinned];
    else delete stored[this.libraryID];
    this.setPref("pins", JSON.stringify(stored));
  }

  isPinned(id) {
    let entry = this.store?.notes.get(id);
    return !!entry && this.pinned.has(entry.key);
  }

  togglePin(id) {
    let entry = this.store?.notes.get(id);
    if (!entry) return;
    if (!this.pinned.delete(entry.key)) this.pinned.add(entry.key);
    this.savePins();
    this.ordered = null;
    this.stamp++;
    this.search(this.selectedID);
    this.paint(id);
  }

  // Forget the pins of notes that no longer exist. A note in the trash keeps
  // its pin, for the day it is restored.
  prunePins() {
    if (!this.pinned.size) return;
    let listed = new Set(Array.from(this.store.notes.values(), entry => entry.key));
    let gone = [...this.pinned].filter(key => !listed.has(key) && !Zotero.Items.getIDFromLibraryAndKey(this.libraryID, key));
    if (!gone.length) return;
    for (let key of gone) this.pinned.delete(key);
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
      let selected = entry.id === this.selectedID;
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
    row._date = this.el("span", { class: "znx-date" });
    row._excerpt = this.el("span", { class: "znx-excerpt" });
    row.append(this.el("span", { class: "znx-head" }, [row._pin, row._title]), row._date, row._excerpt);
    return row;
  }

  fillRow(row, entry) {
    let title = NoteSearch.title(entry, this.query);
    row._title.classList.toggle("znx-untitled", !title.text);
    this.mark(row._title, title.text || this.t("untitled"), title.text ? title.ranges : []);
    if (this.previews) {
      let excerpt = NoteSearch.excerpt(entry, this.query, 200);
      this.mark(row._excerpt, excerpt.text, excerpt.ranges);
    }
    else if (row._excerpt.firstChild) row._excerpt.textContent = "";
    row._date.textContent = this.formatDate(this.sort === "added" ? entry.added : entry.modified);
    let pinned = this.pinned.has(entry.key);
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
    let total = loaded ? this.store.notes.size : 0, shown = this.results.length;
    let number = value => value.toLocaleString(Zotero.locale || undefined);
    this.count.textContent = this.notice ?? (!loaded
      ? this.t(this.loadFailed ? "loadError" : "loading")
      : this.query.active
        ? this.t("countFiltered", { m: number(shown), n: number(total) })
        : total === 1 ? this.t("countOne") : this.t("count", { n: number(total) }));
    this.clearButton.hidden = !this.queryText;
    // A new note is named after the text typed, less its #tag and -word filters.
    let title = this.query.title;
    let creatable = loaded && !!title && this.selectedID == null && this.canEdit();
    this.hint.hidden = !creatable;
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
    if (id !== this.selectedID) {
      this.selectedID = id;
      this.window.clearTimeout(this.editorTimer);
      if (now || id == null) this.showSelected();
      else this.editorTimer = this.window.setTimeout(() => this.showSelected(), 90);
    }
    this.paint(reveal ? id : null);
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
    if (id == null) {
      // The editor keeps its last note behind the placeholder, hidden, and
      // must not keep the keyboard there.
      if (this.root && this.editorFocused()) this.focusSearch();
      this.root?.setAttribute("data-note", "none");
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
    if (id == null || !this.tab) return;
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
    let id = this.selectedID;
    if (id == null || !this.canEdit()) return;
    let title = NoteSearch.clip(this.store.notes.get(id)?.title || this.t("untitled"), 80);
    if (!this.confirm(this.t("trashTitle"), this.t("trashText", { title }))) return;
    try { await Zotero.Items.trashTx([id]); }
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

  async copyMarkdown(id) {
    let note = await this.noteNow(id);
    if (!note) return;
    Zotero.Utilities.Internal.copyTextToClipboard(NoteMarkdown.fromNote(note.html));
    this.flash(this.t("copied"));
  }

  // Turn the Markdown typed in a note into formatted text. The text from
  // before is kept while Zotero runs, for "Undo Markdown Conversion".
  async convertMarkdown(id) {
    if (!this.canEdit()) return;
    let note = await this.noteNow(id);
    if (!note) return;
    let done = null;
    await Zotero.DB.executeTransaction(async () => {
      // Read once more inside the transaction, where no other save can slip in.
      let before = this.unsaved(id) ?? note.item.getNote();
      let { html, changed } = NoteMarkdown.format(before);
      if (!changed) return;
      note.item.setNote(html);
      await note.item.save();
      done = { before, text: NoteSearch.htmlToText(html) };
    });
    if (done) this.conversions.set(id, done);
    this.flash(this.t(done ? "converted" : "convertNone"));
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
    if (!this.canEdit() || !this.canUndoConversion(id)) return;
    let { before } = this.conversions.get(id);
    let item = Zotero.Items.get(id);
    await Zotero.DB.executeTransaction(async () => {
      item.setNote(before);
      await item.save();
    });
    this.conversions.delete(id);
    this.flash(this.t("convertUndone"));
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
        if (event.shiftKey || this.selectedID == null) handled = false;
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
    switch (event.key) {
      case "ArrowDown": this.move(1); break;
      case "ArrowUp": this.move(-1); break;
      case "PageDown": this.move(this.page); break;
      case "PageUp": this.move(-this.page); break;
      case "Home": this.move(-this.results.length); break;
      case "End": this.move(this.results.length); break;
      case "Enter": this.activate(); break;
      case "Delete":
      case "Backspace": this.trashSelected(); break;
      case "Escape": this.focusSearch(true); break;
      default:
        handled = false;
        // Typing over the list continues in the search field.
        if (event.key.length === 1 && !accel && !event.ctrlKey && !event.altKey) this.focusSearch();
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
    this.select(id, { now: true });
  }

  onListContext(event) {
    let id = this.rowAt(event.target);
    if (id == null) return;
    event.preventDefault();
    this.select(id, { now: true });
    this.rowMenu.openPopupAtScreen(event.screenX, event.screenY, true);
  }

  async onRowCommand(action) {
    let id = this.selectedID;
    if (id == null) return;
    try {
      if (action === "show") {
        this.window.Zotero_Tabs.select("zotero-pane");
        await this.window.ZoteroPane.selectItems([id]);
      }
      else if (action === "window") await Zotero.Notes.open(id, null, { openInWindow: true });
      else if (action === "pin") this.togglePin(id);
      else if (action === "copy") await this.copyMarkdown(id);
      else if (action === "convert") await (this.canUndoConversion(id) ? this.undoConversion(id) : this.convertMarkdown(id));
      else if (action === "trash") await this.trashSelected();
    }
    catch (error) {
      Zotero.logError(error);
    }
  }

  fillOptionsMenu() {
    let menu = this.optionsMenu;
    menu.replaceChildren();
    let radio = (group, value, label, checked) => {
      let item = this.xul("menuitem", { type: "radio", name: "znx-" + group, label, "data-group": group, "data-value": value });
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
    let previews = this.xul("menuitem", { type: "checkbox", label: this.t("previews"), "data-group": "previews" });
    if (this.previews) previews.setAttribute("checked", "true");
    menu.append(previews);
    let libraries = this.libraries();
    if (libraries.length > 1) {
      menu.append(this.xul("menuseparator"));
      for (let library of libraries) radio("library", library.libraryID, library.name, library.libraryID === this.libraryID);
    }
    menu.append(this.xul("menuseparator"));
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
    else if (group === "library" && Number(value) !== this.libraryID) {
      this.clearQuery();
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
