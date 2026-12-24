import { strict as assert } from "node:assert";
import { test } from "node:test";
import { AdfNode, localImagePath, renderAdf, RenderOptions } from "../../src/render";

const text = (t: string, ...marks: AdfNode["marks"] & object): AdfNode => ({ type: "text", text: t, marks });
const node = (type: string, attrs: AdfNode["attrs"] = {}, ...content: AdfNode[]): AdfNode => ({
  type,
  attrs,
  content,
});
const p = (...content: AdfNode[]) => node("paragraph", {}, ...content);
const render = (content: AdfNode[], options?: RenderOptions) =>
  renderAdf({ type: "doc", content }, options);
const TOC = {
  extensionType: "com.atlassian.confluence.macro.core",
  extensionKey: "toc",
};

/** Asserts that the HTML holds each part, in this order. */
function has(html: string, ...parts: string[]): void {
  let at = 0;
  for (const part of parts) {
    const found = html.indexOf(part, at);
    assert.ok(found >= 0, `no ${part} after ${at} in ${html}`);
    at = found + part.length;
  }
}

test("renders text marks", () => {
  const link = { type: "link", attrs: { href: "https://example.com/a?b=1&c=2" } };
  const html = render([
    p(
      text("b", { type: "strong" }),
      text("i", { type: "em" }),
      text("s", { type: "strike" }),
      text("u", { type: "underline" }),
      text("2", { type: "subsup", attrs: { type: "sup" } }),
      text("c", { type: "code" }, link),
      text("x", { type: "textColor", attrs: { color: "#ff0000" } }),
      text("y", { type: "backgroundColor", attrs: { color: "#ffff00" } }),
      text("n", { type: "annotation", attrs: { id: "a" } }),
      text("?", { type: "future" }),
    ),
  ]);
  has(html, "<strong>b</strong>", "<em>i</em>", "<s>s</s>", "<u>u</u>", "<sup>2</sup>");
  has(html, '<a href="https://example.com/a?b=1&amp;c=2"', "<code>c</code></a>");
  has(html, "--fg:#ff0000", "--bg:#ffff00", 'class="annotation"', "Unsupported formatting: future");
});

test("renders lists, tasks and decisions", () => {
  const item = (...c: AdfNode[]) => node("listItem", {}, ...c);
  has(
    render([node("orderedList", { order: 3 }, item(p(text("a")), node("bulletList", {}, item(p(text("b"))))))]),
    '<ol start="3"><li><p>a</p><ul><li><p>b</p></li></ul></li></ol>',
  );
  const tasks = render([
    node("taskList", {}, node("taskItem", { state: "DONE" }, text("a")), node("taskItem", { state: "TODO" }, p(text("b")))),
  ]);
  has(tasks, "disabled checked", "<div>a</div>", 'aria-label="To do"', "<p>b</p>");
  has(
    render([node("decisionList", {}, node("decisionItem", { state: "DECIDED" }, text("d")), node("decisionItem", { state: "UNDECIDED" }, text("u")))]),
    'class="decision decided"', "<div>d</div>", 'class="decision"', "<div>u</div>",
  );
});

test("renders panels, expands and layouts", () => {
  for (const [type, cls] of [["info", "info"], ["note", "note"], ["tip", "success"], ["success", "success"], ["warning", "warning"], ["error", "error"]]) {
    has(render([node("panel", { panelType: type }, p(text("x")))]), `panel panel-${cls}`, "<p>x</p>");
  }
  has(
    render([node("panel", { panelType: "custom", panelColor: "#deebff", panelIcon: ":rocket:" }, p(text("x")))]),
    "panel-custom tinted", "--bg:#deebff", "🚀", "<p>x</p>",
  );
  has(render([node("panel", { panelType: "constructor" }, p(text("x")))]), "Unknown panel type: constructor", "x");
  has(render([node("expand", { title: "T" }, p(text("x")))]), "<details", "<summary>T</summary>", "<p>x</p>");
  has(
    render([node("layoutSection", {}, node("layoutColumn", { width: 66.6 }, p(text("x"))), node("layoutColumn", { width: 33.3, valign: "middle" }))]),
    "flex:66.6 1 0", "<p>x</p>", "flex:33.3 1 0;justify-content:center",
  );
});

