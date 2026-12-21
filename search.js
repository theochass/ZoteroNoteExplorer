/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Pure text and search helpers, shared with the dependency-free tests. */
var NoteSearch = (() => {
  const MARKS = /\p{M}+/gu;
  const NON_ASCII = /[^\x00-\x7f]/;

  // Characters whose search form is not their compatibility decomposition.
  // Typographic quotes, dashes and spaces fold to what a keyboard types, so
  // that "l'insupportable" finds "l’insupportable".
  const SPECIAL = new Map(Object.entries({
    "œ": "oe", "Œ": "oe", "æ": "ae", "Æ": "ae", "ß": "ss", "ẞ": "ss",
    "ø": "o", "Ø": "o", "ł": "l", "Ł": "l", "đ": "d", "Đ": "d", "ð": "d", "Ð": "d", "þ": "th", "Þ": "th",
    "’": "'", "‘": "'", "ʼ": "'", "‛": "'", "′": "'", "´": "'",
    "“": "\"", "”": "\"", "„": "\"", "‟": "\"", "«": "\"", "»": "\"", "″": "\"",
    "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "―": "-", "−": "-",
    "\u00a0": " ", "\u2007": " ", "\u2009": " ", "\u200a": " ", "\u202f": " ", "\u3000": " ",
    // The final sigma is the same letter: ΟΔΟΣ is οδος.
    "ς": "σ"
  }));
  // Every character that stands for a quotation mark in the search field.
  const QUOTES = "\"" + [...SPECIAL].filter(([, to]) => to === "\"").map(([from]) => from).join("");
  // One piece of the search text: an operator at the start of a word (- leaves
  // out, # asks for a tag, -# leaves a tag out), then a word or a "quoted phrase".
  const TOKEN = new RegExp(`(?:(?<![^\\s])(-#|-|#))?(?:[${QUOTES}]([^${QUOTES}]*)[${QUOTES}]?|([^\\s${QUOTES}]+))`, "gu");
  const ENTITY = /&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g;
  // A tag, whose quoted attribute values may contain ">".
  const TAG = /<[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/g;
  // Tags that start or end a line of text, and those that only part two words.
  const BREAKS = new Set(("br hr p div h1 h2 h3 h4 h5 h6 li ul ol blockquote pre tr table dt dd section article figure "
    + "figcaption").split(" "));
  const CELLS = new Set(["td", "th"]);

  function tagName(tag) {
    let start = tag.charCodeAt(1) === 47 ? 2 : 1, end = start;
    for (; end < tag.length; end++) {
      let code = tag.charCodeAt(end) | 32;
      if (!((code >= 97 && code <= 122) || (code >= 48 && code <= 57))) break;
    }
    return tag.slice(start, end).toLowerCase();
  }
  const foldCache = new Map();

  function foldChar(ch) {
    let folded = foldCache.get(ch);
    if (folded !== undefined) return folded;
    folded = SPECIAL.get(ch);
    if (folded === undefined) {
      folded = ch.normalize("NFKD").replace(MARKS, "").toLowerCase().normalize("NFKD").replace(MARKS, "");
    }
    if (foldCache.size < 20000) foldCache.set(ch, folded);
    return folded;
  }

  // Width in UTF-16 units of the character starting at index.
  function charSize(text, index) {
    let code = text.charCodeAt(index);
    if (code < 0xd800 || code > 0xdbff || index + 1 >= text.length) return 1;
    let next = text.charCodeAt(index + 1);
    return next >= 0xdc00 && next <= 0xdfff ? 2 : 1;
  }

  const LATIN1 = ("nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn "
    + "sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc "
    + "Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute "
    + "Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml "
    + "aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde "
    + "ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml").split(" ");
  const ENTITIES = new Map(LATIN1.map((name, index) => [name, 160 + index]));
  for (let [name, code] of Object.entries({
    amp: 38, lt: 60, gt: 62, quot: 34, apos: 39, OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376,
    circ: 710, tilde: 732, ensp: 8194, emsp: 8195, thinsp: 8201, zwnj: 8204, zwj: 8205, ndash: 8211, mdash: 8212,
    lsquo: 8216, rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221, bdquo: 8222, dagger: 8224, Dagger: 8225,
    bull: 8226, hellip: 8230, permil: 8240, prime: 8242, Prime: 8243, lsaquo: 8249, rsaquo: 8250, euro: 8364,
    trade: 8482, larr: 8592, uarr: 8593, rarr: 8594, darr: 8595, harr: 8596, minus: 8722, infin: 8734,
    asymp: 8776, ne: 8800, le: 8804, ge: 8805
  })) ENTITIES.set(name, code);

  function decodeEntity(match, body) {
    let code;
    if (body[0] === "#") {
      code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    }
    else code = ENTITIES.get(body);
    if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return match;
    return String.fromCodePoint(code);
  }

  function mergeRanges(ranges) {
    ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let merged = [];
    for (let [start, end] of ranges) {
      if (end <= start) continue;
      let last = merged[merged.length - 1];
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  }

  // First index of map whose value is >= target (map is non-decreasing).
  function lowerBound(map, target) {
    let low = 0, high = map.length;
    while (low < high) {
      let middle = (low + high) >> 1;
      if (map[middle] < target) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  // Index in text of the character that produced unit `target` of fold(text).
  // Walks the text instead of keeping a map of it, which for a long note
  // would cost several times the note's own size.
  function unfoldIndex(text, target) {
    let folded = 0;
    for (let index = 0; index < text.length;) {
      let size = 1, length = 1;
      if (text.charCodeAt(index) >= 128) {
        size = charSize(text, index);
        length = foldChar(size === 1 ? text[index] : text.substr(index, size)).length;
      }
      if (folded + length > target) return index;
      folded += length;
      index += size;
    }
    return text.length;
  }

  // A cut at index would split a surrogate pair: move it after the pair.
  function boundary(text, index) {
    if (index <= 0 || index >= text.length) return Math.max(0, Math.min(text.length, index));
    let code = text.charCodeAt(index), before = text.charCodeAt(index - 1);
    return code >= 0xdc00 && code <= 0xdfff && before >= 0xd800 && before <= 0xdbff ? index + 1 : index;
  }

  return {
    // Search form of a text: lower case, no diacritics, keyboard punctuation.
    fold(text) {
      text = String(text ?? "");
      if (!NON_ASCII.test(text)) return text.toLowerCase();
      let out = "", run = 0;
      for (let index = 0; index < text.length; index++) {
        if (text.charCodeAt(index) < 128) continue;
        if (index > run) out += text.slice(run, index).toLowerCase();
        let size = charSize(text, index);
        out += foldChar(size === 1 ? text[index] : text.substr(index, size));
        index += size - 1;
        run = index + 1;
      }
      return run < text.length ? out + text.slice(run).toLowerCase() : out;
    },

    // The same search form, plus for every folded unit the index of the source
    // character it came from; map[folded.length] is text.length. Folding can
    // change lengths ("œ" becomes "oe", combining accents vanish), and this is
    // what turns a match in the folded text back into a range to highlight.
    foldMap(text) {
      text = String(text ?? "");
      let folded = "", map = [];
      for (let index = 0; index < text.length;) {
        let code = text.charCodeAt(index), size = 1, piece;
        if (code < 128) piece = text[index].toLowerCase();
        else {
          size = charSize(text, index);
          piece = foldChar(size === 1 ? text[index] : text.substr(index, size));
        }
        for (let unit = 0; unit < piece.length; unit++) map.push(index);
        folded += piece;
        index += size;
      }
      map.push(text.length);
      return { folded, map };
    },

    // Character references (&amp;, &#233;) turned into the characters they stand for.
    decode(text) {
      return String(text ?? "").replace(ENTITY, decodeEntity);
    },

    // A text cut to a length for display, never through the middle of a character.
    clip(text, max) {
      return text.length > max ? text.slice(0, boundary(text, max)) + "…" : text;
    },

    // Plain text of a note: one line per block, single spaces, no markup.
    htmlToText(html) {
      if (!html) return "";
      return String(html)
        .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
        .replace(/<!--[\s\S]*?-->/g, " ")
        // A block starts a line as well as ending one: the text of a list
        // item is not glued to the list nested under it.
        .replace(TAG, tag => {
          let name = tagName(tag);
          return BREAKS.has(name) ? "\n" : CELLS.has(name) ? " " : "";
        })
        // What is left of a tag that a stray quotation mark kept from matching.
        .replace(/<[^>]*>/g, "")
        .replace(ENTITY, decodeEntity)
        .replace(/[^\S\n]+/g, " ")
        .split("\n").map(line => line.trim()).filter(Boolean).join("\n");
    },

    // Prefix comparison ignores quotation marks and leading punctuation, so
    // that typing mamie reaches « Mamie Fanta ».
    prefixKey(folded) {
      return folded.replace(/"/g, "").replace(/\s+/g, " ").trim().replace(/^[^\p{L}\p{N}]+/u, "");
    },

    // "2026-12-18 21:04:11" (UTC, as Zotero stores it) to epoch milliseconds.
    sqlToTime(value) {
      let match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/.exec(String(value ?? ""));
      if (!match) return 0;
      return Date.UTC(+match[1], +match[2] - 1, +match[3], +(match[4] || 0), +(match[5] || 0), +(match[6] || 0));
    },

    // One searchable note. The title is its first line, as in Zotero.
    entry({ id, key = "", note = "", added = 0, modified = 0, tags = [] }) {
      let text = this.htmlToText(note);
      let newline = text.indexOf("\n");
      let title = newline < 0 ? text : text.slice(0, newline);
      let body = newline < 0 ? "" : text.slice(newline + 1);
      let titleFolded = this.fold(title), bodyFolded = this.fold(body);
      return {
        id, key, title, body, tags, added, modified, titleFolded,
        titleKey: this.prefixKey(titleFolded),
        tagKeys: tags.map(tag => this.fold(tag)),
        // Title, text and tags in search form; the text is haystack[bodyAt, bodyEnd).
        haystack: titleFolded + "\n" + bodyFolded + (tags.length ? "\n" + this.fold(tags.join("\n")) : ""),
        bodyAt: titleFolded.length + 1,
        bodyEnd: titleFolded.length + 1 + bodyFolded.length
      };
    },

    // Words are ANDed; "quoted words" must appear together. A word that begins
    // with - must be absent, #word asks for a tag that contains it, and -#word
    // for no such tag. A quoted phrase is always taken literally.
    parseQuery(raw) {
      let text = String(raw ?? "").normalize("NFC");
      let terms = [], excluded = [], tags = [], excludedTags = [];
      let lists = { "": terms, "-": excluded, "#": tags, "-#": excludedTags };
      let plain = "", at = 0;
      for (let match of text.matchAll(TOKEN)) {
        let operator = match[1] || "";
        let value = this.fold(match[2] ?? match[3]).replace(/\s+/g, " ").trim();
        // "-#" is the beginning of a tag being typed, not a word to leave out.
        if (operator === "-" && value === "#") value = "";
        if (operator) {
          plain += text.slice(at, match.index) + " ";
          at = match.index + match[0].length;
        }
        if (value && !lists[operator].includes(value)) lists[operator].push(value);
      }
      // What a note created from this text is called: the text without its filters.
      let title = (at ? plain + text.slice(at) : text).replace(/\s+/g, " ").trim();
      // Longest first: the rarest term rejects a note soonest.
      terms.sort((a, b) => b.length - a.length);
      return {
        terms, excluded, tags, excludedTags, title,
        key: this.prefixKey(this.fold(title).replace(/\s+/g, " ").trim()),
        active: !!(terms.length || excluded.length || tags.length || excludedTags.length)
      };
    },

    // -1: no match. 0: the title is the query. 1: the title starts with it.
    // 2: every term is in the title. 3: found in the text or tags.
    tier(entry, query) {
      if (!query.active) return 0;
      for (let term of query.terms) if (!entry.haystack.includes(term)) return -1;
      for (let term of query.excluded) if (entry.haystack.includes(term)) return -1;
      for (let tag of query.tags) if (!entry.tagKeys.some(name => name.includes(tag))) return -1;
      for (let tag of query.excludedTags) if (entry.tagKeys.some(name => name.includes(tag))) return -1;
      if (!query.terms.length) return 3;
      if (query.key && entry.titleKey.startsWith(query.key)) return entry.titleKey === query.key ? 0 : 1;
      return query.terms.every(term => entry.titleFolded.includes(term)) ? 2 : 3;
    },

    // The order of the list: by title, or most recent first. pinned is the set
    // of the keys of the notes that stay at the top whatever the order.
    comparator(sort = "modified", collator = null, pinned = null) {
      let compare = collator ? (a, b) => collator.compare(a, b) : (a, b) => (a < b ? -1 : a > b ? 1 : 0);
      // By title, quotation marks and leading punctuation do not count:
      // « Tout est note » is filed under T.
      let order = sort === "title"
        ? (a, b) => compare(a.titleKey, b.titleKey) || compare(a.titleFolded, b.titleFolded) || b.modified - a.modified
        : sort === "added"
          ? (a, b) => b.added - a.added
          : (a, b) => b.modified - a.modified;
      let ranked = pinned ? (a, b) => pinned.has(b.key) - pinned.has(a.key) || order(a, b) : order;
      return (a, b) => ranked(a, b) || a.id - b.id;
    },

    // A sorted list brought up to date without sorting it again: the entries
    // with these ids leave, then the given entries take their places.
    reorder(ordered, entries, ids, compare) {
      let drop = new Set(ids);
      let next = drop.size ? ordered.filter(entry => !drop.has(entry.id)) : ordered.slice();
      if (entries.length > 64) return next.concat(entries).sort(compare);
      for (let entry of entries) {
        let low = 0, high = next.length;
        while (low < high) {
          let middle = (low + high) >> 1;
          if (compare(next[middle], entry) < 0) low = middle + 1;
          else high = middle;
        }
        next.splice(low, 0, entry);
      }
      return next;
    },

    // Matching notes, best title matches first, then in the chosen order.
    // keepID keeps one note listed even if it stopped matching, so a note does
    // not vanish from the list while it is being edited. sorted: the entries
    // already come in the chosen order, which saves sorting at every keystroke.
    search(entries, query, { sort = "modified", keepID = null, collator = null, sorted = false, pinned = null } = {}) {
      if (!sorted) entries = Array.from(entries).sort(this.comparator(sort, collator, pinned));
      if (!query.active) return { items: Array.isArray(entries) ? entries : Array.from(entries), best: null };
      let tiers = [[], [], [], []];
      for (let entry of entries) {
        let tier = this.tier(entry, query);
        if (tier < 0 && entry.id === keepID) tier = 3;
        if (tier >= 0) tiers[tier].push(entry);
      }
      let best = query.key ? (tiers[0][0] || tiers[1][0])?.id ?? null : null;
      return { items: tiers[0].concat(tiers[1], tiers[2], tiers[3]), best };
    },

    // Ranges [start, end) of text that match a term, between two offsets.
    ranges(mapped, terms, from = 0, to = Infinity) {
      let { folded, map } = mapped;
      let ranges = [];
      let first = lowerBound(map, from);
      for (let term of terms) {
        if (!term) continue;
        for (let at = folded.indexOf(term, first); at >= 0; at = folded.indexOf(term, at + 1)) {
          let start = map[at];
          if (start >= to) break;
          let last = at + term.length, end = map[last];
          // The match stops inside a character that folds to several, as "co"
          // does in "cœur": the whole character is part of it.
          if (end === map[last - 1]) {
            while (map[last] === end) last++;
            end = map[last];
          }
          ranges.push([Math.max(start, from), Math.min(end, to)]);
        }
      }
      return mergeRanges(ranges);
    },

    // Title text with the ranges to highlight.
    title(entry, query) {
      if (!query.terms.length || !entry.title) return { text: entry.title, ranges: [] };
      return { text: entry.title, ranges: this.ranges(this.foldMap(entry.title), query.terms) };
    },

    // A line of the note's text for the list: its beginning, or when searching
    // the passage around the first match, with the ranges to highlight.
    excerpt(entry, query, length = 180) {
      let body = entry.body;
      if (!body) return { text: "", ranges: [] };
      let flat = text => text.replace(/\n/g, " ");
      if (!query.terms.length) return { text: flat(body.slice(0, boundary(body, length))), ranges: [] };
      // The first match, found in the search form of the text.
      let first = -1, longest = 0;
      for (let term of query.terms) {
        longest = Math.max(longest, term.length);
        let at = entry.haystack.indexOf(term, entry.bodyAt);
        if (at >= 0 && at + term.length <= entry.bodyEnd && (first < 0 || at < first)) first = at;
      }
      let start = 0;
      if (first >= 0) {
        let match = unfoldIndex(body, first - entry.bodyAt);
        if (match > 40) {
          start = match - 32;
          // Begin on a word, without stepping past the match itself.
          let space = body.slice(start, match).search(/\s/);
          start = boundary(body, space >= 0 ? start + space + 1 : start);
        }
      }
      let end = boundary(body, Math.min(body.length, start + length));
      let prefix = start > 0 ? "… " : "";
      // Only the passage is mapped back to its source characters, with enough
      // of what follows to see a match that the cut interrupts.
      let passage = this.foldMap(body.slice(start, Math.min(body.length, end + longest * 4 + 8)));
      let ranges = this.ranges(passage, query.terms, 0, end - start)
        .map(([from, to]) => [from + prefix.length, to + prefix.length]);
      return { text: prefix + flat(body.slice(start, end)), ranges };
    }
  };
})();
