// The page of the WYSIWYG editor. It holds no history of its own: undo is VS
// Code's, on the text document, so that both editors share one.
//
// What has been typed and is not in the file is never replaced without asking.
import { baseKeymap, chainCommands, exitCode, setBlockType } from "@atlaskit/editor-prosemirror/commands";
import { keymap } from "@atlaskit/editor-prosemirror/keymap";
import type { Node as PMNode } from "@atlaskit/editor-prosemirror/model";
import { EditorState, Selection } from "@atlaskit/editor-prosemirror/state";
import { EditorView } from "@atlaskit/editor-prosemirror/view";
import type { Command } from "prosemirror-state";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow, goToNextCell, tableEditing } from "prosemirror-tables";
import type { AdfNode } from "../src/render";
import type { FromPage, ToPage } from "../src/wysiwyg/messages";
import { load, save, schema } from "../src/wysiwyg/model";
import { splitItem, toggleFormat } from "./commands";
import { markViews, nodeViews } from "./views";

declare function acquireVsCodeApi(): { postMessage(message: FromPage): void };

const DELAY_MS = 300;
const vscode = acquireVsCodeApi();
const byId = (id: string) => document.getElementById(id)!;

let view: EditorView | undefined;
let revision = 0;
let readOnly = true;
/** The number of the edit that has not been answered. */
let waiting: number | undefined;
let sent = 0;
/** There is typing that has not been sent. */
let unsent = false;
/** The last edit was refused, so the page says what the file does not. */
let refused = false;
/** The file changed under the page, so nothing more may be written from it. */
let conflict = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Whether the page holds something that is not in the file. */
const pending = () => unsent || refused || conflict || waiting !== undefined;

function notice(text: string | undefined, discard = false): void {
  byId("notice").hidden = !text;
  byId("notice-text").textContent = text ?? "";
  byId("discard").hidden = !discard;
}

function send(): void {
  clearTimeout(timer);
  if (!view || !unsent || waiting !== undefined || readOnly || conflict) return;
  unsent = false;
  waiting = ++sent;
  vscode.postMessage({ type: "edit", seq: waiting, revision, adf: save(view.state.doc) });
}

function changed(): void {
  unsent = true;
  clearTimeout(timer);
  timer = setTimeout(send, DELAY_MS);
}

const br: Command = chainCommands(exitCode, (state, dispatch) => {
  dispatch?.(state.tr.replaceSelectionWith(schema.nodes.hardBreak.create()).scrollIntoView());
  return true;
});

const { nodes, marks } = schema;
const heading = (level: number) => setBlockType(nodes.heading, { level });
const commands: Record<string, Command> = {
  paragraph: setBlockType(nodes.paragraph),
  h1: heading(1),
  h2: heading(2),
  h3: heading(3),
  bold: toggleFormat(marks.strong),
  italic: toggleFormat(marks.em),
  underline: toggleFormat(marks.underline),
  strike: toggleFormat(marks.strike),
  code: toggleFormat(marks.code),
  bullet: wrapInList(nodes.bulletList),
  ordered: wrapInList(nodes.orderedList),
  outdent: liftListItem(nodes.listItem),
  indent: sinkListItem(nodes.listItem),
  rowAdd: addRowAfter,
  rowDelete: deleteRow,
  columnAdd: addColumnAfter,
  columnDelete: deleteColumn,
};

const plugins = () => [
  keymap({
    "Mod-b": commands.bold,
    "Mod-i": commands.italic,
    "Mod-u": commands.underline,
    "Shift-Enter": br,
    Enter: chainCommands(splitItem, splitListItem(nodes.listItem)),
    Tab: chainCommands(goToNextCell(1), commands.indent),
    "Shift-Tab": chainCommands(goToNextCell(-1), commands.outdent),
  }),
  keymap(baseKeymap),
  tableEditing(),
];

function create(doc: PMNode): EditorView {
  const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
  const created: EditorView = new EditorView(byId("editor"), {
    state: EditorState.create({ doc, plugins: plugins() }),
    nodeViews,
    markViews,
    // So that ProseMirror's own style sheet passes the content security policy.
    ...({ styleNonce: nonce } as object),
    editable: () => !readOnly,
    attributes: { "aria-label": "Document", spellcheck: "false" },
    dispatchTransaction(tr) {
      created.updateState(created.state.apply(tr));
      if (tr.docChanged && !tr.getMeta("fromFile")) changed();
    },
  });
  return created;
}