test("renders tables", () => {
  const html = render([
    node(
      "table",
      { isNumberColumnEnabled: true, width: 900 },
      node("caption", {}, text("C")),
      node("tableRow", {}, node("tableHeader", { colspan: 2, colwidth: [100, 200] }, p(text("H")))),
      node("tableRow", {}, node("tableCell", { rowspan: 2, background: "#e6fcff", valign: "bottom" }, p(text("A"))), node("tableCell")),
    ),
  ]);
  has(html, "--width:900px", '<col style="width:100px"><col style="width:200px">', '<td class="row-number"></td><th colspan="2">');
  has(html, '<td class="row-number">1</td><td rowspan="2" class="tinted" style="--bg:#e6fcff;vertical-align:bottom;">');
  has(html, 'class="table-caption">C<');
});

test("renders inline nodes", () => {
  const html = render([
    p(
      node("status", { text: "Done", color: "green" }),
      node("date", { timestamp: "1798675200000" }),
      node("mention", { id: "1", text: "Alice" }),
      node("mention", { id: "2", text: "@Bob" }),
      node("emoji", { shortName: ":tada:" }),
      node("emoji", { shortName: ":x-y:", id: "1f468-1f3fb" }),
      node("emoji", { shortName: ":ours:", id: "e67c-uuid" }),
      node("placeholder", { text: "Type" }),
      node("hardBreak"),
      node("inlineCard", { url: "https://example.com/x" }),
    ),
  ]);
  has(html, "status-green", ">Done<", "Dec 31, 2026", ">@Alice<", ">@Bob<", "🎉", "👨🏻", ">:ours:<", ">Type<", "<br>", 'href="https://example.com/x"');
});

test("renders code with line numbers unless they are hidden", () => {
  has(render([node("codeBlock", { language: "js" }, text("a < b\n\nc"))]), 'class="code numbered" title="js"', "a &lt; b\n</span>", ">c\n");
  has(render([node("codeBlock", { hideLineNumbers: true, wrap: true }, text("a"))]), 'class="code wrap"');
});

test("renders block marks", () => {
  const marked = (type: string, attrs: object, n: AdfNode): AdfNode => ({ ...n, marks: [{ type, attrs: { ...attrs } }] });
  has(render([marked("alignment", { align: "center" }, p())]), '<p class="align-center"><br class="empty"></p>');
  has(render([marked("indentation", { level: 2 }, p())]), "margin-left:60px;");
  has(render([marked("fontSize", { fontSize: "small" }, p())]), '<p class="small">');
  has(render([marked("breakout", { mode: "wide", width: 760 }, node("rule"))]), '<hr class="breakout" style="--width:760px;">');
});

test("shows external and local images, and labels attachments", () => {
  const media = (attrs: AdfNode["attrs"]) => node("mediaSingle", { layout: "center", width: 50 }, node("media", attrs), node("caption", {}, text("cap")));
  has(render([media({ type: "external", url: "https://example.com/a.png", alt: "A" })]), "width:50%", '<img src="https://example.com/a.png" alt="A">', "<figcaption>cap</figcaption>");
  const resolveImage = (path: string) => `vscode://${path}`;
  has(render([media({ type: "external", url: "./img/a%20b.png" })], { resolveImage }), 'src="vscode://./img/a b.png"');
  for (const [attrs, ...shown] of [
    [{ type: "file", id: "UUID", collection: "C", alt: "Plan" }, "Attachment: Plan", "UUID"],
    [{ type: "external", url: "attachment:foo.png" }, "Attachment", "foo.png"],
    [{ type: "external", url: "./a.png" }, "Image not shown", "./a.png"],
  ] as [AdfNode["attrs"], ...string[]][]) {
    const html = render([media(attrs)]);
    has(html, ...shown);
    assert.ok(!html.includes("<img"), html);
  }
});

test("shows cards without fetching them", () => {
  has(render([node("blockCard", { url: "https://example.com/p" })]), 'class="card"', 'href="https://example.com/p"', "example.com");
  has(render([node("embedCard", { url: "https://example.com/v", layout: "center", width: 80 })]), "width:80%", "not loaded in the preview");
  has(render([node("blockCard", { datasource: { id: "i", parameters: { jql: "project = A" } } })]), "project = A");
  has(render([node("blockCard", {})]), "Card without an address");
});

