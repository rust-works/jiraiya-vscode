import { mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runTests } from "@vscode/test-electron";

function freePort(): Promise<number> {
  return new Promise((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
}

async function main(): Promise<void> {
  const root = resolve(__dirname, "../../..");
  const port = await freePort();
  await runTests({
    extensionDevelopmentPath: root,
    // `large` times large pages; without a name, all the tests run.
    extensionTestsPath: resolve(__dirname, process.argv[2] ?? "suite"),
    extensionTestsEnv: {
      JFM_TEST_PORT: String(port),
      JIRAIYA_LOG_DISABLE: "1",
      // Never the user's own comments.
      JIRAIYA_STORE_DIR: mkdtempSync(join(tmpdir(), "jfm-store-")),
    },
    // A short path: VS Code's IPC socket lives under the user data directory.
    launchArgs: [
      "--disable-extensions",
      // Else macOS stops drawing a window that others cover, and VS Code pops up nothing.
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${mkdtempSync(join(tmpdir(), "jfm-"))}`,
    ],
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
