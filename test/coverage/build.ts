// Builds small ADF documents that hold every pair of nodes, and every mark in
// every place, that the ADF schema allows.
import { AdfNode } from "../../src/render";

/** The content model, taken from jiraiya's schema tables by generate.ts. */
export interface Schema {
  version: string;
  /** The nodes each node may hold. */
  children: Record<string, string[]>;
  /** The marks of text, by the node that holds the text. */
  textMarks: Record<string, string[]>;
  /** The marks of the other inline nodes. */
  inlineMarks: Record<string, string[]>;
  /** The marks of blocks. */
  blockMarks: Record<string, string[]>;
  /** Marks that a block loses under some parents: block, parents, marks. */
  refused: [string, string[], string[]][];
}

export type Marks = NonNullable<AdfNode["marks"]>;

let words = 0;
/** A word that no other node in the run has, so that a lost one is noticed. */
export const word = () => `w${++words}`;
export const resetWords = () => void (words = 0);

const MACRO = { extensionType: "com.example", extensionKey: "demo" };
const UUID = "0f6c2a1e-1111-2222-3333-444455556666";

/** Attributes that make a node of each type valid. */
function attrs(type: string): AdfNode["attrs"] {
  switch (type) {
    case "heading": return { level: 2 };
    case "codeBlock": return { language: "text" };
    case "taskItem": case "blockTaskItem": return { localId: "", state: "TODO" };
    case "taskList": case "decisionList": return { localId: "" };
    case "decisionItem": return { localId: "", state: "DECIDED" };
    case "panel": return { panelType: "info" };
    case "expand": case "nestedExpand": return { title: word() };
    case "layoutColumn": return { width: 50 };
    case "table": return { layout: "default", isNumberColumnEnabled: false };
    case "mediaSingle": return { layout: "center" };
    case "media": return { type: "file", id: UUID, collection: "c", alt: word() };
    case "mediaInline": return { type: "file", id: UUID, collection: "c", alt: word() };
    case "blockCard": return { url: `https://example.com/${word()}` };
    case "embedCard": return { url: `https://example.com/${word()}`, layout: "center" };
    case "inlineCard": return { url: `https://example.com/${word()}` };
    case "extension": case "bodiedExtension": case "multiBodiedExtension":
      return { ...MACRO, layout: "default", parameters: { macroParams: { p: { value: word() } } } };
    case "inlineExtension": return { ...MACRO, text: word() };
    case "syncBlock": case "bodiedSyncBlock": return { resourceId: word(), localId: "s" };
    case "date": return { timestamp: "1798675200000" };
    case "emoji": return { shortName: ":tada:", id: "1f389", text: "🎉" };
    case "mention": return { id: "abc", text: `@${word()}` };
    case "status": return { text: word(), color: "green" };
    case "placeholder": return { text: word() };
    default: return undefined;
  }
}

/** What a container holds when the caller does not say. */
const DEFAULT_CHILD: Record<string, string> = {
  doc: "paragraph", paragraph: "text", heading: "text", codeBlock: "text", caption: "text",
  taskItem: "text", decisionItem: "text", bulletList: "listItem", orderedList: "listItem",
  listItem: "paragraph", taskList: "taskItem", blockTaskItem: "paragraph", decisionList: "decisionItem",
  blockquote: "paragraph", panel: "paragraph", expand: "paragraph", nestedExpand: "paragraph",
  layoutSection: "layoutColumn", layoutColumn: "paragraph", table: "tableRow", tableRow: "tableCell",
  tableCell: "paragraph", tableHeader: "paragraph", mediaSingle: "media", mediaGroup: "media",
  bodiedExtension: "paragraph", bodiedSyncBlock: "paragraph", multiBodiedExtension: "extensionFrame",
  extensionFrame: "paragraph",
};

