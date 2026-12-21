const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "search.js"), "utf8"), context);
const S = context.NoteSearch;
const plain = value => JSON.parse(JSON.stringify(value));

function note(id, html, extra = {}) {
  return S.entry({ id, note: html, ...extra });
}

test("folding lowers case, strips accents and normalises typography", () => {
  assert.equal(S.fold("Écrire À LA MAIN"), "ecrire a la main");
  assert.equal(S.fold("L’Œuvre et son cœur"), "l'oeuvre et son coeur");
  assert.equal(S.fold("« Tout » – “est” — note…"), "\" tout \" - \"est\" - note...");
  assert.equal(S.fold("espace\u00a0insécable\u202ffine"), "espace insecable fine");
  assert.equal(S.fold("Straße ﬁn Ångström"), "strasse fin angstrom");
  assert.equal(S.fold("plain ASCII Text"), "plain ascii text");
  assert.equal(S.fold(""), "");
  assert.equal(S.fold(null), "");
});

test("composed and decomposed accents fold alike", () => {
  assert.equal(S.fold("e\u0301te\u0301"), S.fold("été"));
  assert.equal(S.fold("e\u0301te\u0301"), "ete");
});

test("foldMap yields the same text as fold and maps every unit to its source", () => {
  let samples = [
    "", "abc", "L’œuvre d’Ève — naïveté", "e\u0301te\u0301 décomposé", "emoji 😀 après", "\ud83d seul", "ǅ İstanbul ẞ",
    "½ № ﬃ …", "日本語 テキスト"
  ];
  let alphabet = "aé œ’\u0301😀Zß…—\n«»ﬁ";
  let seed = 7;
  for (let round = 0; round < 200; round++) {
    let text = "";
    for (let index = 0; index < 1 + (round % 40); index++) {
      seed = (seed * 48271) % 2147483647;
      text += Array.from(alphabet)[seed % Array.from(alphabet).length];
    }
    samples.push(text);
  }
  for (let text of samples) {
    let { folded, map } = S.foldMap(text);
    assert.equal(folded, S.fold(text), JSON.stringify(text));
    assert.equal(map.length, folded.length + 1);
    assert.equal(map[folded.length], text.length);
    for (let index = 1; index < map.length; index++) assert.ok(map[index] >= map[index - 1]);
  }
});

test("note markup becomes one line per block", () => {
  let html = '<div data-schema-version="9"><h1>Titre <em>riche</em></h1>\n<p>Premier&nbsp;paragraphe,<br>suite.</p>'
    + "<ul><li>un</li><li>deux</li></ul><blockquote><p>cité</p></blockquote><table><tr><td>a</td><td>b</td></tr></table></div>";
  assert.equal(S.htmlToText(html), "Titre riche\nPremier paragraphe,\nsuite.\nun\ndeux\ncité\na b");
  assert.equal(S.htmlToText(""), "");
  assert.equal(S.htmlToText(null), "");
  assert.equal(S.htmlToText("<p>a</p><style>p { color: red }</style><script>alert(1)</script><!-- note --><p>b</p>"), "a\nb");
});

test("entities are decoded after the markup is removed", () => {
  assert.equal(S.htmlToText("<p>&eacute;t&eacute; &Agrave; &yuml; &oelig;uvre &laquo;&nbsp;x&nbsp;&raquo; &hellip; &euro;</p>"), "été À ÿ œuvre « x » … €");
  assert.equal(S.htmlToText("<p>&#233;&#xe9;&#x1F600;</p>"), "éé😀");
  assert.equal(S.htmlToText("<p>&lt;b&gt;pas du gras&lt;/b&gt; &amp; &quot;x&quot;</p>"), "<b>pas du gras</b> & \"x\"");
  assert.equal(S.htmlToText("<p>&inconnue; &#0; &#xD800; AT&T;</p>"), "&inconnue; &#0; &#xD800; AT&T;");
});

test("an entry splits the title from the text and indexes tags", () => {
  let entry = note(1, "<h1>L’œuvre</h1><p>Premier.</p><p>Second.</p>", { tags: ["Écriture"], modified: 5 });
  assert.equal(entry.title, "L’œuvre");
  assert.equal(entry.body, "Premier.\nSecond.");
  assert.equal(entry.titleFolded, "l'oeuvre");
  assert.equal(entry.haystack, "l'oeuvre\npremier.\nsecond.\necriture");
  let empty = note(2, "");
  assert.equal(empty.title, "");
  assert.equal(empty.body, "");
  assert.equal(note(3, "<p>Sans titre distinct</p>").body, "");
});

test("a query is words to find together, with quoted phrases", () => {
  let words = plain(S.parseQuery("  Cité  BARBARES "));
  assert.deepEqual([words.terms, words.key, words.title, words.active], [["barbares", "cite"], "cite barbares", "Cité BARBARES", true]);
  assert.deepEqual(plain(S.parseQuery('"la grande ville" paris')).terms, ["la grande ville", "paris"]);
  assert.deepEqual(plain(S.parseQuery("«la cité» “et” „les„")).terms, ["la cite", "les", "et"]);
  assert.deepEqual(plain(S.parseQuery('"non fermée')).terms, ["non fermee"]);
  assert.deepEqual(plain(S.parseQuery("mot mot MOT")).terms, ["mot"]);
  for (let nothing of ["", ' "" ', "   "]) {
    let query = plain(S.parseQuery(nothing));
    assert.deepEqual([query.terms, query.key, query.active], [[], "", false]);
  }
  assert.equal(S.parseQuery("« Mamie").key, "mamie");
});

