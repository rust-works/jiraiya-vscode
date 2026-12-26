// How nodes look. adf-schema's own `toDOM` stays in place for copy and paste.
// The only things loaded are the images the extension allows: cards are only
// labelled.
import type { Node as PMNode } from "@atlaskit/editor-prosemirror/model";
import type { EditorView } from "@atlaskit/editor-prosemirror/view";
import type { Mark } from "@atlaskit/editor-prosemirror/model";
import type { MarkViewConstructor, NodeViewConstructor } from "prosemirror-view";
import { dateText, emojiText, icon, mentionText } from "../src/render";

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

/** A constant drawing of ours, as an element. */
function drawing(name: Parameters<typeof icon>[0]): Element {
  const holder = element("span");
  holder.innerHTML = icon(name);
  const dom = holder.firstElementChild!;
  dom.setAttribute("contenteditable", "false");
  return dom;
}

/** A node that is shown as the preview shows it, and cannot be changed here. */
const atom =
  (tag: "div" | "span", className: (node: PMNode) => string, label: (node: PMNode) => unknown) =>
  (node: PMNode): View => {
    const dom = element(tag, `locked ${className(node)}`, String(label(node) ?? node.type.name));
    dom.contentEditable = "false";
    return { dom };
  };

const fixed = (name: string) => () => name;
const placeholder = (node: PMNode) => (node.isInline ? "placeholder-inline" : "placeholder");
const macro = (n: PMNode) => `${n.attrs.extensionKey} macro`;
const card = (node: PMNode): View => {
  const view = atom(node.isInline ? "span" : "div", fixed(node.isInline ? "inline-card" : "card"), (n) => n.attrs.url || "card")(node);
  (view.dom as HTMLElement).prepend(drawing("link"));
  return view;
};

const PANELS: Record<string, Parameters<typeof icon>[0]> = {
  info: "info",
  note: "note",
  tip: "success",
  success: "success",
  warning: "warning",
  error: "error",
};

function panel(node: PMNode): View {
  const known = PANELS[node.attrs.panelType];
  const dom = element("div", `panel panel-${known ?? "custom"}`);
  if (known) dom.append(drawing(known));
  else {
    if (node.attrs.panelColor) {
      dom.classList.add("tinted");
      dom.style.setProperty("--bg", node.attrs.panelColor);
    }
    const { panelIcon, panelIconId, panelIconText } = node.attrs;
    const emoji = emojiText({ shortName: panelIcon, id: panelIconId, text: panelIconText });
    if (emoji) {
      const mark = element("span", "icon", emoji);
      mark.contentEditable = "false";
      dom.append(mark);
    }
  }
  const body = element("div", "panel-body");
  dom.append(body);
  return { dom, contentDOM: body };
}

function expand(node: PMNode): View {
  const dom = element("div", "expand open");
  const title = element("div", "expand-title", node.attrs.title || "Click here to expand...");
  title.contentEditable = "false";
  const body = element("div", "expand-body");
  dom.append(title, body);
  return { dom, contentDOM: body };
}

function column(node: PMNode): View {
  const dom = element("div", "column");
  dom.style.flex = `${Number(node.attrs.width) || 50} 1 0`;
  const { valign } = node.attrs;
  dom.style.justifyContent = valign === "middle" ? "center" : valign === "bottom" ? "flex-end" : "flex-start";
  return { dom, contentDOM: dom };
}

function codeBlock(node: PMNode): View {
  const dom = element("pre", "code");
  const gutter = element("span", "gutter");
  gutter.contentEditable = "false";
  gutter.setAttribute("aria-hidden", "true");
  const code = element("code");
  dom.append(gutter, code);
  const number = (n: PMNode) =>
    (gutter.textContent = n.textContent.split("\n").map((_, i) => i + 1).join("\n"));
  gutter.hidden = node.attrs.hideLineNumbers === true;
  number(node);
  let current = node;
  return {
    dom,
    contentDOM: code,
    update: (next) => {
      if (!next.sameMarkup(current)) return false;
      current = next;
      number(next);
      return true;
    },
    ignoreMutation: (mutation) => gutter.contains(mutation.target),
  };
}

function table(node: PMNode): View {
  const dom = element("div", "table");
  const inner = element("table", node.attrs.isNumberColumnEnabled ? "numbered" : undefined);
  const body = element("tbody");
  inner.append(body);
  dom.append(inner);
  return { dom, contentDOM: body };
}

