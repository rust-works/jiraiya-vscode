import { spawn } from "node:child_process";
import { homedir } from "node:os";

export interface Run {
  exitCode: number;
  /** The ADF, as JSON. */
  stdout: string;
  stderr: string;
}

/**
 * Converts `text` with `jiraiya convert to-adf`, which is local: it needs no
 * credentials and sends nothing. With `validate` off, a document that breaks
 * the content model is converted all the same.
 */
export function runToAdf(
  command: string,
  text: string,
  signal: AbortSignal,
  { validate }: { validate: boolean },
): Promise<Run> {
  const args = ["convert", "to-adf", "--compact", ...(validate ? [] : ["--no-validate"])];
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
    child.stdin.end(text);
  });
}
