// The page of the WYSIWYG editor. It holds no history of its own: undo is VS
// Code's, on the text document, so that both editors share one.
//
// What has been typed and is not in the file is never replaced without asking.
import { baseKeymap, chainCommands, exitCode, setBlockType } from "@atlaskit/editor-prosemirror/commands";
import { history, redo, redoDepth, undo } from "@atlaskit/editor-prosemirror/history";
import { keydownHandler, keymap } from "@atlaskit/editor-prosemirror/keymap";
import type { Node as PMNode, Slice } from "@atlaskit/editor-prosemirror/model";
import { EditorState, Plugin, Selection } from "@atlaskit/editor-prosemirror/state";
import { EditorView } from "@atlaskit/editor-prosemirror/view";
import type { Command } from "prosemirror-state";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow, goToNextCell, tableEditing } from "prosemirror-tables";
import type { AdfNode } from "../src/render";
import { ownPaste, sanitize } from "../src/wysiwyg/clipboard";
import { highlighting } from "../src/wysiwyg/colours";
import type { FromPage, ToPage } from "../src/wysiwyg/messages";
import { load, save, schema } from "../src/wysiwyg/model";
import { Sync } from "../src/wysiwyg/sync";
import { commentPlaces, showPlaces } from "./comments";
import { splitItem, toggleFormat } from "./commands";
import { moveTo, placeOf, remoteCursor } from "./cursor";
import { markdown, slashMenu } from "./typing";
import { shortcuts } from "../src/wysiwyg/typing";
import { markViews, nodeViews } from "./views";

/** From media/comments.js, which the preview also uses. */
declare function jfmComments(post: (message: FromPage) => void): { redrawn(): void; close(): void };
declare function acquireVsCodeApi(): { postMessage(message: FromPage): void };

const DELAY_MS = 100;
const CURSOR_MS = 50;
const vscode = acquireVsCodeApi();
const comments = jfmComments((message) => vscode.postMessage(message));
const byId = (id: string) => document.getElementById(id)!;

let view: EditorView | undefined;
/** Where each image the page may load is. */
let images: Record<string, string> = {};
let timer: ReturnType<typeof setTimeout> | undefined;
let cursorTimer: ReturnType<typeof setTimeout> | undefined;
/** The last copy made here, and its HTML, to know it when it is pasted. */
let copied: { slice: Slice; html: string } | undefined;
let copying: Slice | undefined;
/** The last undo was the page's own, so redo is too. */
let undoneHere = false;
let focused = false;

const sync = new Sync(
  (message) => vscode.postMessage(message),
  () => save(view!.state.doc),
);

/** Clipboard HTML without what a browser adds around it. */
const bare = (html: string) => new DOMParser().parseFromString(html, "text/html").body.innerHTML;

function notice(text: string | undefined, discard = false): void {
  byId("notice").hidden = !text;
  byId("notice-text").textContent = text ?? "";
  byId("discard").hidden = !discard;
}

function send(): void {
  clearTimeout(timer);
  sync.send();
}

function changed(): void {
  sync.changed();
  clearTimeout(timer);
  timer = setTimeout(send, DELAY_MS);
}

/** Tells where the cursor is, once the file holds what it is a place in. */
function cursorMoved(): void {
  clearTimeout(cursorTimer);
  cursorTimer = setTimeout(() => {
    if (!view?.hasFocus() || sync.pending) return;
    vscode.postMessage({ type: "cursor", revision: sync.revision, ...placeOf(view) });
  }, CURSOR_MS);
}

/** Editable unless read-only, or waiting to see what an undo gives. */
function refresh(): void {
  byId("toolbar").hidden = sync.readOnly;
  if (!view) return;
  const editable = !sync.readOnly && !sync.holding;
  // What stops being editable loses the focus, which must come back.
  if (!editable && view.hasFocus()) focused = true;
  view.setProps({ editable: () => !sync.readOnly && !sync.holding });
  if (editable && focused) {
    focused = false;
    view.focus();
  }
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

/**
 * A keymap whose keys VS Code does not also get, which would, for one, show or
 * hide its side bar on Cmd+B.
 */
function ours(bindings: Record<string, Command>): Plugin {
  const handle = keydownHandler(bindings);
  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        if (!handle(view as never, event)) return false;
        event.stopPropagation();
        return true;
      },
    },
  });
}

// Only used while the page holds what the file does not: see `undoOrRedo`.
const plugins = () => [
  history(),
  remoteCursor(),
  highlighting(),
  commentPlaces(),
  // Before the keys below, which its menu takes while it is open.
  slashMenu(),
  markdown(),
  ours({
    "Mod-b": commands.bold,
    "Mod-i": commands.italic,
    "Mod-u": commands.underline,
    "Shift-Enter": br,
    Enter: chainCommands(splitItem, splitListItem(nodes.listItem)),
    Tab: chainCommands(goToNextCell(1), commands.indent),
    "Shift-Tab": chainCommands(goToNextCell(-1), commands.outdent),
    "Mod-Shift-s": commands.strike,
    "Mod-Shift-m": commands.code,
    ...(shortcuts as unknown as Record<string, Command>),
  }),
  keymap(baseKeymap),
  tableEditing(),
];

