import { spawn } from "node:child_process";
import { homedir } from "node:os";

export interface Run {
  exitCode: number;
  stderr: string;
}

/**
 * Converts `text` with `jiraiya convert to-adf`, which is local: it needs no
 * credentials and sends nothing. The ADF itself is discarded.
 */
export function runToAdf(command: string, text: string, signal: AbortSignal): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, ["convert", "to-adf", "--compact"], {
      // Not the workspace, so nothing in it can be picked up as the program.
      cwd: homedir(),
      // Validating while typing would otherwise fill jiraiya's request log.
      env: { ...process.env, JIRAIYA_LOG_DISABLE: "1" },
      signal,
      timeout: 10_000,
      stdio: ["pipe", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code, killedBy) => {
      if (code === null) reject(new Error(`jiraiya was stopped by ${killedBy}`));
      else resolve({ exitCode: code, stderr });
    });
    // A child that exits early closes the pipe; `close` reports the failure.
    child.stdin.on("error", () => {});
    child.stdin.end(text);
  });
}
