import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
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

/**
 * The comments stored for the page that `text` names, placed in it. Local, like the
 * conversions, but hundreds of comments on a long page take jiraiya several seconds.
 */
export function runStored(command: string, text: string, folder: string | undefined, signal: AbortSignal): Promise<Run> {
  return run(command, ["confluence", "comment", "stored", "-", "--compact"], text, signal, { folder, seconds: 60 });
}

/**
 * Copies the comments of the page that `file` names from Confluence, with the
 * login jiraiya has. It never sends what is queued, whatever the settings say.
 */
export function runSync(command: string, file: string, folder: string | undefined, signal: AbortSignal): Promise<Run> {
  const args = ["confluence", "sync", "--no-send", "-o", "json", "--", file];
  return run(command, args, "", signal, { folder, seconds: 300, log: true });
}

/** Looks up accounts on Confluence. */
export function runUsers(command: string, ids: readonly string[], signal: AbortSignal): Promise<Run> {
  const args = ["confluence", "user", "get", "-o", "json", ...ids.map((id) => `--account-id=${id}`)];
  return run(command, args, "", signal, { seconds: 60, log: true });
}

interface RunOptions {
  /** Where to run, for a repository's own settings and comments. */
  folder?: string;
  seconds?: number;
  /** Whether jiraiya logs its requests, as it does when run by hand. */
  log?: boolean;
}

/**
 * Where to run, and with what environment. It is the home folder and not the
 * workspace, so that nothing in the workspace can be picked up as the program,
 * unless `folder` is asked for and the program is sure to be found elsewhere.
 */
export function place(command: string, folder: string | undefined, env: NodeJS.ProcessEnv): { cwd: string; env: NodeJS.ProcessEnv } {
  const bare = !/[\\/]/.test(command);
  // Windows looks for a bare name in the current folder first.
  if (!folder || !(isAbsolute(command) || (bare && process.platform !== "win32"))) return { cwd: homedir(), env };
  const path = (env.PATH ?? "").split(delimiter).filter(isAbsolute).join(delimiter);
  return { cwd: folder, env: { ...env, PATH: path } };
}

function run(
  command: string,
  args: string[],
  input: string,
  signal: AbortSignal,
  { folder, seconds = 10, log = false }: RunOptions = {},
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      // Converting while typing would otherwise fill jiraiya's request log.
      ...place(command, folder, log ? process.env : { ...process.env, JIRAIYA_LOG_DISABLE: "1" }),
      signal,
      timeout: seconds * 1000,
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
      if (code === null) reject(new Error(`it was stopped by ${killedBy}, after at most ${seconds} s`));
      else resolve({ exitCode: code, stdout, stderr });
    });
    // A child that exits early closes the pipe; `close` reports the failure.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
