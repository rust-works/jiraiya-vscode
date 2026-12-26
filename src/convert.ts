import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { stringifyLike } from "./wysiwyg/numbers";

export interface Run {
  exitCode: number;
  /** The ADF as JSON, or the spliced JFM. */
  stdout: string;
  stderr: string;
}

/**
 * Converts `text` with `jiraiya convert to-adf`, which is local: it needs no
 * credentials and sends nothing. With `validate` off, a document that breaks
 * the content model is converted all the same. With `sourceMap` on, the output
 * is `{adf, sourceMap}`, which only a newer jiraiya can give.
 */
export function runToAdf(
  command: string,
  text: string,
  signal: AbortSignal,
  { validate, sourceMap = false }: { validate: boolean; sourceMap?: boolean },
): Promise<Run> {
  const args = ["convert", "to-adf", "--compact", ...(validate ? [] : ["--no-validate"])];
  if (sourceMap) args.push("--source-map");
  return run(command, args, text, signal);
}

/** `to-adf` with where the blocks and their text stand. Needs a jiraiya with `--text-map`. */
export function runTextMap(command: string, text: string, signal: AbortSignal): Promise<Run> {
  const args = ["convert", "to-adf", "--compact", "--no-validate", "--source-map", "--text-map"];
  return run(command, args, text, signal);
}

/**
 * Writes `adf` back into `original` with `jiraiya convert splice`, which prints
 * the new document and reports on stderr. The original has to be a file, so it
 * is written to one that only this user can read, and removed at once.
 * `json` is what jiraiya printed for the original: what `adf` has unchanged is
 * sent as it was spelled there, so that its source is left alone.
 */
export async function runSplice(
  command: string,
  original: string,
  adf: unknown,
  json: string,
  signal: AbortSignal,
): Promise<Run> {
  const folder = await mkdtemp(join(tmpdir(), "jfm-splice-"));
  try {
    const file = join(folder, "original.md");
    await writeFile(file, original, { mode: 0o600 });
    return await run(command, ["convert", "splice", file], stringifyLike(adf, json), signal);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** The JFM for `json`, which is ADF. */
export function runFromAdf(command: string, json: string, signal: AbortSignal): Promise<Run> {
  return run(command, ["convert", "from-adf"], json, signal);
}

/** Whether this jiraiya has `convert splice`, without which nothing can be saved. */
export async function canSplice(command: string, signal: AbortSignal): Promise<boolean> {
  if (splicers.has(command)) return true;
  const can = (await run(command, ["convert", "splice", "--help"], "", signal)).exitCode === 0;
  // Only a yes is kept, so that an upgrade is seen without a restart.
  if (can) splicers.add(command);
  return can;
}

/** The commands that are known to have `convert splice`. */
const splicers = new Set<string>();

/** Whether a failed run shows that this jiraiya has no `--source-map`. */
export function lacksSourceMap({ exitCode, stderr }: Run): boolean {
  return exitCode !== 0 && /unexpected argument '--source-map'/.test(stderr);
}

function run(command: string, args: string[], input: string, signal: AbortSignal): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      // Not the workspace, so nothing in it can be picked up as the program.
      cwd: homedir(),
      // Converting while typing would otherwise fill jiraiya's request log.
      env: { ...process.env, JIRAIYA_LOG_DISABLE: "1" },
      signal,
      timeout: 10_000,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code, killedBy) => {
      if (code === null) reject(new Error(`it was stopped by ${killedBy}, after at most 10 s`));
      else resolve({ exitCode: code, stdout, stderr });
    });
    // A child that exits early closes the pipe; `close` reports the failure.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