test("tiers rank title matches above text matches", () => {
  let entry = note(1, "<h1>« Mamie Fanta » et la ville</h1><p>Djibouti, les militaires.</p>", { tags: ["terrain"] });
  let tier = text => S.tier(entry, S.parseQuery(text));
  assert.equal(tier(""), 0);
  assert.equal(tier("mamie fanta et la ville"), 0);
  assert.equal(tier("Mamie"), 1);
  assert.equal(tier("mamie fan"), 1);
  assert.equal(tier("ville fanta"), 2);
  assert.equal(tier("djibouti"), 3);
  assert.equal(tier("fanta militaires"), 3);
  assert.equal(tier("terrain"), 3);
  assert.equal(tier("fanta absent"), -1);
  assert.equal(tier('"fanta mamie"'), -1);
});

test("search filters, ranks, sorts and proposes the note to select", () => {
  let entries = [
    note(1, "<h1>Zèbre</h1><p>la marée</p>", { modified: 10, added: 3 }),
    note(2, "<h1>Marée haute</h1><p>rien</p>", { modified: 20, added: 2 }),
    note(3, "<h1>Alpha</h1><p>rien</p>", { modified: 30, added: 1 }),
    note(4, "<h1>Grande marée</h1><p>rien</p>", { modified: 40, added: 4 })
  ];
  let ids = (query, options) => plain(S.search(entries, S.parseQuery(query), options).items.map(entry => entry.id));
  assert.deepEqual(ids(""), [4, 3, 2, 1]);
  assert.deepEqual(ids("", { sort: "added" }), [4, 1, 2, 3]);
  assert.deepEqual(ids("", { sort: "title" }), [3, 4, 2, 1]);
  // Title prefix, then title, then text; date within each group.
  assert.deepEqual(ids("maree"), [2, 4, 1]);
  assert.equal(S.search(entries, S.parseQuery("maree")).best, 2);
  assert.equal(S.search(entries, S.parseQuery("rien")).best, null);
  assert.equal(S.search(entries, S.parseQuery("")).best, null);
  assert.deepEqual(ids("introuvable"), []);
  // A pinned note stays listed although it no longer matches.
  assert.deepEqual(ids("maree", { keepID: 3 }), [2, 4, 3, 1]);
  assert.deepEqual(ids("introuvable", { keepID: 3 }), [3]);
  assert.equal(S.search(entries, S.parseQuery("introuvable"), { keepID: 3 }).best, null);
});

test("an exact title wins over longer titles with the same beginning", () => {
  let entries = [
    note(1, "<h1>Index et fichiers</h1>", { modified: 50 }),
    note(2, "<h1>Index</h1>", { modified: 10 })
  ];
  let result = S.search(entries, S.parseQuery("index"));
  assert.deepEqual(plain(result.items.map(entry => entry.id)), [2, 1]);
  assert.equal(result.best, 2);
});

test("title highlights cover the source characters of a folded match", () => {
  let entry = note(1, "<h1>L’œuvre d’Ève</h1>");
  let marked = query => {
    let { text, ranges } = S.title(entry, S.parseQuery(query));
    return plain(ranges).map(([start, end]) => text.slice(start, end));
  };
  assert.deepEqual(marked("l'oe"), ["L’œ"]);
  assert.deepEqual(marked("oeuvre eve"), ["œuvre", "Ève"]);
  assert.deepEqual(marked("e"), ["œ", "e", "È", "e"]);
  assert.deepEqual(marked(""), []);
  let decomposed = note(2, "<h1>e\u0301te\u0301 indien</h1>");
  let { text, ranges } = S.title(decomposed, S.parseQuery("ete"));
  assert.deepEqual(plain(ranges), [[0, 5]]);
  assert.equal(text.slice(0, 5), "e\u0301te\u0301");
});

test("an excerpt is the beginning of the text, or the passage around the first match", () => {
  let filler = Array.from({ length: 40 }, (_, index) => `Jour ${index + 1}, mer calme.`).join(" ");
  let entry = note(1, `<h1>Carnet</h1><p>${filler}</p><p>Le phare d’Eckmühl enfin visible.</p>`);
  let idle = S.excerpt(entry, S.parseQuery(""), 60);
  assert.equal(idle.text, entry.body.slice(0, 60));
  assert.deepEqual(plain(idle.ranges), []);

  let found = S.excerpt(entry, S.parseQuery("eckmuhl phare"), 80);
  assert.ok(found.text.startsWith("… "));
  assert.ok(!found.text.includes("\n"));
  assert.ok(found.text.length <= 82);
  assert.deepEqual(plain(found.ranges).map(([start, end]) => found.text.slice(start, end)), ["phare", "Eckmühl"]);

  let early = S.excerpt(entry, S.parseQuery("jour"), 50);
  assert.ok(early.text.startsWith("Jour 1"));
  assert.equal(early.text.slice(...early.ranges[0]), "Jour");
  for (let [start, end] of early.ranges) assert.ok(start >= 0 && end <= early.text.length);

  // Found in the title only: the text is shown from its beginning.
  let titleOnly = S.excerpt(entry, S.parseQuery("carnet"), 40);
  assert.equal(titleOnly.text, entry.body.slice(0, 40));
  assert.deepEqual(plain(titleOnly.ranges), []);
  assert.deepEqual(plain(S.excerpt(note(2, "<h1>Seul</h1>"), S.parseQuery("seul"))), { text: "", ranges: [] });
});

