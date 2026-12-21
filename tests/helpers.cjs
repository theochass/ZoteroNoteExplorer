/* Test doubles for Zotero and for the few DOM features the plugin uses. */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function defaultPrefs() {
  let prefs = new Map();
  let pref = (name, value) => prefs.set(name.replace(/^extensions\.zotero\./, ""), value);
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "prefs.js"), "utf8"), { pref });
  return prefs;
}

// A miniature library database answering the queries NoteStore sends.
const parentID = id => id;

function createZotero({ libraries = [{ libraryID: 1, libraryType: "user", name: "My Library", editable: true }] } = {}) {
  let rows = new Map(), nextID = 1, observers = new Map(), nextObserver = 1;
  let prefs = defaultPrefs(), errors = [], queries = [], items = new Map(), collections = new Map();
  // An item as Zotero hands it out: one object per item, whose note text is
  // only there once the item's data has been loaded.
  let itemFor = id => {
    let row = rows.get(id);
    if (!row) return false;
    if (!items.has(id)) {
      items.set(id, {
        id, libraryID: row.libraryID, key: row.key, loaded: !Zotero.unloadedLibraries.has(row.libraryID),
        isEditable: () => !!Zotero.Libraries.get(row.libraryID)?.editable,
        getNote() {
          if (!this.loaded) throw new Error(`'note' not loaded for item (${id})`);
          return this.pending ?? rows.get(id).note;
        },
        setNote(html) {
          this.pending = html;
          return html !== rows.get(id).note;
        },
        getTags: () => (rows.get(id).tags || []).map(tag => ({ tag })),
        addTag(name) { (this.tagging ||= []).push([name, true]); },
        removeTag(name) { (this.tagging ||= []).push([name, false]); },
        async save(options = {}) {
          let changes = {};
          if (this.tagging) {
            let tags = new Set(rows.get(id).tags || []);
            for (let [name, add] of this.tagging) add ? tags.add(name) : tags.delete(name);
            delete this.tagging;
            changes.tags = [...tags];
          }
          if (this.pending !== undefined) {
            changes.note = this.pending;
            delete this.pending;
          }
          if (!Object.keys(changes).length) return;
          if (!options.skipDateModifiedUpdate) changes.modified = stamp(Date.UTC(2027, 0, 1) + Zotero.saves * 60000);
          Zotero.saves++;
          Zotero.editNote(id, changes);
        }
      });
    }
    return items.get(id);
  };
  let stamp = time => new Date(time).toISOString().slice(0, 19).replace("T", " ");
  // params: the note type, then the libraries read.
  let inScope = (row, sql, params) => {
    if (!params.slice(1).includes(row.libraryID) || row.type !== "note" || row.deleted) return false;
    if (row.parentID != null) {
      // Notes of a document: only when asked for, and not if the document is in the trash.
      if (!sql.includes("N.parentItemID IS NULL OR") || rows.get(row.parentID)?.deleted) return false;
    }
    let only = /I\.itemID IN \(([\d,]*)\)/.exec(sql);
    return !only || only[1].split(",").map(Number).includes(row.id);
  };
  let Zotero = {
    locale: "fr-FR", isMac: true, rtl: false, errors, queries, rows, saves: 0, clipboard: [],
    // Libraries whose items Zotero has not read yet this session.
    unloadedLibraries: new Set(),
    Promise: { delay: ms => new Promise(resolve => setTimeout(resolve, ms)) },
    logError(error) { errors.push(error); },
    ItemTypes: { getID: name => (name === "note" ? 28 : 1) },
    ItemFields: { getID: name => (name === "title" ? 110 : false), getTypeFieldsFromBase: () => [111, 112] },
    Collections: {
      get(id) {
        let collection = collections.get(id);
        if (!collection) return false;
        let inside = parent => [...collections.values()].filter(child => child.parentID === parent)
          .flatMap(child => [{ id: child.id }, ...inside(child.id)]);
        return { ...collection, getDescendents: () => inside(id) };
      },
      getByLibrary: (libraryID, recursive = false) => [...collections.values()]
        .filter(collection => collection.libraryID === libraryID && (recursive || collection.parentID == null))
        .map(collection => Zotero.Collections.get(collection.id))
    },
    Utilities: {
      randomString: (length = 8) => "abcdefgh".slice(0, length) + (nextID++).toString(36),
      Internal: { copyTextToClipboard(text) { Zotero.clipboard.push(text); } }
    },
    Prefs: {
      writes: [],
      watchers: new Map(),
      get: name => prefs.get(name),
      // As Zotero does, a value that changes is announced to those who asked.
      set(name, value) {
        this.writes.push(name);
        let changed = prefs.get(name) !== value;
        prefs.set(name, value);
        if (changed) for (let [, [watched, handler]] of this.watchers) if (watched === name) handler(value);
      },
      registerObserver(name, handler) {
        let symbol = Symbol(name);
        this.watchers.set(symbol, [name, handler]);
        return symbol;
      },
      unregisterObserver(symbol) { this.watchers.delete(symbol); }
    },
    Libraries: {
      userLibraryID: 1,
      getAll: () => libraries,
      get: id => libraries.find(library => library.libraryID === id)
    },
    DB: {
      transactions: 0,
      async executeTransaction(work) {
        this.transactions++;
        return work();
      },
      async queryAsync(sql, params, options) {
        queries.push(sql);
        if (options?.noCache) this.uncached = (this.uncached || 0) + 1;
        if (sql.startsWith("SELECT itemID AS id FROM itemNotes WHERE parentItemID IN")) {
          let parents = /IN \(([\d,]*)\)/.exec(sql)[1].split(",").map(Number);
          return [...rows.values()].filter(row => row.type === "note" && parents.includes(row.parentID)).map(row => ({ id: row.id }));
        }
        let scope = [...rows.values()].filter(row => inScope(row, sql, params));
        if (sql.startsWith("SELECT IT.itemID")) {
          return scope.flatMap(row => (row.tags || []).map(name => ({ id: row.id, name })));
        }
        if (sql.startsWith("SELECT I.itemID AS id, C.collectionID")) {
          return scope.flatMap(row => ((row.parentID != null ? rows.get(row.parentID) : row)?.collections || [])
            .map(collectionID => ({ id: row.id, collectionID })));
        }
        if (sql.startsWith("SELECT D.itemID AS id, V.value AS title")) {
          let parents = new Set(scope.map(row => row.parentID).filter(id => id != null));
          return [...parents].filter(id => rows.get(id)?.title).map(id => ({ id, title: rows.get(id).title }));
        }
        return scope.map(row => ({
          id: row.id, key: row.key, libraryID: row.libraryID, added: row.added, modified: row.modified, note: row.note,
          parentID: row.parentID
        }));
      }
    },
    Notifier: {
      registerObserver(ref, types, id) {
        let key = id + "-" + nextObserver++;
        observers.set(key, { ref, types });
        return key;
      },
      unregisterObserver(key) { observers.delete(key); },
      trigger(event, type, ids, extra = {}) {
        for (let { ref, types } of [...observers.values()]) if (types.includes(type)) ref.notify(event, type, ids, extra);
      },
      get count() { return observers.size; }
    },
    Items: {
      async getAsync(id) { return itemFor(id); },
      get(id) { return itemFor(id); },
      async loadDataTypes(list) {
        for (let item of list) item.loaded = true;
      },
      getIDFromLibraryAndKey(libraryID, key) {
        let row = [...rows.values()].find(candidate => candidate.libraryID === libraryID && candidate.key === key);
        return row ? row.id : false;
      },
      async trashTx(ids) {
        for (let id of ids) rows.get(id).deleted = true;
        Zotero.Notifier.trigger("trash", "item", ids);
      },
      async erase(ids) {
        for (let id of ids) Zotero.eraseNote(id);
      }
    },
    Item: class {
      constructor(type) { this.type = type; this.libraryID = 1; this.note = ""; this.tags = []; this.collections = []; }
      setNote(html) { this.note = html; }
      addTag(name) { this.tags.push(name); }
      addToCollection(id) { this.collections.push(id); }
      async saveTx() {
        let id = Zotero.addNote(this.note, { libraryID: this.libraryID, tags: this.tags, collections: this.collections, notify: false });
        Zotero.Notifier.trigger("add", "item", [id]);
        return id;
      }
    },
    Notes: { opened: [], async open(id, location, options) { this.opened.push([id, options]); } },
    debug() {},
    // The web, as a test describes it: address → the type of what is there.
    web: new Map(),
    HTTP: {
      requests: [],
      async request(method, address) {
        this.requests.push(address);
        if (!Zotero.web.has(address)) throw new Error("HTTP 404");
        return { response: { type: Zotero.web.get(address) } };
      }
    },
    Attachments: {
      embedded: [],
      async importEmbeddedImage({ blob, parentItemID }) {
        let id = nextID++;
        rows.set(id, { id, key: "IMG" + id, libraryID: rows.get(parentID(parentItemID)).libraryID, type: "attachment", parentID: parentItemID, deleted: false });
        this.embedded.push(id);
        return { id, key: "IMG" + id };
      }
    },
    // Test helpers, not part of Zotero.
    addNote(note, { libraryID = 1, parentID = null, tags = [], collections = [], modified = null, added = null, type = "note", notify = true } = {}) {
      let id = nextID++;
      let time = Date.UTC(2026, 0, 1) + id * 60000;
      rows.set(id, { id, key: "KEY" + id, libraryID, type, parentID, tags, collections, note, deleted: false,
        added: stamp(added ?? time), modified: stamp(modified ?? time) });
      if (notify) Zotero.Notifier.trigger("add", "item", [id]);
      return id;
    },
    // A document that notes can be attached to.
    addDocument(title, { libraryID = 1, collections = [] } = {}) {
      let id = nextID++;
      rows.set(id, { id, key: "KEY" + id, libraryID, type: "document", title, collections, deleted: false });
      return id;
    },
    addCollection(id, { libraryID = 1, parentID = null, name = "Collection " + id } = {}) {
      collections.set(id, { id, libraryID, parentID, name, deleted: false });
    },
    // Put an item in a collection or take it out, as Zotero reports it.
    file(id, collectionID, add = true) {
      let row = rows.get(id);
      row.collections = add ? [...new Set([...row.collections, collectionID])] : row.collections.filter(other => other !== collectionID);
      Zotero.Notifier.trigger(add ? "add" : "remove", "collection-item", [collectionID + "-" + id]);
    },
    editNote(id, changes) {
      Object.assign(rows.get(id), changes);
      Zotero.Notifier.trigger("modify", "item", [id]);
    },
    eraseNote(id) {
      rows.delete(id);
      Zotero.Notifier.trigger("delete", "item", [id]);
    }
  };
  return Zotero;
}

