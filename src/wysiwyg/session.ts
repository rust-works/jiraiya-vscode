// What the WYSIWYG editor reads from a document, and what it may write back.
// It has no dependency on VS Code, so it can be tested on its own.
import { canSplice, runSplice, runToAdf } from "../convert";
import { parseOutput } from "../diagnostics";
import { spliceRefusal } from "../edit";
import type { AdfNode } from "../render";
import { stringifyLike } from "./numbers";

export interface Reading {
  adf: AdfNode;
  /** The JSON as jiraiya printed it. */
  json: string;
  /** Why nothing may be changed, if so. */
  readOnly?: string;
}

/** The first line of jiraiya's error, with the line it is on in the file. */
function errorIn(text: string, stderr: string, exitCode: number): string {
  const problem = parseOutput(stderr, exitCode, text).find((p) => p.severity === "error");
  const line = problem?.located ? `Line ${problem.line + 1}: ` : "";
  return line + (problem?.message.split("\n")[0].replace(/^line \d+: /, "") ?? "It cannot be converted.");
}

/** Converts `text`, and says whether it can be edited. Throws when it cannot be shown. */
export async function read(command: string, text: string, signal: AbortSignal): Promise<Reading> {
  let run = await runToAdf(command, text, signal, { validate: true });
  let readOnly: string | undefined;
  if (run.exitCode !== 0) {
    const problem = errorIn(text, run.stderr, run.exitCode);
    run = await runToAdf(command, text, signal, { validate: false });
    if (run.exitCode !== 0) throw new Error(errorIn(text, run.stderr, run.exitCode));
    readOnly = `The file does not pass validation, so it can only be read here. ${problem}`;
  }
  if (!(await canSplice(command, signal))) {
    readOnly = "Editing needs a newer jiraiya, one that has `convert splice`. This view is read-only.";
  }
  const json = run.stdout.trim();
  return { adf: JSON.parse(json) as AdfNode, json, readOnly };
}

/**
 * What a document says, without what may be written in more than one way: empty
 * values, and the order of keys and of marks.
 */
export function meaning(node: AdfNode): string {
  const sorted = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sorted)
      : typeof value === "object" && value !== null
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([key, v]) => v !== undefined && !(key === "localId" && v === ""))
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([key, v]) => [key, sorted(v)]),
          )
        : value;
  const normal = (n: AdfNode): unknown => {
    const attrs = sorted(n.attrs ?? {}) as object;
    return [
      n.type,
      n.text ?? "",
      attrs,
      (n.marks ?? []).map((m) => JSON.stringify([m.type, sorted(m.attrs ?? {})])).sort(),
      (n.content ?? []).map(normal),
    ];
  };
  return JSON.stringify(normal(node));
}

export type Writing =
  /** `text` is the new document, and `reading` what it says. */
  { ok: true; text: string; reading: Reading } | { ok: false; reason: string };

/**
 * The document that says `adf`, changing `text` as little as `convert splice`
 * can. It is refused when JFM cannot say it exactly, when Atlassian would not
 * accept it, or when reading it back gives anything else, such as a block that
 * has taken in its neighbour.
 */
export async function write(
  command: string,
  text: string,
  before: Reading,
  adf: AdfNode,
  signal: AbortSignal,
): Promise<Writing> {
  const no = (reason: string): Writing => ({ ok: false, reason });
  const splice = await runSplice(command, text, stringifyLike(adf, before.json), signal);
  if (splice.exitCode !== 0) return no(splice.stderr.trim().split("\n")[0] || "jiraiya could not write it.");
  const refusal = spliceRefusal(splice.stderr);
  if (refusal) return no(refusal);
  const check = await runToAdf(command, splice.stdout, signal, { validate: true });
  if (check.exitCode !== 0) return no(errorIn(splice.stdout, check.stderr, check.exitCode));
  const json = check.stdout.trim();
  const after = JSON.parse(json) as AdfNode;
  if (meaning(after) !== meaning(adf)) return no("The file would read differently from what is shown.");
  return { ok: true, text: splice.stdout, reading: { adf: after, json } };
}
