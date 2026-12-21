/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* In-memory copy of the notes of one or several libraries, kept current through Zotero's notifier. */
var NoteStore = class NoteStore {
  // Longest stretch of work, in milliseconds, before giving the window a turn.
  static SLICE = 12;

  // scope.libraries: the libraries to read. scope.children: the notes attached
  // to a document as well as the standalone ones. A bare number is one library.
  constructor(scope, onChange) {
    if (typeof scope === "number") scope = { libraries: [scope] };
    this.libraries = [...scope.libraries];
    this.children = !!scope.children;
    this.onChange = onChange;
    this.notes = new Map();
    this.loaded = false;
    this.dead = false;
    this.pending = new Set();
    this.queue = Promise.resolve();
    this.observerID = Zotero.Notifier.registerObserver(this, ["item", "collection-item"], "noteExplorer");
  }

  destroy() {
    if (this.dead) return;
    this.dead = true;
    Zotero.Notifier.unregisterObserver(this.observerID);
    this.notes.clear();
    this.pending.clear();
  }

  list() {
    return Array.from(this.notes.values());
  }

  // How many notes carry each tag: name → uses.
  tagCounts() {
    let counts = new Map();
    for (let entry of this.notes.values()) for (let tag of entry.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
    return counts;
  }

  // Notes in the trash are left out, and so are the notes of a document that
  // is in the trash. Without children, only the notes that have no parent.
  async read(ids = null) {
    let scope = `I.itemTypeID = ? AND I.libraryID IN (${this.libraries.map(() => "?").join(",")})`
      + " AND I.itemID NOT IN (SELECT itemID FROM deletedItems)"
      + (this.children
        ? " AND (N.parentItemID IS NULL OR N.parentItemID NOT IN (SELECT itemID FROM deletedItems))"
        : " AND N.parentItemID IS NULL");
    if (ids) scope += ` AND I.itemID IN (${ids.join(",")})`;
    let params = [Zotero.ItemTypes.getID("note"), ...this.libraries];
    // A query that names its items is used once: Zotero need not keep it prepared.
    let options = ids ? { noCache: true } : undefined;
    let from = (join = "") => `FROM items I JOIN itemNotes N ON N.itemID = I.itemID ${join}WHERE ${scope}`;
    let query = sql => Zotero.DB.queryAsync(sql, params, options);
    let grouped = (rows, name) => {
      let map = new Map();
      for (let row of rows || []) {
        if (!map.has(row.id)) map.set(row.id, []);
        map.get(row.id).push(row[name]);
      }
      return map;
    };

    let rows = await query("SELECT I.itemID AS id, I.key AS key, I.libraryID AS libraryID, I.dateAdded AS added,"
      + ` I.dateModified AS modified, N.note AS note, N.parentItemID AS parentID ${from()}`);
    let tags = grouped(await query("SELECT IT.itemID AS id, T.name AS name FROM itemTags IT JOIN tags T ON T.tagID = IT.tagID"
      + ` WHERE IT.itemID IN (SELECT I.itemID ${from()})`), "name");
    // A note attached to a document is in the collections of that document.
    let collections = grouped(await query("SELECT I.itemID AS id, C.collectionID AS collectionID "
      + from("JOIN collectionItems C ON C.itemID = COALESCE(N.parentItemID, I.itemID) ")), "collectionID");
    let parents = new Map();
    if (this.children) {
      // "title", and the fields that stand for it in some item types (a case's name).
      let fields = [Zotero.ItemFields.getID("title"), ...(Zotero.ItemFields.getTypeFieldsFromBase("title") || [])];
      let titles = await query("SELECT D.itemID AS id, V.value AS title FROM itemData D JOIN itemDataValues V ON V.valueID = D.valueID"
        + ` WHERE D.fieldID IN (${fields.filter(Number.isInteger).join(",")}) AND D.itemID IN (SELECT N.parentItemID ${from()})`);
      for (let row of titles || []) parents.set(row.id, row.title);
    }

    let entries = [], since = Date.now();
    for (let row of rows || []) {
      entries.push(NoteSearch.entry({
        id: row.id,
        key: row.key,
        libraryID: row.libraryID,
        note: row.note,
        added: NoteSearch.sqlToTime(row.added),
        modified: NoteSearch.sqlToTime(row.modified),
        tags: tags.get(row.id) || [],
        collections: collections.get(row.id) || [],
        parentID: row.parentID ?? null,
        parent: row.parentID != null ? parents.get(row.parentID) || "" : ""
      }));
      // Thousands of long notes take a while to prepare: let Zotero breathe.
      if (Date.now() - since > NoteStore.SLICE) {
        await Zotero.Promise.delay(0);
        if (this.dead) return [];
        since = Date.now();
      }
    }
    return entries;
  }

  load() {
    return this.enqueue(async () => {
      let entries = await this.read();
      if (this.dead) return;
      this.notes = new Map(entries.map(entry => [entry.id, entry]));
      this.loaded = true;
      this.onChange({ reset: true, changed: [], removed: [] });
    });
  }

  // Re-read the given items: those that are still notes in scope are updated
  // or added, the others are dropped.
  refresh(ids) {
    ids = [...new Set(ids.map(Number).filter(Number.isInteger))];
    if (!ids.length) return this.queue;
    return this.enqueue(async () => {
      if (!this.loaded) return;
      if (this.children) ids = await this.withChildren(ids);
      if (this.dead) return;
      let found = new Map();
      for (let start = 0; start < ids.length; start += 500) {
        for (let entry of await this.read(ids.slice(start, start + 500))) found.set(entry.id, entry);
      }
      if (this.dead) return;
      let changed = [], removed = [];
      for (let id of ids) {
        let entry = found.get(id);
        if (entry) {
          this.notes.set(id, entry);
          changed.push(id);
        }
        else if (this.notes.delete(id)) removed.push(id);
      }
      if (changed.length || removed.length) this.onChange({ reset: false, changed, removed });
    });
  }

  // A document that is renamed, trashed, restored or filed in a collection
  // changes what its notes show: they are re-read with it.
  async withChildren(ids) {
    let all = new Set(ids);
    for (let entry of this.notes.values()) if (entry.parentID != null && all.has(entry.parentID)) all.add(entry.id);
    for (let start = 0; start < ids.length; start += 500) {
      let rows = await Zotero.DB.queryAsync(
        `SELECT itemID AS id FROM itemNotes WHERE parentItemID IN (${ids.slice(start, start + 500).join(",")})`, [], { noCache: true });
      for (let row of rows || []) all.add(row.id);
    }
    return [...all];
  }

  // Loads and refreshes run one at a time, in the order they were requested.
  enqueue(task) {
    let run = this.queue.then(() => (this.dead ? undefined : task()));
    this.queue = run.catch(error => Zotero.logError(error));
    return run;
  }

  notify(event, type, ids) {
    if (this.dead) return;
    if (type === "collection-item") {
      // "collectionID-itemID": the item entered or left a collection.
      if (event !== "add" && event !== "remove") return;
      ids = ids.map(id => Number(String(id).split("-")[1]));
    }
    else if (type !== "item" || !["add", "modify", "trash", "delete", "refresh"].includes(event)) return;
    for (let id of ids) this.pending.add(id);
    if (this.flushing) return;
    // Zotero reports a save as several events; coalesce them into one read.
    this.flushing = true;
    Promise.resolve().then(() => {
      this.flushing = false;
      if (this.dead) return;
      let batch = [...this.pending];
      this.pending.clear();
      this.refresh(batch).catch(() => {}); // enqueue() has logged the failure
    });
  }
};