function cell(tag: "td" | "th", node: PMNode): View {
  const dom = element(tag);
  dom.colSpan = node.attrs.colspan || 1;
  dom.rowSpan = node.attrs.rowspan || 1;
  if (node.attrs.background) {
    dom.className = "tinted";
    dom.style.setProperty("--bg", node.attrs.background);
  }
  return { dom, contentDOM: dom };
}

function decision(node: PMNode): View {
  const decided = node.attrs.state !== "UNDECIDED";
  const dom = element("li", decided ? "decision decided" : "decision");
  dom.title = decided ? "Decided" : "Undecided";
  const content = element("div");
  dom.append(drawing("decision"), content);
  return { dom, contentDOM: content };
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

/** As the preview lays it out: a width is a percentage unless it can't be. */
function mediaSingle(node: PMNode): View {
  const { layout, width, widthType } = node.attrs;
  const dom = element("figure", `media media-${layout}`);
  if (width) {
    dom.classList.add("sized");
    dom.style.width = `${width}${widthType === "pixel" || width > 100 ? "px" : "%"}`;
  }
  return { dom, contentDOM: dom };
}

/** An image, or a box saying why there is none. */
function image(tag: "div" | "span", src: string, alt: string): View {
  const dom = element(tag, "locked");
  dom.contentEditable = "false";
  const img = element("img", tag === "span" ? "inline-image" : undefined);
  img.src = src;
  img.alt = alt;
  img.addEventListener("error", () => {
    dom.className = `locked ${tag === "span" ? "file-inline" : "file"}`;
    dom.textContent = `Image not found: ${alt || "no description"}`;
  });
  dom.append(img);
  return { dom };
}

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
  decisionItem: decision,
  panel,
  expand,
  nestedExpand: expand,
  layoutSection: box("div", "layout"),
  layoutColumn: column,
  codeBlock,
  table,
  tableRow: box("tr"),
  tableHeader: (n: PMNode) => cell("th", n),
  tableCell: (n: PMNode) => cell("td", n),
  bodiedExtension: box("div", "placeholder", (d, n) => (d.dataset.title = macro(n))),
  extension: atom("div", placeholder, macro),
  inlineExtension: atom("span", placeholder, macro),
  status: atom("span", (n) => `status status-${n.attrs.color}${n.attrs.style === "mixedCase" ? " mixed" : ""}`, (n) => n.attrs.text),
  date: atom("span", fixed("date"), (n) => dateText(n.attrs)),
  mention: atom("span", fixed("mention"), (n) => mentionText(n.attrs)),
  emoji: atom("span", fixed("emoji"), (n) => emojiText(n.attrs)),
  inlineCard: card,
  blockCard: card,
  embedCard: card,
  mediaSingle,
  mediaGroup: box("div", "media-group"),
  caption: box("figcaption"),
  media: atom("div", fixed("file"), (n) => `${n.attrs.type}: ${n.attrs.alt || n.attrs.url || n.attrs.id}`),
  mediaInline: atom("span", fixed("file-inline"), (n) => `file: ${n.attrs.alt || n.attrs.id}`),
  opaqueBlock: atom("div", fixed("placeholder"), (n) => `locked ${n.attrs.json.type}`),
  opaqueInline: atom("span", fixed("placeholder-inline"), (n) => `locked ${n.attrs.json.type}`),
};

/** The views, with the address of each image that may be loaded. */
export function nodeViews(images: Record<string, string>): Record<string, NodeViewConstructor> {
  const source = (url: unknown) =>
    typeof url === "string" && Object.prototype.hasOwnProperty.call(images, url) ? images[url] : undefined;
  return {
    ...views,
    media: (node: PMNode) => {
      const src = source(node.attrs.url);
      return src ? image("div", src, String(node.attrs.alt ?? "")) : (views.media as (n: PMNode) => View)(node);
    },
    inlineExtension: (node: PMNode) => {
      const src =
        node.attrs.extensionKey === "inline-external-image" ? source(node.attrs.parameters?.src) : undefined;
      return src
        ? image("span", src, String(node.attrs.parameters?.alt ?? ""))
        : (views.inlineExtension as (n: PMNode) => View)(node);
    },
  } as unknown as Record<string, NodeViewConstructor>;
}

const coloured = (property: "--fg" | "--bg", className: string) => (mark: Mark) => {
  const dom = element("span", className);
  dom.style.setProperty(property, String(mark.attrs.color));
  return { dom };
};

const marks = {
  code: () => ({ dom: element("code") }),
  textColor: coloured("--fg", "colored"),
  backgroundColor: coloured("--bg", "tinted highlight"),
};

export const markViews = marks as unknown as Record<string, MarkViewConstructor>;
