import { toggleMark } from "@atlaskit/editor-prosemirror/commands";
import { Selection } from "@atlaskit/editor-prosemirror/state";
import type { MarkType } from "prosemirror-model";
import type { Command } from "prosemirror-state";

/** Enter in a task or decision, whose text is its own, unlike a list item's. */
export const splitItem: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  const item = $from.parent;
  if (item.type.name !== "taskItem" && item.type.name !== "decisionItem") return false;
  if (!empty) return false;
  if (!dispatch) return true;
  const depth = $from.depth - 1;
  const list = $from.node(depth);
  // Enter on an empty last item ends the list.
  if (item.content.size === 0 && $from.index(depth) === list.childCount - 1) {
    const paragraph = state.schema.nodes.paragraph.create();
    const tr = state.tr;
    let at = $from.before(depth);
    if (list.childCount === 1) tr.replaceWith(at, $from.after(depth), paragraph);
    else {
      at = $from.after(depth) - item.nodeSize;
      tr.delete($from.before(), $from.after()).insert(at, paragraph);
    }
    dispatch(tr.setSelection(Selection.near(tr.doc.resolve(at + 1))).scrollIntoView());
    return true;
  }
  const attrs = item.type.name === "taskItem" ? { ...item.attrs, state: "TODO", localId: "" } : { ...item.attrs, localId: "" };
  dispatch(state.tr.split($from.pos, 1, [{ type: item.type, attrs }]).scrollIntoView());
  return true;
};

/**
 * Like `toggleMark`, but Atlassian allows no formatting on code, save a link or
 * a comment: turning one on takes the other off.
 */
export function toggleFormat(type: MarkType): Command {
  return (state, dispatch, view) =>
    toggleMark(type)(
      state,
      dispatch &&
        ((tr) => {
          const { from, to } = state.selection;
          if (tr.doc.rangeHasMark(from, to, type)) {
            const { code, link, annotation } = state.schema.marks;
            const others = type === code ? Object.values(state.schema.marks) : [code];
            for (const other of others) {
              if (other !== type && other !== link && other !== annotation) tr.removeMark(from, to, other as MarkType);
            }
          }
          dispatch(tr);
        }),
      view,
    );
}
