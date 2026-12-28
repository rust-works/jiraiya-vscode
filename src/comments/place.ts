// Where comments go in a page that is drawn from ADF: the preview and the
// WYSIWYG editor. It has no dependency on VS Code, so it can be tested alone.
import { changedRange, SourceLines } from "../edit";
import { AdfNode, INLINE, plainText } from "../render";
import { groupOf, isResolved, moved, Position, StoredThread } from "./model";

/** A stretch of one node's text that has comments. Stretches do not overlap. */
export interface Stretch {
  /** The indices that lead to the node. */
  block: number[];
  /** Offsets in it: text by its length, any other inline node as 1. */
  from: number;
  to: number;
  threads: string[];
  resolved: boolean;
}

/** Comments known only to be somewhere in a top-level block. */
export interface Beside {
  index: number;
  threads: string[];
  resolved: boolean;
}

export interface Places {
  stretches: Stretch[];
  beside: Beside[];
}

/** One character of a page's text, and where it is. The breaks between blocks are nowhere. */
interface Character {
  text: string;
  block?: number[];
  from: number;
  to: number;
  /** The highlights of comments that it is in. */
  marks: readonly string[];
}

const LETTER = /[\p{L}\p{N}]/u;
const letters = (text: string) => [...text].filter((c) => LETTER.test(c)).join("");

function characters(node: AdfNode, path: number[], out: Character[]): void {
  const children = node.content ?? [];
  if (!children.some((c) => INLINE.has(c.type))) {
    children.forEach((child, i) => characters(child, [...path, i], out));
    return;
  }
  if (out.length) out.push({ text: "\n", from: 0, to: 0, marks: [] });
  let at = 0;
  children.forEach((child, i) => {
    if (!INLINE.has(child.type)) {
      // Blocks beside text, as some items hold.
      characters(child, [...path, i], out);
      at += 1;
      return;
    }
    const marks = (child.marks ?? []).filter((m) => m.type === "annotation").map((m) => String(m.attrs?.id));
    const own = child.type === "text";
    let from = at;
    for (const text of plainText(child)) {
      out.push({ text, block: path, from, to: own ? from + text.length : at + 1, marks });
      if (own) from += text.length;
    }
    at = own ? from : at + 1;
  });
}

/** The characters that say `text`, if only one place does. */
function only(all: readonly Character[], text: string): Character[] | undefined {
  if (!text) return undefined;
  const owners = all.flatMap((c) => Array<Character>(c.text.length).fill(c));
  const whole = all.map((c) => c.text).join("");
  const at = whole.indexOf(text);
  // Overlapping ones too: either of them could be meant.
  if (at < 0 || whole.indexOf(text, at + 1) >= 0) return undefined;
  return owners.slice(at, at + text.length);
}

type Piece = Pick<Stretch, "block" | "from" | "to">;

/** `found` as one piece for each node that it is in. */
function pieces(found: readonly Character[]): Piece[] {
  const out: Piece[] = [];
  for (const { block, from, to } of found) {
    if (!block) continue;
    const last = out[out.length - 1];
    if (last?.block === block) last.to = Math.max(last.to, to);
    else out.push({ block, from, to });
  }
  return out.filter((p) => p.to > p.from);
}

/** The pieces that a comment is on, or undefined when that is not known for sure. */
function piecesOf(all: readonly Character[], text: string, marked: boolean): Piece[] | undefined {
  const said = letters(text);
  if (marked && said) {
    // jiraiya does not tell whose highlight is whose, so of several that say the same, it is all.
    const ids = new Set(all.flatMap((c) => c.marks));
    const same = [...ids]
      .map((id) => all.filter((c) => c.marks.includes(id)))
      .filter((found) => letters(found.map((c) => c.text).join("")) === said);
    if (same.length) return same.flatMap(pieces);
  }
  const found = only(all, text) ?? only(all.filter((c) => LETTER.test(c.text)), said);
  const result = found && pieces(found);
  return result?.length ? result : undefined;
}

/** Divides overlapping pieces, so that each stretch names all of its threads. */
function divide(items: readonly (Piece & { id: string; resolved: boolean })[]): Stretch[] {
  const nodes = new Map<string, typeof items[number][]>();
  for (const item of items) {
    const key = item.block.join();
    nodes.set(key, [...(nodes.get(key) ?? []), item]);
  }
  return [...nodes.values()].flatMap((own) => {
    const edges = [...new Set(own.flatMap((i) => [i.from, i.to]))].sort((a, b) => a - b);
    return edges.slice(1).flatMap((to, i) => {
      const from = edges[i];
      const here = own.filter((o) => o.from < to && o.to > from);
      if (!here.length) return [];
      const threads = [...new Set(here.map((o) => o.id))];
      return [{ block: own[0].block, from, to, threads, resolved: here.every((o) => o.resolved) }];
    });
  });
}

