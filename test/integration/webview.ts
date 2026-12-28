// Looks into the preview through the debugging port that run.ts opens, so the
// extension needs nothing in it that is only there for tests.
interface Target {
  url: string;
  webSocketDebuggerUrl?: string;
}

/** Runs `expression` in a preview's page, or gives undefined if there is none. */
async function evaluateIn(target: Target, expression: string, marker: string): Promise<unknown> {
  const socket = new WebSocket(target.webSocketDebuggerUrl!);
  try {
    await new Promise((done, failed) => {
      socket.onopen = done;
      socket.onerror = failed;
    });
    const reply = new Promise<MessageEvent>((done) => (socket.onmessage = done));
    // VS Code puts the page in a frame of its own, named `active-frame`.
    const code = `(() => {
      const document = globalThis.document.getElementById("active-frame")?.contentDocument;
      return document?.getElementById("${marker}") ? (${expression}) : undefined;
    })()`;
    socket.send(
      JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: code, returnByValue: true } }),
    );
    return JSON.parse((await reply).data).result?.result?.value;
  } finally {
    socket.close();
  }
}

/** The value of `expression`, which may use the preview's `document`. */
export function inPreview(expression: string): Promise<unknown> {
  return inPage("content", expression);
}

/** The same, in the WYSIWYG editor's page. */
export function inEditor(expression: string): Promise<unknown> {
  return inPage("toolbar", expression);
}

async function inPage(marker: string, expression: string): Promise<unknown> {
  const targets = (await (
    await fetch(`http://127.0.0.1:${process.env.JFM_TEST_PORT}/json/list`)
  ).json()) as Target[];
  for (const target of targets.filter((t) => t.url.startsWith("vscode-webview://"))) {
    const value = await evaluateIn(target, expression, marker);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** The value of `expression` in VS Code's own window, around the editors. */
export async function inWorkbench(expression: string): Promise<unknown> {
  const targets = (await (await fetch(`http://127.0.0.1:${process.env.JFM_TEST_PORT}/json/list`)).json()) as (Target & { type: string })[];
  const socket = new WebSocket(targets.find((t) => t.type === "page")!.webSocketDebuggerUrl!);
  try {
    await new Promise((done, failed) => {
      socket.onopen = done;
      socket.onerror = failed;
    });
    const reply = new Promise<MessageEvent>((done) => (socket.onmessage = done));
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
    return JSON.parse((await reply).data).result?.result?.value;
  } finally {
    socket.close();
  }
}
