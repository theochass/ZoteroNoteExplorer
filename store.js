/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* In-memory copy of one library's standalone notes, kept current through Zotero's notifier. */
var NoteStore = class NoteStore {
  constructor(libraryID, onChange) {
    this.libraryID = libraryID;
    this.onChange = onChange;
    this.notes = new Map();
    this.loaded = false;
    this.dead = false;
    this.pending = new Set();
    this.queue = Promise.resolve();
    this.observerID = Zotero.Notifier.registerObserver(this, ["item"], "noteExplorer");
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

  // Standalone notes only: child notes and attachment notes have a parent,
  // and notes in the trash are left out.
  async read(ids = null) {
    let scope = "I.libraryID = ? AND I.itemTypeID = ? AND N.parentItemID IS NULL"
      + " AND I.itemID NOT IN (SELECT itemID FROM deletedItems)";
    if (ids) scope += ` AND I.itemID IN (${ids.join(",")})`;
    let params = [this.libraryID, Zotero.ItemTypes.getID("note")];
    let rows = await Zotero.DB.queryAsync(
      "SELECT I.itemID AS id, I.key AS key, I.dateAdded AS added, I.dateModified AS modified, N.note AS note"
        + ` FROM items I JOIN itemNotes N ON N.itemID = I.itemID WHERE ${scope}`, params);
    let tagRows = await Zotero.DB.queryAsync(
      "SELECT IT.itemID AS id, T.name AS name FROM itemTags IT JOIN tags T ON T.tagID = IT.tagID"
        + ` WHERE IT.itemID IN (SELECT I.itemID FROM items I JOIN itemNotes N ON N.itemID = I.itemID WHERE ${scope})`,
      params);
    let tags = new Map();
    for (let row of tagRows || []) {
      if (!tags.has(row.id)) tags.set(row.id, []);
      tags.get(row.id).push(row.name);
    }
    return (rows || []).map(row => NoteSearch.entry({
      id: row.id,
      key: row.key,
      note: row.note,
      added: NoteSearch.sqlToTime(row.added),
      modified: NoteSearch.sqlToTime(row.modified),
      tags: tags.get(row.id) || []
    }));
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

  // Re-read the given items: those that are still standalone notes of this
  // library are updated or added, the others are dropped.
  refresh(ids) {
    ids = [...new Set(ids.map(Number).filter(Number.isInteger))];
    if (!ids.length) return this.queue;
    return this.enqueue(async () => {
      if (!this.loaded) return;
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

  // Loads and refreshes run one at a time, in the order they were requested.
  enqueue(task) {
    let run = this.queue.then(() => (this.dead ? undefined : task()));
    this.queue = run.catch(error => Zotero.logError(error));
    return run;
  }

  notify(event, type, ids) {
    if (this.dead || type !== "item" || !["add", "modify", "trash", "delete", "refresh"].includes(event)) return;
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
