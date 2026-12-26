// What can be typed, after Confluence: Markdown as you go, keyboard shortcuts,
// and the things the `/` menu inserts. It needs no DOM, so it can be tested on
// its own.
import { chainCommands, setBlockType } from "@atlaskit/editor-prosemirror/commands";
import type { Node as PMNode, NodeType } from "@atlaskit/editor-prosemirror/model";
import { EditorState, Selection, Transaction } from "@atlaskit/editor-prosemirror/state";
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore } from "prosemirror-tables";
import { emojiCharacter } from "../emoji";
import { schema } from "./model";

export type Cmd = (state: EditorState, dispatch?: (tr: Transaction) => void) => boolean;

const { nodes, marks } = schema;
const paragraph = () => nodes.paragraph.create();

/** The cursor at the first place to type at or after `pos`. */
const at = (tr: Transaction, pos: number) => tr.setSelection(Selection.near(tr.doc.resolve(pos))).scrollIntoView();

// ---- Blocks ----

/**
 * Puts `node` where the cursor's paragraph is, if that is empty, and after it
 * otherwise. It does nothing where `node` may not be.
 */
function insertBlock(node: () => PMNode): Cmd {
  return (state, dispatch) => {
    const { $from } = state.selection;
    if (!$from.parent.isTextblock || $from.depth === 0) return false;
    const block = node();
    const parent = $from.node(-1);
    const empty = $from.parent.type === nodes.paragraph && $from.parent.content.size === 0;
    const index = $from.index(-1) + (empty ? 0 : 1);
    if (!parent.canReplaceWith(index, empty ? index + 1 : index, block.type)) return false;
    if (!dispatch) return true;
    const from = empty ? $from.before() : $from.after();
    const tr = state.tr.replaceWith(from, empty ? $from.after() : from, block);
    // A rule holds nothing to type in, so the cursor goes past it.
    if (block.isLeaf) {
      const after = from + block.nodeSize;
      if (!tr.doc.nodeAt(after)) tr.insert(after, paragraph());
      dispatch(at(tr, after + 1));
    } else dispatch(at(tr, from + 1));
    return true;
  };
}

/** Turns the cursor's paragraph into what `wrap` makes of its content. */
function turnInto(wrap: (content: PMNode) => PMNode): Cmd {
  return (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.parent.type !== nodes.paragraph || $from.depth === 0) return false;
    let block: PMNode;
    try {
      block = wrap($from.parent);
      block.check();
    } catch {
      return false;
    }
    const index = $from.index(-1);
    if (!$from.node(-1).canReplaceWith(index, index + 1, block.type)) return false;
    if (!dispatch) return true;
    const from = $from.before();
    dispatch(at(state.tr.replaceWith(from, $from.after(), block), from + 1));
    return true;
  };
}

const list = (type: NodeType, attrs?: object) =>
  turnInto((p) => type.create(attrs, nodes.listItem.create(null, nodes.paragraph.create(null, p.content))));
const bullet = list(nodes.bulletList);
const ordered = (order = 1) => list(nodes.orderedList, { order });
const tasks = turnInto((p) => nodes.taskList.create({ localId: "" }, nodes.taskItem.create({ localId: "", state: "TODO" }, p.content)));
const decisions = turnInto((p) =>
  nodes.decisionList.create({ localId: "" }, nodes.decisionItem.create({ localId: "", state: "DECIDED" }, p.content)),
);
const quote = turnInto((p) => nodes.blockquote.create(null, p.copy(p.content)));
const heading = (level: number) => setBlockType(nodes.heading, { level }) as unknown as Cmd;
const code = (language?: string) =>
  setBlockType(nodes.codeBlock, language ? { language } : {}) as unknown as Cmd;

const rule = insertBlock(() => nodes.rule.create());
const panel = (panelType: string) => insertBlock(() => nodes.panel.create({ panelType }, paragraph()));
const expand = (title: string): Cmd =>
  // An expand inside another, or in a table, is of another kind.
  chainCommands(
    insertBlock(() => nodes.expand.create({ title }, paragraph())) as never,
    insertBlock(() => nodes.nestedExpand.create({ title }, paragraph())) as never,
  ) as unknown as Cmd;
const layout = (...widths: number[]) =>
  insertBlock(() =>
    nodes.layoutSection.create(
      null,
      widths.map((width) => nodes.layoutColumn.create({ width }, paragraph())),
    ),
  );
const table = insertBlock(() => {
  const row = (cell: NodeType) => nodes.tableRow.create(null, [0, 1, 2].map(() => cell.create(null, paragraph())));
  return nodes.table.create(null, [row(nodes.tableHeader), row(nodes.tableCell), row(nodes.tableCell)]);
});

// ---- Inline ----

