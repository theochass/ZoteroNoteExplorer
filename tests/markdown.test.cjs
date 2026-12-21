const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = vm.createContext({});
for (let file of ["search.js", "markdown.js"]) vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context);
vm.runInContext("this.M = NoteMarkdown; this.S = NoteSearch;", context);
const { M, S } = context;

const wrap = body => `<div data-schema-version="9">${body}</div>`;
// The formatted body of a note made of the given paragraphs.
const format = (...paragraphs) => {
  let source = wrap(paragraphs.map(text => `<p>${text}</p>`).join(""));
  let result = M.format(source);
  assert.ok(result.html.startsWith('<div data-schema-version="9">') && result.html.endsWith("</div>"), "the note's wrapper is kept");
  return result.html.slice(29, -6);
};
const unchanged = html => {
  let result = M.format(html);
  assert.equal(result.changed, false);
  assert.equal(result.html, html);
};

test("headings, rules and paragraphs", () => {
  assert.equal(format("# Titre", "## Sous-titre ##", "###### Six", "Texte."), "<h1>Titre</h1><h2>Sous-titre</h2><h6>Six</h6><p>Texte.</p>");
  assert.equal(format("---", "***", "_ _ _"), "<hr><hr><hr>");
  // Not headings: no space after the signs, or nothing after them.
  unchanged(wrap("<p>#hashtag</p><p>#</p><p>####### sept</p>"));
});

test("emphasis, code and strike-through inside a line", () => {
  assert.equal(format("**gras**, *italique*, ***les deux***, __gras__, _italique_ et ~~barré~~"),
    "<p><strong>gras</strong>, <em>italique</em>, <strong><em>les deux</em></strong>, <strong>gras</strong>, <em>italique</em> et <s>barré</s></p>");
  assert.equal(format("du `code *brut*` et ``un ` dedans``"), "<p>du <code>code *brut*</code> et <code>un ` dedans</code></p>");
  assert.equal(format("*a **b** c*"), "<p><em>a <strong>b</strong> c</em></p>");
  // What is not emphasis stays as typed.
  unchanged(wrap("<p>snake_case_name, 2 * 3 * 4, prix* et *voir plus bas, a_b, f(x) = x**</p>"));
  unchanged(wrap("<p>Formule $a_1 * b_2 * c$ dans le texte.</p>"));
});

test("a backslash gives the character itself", () => {
  assert.equal(format("\\*pas d’italique\\* et 1\\. pas une liste"), "<p>*pas d’italique* et 1. pas une liste</p>");
  assert.equal(format("\\# pas un titre"), "<p># pas un titre</p>");
});

test("links: written out, in angle brackets, or bare", () => {
  assert.equal(format('[Zotero](https://www.zotero.org/support/a_b?x=1&amp;y=2 "titre")'),
    '<p><a href="https://www.zotero.org/support/a_b?x=1&amp;y=2">Zotero</a></p>');
  assert.equal(format("[**gras**](https://example.org/a_(b))"), '<p><a href="https://example.org/a_(b)"><strong>gras</strong></a></p>');
  assert.equal(format("&lt;https://example.org/x_y_z&gt;"), '<p><a href="https://example.org/x_y_z">https://example.org/x_y_z</a></p>');
  assert.equal(format("Voir https://example.org/a_b_c. Puis (https://example.org/d), fin."),
    '<p>Voir <a href="https://example.org/a_b_c">https://example.org/a_b_c</a>. Puis (<a href="https://example.org/d">https://example.org/d</a>), fin.</p>');
  assert.equal(format("**https://example.org/x**"), '<p><strong><a href="https://example.org/x">https://example.org/x</a></strong></p>');
  assert.equal(format("[note](zotero://select/library/items/ABCD1234)"), '<p><a href="zotero://select/library/items/ABCD1234">note</a></p>');
  // An address that would run a script is no link, and images are left as written.
  unchanged(wrap("<p>[piège](javascript:alert(1)) et ![image](https://example.org/i.png)</p>"));
});

