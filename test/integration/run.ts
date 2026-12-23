import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runTests } from "@vscode/test-electron";

async function main(): Promise<void> {
  const root = resolve(__dirname, "../../..");
  await runTests({
    extensionDevelopmentPath: root,
    extensionTestsPath: resolve(__dirname, "suite"),
    // A short path: VS Code's IPC socket lives under the user data directory.
    launchArgs: [
      "--disable-extensions",
      `--user-data-dir=${mkdtempSync(join(tmpdir(), "jfm-"))}`,
    ],
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
