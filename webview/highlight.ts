// Colours the code blocks. The colours are laid over the text as decorations,
// so the document is not touched and typing works as before.
import type { Node as PMNode } from "@atlaskit/editor-prosemirror/model";
import { Plugin } from "@atlaskit/editor-prosemirror/state";
import { Decoration, DecorationSet } from "@atlaskit/editor-prosemirror/view";
import { Token, tokens } from "../src/highlight";

/** A block that has not changed is the same node, and is not read again. */
const cache = new WeakMap<PMNode, Token[]>();

function decorate(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== "codeBlock") return true;
    let found = cache.get(node);
    if (!found) cache.set(node, (found = tokens(node.textContent, String(node.attrs.language ?? ""))));
    for (const { from, to, cls } of found) {
      decorations.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: cls }));
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

export const highlighting = () =>
  new Plugin<DecorationSet>({
    state: {
      init: (_, state) => decorate(state.doc),
      apply: (tr, before) => (tr.docChanged ? decorate(tr.doc) : before),
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
