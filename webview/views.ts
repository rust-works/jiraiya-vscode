// How nodes look. adf-schema's own `toDOM` stays in place for copy and paste.
// Nothing here loads anything: images and cards are only labelled.
import type { Node as PMNode } from "@atlaskit/editor-prosemirror/model";
import type { EditorView } from "@atlaskit/editor-prosemirror/view";
import type { Mark } from "@atlaskit/editor-prosemirror/model";
import type { MarkViewConstructor, NodeViewConstructor } from "prosemirror-view";
import { emojiCharacter } from "../src/emoji";

type View = ReturnType<NodeViewConstructor>;
type Factory = (node: PMNode, view: EditorView, getPos: () => number | undefined) => View;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) {
  const dom = document.createElement(tag);
  if (className) dom.className = className;
  if (text !== undefined) dom.textContent = text;
  return dom;
}

const box =
  (tag: keyof HTMLElementTagNameMap, className?: string, decorate?: (dom: HTMLElement, node: PMNode) => void) =>
  (node: PMNode): View => {
    const dom = element(tag, className);
    decorate?.(dom, node);
    return { dom, contentDOM: dom };
  };

const atom =
  (tag: "div" | "span", label: (node: PMNode) => unknown) =>
  (node: PMNode): View => {
    const dom = element(tag, `locked locked-${node.type.name}`, String(label(node) ?? node.type.name));
    dom.contentEditable = "false";
    return { dom };
  };

const macro = (n: PMNode) => `macro: ${n.attrs.extensionKey}`;

function cell(tag: "td" | "th", node: PMNode): View {
  const dom = element(tag);
  dom.colSpan = node.attrs.colspan || 1;
  dom.rowSpan = node.attrs.rowspan || 1;
  if (node.attrs.background) dom.style.background = node.attrs.background;
  return { dom, contentDOM: dom };
}

const task: Factory = (node, view, getPos) => {
  const dom = element("li", "task");
  const check = element("input");
  check.type = "checkbox";
  check.contentEditable = "false";
  check.checked = node.attrs.state === "DONE";
  check.setAttribute("aria-label", "Done");
  const content = element("div", "task-content");
  dom.append(check, content);
  let current = node;
  check.addEventListener("change", () => {
    const at = getPos();
    if (at === undefined || !view.editable) {
      check.checked = !check.checked;
      return;
    }
    const state = check.checked ? "DONE" : "TODO";
    view.dispatch(view.state.tr.setNodeMarkup(at, undefined, { ...current.attrs, state }));
  });
  return {
    dom,
    contentDOM: content,
    update: (next) => {
      if (next.type !== current.type) return false;
      current = next;
      check.checked = next.attrs.state === "DONE";
      return true;
    },
    stopEvent: (event) => event.target === check,
    ignoreMutation: (mutation) => mutation.target === check,
  };
};

const date = (n: PMNode) => {
  const time = new Date(Number(n.attrs.timestamp));
  return Number.isNaN(time.getTime()) ? n.attrs.timestamp : time.toISOString().slice(0, 10);
};

const views: Record<string, Factory | ((node: PMNode) => View)> = {
  paragraph: box("p"),
  heading: (n: PMNode) => box(`h${Number(n.attrs.level) || 1}` as "h1")(n),
  bulletList: box("ul"),
  orderedList: box("ol", undefined, (d, n) => d.setAttribute("start", String(n.attrs.order ?? 1))),
  listItem: box("li"),
  blockquote: box("blockquote"),
  taskList: box("ul", "tasks"),
  taskItem: task,
  blockTaskItem: task,
  decisionList: box("ul", "decisions"),
  decisionItem: box("li", "decision"),
  panel: box("div", "panel", (d, n) => (d.dataset.type = n.attrs.panelType)),
  expand: box("div", "expand", (d, n) => (d.dataset.title = n.attrs.title || "")),
  nestedExpand: box("div", "expand", (d, n) => (d.dataset.title = n.attrs.title || "")),
  layoutSection: box("div", "layout"),
  layoutColumn: box("div", "column"),
  codeBlock: box("pre"),
  table: () => {
    const dom = element("table");
    const body = element("tbody");
    dom.append(body);
    return { dom, contentDOM: body };
  },
  tableRow: box("tr"),
  tableHeader: (n: PMNode) => cell("th", n),
  tableCell: (n: PMNode) => cell("td", n),
  bodiedExtension: box("div", "macro", (d, n) => (d.dataset.title = macro(n))),
  extension: atom("div", macro),
  inlineExtension: atom("span", macro),
  status: (n: PMNode) => {
    const view = atom("span", (s) => s.attrs.text)(n);
    (view.dom as HTMLElement).dataset.color = n.attrs.color;
    return view;
  },
  date: atom("span", date),
  mention: atom("span", (n) => n.attrs.text || n.attrs.id),
  emoji: atom(
    "span",
    (n) => emojiCharacter(String(n.attrs.shortName), String(n.attrs.id), String(n.attrs.text ?? "")) ?? n.attrs.shortName,
  ),
  inlineCard: atom("span", (n) => n.attrs.url || "card"),
  blockCard: atom("div", (n) => n.attrs.url || "card"),
  embedCard: atom("div", (n) => n.attrs.url),
  mediaSingle: box("figure"),
  mediaGroup: box("div", "media-group"),
  caption: box("figcaption"),
  media: atom("div", (n) => `${n.attrs.type}: ${n.attrs.alt || n.attrs.url || n.attrs.id}`),
  mediaInline: atom("span", (n) => `file: ${n.attrs.alt || n.attrs.id}`),
  opaqueBlock: atom("div", (n) => `locked ${n.attrs.json.type}`),
  opaqueInline: atom("span", (n) => `locked ${n.attrs.json.type}`),
};

export const nodeViews = views as unknown as Record<string, NodeViewConstructor>;

const coloured = (property: "color" | "backgroundColor") => (mark: Mark) => {
  const dom = element("span");
  dom.style[property] = String(mark.attrs.color);
  dom.className = property === "color" ? "coloured" : "highlighted";
  return { dom };
};

const marks = {
  code: () => ({ dom: element("code") }),
  textColor: coloured("color"),
  backgroundColor: coloured("backgroundColor"),
};

export const markViews = marks as unknown as Record<string, MarkViewConstructor>;
