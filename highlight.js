/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Shows, in the note that is open, the words that were searched for and the
 * [[links]] to other notes. Nothing is written in the note: the marks are
 * painted over its text. */
var NoteHighlighter = class NoteHighlighter {
  static BLOCKS = "p,h1,h2,h3,h4,h5,h6,li,td,th,pre,blockquote,div";
  // A note longer than this is not searched: marking it would slow typing down.
  static LIMIT = { text: 600000, ranges: 2000 };
  static CSS = "::highlight(znx-match){background-color:rgba(255,212,0,.45);color:inherit}"
    + "::highlight(znx-link){color:#2e6fd9;text-decoration:underline}"
    + "@media (prefers-color-scheme:dark){::highlight(znx-match){background-color:rgba(255,212,0,.32)}"
    + "::highlight(znx-link){color:#7fb0ff}}";

  constructor(explorer) {
    this.explorer = explorer;
    this.window = explorer.window;
    this.doc = null;
    this.timer = null;
    this.tries = 0;
    this.scroll = false;
    this.onClick = event => this.click(event);
  }

  get frame() {
    return this.explorer.editor?.querySelector?.("#editor-view") || null;
  }

  // The note shown changed: mark it once the editor has drawn it, and bring
  // the first match into view.
  noteChanged() {
    this.scroll = true;
    this.tries = 0;
    this.schedule(60);
  }

  schedule(delay = 150) {
    if (this.timer) this.window.clearTimeout(this.timer);
    this.timer = this.window.setTimeout(() => {
      this.timer = null;
      try { this.apply(); }
      catch (error) { Zotero.logError(error); }
    }, delay);
  }

  // Follow the editor's document: it is made anew when the frame reloads.
  attach(doc) {
    if (doc === this.doc) return;
    this.detach();
    this.doc = doc;
    let view = doc.defaultView;
    this.observer = new this.window.MutationObserver(() => this.schedule(200));
    this.observer.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
    doc.addEventListener("click", this.onClick, true);
    try {
      let utils = view.windowUtils;
      this.sheet = "data:text/css;charset=utf-8," + encodeURIComponent(NoteHighlighter.CSS);
      utils.loadSheetUsingURIString(this.sheet, utils.AUTHOR_SHEET);
    }
    catch (error) {
      this.sheet = null;
      Zotero.logError(error);
    }
  }

  detach() {
    if (!this.doc) return;
    let doc = this.doc;
    this.doc = null;
    try {
      this.observer?.disconnect();
      doc.removeEventListener("click", this.onClick, true);
      this.paint(doc.defaultView, [], []);
      if (this.sheet) {
        let utils = doc.defaultView.windowUtils;
        utils.removeSheetUsingURIString(this.sheet, utils.AUTHOR_SHEET);
      }
    }
    catch {
      // The frame is gone, and its marks with it.
    }
    this.observer = null;
  }

  destroy() {
    if (this.timer) this.window.clearTimeout(this.timer);
    this.timer = null;
    this.detach();
  }

  // The text of the note as blocks: each one its text nodes and their lengths.
  blocks(root) {
    let doc = root.ownerDocument, blocks = [], last = null, size = 0;
    let walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let length = node.data.length;
      if (!length) continue;
      size += length;
      if (size > NoteHighlighter.LIMIT.text) return [];
      let parent = node.parentElement?.closest(NoteHighlighter.BLOCKS) || root;
      if (!last || last.parent !== parent) blocks.push(last = { parent, nodes: [], lengths: [], text: "" });
      last.nodes.push(node);
      last.lengths.push(length);
      last.text += node.data;
    }
    return blocks;
  }

  apply() {
    let explorer = this.explorer;
    if (!explorer.tab) return;
    let doc = this.frame?.contentDocument, root = doc?.querySelector(".ProseMirror");
    if (!root) {
      // The editor is still starting.
      if (explorer.selectedID != null && this.tries++ < 40) this.schedule(150);
      return;
    }
    this.attach(doc);
    let view = doc.defaultView, query = explorer.shown;
    let shown = explorer.root.getAttribute("data-note") === "shown";
    let terms = shown && explorer.highlight && query?.terms.length ? query.terms : [];
    let matches = [], links = [];
    let range = (block, [[from, start], [to, end]]) => {
      let made = doc.createRange();
      made.setStart(block.nodes[from], start);
      made.setEnd(block.nodes[to], end);
      return made;
    };
    for (let block of shown ? this.blocks(root) : []) {
      if (matches.length + links.length > NoteHighlighter.LIMIT.ranges) break;
      if (terms.length) {
        let found = NoteSearch.ranges(NoteSearch.foldMap(block.text), terms, 0, Infinity, !!query.fuzzy);
        for (let span of NoteSearch.spans(block.lengths, found)) matches.push(range(block, span));
      }
      if (block.text.includes("[[")) {
        let found = NoteSearch.links(block.text).map(([start, end]) => [start, end]);
        for (let span of NoteSearch.spans(block.lengths, found)) links.push(range(block, span));
      }
    }
    this.paint(view, matches, links);
    if (this.scroll && shown) {
      this.scroll = false;
      if (matches.length) this.reveal(view, matches[0]);
    }
  }

  // Painted with CSS highlights where the editor's engine has them, and as
  // "find" selections otherwise; links are only shown with the former.
  paint(view, matches, links) {
    let registry = view.CSS?.highlights;
    if (registry && view.Highlight) {
      for (let [name, ranges] of [["znx-match", matches], ["znx-link", links]]) {
        if (ranges.length) registry.set(name, new view.Highlight(...ranges));
        else registry.delete(name);
      }
      return;
    }
    let controller = view.docShell.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsISelectionDisplay)
      .QueryInterface(Ci.nsISelectionController);
    let selection = controller.getSelection(Ci.nsISelectionController.SELECTION_FIND);
    selection.removeAllRanges();
    for (let range of matches) selection.addRange(range);
  }

  reveal(view, range) {
    let rect = range.getBoundingClientRect();
    if (rect.top >= 0 && rect.bottom <= view.innerHeight) return;
    range.startContainer.parentElement?.scrollIntoView({ block: "center" });
  }

  // Cmd/Ctrl-click on a [[link]] follows it.
  click(event) {
    let accel = Zotero.isMac ? event.metaKey : event.ctrlKey;
    if (!accel || event.button !== 0 || !this.doc) return;
    let title = this.linkAt(event.clientX, event.clientY);
    if (!title) return;
    event.preventDefault();
    event.stopPropagation();
    this.explorer.followLink(title);
  }

  linkAt(x, y) {
    let doc = this.doc, root = doc.querySelector(".ProseMirror");
    let caret = doc.caretPositionFromPoint?.(x, y);
    if (!root || !caret || caret.offsetNode?.nodeType !== 3 || !root.contains(caret.offsetNode)) return null;
    for (let block of this.blocks(root)) {
      let index = block.nodes.indexOf(caret.offsetNode);
      if (index < 0) continue;
      let offset = caret.offset;
      for (let before = 0; before < index; before++) offset += block.lengths[before];
      return NoteSearch.linkAt(block.text, offset);
    }
    return null;
  }
};