test("builds the table of contents from the headings", () => {
  const h = (level: number, t: string) => node("heading", { level }, text(t));
  const toc = node("extension", { ...TOC, parameters: { macroParams: { maxLevel: { value: "2" } } } });
  const html = render([toc, h(1, "One"), h(2, "Same"), h(3, "Deep"), h(2, "Same"), h(1, "Two")]);
  has(
    html,
    '<ul><li><a href="#h-one">One</a><ul><li><a href="#h-same">Same</a></li><li><a href="#h-same-1">Same</a></li></ul></li><li><a href="#h-two">Two</a></li></ul></nav>',
    '<h2 id="h-same">',
    '<h2 id="h-same-1">',
  );
  assert.equal(html.split(">Deep<").length, 2);
  has(render([toc]), "no headings");
  has(render([p(text("x", { type: "link", attrs: { href: "#Some%20Heading" } })), h(1, "Some heading")]), 'href="#h-some-heading"', 'id="h-some-heading"');
});

test("labels macros, and keeps their bodies", () => {
  has(render([node("extension", { extensionKey: "jira", parameters: { macroParams: { jql: { value: "a=1" } } } })]), "Macro: jira", "jql: a=1");
  has(render([node("bodiedExtension", { extensionKey: "excerpt" }, p(text("body")))]), "Macro: excerpt", "<p>body</p>");
  has(render([p(node("inlineExtension", { extensionKey: "anchor", parameters: { macroParams: { "": { value: "top" } } } }))]), 'id="h-top"', "anchor: top");
});

test("never drops a node it does not know", () => {
  has(render([node("future", { a: 1 }, p(text("inside")))]), "Unsupported content: future", "{&quot;a&quot;:1}", "<p>inside</p>");
  has(render([p(node("futureInline", {}, text("inside")))]), "Unsupported content: futureInline (inside)");
  has(render([node("panel", { panelType: "info" }, node("expand", { title: "bad" }, p(text("x"))))]), "panel-info", "<summary>bad</summary>", "<p>x</p>");
});

test("shows the title", () => {
  has(render([], { title: "A <b>", subtitle: "K-1" }), "K-1", '<h1 class="page-title">A &lt;b&gt;</h1>');
});

// ---- Hostile documents ----

const EVIL = `"><img src=x onerror=alert(1)>'\`<script>alert(1)</script>`;

