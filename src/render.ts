// Turns the ADF that `jiraiya convert to-adf` prints into HTML.
//
// It has no dependency on VS Code, so it can be tested on its own. The document
// is untrusted: every string goes through `esc`, every address through
// `linkHref` or `imageSource`, and every value in a style through `color` or `num`.
import { Beside, Places, Stretch, THREAD_MARK, withThreads } from "./comments/place";
import { editTargets } from "./edit";
import { emojiCharacter } from "./emoji";
import { Token, tokens } from "./highlight";

export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

export interface RenderOptions {
  /** The page title, shown above the content. */
  title?: string;
  /** A small line above the title, such as an issue key. */
  subtitle?: string;
  /** Set to false to label `https:` images instead of loading them. */
  remoteImages?: boolean;
  /** Turns the relative path of a local image into an address, if it may load. */
  resolveImage?: (path: string) => string | undefined;
  /** Marks the parts that the preview lets the reader change. */
  editable?: boolean;
  /** Where to show that there are comments. */
  places?: Places;
}

interface Heading {
  id: string;
  level: number;
  text: string;
}

interface Context {
  options: RenderOptions;
  ids: Map<AdfNode, string>;
  headings: Heading[];
  /** Tables of contents met so far. */
  tocs: number;
  /** The number of each task item and status, when they may be changed. */
  tasks: Map<AdfNode, number>;
  statuses: Map<AdfNode, number>;
}

type Attrs = Record<string, unknown>;

// ---- Values from the document ----

export function esc(value: string): string {
  return value.replace(
    /[&<>"'`]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" })[c]!,
  );
}

function str(attrs: Attrs, key: string): string {
  const value = attrs[key];
  return typeof value === "string" ? value : "";
}

/** A finite number from `lo` to `hi`, or undefined. */
function num(value: unknown, lo: number, hi: number): number | undefined {
  return typeof value === "number" && value >= lo && value <= hi ? value : undefined;
}

function color(value: unknown): string | undefined {
  return typeof value === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)
    ? value
    : undefined;
}

function object(value: unknown): Attrs {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Attrs)
    : {};
}

function oneOf(value: unknown, allowed: readonly string[], fallback: string): string {
  return typeof value === "string" && allowed.includes(value) ? value : fallback;
}

function shorten(text: string, max = 300): string {
  const characters = [...text];
  return characters.length > max ? characters.slice(0, max).join("") + "…" : text;
}

function absoluteUrl(value: string, protocols: readonly string[]): string | undefined {
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const linkHref = (value: string) => absoluteUrl(value, ["https:", "http:", "mailto:"]);

/**
 * The path of a local image relative to the document, or undefined when it is
 * not one: an address, an absolute path, or a file that is not an image. It may
 * still climb out with `..`; the caller knows which folder it must stay in.
 */
export function localImagePath(value: string): string | undefined {
  let path = value.split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    // A `%` that is not an escape is part of the name.
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || /^[/\\]/.test(path)) return undefined;
  if (/[\\\0]/.test(path) || !/\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(path)) return undefined;
  return path;
}

/** Where to load the image that a document names, if it may be loaded. */
export function imageSource(value: string, options: RenderOptions): string | undefined {
  const remote = absoluteUrl(value, ["https:"]);
  if (remote) return options.remoteImages === false ? undefined : remote;
  const path = localImagePath(value);
  return path === undefined ? undefined : options.resolveImage?.(path);
}

// ---- Headings and anchors ----

export function plainText(node: AdfNode): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return " ";
  if (node.type === "emoji") return emojiText(node.attrs ?? {});
  if (node.type === "mention") return mentionText(node.attrs ?? {});
  if (node.type === "date") return dateText(node.attrs ?? {});
  if (node.type === "status" || node.type === "placeholder" || node.type === "inlineExtension") {
    return str(node.attrs ?? {}, "text");
  }
  if (node.type === "inlineCard") return str(node.attrs ?? {}, "url");
  return (node.content ?? []).map(plainText).join("");
}

/** Every anchor has this prefix, so none can take an id the page itself uses. */
function anchorId(text: string): string {
  return "h-" + text.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
}

function collectAnchors(
  node: AdfNode,
  cx: Context,
  used = new Set<string>(),
  next = new Map<string, number>(),
): void {
  const attrs = node.attrs ?? {};
  let name: string | undefined;
  if (node.type === "heading") name = plainText(node);
  if (isExtension(node) && attrs.extensionKey === "anchor") name = macroParams(attrs).get("");
  if (name !== undefined) {
    const base = anchorId(name);
    let id = base;
    // Start where the last repeat of this name stopped, or many are quadratic.
    let n = next.get(base) ?? 1;
    while (used.has(id)) id = `${base}-${n++}`;
    next.set(base, n);
    used.add(id);
    cx.ids.set(node, id);
    if (node.type === "heading" && name.trim()) {
      cx.headings.push({ id, level: headingLevel(attrs), text: name.trim() });
    }
  }
  for (const child of node.content ?? []) collectAnchors(child, cx, used, next);
}

