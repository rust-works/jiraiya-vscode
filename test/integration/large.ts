// Times the preview and the WYSIWYG editor on large pages, in a real VS Code.
// Run by `npm run test:large`, not by CI: a shared machine says little of time.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { LARGE, QUOTES } from "../large";
import { canStore, writeComments } from "../store";
import { inEditor, inPreview } from "./webview";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const LIMIT_MS = 60_000;

async function until(what: string, test: () => unknown): Promise<number> {
  const from = performance.now();
  while (performance.now() - from < LIMIT_MS) {
    if (await test()) return Math.round(performance.now() - from);
    await sleep(10);
  }
  throw new Error(`${what}: not within ${LIMIT_MS} ms`);
}

/** The longest that VS Code's extension host, which other extensions share, stood still. */
function watchHost(): () => number {
  let last = performance.now();
  let worst = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last - 5);
    last = now;
  }, 5);
  return () => (clearInterval(timer), Math.round(worst));
}

/** Types in the page as a person would, and notes how long each key takes to be drawn. */
const typeIn = (after: string, text: string, every: number) => `(() => {
  const w = globalThis;
  const view = document.querySelector('.ProseMirror');
  const after = ${JSON.stringify(after)};
  const texts = document.createTreeWalker(view, 4);
  while (texts.nextNode() && !texts.currentNode.data.includes(after));
  view.focus();
  const range = document.createRange();
  range.setStart(texts.currentNode, texts.currentNode.data.indexOf(after) + after.length);
  range.collapse(true);
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
  const keys = [...${JSON.stringify(text)}];
  const result = (w.jfmTyped = { key: [], drawn: [], done: false });
  const next = () => {
    const key = keys.shift();
    if (key === undefined) return void setTimeout(() => (result.done = true), 1000);
    const due = performance.now();
    document.execCommand('insertText', false, key);
    result.key.push(performance.now() - due);
    requestAnimationFrame(() => setTimeout(() => result.drawn.push(performance.now() - due), 0));
    setTimeout(next, ${every});
  };
  setTimeout(next, 200);
  return true;
})()`;

/** Where to type in the middle: in code, a table, a list and a paragraph. */
const MIDDLE: Record<string, string> = {
  mixed100k: "value22_3",
  mixed500k: "value112_3",
  mixed1m: "value225_3",
  table1000: "Row 500",
  list2000: "Item 1000",
  code5000: "value1_2500",
  paragraphs3000: "Item 1500",
  comments500: "Item 1501",
};

const stats = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]);
  return `${at(0.5)}/${at(0.95)}/${at(1)}`;
};

export async function run(): Promise<void> {
  if (process.env.JFM_TEST_JIRAIYA) {
    await vscode.workspace.getConfiguration("jfm").update("path", process.env.JFM_TEST_JIRAIYA, vscode.ConfigurationTarget.Global);
  }
  await vscode.extensions.getExtension("rust-works.jiraiya-vscode")!.activate();
  const jiraiya = process.env.JFM_TEST_JIRAIYA ?? "jiraiya";
  if (canStore(jiraiya)) writeComments(process.env.JIRAIYA_STORE_DIR!, jiraiya, "4244", LARGE.comments500, QUOTES);
  const only = process.env.JFM_LARGE?.split(",");
  const folder = mkdtempSync(join(tmpdir(), "jfm-large-"));
  const failures: string[] = [];
  try {
    for (const [name, text] of Object.entries(LARGE)) {
      if (only && !only.includes(name)) continue;
      const row: Record<string, unknown> = { name, kB: Math.round(text.length / 1000) };
      const file = join(folder, `${name}.md`);
      writeFileSync(file, text);
      try {
        await measure(vscode.Uri.file(file), text, row);
      } catch (error) {
        row.error = (error as Error).message.split("\n")[0].slice(0, 300);
        failures.push(`${name}: ${row.error}`);
      }
      console.log(`LARGE ${JSON.stringify(row)}`);
      await vscode.commands.executeCommand("workbench.action.files.revert").then(undefined, () => undefined);
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
      await sleep(500);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  assert.deepEqual(failures, []);
}

async function measure(uri: vscode.Uri, text: string, row: Record<string, unknown>): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document);
  await sleep(1500);

  let host = watchHost();
  await vscode.commands.executeCommand("jfm.showPreviewToSide");
  row.previewOpens = await until("the preview", () => inPreview("document.getElementById('content').textContent.includes('Last words')"));
  const threads = "new Set([...document.querySelectorAll('#content [data-thread]')].map((e) => e.dataset.thread)).size";
  const commented = row.name === "comments500";
  if (commented) row.previewComments = await until("the preview's comments", async () => (await inPreview(threads)) === QUOTES.length);
  row.previewHostStall = host();
  await sleep(1000);

  // A change in the text editor reaches the preview.
  const at = document.positionAt(document.getText().indexOf("First words"));
  await editor.edit((e) => e.insert(at, "Changed. "));
  row.previewFollows = await until("the preview's change", () => inPreview("document.getElementById('content').textContent.includes('Changed. First')"));
  await vscode.window.showTextDocument(document, editor.viewColumn);
  await vscode.commands.executeCommand("undo");
  await until("the undo", () => document.getText() === text);
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await sleep(500);

  host = watchHost();
  await vscode.commands.executeCommand("vscode.openWith", uri, "jfm.wysiwyg");
  row.wysiwygOpens = await until("the WYSIWYG editor", () =>
    inEditor("!document.getElementById('toolbar').hidden && !!document.querySelector('.ProseMirror')?.textContent.includes('Last words')"),
  );
  if (commented) row.wysiwygComments = await until("the comments", async () => (await inEditor(threads)) === QUOTES.length);
  row.wysiwygHostStall = host();
  await sleep(2000);

  const now = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())!;
  let expected = text;
  for (const [where, after] of [["top", "First words here."], ["middle", MIDDLE[String(row.name)]]]) {
    assert.equal(expected.split(after).length, 2, `${after} is not there once`);
    const typed = "typedbyhandquickly";
    host = watchHost();
    assert.equal(await inEditor(typeIn(after, typed, 80)), true);
    await until("the typing", () => inEditor("globalThis.jfmTyped?.done === true"));
    const result = (await inEditor("globalThis.jfmTyped")) as { key: number[]; drawn: number[] };
    expected = expected.replace(after, after + typed);
    await until("the file", () => now.getText() === expected).catch(async (error: Error) => {
      throw new Error(`${where}: ${error.message}; notice: ${String(await inEditor("document.getElementById('notice-text').textContent"))}`);
    });

    // One key on a page at rest, to the file.
    await sleep(1500);
    const typingHostStall = host();
    const from = performance.now();
    const once = new Promise<number>((done) => {
      const seen = vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document === now && e.contentChanges.length > 0) (seen.dispose(), done(Math.round(performance.now() - from)));
      });
    });
    await inEditor("(document.execCommand('insertText', false, 'x'), true)");
    const oneKeyToFile = await Promise.race([once, sleep(LIMIT_MS).then(() => "never")]);
    await sleep(1000);
    expected = expected.replace(after + typed, `${after + typed}x`);
    assert.equal(now.getText(), expected);
    if (commented) assert.equal(await inEditor(threads), QUOTES.length);
    row[where] = { drawnMs: stats(result.drawn), typingHostStall, oneKeyToFile };
  }
}
