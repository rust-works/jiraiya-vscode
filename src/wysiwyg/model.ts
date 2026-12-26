// The editor's model: ProseMirror nodes built from ADF with Atlassian's schema,
// and the way back. It remembers the ADF each node came from, so that whatever
// is not touched comes out exactly as it went in, and `convert splice` then
// leaves its source alone. It needs no DOM, so it can be tested on its own.
import { Fragment, Mark, Node as PMNode, NodeSpec, NodeType, Schema } from "@atlaskit/editor-prosemirror/model";
import { getSchemaBasedOnStage } from "@atlaskit/adf-schema/schema-default";
import type { AdfNode } from "../render";

type Json = AdfNode & { version?: number };
type Attrs = AdfNode["attrs"];

const base = getSchemaBasedOnStage("stage0");
const nodes: Record<string, NodeSpec> = {};
const marks: Record<string, any> = {};
base.spec.nodes.forEach((name: string, spec: NodeSpec) => {
  // Every block may carry whatever block mark ADF gave it.
  nodes[name] = spec.content && name !== "codeBlock" ? { ...spec, marks: "_" } : { ...spec };
  // A soft line break is a newline in the text. Without this, ProseMirror turns
  // it into a hard break, or a space, as soon as the block is typed in.
  if (spec.content && /^inline|\btext\b/.test(spec.content)) nodes[name].whitespace = "pre";
});
delete nodes.hardBreak.linebreakReplacement;
base.spec.marks.forEach((name: string, spec: any) => {
  marks[name] = name === "code" ? { ...spec, excludes: "code" } : spec;
});

/**
 * The content of the nodes the editor cannot model. Only these may come back
 * from the clipboard, so that another program cannot bring in ADF of its own.
 */
const known = new Set<string>();

/** A node the schema cannot hold. It is shown locked, and keeps its ADF. */
function opaque(inline: boolean): NodeSpec {
  const tag = inline ? "span" : "div";
  return {
    inline,
    group: inline ? "inline" : "block",
    atom: true,
    selectable: true,
    marks: "_",
    attrs: { json: {} },
    toDOM: (n: PMNode) => [tag, { "data-opaque": JSON.stringify(n.attrs.json) }, String(n.attrs.json.type)],
    parseDOM: [
      {
        tag: `${tag}[data-opaque]`,
        getAttrs: (dom: any) => {
          const json: string = dom.getAttribute("data-opaque");
          return known.has(json) ? { json: JSON.parse(json) } : false;
        },
      },
    ],
  };
}
nodes.opaqueBlock = opaque(false);
nodes.opaqueInline = opaque(true);

export const schema = new Schema({ nodes, marks });

/** An untouched node, and the ADF it was built from. */
const origNode = new WeakMap<PMNode, Json>();
/** A node's attributes survive an edit of its content, and so does this. */
const origAttrs = new WeakMap<object, { adf: Attrs }>();
/** A node's mark array survives editing, and keeps the order ADF had. */
const origMarks = new WeakMap<readonly Mark[], NonNullable<AdfNode["marks"]>>();

export interface Loaded {
  doc: PMNode;
  /** The types of the nodes that are shown locked. */
  locked: string[];
}

export function load(adf: AdfNode): Loaded {
  const locked: string[] = [];
  const build = (json: Json, parent: NodeType): PMNode => {
    try {
      const own = (json.marks ?? []).map((m) => {
        const type = schema.marks[m.type];
        if (!type) throw new Error(`unknown mark ${m.type}`);
        const mark = type.create(m.attrs);
        if (!origAttrs.has(mark.attrs)) origAttrs.set(mark.attrs, { adf: m.attrs });
        return mark;
      });
      let node: PMNode;
      if (json.type === "text") {
        node = schema.text(json.text!, own);
      } else {
        const type = schema.nodes[json.type];
        if (!type) throw new Error(`unknown node ${json.type}`);
        const content = Fragment.from((json.content ?? []).map((c) => build(c, type)));
        if (!type.validContent(content)) throw new Error(`content of ${json.type}`);
        node = type.create(json.attrs, content, own);
        (type as unknown as { checkAttrs(a: object): void }).checkAttrs(node.attrs);
        if (!origAttrs.has(node.attrs)) origAttrs.set(node.attrs, { adf: json.attrs });
      }
      if (json.marks?.length) origMarks.set(node.marks, json.marks);
      origNode.set(node, json);
      return node;
    } catch {
      locked.push(json.type);
      known.add(JSON.stringify(json));
      const node = schema.nodes[parent.inlineContent ? "opaqueInline" : "opaqueBlock"].create({ json });
      origNode.set(node, json);
      return node;
    }
  };
  const content = Fragment.from((adf.content ?? []).map((c) => build(c, schema.nodes.doc)));
  // An empty document still needs somewhere to type.
  if (content.childCount === 0) {
    const doc = schema.nodes.doc.createAndFill()!;
    origNode.set(doc, adf);
    return { doc, locked };
  }
  const doc = schema.nodes.doc.create(null, content);
  doc.check();
  origNode.set(doc, adf);
  return { doc, locked };
}