const headingLevel = (attrs: Attrs) => Math.trunc(num(attrs.level, 1, 6) ?? 1);

// A page's output must not grow as the product of two things it repeats.
const MAX_TOCS = 5;
const MAX_TOC_ENTRIES = 500;
const MAX_COLUMNS = 200;
const MAX_HTML = 8_000_000;

function tableOfContents(attrs: Attrs, cx: Context): string {
  if (++cx.tocs > MAX_TOCS) {
    return placeholder("Table of contents", `The preview draws only the first ${MAX_TOCS}`);
  }
  const params = macroParams(attrs);
  const level = (key: string, fallback: number) => {
    const n = Number(params.get(key));
    return Number.isInteger(n) && n >= 1 && n <= 6 ? n : fallback;
  };
  const [min, max] = [level("minLevel", 1), level("maxLevel", 6)];
  const headings = cx.headings
    .filter((h) => h.level >= min && h.level <= max)
    .slice(0, MAX_TOC_ENTRIES);
  if (headings.length === 0) return placeholder("Table of contents", "The page has no headings to list");
  let html = "";
  const open: number[] = [];
  for (const h of headings) {
    while (open.length > 1 && open[open.length - 1] > h.level) {
      html += "</li></ul>";
      open.pop();
    }
    if (open.length === 0 || open[open.length - 1] < h.level) {
      html += "<ul>";
      open.push(h.level);
    } else {
      html += "</li>";
      open[open.length - 1] = h.level;
    }
    html += `<li><a href="#${esc(h.id)}">${esc(h.text)}</a>`;
  }
  return `<nav class="toc" aria-label="Table of contents">${html}${"</li></ul>".repeat(open.length)}</nav>`;
}

// ---- Small pieces ----

export function icon(name: "info" | "note" | "success" | "warning" | "error" | "link" | "file" | "decision"): string {
  const shapes = {
    info: '<circle cx="8" cy="8" r="7"/><path class="cut" d="M8 7.2v4M8 4.4v.6"/>',
    note: '<rect x="2" y="1" width="12" height="14" rx="1.5"/><path class="cut" d="M5 5h6M5 8h6M5 11h3"/>',
    success: '<circle cx="8" cy="8" r="7"/><path class="cut" d="m4.8 8.2 2.3 2.3 4.2-4.6"/>',
    warning: '<path d="M8 1 15.5 14.5H.5z"/><path class="cut" d="M8 6v4M8 12v.4"/>',
    error: '<circle cx="8" cy="8" r="7"/><path class="cut" d="m5.4 5.4 5.2 5.2M10.6 5.4l-5.2 5.2"/>',
    link: '<path class="line" d="M6.5 9.5 9.5 6.5M7 4.5l1.6-1.6a3.2 3.2 0 0 1 4.5 4.5L11.5 9M9 11.5l-1.6 1.6a3.2 3.2 0 0 1-4.5-4.5L4.5 7"/>',
    file: '<path class="line" d="M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3"/>',
    decision: '<path class="line" d="M3 13V9.5A2.5 2.5 0 0 1 5.5 7H13M10 4l3 3-3 3"/>',
  };
  return `<svg class="icon" viewBox="0 0 16 16" aria-hidden="true">${shapes[name]}</svg>`;
}

/** A visible box for something the preview knows about but cannot draw. */
function placeholder(label: string, detail = "", body = "", attributes = ' class="placeholder"'): string {
  return (
    `<div${attributes}><div class="placeholder-label">${esc(label)}</div>` +
    (detail ? `<div class="placeholder-detail">${esc(shorten(detail))}</div>` : "") +
    (body ? `<div class="placeholder-body">${body}</div>` : "") +
    "</div>"
  );
}

function inlinePlaceholder(label: string, title = ""): string {
  return `<span class="placeholder-inline" title="${esc(shorten(title))}">${esc(shorten(label))}</span>`;
}

export function emojiText(attrs: Attrs): string {
  const shortName = str(attrs, "shortName");
  return emojiCharacter(shortName, str(attrs, "id"), str(attrs, "text")) ?? shortName;
}

export function mentionText(attrs: Attrs): string {
  const text = str(attrs, "text") || str(attrs, "id") || "unknown";
  return text.startsWith("@") ? text : `@${text}`;
}

const DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export function dateText(attrs: Attrs): string {
  const raw = attrs.timestamp;
  const ms = typeof raw === "string" && /^-?\d+$/.test(raw) ? Number(raw) : raw;
  const date = new Date(typeof ms === "number" ? ms : NaN);
  return Number.isNaN(date.getTime()) ? `Invalid date: ${shorten(String(raw), 40)}` : DATE.format(date);
}