function insertInline(node: () => PMNode): Cmd {
  return (state, dispatch) => {
    const { $from } = state.selection;
    const inline = node();
    if (!$from.parent.canReplaceWith($from.index(), $from.index(), inline.type)) return false;
    dispatch?.(state.tr.replaceSelectionWith(inline, false).insertText(" ").scrollIntoView());
    return true;
  };
}

const status = (color: string, text: string) =>
  insertInline(() => nodes.status.create({ text: text || "Status", color }));

/** Midnight UTC of `day`, or of today, in milliseconds. */
function timestamp(day: string): string | undefined {
  const now = new Date();
  const given = /^(\d{4})-(\d\d)-(\d\d)$/.exec(day.trim());
  if (day.trim() && !given) return undefined;
  const [y, m, d] = given ? [+given[1], +given[2] - 1, +given[3]] : [now.getFullYear(), now.getMonth(), now.getDate()];
  const time = Date.UTC(y, m, d);
  return new Date(time).getUTCDate() === d ? String(time) : undefined;
}

const date = (day: string): Cmd => {
  const time = timestamp(day);
  return time === undefined ? () => false : insertInline(() => nodes.date.create({ timestamp: time }));
};

// ---- The `/` menu ----

export interface Insert {
  title: string;
  /** What may be typed for it, after the `/`. */
  words: string[];
  /** What may be typed after the word and a space. */
  takes?: string;
  run(argument: string): Cmd;
}

const item = (title: string, words: string, run: Insert["run"], takes?: string): Insert => ({
  title,
  words: words.split("|"),
  run,
  takes,
});

export const INSERTS: Insert[] = [
  ...[1, 2, 3, 4, 5, 6].map((n) => item(`Heading ${n}`, `h${n}|heading ${n}`, () => heading(n))),
  item("Bulleted list", "bullet list|ul", () => bullet),
  item("Numbered list", "numbered list|ordered list|ol", () => ordered()),
  item("Action item", "action item|task|todo", () => tasks),
  item("Decision", "decision", () => decisions),
  item("Table", "table", () => table),
  item("Info panel", "info panel|panel info", () => panel("info")),
  item("Note panel", "note panel|panel note", () => panel("note")),
  item("Success panel", "success panel|panel success", () => panel("success")),
  item("Warning panel", "warning panel|panel warning", () => panel("warning")),
  item("Error panel", "error panel|panel error", () => panel("error")),
  item("Expand", "expand", expand, "title"),
  item("Two columns", "layout|columns|2 columns", () => layout(50, 50)),
  item("Three columns", "3 columns|layout 3", () => layout(33.33, 33.33, 33.33)),
  item("Code snippet", "code", code, "language"),
  item("Quote", "quote", () => quote),
  item("Divider", "divider|rule|hr", () => rule),
  item("Date", "date", date, "yyyy-mm-dd"),
  item("Status", "status", (text) => status("neutral", text), "text"),
  ...["blue", "green", "yellow", "red", "purple"].map((color) =>
    item(`Status, ${color}`, `status ${color}`, (text) => status(color, text), "text"),
  ),
];

export interface Match {
  insert: Insert;
  argument: string;
}

/** What `query`, the text after a `/`, may stand for. */
export function matches(query: string): Match[] {
  const lower = query.toLowerCase();
  // A word typed in full, with what follows it, comes before a word begun.
  const given: (Match & { length: number })[] = [];
  const begun: Match[] = [];
  for (const insert of INSERTS) {
    const word = insert.takes ? insert.words.find((w) => lower.startsWith(`${w} `)) : undefined;
    if (word) given.push({ insert, argument: query.slice(word.length + 1).trim(), length: word.length });
    else if (
      insert.words.some((w) => w.startsWith(lower)) ||
      insert.title.toLowerCase().startsWith(lower)
    ) {
      begun.push({ insert, argument: "" });
    }
  }
  return [...given.sort((a, b) => b.length - a.length), ...begun];
}

// ---- Shortcuts ----

/** The keys Confluence has for these, where the editor can do the same. */
export const shortcuts: Record<string, Cmd> = {
  "Mod-Alt-0": setBlockType(nodes.paragraph) as unknown as Cmd,
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`Mod-Alt-${n}`, heading(n)])),
  "Mod-Shift-7": ordered(),
  "Mod-Shift-8": bullet,
  "Mod-Shift-9": quote,
  "Mod-Shift-i": table,
  "Mod-Alt-ArrowUp": addRowBefore as unknown as Cmd,
  "Mod-Alt-ArrowDown": addRowAfter as unknown as Cmd,
  "Mod-Alt-ArrowLeft": addColumnBefore as unknown as Cmd,
  "Mod-Alt-ArrowRight": addColumnAfter as unknown as Cmd,
  // Out of a table, panel or the like, to a new line below it.
  "Mod-Enter": (state, dispatch) => {
    const { $from } = state.selection;
    if ($from.depth === 0) return false;
    const after = $from.after(1);
    dispatch?.(at(state.tr.insert(after, paragraph()), after + 1));
    return true;
  },
};

