// Bundles the WYSIWYG editor's page, lists the licences of what went into it,
// and bundles the editor's model for the tests.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";

const stub = "./webview/flags-off.js";
const common = {
  bundle: true,
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
  // Atlassian's feature flags, and the clients that would fetch them.
  alias: {
    "@atlaskit/platform-feature-flags/fg": stub,
    "@atlaskit/tmp-editor-statsig/exp-val-equals-no-exposure": stub,
    "@atlaskit/platform-feature-experiments/is-experiment-enabled": stub,
  },
};

const page = await build({
  ...common,
  entryPoints: ["webview/editor.ts"],
  outfile: "out/webview/editor.js",
  format: "iife",
  platform: "browser",
  minify: true,
  legalComments: "none",
  metafile: true,
});
await build({
  ...common,
  entryPoints: ["src/wysiwyg/bundle.ts"],
  outfile: "out/model.bundle.js",
  format: "cjs",
  platform: "node",
});

// The extension ships no node_modules, so what `tsc` wrote is replaced.
await build({
  ...common,
  entryPoints: ["src/highlight.ts"],
  outfile: "out/src/highlight.js",
  format: "cjs",
  platform: "node",
  minify: true,
  legalComments: "none",
});

const folders = new Set();
for (const [input, { bytesInOutput }] of Object.entries(Object.values(page.metafile.outputs)[0].inputs)) {
  const found = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
  if (found && bytesInOutput > 0) folders.add(found[1]);
}
// TypeScript's licence is the text of the Apache License 2.0.
const apache = readFileSync("node_modules/typescript/LICENSE", "utf8");
const notices = [...folders].sort().map((folder) => {
  const { name, version, license } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  if (!license) throw new Error(`${name} names no licence`);
  const text = readdirSync(folder)
    .filter((f) => /^(licen[cs]e|notice|copying)/i.test(f))
    .map((f) => readFileSync(join(folder, f), "utf8").trim())
    .join("\n\n");
  return { name, version, license, text };
});
const line = "=".repeat(72);
writeFileSync(
  "out/webview/THIRD_PARTY_NOTICES.txt",
  "editor.js includes these packages.\n\n" +
    notices.map((n) => `${line}\n${n.name} ${n.version} (${n.license})\n\n${n.text}\n`).join("\n") +
    (notices.some((n) => n.license === "Apache-2.0") ? `\n${line}\nThe Apache License, version 2.0\n\n${apache}` : ""),
);
