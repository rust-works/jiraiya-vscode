// The page's side of cursor sync: where its cursor is, putting it where the
// text editor's is, and drawing it there while the page does not have focus.
import type { Node as PMNode } from "@atlaskit/editor-prosemirror/model";
import { Plugin, PluginKey, Selection } from "@atlaskit/editor-prosemirror/state";
import { Decoration, DecorationSet, EditorView } from "@atlaskit/editor-prosemirror/view";
import type { Place } from "../src/wysiwyg/cursor";

const remote = new PluginKey<boolean>("remoteCursor");

export const remoteCursor = () =>
  new Plugin<boolean>({
    key: remote,
    state: {
      init: () => false,
      // Gone as soon as anything is done here.
      apply: (tr, shown) => tr.getMeta(remote) ?? (tr.selectionSet || tr.docChanged ? false : shown),
    },
    props: {
      decorations(state) {
        if (!remote.getState(state)) return null;
        const caret = () => Object.assign(document.createElement("span"), { className: "jfm-caret" });
        return DecorationSet.create(state.doc, [Decoration.widget(state.selection.head, caret, { key: "caret" })]);
      },
      handleDOMEvents: {
        focus(view) {
          view.dispatch(view.state.tr.setMeta(remote, false));
          return false;
        },
      },
    },
  });

/** Where the cursor is, as the extension counts. */
export function placeOf(view: EditorView): Place {
  const { $head } = view.state.selection;
  const block: number[] = [];
  for (let depth = 0; depth < $head.depth; depth++) block.push($head.index(depth));
  if ($head.parent.isTextblock) return { block, offset: $head.parentOffset };
  return { block: [...block, $head.index($head.depth)], offset: 0 };
}

/** The node that `block` leads to, or the last on the way that can be gone into, and where its content starts. */
export function nodeAt(doc: PMNode, block: readonly number[]): { node: PMNode; start: number; whole: boolean } {
  let node = doc;
  let start = 0;
  for (const index of block) {
    if (node.isAtom || index >= node.childCount) return { node, start, whole: false };
    for (let i = 0; i < index; i++) start += node.child(i).nodeSize;
    node = node.child(index);
    // Past the node's opening token.
    start += 1;
  }
  return { node, start, whole: !node.isAtom };
}

/** Moves the cursor to `place` and into sight, without taking the focus. */
export function moveTo(view: EditorView, { block, offset }: Place): void {
  const { node, start } = nodeAt(view.state.doc, block);
  const at = node.isTextblock ? start + Math.min(offset, node.content.size) : start;
  const position = Math.min(at, view.state.doc.content.size);
  view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(position))).setMeta(remote, true));
  const { top, bottom } = view.coordsAtPos(view.state.selection.head);
  const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
  if (top < header || bottom > window.innerHeight) {
    window.scrollBy(0, top - (header + window.innerHeight) / 2);
  }
}
