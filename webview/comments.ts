// Shows in the document where there are comments. They are laid over the text
// as decorations, so the document is not touched, and move with it when it is
// typed in until the extension has placed them anew.
import type { Node as PMNode } from "@atlaskit/editor-prosemirror/model";
import { Plugin, PluginKey } from "@atlaskit/editor-prosemirror/state";
import { Decoration, DecorationSet, EditorView } from "@atlaskit/editor-prosemirror/view";
import type { Beside, Places } from "../src/comments/place";
import { nodeAt } from "./cursor";

const key = new PluginKey<DecorationSet>("commentPlaces");

function button({ threads, resolved }: Beside): HTMLElement {
  const dom = document.createElement("button");
  dom.type = "button";
  dom.className = `thread-beside${resolved ? " resolved" : ""}`;
  dom.dataset.thread = threads.join(" ");
  dom.title = "Comment on this block";
  dom.setAttribute("aria-label", dom.title);
  dom.contentEditable = "false";
  return dom;
}

function decorate(doc: PMNode, { stretches, beside }: Places): DecorationSet {
  const decorations: Decoration[] = [];
  const asides = [...beside];
  for (const { block, from, to, threads, resolved } of stretches) {
    const { node, start, whole } = nodeAt(doc, block);
    if (whole && node.inlineContent && to <= node.content.size) {
      const attributes = { class: `thread${resolved ? " resolved" : ""}`, "data-thread": threads.join(" "), title: "Comment" };
      decorations.push(Decoration.inline(start + from, start + to, { nodeName: "span", ...attributes }));
    } else {
      // Inside something the editor shows as one piece.
      asides.push({ index: block[0], threads, resolved });
    }
  }
  for (const aside of asides) {
    if (aside.index >= doc.childCount) continue;
    const { start } = nodeAt(doc, [aside.index]);
    decorations.push(
      Decoration.widget(start - 1, () => button(aside), {
        side: -1,
        key: `${aside.threads.join()}/${aside.resolved}`,
        stopEvent: () => true,
        ignoreSelection: true,
      }),
    );
  }
  return DecorationSet.create(doc, decorations);
}

export const commentPlaces = () =>
  new Plugin<DecorationSet>({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, before) {
        const places = tr.getMeta(key) as Places | undefined;
        return places ? decorate(tr.doc, places) : before.map(tr.mapping, tr.doc);
      },
    },
    props: {
      decorations: (state) => key.getState(state),
    },
  });

export function showPlaces(view: EditorView, places: Places): void {
  view.dispatch(view.state.tr.setMeta(key, places).setMeta("addToHistory", false));
}
