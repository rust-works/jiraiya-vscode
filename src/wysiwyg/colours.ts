// Colours the code blocks. The colours are laid over the text as decorations,
// so the document is not touched and typing works as before. It needs no DOM, so
// it can be tested on its own.
import type { Node as PMNode } from "@atlaskit/editor-prosemirror/model";
import { Plugin, Transaction } from "@atlaskit/editor-prosemirror/state";
import { Decoration, DecorationSet } from "@atlaskit/editor-prosemirror/view";
import { Token, tokens } from "../highlight";

/** A block that has not changed is the same node, and is not read again. */
const cache = new WeakMap<PMNode, Token[]>();

function colours(node: PMNode, pos: number): Decoration[] {
  let found = cache.get(node);
  if (!found) cache.set(node, (found = tokens(node.textContent, String(node.attrs.language ?? ""))));
  return found.map(({ from, to, cls }) => Decoration.inline(pos + 1 + from, pos + 1 + to, { class: cls }));
}

export function decorate(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return true;
    decorations.push(...colours(node, pos));
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/**
 * The part of the new document that `tr` wrote or changed. What it wrote may
 * be just what was there, but its colours are gone all the same; and what it
 * changed, such as a language, may be written by no step's range.
 */
function touched(tr: Transaction): { from: number; to: number } | undefined {
  let from = Infinity;
  let to = -1;
  tr.mapping.maps.forEach((map, i) => {
    const later = tr.mapping.slice(i + 1);
    map.forEach((_from, _to, start, end) => {
      from = Math.min(from, later.map(start, -1));
      to = Math.max(to, later.map(end, 1));
    });
  });
  const start = tr.before.content.findDiffStart(tr.doc.content);
  const end = tr.before.content.findDiffEnd(tr.doc.content as never);
  if (start !== null) from = Math.min(from, start);
  if (end) to = Math.max(to, end.b);
  return from === Infinity ? undefined : { from, to: Math.max(from, to) };
}

const MANY = 100_000;

/** Making all of them anew at every key would be slow on a long page. */
function update(tr: Transaction, before: DecorationSet): DecorationSet {
  const range = touched(tr);
  // As when the file has changed all over. Then it is quicker to begin again.
  if (range && range.to - range.from > MANY) return decorate(tr.doc);
  let after = before.map(tr.mapping, tr.doc);
  if (!range) return after;
  const size = tr.doc.content.size;
  // One further each way, for a block that begins or ends just there.
  tr.doc.nodesBetween(Math.max(0, range.from - 1), Math.min(size, range.to + 1), (node, pos) => {
    if (!node.isTextblock) return true;
    // Also of other text, which may have been code.
    const old = after.find(pos + 1, pos + node.nodeSize - 1);
    if (old.length > 0) after = after.remove(old);
    if (node.type.name === "codeBlock") after = after.add(tr.doc, colours(node, pos));
    return false;
  });
  return after;
}

export const highlighting = () =>
  new Plugin<DecorationSet>({
    state: {
      init: (_, state) => decorate(state.doc),
      apply: (tr, before) => (tr.docChanged ? update(tr, before) : before),
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
