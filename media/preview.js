// Runs in the webview. It shows what the extension sends, and nothing else.
(() => {
  const vscode = acquireVsCodeApi();
  const content = document.getElementById("content");
  const error = document.getElementById("error");
  /** @type {{ scroll?: number, open?: string[] }} */
  let saved = vscode.getState() ?? {};
  let restored = false;
  /** Where to scroll back to, until the images above it have their height. */
  let wanted;

  /** The expands, each with a key that survives an edit elsewhere in the page. */
  const expands = () => {
    const seen = new Map();
    return [...content.querySelectorAll("details")].map((element) => {
      const title = element.querySelector("summary").textContent;
      const n = seen.get(title) ?? 0;
      seen.set(title, n + 1);
      return { element, key: `${n}:${title}` };
    });
  };

  const save = () => {
    if (!restored) return;
    saved = {
      scroll: wanted ?? window.scrollY,
      open: expands().filter((e) => e.element.open).map((e) => e.key),
    };
    vscode.setState(saved);
  };

  const restore = () => {
    if (wanted === undefined) return;
    window.scrollTo(0, wanted);
    if ([...content.querySelectorAll("img")].every((image) => image.complete)) wanted = undefined;
  };

  // The reader has taken over, so stop putting the page back.
  for (const type of ["wheel", "pointerdown", "keydown", "touchstart"]) {
    window.addEventListener(type, () => (wanted = undefined), { passive: true });
  }

  window.addEventListener("message", ({ data }) => {
    if (typeof data.html === "string") {
      save();
      // Safe: src/render.ts escapes the document, and the CSP allows no script here.
      content.innerHTML = data.html;
      const open = new Set(saved.open);
      for (const e of expands()) e.element.open = open.has(e.key);
      wanted = saved.scroll ?? 0;
      restored = true;
      restore();
    }
    error.textContent = data.error ?? "";
    error.hidden = !data.error;
    document.body.classList.toggle("stale", Boolean(data.error));
  });

  window.addEventListener("scroll", save, { passive: true });
  content.addEventListener("toggle", save, true);

  content.addEventListener("load", restore, true);

  // An image that is missing, or that the network does not give.
  content.addEventListener(
    "error",
    ({ target }) => {
      if (!(target instanceof HTMLImageElement)) return;
      const note = document.createElement("span");
      note.className = "placeholder-inline";
      note.textContent = `Image not loaded: ${target.alt || target.getAttribute("src")}`;
      target.replaceWith(note);
      restore();
    },
    true,
  );

  // A link to a heading, which may be inside a closed expand.
  content.addEventListener("click", (event) => {
    const link = event.target instanceof Element && event.target.closest('a[href^="#"]');
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    const target = document.getElementById(link.getAttribute("href").slice(1));
    for (let e = target; e; e = e.parentElement) if (e.localName === "details") e.open = true;
    target?.scrollIntoView();
  });

  vscode.postMessage("ready");
})();