/** What a card points to: its address, and the text to show for it. */
function cardTarget(attrs: Attrs): { href?: string; text: string } {
  const data = object(attrs.data);
  const url = str(attrs, "url") || str(data, "url");
  const href = linkHref(url);
  return { href, text: str(data, "name") || url || "Card without an address" };
}

/** An anchor when `href` may be followed, and otherwise the same box without one. */
function linked(cls: string, href: string | undefined, html: string, title = ""): string {
  const attrs = `class="${cls}"` + (title ? ` title="${esc(shorten(title))}"` : "");
  return href ? `<a ${attrs} href="${esc(href)}">${html}</a>` : `<span ${attrs}>${html}</span>`;
}

function blockCard(attrs: Attrs, embed: boolean): string {
  const { href, text } = cardTarget(attrs);
  const source = object(attrs.datasource);
  const host = href ? new URL(href).host : "";
  let kind = embed ? "Embedded page, not loaded in the preview" : host;
  let title = text;
  if (Object.keys(source).length > 0) {
    const jql = str(object(source.parameters), "jql");
    kind = "Table of linked data, not loaded in the preview";
    title = jql || (text === "Card without an address" ? "Data source" : text);
  }
  const card = linked(
    "card",
    href,
    `<span class="card-title">${icon("link")}<span>${esc(title)}</span></span>` +
      (kind ? `<span class="card-kind">${esc(kind)}</span>` : ""),
    href ?? "",
  );
  const layout = oneOf(attrs.layout, MEDIA_LAYOUTS, "center");
  if (!embed) {
    // Only a table of linked data has a layout, and its width is in pixels.
    const width = num(attrs.width, 1, 10_000);
    const own = width === undefined ? breakoutClass(layout) : "breakout";
    return `<div class="block-card ${own}"${width === undefined ? "" : ` style="--width:${width}px"`}>${card}</div>`;
  }
  const width = num(attrs.width, 1, 100);
  const style = width === undefined ? "" : ` style="width:${width}%"`;
  return `<div class="block-card embed media-${layout} ${breakoutClass(layout)}"${style}>${card}</div>`;
}

// ---- Extensions (macros) ----

const isExtension = (node: AdfNode) =>
  ["extension", "bodiedExtension", "inlineExtension", "multiBodiedExtension"].includes(node.type);

/** The `macroParams` of a Confluence macro, by name. */
function macroParams(attrs: Attrs): Map<string, string> {
  const params = object(object(attrs.parameters).macroParams);
  return new Map(
    Object.entries(params).map(([key, param]) => {
      const value = object(param).value;
      return [key, typeof value === "string" ? value : JSON.stringify(value ?? null)];
    }),
  );
}

function extension(node: AdfNode, cx: Context): string {
  const attrs = node.attrs ?? {};
  const key = str(attrs, "extensionKey") || "unknown";
  const id = cx.ids.get(node);
  const params = [...macroParams(attrs)].map(([k, v]) => (k ? `${k}: ${v}` : v)).join(", ");
  const detail = params || (attrs.parameters ? JSON.stringify(attrs.parameters) : "");
  const label = `Macro: ${key}`;
  if (node.type === "inlineExtension") {
    if (key === "inline-external-image") {
      const parameters = object(attrs.parameters);
      const size = (key: string) => Number(str(parameters, key)) || undefined;
      const sizes = { width: size("width"), height: size("height") };
      return inlineImage(str(parameters, "src"), str(parameters, "alt"), sizes, "", cx);
    }
    const text = str(attrs, "text") || (key === "anchor" && detail ? detail : "");
    const html = inlinePlaceholder(text ? `${key}: ${text}` : label, detail);
    return id ? `<span id="${esc(id)}">${html}</span>` : html;
  }
  if (key === "toc") return tableOfContents(attrs, cx);
  const cls = classAttr("placeholder", breakoutClass(attrs.layout));
  const anchor = id ? ` id="${esc(id)}"` : "";
  return placeholder(label, detail || str(attrs, "text"), blocks(node.content, cx), cls + anchor);
}

/** A block shared between pages. Only its first page holds the content. */
function syncBlock(node: AdfNode, cx: Context, mode: { cls: string; style: string }): string {
  const body = blocks(node.content, cx);
  return placeholder(
    body ? "Synced block" : "Synced block, whose content is on another page",
    str(node.attrs ?? {}, "resourceId"),
    body,
    classAttr("placeholder sync", mode.cls) + styleAttr(mode.style),
  );
}

// ---- Media ----

const MEDIA_LAYOUTS = [
  "center", "wide", "full-width", "wrap-left", "wrap-right", "align-start", "align-end",
] as const;

const breakoutClass = (layout: unknown) =>
  layout === "wide" ? "wide" : layout === "full-width" ? "full" : "";