test("lists: bullets, numbers, levels, tasks and continued lines", () => {
  assert.equal(format("- un", "* deux", "+ trois"), "<ul><li>un</li><li>deux</li><li>trois</li></ul>");
  assert.equal(format("1. un", "2) deux"), "<ol><li>un</li><li>deux</li></ol>");
  assert.equal(format("3. trois", "4. quatre"), '<ol start="3"><li>trois</li><li>quatre</li></ol>');
  assert.equal(format("- a", "&nbsp;&nbsp;- b", "\u00a0\u00a0\u00a0\u00a0- c", "&nbsp;&nbsp;- d", "- e"),
    "<ul><li>a<ul><li>b<ul><li>c</li></ul></li><li>d</li></ul></li><li>e</li></ul>");
  assert.equal(format("- puces", "1. numéros", "- puces"), "<ul><li>puces</li></ul><ol><li>numéros</li></ol><ul><li>puces</li></ul>");
  assert.equal(format("- a", "&nbsp;&nbsp;1. b", "&nbsp;&nbsp;- c"), "<ul><li>a<ol><li>b</li></ol><ul><li>c</li></ul></li></ul>");
  assert.equal(format("- [ ] à faire", "- [x] fait **bien**"), "<ul><li>☐ à faire</li><li>☑ fait <strong>bien</strong></li></ul>");
  assert.equal(format("- un<br>suite du un<br>- deux"), "<ul><li>un<br>suite du un</li><li>deux</li></ul>");
  assert.equal(format("- un", "pas dans la liste"), "<ul><li>un</li></ul><p>pas dans la liste</p>");
  assert.equal(format("- un", "", "- deux"), "<ul><li>un</li></ul><p></p><ul><li>deux</li></ul>");
  // A dash without a space after it, or a lone sign, is text.
  unchanged(wrap("<p>-pas une liste</p><p>-</p><p>1.5 litre</p><p>2026.</p>"));
});

test("quotations", () => {
  assert.equal(format("&gt; une **citation**", "&gt; sur deux lignes", "après"),
    "<blockquote><p>une <strong>citation</strong><br>sur deux lignes</p></blockquote><p>après</p>");
  assert.equal(format("&gt; premier", "&gt;", "&gt; second"), "<blockquote><p>premier</p><p>second</p></blockquote>");
  assert.equal(format("&gt;sans espace"), "<blockquote><p>sans espace</p></blockquote>");
});

test("code between fences is kept as typed", () => {
  assert.equal(format("```js", "let x = a * b * c;", "# pas un titre", "```", "fin"),
    "<pre>let x = a * b * c;\n# pas un titre</pre><p>fin</p>");
  assert.equal(format("~~~", "- pas une liste", "~~~"), "<pre>- pas une liste</pre>");
  // A fence that is never closed is not one: nothing below it is swallowed.
  assert.equal(format("```", "# Titre"), "<p>```</p><h1>Titre</h1>");
});

test("tables, with their alignment", () => {
  assert.equal(format("| Nom | Âge |", "| :-- | --: |", "| Anne | 31 |", "| Luc \\| Léa | **7** |"),
    "<table><tbody><tr><th><p>Nom</p></th><th><p style=\"text-align: right\">Âge</p></th></tr>"
    + "<tr><td><p>Anne</p></td><td><p style=\"text-align: right\">31</p></td></tr>"
    + "<tr><td><p>Luc | Léa</p></td><td><p style=\"text-align: right\"><strong>7</strong></p></td></tr></tbody></table>");
  assert.equal(format("| a | b |", "|:-:|---|", "| 1 |"),
    '<table><tbody><tr><th><p style="text-align: center">a</p></th><th><p>b</p></th></tr><tr><td><p style="text-align: center">1</p></td><td><p></p></td></tr></tbody></table>');
  // Bars without the line of dashes under them are text.
  unchanged(wrap("<p>| a | b |</p><p>| 1 | 2 |</p>"));
});

test("the lines of one paragraph are read one by one", () => {
  assert.equal(format("Avant<br>## Titre<br>après **gras**<br>encore"), "<p>Avant</p><h2>Titre</h2><p>après <strong>gras</strong><br>encore</p>");
  assert.equal(format("ligne *une*<br>ligne deux<br>"), "<p>ligne <em>une</em><br>ligne deux</p>");
});

test("a note without Markdown comes back exactly as it was", () => {
  unchanged("");
  unchanged("Texte nu, sans balise.");
  unchanged(wrap("<p>Rien de spécial ici.</p>\n<p>Deuxième <strong>paragraphe</strong>, a &lt; b &amp; c.</p><p></p><p><br></p>"));
  unchanged(wrap('<p><a href="https://x.org/a_b_c">lien_souligné_ici</a> et <code>**code**</code></p>'));
  unchanged(wrap('<p><span class="citation" data-citation="%7B%7D">(<span class="citation-item">Dupont, 2020</span>)</span> puis <span class="math">$a_1 * b_2 * c$</span></p>'));
  unchanged(wrap('<h1># Déjà un titre</h1><ul><li><p>- déjà une liste</p></li></ul><blockquote><p>**pas touché**</p></blockquote><pre># code</pre><table><tbody><tr><td><p>*cellule*</p></td></tr></tbody></table>'));
  unchanged(wrap('<p style="text-align: center">centré</p><p><img data-attachment-key="ABCD1234" width="20" height="10"></p>'));
});