test("escapes hostile text in every node and attribute", () => {
  const types = [
    "paragraph", "heading", "bulletList", "orderedList", "listItem", "taskList", "taskItem", "blockTaskItem",
    "decisionList", "decisionItem", "blockquote", "codeBlock", "rule", "panel", "expand", "nestedExpand",
    "layoutSection", "layoutColumn", "table", "tableRow", "tableHeader", "tableCell", "caption", "mediaSingle",
    "mediaGroup", "media", "mediaInline", "blockCard", "embedCard", "extension", "bodiedExtension",
    "multiBodiedExtension", "extensionFrame", "inlineExtension", "text", "hardBreak", "emoji", "status", "date",
    "mention", "inlineCard", "placeholder", EVIL,
  ];
  const names = [
    "text", "title", "url", "alt", "id", "color", "background", "panelType", "panelColor", "panelIcon",
    "panelIconText", "panelIconId", "language", "layout", "valign", "width", "height", "level", "order", "state",
    "timestamp", "shortName", "extensionKey", "extensionType", "parameters", "colspan", "rowspan", "colwidth",
    "widthType", "style", "localId", "data", "datasource", "collection", "mode", "align", "size", "href", "type",
    "fontSize", "annotationType",
  ];
  const markTypes = [
    "link", "border", "textColor", "backgroundColor", "alignment", "indentation", "breakout", "fontSize", "subsup",
    "annotation", "code", EVIL,
  ];
  const values: unknown[] = [
    EVIL,
    `https://example.com/${EVIL}`,
    `#fff;background:url(https://evil)`,
    { url: EVIL, name: EVIL, value: EVIL, macroParams: { [EVIL]: { value: EVIL } }, jql: EVIL, parameters: { jql: EVIL } },
    [EVIL],
    null,
    1e999,
    -1,
  ];
  let checked = 0;
  for (const value of values) {
    const attrs = Object.fromEntries(names.map((n) => [n, value]));
    const marks = markTypes.map((type) => ({ type, attrs }));
    for (const type of types) {
      for (const extra of [{}, { panelType: "custom" }, { extensionKey: "toc" }, { extensionKey: "inline-external-image" }]) {
        const n = {
          type, attrs: { ...attrs, ...extra }, marks, text: EVIL,
          content: [{ type: "text", text: EVIL, marks }, { type, attrs, marks, text: EVIL }],
        };
        const html = render([n, p(n)], { title: EVIL, subtitle: EVIL, resolveImage: (x) => x });
        checkSafe(html, `${type} ${JSON.stringify(value)}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 1000);
});

/** Tokenises our own HTML strictly: anything unexpected in it is a failure. */
function checkSafe(html: string, what: string): void {
  const TAGS = new Set(
    ("a br code col colgroup details div em figcaption figure h1 h2 h3 h4 h5 h6 hr img input li nav ol p path pre " +
      "rect circle s span strong sub summary sup svg table tbody td th tr u ul blockquote").split(" "),
  );
  const ATTRS = new Set(
    ("alt aria-hidden aria-label checked class colspan cx cy d disabled height href id r rowspan rx src start style " +
      "title type viewBox width x y").split(" "),
  );
  const rest = html.replace(/<\/?([a-z0-9]+)((?: [a-zA-Z-]+(?:="[^"<>]*")?)*)\/?>/g, (_, tag: string, attrs: string) => {
    assert.ok(TAGS.has(tag), `${what}: <${tag}>`);
    for (const [, name, value = ""] of attrs.matchAll(/ ([a-zA-Z-]+)(?:="([^"]*)")?/g)) {
      assert.ok(ATTRS.has(name), `${what}: attribute ${name}`);
      if (name === "href") assert.match(value, /^(https?:|mailto:|#h-)/, what);
      if (name === "src") assert.match(value, /^https:/, what);
      if (name === "style") assert.match(value, /^(?:[a-z-]+:[a-z0-9#%. -]+;?)+$/i, what);
    }
    return "";
  });
  assert.ok(!/[<>"]/.test(rest), `${what}: stray markup in ${rest}`);
}

test("follows no address with another scheme", () => {
  for (const href of [
    "javascript:alert(1)", " JaVaScRiPt:alert(1)", "java\nscript:alert(1)", "\u0001javascript:alert(1)",
    "data:text/html,x", "vbscript:x", "file:///etc/passwd", "command:workbench.action.quit",
    "vscode://x/y", "//evil.example", "/wiki/x", "./other.md",
  ]) {
    const html = render([
      p(text("t", { type: "link", attrs: { href } }), node("inlineCard", { url: href })),
      node("blockCard", { url: href }),
      node("mediaSingle", {}, node("media", { type: "external", url: href })),
    ]);
    assert.ok(!/ (href|src)=/.test(html), `${href}: ${html}`);
    has(html, "Not followed in the preview");
  }
});

test("asks only for images inside the document's folders", () => {
  for (const path of [
    "/etc/a.png", "\\\\host\\a.png", "%2Fetc%2Fa.png", "file:///a.png", "C:/a.png", "C%3A/a.png", "http://x/a.png",
    "a\0.png", "secret.txt", ".env", "a.png/../secret",
  ]) {
    assert.equal(localImagePath(path), undefined, path);
  }
  assert.equal(localImagePath("img/a%20b.PNG?raw=1#x"), "img/a b.PNG");
  // The caller checks these against the folder.
  assert.equal(localImagePath("%2e%2e/a.png"), "../a.png");
});

test("does not multiply tables of contents by headings", () => {
  const toc = { type: "extension", attrs: { extensionType: "com.atlassian.confluence.macro.core", extensionKey: "toc" } };
  const heading = { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "a" }] };
  const html = renderAdf({
    type: "doc",
    content: [...Array(2000).fill(0).map(() => ({ ...toc })), ...Array(2000).fill(0).map(() => ({ ...heading }))],
  });
  assert.equal(html.split('<nav class="toc"').length - 1, 5);
  assert.ok(html.length < 1_000_000, String(html.length));
});

test("numbers many repeats of one heading quickly and apart", () => {
  const content = Array.from({ length: 20_000 }, () => ({
    type: "heading",
    attrs: { level: 1 },
    content: [{ type: "text", text: "a" }],
  }));
  const started = Date.now();
  const html = renderAdf({ type: "doc", content });
  assert.ok(Date.now() - started < 2000);
  assert.equal(new Set(html.match(/id="[^"]*"/g)).size, 20_000);
});