/** Nodes, each inside the one before it. The last holds what it must. */
export function chain([type, ...rest]: string[], marks: Marks = []): AdfNode {
  const node: AdfNode = { type };
  const own = attrs(type);
  if (own) node.attrs = own;
  if (type === "text") node.text = word();
  const child = rest.length > 0 ? rest : DEFAULT_CHILD[type] ? [DEFAULT_CHILD[type]] : undefined;
  if (child) {
    node.content = [];
    // A caption follows its image, and a nested task list the item above it.
    if (type === "mediaSingle" && child[0] === "caption") node.content.push(chain(["media"]));
    if (type === "taskList" && child[0] === "taskList") node.content.push(chain(["taskItem"]));
    node.content.push(chain(child, rest.length > 0 ? marks : []));
  }
  if (rest.length === 0 && marks.length > 0) node.marks = marks;
  return node;
}

/** The shortest way from the document to a node of each type. */
export function paths(schema: Schema): Map<string, string[]> {
  const found = new Map([["doc", ["doc"]]]);
  for (const [type, path] of found) {
    for (const child of schema.children[type] ?? []) {
      if (!found.has(child)) found.set(child, [...path, child]);
    }
  }
  return found;
}

export const document = (path: string[], marks?: Marks): AdfNode => ({ version: 1, ...chain(path, marks) }) as AdfNode;

export interface Case {
  name: string;
  adf: AdfNode;
}

/** One document for each parent and child that the schema allows. */
export function pairs(schema: Schema): Case[] {
  const path = paths(schema);
  return Object.entries(schema.children).flatMap(([parent, children]) =>
    children.map((child) => ({ name: `${parent}>${child}`, adf: document([...path.get(parent)!, child]) })),
  );
}

/** Every way to put a node in a node in a node, below the shortest path. */
export function* triples(schema: Schema): Generator<string[]> {
  const path = paths(schema);
  for (const [outer, middles] of Object.entries(schema.children)) {
    for (const middle of middles) {
      for (const inner of schema.children[middle] ?? []) yield [...path.get(outer)!, middle, inner];
    }
  }
}

// ---- Marks ----

const MARKS: Record<string, Marks[number]["attrs"]> = {
  annotation: { id: "a1", annotationType: "inlineComment" },
  backgroundColor: { color: "#ffff00" },
  border: { color: "#ff0000", size: 2 },
  link: { href: "https://example.com/link" },
  subsup: { type: "sup" },
  textColor: { color: "#ff0000" },
  alignment: { align: "center" },
  indentation: { level: 2 },
  fontSize: { fontSize: "small" },
  breakout: { mode: "wide", width: 900 },
  dataConsumer: { sources: ["s"] },
  fragment: { localId: "f", name: "n" },
};

export const mark = (type: string): Marks[number] =>
  MARKS[type] ? { type, attrs: { ...MARKS[type] } } : { type };

/** One document for each mark in each place that allows it. */
export function markCases(schema: Schema): Case[] {
  const path = paths(schema);
  const cases: Case[] = [];
  const add = (where: string[], marks: string[]) =>
    cases.push({ name: `${where.slice(-2).join(">")} ${marks.join("+")}`, adf: document(where, marks.map(mark)) });
  for (const [parent, marks] of Object.entries(schema.textMarks)) {
    for (const [i, one] of marks.entries()) {
      add([...path.get(parent)!, "text"], [one]);
      // Code goes only with a link or a comment, and the rest with each other.
      for (const two of marks.slice(i + 1)) {
        const code = [one, two].includes("code");
        if (!code || ["annotation", "link"].some((m) => m === one || m === two)) {
          add([...path.get(parent)!, "text"], [one, two]);
        }
      }
    }
  }
  for (const [parent, children] of Object.entries(schema.children)) {
    for (const child of children) {
      const lost = schema.refused.filter(([n, parents]) => n === child && parents.includes(parent)).flatMap((r) => r[2]);
      for (const m of [...(schema.inlineMarks[child] ?? []), ...(schema.blockMarks[child] ?? [])]) {
        if (!lost.includes(m)) add([...path.get(parent)!, child], [m]);
      }
    }
  }
  return cases;
}