class FakeNode {
  constructor(document, tag) {
    this.ownerDocument = document;
    this.localName = this.tagName = tag;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = [];
    this.style = {
      setProperty(name, value) { this[name] = String(value); },
      getPropertyValue(name) { return this[name] ?? ""; }
    };
    this.text = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
    this.scrollTop = 0;
    this.clientHeight = 0;
    let node = this;
    this.classList = {
      list: () => (node.getAttribute("class") || "").split(/\s+/).filter(Boolean),
      contains: name => this.classList.list().includes(name),
      add: name => { if (!this.classList.contains(name)) node.setAttribute("class", [...this.classList.list(), name].join(" ")); },
      remove: name => node.setAttribute("class", this.classList.list().filter(item => item !== name).join(" ")),
      toggle: (name, force) => {
        let on = force === undefined ? !this.classList.contains(name) : !!force;
        if (on) this.classList.add(name); else this.classList.remove(name);
        return on;
      }
    };
  }
  get id() { return this.getAttribute("id") || ""; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); }
  toggleAttribute(name, force) {
    let on = force === undefined ? !this.attributes.has(name) : !!force;
    if (on) this.attributes.set(name, ""); else this.attributes.delete(name);
    return on;
  }
  append(...nodes) {
    for (let node of nodes) {
      if (typeof node === "string") node = Object.assign(new FakeNode(this.ownerDocument, "#text"), { text: node });
      node.parentNode?.children.splice(node.parentNode.children.indexOf(node), 1);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  insertBefore(node, reference) {
    this.append(node);
    this.children.pop();
    let at = reference ? this.children.indexOf(reference) : this.children.length;
    this.children.splice(at < 0 ? this.children.length : at, 0, node);
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  replaceChildren(...nodes) {
    for (let child of [...this.children]) child.remove();
    this.append(...nodes);
  }
  get firstChild() { return this.children[0] || null; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
  set textContent(value) {
    this.replaceChildren();
    this.text = "";
    if (value) this.append(String(value));
  }
  get elements() { return this.children.filter(child => child.localName !== "#text"); }
  contains(node) {
    for (; node; node = node.parentNode) if (node === this) return true;
    return false;
  }
  matches(selector) {
    if (selector.startsWith("#")) return this.id === selector.slice(1);
    if (selector.startsWith(".")) return this.classList.contains(selector.slice(1));
    let attribute = /^\[([\w-]+)="([^"]*)"\](?:\[([\w-]+)="([^"]*)"\])?$/.exec(selector);
    if (attribute) {
      return this.getAttribute(attribute[1]) === attribute[2] && (!attribute[3] || this.getAttribute(attribute[3]) === attribute[4]);
    }
    return this.localName === selector;
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches?.(selector)) return node;
    return null;
  }
  querySelectorAll(selector) {
    let found = [];
    let walk = node => {
      for (let child of node.elements) {
        if (child.matches(selector)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, handler, options) {
    this.listeners.push({ type, handler, capture: options === true || !!options?.capture });
  }
  removeEventListener(type, handler) {
    this.listeners = this.listeners.filter(item => item.type !== type || item.handler !== handler);
  }
  // Capture from the root down, then bubble back up, as far as the plugin relies on it.
  dispatchEvent(event) {
    event.target ??= this;
    event.preventDefault ??= function () { this.defaultPrevented = true; };
    event.stopPropagation ??= function () { this.stopped = true; };
    let chain = [];
    for (let node = this; node; node = node.parentNode) chain.push(node);
    for (let capture of [true, false]) {
      for (let node of capture ? [...chain].reverse() : chain) {
        for (let item of [...node.listeners]) {
          if (item.type === event.type && item.capture === capture && !event.stopped) item.handler.call(node, event);
        }
      }
    }
    return !event.defaultPrevented;
  }
  focus() {
    this.ownerDocument.activeElement = this;
    this.dispatchEvent({ type: "focusin" });
  }
  select() { this.selectedAll = true; }
  doCommand() { this.dispatchEvent({ type: "command" }); }
  // Tests place an element by giving it a rect; the default is a pane at the origin.
  getBoundingClientRect() {
    let { left = 0, top = 0, width = 800, height = this.clientHeight } = this.rect || {};
    return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height };
  }
  setPointerCapture() {}
  releasePointerCapture() {}
  openPopup() { this.dispatchEvent({ type: "popupshowing" }); this.opened = true; }
  openPopupAtScreen() { this.dispatchEvent({ type: "popupshowing" }); this.opened = true; }
}

// Zotero's <note-editor>, reduced to what the explorer drives.
class FakeEditor extends FakeNode {
  constructor(document) {
    super(document, "note-editor");
    this.mode = "view";
    this.shown = null;
    this.focused = 0;
    this.destroyed = 0;
    // The frame that holds the note's text, with what the explorer reaches into.
    let frame = this.frame = new FakeNode(document, "iframe");
    frame.setAttribute("id", "editor-view");
    frame.browsingContext = { textZoom: 1 };
    // The note's text: a title and the empty paragraph under it.
    let last = { nodeName: "P", textContent: "", childNodes: [{ nodeName: "BR" }] };
    let content = { nodeName: "DIV", lastElementChild: last };
    frame.caret = [];
    frame.inserted = [];
    // The text the editor shows, as the highlighter walks it: blocks, each
    // made of text nodes. A test sets it with frame.setBlocks([["one ", "block"], …]).
    frame.nodes = [];
    frame.setBlocks = blocks => {
      frame.nodes = blocks.flatMap(parts => {
        let block = { nodeName: "P", scrollIntoView: () => frame.scrolled++ };
        return parts.map(data => ({ data, nodeType: 3, parentElement: { closest: () => block, scrollIntoView: () => frame.scrolled++ } }));
      });
    };
    // What is painted over the text: highlight name → the texts covered.
    frame.marks = new Map();
    frame.sheets = [];
    frame.listeners = new Map();
    frame.scrolled = 0;
    let textOf = range => {
      let [from, start] = range.start, [to, end] = range.end;
      let first = frame.nodes.indexOf(from), final = frame.nodes.indexOf(to), text = "";
      for (let index = first; index <= final; index++) {
        let data = frame.nodes[index].data;
        text += data.slice(index === first ? start : 0, index === final ? end : data.length);
      }
      return text;
    };
    content.contains = node => frame.nodes.includes(node);
    frame.contentDocument = {
      activeElement: content, querySelector: selector => (selector === ".ProseMirror" ? content : null),
      execCommand: (command, ui, value) => frame.inserted.push([command, value]),
      documentElement: {},
      addEventListener: (type, handler) => frame.listeners.set(type, handler),
      removeEventListener: type => frame.listeners.delete(type),
      createTreeWalker: () => {
        let index = 0;
        return { nextNode: () => frame.nodes[index++] || null };
      },
      createRange: () => ({
        setStart(node, offset) { this.start = [node, offset]; this.startContainer = node; },
        setEnd(node, offset) { this.end = [node, offset]; },
        // Where a match is drawn; a test moves it out of view with frame.matchTop.
        getBoundingClientRect: () => ({ top: frame.matchTop ?? 20, bottom: (frame.matchTop ?? 20) + 12 })
      }),
      // Where a click lands in the text: [node, offset], when a test says so.
      caretPositionFromPoint: () => (frame.caretAt ? { offsetNode: frame.caretAt[0], offset: frame.caretAt[1] } : null)
    };
    content.ownerDocument = frame.contentDocument;
    frame.contentWindow = {
      innerWidth: 480, innerHeight: 400,
      // What the editor holds that is not saved yet, when a test says so.
      getDataSync: () => (frame.unsaved == null ? null : { html: frame.unsaved }),
      getSelection: () => ({
        collapse: (node, offset) => frame.caret.push([node === last ? "last block" : "?", offset])
      }),
      Highlight: class { constructor(...ranges) { this.texts = ranges.map(textOf); } },
      CSS: { highlights: { set: (name, highlight) => frame.marks.set(name, highlight.texts), delete: name => frame.marks.delete(name) } },
      windowUtils: {
        AUTHOR_SHEET: 2,
        loadSheetUsingURIString: uri => frame.sheets.push(uri),
        removeSheetUsingURIString: uri => frame.sheets.splice(frame.sheets.indexOf(uri), 1)
      }
    };
    frame.contentDocument.defaultView = frame.contentWindow;
    this.append(frame);
  }
  get item() { return this.shown; }
  // As Zotero's editor does, this reads the note's text at once.
  set item(value) {
    value?.getNote();
    this.shown = value;
  }
  async focus() {
    if (this.focusDelay) await sleep(this.focusDelay);
    if (this.stuck) await new Promise(() => {});
    this.focused++;
    super.focus();
  }
  destroy() { this.destroyed++; }
}

function createWindow(Zotero) {
  let document = {
    activeElement: null,
    createElementNS: (namespace, tag) => new FakeNode(document, tag),
    createXULElement: tag => (tag === "note-editor" ? new FakeEditor(document) : new FakeNode(document, tag)),
    getElementById: id => document.documentElement.querySelector("#" + id)
  };
  let make = (tag, id, parent) => {
    let node = new FakeNode(document, tag);
    node.setAttribute("id", id);
    parent?.append(node);
    return node;
  };
  document.documentElement = make("window", "main-window");
  let toolbar = make("hbox", "zotero-tabs-toolbar", document.documentElement);
  make("toolbarbutton", "zotero-tb-tabs-menu", toolbar);
  make("keyset", "mainKeyset", document.documentElement);
  make("menupopup", "menu_ToolsPopup", document.documentElement).append(make("menuitem", "menu_addons"));
  // Zotero draws its tabs here; a plugin can only add a tab once it has.
  make("div", "tab-bar-container", document.documentElement).append(Object.assign(new FakeNode(document, "div"), {}));
  document.getElementById("tab-bar-container").elements[0].setAttribute("class", "tab");
  let deck = make("deck", "tabs-deck", document.documentElement);
  make("tab-content", "zotero-pane", deck);

  let tabs = {
    _tabs: [{ id: "zotero-pane", type: "library", title: "My Library", data: {} }],
    selectedID: "zotero-pane",
    deck,
    closed: [],
    tabHooks: { refocus: {}, focusFirst: {}, restoreState: {}, getTitle: {} },
    get selectedType() { return this._tabs.find(tab => tab.id === this.selectedID).type; },
    getState() { return this._tabs.map(tab => ({ type: tab.type, title: tab.title })); },
    add({ id, type, title, data, select, onClose }) {
      let container = make("tab-content", id, deck);
      this._tabs.push({ id, type, title, data, onClose });
      Zotero.Notifier.trigger("add", "tab", [id]);
      if (select) this.select(id);
      return { id, container };
    },
    select(id) {
      if (id === this.selectedID) return;
      this.selectedID = id;
      Zotero.Notifier.trigger("select", "tab", [id]);
      // As Zotero does: the content is given the focus back a moment later.
      let tab = this._tabs.find(item => item.id === id);
      setTimeout(() => this.tabHooks.refocus[tab.type.split("-")[0]]?.(tab), 0);
    },
    close(id) {
      let index = this._tabs.findIndex(tab => tab.id === id);
      if (index < 0) return;
      if (this.selectedID === id) this.select("zotero-pane");
      let [tab] = this._tabs.splice(index, 1);
      tab.onClose?.();
      this.closed.push(id);
      document.getElementById(id)?.remove();
      Zotero.Notifier.trigger("close", "tab", [id]);
    }
  };
  let window = {
    document, closed: false,
    Zotero_Tabs: tabs,
    ZoteroPane: { selected: [], async selectItems(ids) { this.selected = ids; } },
    setTimeout, clearTimeout,
    requestAnimationFrame: callback => setTimeout(callback, 0),
    cancelAnimationFrame: clearTimeout,
    ResizeObserver: class { observe() {} disconnect() {} },
    // Kept, so that a test can report a change in the editor's text.
    mutationObservers: [],
    MutationObserver: class {
      constructor(callback) { this.callback = callback; window.mutationObservers.push(this); }
      observe() { this.observing = true; }
      disconnect() { this.observing = false; }
    }
  };
  return window;
}

// The plugin's scripts, loaded as bootstrap.js loads them.
// The few file operations the plugin uses, on files kept in memory: Zotero.files.
function createFiles(Zotero) {
  let files = Zotero.files ??= new Map();
  return {
    PathUtils: { profileDir: "/profile", join: (...parts) => parts.join("/") },
    IOUtils: {
      exists: async path => files.has(path),
      readJSON: async path => JSON.parse(files.get(path).text),
      writeJSON: async (path, value) => { files.set(path, { text: JSON.stringify(value) }); },
      writeUTF8: async (path, text) => {
        if (Zotero.failWrites) throw new Error("disk full");
        files.set(path, { text });
      },
      setModificationTime: async (path, time) => { files.get(path).modified = time; }
    }
  };
}

function loadPlugin(Zotero, files = ["strings.js", "search.js", "markdown.js", "store.js", "highlight.js", "explorer.js"]) {
  let scope = vm.createContext({ Zotero, Services: { prompt: { confirm: () => true, alert: () => {} } }, console, ...createFiles(Zotero) });
  for (let file of files) vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), scope, { filename: file });
  return scope;
}

const key = (name, init = {}) => ({ type: "keydown", key: name, ...init });

module.exports = { ROOT, sleep, createZotero, createWindow, createFiles, loadPlugin, key, FakeNode };