test("overlapping and adjacent matches merge into one highlight", () => {
  let mapped = S.foldMap("anana banana");
  assert.deepEqual(plain(S.ranges(mapped, ["ana"])), [[0, 5], [7, 12]]);
  assert.deepEqual(plain(S.ranges(mapped, ["an", "na"])), [[0, 5], [7, 12]]);
  assert.deepEqual(plain(S.ranges(mapped, ["ana"], 6, 10)), [[7, 10]]);
  assert.deepEqual(plain(S.ranges(mapped, [""])), []);
});

test("database timestamps are read as UTC", () => {
  assert.equal(S.sqlToTime("2026-12-18 21:04:11"), Date.UTC(2026, 11, 18, 21, 4, 11));
  assert.equal(S.sqlToTime("2026-01-02"), Date.UTC(2026, 0, 2));
  assert.equal(S.sqlToTime(""), 0);
  assert.equal(S.sqlToTime(null), 0);
});

test("searching thousands of notes stays fast", () => {
  let words = "archive mémoire lecture carnet index fiche renvoi marge brouillon variante copie atlas marée phare".split(" ");
  let entries = [];
  for (let id = 1; id <= 5000; id++) {
    let text = Array.from({ length: 120 }, (_, index) => words[(id * 7 + index * 13) % words.length]).join(" ");
    entries.push(note(id, `<h1>Note ${id}</h1><p>${text}</p>`, { modified: id }));
  }
  let started = process.hrtime.bigint();
  for (let query of ["m", "me", "mem", "memoire phare", "introuvable", ""]) S.search(entries, S.parseQuery(query));
  let elapsed = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(elapsed < 1500, `six searches over 5,000 notes took ${elapsed.toFixed(0)} ms`);
});

test("a list kept in order gives the same results as sorting at every search", () => {
  let seed = 3;
  let random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let pick = list => list[Math.floor(random() * list.length)];
  let words = ["carnet", "Écrire", "œuvre", "liste", "Zotero", "index", "marée", "été", "Note 2", "note 10"];
  let make = id => note(id, `<h1>${pick(words)} ${pick(words)}</h1><p>${pick(words)}</p>`, {
    modified: Math.floor(random() * 50), added: Math.floor(random() * 50)
  });
  let ids = entries => plain(Array.from(entries, entry => entry.id));
  let collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
  for (let sort of ["modified", "added", "title"]) {
    let compare = S.comparator(sort, collator);
    let notes = new Map(Array.from({ length: 80 }, (_, index) => [index + 1, make(index + 1)]));
    let ordered = Array.from(notes.values()).sort(compare);
    let nextID = 81;
    for (let step = 0; step < 40; step++) {
      let changed = [], gone = [];
      for (let count = Math.floor(random() * 4); count > 0; count--) {
        let id = pick([...notes.keys()]);
        if (random() < 0.3 && notes.size > 10) { notes.delete(id); gone.push(id); }
        else { notes.set(id, make(id)); changed.push(id); }
      }
      if (random() < 0.5) { notes.set(nextID, make(nextID)); changed.push(nextID++); }
      changed = [...new Set(changed)].filter(id => notes.has(id));
      let before = ordered;
      ordered = S.reorder(ordered, changed.map(id => notes.get(id)), [...changed, ...gone], compare);
      assert.notEqual(ordered, before, "the previous list is left as it was");
      assert.deepEqual(ids(ordered), ids(Array.from(notes.values()).sort(compare)), `${sort}, step ${step}`);
      for (let text of ["", "e", "carnet", "note 1", "zz"]) {
        let query = S.parseQuery(text), keepID = pick([...notes.keys()]);
        let kept = S.search(ordered, query, { keepID, sorted: true });
        let fresh = S.search(notes.values(), query, { sort, collator, keepID });
        assert.deepEqual(ids(kept.items), ids(fresh.items), `${sort}, step ${step}, "${text}"`);
        assert.equal(kept.best, fresh.best);
      }
    }
    // Many changes at once are sorted in, not inserted one by one.
    let batch = Array.from({ length: 200 }, () => make(nextID++));
    for (let entry of batch) notes.set(entry.id, entry);
    ordered = S.reorder(ordered, batch, batch.map(entry => entry.id), compare);
    assert.deepEqual(ids(ordered), ids(Array.from(notes.values()).sort(compare)));
  }
  assert.deepEqual(plain(S.reorder([], [], [], S.comparator())), []);
});

