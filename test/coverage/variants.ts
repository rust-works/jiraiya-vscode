// One document for each value of each attribute that the specification gives,
// with the HTML that has to show it. An attribute with nothing to see, such as
// a `localId`, is here too: the preview must accept it.
import { AdfNode } from "../../src/render";
import { Case, Marks, word } from "./build";

export interface Variant extends Case {
  /** Parts that the HTML must hold. */
  shows: string[];
}

type Attrs = AdfNode["attrs"];
const FILE = { type: "file", id: "0f6c2a1e-1111-2222-3333-444455556666", collection: "c" };
const IMAGE = { type: "external", url: "https://example.com/a.png" };
const MACRO = { extensionType: "com.example", extensionKey: "demo" };
const CORE = { extensionType: "com.atlassian.confluence.macro.core" };
const LAYOUTS = ["center", "wide", "full-width", "wrap-left", "wrap-right", "align-start", "align-end"];
const breakout = (layout: string) => (layout === "wide" ? " wide" : layout === "full-width" ? " full" : " ");

const node = (type: string, attrs?: Attrs, ...content: AdfNode[]): AdfNode => ({
  type,
  ...(attrs && { attrs }),
  ...(content.length > 0 && { content }),
});
const marked = (n: AdfNode, ...marks: Marks): AdfNode => ({ ...n, marks });
const text = (...marks: Marks): AdfNode =>
  marks.length > 0 ? marked({ type: "text", text: word() }, ...marks) : { type: "text", text: word() };
const p = (...content: AdfNode[]) => node("paragraph", undefined, ...(content.length > 0 ? content : [text()]));
const macro = (params: Record<string, string>) => ({
  parameters: { macroParams: Object.fromEntries(Object.entries(params).map(([k, value]) => [k, { value }])) },
});