function mark(node: AdfNode, type: string): Attrs | undefined {
  const found = node.marks?.find((m) => m.type === type);
  return found && (found.attrs ?? {});
}

function borderStyle(node: AdfNode): string {
  const border = mark(node, "border");
  if (!border) return "";
  return `border:${num(border.size, 1, 3) ?? 1}px solid ${color(border.color) ?? "#000000"};`;
}

/** The name of a file that only Atlassian holds, or that may not be loaded. */
function mediaName(attrs: Attrs): { label: string; detail: string } {
  const url = str(attrs, "url");
  const alt = str(attrs, "alt");
  const attachment = /^attachment:/i.test(url);
  const kind = attachment || !url ? "Attachment" : "Image not shown";
  const detail = attachment ? url.slice("attachment:".length) : url || str(attrs, "id");
  return { label: alt ? `${kind}: ${alt}` : kind, detail };
}

/** The `width` and `height` of an image, as attributes. */
function sizeAttrs(attrs: Attrs): string {
  const [width, height] = [num(attrs.width, 1, 10_000), num(attrs.height, 1, 10_000)];
  return (width ? ` width="${Math.round(width)}"` : "") + (height ? ` height="${Math.round(height)}"` : "");
}

/** An image or file. A link cannot hold another, so `outer` is used only when it has none. */
function media(node: AdfNode, cx: Context, outer?: Attrs): string {
  const attrs = node.attrs ?? {};
  const width = num(attrs.width, 1, 10_000);
  const src = imageSource(str(attrs, "url"), cx.options);
  let html: string;
  if (src) {
    html = `<img src="${esc(src)}" alt="${esc(str(attrs, "alt"))}"${sizeAttrs(attrs)}${styleAttr(borderStyle(node))}>`;
  } else {
    const { label, detail } = mediaName(attrs);
    const style = (width ? `max-width:${width}px;` : "") + borderStyle(node);
    html =
      `<span class="file"${styleAttr(style)}>${icon("file")}` +
      `<span class="file-label">${esc(label)}</span>` +
      (detail ? `<span class="file-detail">${esc(shorten(detail))}</span>` : "") +
      "</span>";
  }
  if (mark(node, "annotation")) html = `<span class="annotation media-comment" title="Inline comment">${html}</span>`;
  const link = mark(node, "link") ?? outer;
  return link ? linked("media-link", linkHref(str(link, "href")), html, str(link, "href")) : html;
}

function inlineImage(url: string, alt: string, sizes: Attrs, style: string, cx: Context): string {
  const src = imageSource(url, cx.options);
  if (!src) return inlinePlaceholder(alt || url || "Image not shown", url);
  return `<img class="inline-image" src="${esc(src)}" alt="${esc(alt)}"${sizeAttrs(sizes)}${styleAttr(style)}>`;
}

function mediaInline(node: AdfNode, cx: Context): string {
  const attrs = node.attrs ?? {};
  const style = borderStyle(node);
  if (str(attrs, "url")) return inlineImage(str(attrs, "url"), str(attrs, "alt"), attrs, style, cx);
  const { label, detail } = mediaName(attrs);
  return (
    `<span class="file-inline" title="${esc(shorten(detail))}"${styleAttr(style)}>` +
    `${icon("file")}${esc(shorten(label))}</span>`
  );
}

function mediaSingle(node: AdfNode, cx: Context): string {
  const attrs = node.attrs ?? {};
  const layout = oneOf(attrs.layout, MEDIA_LAYOUTS, "center");
  // A percentage by default. Anything over 100 can only have meant pixels.
  const width = num(attrs.width, 1, 10_000);
  const unit = attrs.widthType === "pixel" || (width ?? 0) > 100 ? "px" : "%";
  let html = "";
  for (const child of node.content ?? []) {
    if (child.type === "caption") html += `<figcaption>${inlines(child.content, cx)}</figcaption>`;
    else html += child.type === "media" ? media(child, cx, mark(node, "link")) : block(child, cx);
  }
  const sized = width === undefined ? "" : ` sized" style="width:${width}${unit}`;
  return `<figure class="media media-${layout} ${breakoutClass(layout)}${sized}">${html}</figure>`;
}

// ---- Tables ----