test("an excerpt maps only the passage it shows, whatever the characters before it", () => {
  // Characters that change length when folded sit before the match.
  let lead = "Cœur d’œuvre, e\u0301te\u0301 a\u0300 Sète, 𝒳 et 😀, ﬁn de Straße. ".repeat(4);
  let entry = note(1, `<h1>Titre</h1><p>${lead}Le phare d’Eckmühl, enfin.</p>`);
  let found = S.excerpt(entry, S.parseQuery("eckmuhl"), 80);
  assert.deepEqual(plain(found.ranges).map(([start, end]) => found.text.slice(start, end)), ["Eckmühl"]);
  assert.ok(found.text.startsWith("… "));
  assert.equal("_bodyMap" in entry, false, "nothing is kept on the note");

  // Decomposed accents inside the match: the highlight covers the marks too.
  let marks = note(2, `<h1>Titre</h1><p>${"mot ".repeat(30)}re\u0301sume\u0301 final</p>`);
  let accent = S.excerpt(marks, S.parseQuery("resume"), 60);
  assert.deepEqual(plain(accent.ranges).map(([start, end]) => accent.text.slice(start, end)), ["re\u0301sume\u0301"]);

  // No lone half of a pair at either end of the passage.
  let lone = /^[\udc00-\udfff]|[\ud800-\udbff]$/;
  let pairs = note(3, `<h1>Titre</h1><p>${"😀".repeat(40)}cible${"😀".repeat(200)}</p>`);
  for (let length of [40, 41, 80, 81]) {
    let cut = S.excerpt(pairs, S.parseQuery("cible"), length);
    assert.equal(lone.test(cut.text.replace(/^… /, "")), false, `length ${length}`);
    assert.equal(cut.text.slice(...cut.ranges[0]), "cible");
    assert.equal(lone.test(S.excerpt(pairs, S.parseQuery(""), length).text), false);
  }

  // A match that the cut interrupts is highlighted as far as it shows.
  let edge = note(4, `<h1>Titre</h1><p>${"a ".repeat(10)}bibliothèque</p>`);
  let clipped = S.excerpt(edge, S.parseQuery("bibliotheque"), 25);
  assert.equal(clipped.text, "a a a a a a a a a a bibli");
  assert.deepEqual(plain(clipped.ranges), [[20, 25]]);

  // Found only in a tag, or only after the text: the text is shown from its beginning.
  let tagged = note(5, "<h1>Titre</h1><p>Un texte sans le mot.</p>", { tags: ["lecture"] });
  assert.deepEqual(plain(S.excerpt(tagged, S.parseQuery("lecture"), 40)), { text: "Un texte sans le mot.", ranges: [] });
  let boundary = note(6, "<h1>Titre</h1><p>fin du texte lec</p>", { tags: ["ture"] });
  assert.deepEqual(plain(S.excerpt(boundary, S.parseQuery("lec ture"), 40).ranges), [[13, 16]]);
});

test("the excerpt of a very long note costs neither time nor memory", () => {
  let paragraph = "<p>Vent d’ouest, mer calme, rien à signaler sur la route du large.</p>";
  let entry = note(1, `<h1>Journal</h1>${paragraph.repeat(60000)}<p>Enfin l’aiguille.</p>`);
  assert.ok(entry.body.length > 3e6);
  let query = S.parseQuery("aiguille");
  let started = process.hrtime.bigint();
  let found = S.excerpt(entry, query, 200);
  let elapsed = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(found.text.slice(...found.ranges[0]), "aiguille");
  assert.ok(elapsed < 250, `took ${elapsed.toFixed(0)} ms`);
  let own = Object.keys(entry).filter(name => Array.isArray(entry[name]) || (entry[name] && typeof entry[name] === "object"));
  assert.deepEqual(own, ["tags", "collections", "tagKeys"], "no map of the note is kept");
});

test("sorting by title ignores quotation marks and leading punctuation", () => {
  let collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
  let entries = ["Zotero", "« Tout est note »", "(brouillon) Marées", "Écrire", "“Atlas”", "Note 10", "Note 2", "…suite"]
    .map((title, index) => note(index + 1, `<h1>${title}</h1>`));
  let sorted = S.search(entries, S.parseQuery(""), { sort: "title", collator }).items.map(entry => entry.title);
  assert.deepEqual(plain(sorted), ["“Atlas”", "(brouillon) Marées", "Écrire", "Note 2", "Note 10", "…suite", "« Tout est note »", "Zotero"]);
});

test("a word after - must be absent, #word asks for a tag and -#word forbids one", () => {
  let query = plain(S.parseQuery("idée -brouillon #lect -#arch"));
  assert.deepEqual([query.terms, query.excluded, query.tags, query.excludedTags], [["idee"], ["brouillon"], ["lect"], ["arch"]]);
  assert.deepEqual([query.title, query.key, query.active], ["idée", "idee", true]);
  let phrases = plain(S.parseQuery('#"À lire" «carnet de bord» -"en cours"'));
  assert.deepEqual([phrases.terms, phrases.excluded, phrases.tags], [["carnet de bord"], ["en cours"], ["a lire"]]);
  assert.equal(phrases.title, "«carnet de bord»");
  let only = plain(S.parseQuery("#lecture"));
  assert.deepEqual([only.terms, only.tags, only.title, only.key, only.active], [[], ["lecture"], "", "", true]);
  assert.deepEqual(plain(S.parseQuery("a -b -b #c #c")).excluded, ["b"]);
  assert.equal(S.parseQuery("  a   -b  c ").title, "a c");
});