test("only plain paragraphs change; the rest of the note is copied as it stands", () => {
  let source = '<div data-schema-version="9" data-citation-items="%5B%5D"><h2>Titre <em>existant</em></h2>\n<p style="text-align: right">**gras** aligné</p>'
    + '<ul><li><p>*intact*</p></li></ul><p># Nouveau</p><!-- commentaire --><p>fin <span class="highlight" data-annotation="%7B%7D">“cité_ici_”</span></p></div>';
  let result = M.format(source);
  assert.equal(result.changed, true);
  assert.equal(result.html, '<div data-schema-version="9" data-citation-items="%5B%5D"><h2>Titre <em>existant</em></h2>\n<p style="text-align: right"><strong>gras</strong> aligné</p>'
    + '<ul><li><p>*intact*</p></li></ul><h1>Nouveau</h1><!-- commentaire --><p>fin <span class="highlight" data-annotation="%7B%7D">“cité_ici_”</span></p></div>');
});

test("text without a paragraph around it is converted too", () => {
  assert.equal(M.format("# Titre\nligne **deux**").html, "<h1>Titre</h1><p>ligne <strong>deux</strong></p>");
  assert.equal(M.format("<p># Titre</p><p>- un</p>").html, "<h1>Titre</h1><ul><li>un</li></ul>");
});

test("converting twice changes nothing more, and no text is lost", () => {
  let lines = ["# Réunion du 12 mars", "Présents : **Anne**, *Paul* et ~~Luc~~.", "- point un", "- point deux avec `code`", "&nbsp;&nbsp;- sous-point",
    "1. premier", "2. second", "&gt; une citation", "```", "let x = a * b;", "```", "| A | B |", "| --- | --- |", "| 1 | 2 |",
    "Voir https://zotero.org/support. Et [un lien](https://example.org).", "- [ ] à faire", "---", "Fin, a &lt; b &amp; c."];
  let source = wrap(lines.map(text => `<p>${text}</p>`).join(""));
  let once = M.format(source);
  assert.equal(once.changed, true);
  assert.equal(M.format(once.html).changed, false);
  // Letter for letter, the text is the same; only the signs and the link's address left it.
  let letters = html => S.htmlToText(html).replace(/\]\([^)]*\)/g, "").replace(/[^\p{L}]+/gu, "");
  assert.equal(letters(once.html), letters(source));
  assert.ok(S.htmlToText(once.html).split("\n").includes("sous-point"), "a nested item is a line of its own");
});

test("a note that holds the module's own marker characters is left alone", () => {
  unchanged(wrap("<p># Titre \uE000 étrange</p>"));
});

test("a formatted note is written as Markdown", () => {
  let note = wrap('<h1>Titre</h1><p>Un <strong>gras</strong>, un <em>italique </em>collé, <s>barré</s>, <code>code</code>, <u>souligné</u>, H<sub>2</sub>O.</p>'
    + '<p>Un <a href="https://example.org/a_b">lien</a>, <a href="https://example.org">https://example.org</a> et <a href="https://example.org/a (b)">espace</a>.</p>'
    + '<ul><li><p>un</p></li><li><p>deux</p><ol start="3"><li><p>trois</p></li><li><p>quatre</p></li></ol></li></ul>'
    + '<blockquote><p>cité<br>sur deux lignes</p><p>second</p></blockquote><pre>let a = 1;\n  indent &lt; 2</pre><hr>'
    + '<table><tbody><tr><th><p>A</p></th><th><p style="text-align: right">B</p></th></tr><tr><td><p>1 | 2</p></td><td><p>3</p></td></tr></tbody></table>'
    + '<p><span class="citation" data-citation="%7B%7D">(<span class="citation-item">Dupont, 2020</span>)</span> <span class="math">$x^2$</span> '
    + '<img data-attachment-key="ABCD1234"><img src="https://example.org/i.png" alt="vue"></p><pre class="math">$$e = mc^2$$</pre>');
  assert.equal(M.fromNote(note), [
    "# Titre", "",
    "Un **gras**, un *italique* collé, ~~barré~~, `code`, souligné, H<sub>2</sub>O.", "",
    "Un [lien](https://example.org/a_b), https://example.org et [espace](<https://example.org/a (b)>).", "",
    "- un", "- deux", "  3. trois", "  4. quatre", "",
    "> cité", "> sur deux lignes", ">", "> second", "",
    "```", "let a = 1;", "  indent < 2", "```", "",
    "---", "",
    "| A | B |", "| --- | ---: |", "| 1 \\| 2 | 3 |", "",
    "(Dupont, 2020) $x^2$ ![vue](https://example.org/i.png)", "",
    "$$e = mc^2$$"
  ].join("\n"));
  assert.equal(M.fromNote(""), "");
  assert.equal(M.fromNote("Texte nu &amp; simple"), "Texte nu & simple");
});