function table(node: AdfNode, cx: Context): string {
  const attrs = node.attrs ?? {};
  const children = node.content ?? [];
  const rows = children.filter((c) => c.type === "tableRow");
  const numbered = attrs.isNumberColumnEnabled === true;

  const widths = (rows[0]?.content ?? []).flatMap((cell): (number | undefined)[] => {
    const span = cellSpan(cell.attrs?.colspan);
    const given = Array.isArray(cell.attrs?.colwidth) ? cell.attrs.colwidth : [];
    return Array.from({ length: span }, (_, i) => num(given[i], 1, 10_000));
  });
  const sized = widths.length <= MAX_COLUMNS && widths.some((w) => w !== undefined);
  const columns = sized
    ? `<colgroup>${numbered ? '<col style="width:42px">' : ""}` +
      widths.map((w) => (w === undefined ? "<col>" : `<col style="width:${w}px">`)).join("") +
      "</colgroup>"
    : "";

  let count = 0;
  let body = "";
  rows.forEach((row, index) => {
    const cells = row.content ?? [];
    const header = index === 0 && cells.length > 0 && cells.every((c) => c.type === "tableHeader");
    const number = numbered ? `<td class="row-number">${header ? "" : ++count}</td>` : "";
    body += `<tr>${number}${cells.map((c) => tableCell(c, cx)).join("")}</tr>`;
  });

  const captions = children
    .filter((c) => c.type === "caption")
    .map((c) => `<div class="table-caption">${inlines(c.content, cx)}</div>`);
  const others = children.filter((c) => c.type !== "tableRow" && c.type !== "caption");
  const width = num(attrs.width, 1, 10_000);
  // An explicit width wins over the layout, as it does in Confluence.
  const style = width === undefined ? "" : ` style="--width:${width}px"`;
  const side = attrs.layout === "align-start" ? "at-start" : attrs.layout === "align-end" ? "at-end" : "";
  const cls = classAttr("table", width === undefined ? breakoutClass(attrs.layout) : "breakout", side);
  return (
    `<div${cls}${style}><table${sized ? ' class="fixed"' : ""}>${columns}<tbody>${body}</tbody></table>` +
    `${captions.join("")}</div>${blocks(others, cx)}`
  );
}

const cellSpan = (value: unknown) => Math.trunc(num(value, 1, 1000) ?? 1);

function tableCell(node: AdfNode, cx: Context): string {
  if (node.type !== "tableCell" && node.type !== "tableHeader") return `<td>${block(node, cx)}</td>`;
  const attrs = node.attrs ?? {};
  const tag = node.type === "tableHeader" ? "th" : "td";
  const [colspan, rowspan] = [cellSpan(attrs.colspan), cellSpan(attrs.rowspan)];
  const background = color(attrs.background) ?? color(mark(node, "backgroundColor")?.color);
  const valign = oneOf(attrs.valign, ["top", "middle", "bottom"], "");
  const style =
    (background ? `--bg:${background};` : "") +
    (valign ? `vertical-align:${valign};` : "") +
    borderStyle(node);
  return (
    `<${tag}${colspan > 1 ? ` colspan="${colspan}"` : ""}${rowspan > 1 ? ` rowspan="${rowspan}"` : ""}` +
    `${background ? ' class="tinted"' : ""}${style ? ` style="${style}"` : ""}>${blocks(node.content, cx)}</${tag}>`
  );
}

// ---- Panels ----

const PANELS = new Map<string, "info" | "note" | "success" | "warning" | "error">([
  ["info", "info"],
  ["note", "note"],
  ["tip", "success"],
  ["success", "success"],
  ["warning", "warning"],
  ["error", "error"],
]);

function panel(node: AdfNode, cx: Context, mode: { cls: string; style: string }): string {
  const attrs = node.attrs ?? {};
  const type = str(attrs, "panelType");
  const known = PANELS.get(type);
  const body = `<div class="panel-body">${blocks(node.content, cx)}</div>`;
  if (known) {
    return `<div class="panel panel-${known} ${mode.cls}"${styleAttr(mode.style)}>${icon(known)}${body}</div>`;
  }
  const background = type === "custom" ? color(attrs.panelColor) : undefined;
  const shortName = str(attrs, "panelIcon");
  const emoji =
    type === "custom"
      ? emojiText({ shortName, id: str(attrs, "panelIconId"), text: str(attrs, "panelIconText") })
      : "";
  const unknown = type === "custom" ? "" : `<div class="placeholder-label">Unknown panel type: ${esc(shorten(type, 40))}</div>`;
  const style = (background ? `--bg:${background};` : "") + mode.style;
  return (
    `<div class="panel panel-custom ${background ? "tinted" : ""} ${mode.cls}"${styleAttr(style)}>` +
    `${emoji ? `<span class="icon${/^:.*:$/.test(emoji) ? " icon-name" : ""}">${esc(emoji)}</span>` : ""}` +
    `${unknown ? `<div class="panel-body">${unknown}${blocks(node.content, cx)}</div>` : body}</div>`
  );
}

// ---- Blocks ----

const styleAttr = (style: string) => (style ? ` style="${style}"` : "");

const ALIGN = new Map<unknown, string>([["center", "center"], ["end", "end"], ["right", "end"]]);