test("the filter signs only count at the start of a word, and in quotes they are text", () => {
  let parts = text => {
    let query = plain(S.parseQuery(text));
    return [query.terms, query.excluded, query.tags, query.excludedTags];
  };
  assert.deepEqual(parts("peut-être c#"), [["peut-etre", "c#"], [], [], []]);
  assert.deepEqual(parts("Paris - Lyon"), [["paris", "lyon", "-"], [], [], []]);
  assert.deepEqual(parts("# Mon titre"), [["titre", "mon", "#"], [], [], []]);
  assert.equal(S.parseQuery("# Mon titre").title, "# Mon titre");
  assert.deepEqual(parts('"#1 priorité" "-x"'), [["#1 priorite", "-x"], [], [], []]);
  // A typographic dash is punctuation, not the sign that leaves a word out.
  assert.deepEqual(parts("—suite"), [["-suite"], [], [], []]);
  // "-#" is a tag being typed: it filters nothing yet.
  assert.equal(S.parseQuery("-#").active, false);
  assert.deepEqual(parts("-#a"), [[], [], [], ["a"]]);
});

test("filters narrow the notes without changing how the rest is ranked", () => {
  let entries = [
    note(1, "<h1>Lecture de mars</h1><p>brouillon à reprendre</p>", { tags: ["Lecture", "À lire"], modified: 4 }),
    note(2, "<h1>Lecture d’avril</h1><p>au propre</p>", { tags: ["lecture"], modified: 3 }),
    note(3, "<h1>Archives</h1><p>lecture rapide</p>", { tags: ["Archive"], modified: 2 }),
    note(4, "<h1>Sans marqueur</h1><p>lecture</p>", { modified: 1 })
  ];
  let ids = (text, options) => plain(S.search(entries, S.parseQuery(text), options).items.map(entry => entry.id));
  assert.deepEqual(ids("lecture"), [1, 2, 3, 4]);
  assert.deepEqual(ids("lecture -brouillon"), [2, 3, 4]);
  assert.deepEqual(ids("#lect"), [1, 2]);
  assert.deepEqual(ids("#LECTURE"), [1, 2]);
  assert.deepEqual(ids("#lire"), [1]);
  assert.deepEqual(ids('#"a lire"'), [1]);
  assert.deepEqual(ids("-#lect"), [3, 4]);
  assert.deepEqual(ids("lecture -#arch -brouillon"), [2, 4]);
  assert.deepEqual(ids("-lecture"), []);
  assert.deepEqual(ids("#absent"), []);
  // Filters alone select no note; with words, the title that starts with them is proposed.
  assert.equal(S.search(entries, S.parseQuery("#lect")).best, null);
  assert.equal(S.search(entries, S.parseQuery("#lect lecture d’a")).best, 2);
  // The note being written stays listed whatever the filters say.
  assert.deepEqual(ids("#lect", { keepID: 4 }), [1, 2, 4]);
  // Words are not looked for in the tags' place, and tags still count as text.
  assert.deepEqual(ids("archive"), [3]);
});

test("pinned notes stay on top in every order, and within each rank when searching", () => {
  let entries = [
    note(1, "<h1>Alpha</h1><p>un</p>", { key: "A", modified: 1, added: 3 }),
    note(2, "<h1>Beta</h1><p>alpha en passant</p>", { key: "B", modified: 3, added: 1 }),
    note(3, "<h1>Alpha bis</h1><p>trois</p>", { key: "C", modified: 2, added: 2 })
  ];
  let ids = (text, sort, keys) => plain(S.search(entries, S.parseQuery(text), { sort, pinned: entry => keys.includes(entry.key) }).items.map(entry => entry.id));
  assert.deepEqual(ids("", "modified", []), [2, 3, 1]);
  assert.deepEqual(ids("", "modified", ["A"]), [1, 2, 3]);
  assert.deepEqual(ids("", "added", ["B"]), [2, 1, 3]);
  assert.deepEqual(ids("", "title", ["B"]), [2, 1, 3]);
  assert.deepEqual(ids("", "title", ["B", "C"]), [3, 2, 1]);
  // The exact title still comes first; a pin only orders notes of equal rank.
  assert.deepEqual(ids("alpha", "modified", ["C", "B"]), [1, 3, 2]);
  assert.deepEqual(ids("alpha", "title", ["B"]), [1, 3, 2]);
  // A list kept in order follows a pin through reorder().
  let pinned = new Set(), compare = S.comparator("modified", null, entry => pinned.has(entry.key));
  let ordered = [...entries].sort(compare);
  pinned.add("A");
  ordered = S.reorder(ordered, [entries[0]], [1], compare);
  assert.deepEqual(plain(ordered.map(entry => entry.id)), [1, 2, 3]);
});

test("a highlight takes whole the character inside which a match ends", () => {
  let marked = (title, text) => {
    let found = S.title(note(1, `<h1>${title}</h1>`), S.parseQuery(text));
    return plain(found.ranges.map(([start, end]) => found.text.slice(start, end)));
  };
  assert.deepEqual(marked("Cœur de pierre", "co"), ["Cœ"]);
  assert.deepEqual(marked("Cœur de pierre", "o"), ["œ"]);
  assert.deepEqual(marked("Straße", "stras"), ["Straß"]);
  assert.deepEqual(marked("La ﬁn", "f"), ["ﬁ"]);
  assert.deepEqual(marked("Cœur", "coeur"), ["Cœur"]);
});

