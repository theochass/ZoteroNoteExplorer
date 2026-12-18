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
  assert.deepEqual(plain(S.parseQuery("  Cité  BARBARES ")), { terms: ["barbares", "cite"], key: "cite barbares" });
  assert.deepEqual(plain(S.parseQuery('"la grande ville" paris')).terms, ["la grande ville", "paris"]);
  assert.deepEqual(plain(S.parseQuery("«la cité» “et” „les„")).terms, ["la cite", "les", "et"]);
  assert.deepEqual(plain(S.parseQuery('"non fermée')).terms, ["non fermee"]);
  assert.deepEqual(plain(S.parseQuery("mot mot MOT")).terms, ["mot"]);
  assert.deepEqual(plain(S.parseQuery("")), { terms: [], key: "" });
  assert.deepEqual(plain(S.parseQuery(' "" ')), { terms: [], key: "" });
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
  assert.deepEqual(ids("maree", { pinID: 3 }), [2, 4, 3, 1]);
  assert.deepEqual(ids("introuvable", { pinID: 3 }), [3]);
  assert.equal(S.search(entries, S.parseQuery("introuvable"), { pinID: 3 }).best, null);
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