/** The class and style of the marks a block can carry. */
function blockMarks(node: AdfNode): { cls: string; style: string } {
  const cls: string[] = [];
  let style = "";
  for (const { type, attrs = {} } of node.marks ?? []) {
    if (type === "alignment") cls.push(`align-${ALIGN.get(attrs.align) ?? "start"}`);
    else if (type === "indentation") style += `margin-left:${Math.trunc(num(attrs.level, 1, 6) ?? 0) * 30}px;`;
    else if (type === "fontSize") cls.push(attrs.fontSize === "small" ? "small" : "");
    else if (type === "breakout") {
      const width = num(attrs.width, 1, 10_000);
      if (width === undefined) cls.push(breakoutClass(attrs.mode));
      else {
        cls.push("breakout");
        style += `--width:${width}px;`;
      }
    }
  }
  return { cls: cls.filter(Boolean).join(" "), style };
}

function classAttr(...names: string[]): string {
  const cls = names.filter(Boolean).join(" ");
  return cls ? ` class="${cls}"` : "";
}

function taskItem(node: AdfNode, cx: Context): string {
  const done = node.attrs?.state === "DONE";
  const n = cx.tasks.get(node);
  return (
    `<li class="task"><input type="checkbox" ${n === undefined ? "disabled" : `data-task="${n}"`}${done ? " checked" : ""} aria-label="${done ? "Done" : "To do"}">` +
    `<div>${mixed(node.content, cx)}</div></li>`
  );
}

/** Each line of `code` in a span of its own, with its tokens inside. */
function codeLines(code: string, found: Token[]): string {
  let html = "";
  let at = 0;
  let next = 0;
  // Split with the line ends kept, so that offsets stay true.
  const parts = code.split(/(\r\n|\r|\n)/);
  for (let i = 0; i < parts.length; i += 2) {
    const end = at + parts[i].length;
    let line = "";
    let done = at;
    while (next < found.length && found[next].from < end) {
      const { from, to, cls } = found[next];
      const start = Math.max(from, at);
      const stop = Math.min(to, end);
      if (stop > start) {
        line += `${esc(code.slice(done, start))}<span class="${esc(cls)}">${esc(code.slice(start, stop))}</span>`;
        done = stop;
      }
      // A token that goes on is finished on a later line.
      if (to > end) break;
      next++;
    }
    html += `<span class="line">${line}${esc(code.slice(done, end))}\n</span>`;
    at = end + (parts[i + 1]?.length ?? 0);
  }
  return html;
}

function codeBlock(node: AdfNode, mode: { cls: string; style: string }): string {
  const attrs = node.attrs ?? {};
  const code = (node.content ?? []).map((c) => c.text ?? "").join("");
  const language = str(attrs, "language");
  return (
    `<pre${classAttr("code", attrs.hideLineNumbers === true ? "" : "numbered", attrs.wrap === true ? "wrap" : "", mode.cls)}` +
    `${styleAttr(mode.style)}${language ? ` title="${esc(shorten(language, 60))}"` : ""}>` +
    `<code>${codeLines(code, tokens(code, language))}</code></pre>`
  );
}

function blocks(nodes: AdfNode[] | undefined, cx: Context): string {
  return (nodes ?? []).map((n) => block(n, cx)).join("");
}