test("the final sigma is the letter sigma", () => {
  assert.equal(S.fold("ΟΔΟΣ"), S.fold("οδος"));
  assert.ok(S.tier(note(1, "<h1>ΟΔΟΣ</h1>"), S.parseQuery("οδος")) >= 0);
  assert.ok(S.tier(note(1, "<h1>οδός</h1>"), S.parseQuery("ΟΔΟΣ")) >= 0);
});

test("a > inside an attribute does not leak markup into the text", () => {
  assert.equal(S.htmlToText('<p><a href="http://x/?a>b" title="x > y">lien</a> texte</p>'), "lien texte");
  assert.equal(S.htmlToText("<p title='a>b'>un</p><p data-x=\"<p>\">deux</p>"), "un\ndeux");
  // A stray quotation mark in a tag does not swallow what follows.
  assert.equal(S.htmlToText("<p data-x=it's>Bonjour</p><p>suite</p>"), "Bonjour\nsuite");
  assert.equal(S.htmlToText("<p>l'été, \"dit-il\"</p>"), "l'été, \"dit-il\"");
});

test("clip shortens a text for display without cutting a character in two", () => {
  assert.equal(S.clip("court", 80), "court");
  assert.equal(S.clip("a".repeat(100), 80), "a".repeat(80) + "…");
  assert.equal(S.clip("a".repeat(79) + "🎉suite", 80), "a".repeat(79) + "🎉…");
  assert.equal(S.decode("Tom &amp; Jerry &#233;t&eacute; &inconnu;"), "Tom & Jerry été &inconnu;");
});

// ---- Version 0.4 ---------------------------------------------------------------

const NOW = new Date(2026, 11, 21, 12, 0, 0).getTime();
const day = (year, month, date) => new Date(year, month - 1, date).getTime();

test("| and OR offer a choice between words; the other words are all required", () => {
  assert.deepEqual(plain(S.parseQuery("carnet | journal bord").groups), [["carnet", "journal"], ["bord"]]);
  assert.deepEqual(plain(S.parseQuery("carnet OU journal OR cahier").groups), [["carnet", "journal", "cahier"]]);
  assert.deepEqual(plain(S.parseQuery("carnet|journal").groups), [["carnet", "journal"]]);
  // Lower case "ou" is a word like any other, a quoted bar is itself, and a
  // bar with nothing before it joins nothing.
  assert.deepEqual(plain(S.parseQuery("carnet ou journal").groups).sort(), [["carnet"], ["journal"], ["ou"]]);
  assert.deepEqual(plain(S.parseQuery("\"a|b\" | c").groups), [["a|b", "c"]]);
  assert.deepEqual(plain(S.parseQuery("| carnet").groups), [["carnet"]]);
  let entries = [
    note(1, "<h1>Carnet de bord</h1><p>en mer</p>"), note(2, "<h1>Journal</h1><p>à bord du train</p>"),
    note(3, "<h1>Journal</h1><p>à quai</p>"), note(4, "<h1>Liste</h1><p>bord de mer</p>")
  ];
  let ids = text => plain(S.search(entries, S.parseQuery(text), { sort: "title" }).items.map(entry => entry.id)).sort();
  assert.deepEqual(ids("carnet | journal"), [1, 2, 3]);
  assert.deepEqual(ids("carnet | journal bord"), [1, 2]);
  assert.deepEqual(ids("quai | mer -liste"), [1, 3]);
  // Every word of a choice is highlighted where it is found.
  assert.deepEqual(plain(S.title(entries[1], S.parseQuery("carnet | journal")).ranges), [[0, 7]]);
});

test("date filters keep the notes of a period, and stay out of a new note's title", () => {
  let query = S.parseQuery("carnet >2026-11 <2026-12-15", NOW);
  assert.deepEqual(plain(query.dates), [{ from: day(2026, 11, 1) }, { to: day(2026, 12, 15) }]);
  assert.equal(query.title, "carnet");
  assert.deepEqual(plain(query.terms), ["carnet"]);
  assert.deepEqual(plain(S.parseQuery("=2025", NOW).dates), [{ from: day(2025, 1, 1), to: day(2026, 1, 1) }]);
  assert.deepEqual(plain(S.parseQuery("=2026-02-03", NOW).dates), [{ from: day(2026, 2, 3), to: day(2026, 2, 4) }]);
  // Ages: j or d for days, s or w for weeks, m for months, a or y for years.
  assert.deepEqual(plain(S.parseQuery(">7j <2s", NOW).dates), [{ from: NOW - 7 * 86400000 }, { to: NOW - 14 * 86400000 }]);
  assert.deepEqual(plain(S.parseQuery(">1m", NOW).dates), plain(S.parseQuery(">30d", NOW).dates));
  // What is no date stays a word to look for.
  for (let text of [">2026-13", "=7j", ">demain", "<", "2026-11"]) {
    let odd = S.parseQuery(text, NOW);
    assert.equal(odd.dates.length, 0, text);
    assert.equal(odd.terms.length, 1, text);
  }
  assert.equal(S.parseQuery(">2026-11", NOW).active, true, "a date alone is a search");

  let entries = [
    note(1, "<h1>Octobre</h1>", { modified: day(2026, 10, 30), added: day(2026, 12, 20) }),
    note(2, "<h1>Novembre</h1>", { modified: day(2026, 11, 2), added: day(2026, 1, 1) }),
    note(3, "<h1>Décembre</h1>", { modified: day(2026, 12, 20), added: day(2026, 10, 1) })
  ];
  let ids = (text, sort = "modified") => plain(S.search(entries, S.parseQuery(text, NOW), { sort }).items.map(entry => entry.id)).sort();
  assert.deepEqual(ids(">2026-11"), [2, 3]);
  assert.deepEqual(ids("<2026-11"), [1]);
  assert.deepEqual(ids("=2026-11"), [2]);
  assert.deepEqual(ids(">2026-11 <2026-12"), [2]);
  assert.deepEqual(ids(">7j"), [3]);
  assert.deepEqual(ids("<7j"), [1, 2]);
  // The date compared is the one the list shows: sorted by creation, the date created.
  assert.deepEqual(ids(">2026-11", "added"), [1]);
  assert.deepEqual(ids(">2026-11", "title"), [2, 3]);
});

