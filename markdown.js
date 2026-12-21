/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* Markdown and Zotero note HTML, both ways. Pure functions, shared with the tests. */
var NoteMarkdown = (() => {
  const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));
  const BLOCKS = new Set(("address article aside blockquote dd details div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 "
    + "header hr li main nav ol p pre section table tbody td tfoot th thead tr ul").split(" "));
  // A comment, or a tag, whose quoted attribute values may contain ">".
  const NODE = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][^\s\/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  const TAG = /<[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/g;

  // The note as a tree. Every node knows where it sits in the source, so that
  // whatever is left alone can be copied back exactly as it was written.
  function parse(html) {
    let root = { name: "#root", attrs: "", children: [], start: 0, innerStart: 0, innerEnd: html.length, end: html.length };
    let stack = [root], at = 0;
    let text = to => {
      if (to > at) stack[stack.length - 1].children.push({ text: html.slice(at, to), start: at, end: to });
    };
    for (let match of html.matchAll(NODE)) {
      text(match.index);
      at = match.index + match[0].length;
      if (!match[2]) continue;
      let name = match[2].toLowerCase();
      if (match[1]) {
        let depth = stack.length - 1;
        while (depth > 0 && stack[depth].name !== name) depth--;
        // An end tag for nothing that is open is ignored.
        if (!depth) continue;
        while (stack.length > depth) {
          let node = stack.pop();
          node.innerEnd = match.index;
          node.end = stack.length > depth ? match.index : at;
        }
        continue;
      }
      let node = { name, attrs: match[3], children: [], start: match.index, innerStart: at, innerEnd: at, end: at };
      stack[stack.length - 1].children.push(node);
      if (!VOID.has(name)) stack.push(node);
    }
    text(html.length);
    while (stack.length > 1) {
      let node = stack.pop();
      node.innerEnd = node.end = html.length;
    }
    return root;
  }

  function attribute(node, name) {
    for (let match of node.attrs.matchAll(/([^\s"'=<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      if (match[1].toLowerCase() === name) return NoteSearch.decode(match[2] ?? match[3] ?? match[4] ?? "");
    }
    return null;
  }

  // ---- Note to Markdown -----------------------------------------------------

  const LIST_LINE = /^\s*(?:[-*+]|\d{1,9}[.)])\s/, QUOTE_LINE = /^\s*>/, TABLE_LINE = /^\s*\|/;

  // Emphasis marks go around the words, not around the spaces beside them.
  function wrap(mark, content) {
    let match = /^(\s*)([\s\S]*?)(\s*)$/.exec(content);
    return match[2] ? match[1] + mark + match[2] + mark + match[3] : content;
  }

  function inline(nodes, verbatim = false) {
    let out = "";
    for (let node of nodes) {
      if (node.text !== undefined) {
        let value = NoteSearch.decode(node.text);
        out += verbatim ? value : value.replace(/[ \t\r\n]+/g, " ");
        continue;
      }
      switch (node.name) {
        case "br": out += "\n"; break;
        case "strong": case "b": out += wrap("**", inline(node.children, verbatim)); break;
        case "em": case "i": out += wrap("*", inline(node.children, verbatim)); break;
        case "s": case "strike": case "del": out += wrap("~~", inline(node.children, verbatim)); break;
        case "code": case "tt": case "kbd": case "samp": {
          let code = inline(node.children, true);
          if (!code) break;
          let ticks = "`".repeat(Math.max(0, ...Array.from(code.matchAll(/`+/g), run => run[0].length)) + 1);
          out += ticks.length > 1 ? `${ticks} ${code} ${ticks}` : ticks + code + ticks;
          break;
        }
        case "a": {
          let label = inline(node.children, verbatim), href = attribute(node, "href");
          if (!href || !label.trim()) out += label;
          else if (label.trim() === href) out += label;
          else out += `[${label}](${/[\s()]/.test(href) ? `<${href}>` : href})`;
          break;
        }
        case "img": {
          // An image stored in Zotero cannot be reached from elsewhere.
          let source = attribute(node, "src") || "";
          if (/^https?:/i.test(source)) out += `![${attribute(node, "alt") || ""}](${source})`;
          break;
        }
        case "sub": case "sup":
          out += `<${node.name}>${inline(node.children, verbatim)}</${node.name}>`;
          break;
        default: out += inline(node.children, verbatim);
      }
    }
    return out;
  }

  // The text of a paragraph. What indents a line survives, as plain spaces: a
  // list typed as Markdown depends on it. An indent is made of no-break spaces;
  // the line break that Zotero writes after an opening tag is not one.
  function paragraph(nodes) {
    return inline(nodes).replace(/^ +/, "").replace(/ *\n */g, "\n").replace(/^[\u00a0 ]+/gm, run => " ".repeat(run.length))
      .replace(/^\n+|\s+$/g, "");
  }

  function tableRows(node, rows = []) {
    for (let child of node.children) {
      if (child.name === "tr") rows.push(child.children.filter(cell => cell.name === "td" || cell.name === "th"));
      else if (child.children && child.name !== "td" && child.name !== "th") tableRows(child, rows);
    }
    return rows;
  }

  function table(node) {
    let rows = tableRows(node);
    if (!rows.length) return "";
    let cell = item => join(blocks(item.children)).replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
    let width = Math.max(...rows.map(row => row.length));
    let lines = rows.map(row => {
      let cells = row.map(cell);
      while (cells.length < width) cells.push("");
      return "| " + cells.join(" | ") + " |";
    });
    // A column is aligned as its first cell is.
    let side = column => {
      let first = rows[0][column];
      let style = first ? [first, ...first.children].map(item => (item.attrs ? attribute(item, "style") : null)).find(Boolean) : null;
      return /text-align:\s*(center|right)/.exec(style || "")?.[1];
    };
    let marks = Array.from({ length: width }, (unused, column) => ({ center: " :---: |", right: " ---: |" })[side(column)] || " --- |");
    lines.splice(1, 0, "|" + marks.join(""));
    return lines.join("\n");
  }

  function list(node) {
    let lines = [], ordered = node.name === "ol", number = Number(attribute(node, "start")) || 1;
    for (let item of node.children) {
      if (item.name !== "li") continue;
      let marker = ordered ? number++ + ". " : "- ", pad = " ".repeat(marker.length);
      let body = "";
      // A list directly under the item's text stays against it.
      for (let part of blocks(item.children)) body += (body ? (part.kind === "list" ? "\n" : "\n\n") : "") + part.text;
      body.split("\n").forEach((line, index) => lines.push(index ? (line ? pad + line : "") : (marker + line).trimEnd()));
    }
    return lines.join("\n");
  }

  function blocks(nodes) {
    let out = [], run = [];
    let add = (kind, text) => {
      if (text) out.push({ kind, text });
    };
    let flush = () => {
      if (run.length) add("p", paragraph(run));
      run = [];
    };
    for (let node of nodes) {
      if (node.text !== undefined || !BLOCKS.has(node.name)) {
        run.push(node);
        continue;
      }
      flush();
      let heading = /^h([1-6])$/.exec(node.name);
      if (heading) add("heading", ("#".repeat(+heading[1]) + " " + inline(node.children).replace(/\s*\n\s*/g, " ").trim()).trim());
      else if (node.name === "p") add("p", paragraph(node.children));
      else if (node.name === "ul" || node.name === "ol") add("list", list(node));
      else if (node.name === "hr") add("rule", "---");
      else if (node.name === "table") add("table", table(node));
      else if (node.name === "blockquote") {
        add("quote", join(blocks(node.children)).split("\n").map(line => (line ? "> " + line : ">")).join("\n"));
      }
      else if (node.name === "pre") {
        let code = inline(node.children, true).replace(/\n$/, "");
        // A formula already carries its own $$ marks.
        if ((attribute(node, "class") || "").split(/\s+/).includes("math")) add("code", code.trim());
        else {
          let fence = "`".repeat(Math.max(2, ...Array.from(code.matchAll(/`+/g), ticks => ticks[0].length)) + 1);
          add("code", fence + "\n" + code + "\n" + fence);
        }
      }
      else out.push(...blocks(node.children));
    }
    flush();
    return out;
  }

  // Blocks are a blank line apart. The lines of a note typed as Markdown, one
  // paragraph each, are the exception: list items, quoted lines, table rows and
  // the inside of a code fence stay together, as they were written.
  function join(parts) {
    let out = "", fence = null, previous = null;
    for (let part of parts) {
      let plain = part.kind === "p" && previous?.kind === "p";
      let tight = plain && (!!fence || [LIST_LINE, QUOTE_LINE, TABLE_LINE].some(line => line.test(previous.text) && line.test(part.text)));
      if (part.kind === "p") {
        for (let line of part.text.split("\n")) {
          let mark = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
          if (!mark) continue;
          if (!fence) fence = mark[1];
          else if (mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
        }
      }
      else fence = null;
      out += (previous ? (tight ? "\n" : "\n\n") : "") + part.text;
      previous = part;
    }
    return out;
  }

  // ---- Markdown paragraphs to formatted text -------------------------------------

  // A space, as a note may hold it at the start of a line.
  const S = "(?:[ \\t\\u00a0]|&nbsp;)";
  const LINE = {
    blank: new RegExp(`^${S}*$`),
    heading: new RegExp(`^${S}{0,3}(#{1,6})${S}+(.*?)(?:${S}+#+)?${S}*$`),
    rule: new RegExp(`^${S}{0,3}([-*_])(?:${S}*\\1){2,}${S}*$`),
    fence: new RegExp(`^${S}{0,3}(\`{3,}|~{3,})${S}*([^\`]*?)${S}*$`),
    quote: new RegExp(`^${S}{0,3}&gt;${S}?(.*)$`),
    item: new RegExp(`^(${S}*)([-*+]|\\d{1,9}[.)])${S}+(.*)$`),
    row: new RegExp(`^${S}*\\|(.*)\\|${S}*$`),
    divider: new RegExp(`^${S}*\\|?${S}*:?-+:?${S}*(?:\\|${S}*:?-+:?${S}*)*\\|?${S}*$`),
    indent: new RegExp(`^${S}+`),
    task: new RegExp(`^\\[([ xX])\\]${S}+`)
  };
  const SAFE_LINK = /^(?:https?:\/\/|ftp:\/\/|zotero:\/\/|mailto:|tel:)/i;
  const HELD = /\uE000(\d+)\uE001/g;
  const WORD = "[\\p{L}\\p{N}_]";
  const STRONG_UNDERSCORE = new RegExp(`(?<!${WORD})__(?=\\S)(.+?)(?<=\\S)__(?!${WORD})`, "gu");
  const EM_UNDERSCORE = new RegExp(`(?<!${WORD})_(?=[^\\s_])(.+?)(?<=[^\\s_])_(?!${WORD})`, "gu");
  const BARE_LINK = /(?<![\p{L}\p{N}_\/@.:=-])https?:\/\/(?:(?!&(?:nbsp|gt|lt|quot);)[^\s<>\uE000\uE001])+/gu;

  // Whether ![text](address) becomes an image. Zotero's editor then fetches the
  // image and keeps a copy in the note, so this is only done on request.
  let withImages = false;

  // The Markdown of one line turned into tags. Tags that are already there,
  // and whatever is already a link, code or a formula, are set aside untouched.
  function inlineMarkdown(source) {
    let held = [];
    let hold = value => "\uE000" + (held.push(value) - 1) + "\uE001";
    let text = source
      .replace(/<(a|code|tt|kbd|samp)\b[^>]*>[\s\S]*?<\/\1\s*>|<span\b[^>]*\bclass="[^"]*\b(?:math|citation)\b[^"]*"[^>]*>[\s\S]*?<\/span\s*>/gi, hold)
      .replace(TAG, hold)
      // $x_1 * y$ is a formula, not emphasis.
      .replace(/(?<![\\$\p{L}\p{N}])\$(?=[^\s$])[^$]*?(?<=[^\s$])\$(?![\p{L}\p{N}$])/gu, hold)
      .replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (match, ticks, code) => hold("<code>" + code.replace(/^ (.*[^ ].*) $/, "$1") + "</code>"))
      // A backslash before a Markdown character gives the character itself.
      .replace(/\\(&(?:amp|lt|gt);|[\\`*_{}\[\]()#+\-.!|~])/g, (match, character) => hold(character))
      // An image is left as it is written, unless images were asked for and
      // its address is one the editor can fetch.
      .replace(/!\[([^\]]*)\]\(\s*((?:[^\s()]|\([^\s()]*\))*)(?:\s+(?:"[^"]*"|'[^']*'|&quot;.*?&quot;))?\s*\)/g, (match, alt, address) =>
        hold(withImages && /^https?:\/\/[^\s"<>]+$/i.test(NoteSearch.decode(address))
          ? `<img alt="${alt.replace(HELD, "").replace(/"/g, "&quot;")}" src="${address.replace(/"/g, "&quot;")}">`
          : match))
      .replace(/\[((?:[^\[\]]|\[[^\[\]]*\])+)\]\(\s*(&lt;.*?&gt;|(?:[^\s()]|\([^\s()]*\))+)(?:\s+(?:"[^"]*"|'[^']*'|&quot;.*?&quot;))?\s*\)/g, (match, label, address) => {
        address = address.replace(/^&lt;(.*)&gt;$/, "$1");
        if (!SAFE_LINK.test(NoteSearch.decode(address))) return match;
        return hold(`<a href="${address.replace(/"/g, "&quot;")}">`) + label + hold("</a>");
      })
      .replace(/&lt;((?:https?:\/\/|mailto:)[^\s<>]*?)&gt;/gi, (match, address) => hold(`<a href="${address.replace(/"/g, "&quot;")}">${address}</a>`))
      .replace(BARE_LINK, match => {
        // The punctuation that ends the sentence is not part of the address.
        let address = match, tail = "";
        for (;;) {
          let last = address[address.length - 1];
          let unmatched = last === ")" && address.split("(").length < address.split(")").length;
          if (!unmatched && !".,;:!?'\"*_~".includes(last)) break;
          tail = last + tail;
          address = address.slice(0, -1);
        }
        return /^https?:\/\/[^\s]/i.test(address) && address.length > 8
          ? hold(`<a href="${address.replace(/"/g, "&quot;")}">${address}</a>`) + tail
          : match;
      })
      .replace(/\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*/g, "<strong><em>$1</em></strong>")
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>")
      .replace(STRONG_UNDERSCORE, "<strong>$1</strong>")
      .replace(/(?<![*\\])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?!\*)/g, "<em>$1</em>")
      .replace(EM_UNDERSCORE, "<em>$1</em>")
      .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "<s>$1</s>");
    for (let before = null; before !== text;) {
      before = text;
      text = text.replace(HELD, (match, index) => held[index]);
    }
    return text;
  }

  function indentWidth(space) {
    let width = 0;
    for (let unit of space.match(/&nbsp;|[\s\S]/g) || []) width = unit === "\t" ? width + 4 - (width % 4) : width + 1;
    return width;
  }

  function cells(row) {
    return row.split(/(?<!\\)\|/).map(cell => cell.replace(/\\\|/g, "|").replace(new RegExp(`^${S}+|${S}+$`, "g"), ""));
  }

  function renderList(items) {
    let out = "", stack = [];
    let open = item => {
      out += item.ordered ? (item.number > 1 ? `<ol start="${item.number}">` : "<ol>") : "<ul>";
      stack.push(item);
    };
    let close = () => {
      out += "</li>" + (stack.pop().ordered ? "</ol>" : "</ul>");
    };
    for (let item of items) {
      // Out of the lists that were indented further than this item.
      while (stack.length > 1 && item.indent < stack[stack.length - 1].indent) close();
      let top = stack[stack.length - 1];
      if (!top) open(item);
      // Indented under the item above: a list of its own, inside that item.
      else if (item.indent >= top.indent + 2) open(item);
      else if (top.ordered !== item.ordered) {
        close();
        open(item);
      }
      else out += "</li>";
      out += "<li>" + item.parts.join("<br>");
    }
    while (stack.length) close();
    return out;
  }

  // A run of paragraphs read as lines of Markdown. Returns the formatted HTML,
  // or null when there was no Markdown in them.
  function convertRun(html, nodes) {
    let paragraphs = [], lines = [];
    for (let node of nodes) {
      let parts = [];
      if (node.text !== undefined) parts = node.text.split(/\r?\n/);
      else {
        let at = node.innerStart;
        for (let child of node.children) {
          if (child.name !== "br") continue;
          parts.push(html.slice(at, child.start));
          at = child.end;
        }
        parts.push(html.slice(at, node.innerEnd));
      }
      // The line break that ends a paragraph opens no further line.
      if (parts.length > 1 && LINE.blank.test(parts[parts.length - 1])) parts.pop();
      let paragraph = paragraphs.length;
      paragraphs.push({
        source: html.slice(node.start, node.end),
        open: node.text !== undefined ? "<p>" : html.slice(node.start, node.innerStart),
        lines: parts.length
      });
      for (let part of parts) lines.push({ html: part, paragraph });
    }

    let out = "", changed = false, open = null;
    let closeParagraph = () => {
      if (!open) return;
      let paragraph = paragraphs[open.paragraph];
      // Untouched from its first line to its last: it goes back as it was.
      if (!open.changed && open.parts.length === paragraph.lines) out += paragraph.source;
      else {
        out += paragraph.open + open.parts.join("<br>") + "</p>";
        changed = true;
      }
      open = null;
    };
    let block = text => {
      closeParagraph();
      out += text;
      changed = true;
    };
    let startsBlock = text => LINE.heading.test(text) || LINE.rule.test(text) || LINE.fence.test(text) || LINE.quote.test(text) || LINE.row.test(text);

    for (let index = 0; index < lines.length;) {
      let line = lines[index], text = line.html, match;

      if (LINE.blank.test(text) && paragraphs[line.paragraph].lines === 1) {
        // An empty paragraph, kept as the spacing it is.
        closeParagraph();
        out += paragraphs[line.paragraph].source;
        index++;
        continue;
      }

      if ((match = LINE.fence.exec(text))) {
        // Code is everything up to the matching fence; without one, the line is text.
        let end = index + 1;
        for (; end < lines.length; end++) {
          let closing = LINE.fence.exec(lines[end].html);
          if (closing && closing[1][0] === match[1][0] && closing[1].length >= match[1].length && !closing[2]) break;
        }
        if (end < lines.length) {
          block("<pre>" + lines.slice(index + 1, end).map(code => code.html).join("\n") + "</pre>");
          index = end + 1;
          continue;
        }
      }

      if ((match = LINE.heading.exec(text)) && match[2]) {
        block(`<h${match[1].length}>${inlineMarkdown(match[2])}</h${match[1].length}>`);
        index++;
        continue;
      }

      if (LINE.rule.test(text)) {
        block("<hr>");
        index++;
        continue;
      }

      if (LINE.quote.test(text)) {
        let groups = [[]];
        for (; index < lines.length && (match = LINE.quote.exec(lines[index].html)); index++) {
          // An empty quoted line starts a new paragraph inside the quotation.
          if (LINE.blank.test(match[1])) groups.push([]);
          else groups[groups.length - 1].push(inlineMarkdown(match[1]));
        }
        block("<blockquote>" + groups.filter(group => group.length).map(group => "<p>" + group.join("<br>") + "</p>").join("") + "</blockquote>");
        continue;
      }

      if ((match = LINE.row.exec(text)) && index + 1 < lines.length && LINE.divider.test(lines[index + 1].html) && lines[index + 1].html.includes("|")) {
        let head = cells(match[1]);
        let rule = cells(LINE.row.exec(lines[index + 1].html)?.[1] ?? lines[index + 1].html.replace(/^[^|]*\||\|[^|]*$/g, ""));
        if (head.length === rule.length) {
          let align = rule.map(mark => (/^:-+:$/.test(mark) ? "center" : /-:$/.test(mark) ? "right" : ""));
          let row = (tag, values) => "<tr>" + align.map((side, column) => {
            let value = inlineMarkdown(values[column] ?? "");
            return `<${tag}><p${side ? ` style="text-align: ${side}"` : ""}>${value}</p></${tag}>`;
          }).join("") + "</tr>";
          let body = row("th", head);
          for (index += 2; index < lines.length && (match = LINE.row.exec(lines[index].html)); index++) body += row("td", cells(match[1]));
          block("<table><tbody>" + body + "</tbody></table>");
          continue;
        }
      }

      if ((match = LINE.item.exec(text))) {
        let items = [], paragraph = line.paragraph;
        for (; index < lines.length; index++) {
          let current = lines[index].html;
          if ((match = LINE.item.exec(current)) && !LINE.rule.test(current)) {
            let content = match[3].replace(LINE.task, (mark, state) => (state === " " ? "☐ " : "☑ "));
            items.push({ indent: indentWidth(match[1]), ordered: /\d/.test(match[2]), number: parseInt(match[2], 10), parts: [inlineMarkdown(content)] });
            paragraph = lines[index].paragraph;
          }
          // A further line of the same paragraph belongs to the item above it.
          else if (lines[index].paragraph === paragraph && !LINE.blank.test(current) && !startsBlock(current)) {
            items[items.length - 1].parts.push(inlineMarkdown(current.replace(LINE.indent, "")));
          }
          else break;
        }
        block(renderList(items));
        continue;
      }

      let converted = inlineMarkdown(text);
      if (open?.paragraph !== line.paragraph) {
        closeParagraph();
        open = { paragraph: line.paragraph, parts: [], changed: false };
      }
      open.parts.push(converted);
      if (converted !== text) open.changed = true;
      index++;
    }
    closeParagraph();
    return changed ? out : null;
  }

  return {
    parse,

    // The note as Markdown text. Text that is already Markdown comes out as it
    // was typed: nothing is escaped.
    fromNote(html) {
      return join(blocks(parse(String(html ?? "")).children));
    },

    // The note with the Markdown of its plain paragraphs turned into headings,
    // lists, emphasis, links, quotations, code and tables. Everything else,
    // what is already formatted included, is copied as it stands.
    // images: also turn ![text](https://…) into an image.
    format(html, { images = false } = {}) {
      withImages = !!images;
      html = String(html ?? "");
      // The two characters this module uses as markers must be free.
      if (/[\uE000\uE001]/.test(html)) return { html, changed: false };
      let root = parse(html), box = root;
      let solid = root.children.filter(node => node.text === undefined || /\S/.test(node.text));
      // Zotero wraps a note in one <div> that carries its metadata.
      if (solid.length === 1 && solid[0].name === "div") box = solid[0];
      let out = "", cursor = 0, run = [], changed = false;
      let flush = () => {
        if (!run.length) return;
        let from = run[0].start, until = run[run.length - 1].end;
        let converted = convertRun(html, run);
        out += html.slice(cursor, from) + (converted ?? html.slice(from, until));
        if (converted !== null) changed = true;
        cursor = until;
        run = [];
      };
      for (let child of box.children) {
        if (child.text !== undefined && !/\S/.test(child.text)) continue;
        // Anything but space between two paragraphs, a comment say, parts them.
        if (run.length && /\S/.test(html.slice(run[run.length - 1].end, child.start))) flush();
        if (child.text !== undefined || child.name === "p") run.push(child);
        else flush();
      }
      flush();
      out += html.slice(cursor);
      return changed && out !== html ? { html: out, changed: true } : { html, changed: false };
    }
  };
})();
