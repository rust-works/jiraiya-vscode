// What may come in from the clipboard. The editor's own copy comes back as the
// nodes it was, `localId` and all. Anything else is another program's HTML,
// which adf-schema would read into macros and mentions: only plain formatting
// is taken from it.
import { Fragment, Mark, Node as PMNode, Slice } from "@atlaskit/editor-prosemirror/model";
import { copyOf, schema } from "./model";

const MARKS = new Set(["strong", "em", "strike", "underline", "code", "subsup", "link"]);
const ADDRESS = /^(https?:|mailto:)/i;

function plainMarks(marks: readonly Mark[]): Mark[] {
  return marks.flatMap((mark) => {
    if (!MARKS.has(mark.type.name)) return [];
    if (mark.type.name === "subsup") return [mark.type.create({ type: mark.attrs.type })];
    if (mark.type.name !== "link") return [mark.type.create()];
    const href = String(mark.attrs.href);
    return ADDRESS.test(href) ? [mark.type.create({ href })] : [];
  });
}

/** The attributes each plain node keeps. The rest are those of a new node. */
const KEPT: Record<string, string[]> = {
  paragraph: [],
  heading: ["level"],
  bulletList: [],
  orderedList: ["order"],
  listItem: [],
  blockquote: [],
  codeBlock: ["language"],
  rule: [],
  hardBreak: [],
  table: [],
  tableRow: [],
  tableCell: ["colspan", "rowspan"],
  tableHeader: ["colspan", "rowspan"],
  taskList: [],
  taskItem: ["state"],
};

function plain(node: PMNode, code: boolean): PMNode[] {
  // The newlines of another program's HTML are only how it was laid out.
  if (node.isText) return [schema.text(code ? node.text! : node.text!.replace(/\s*\n\s*/g, " "), plainMarks(node.marks))];
  const content = node.content.content.flatMap((child) => plain(child, node.type.name === "codeBlock"));
  const keep = KEPT[node.type.name];
  if (keep) {
    const attrs = Object.fromEntries(keep.map((key) => [key, node.attrs[key]]));
    // A task must have one, though it may be empty.
    const id = node.type.spec.attrs?.localId;
    if (id && id.default === undefined) attrs.localId = "";
    const made = node.type.createAndFill(attrs, Fragment.from(content));
    if (made) return [made];
  }
  // A container is unwrapped, and anything else leaves only its words.
  if (content.length > 0) return content;
  const words = node.attrs.text;
  return node.isInline && typeof words === "string" && words ? [schema.text(words)] : [];
}

/** `slice` from another program, with nothing but plain formatting. */
export function sanitize(slice: Slice): Slice {
  return Slice.maxOpen(Fragment.from(slice.content.content.flatMap((node) => plain(node, false))));
}

/**
 * The editor's own copy, as it goes into `doc`. A node that is still there is
 * copied without its `localId`, and one that was cut comes back as it was.
 */
export function ownPaste(slice: Slice, doc: PMNode): Slice {
  const there = new Set<PMNode>();
  doc.descendants((node) => void there.add(node));
  const again = (node: PMNode): PMNode => {
    if (node.isText) return node;
    if (there.has(node)) return copyOf(node, node.content.content.map(again));
    const content = node.content.content.map(again);
    return content.every((c, i) => c === node.child(i)) ? node : copyOf(node, content);
  };
  return new Slice(Fragment.from(slice.content.content.map(again)), slice.openStart, slice.openEnd);
}