// ---- Markdown as you type ----

/** Rules for the start of a paragraph, run by the space after them. */
const STARTS: [RegExp, (found: RegExpExecArray) => Cmd][] = [
  [/^(#{1,6})$/, (f) => heading(f[1].length)],
  [/^[*-]$/, () => bullet],
  [/^(\d{1,9})\.$/, (f) => ordered(Number(f[1]))],
  [/^>$/, () => quote],
  [/^\[ ?\]$/, () => tasks],
  [/^<>$/, () => decisions],
  [/^```([\w+#-]*)$/, (f) => code(f[1])],
  [/^---$/, () => rule],
];

/** Text between delimiters. The first group is what comes before, and stays. */
const SPANS: [RegExp, keyof typeof marks][] = [
  [/(^|[\s([{"'])\*\*([^\s*](?:[^*]*[^\s*])?)\*\*$/, "strong"],
  [/(^|[\s([{"'])__([^\s_](?:[^_]*[^\s_])?)__$/, "strong"],
  [/(^|[\s([{"'])\*([^\s*](?:[^*]*[^\s*])?)\*$/, "em"],
  [/(^|[\s([{"'])_([^\s_](?:[^_]*[^\s_])?)_$/, "em"],
  [/(^|[\s([{"'])~~([^\s~](?:[^~]*[^\s~])?)~~$/, "strike"],
  [/(^|[^`])`([^`]+)`$/, "code"],
];

/**
 * What typing `text` over `from`..`to` does besides putting it there, if
 * anything. A node that is not text shows as U+FFFC, which no rule takes in.
 */
export function typed(state: EditorState, from: number, to: number, text: string): Transaction | undefined {
  const $from = state.doc.resolve(from);
  const block = $from.parent;
  if (!block.isTextblock || block.type.spec.code || $from.marks().some((m) => m.type === marks.code)) return undefined;
  const before = block.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  const whole = before + text;
  const start = $from.start();

  if (text === " " && block.type === nodes.paragraph) {
    for (const [pattern, command] of STARTS) {
      const found = pattern.exec(before);
      if (!found) continue;
      const cleared = state.apply(state.tr.delete(start, to));
      // The command's transaction is on the cleared state, so join the two.
      let next: Transaction | undefined;
      command(found)(cleared, (tr) => (next = tr));
      if (!next) return undefined;
      const joined = state.tr.delete(start, to);
      for (const step of next.steps) joined.step(step);
      return joined.setSelection(Selection.fromJSON(joined.doc, next.selection.toJSON())).scrollIntoView();
    }
  }

  for (const [pattern, name] of SPANS) {
    const found = pattern.exec(whole);
    if (!found) continue;
    // Within code that is still being typed, nothing else is formatting.
    if (name !== "code" && whole.slice(0, found.index).split("`").length % 2 === 0) continue;
    const [all, lead, inner] = found;
    const open = start + found.index + lead.length;
    const mark = marks[name].create();
    const delimiter = (all.length - lead.length - inner.length) / 2;
    // The last delimiter is partly what is being typed, and so not there yet.
    const tr = state.tr.delete(open + delimiter + inner.length, to).delete(open, open + delimiter);
    if (!block.type.allowsMarkType(mark.type)) return undefined;
    // Code takes no other formatting.
    if (name === "code") tr.removeMark(open, open + inner.length);
    return tr.addMark(open, open + inner.length, mark).removeStoredMark(mark.type).scrollIntoView();
  }

  const link = /(^|[^!])\[([^\]\ufffc]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)$/.exec(whole);
  if (link) {
    const [, lead, label, href] = link;
    const open = start + link.index + lead.length;
    return state.tr
      .delete(open + 1 + label.length, to)
      .delete(open, open + 1)
      .addMark(open, open + label.length, marks.link.create({ href }))
      .removeStoredMark(marks.link);
  }

  const emoji = text === ":" ? /(^|\s):([a-z0-9_+-]+):$/.exec(whole) : null;
  const slashes = text === "/" && /(^|\s)\/\/$/.test(whole);
  const inline = emoji
    ? emojiCharacter(`:${emoji[2]}:`, "", "") && nodes.emoji.create({ shortName: `:${emoji[2]}:` })
    : slashes
      ? nodes.date.create({ timestamp: timestamp("")! })
      : undefined;
  if (inline) {
    const length = emoji ? emoji[2].length + 1 : 1;
    if (!block.canReplaceWith($from.index(), $from.index(), inline.type)) return undefined;
    return state.tr.replaceWith(from - length, to, inline).scrollIntoView();
  }
  return undefined;
}