function block(node: AdfNode, cx: Context): string {
  const attrs = node.attrs ?? {};
  const mode = blockMarks(node);
  const plain = `${classAttr(mode.cls)}${styleAttr(mode.style)}`;
  switch (node.type) {
    case "paragraph":
      return `<p${plain}>${inlines(node.content, cx) || '<br class="empty">'}</p>`;
    case "heading": {
      const tag = `h${headingLevel(attrs)}`;
      return `<${tag} id="${esc(cx.ids.get(node) ?? "")}"${plain}>${inlines(node.content, cx)}</${tag}>`;
    }
    case "bulletList":
      return `<ul>${blocks(node.content, cx)}</ul>`;
    case "orderedList": {
      const order = num(attrs.order, 0, 1e9);
      return `<ol${order === undefined ? "" : ` start="${Math.trunc(order)}"`}>${blocks(node.content, cx)}</ol>`;
    }
    case "listItem":
      return `<li>${blocks(node.content, cx)}</li>`;
    case "taskList":
      return `<ul class="tasks">${blocks(node.content, cx)}</ul>`;
    case "taskItem":
    case "blockTaskItem":
      return taskItem(node, cx);
    case "decisionList":
      return `<ul class="decisions">${blocks(node.content, cx)}</ul>`;
    case "decisionItem": {
      const decided = attrs.state === "DECIDED";
      return (
        `<li class="decision${decided ? " decided" : ""}" title="${decided ? "Decided" : "Undecided"}">` +
        `${icon("decision")}<div>${mixed(node.content, cx)}</div></li>`
      );
    }
    case "blockquote":
      return `<blockquote>${blocks(node.content, cx)}</blockquote>`;
    case "codeBlock":
      return codeBlock(node, mode);
    case "rule":
      return `<hr${plain}>`;
    case "panel":
      return panel(node, cx, mode);
    case "expand":
    case "nestedExpand":
      return (
        `<details${classAttr("expand", mode.cls)}${styleAttr(mode.style)}>` +
        `<summary>${esc(str(attrs, "title")) || "Click here to expand..."}</summary>` +
        `<div class="expand-body">${blocks(node.content, cx)}</div></details>`
      );
    case "layoutSection":
      return `<div${classAttr("layout", mode.cls)}${styleAttr(mode.style)}>${blocks(node.content, cx)}</div>`;
    case "layoutColumn": {
      const width = num(attrs.width, 1, 100) ?? 50;
      const align = { top: "flex-start", middle: "center", bottom: "flex-end" }[
        oneOf(attrs.valign, ["middle", "bottom"], "top") as "top" | "middle" | "bottom"
      ];
      return `<div class="column" style="flex:${width} 1 0;justify-content:${align}">${blocks(node.content, cx)}</div>`;
    }
    case "table":
      return table(node, cx);
    case "mediaSingle":
      return mediaSingle(node, cx);
    case "mediaGroup":
      return `<div class="media-group">${blocks(node.content, cx)}</div>`;
    case "media":
      return media(node, cx);
    case "blockCard":
      return blockCard(attrs, false);
    case "embedCard":
      return blockCard(attrs, true);
    case "extension":
    case "bodiedExtension":
    case "multiBodiedExtension":
      return extension(node, cx);
    case "syncBlock":
    case "bodiedSyncBlock":
      return syncBlock(node, cx, mode);
    case "extensionFrame":
      return `<div class="frame">${blocks(node.content, cx)}</div>`;
    case "caption":
      return `<p class="small">${inlines(node.content, cx)}</p>`;
    default:
      if (INLINE.has(node.type)) return `<p>${inline(node, cx)}</p>`;
      return placeholder(`Unsupported content: ${node.type}`, unknownDetail(node), mixed(node.content, cx));
  }
}

// ---- Inline content ----

export const INLINE = new Set([
  "text", "hardBreak", "emoji", "status", "date", "mention", "inlineCard", "placeholder", "mediaInline",
  "inlineExtension",
]);

const unknownDetail = (node: AdfNode) =>
  [node.text, node.attrs && JSON.stringify(node.attrs)].filter(Boolean).join(" ");

function inlines(nodes: AdfNode[] | undefined, cx: Context): string {
  return (nodes ?? []).map((n) => inline(n, cx)).join("");
}

/** Children that are inline by the schema, but may be blocks in some documents. */
function mixed(nodes: AdfNode[] | undefined, cx: Context): string {
  return (nodes ?? []).map((n) => (INLINE.has(n.type) ? inline(n, cx) : block(n, cx))).join("");
}

function inline(node: AdfNode, cx: Context): string {
  return applyMarks(node, inlineContent(node, cx));
}

function inlineContent(node: AdfNode, cx: Context): string {
  const attrs = node.attrs ?? {};
  switch (node.type) {
    case "text":
      return esc(node.text ?? "");
    case "hardBreak":
      return "<br>";
    case "emoji":
      return `<span class="emoji" title="${esc(str(attrs, "shortName"))}">${esc(emojiText(attrs))}</span>`;
    case "status": {
      const hex = color(attrs.color);
      const named = oneOf(attrs.color, ["purple", "blue", "red", "yellow", "green"], "neutral");
      const cls = classAttr("status", hex ? "tinted" : `status-${named}`, attrs.style === "mixedCase" ? "mixed" : "");
      const n = cx.statuses.get(node);
      const edit =
        n === undefined
          ? ""
          : ` data-status="${n}" data-color="${esc(str(attrs, "color"))}" tabindex="0" role="button"`;
      return `<span${cls}${hex ? ` style="--bg:${hex}"` : ""}${edit}>${esc(str(attrs, "text"))}</span>`;
    }
    case "date":
      return `<span class="date">${esc(dateText(attrs))}</span>`;
    case "mention":
      return `<span class="mention" title="${esc(str(attrs, "id"))}">${esc(mentionText(attrs))}</span>`;
    case "inlineCard": {
      const { href, text } = cardTarget(attrs);
      return linked("inline-card", href, `${icon("link")}${esc(shorten(text))}`, text);
    }
    case "placeholder":
      return `<span class="hint">${esc(str(attrs, "text"))}</span>`;
    case "mediaInline":
      return mediaInline(node, cx);
    case "inlineExtension":
      return extension(node, cx);
    default:
      return inlinePlaceholder(
        `Unsupported content: ${node.type}` + (plainText(node) ? ` (${plainText(node)})` : ""),
        unknownDetail(node),
      );
  }
}

