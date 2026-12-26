// Reads the renderer's HTML back as nodes, to compare with the ADF it is from.
import type { DefaultTreeAdapterTypes } from "parse5" with { "resolution-mode": "import" };
import { AdfNode } from "../../src/render";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.ChildNode;
type Parse5 = typeof import("parse5", { with: { "resolution-mode": "import" } });

// parse5 is an ES module, and the tests are CommonJS.
const loaded: Promise<Parse5> = import("parse5");

const VOID = new Set(["br", "col", "hr", "img", "input"]);

/** The tags as they are written, or an error when they are not nested. */
function writtenShape(html: string): string {
  const open: string[] = [];
  let shape = "";
  for (const [, close, tag, , self] of html.matchAll(/<(\/?)([a-z0-9]+)((?:\s[^<>"]*(?:"[^"]*")?)*?)(\/?)>/g)) {
    if (close) {
      if (open.pop() !== tag) throw new Error(`</${tag}> does not close the last open tag in ${html}`);
      shape += ")";
    } else {
      shape += `${tag}(`;
      if (self || VOID.has(tag)) shape += ")";
      else open.push(tag);
    }
  }
  if (open.length > 0) throw new Error(`<${open.join("> <")}> is not closed in ${html}`);
  return shape;
}

const elements = (nodes: Node[]) => nodes.filter((n): n is Element => "tagName" in n);
const parsedShape = (nodes: Node[]): string =>
  elements(nodes).map((e) => `${e.tagName}(${parsedShape(e.childNodes)})`).join("");

/**
 * Parses HTML as a browser does, and fails if the browser would move, close or
 * add an element, as it does for a `<div>` in a `<p>` or a link in a link.
 */
export async function parse(html: string): Promise<Node[]> {
  const { parseFragment } = await loaded;
  const nodes = parseFragment(html).childNodes;
  const [written, parsed] = [writtenShape(html), parsedShape(nodes)];
  if (written !== parsed) throw new Error(`a browser changes this HTML:\n${html}\n${written}\n${parsed}`);
  return nodes;
}

function textOf(node: Node): string {
  if ("value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(textOf).join("") : "";
}

/** The text a reader sees, with a space between one element and the next. */
export const seenText = (nodes: Node[]): string =>
  nodes.map((n) => ("value" in n ? n.value : "childNodes" in n ? seenText(n.childNodes) : "")).join(" ");

const attr = (e: Element, name: string) => e.attrs.find((a) => a.name === name)?.value ?? "";

/** What the renderer draws for each node: its tag and classes, outermost first. */
const DRAWN: [string, RegExp, string][] = [
  ["p", /^(?!page-)/, "paragraph"],
  ["h[1-6]", /^(?!page-)/, "heading"],
  ["pre", /\bcode\b/, "codeBlock"],
  ["ul", /^tasks$/, "taskList"],
  ["ul", /^decisions$/, "decisionList"],
  ["ul", /^$/, "bulletList"],
  ["ol", /^$/, "orderedList"],
  ["li", /^task$/, "taskItem"],
  ["li", /^decision\b/, "decisionItem"],
  ["li", /^$/, "listItem"],
  ["blockquote", /^$/, "blockquote"],
  ["hr", /^/, "rule"],
  ["div", /^panel /, "panel"],
  ["details", /^expand/, "expand"],
  ["div", /^layout\b/, "layoutSection"],
  ["div", /^column$/, "layoutColumn"],
  ["div", /^table\b(?!-)/, "table"],
  ["tr", /^$/, "tableRow"],
  ["th", /^/, "tableHeader"],
  ["td", /^(?!row-number)/, "tableCell"],
  ["figure", /^media /, "mediaSingle"],
  ["figcaption", /^$/, "caption"],
  ["div", /^table-caption$/, "caption"],
  ["div", /^media-group$/, "mediaGroup"],
  ["img", /^$/, "media"],
  ["span", /^file\b(?!-)/, "media"],
  ["div", /^block-card embed/, "embedCard"],
  ["div", /^block-card/, "blockCard"],
  ["div", /^placeholder sync\b/, "syncBlock"],
  ["div", /^placeholder\b(?!-)/, "extension"],
  ["nav", /^toc$/, "extension"],
  ["div", /^frame$/, "extensionFrame"],
  ["br", /^/, "hardBreak"],
  ["span", /^emoji$/, "emoji"],
  ["span", /^status /, "status"],
  ["span", /^date$/, "date"],
  ["span", /^mention$/, "mention"],
  ["span|a", /^inline-card$/, "inlineCard"],
  ["span", /^hint$/, "placeholder"],
  ["span|img", /^(file-inline|inline-image)$/, "mediaInline"],
  ["span", /^placeholder-inline$/, "inlineExtension"],
];

const MARKS: [string, RegExp, string][] = [
  ["code", /^/, "code"],
  ["strong", /^/, "strong"],
  ["em", /^/, "em"],
  ["s", /^/, "strike"],
  ["u", /^/, "underline"],
  ["sub|sup", /^/, "subsup"],
  ["a", /^(media-link)?$/, "link"],
  ["span", /^(dead-link|media-link)$/, "link"],
  ["span", /^colored$/, "textColor"],
  ["span", /\bhighlight$/, "backgroundColor"],
  ["span", /^annotation\b/, "annotation"],
];

const lookup = (table: typeof DRAWN, e: Element) =>
  table.find(([tags, cls]) => new RegExp(`^(${tags})$`).test(e.tagName) && cls.test(attr(e, "class")))?.[2];

/** Nodes the preview draws alike. */
const SAME: Record<string, string> = {
  nestedExpand: "expand", blockTaskItem: "taskItem", bodiedExtension: "extension",
  multiBodiedExtension: "extension", bodiedSyncBlock: "syncBlock",
  // An example in the specification, of a node that no version knows.
  unknownNode: "extension",
};

const LEAVES = new Set([
  "emoji", "status", "date", "mention", "inlineCard", "placeholder", "mediaInline", "inlineExtension", "media",
  "blockCard", "embedCard", "hardBreak", "rule",
]);
const DRAWN_MARKS = new Set(MARKS.map((m) => m[2]));

const line = (depth: number, type: string, marks: string[], text: string) =>
  `${"  ".repeat(depth)}${type}${marks.length > 0 ? ` [${[...marks].sort()}]` : ""}${text ? ` ${text}` : ""}`;

/** The nodes that the HTML shows, one to a line, indented by their nesting. */
export function htmlOutline(nodes: Node[], depth = 0, marks: string[] = [], inCode = false): string[] {
  return nodes.flatMap((node) => {
    if ("value" in node) return node.value.trim() ? [line(depth, "text", marks, node.value.trim())] : [];
    if (!("tagName" in node)) return [];
    const cls = attr(node, "class");
    // What the preview adds, which is not in the document.
    if (/^(placeholder-label|placeholder-detail|icon|icon icon-name|row-number)$/.test(cls)) return [];
    if (cls === "toc") return [line(depth, "extension", [], "")];
    if (node.tagName === "summary") return [line(depth - 1, "title", [], textOf(node))];
    // A line of code is one text, however many colours it has.
    if (inCode && cls === "line") {
      const text = textOf(node).trim();
      return text ? [line(depth, "text", marks, text)] : [];
    }
    if (inCode) return htmlOutline(node.childNodes, depth, marks, true);
    // The break that gives an empty paragraph its height.
    if (node.tagName === "br" && attr(node, "class") === "empty") return [];
    const type = lookup(DRAWN, node);
    if (type === undefined) {
      const mark = lookup(MARKS, node);
      return htmlOutline(node.childNodes, depth, mark && !marks.includes(mark) ? [...marks, mark] : marks);
    }
    if (LEAVES.has(type)) return [line(depth, type, marks, "")];
    return [line(depth, type, marks, ""), ...htmlOutline(node.childNodes, depth + 1, [], type === "codeBlock")];
  });
}

/** The same lines, from the ADF. */
export function adfOutline(node: AdfNode, depth = -1, inCode = false): string[] {
  const image = node.attrs?.extensionKey === "inline-external-image";
  const type = image ? "mediaInline" : (SAME[node.type] ?? node.type);
  const marks = [...new Set((node.marks ?? []).map((m) => m.type).filter((m) => DRAWN_MARKS.has(m)))];
  // The link of a `mediaSingle` is drawn around the image in it.
  const link = node.type === "mediaSingle" && marks.includes("link") ? [{ type: "link" }] : [];
  const below = (node.content ?? []).flatMap((c) =>
    adfOutline(c.type === "media" ? { ...c, marks: [...(c.marks ?? []), ...link] } : c, depth + 1, type === "codeBlock"),
  );
  if (node.type === "doc") return below;
  if (node.type === "text") {
    return (inCode ? node.text!.split("\n") : [node.text!]).filter((t) => t.trim()).map((t) => line(depth, "text", marks, t.trim()));
  }
  if (LEAVES.has(type)) return [line(depth, type, marks, "")];
  // A cell's colour mark is drawn as its background, not as a highlight.
  const own = type.startsWith("table") || type === "mediaSingle" ? [] : marks;
  const title = type === "expand" ? [line(depth, "title", [], String(node.attrs?.title || "Click here to expand..."))] : [];
  return [line(depth, type, own, ""), ...title, ...below];
}

/** The words a reader must be able to see: the text, and the attributes shown. */
export function wordsOf(node: AdfNode): string[] {
  return JSON.stringify([node.text, node.attrs, node.content?.flatMap(wordsOf)]).match(/\bw\d+\b/g) ?? [];
}
