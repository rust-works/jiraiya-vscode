// Turns the output of `jiraiya convert to-adf` into located problems.
// It has no dependency on VS Code, so it can be tested on its own.

export interface Problem {
  /** Zero-based line in the whole document. */
  line: number;
  severity: "error" | "warning";
  message: string;
  /** False when jiraiya gave nothing to locate it by, so `line` is 0. */
  located: boolean;
}

/** The lines of `text`, without a byte-order mark or line endings. */
export function splitLines(text: string): string[] {
  return text.replace(/^\uFEFF/, "").split(/\r?\n/);
}

/** The indices of the `---` lines around the frontmatter, if there is any. */
export function frontmatter(lines: string[]): { open: number; close: number } | undefined {
  const open = lines.findIndex((l) => l.trim() !== "");
  if (open < 0 || lines[open].trimEnd() !== "---") return undefined;
  const close = lines.findIndex((l, i) => i > open && l.trimEnd() === "---");
  return { open, close: close < 0 ? lines.length : close };
}

/** Mirrors `declares_jfm_frontmatter` in jiraiya's `document.rs`. */
export function isJfm(text: string): boolean {
  const lines = splitLines(text);
  const fm = frontmatter(lines);
  if (!fm) return false;
  return lines.slice(fm.open + 1, fm.close).some((line) => {
    const colon = line.indexOf(":");
    if (colon < 0) return false;
    const key = line.slice(0, colon);
    const value = line
      .slice(colon + 1)
      .split(" #")[0]
      .trim()
      .replace(/^["']+|["']+$/g, "");
    return (
      (key === "type" && (value === "jira" || value === "confluence")) ||
      (key === "instance" && /^https?:\/\//.test(value))
    );
  });
}

export function parseOutput(stderr: string, exitCode: number, text: string): Problem[] {
  const lines = splitLines(text);
  const fm = isJfm(text) ? frontmatter(lines) : undefined;
  // jiraiya counts lines from the start of the body, after any frontmatter.
  const bodyStart = fm ? Math.min(fm.close + 1, lines.length) : 0;
  const clamp = (n: number) => Math.max(0, Math.min(n, lines.length - 1));

  /** Finds the body line holding something the message quotes. */
  const findQuoted = (message: string): number | undefined => {
    const body = lines.slice(bodyStart);
    const whole = /has the line `([^`]+)`/.exec(message);
    if (whole) {
      const i = body.findIndex((l) => l.trim() === whole[1].trim());
      if (i >= 0) return bodyStart + i;
    }
    const quoted = [...message.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    for (const snippet of quoted.sort((a, b) => b.length - a.length)) {
      const i = body.findIndex((l) => l.includes(snippet));
      if (i >= 0) return bodyStart + i;
    }
    return undefined;
  };

  const problem = (severity: Problem["severity"], message: string): Problem => {
    let line: number | undefined;
    const yaml = /frontmatter YAML[\s\S]*?at line (\d+) column/.exec(message);
    const inBody = /(?:^line |\bat line )(\d+)/m.exec(message);
    if (yaml && fm) {
      line = fm.open + Number(yaml[1]);
    } else if (inBody) {
      line = bodyStart + Number(inBody[1]) - 1;
    } else {
      line = findQuoted(message);
    }
    return { line: clamp(line ?? 0), severity, message, located: line !== undefined };
  };

  const problems: Problem[] = [];
  const errorLines: string[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    if (line.startsWith("warning: ")) {
      problems.push(problem("warning", line.slice("warning: ".length)));
    } else {
      errorLines.push(line);
    }
  }

  if (exitCode !== 0) {
    const error = errorLines.join("\n").trim().replace(/^Error: /, "");
    // Validation reports every violation, separated by blank lines.
    for (const message of error.split(/\n\n(?=invalid )/)) {
      problems.push(problem("error", message.trim() || `jiraiya exited with status ${exitCode}`));
    }
  }
  return problems;
}