/** A link in the text. One that the preview does not follow says where it goes. */
function textLink(attrs: Attrs, html: string): string {
  const href = str(attrs, "href");
  if (href.startsWith("#")) {
    let name = href.slice(1);
    try {
      name = decodeURIComponent(name);
    } catch {
      // Not percent-encoded.
    }
    return `<a href="#${esc(anchorId(name))}">${html}</a>`;
  }
  const url = linkHref(href);
  const title = str(attrs, "title");
  return url
    ? `<a href="${esc(url)}" title="${esc(shorten(title || url))}">${html}</a>`
    : `<span class="dead-link" title="${esc(shorten(`Not followed in the preview: ${href}`))}">${html}</span>`;
}

function applyMarks(node: AdfNode, content: string): string {
  let html = content;
  let link: Attrs | undefined;
  for (const { type, attrs = {} } of [...(node.marks ?? [])].sort(
    (a, b) => Number(b.type === "code") - Number(a.type === "code"),
  )) {
    switch (type) {
      case "code":
        html = `<code>${html}</code>`;
        break;
      case "strong":
        html = `<strong>${html}</strong>`;
        break;
      case "em":
        html = `<em>${html}</em>`;
        break;
      case "strike":
        html = `<s>${html}</s>`;
        break;
      case "underline":
        html = `<u>${html}</u>`;
        break;
      case "subsup": {
        const tag = attrs.type === "sup" ? "sup" : "sub";
        html = `<${tag}>${html}</${tag}>`;
        break;
      }
      case "textColor": {
        const fg = color(attrs.color);
        if (fg) html = `<span class="colored" style="--fg:${fg}">${html}</span>`;
        break;
      }
      case "backgroundColor": {
        const bg = color(attrs.color);
        if (bg) html = `<span class="tinted highlight" style="--bg:${bg}">${html}</span>`;
        break;
      }
      case "annotation":
        html = `<span class="annotation" title="Inline comment">${html}</span>`;
        break;
      case THREAD_MARK: {
        const ids = Array.isArray(attrs.threads) ? attrs.threads.join(" ") : "";
        html = `<span class="thread${attrs.resolved === true ? " resolved" : ""}" data-thread="${esc(ids)}" tabindex="0" title="Comment">${html}</span>`;
        break;
      }
      case "link":
        link = attrs;
        break;
      // Drawn by the node itself, or with nothing to show.
      case "border":
      case "dataConsumer":
      case "fragment":
        break;
      default:
        html = `<span class="unknown-mark" title="${esc(shorten(`Unsupported formatting: ${type}`))}">${html}</span>`;
    }
  }
  return link ? textLink(link, html) : html;
}

/** The button by a block whose comments cannot be put on their words. */
const besideButton = ({ threads, resolved }: Beside) =>
  `<button type="button" class="thread-beside${resolved ? " resolved" : ""}" data-thread="${esc(threads.join(" "))}" title="Comment on this block" aria-label="Comment on this block"></button>`;

/** Code is drawn as a whole, with its colours, so its comments go beside it. */
function drawable(doc: AdfNode, places: Places = { stretches: [], beside: [] }): Places {
  const inCode = ({ block }: Stretch) => {
    let node: AdfNode | undefined = doc;
    for (const index of block) node = node?.content?.[index];
    return node?.type === "codeBlock";
  };
  const code = places.stretches.filter(inCode).map((s) => ({ index: s.block[0], threads: s.threads, resolved: s.resolved }));
  return code.length
    ? { stretches: places.stretches.filter((s) => !inCode(s)), beside: [...places.beside, ...code] }
    : places;
}

/** Renders a whole ADF document as the HTML of the page's content. */
export function renderAdf(page: AdfNode, options: RenderOptions = {}): string {
  const { stretches, beside } = drawable(page, options.places);
  const doc = withThreads(page, stretches);
  const targets = options.editable ? editTargets(doc) : { tasks: [], statuses: [] };
  const numbers = (nodes: AdfNode[]) => new Map(nodes.map((n, i) => [n, i]));
  const cx: Context = {
    options,
    ids: new Map(),
    headings: [],
    tocs: 0,
    tasks: numbers(targets.tasks),
    statuses: numbers(targets.statuses),
  };
  collectAnchors(doc, cx);
  const subtitle = options.subtitle ? `<p class="page-subtitle">${esc(options.subtitle)}</p>` : "";
  const title = options.title ? `<h1 class="page-title">${esc(options.title)}</h1>` : "";
  let body = "";
  (doc.content ?? []).forEach((node, index) => {
    const html = block(node, cx);
    body += beside.filter((b) => b.index === index).map(besideButton).join("");
    // On the block's own element, so that the layout stays as it is.
    body += options.editable ? html.replace(/^<[a-z][a-z0-9]*/, `$& data-block="${index}" tabindex="0"`) : html;
  });
  const html = subtitle + title + body;
  if (html.length <= MAX_HTML) return html;
  return title + placeholder("Too large to preview", "The page is too large for the preview to show");
}
