// Carries a cursor between the JFM text and the editor's document, using the
// `textMap` of `convert to-adf --source-map --text-map`. It needs neither VS
// Code nor a DOM, so it can be tested on its own.
import type { AdfNode } from "../render";

/** One stretch of a text node that stands as it reads on one line. Lines and columns count from 1. */
export interface TextRun {
  path: number[];
  offset: number;
  line: number;
  column: number;
  length: number;
}

export interface Mapped {
  adf: AdfNode;
  sourceMap: { startLine: number; endLine: number }[];
  textMap: TextRun[];
}

/** A place in the document: the node that holds the text, and how far into it. */
export interface Place {
  block: number[];
  offset: number;
}

const same = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i]);

/** A run, with where it starts in its block: text by its length, other inline nodes as 1. */
interface Span extends TextRun {
  block: number[];
  start: number;
}

function spans({ adf, textMap }: Mapped): Span[] {
  return textMap.flatMap((run) => {
    let parent: AdfNode | undefined = adf;
    for (const index of run.path.slice(0, -1)) parent = parent?.content?.[index];
    const last = run.path[run.path.length - 1];
    if (!parent?.content?.[last]) return [];
    const before = parent.content.slice(0, last).reduce((sum, n) => sum + (n.text?.length ?? 1), 0);
    return [{ ...run, block: run.path.slice(0, -1), start: before + run.offset }];
  });
}

/** How far `at` is from the stretch that starts at `from`: 0 within it or at its ends. */
const distance = (at: number, from: number, length: number) => Math.max(from - at, at - from - length, 0);

function nearest<T>(items: T[], score: (item: T) => number): T | undefined {
  let best: T | undefined;
  for (const item of items) if (best === undefined || score(item) < score(best)) best = item;
  return best;
}

/** Where the text at `line` and `column` is in the document. */
export function toPlace(mapped: Mapped, line: number, column: number): Place | undefined {
  const all = spans(mapped);
  const top = mapped.sourceMap.findIndex((s) => line >= s.startLine && line <= s.endLine);
  // Only within the block that the line is part of, if it is part of one.
  const near = top < 0 ? all : all.filter((s) => s.block[0] === top);
  // The line counts for more than any distance along one.
  const run = nearest(near, (s) => Math.abs(s.line - line) * 1e7 + distance(column, s.column, s.length));
  if (!run) return top < 0 ? undefined : { block: [top], offset: 0 };
  let into = Math.min(Math.max(column - run.column, 0), run.length);
  if (run.line !== line) into = run.line < line ? run.length : 0;
  return { block: run.block, offset: run.start + into };
}

/** Where `place` is in the text. */
export function toSource(mapped: Mapped, place: Place): { line: number; column: number } | undefined {
  const run = nearest(
    spans(mapped).filter((s) => same(s.block, place.block)),
    (s) => distance(place.offset, s.start, s.length),
  );
  if (run) {
    const into = Math.min(Math.max(place.offset - run.start, 0), run.length);
    return { line: run.line, column: run.column + into };
  }
  // No text to go by, as in a macro: the start of the block it is part of.
  const block = mapped.sourceMap[place.block[0]];
  return block && { line: block.startLine, column: 1 };
}