function create(doc: PMNode): EditorView {
  const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
  const created: EditorView = new EditorView(byId("content"), {
    state: EditorState.create({ doc, plugins: plugins() }),
    nodeViews: nodeViews(images),
    markViews,
    // So that ProseMirror's own style sheet passes the content security policy.
    ...({ styleNonce: nonce } as object),
    editable: () => !sync.readOnly && !sync.holding,
    attributes: { "aria-label": "Document", spellcheck: "false" },
    transformCopied: (slice) => (copying = slice),
    // A drag within the page moves its own nodes.
    transformPasted: (slice) => (created.dragging ? slice : sanitize(slice)),
    handlePaste: (target, event) => {
      const html = event.clipboardData?.getData("text/html");
      if (!copied || !html || bare(html) !== copied.html) return false;
      const own = ownPaste(copied.slice, target.state.doc);
      target.dispatch(target.state.tr.replaceSelection(own).scrollIntoView().setMeta("paste", true));
      return true;
    },
    dispatchTransaction(tr) {
      created.updateState(created.state.apply(tr));
      if (tr.docChanged && !tr.getMeta("fromFile")) {
        changed();
        comments.close();
      }
      if (tr.selectionSet) cursorMoved();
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
  const from = offset(old, head);
  const to = offset(old, old.childCount - tail);
  const tr = view.state.tr.replaceWith(from, to, middle);
  // A cursor in what was replaced stays in it, though it may have become shorter.
  const at = anchor < from ? anchor : anchor > to ? tr.mapping.map(anchor) : Math.min(anchor, from + middle.size);
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(at, tr.doc.content.size)), -1));
  view.dispatch(tr.setMeta("fromFile", true).setMeta("addToHistory", false));
}

window.addEventListener("message", ({ data }: MessageEvent<ToPage>) => {
  switch (data.type) {
    case "doc": {
      // The file is as it was when the page last agreed with it.
      if (view && sync.pending && data.revision === sync.revision) break;
      // The page keeps what the file has not taken, until it is told to drop it.
      const same = view && JSON.stringify(save(view.state.doc).content) === JSON.stringify(data.adf.content);
      if (sync.pending && !same) {
        clearTimeout(timer);
        sync.diverged();
        refresh();
        notice("The file has changed. What you typed here is not in it, and will not be written. Copy what you need first.", true);
        break;
      }
      clearTimeout(timer);
      undoneHere = false;
      // Made anew, so that images come and go with the setting.
      if (JSON.stringify(images) !== JSON.stringify(data.images ?? {})) {
        images = data.images ?? {};
        view?.setProps({ nodeViews: nodeViews(images) });
      }
      replace(data.adf);
      sync.loaded(data.revision, data.readOnly !== undefined);
      refresh();
      byId("title").hidden = !data.title && !data.subtitle;
      byId("page-title").textContent = data.title ?? "";
      byId("subtitle").textContent = data.subtitle ?? "";
      notice(data.readOnly);
      break;
    }
    case "failed":
      if (sync.pending) sync.diverged();
      sync.readOnly = true;
      sync.holding = false;
      refresh();
      notice(data.reason, sync.conflict);
      break;
    case "cursor":
      if (view && !view.hasFocus() && !sync.pending && data.revision === sync.revision) moveTo(view, data);
      break;
    case "places":
      // Else the text has moved on, and others will follow.
      if (view && !sync.pending && data.revision === sync.revision) {
        showPlaces(view, data);
        comments.redrawn();
      }
      break;
    case "applied":
      if (sync.applied(data.seq, data.revision)) {
        notice(undefined);
        cursorMoved();
      }
      refresh();
      break;
    case "refused":
      if (sync.rejected(data.seq)) notice(`Not written to the file: ${data.reason}`, true);
      refresh();
      break;
    case "flush":
      clearTimeout(timer);
      sync.request("flushed");
      break;
  }
});

byId("discard").addEventListener("click", () => {
  clearTimeout(timer);
  sync.drop();
  notice(undefined);
  vscode.postMessage({ type: "reload" });
});

/**
 * Undo of what the file never had is the page's: VS Code's would take back an
 * earlier change. It goes step by step, and can be redone.
 */
function undoOrRedo(type: "undo" | "redo"): void {
  if (!view) return;
  const here = type === "undo" ? sync.refused || sync.conflict : undoneHere && redoDepth(view.state) > 0;
  if (here) {
    undoneHere = true;
    (type === "undo" ? undo : redo)(view.state, view.dispatch);
    return;
  }
  undoneHere = false;
  clearTimeout(timer);
  sync.request(type);
  refresh();
}

// After ProseMirror has filled the clipboard.
for (const type of ["copy", "cut"]) {
  window.addEventListener(type, (event) => {
    const html = (event as ClipboardEvent).clipboardData?.getData("text/html");
    if (copying && html) copied = { slice: copying, html: bare(html) };
    copying = undefined;
  });
}

// The selection stays in the document.
byId("toolbar").addEventListener("mousedown", (event) => event.preventDefault());
byId("toolbar").addEventListener("click", (event) => {
  const name = (event.target as Element).closest("button")?.dataset.command;
  if (!name || !view || sync.readOnly || sync.holding) return;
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
    if (type === "save") {
      clearTimeout(timer);
      sync.request("save");
    } else undoOrRedo(type);
  },
  true,
);
// The browser's own undo would put back what ProseMirror does not know of.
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
      const link = (event.target as Element).closest?.("a");
      if (link && !link.closest("#thread, #threads")) event.preventDefault();
    },
    true,
  );
}
window.addEventListener("blur", send);

vscode.postMessage({ type: "ready" });