test("close spellings are found when asked for, with what they matched highlighted", () => {
  let entry = note(1, "<h1>Lecture de montagne</h1><p>La bibliothèque du refuge.</p>", { parentID: 9, parent: "Atlas des Pyrénées" });
  let near = text => S.tolerant(S.parseQuery(text));
  for (let text of ["lecure", "lectrue", "lectture", "montagen", "biblioteque", "bibilotheque", "pyrenes"]) {
    assert.equal(S.tier(entry, S.parseQuery(text)), -1, text + " is not there as typed");
    assert.ok(S.tier(entry, near(text)) > 0, text + " is close to a word that is");
  }
  assert.deepEqual(plain(S.title(entry, near("lecure")).ranges), [[0, 7]]);
  assert.deepEqual(plain(S.title(entry, near("montagen")).ranges), [[11, 19]]);
  let excerpt = S.excerpt(entry, near("biblioteque"), 80);
  assert.equal(excerpt.text.slice(...excerpt.ranges[0]), "bibliothèque");
  // Far from everything, or too short for a slip to be told from another word.
  assert.equal(S.tier(entry, near("xyzzyx")), -1);
  assert.equal(S.tier(entry, near("mantogne")), -1, "the first letter is not forgiven");
  assert.equal(near("lect"), null);
  assert.equal(near("#lecture -brouillon"), null);
  assert.equal(S.parseQuery("lecure").fuzzy, undefined);
  // Filters stay exact: only the words are forgiven.
  let tagged = note(2, "<h1>Lecture</h1>", { tags: ["projet"] });
  assert.ok(S.tier(tagged, near("lecure #projet")) > 0);
  assert.equal(S.tier(tagged, near("lecure #projte")), -1);
  assert.equal(S.tier(tagged, near("lecure -lecture")), -1);
  // Asked for titles only, the text of the note is not compared.
  let inText = note(3, "<h1>Carnet</h1><p>Une bibliothèque en ville.</p>");
  let inTitle = note(4, "<h1>Bibliothèque de quartier</h1><p>Horaires.</p>");
  let titles = raw => ({ ...near(raw), fuzzy: "titles" });
  assert.equal(S.tier(inText, near("biblioteque")), 3, "the whole text is compared when asked");
  assert.equal(S.tier(inText, titles("biblioteque")), -1, "in titles only, a near match in the text is not seen");
  assert.equal(S.tier(inTitle, titles("biblioteque")), 2);
  assert.equal(S.tier(inText, titles("bibliotheque")), 3, "what is written exactly is still found in the text");
  assert.equal(S.tier(inTitle, titles("biblioteque horaires")), 3, "near in the title, exact in the text");
  assert.equal(S.tier(inTitle, titles("biblioteque horiares")), -1);
  // A near search never offers a note to open as "the" match.
  assert.equal(S.search([entry], near("lecure")).best, null);
});

test("a note knows its library, its document and its collections", () => {
  let entry = note(1, "<h1>Fiche</h1><p>texte</p>", { key: "ABCD", libraryID: 3, parentID: 9, parent: "Atlas des Pyrénées", collections: [4, 5] });
  assert.equal(entry.pin, "3/ABCD");
  assert.equal(entry.parentID, 9);
  assert.equal(entry.parent, "Atlas des Pyrénées");
  assert.deepEqual(plain(entry.collections), [4, 5]);
  // The document's title is searched with the note.
  assert.ok(S.tier(entry, S.parseQuery("pyrenees")) > 0);
  assert.ok(S.tier(entry, S.parseQuery("fiche atlas")) > 0);
  let plainNote = note(2, "<h1>Seule</h1>");
  assert.equal(plainNote.parentID, null);
  assert.equal(plainNote.parent, "");
  assert.deepEqual(plain(plainNote.collections), []);
});

