// What can be typed in the text editor, to go with the WYSIWYG editor's `/`
// menu and shortcuts. It has no dependency on VS Code, so it can be tested on
// its own.

export interface TextInsert {
  title: string;
  /** What may be typed for it, after the `/`. */
  words: string[];
  /** In VS Code's snippet syntax. */
  snippet: string;
  /** It stands on lines of its own. */
  block: boolean;
}

const block = (title: string, words: string, snippet: string): TextInsert => ({
  title,
  words: words.split("|"),
  snippet,
  block: true,
});
const inline = (title: string, words: string, snippet: string): TextInsert => ({
  ...block(title, words, snippet),
  block: false,
});

const panel = (type: string, title: string) =>
  block(title, `${type} panel|panel ${type}`, `:::panel{type=${type}}\n\${0:Text}\n:::`);
const columns = (title: string, words: string, ...widths: number[]) =>
  block(
    title,
    words,
    `::::layout\n${widths.map((w, i) => `:::column{width=${w}}\n\${${i + 1}:Text}\n:::`).join("\n")}\n::::`,
  );

/** `day` is today, as `yyyy-mm-dd`. */
export function inserts(day: string): TextInsert[] {
  return [
    ...[1, 2, 3, 4, 5, 6].map((n) => block(`Heading ${n}`, `h${n}|heading ${n}`, `${"#".repeat(n)} \${0:Heading}`)),
    block("Bulleted list", "bullet list|ul", "- ${0:Item}"),
    block("Numbered list", "numbered list|ordered list|ol", "1. ${0:Item}"),
    block("Action item", "action item|task|todo", "- [ ] ${0:Task}"),
    block("Decision", "decision", ":::decisions\n- <> ${0:Decision}\n:::"),
    block("Table", "table", "| ${1:Header} | ${2:Header} |\n| --- | --- |\n| ${3:Cell} | ${0:Cell} |"),
    panel("info", "Info panel"),
    panel("note", "Note panel"),
    panel("success", "Success panel"),
    panel("warning", "Warning panel"),
    panel("error", "Error panel"),
    block("Expand", "expand", ':::expand{title="${1:Details}"}\n${0:Text}\n:::'),
    columns("Two columns", "layout|columns|2 columns", 50, 50),
    columns("Three columns", "3 columns|layout 3", 33.33, 33.33, 33.33),
    block("Code snippet", "code", "```${1:rust}\n$0\n```"),
    block("Quote", "quote", "> ${0:Quote}"),
    block("Divider", "divider|rule|hr", "---\n$0"),
    inline("Date", "date", `:date[\${1:${day}}]$0`),
    inline("Status", "status", ":status[${1:Status}]{color=${2|neutral,blue,green,yellow,red,purple|}}$0"),
  ];
}

/**
 * Where the `/` that opens the menu is, in `line` up to the cursor. It is at
 * the start or after a space, so that paths and addresses do not open it.
 */
export function slashAt(line: string): number | undefined {
  const found = /(?:^|\s)\/([^/\s][^/]{0,40})?$/.exec(line);
  return found ? line.lastIndexOf("/") : undefined;
}

/** Whether a line after `before` is frontmatter or code, where nothing is inserted. */
export function inCodeOrFrontmatter(before: string[]): boolean {
  let start = 0;
  if (before[0]?.trim() === "---") {
    const close = before.findIndex((l, i) => i > 0 && l.trim() === "---");
    if (close < 0) return true;
    start = close + 1;
  }
  let fence = "";
  for (const line of before.slice(start)) {
    const found = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!found) continue;
    if (!fence) fence = found[1];
    else if (found[1][0] === fence[0] && found[1].length >= fence.length && !found[2].trim()) fence = "";
  }
  return fence !== "";
}

/** `text` wrapped in `open` and `close`, or unwrapped if it already is. */
export function toggleWrap(text: string, open: string, close: string): string {
  const wrapped =
    text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close) &&
    // `**bold**` is not italic text between `*`s.
    !(open === "*" && /^\*\*[^*](.*[^*])?\*\*$/s.test(text));
  return wrapped ? text.slice(open.length, text.length - close.length) : `${open}${text}${close}`;
}

const PREFIX = /^(\s*)(#{1,6} |> |[-*] (?:\[[ xX]\] )?|\d+\. )?/;

/**
 * `lines` as headings of `kind` (a level), a list or a quote: what they were
 * before is replaced, and taken off if they are that already.
 */
export function setPrefix(lines: string[], kind: number | "bullet" | "ordered" | "quote"): string[] {
  let count = 0;
  const prefix = () =>
    kind === "bullet" ? "- " : kind === "quote" ? "> " : kind === "ordered" ? `${++count}. ` : kind ? `${"#".repeat(kind)} ` : "";
  const same = (found: string) =>
    kind === "bullet" ? /^[-*] $/.test(found)
    : kind === "quote" ? found === "> "
    : kind === "ordered" ? /^\d+\. $/.test(found)
    : found === `${"#".repeat(kind)} `;
  const all = lines.every((l) => !l.trim() || same(PREFIX.exec(l)![2] ?? ""));
  return lines.map((line) => {
    if (!line.trim() && lines.length > 1) return line;
    const [whole, indent] = PREFIX.exec(line)!;
    return `${indent}${all && kind !== 0 ? "" : prefix()}${line.slice(whole.length)}`;
  });
}