export function variants(): Variant[] {
  const all: Variant[] = [];
  const add = (name: string, content: AdfNode | AdfNode[], ...shows: string[]) =>
    all.push({ name, adf: { version: 1, type: "doc", content: [content].flat() } as AdfNode, shows });
  const inline = (name: string, content: AdfNode, ...shows: string[]) => add(name, p(text(), content, text()), ...shows);

  // Blocks
  for (let level = 1; level <= 6; level++) add(`heading ${level}`, node("heading", { level }, text()), `<h${level} `);
  add("heading empty", node("heading", { level: 1 }), "<h1 ");
  add("paragraph empty", node("paragraph"), "<p><br class=\"empty\"></p>");
  add("paragraph localId", node("paragraph", { localId: "x" }, text()));
  add("paragraph spaces", p({ type: "text", text: " a  b\tc" }), "<p> a  b\tc</p>");
  add("paragraph newline", p({ type: "text", text: "a\nb" }), "a\nb");
  add("hardBreak last", p(text(), node("hardBreak")), "<br></p>");
  add("hardBreak twice", p(text(), node("hardBreak"), node("hardBreak"), text()), "<br><br>");
  for (const [order, start] of [[0, "0"], [1, "1"], [5, "5"]] as const) {
    add(`orderedList ${order}`, node("orderedList", { order }, node("listItem", {}, p())), `<ol start="${start}">`);
  }
  for (const state of ["TODO", "DONE"]) {
    const shows = state === "DONE" ? 'disabled checked aria-label="Done"' : 'disabled aria-label="To do"';
    add(`taskItem ${state}`, node("taskList", { localId: "l" }, node("taskItem", { localId: "i", state }, text())), shows);
    add(
      `blockTaskItem ${state}`,
      node("taskList", { localId: "l" }, node("blockTaskItem", { localId: "i", state }, p(), p())), shows,
    );
  }
  for (const [state, cls] of [["DECIDED", "decision decided"], ["UNDECIDED", "decision"]]) {
    add(
      `decisionItem ${state}`,
      node("decisionList", { localId: "l" }, node("decisionItem", { localId: "i", state }, text())),
      `<li class="${cls}"`,
    );
  }
  for (const [attrs, ...shows] of [
    [{ language: "rust" }, 'class="code numbered" title="rust"'],
    [{}, '<pre class="code numbered">'],
    [{ language: "" }, '<pre class="code numbered">'],
    [{ wrap: true }, "numbered wrap"],
    [{ wrap: false }, 'numbered"'],
    [{ hideLineNumbers: true }, '<pre class="code">'],
    [{ hideLineNumbers: false }, "numbered"],
    [{ uniqueId: "u", localId: "l" }, "numbered"],
  ] as [Attrs, ...string[]][]) {
    add(`codeBlock ${JSON.stringify(attrs)}`, node("codeBlock", attrs, text()), ...shows);
  }
  add("codeBlock empty", node("codeBlock", { language: "text" }), '<span class="line">\n</span>');
  add("codeBlock fences", node("codeBlock", {}, { type: "text", text: "```\n:::panel\n~~~" }), '<span class="line">:::panel\n');

  // Panels
  for (const [panelType, cls] of [
    ["info", "info"], ["note", "note"], ["tip", "success"], ["warning", "warning"], ["success", "success"],
    ["error", "error"], ["custom", "custom"],
  ]) {
    add(`panel ${panelType}`, node("panel", { panelType }, p()), `panel panel-${cls} `);
  }
  const custom = { panelType: "custom", panelColor: "#e6fcff" };
  add("panel colour", node("panel", custom, p()), "tinted", "--bg:#e6fcff");
  for (const [name, attrs] of Object.entries({
    text: { panelIcon: ":rocket:", panelIconId: "1f680", panelIconText: "🚀" },
    name: { panelIcon: ":rocket:" },
    id: { panelIconId: "1f680" },
    character: { panelIconText: "🚀" },
  })) {
    add(`panel icon ${name}`, node("panel", { ...custom, ...attrs }, p()), '<span class="icon">🚀</span>');
  }
  add("panel own icon", node("panel", { ...custom, panelIcon: ":ours:", panelIconId: "uuid-x" }, p()), 'class="icon icon-name">:ours:<');

  // Expands and layouts
  for (const type of ["expand", "nestedExpand"]) {
    const wrap = (n: AdfNode) => (type === "expand" ? n : node("expand", { title: "outer" }, n));
    add(`${type} title`, wrap(node(type, { title: "A \"b\" <c>", localId: "x" }, p())), "<summary>A &quot;b&quot; &lt;c&gt;</summary>");
    add(`${type} no title`, wrap(node(type, {}, p())), "<summary>Click here to expand...</summary>");
  }
  for (let n = 1; n <= 6; n++) {
    const width = Number((100 / n).toFixed(2));
    add(
      `layoutSection ${n}`,
      node("layoutSection", undefined, ...Array.from({ length: n }, () => node("layoutColumn", { width }, p()))),
      `flex:${width} 1 0`,
    );
  }
  for (const [valign, css] of [["top", "flex-start"], ["middle", "center"], ["bottom", "flex-end"]]) {
    add(
      `layoutColumn ${valign}`,
      node("layoutSection", undefined, node("layoutColumn", { width: 30, valign }, p()), node("layoutColumn", { width: 70, localId: "x" }, p())),
      `justify-content:${css}`,
    );
  }

  // Tables
  const row = (...cells: AdfNode[]) => node("tableRow", undefined, ...cells);
  const cell = (attrs?: Attrs) => node("tableCell", attrs, p());
  const head = (attrs?: Attrs) => node("tableHeader", attrs, p());
  const table = (attrs: Attrs, ...rows: AdfNode[]) =>
    node("table", attrs, ...(rows.length > 0 ? rows : [row(head(), head()), row(cell(), cell())]));
  for (const layout of ["default", "center", "align-start", "align-end", "wide", "full-width"]) {
    const cls = { wide: "wide", "full-width": "full", "align-start": "at-start", "align-end": "at-end" }[layout] ?? "";
    add(`table ${layout}`, table({ layout }), `class="table${cls && ` ${cls}`}"`);
    const own = layout.startsWith("align") ? ` ${cls}` : "";
    add(`table ${layout} width`, table({ layout, width: 500 }), `class="table breakout${own}" style="--width:500px"`);
  }
  add("table numbered", table({ isNumberColumnEnabled: true }), '<td class="row-number"></td>', '<td class="row-number">1</td>');
  add("table not numbered", table({ isNumberColumnEnabled: false }));
  for (const displayMode of ["default", "fixed"]) add(`table display ${displayMode}`, table({ displayMode, localId: "x" }));
  add("table fragment", marked(table({}), { type: "fragment", attrs: { localId: "f", name: "n" } }));
  add("table caption", node("table", {}, row(head()), row(cell()), node("caption", undefined, text())), 'class="table-caption"');
  add("table row localId", node("table", {}, node("tableRow", { localId: "r" }, cell())));
  add("table header column", table({}, row(head(), head()), row(head(), cell())), "<tr><th", "</th><td");
  for (const make of [cell, head]) {
    const name = make === cell ? "tableCell" : "tableHeader";
    add(`${name} spans`, table({}, row(make({ colspan: 2 }), make()), row(make({ rowspan: 2 }), make(), make()), row(make(), make())), 'colspan="2"', 'rowspan="2"');
    add(`${name} background`, table({}, row(make({ background: "#e6fcff" }))), 'class="tinted" style="--bg:#e6fcff;"');
    for (const valign of ["top", "middle", "bottom"]) {
      add(`${name} ${valign}`, table({}, row(make({ valign }))), `vertical-align:${valign}`);
    }
    add(
      `${name} colwidth`,
      table({}, row(make({ colspan: 2, colwidth: [120, 200] }), make({ colwidth: [80] }), make())),
      '<col style="width:120px"><col style="width:200px"><col style="width:80px"><col>',
    );
    add(
      `${name} border`,
      table({}, row(marked(make(), { type: "border", attrs: { color: "#ff0000", size: 3 } }))),
      "border:3px solid #ff0000",
    );
    add(`${name} empty`, table({}, row(node(name, {}), node(name, {}, node("paragraph")))));
  }

  // Images and files
  const single = (attrs: Attrs, media: AdfNode, ...rest: AdfNode[]) => node("mediaSingle", attrs, media, ...rest);
  const center = { layout: "center" };
  for (const layout of LAYOUTS) {
    for (const [size, css] of [[{}, ""], [{ width: 40 }, "width:40%"], [{ width: 300, widthType: "pixel" }, "width:300px"], [{ width: 50, widthType: "pixel" }, "width:50px"]] as const) {
      add(`mediaSingle ${layout} ${css}`, single({ layout, ...size }, node("media", { ...IMAGE, alt: "alt" })), `media-${layout}${breakout(layout)}`, css);
    }
  }
  for (const [name, attrs, ...shows] of [
    ["external", { ...IMAGE, alt: "A [b]", width: 80, height: 60 }, 'alt="A [b]" width="80" height="60"'],
    ["external no alt", IMAGE, 'alt=""'],
    ["file", { ...FILE, alt: "plan" }, "Attachment: plan", FILE.id],
    ["file no alt", { ...FILE, width: 80, height: 60, occurrenceKey: "k" }, ">Attachment<", "max-width:80px"],
    ["link", { ...FILE, type: "link", alt: "plan" }, "Attachment: plan"],
    ["attachment", { type: "external", url: "attachment:plan.png" }, "Attachment", ">plan.png<"],
    ["local", { type: "external", url: "img/plan.png", alt: "plan" }, "Image not shown: plan", ">img/plan.png<"],
  ] as [string, Attrs, ...string[]][]) {
    add(`media ${name}`, single(center, node("media", attrs)), ...shows);
    if (name !== "local" && name !== "attachment") add(`media ${name} in group`, node("mediaGroup", undefined, node("media", attrs), node("media", attrs)), ...shows);
  }
  const link = { type: "link", attrs: { href: "https://example.com/link" } };
  const comment = { type: "annotation", attrs: { id: "a1", annotationType: "inlineComment" } };
  const border = { type: "border", attrs: { color: "#ff0000", size: 2 } };
  for (const attrs of [{ ...FILE, alt: "plan" }, IMAGE]) {
    for (const [name, marks, ...shows] of [
      ["link", [link], 'class="media-link"', 'href="https://example.com/link"'],
      ["comment", [comment], 'class="annotation '],
      ["border", [border], "border:2px solid #ff0000"],
      ["border colour", [{ ...border, attrs: { color: "#091e4224", size: 1 } }], "border:1px solid #091e4224"],
      ["all marks", [link, comment, { ...comment, attrs: { ...comment.attrs, id: "a2" } }, border], "media-link", "annotation", "border:2px"],
    ] as [string, Marks, ...string[]][]) {
      add(`media ${attrs.type} ${name}`, single(center, marked(node("media", attrs), ...marks)), ...shows);
    }
    // A caption may hold links of its own, which cannot be in the image's link.
    const caption = node("caption", { localId: "c" }, text(), text(link), node("inlineCard", { url: `https://example.com/${word()}` }));
    add(`mediaSingle ${attrs.type} link, caption`, marked(single(center, node("media", attrs), caption), link), 'class="media-link"', "<figcaption>");
    add(`mediaSingle ${attrs.type} two links`, marked(single(center, marked(node("media", attrs), link)), link), 'class="media-link"');
  }

  // Cards
  const datasource = { id: "i", parameters: { cloudId: "c", jql: "project = ABC" }, views: [{ type: "table", properties: { columns: [{ key: "key" }] } }] };
  const data = { "@type": "Document", name: "Linked page", url: "https://example.com/d" };
  add("blockCard data", node("blockCard", { data }), "Linked page", 'href="https://example.com/d"');
  add("blockCard localId", node("blockCard", { url: "https://example.com/x", localId: "l" }));
  add("blockCard datasource", node("blockCard", { datasource }), "project = ABC");
  add("blockCard datasource url", node("blockCard", { url: "https://example.com/x", datasource }), "project = ABC", 'href="https://example.com/x"');
  add("blockCard datasource width", node("blockCard", { datasource, width: 900, layout: "center" }), "--width:900px");
  for (const layout of LAYOUTS) {
    add(`blockCard ${layout}`, node("blockCard", { datasource, layout }), `block-card${breakout(layout)}"`);
    add(`embedCard ${layout}`, node("embedCard", { url: "https://example.com/x", layout }), `embed media-${layout}${breakout(layout)}`);
  }
  add("embedCard sizes", node("embedCard", { url: "https://example.com/x", layout: "center", width: 60, originalWidth: 800, originalHeight: 400 }), "width:60%");
  inline("inlineCard data", node("inlineCard", { data }), "Linked page", 'href="https://example.com/d"');
  inline("inlineCard localId", node("inlineCard", { url: "https://example.com/x", localId: "l" }), 'href="https://example.com/x"');

  // Macros
  for (const layout of ["default", "wide", "full-width"]) {
    const cls = `placeholder${breakout(layout).trimEnd()}`;
    add(`extension ${layout}`, node("extension", { ...MACRO, layout }), `class="${cls}"`);
    add(`bodiedExtension ${layout}`, node("bodiedExtension", { ...MACRO, layout }, p()), `class="${cls}"`);
    add(`multiBodiedExtension ${layout}`, node("multiBodiedExtension", { ...MACRO, layout }, node("extensionFrame", undefined, p()), node("extensionFrame", undefined, p())), `class="${cls}"`);
  }
  add("multiBodiedExtension empty", node("multiBodiedExtension", MACRO), "Macro: demo");
  add("extension parameters", node("extension", { ...MACRO, ...macro({ jql: "a = 1" }), localId: "l" }), "jql: a = 1");
  add("extension other parameters", node("extension", { ...MACRO, parameters: { a: "b" } }), "{&quot;a&quot;:&quot;b&quot;}");
  add("extension text", node("extension", { ...MACRO, text: word() }));
  const toc = { ...CORE, extensionKey: "toc" };
  const headings = [1, 2, 3, 2].map((level) => node("heading", { level }, text()));
  add("extension toc", [node("extension", toc), ...headings], '<nav class="toc"');
  add("extension toc levels", [node("extension", { ...toc, ...macro({ minLevel: "2", maxLevel: "2" }) }), ...headings], '<nav class="toc"');
  inline("inlineExtension text", node("inlineExtension", { ...MACRO, text: "shown", localId: "l" }), "demo: shown");
  inline("inlineExtension no text", node("inlineExtension", MACRO), "Macro: demo");
  inline("inlineExtension anchor", node("inlineExtension", { ...CORE, extensionKey: "anchor", ...macro({ "": "top" }) }), 'id="h-top"');
  inline(
    "inlineExtension image",
    node("inlineExtension", {
      extensionType: "com.atlassian.confluence.migration", extensionKey: "inline-external-image",
      parameters: { alt: "logo", height: "20", src: "https://example.com/logo.png", width: "30" },
    }),
    'src="https://example.com/logo.png" alt="logo" width="30"',
  );

  // Inline nodes
  for (const color of ["neutral", "purple", "blue", "red", "yellow", "green"]) {
    inline(`status ${color}`, node("status", { text: word(), color }), `status status-${color}"`);
  }
  inline("status colour", node("status", { text: word(), color: "#aB12Cd" }), "--bg:#aB12Cd");
  inline("status mixedCase", node("status", { text: "Mixed", color: "blue", style: "mixedCase", localId: "l" }), 'mixed">Mixed<');
  inline("status brackets", node("status", { text: "[A] b]", color: "blue", style: "bold" }), ">[A] b]<");
  inline("date", node("date", { timestamp: "1776211200000", localId: "l" }), ">Apr 15, 2026<");
  inline("date before 1970", node("date", { timestamp: "-86400000" }), ">Dec 31, 1969<");
  for (const userType of ["DEFAULT", "SPECIAL", "APP", "TEAM"]) {
    inline(`mention ${userType}`, node("mention", { id: "abc", text: "@Alice", userType, accessLevel: "CONTAINER" }), ">@Alice<");
  }
  inline("mention no text", node("mention", { id: "abc" }), ">@abc<");
  inline("mention empty text", node("mention", { id: "abc", text: "" }), ">@abc<");
  inline("emoji character", node("emoji", { shortName: ":x:", id: "274c", text: "❌" }), ">❌<");
  inline("emoji id", node("emoji", { shortName: ":man:", id: "1f468-1f3fb" }), ">👨🏻<");
  inline("emoji name", node("emoji", { shortName: ":fire:" }), ">🔥<");
  inline("emoji own", node("emoji", { shortName: ":ours:", id: "uuid-1" }), ">:ours:<");
  inline("placeholder", node("placeholder", { text: "Type something...", localId: "l" }), ">Type something...<");
  for (const type of ["file", "image", "link", undefined]) {
    inline(
      `mediaInline ${type}`,
      node("mediaInline", { ...FILE, ...{ type }, alt: word(), width: 40, height: 30, occurrenceKey: "k", localId: "l", data: { a: 1 } }),
      'class="file-inline"',
    );
  }
  inline("mediaInline external", node("mediaInline", { ...IMAGE, alt: "logo", width: 40, height: 30 }), 'class="inline-image"', 'width="40" height="30"');
  for (const attrs of [FILE, IMAGE]) {
    for (const [name, m, show] of [["link", link, 'href="https://example.com/link"'], ["comment", comment, 'class="annotation"'], ["border", border, "border:2px solid #ff0000"]] as const) {
      inline(`mediaInline ${attrs.type} ${name}`, marked(node("mediaInline", attrs), m), show);
    }
  }

  // Marks
  for (const type of ["sub", "sup"]) inline(`subsup ${type}`, text({ type: "subsup", attrs: { type } }), `<${type}>`);
  inline("textColor", text({ type: "textColor", attrs: { color: "#0747a6" } }), "--fg:#0747a6");
  inline("backgroundColor", text({ type: "backgroundColor", attrs: { color: "#fedec8" } }), "--bg:#fedec8");
  inline("two comments", text(comment, { ...comment, attrs: { ...comment.attrs, id: "a2" } }), "annotation");
  for (const [href, show] of [
    ["https://example.com/a?b=1&c=2", 'href="https://example.com/a?b=1&amp;c=2"'],
    ["mailto:a@example.com", 'href="mailto:a@example.com"'],
    ["#Some Heading", 'href="#h-some-heading"'],
    ["/browse/ENG-1", "Not followed in the preview: /browse/ENG-1"],
    ["tel:5551234567", "Not followed in the preview: tel:5551234567"],
  ]) {
    inline(`link ${href}`, text({ type: "link", attrs: { href } }), show);
  }
  inline("link title", text({ type: "link", attrs: { href: "https://example.com/x", title: "The title" } }), 'title="The title"');
  for (const [align, cls] of [["start", "start"], ["left", "start"], ["center", "center"], ["end", "end"], ["right", "end"]]) {
    for (const type of ["paragraph", "heading"]) {
      add(`${type} ${align}`, marked(node(type, type === "heading" ? { level: 2 } : undefined, text()), { type: "alignment", attrs: { align } }), `class="align-${cls}"`);
    }
  }
  for (let level = 1; level <= 6; level++) {
    add(`indentation ${level}`, marked(p(), { type: "indentation", attrs: { level } }), `margin-left:${level * 30}px`);
    add(`heading indentation ${level}`, marked(node("heading", { level: 2 }, text()), { type: "indentation", attrs: { level } }), `margin-left:${level * 30}px`);
  }
  add("fontSize", marked(p(), { type: "fontSize", attrs: { fontSize: "small" } }), 'class="small"');
  const blocks: [string, () => AdfNode][] = [
    ["codeBlock", () => node("codeBlock", {}, text())],
    ["expand", () => node("expand", { title: "t" }, p())],
    ["layoutSection", () => node("layoutSection", undefined, node("layoutColumn", { width: 50 }, p()), node("layoutColumn", { width: 50 }, p()))],
    ["panel", () => node("panel", { panelType: "info" }, p())],
    ["rule", () => node("rule")],
    ["syncBlock", () => node("syncBlock", { resourceId: word(), localId: "l" })],
    ["bodiedSyncBlock", () => node("bodiedSyncBlock", { resourceId: word(), localId: "l" }, p())],
  ];
  for (const [type, make] of blocks) {
    for (const [mode, cls] of [["wide", "wide"], ["full-width", "full"]]) {
      add(`${type} ${mode}`, marked(make(), { type: "breakout", attrs: { mode } }), `${cls}"`);
      add(`${type} ${mode} width`, marked(make(), { type: "breakout", attrs: { mode, width: 1200 } }), 'breakout" style="--width:1200px;"');
    }
  }
  return all;
}