/** The attributes a node or mark had, or those that are set on a new one. */
function attrsOf(x: PMNode | Mark): Attrs {
  const before = origAttrs.get(x.attrs);
  if (before) return before.adf;
  // The schema's empty `localId` and `style` stand for none, which JFM can only
  // say by leaving them out. Tasks and decisions are read with an empty
  // `localId`, and `convert splice` wants it there.
  const item = /^(block)?(task|decision)(List|Item)$/.test(x.type.name);
  const unset = (key: string, value: unknown) => value === "" && (key === "style" || (key === "localId" && !item) || (x.type.name === "emoji" && (key === "id" || key === "text")));
  const out = Object.fromEntries(
    Object.entries(x.attrs).filter(([key, value]) => value !== null && !key.startsWith("__") && !unset(key, value)),
  );
  return Object.keys(out).length > 0 ? out : undefined;
}

const markJson = (mark: Mark) => {
  const attrs = attrsOf(mark);
  return attrs ? { type: mark.type.name, attrs } : { type: mark.type.name };
};

/** A second `node`, holding `content`, which does not take its identity. */
export function copyOf(node: PMNode, content: PMNode[]): PMNode {
  const attrs = { ...node.attrs };
  if (attrs.localId) {
    const fallback = node.type.spec.attrs?.localId?.default;
    attrs.localId = fallback === undefined ? "" : fallback;
  }
  const copy = node.type.create(attrs, content, node.marks);
  const before = origAttrs.get(node.attrs);
  if (before?.adf && !origAttrs.has(copy.attrs)) {
    const { localId: _, ...rest } = before.adf;
    origAttrs.set(copy.attrs, { adf: Object.keys(rest).length > 0 ? rest : undefined });
  }
  return copy;
}

/** The ADF of the editor's document. */
export function save(doc: PMNode): AdfNode {
  const whole = origNode.get(doc);
  if (whole) return whole;
  const used = new Set<Json>();
  const ids = new Set<unknown>();
  const claim = (json: Json) => {
    used.add(json);
    if (json.attrs?.localId) ids.add(json.attrs.localId);
    json.content?.forEach(claim);
  };
  const out = (node: PMNode): Json => {
    const before = origNode.get(node);
    // A copy of a node is written anew, so that it does not take its identity.
    if (before && !used.has(before)) {
      claim(before);
      return before;
    }
    const json: Json = { type: node.type.name };
    if (node.type.name.startsWith("opaque")) return node.attrs.json;
    let attrs = attrsOf(node);
    // Splitting a block copies its `localId`: only the first keeps it.
    if (attrs?.localId) {
      if (ids.has(attrs.localId)) {
        const { localId: _, ...rest } = attrs;
        attrs = Object.keys(rest).length > 0 ? rest : undefined;
      } else ids.add(attrs.localId);
    }
    if (attrs) json.attrs = attrs;
    if (node.isText) json.text = node.text;
    else if (node.content.size > 0) json.content = node.content.content.map(out);
    if (node.marks.length > 0) json.marks = origMarks.get(node.marks) ?? node.marks.map(markJson);
    return json;
  };
  return { version: 1, type: "doc", content: doc.content.content.map(out) } as AdfNode;
}