test("the tag under the caret is found, completed and written out", () => {
  assert.deepEqual(plain(S.tagAt("carnet #lec suite", 11)), { start: 7, end: 11, operator: "#", value: "lec" });
  assert.deepEqual(plain(S.tagAt("carnet #lec suite", 9)), { start: 7, end: 11, operator: "#", value: "lec" });
  assert.equal(S.tagAt("carnet #lec suite", 5), null, "the caret is in a word");
  assert.equal(S.tagAt("carnet #lec suite", 7), null, "the caret is before the #");
  assert.deepEqual(plain(S.tagAt("#", 1)), { start: 0, end: 1, operator: "#", value: "" });
  assert.deepEqual(plain(S.tagAt("-#\"À li", 7)), { start: 0, end: 7, operator: "-#", value: "a li" });
  assert.equal(S.tagAt("-mot", 3), null);
  let counts = new Map([["lecture", 5], ["Lectures croisées", 1], ["À lire", 3], ["relecture", 9], ["outils", 2]]);
  // Those that start with the text first, then those that hold it; the most used first.
  assert.deepEqual(plain(S.suggestTags(counts, "lec")), ["lecture", "Lectures croisées", "relecture"]);
  assert.deepEqual(plain(S.suggestTags(counts, "")), ["relecture", "lecture", "À lire", "outils", "Lectures croisées"]);
  assert.deepEqual(plain(S.suggestTags(counts, "", 2)), ["relecture", "lecture"]);
  assert.deepEqual(plain(S.suggestTags(counts, "a li")), ["À lire"]);
  assert.deepEqual(plain(S.suggestTags(counts, "outils")), [], "nothing to offer once it is typed in full");
  assert.deepEqual(plain(S.suggestTags(counts, "zzz")), []);
  assert.deepEqual(plain(S.completeTag("carnet #lec suite", S.tagAt("carnet #lec suite", 11), "lecture")),
    { text: "carnet #lecture suite", caret: 16 });
  assert.deepEqual(plain(S.completeTag("#a", S.tagAt("#a", 2), "À lire")), { text: "#\"À lire\" ", caret: 10 });
  assert.deepEqual(plain(S.completeTag("x -#li", S.tagAt("x -#li", 6), "À lire")), { text: "x -#\"À lire\" ", caret: 13 });
  // What was completed is read back as that tag.
  assert.deepEqual(plain(S.parseQuery("#\"À lire\" ").tags), ["a lire"]);
});

test("[[links]] are found in a text, and the notes that hold one can be searched for", () => {
  let text = "Voir [[Carnet de bord]] et [[ Autre  note ]] puis [[]] [[a\nb]]";
  assert.deepEqual(plain(S.links(text)), [[5, 23, "Carnet de bord"], [27, 44, "Autre note"]]);
  assert.equal(S.linkAt(text, 5), "Carnet de bord");
  assert.equal(S.linkAt(text, 23), "Carnet de bord");
  assert.equal(S.linkAt(text, 30), "Autre note");
  assert.equal(S.linkAt(text, 2), null);
  assert.equal(S.linkAt(text, 25), null);
  assert.equal(S.linkAt(null, 0), null);
  let query = S.parseQuery("\"[[Carnet de bord]]\"");
  assert.ok(S.tier(note(1, "<p>Voir [[Carnet de bord]] demain</p>"), query) > 0);
  assert.equal(S.tier(note(2, "<h1>Carnet de bord</h1><p>sans lien</p>"), query), -1);
});

test("ranges of a text made of several pieces are given piece by piece", () => {
  // "Bonjo" + "ur " + "vous"
  assert.deepEqual(plain(S.spans([5, 3, 4], [[0, 2]])), [[[0, 0], [0, 2]]]);
  assert.deepEqual(plain(S.spans([5, 3, 4], [[4, 6]])), [[[0, 4], [1, 1]]]);
  assert.deepEqual(plain(S.spans([5, 3, 4], [[5, 8], [8, 12]])), [[[1, 0], [1, 3]], [[2, 0], [2, 4]]]);
  assert.deepEqual(plain(S.spans([5, 3, 4], [[3, 12]])), [[[0, 3], [2, 4]]]);
  assert.deepEqual(plain(S.spans([5], [[1, 5]])), [[[0, 1], [0, 5]]]);
  assert.deepEqual(plain(S.spans([2, 0, 3], [[2, 4]])), [[[2, 0], [2, 2]]], "an empty piece is stepped over");
  assert.deepEqual(plain(S.spans([5, 3], [])), []);
});

test("a sign alone at the end of the search is a filter being typed", () => {
  let read = raw => { let q = S.parseQuery(raw); return [q.terms, q.title, q.active]; };
  assert.deepEqual(JSON.parse(JSON.stringify(read("#"))), [[], "", false]);
  assert.deepEqual(JSON.parse(JSON.stringify(read("carnet #"))), [["carnet"], "carnet", true]);
  assert.deepEqual(JSON.parse(JSON.stringify(read("carnet -"))), [["carnet"], "carnet", true]);
  assert.deepEqual(JSON.parse(JSON.stringify(read("carnet -#"))), [["carnet"], "carnet", true]);
  assert.deepEqual(JSON.parse(JSON.stringify(read("carnet # "))), [["carnet"], "carnet", true]);
  // Elsewhere it is a word like any other: the heading of a note written in Markdown.
  assert.deepEqual(JSON.parse(JSON.stringify(read("# Mon titre"))), [["titre", "mon", "#"], "# Mon titre", true]);
  assert.deepEqual(JSON.parse(JSON.stringify(read("a - b"))), [["a", "-", "b"], "a - b", true]);
  // Between quotation marks, the sign itself is looked for.
  assert.deepEqual(JSON.parse(JSON.stringify(read('"#"'))), [["#"], '"#"', true]);
});