/** Shows `adf`, keeping the blocks that are the same, and so the cursor. */
function replace(adf: AdfNode): void {
  const { doc } = load(adf);
  if (!view) {
    view = create(doc);
    return;
  }
  const old = view.state.doc;
  const theirs = (save(old).content ?? []).map((n) => JSON.stringify(n));
  const ours = (adf.content ?? []).map((n) => JSON.stringify(n));
  const most = Math.min(old.childCount, doc.childCount);
  let head = 0;
  while (head < most && theirs[head] === ours[head]) head++;
  let tail = 0;
  while (tail < most - head && theirs[old.childCount - 1 - tail] === ours[doc.childCount - 1 - tail]) tail++;
  const offset = (node: PMNode, count: number) => {
    let at = 0;
    for (let i = 0; i < count; i++) at += node.child(i).nodeSize;
    return at;
  };
  const middle = doc.content.cut(offset(doc, head), offset(doc, doc.childCount - tail));
  const { anchor } = view.state.selection;
  const tr = view.state.tr.replaceWith(offset(old, head), offset(old, old.childCount - tail), middle);
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(anchor, tr.doc.content.size))));
  view.dispatch(tr.setMeta("fromFile", true));
}

function lock(value: boolean): void {
  readOnly = value;
  byId("toolbar").hidden = value;
  view?.setProps({ editable: () => !readOnly });
}

window.addEventListener("message", ({ data }: MessageEvent<ToPage>) => {
  switch (data.type) {
    case "doc": {
      // The page keeps what the file has not taken, until it is told to drop it.
      const same = view && JSON.stringify(save(view.state.doc).content) === JSON.stringify(data.adf.content);
      if (pending() && !same) {
        clearTimeout(timer);
        conflict = true;
        waiting = undefined;
        notice("The file has changed. What you typed here is not in it, and will not be written. Copy what you need first.", true);
        break;
      }
      clearTimeout(timer);
      unsent = refused = conflict = false;
      waiting = undefined;
      revision = data.revision;
      lock(data.readOnly !== undefined);
      replace(data.adf);
      byId("title").hidden = !data.title && !data.subtitle;
      byId("page-title").textContent = data.title ?? "";
      byId("subtitle").textContent = data.subtitle ?? "";
      notice(data.readOnly);
      break;
    }
    case "failed":
      if (pending()) conflict = true;
      lock(true);
      notice(data.reason, conflict);
      break;
    case "applied":
      // Only the answer to the edit that is waiting counts.
      if (data.seq !== waiting) break;
      waiting = undefined;
      revision = data.revision;
      refused = false;
      notice(undefined);
      send();
      break;
    case "refused":
      if (data.seq !== waiting) break;
      waiting = undefined;
      refused = true;
      notice(`Not written to the file: ${data.reason}`, true);
      // What was typed since may have put it right.
      send();
      break;
    case "flush":
      send();
      vscode.postMessage({ type: "flushed" });
      break;
  }
});

function discard(): void {
  clearTimeout(timer);
  unsent = refused = conflict = false;
  waiting = undefined;
  notice(undefined);
  vscode.postMessage({ type: "reload" });
}
byId("discard").addEventListener("click", discard);

// The selection stays in the document.
byId("toolbar").addEventListener("mousedown", (event) => event.preventDefault());
byId("toolbar").addEventListener("click", (event) => {
  const name = (event.target as Element).closest("button")?.dataset.command;
  if (!name || !view || readOnly) return;
  commands[name]?.(view.state, view.dispatch, view);
  view.focus();
});

// Before VS Code sees the key, so that what was just typed is sent first.
window.addEventListener(
  "keydown",
  (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    const type =
      key === "s" && !event.shiftKey ? "save"
      : key === "z" ? (event.shiftKey ? "redo" : "undo")
      : key === "y" ? "redo"
      : undefined;
    if (!type) return;
    event.preventDefault();
    event.stopPropagation();
    // A change that the file refused is undone here: the file never had it.
    if (type === "undo" && (refused || conflict)) discard();
    else {
      send();
      vscode.postMessage({ type });
    }
  },
  true,
);
// The page's own undo would put back what ProseMirror does not know of.
window.addEventListener(
  "beforeinput",
  (event) => {
    if (event.inputType.startsWith("history")) event.preventDefault();
  },
  true,
);
// A link is text to be edited, not a thing to follow.
for (const type of ["click", "auxclick"]) {
  window.addEventListener(
    type,
    (event) => {
      if ((event.target as Element).closest?.("a")) event.preventDefault();
    },
    true,
  );
}
window.addEventListener("blur", send);

vscode.postMessage({ type: "ready" });