/**
 * Where the threads that have a place are in `adf`, whose blocks were read from
 * the lines in `map`. Of two that claim the same words, both are named there.
 */
export function placeThreads(adf: AdfNode, map: readonly SourceLines[], threads: readonly StoredThread[]): Places {
  const items: (Piece & { id: string; resolved: boolean })[] = [];
  const beside = new Map<number, Beside>();
  const read = new Map<number, Character[]>();
  const blocks = adf.content ?? [];
  if (map.length !== blocks.length) return { stretches: [], beside: [] };
  for (const thread of threads) {
    const position = groupOf(thread) === "text" ? thread.placement?.position : undefined;
    if (!position) continue;
    const inside = blocks.map((_, i) => i).filter((i) => map[i].startLine <= position.end_line && map[i].endLine >= position.start_line);
    if (!inside.length) continue;
    const all: Character[] = [];
    for (const index of inside) {
      let own = read.get(index);
      if (!own) {
        characters(blocks[index], [index], (own = []));
        read.set(index, own);
      }
      if (all.length) all.push({ text: "\n", from: 0, to: 0, marks: [] });
      all.push(...own);
    }
    const resolved = isResolved(thread);
    const found = piecesOf(all, position.text, !!thread.placement?.reason.startsWith("marker"));
    if (found) {
      items.push(...found.map((p) => ({ ...p, id: thread.id, resolved })));
      continue;
    }
    const at = beside.get(inside[0]) ?? { index: inside[0], threads: [], resolved: true };
    at.threads.push(thread.id);
    at.resolved &&= resolved;
    beside.set(inside[0], at);
  }
  return { stretches: divide(items), beside: [...beside.values()].sort((a, b) => a.index - b.index) };
}

/**
 * The threads as they stand in `now`, when they were placed in `then`. Until
 * they are placed anew, their lines move with the text around them.
 */
export function carried(threads: readonly StoredThread[], then: string, now: string): StoredThread[] {
  if (then === now) return [...threads];
  const change = changedRange(then, now);
  const point = (offset: number) => {
    const before = then.slice(0, offset).split("\n");
    return { line: before.length - 1, character: before[before.length - 1].length };
  };
  const edit = { range: { start: point(change.start), end: point(change.end) }, text: change.text };
  const lines = then.split("\n");
  const move = (p: Position): Position => {
    const end = lines[p.end_line - 1]?.length ?? 0;
    const span = moved({ startLine: p.start_line - 1, startCharacter: 0, endLine: p.end_line - 1, endCharacter: end }, edit);
    return { ...p, start_line: span.startLine + 1, end_line: Math.max(span.startLine, span.endLine) + 1 };
  };
  return threads.map((t) =>
    t.placement?.position ? { ...t, placement: { ...t.placement, position: move(t.placement.position) } } : t,
  );
}

/** The mark that `withThreads` puts on the text that has comments. */
export const THREAD_MARK = "jfmThread";

/** A copy of `adf` with a mark on each stretch, for drawing it. */
export function withThreads(adf: AdfNode, stretches: readonly Stretch[]): AdfNode {
  const at = (node: AdfNode, depth: number, own: readonly Stretch[]): AdfNode => {
    if (!own.length) return node;
    const here = own.filter((s) => s.block.length === depth);
    const deeper = own.filter((s) => s.block.length > depth);
    let offset = 0;
    const content = (node.content ?? []).flatMap((child, i) => {
      const from = offset;
      const to = (offset += child.type === "text" ? (child.text ?? "").length : 1);
      const inside = at(child, depth + 1, deeper.filter((s) => s.block[depth] === i));
      const over = here.filter((s) => s.from < to && s.to > from);
      if (!over.length) return [inside];
      const mark = ({ threads, resolved }: Stretch) => ({ type: THREAD_MARK, attrs: { threads, resolved } });
      if (child.type !== "text") return [{ ...inside, marks: [...(child.marks ?? []), mark(over[0])] }];
      const edges = [...new Set([from, to, ...over.flatMap((s) => [s.from, s.to])])].filter((e) => e >= from && e <= to);
      edges.sort((a, b) => a - b);
      return edges.slice(1).map((end, n) => {
        const text = child.text!.slice(edges[n] - from, end - from);
        const found = over.find((s) => s.from < end && s.to > edges[n]);
        return found ? { ...child, text, marks: [...(child.marks ?? []), mark(found)] } : { ...child, text };
      });
    });
    return { ...node, content };
  };
  return at(adf, 0, stretches);
}