test("a note typed as Markdown is copied as it was typed", () => {
  let lines = ["# Titre", "Texte **gras**.", "- un", "- deux", "\u00a0\u00a0- sous-point", "Paragraphe.", "&gt; cité", "&gt; suite", "```", "code * brut", "", "```",
    "| A | B |", "| --- | --- |", "| 1 | 2 |", "1. premier", "2. second", "Fin."];
  let note = wrap(lines.map(text => `<p>${text}</p>`).join(""));
  assert.equal(M.fromNote(note), [
    "# Titre", "", "Texte **gras**.", "", "- un", "- deux", "  - sous-point", "", "Paragraphe.", "",
    "> cité", "> suite", "", "```", "code * brut", "```", "", "| A | B |", "| --- | --- |", "| 1 | 2 |", "", "1. premier", "2. second", "", "Fin."
  ].join("\n"));
});

test("converted, then copied, a note gives back its Markdown", () => {
  let lines = ["# Titre", "Texte **gras** et *italique*.", "- un", "- deux", "1. premier", "2. second", "&gt; cité", "---", "Fin."];
  let converted = M.format(wrap(lines.map(text => `<p>${text}</p>`).join(""))).html;
  assert.equal(M.fromNote(converted), ["# Titre", "", "Texte **gras** et *italique*.", "", "- un", "- deux", "", "1. premier", "2. second", "", "> cité", "", "---", "", "Fin."].join("\n"));
});

test("a note as Zotero's editor stores it, one tag a line, is copied without stray spaces", () => {
  let stored = wrap("<h1>Titre</h1>\n<p>Texte.</p>\n<ul>\n<li>\nun\n</li>\n<li>\n<p>deux</p>\n<ul>\n<li>\ndeux bis\n</li>\n</ul>\n</li>\n</ul>\n"
    + "<ol>\n<li>\npremier\n</li>\n</ol>\n<blockquote>\ncité nu\n</blockquote>\n<blockquote>\n<p>cité</p>\n</blockquote>\n"
    + "<table>\n<tbody>\n<tr>\n<th>\n<p>A</p>\n</th>\n<th>\nB\n</th>\n</tr>\n<tr>\n<td>\n<p>1</p>\n</td>\n<td>\n<p>2</p>\n</td>\n</tr>\n</tbody>\n</table>\n");
  assert.equal(M.fromNote(stored), [
    "# Titre", "", "Texte.", "", "- un", "- deux", "  - deux bis", "", "1. premier", "", "> cité nu", "", "> cité", "", "| A | B |", "| --- | --- |", "| 1 | 2 |"
  ].join("\n"));
  // An indent typed with no-break spaces is still one.
  assert.equal(M.fromNote(wrap("<p>- un</p>\n<p>\u00a0\u00a0- sous-point</p>")), "- un\n  - sous-point");
});

test("markup that is not well formed is read without failing", () => {
  let tree = M.parse("<p>un<b>deux</p>trois</b><br><i>quatre");
  assert.equal(tree.children.length > 0, true);
  assert.equal(M.fromNote("<p>un<b>deux</p>trois</b><br><i>quatre"), "un**deux**\n\ntrois\n*quatre*");
  assert.equal(M.format("<p>**un**<b>deux</p>trois</b>").changed, true);
  assert.equal(M.fromNote('<p title="a > b">texte</p>'), "texte");
});

// ---- Version 0.4 ---------------------------------------------------------------

test("images are only converted on request, and only from the web", () => {
  let html = "<p>Vue : ![Le \"phare\"](https://example.org/phare.png?a=1&amp;b=2) puis ![x](javascript:alert(1)) et ![fichier](file:///tmp/a.png)</p>";
  assert.equal(M.format(html).changed, false, "left as written by default");
  let made = M.format(html, { images: true });
  assert.equal(made.changed, true);
  assert.equal(made.html, "<p>Vue : <img alt=\"Le &quot;phare&quot;\" src=\"https://example.org/phare.png?a=1&amp;b=2\"> puis ![x](javascript:alert(1)) et ![fichier](file:///tmp/a.png)</p>");
  // Copied as Markdown, the image is written as it was.
  assert.ok(M.fromNote(made.html).includes("![Le \"phare\"](https://example.org/phare.png?a=1&b=2)"));
  // The request is for one conversion: the next one leaves images alone again.
  assert.equal(M.format(html).changed, false);
  // An image inside a link, and one with a title.
  let linked = M.format("<p>[![logo](https://example.org/l.png \"Titre\")](https://example.org)</p>", { images: true });
  assert.equal(linked.html, "<p><a href=\"https://example.org\"><img alt=\"logo\" src=\"https://example.org/l.png\"></a></p>");
});
