// Runs in the webview. It shows what the extension sends, and asks the
// extension for changes to the document; it makes none itself.
(() => {
  const vscode = acquireVsCodeApi();
  const comments = jfmComments((message) => vscode.postMessage(message));
  const content = document.getElementById("content");
  const error = document.getElementById("error");
  const button = document.getElementById("edit-block");
  const form = document.getElementById("editor");
  const source = document.getElementById("editor-source");
  const statusFields = document.getElementById("editor-status");
  const text = document.getElementById("editor-text");
  const color = document.getElementById("editor-color");
  const failure = document.getElementById("editor-failure");
  const submit = form.querySelector('[type="submit"]');
  const colors = ["neutral", "purple", "blue", "red", "yellow", "green"];
  /** Names the rendering on the screen. Undefined when it cannot be edited. */
  let revision;
  /** The html last received, so that the same page is not drawn again. */
  let shown;
  /** The block the edit button belongs to. */
  let block;
  /** @type {{ scroll?: number, open?: string[], draft?: any }} */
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
      ...saved,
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

  // ---- Editing ----

  /** Keeps what is being typed, for when the panel is hidden and loaded anew. */
  const keep = (draft) => {
    saved = { ...saved, draft };
    vscode.setState(saved);
  };

  /** Whether the dialog holds something typed, which nothing may replace. */
  const changed = () => {
    const { draft } = saved;
    if (form.hidden || !draft) return false;
    return ["source", "text", "color"].some((key) => draft[key] !== draft.base[key]);
  };

  /** While a change is on its way, what was sent stays as it is. */
  const busy = (value) => {
    submit.disabled = value;
    source.readOnly = value;
    text.readOnly = value;
    color.disabled = value;
  };

  const show = (draft) => {
    // Its own number, so that a result can be told from one for another dialog.
    saved.lastId = draft.id ?? (saved.lastId ?? 0) + 1;
    draft = { ...draft, id: saved.lastId, base: draft.base ?? { ...draft } };
    const isBlock = draft.type === "block";
    document.getElementById("editor-title").textContent = isBlock ? "Block source (JFM)" : "Status";
    source.hidden = !isBlock;
    statusFields.hidden = isBlock;
    if (isBlock) source.value = draft.source;
    else {
      // A colour of the document's own can stay.
      const all = colors.includes(draft.color) ? colors : [...colors, draft.color];
      color.replaceChildren(...all.map((c) => new Option(c, c)));
      color.value = draft.color;
      text.value = draft.text;
    }
    failure.hidden = true;
    busy(false);
    form.hidden = false;
    button.hidden = true;
    (isBlock ? source : text).focus();
    keep(draft);
  };

  const close = () => {
    form.hidden = true;
    keep(undefined);
  };

  const openStatus = (status) => {
    if (revision === undefined || changed()) return;
    show({
      type: "status",
      revision,
      index: Number(status.dataset.status),
      text: status.textContent,
      color: status.dataset.color,
    });
  };

  const openBlock = (element) => {
    if (revision === undefined || !element || changed()) return;
    vscode.postMessage({ type: "source", revision, index: Number(element.dataset.block) });
  };

  form.addEventListener("input", () => {
    if (!saved.draft) return;
    const { type } = saved.draft;
    keep({ ...saved.draft, ...(type === "block" ? { source: source.value } : { text: text.value, color: color.value }) });
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!saved.draft) return;
    failure.hidden = true;
    busy(true);
    const { type, index, id } = saved.draft;
    vscode.postMessage(
      type === "block"
        ? { type, id, index, revision: saved.draft.revision, source: source.value }
        : { type, id, index, revision: saved.draft.revision, text: text.value, color: color.value },
    );
  });

  document.getElementById("editor-cancel").addEventListener("click", close);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
    else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) form.requestSubmit();
  });

  const offer = (element) => {
    if (revision === undefined || !form.hidden || !element) return;
    block = element;
    const box = element.getBoundingClientRect();
    button.hidden = false;
    button.style.top = `${box.top + window.scrollY}px`;
    button.style.left = `${Math.min(box.right, document.documentElement.clientWidth) - button.offsetWidth}px`;
  };

  const blockOf = (target) => (target instanceof Element ? target.closest("[data-block]") : null);
  content.addEventListener("mouseover", ({ target }) => offer(blockOf(target)));
  content.addEventListener("focusin", ({ target }) => offer(blockOf(target)));
  button.addEventListener("click", () => openBlock(block));

  content.addEventListener("click", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.dataset.task !== undefined) {
      // The box changes when the document has, and not before.
      const done = target.checked;
      event.preventDefault();
      if (revision !== undefined) {
        vscode.postMessage({ type: "task", revision, index: Number(target.dataset.task), done });
      }
      return;
    }
    const status = target instanceof Element && target.closest("[data-status]");
    if (status && revision !== undefined) {
      event.preventDefault();
      event.stopPropagation();
      openStatus(status);
    }
  });

  content.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || revision === undefined) return;
    if (target.dataset.status !== undefined) openStatus(target);
    else if (target.dataset.block !== undefined && event.key === "Enter") openBlock(target);
    else return;
    event.preventDefault();
  });

  content.addEventListener("dblclick", ({ target }) => {
    if (target instanceof Element && !target.closest("a, input, summary, [data-status]")) {
      openBlock(blockOf(target));
    }
  });

  window.addEventListener("message", ({ data }) => {
    // Of the comments.
    if (data.type) return;
    if (data.source) {
      // It may come late, after something has been typed elsewhere.
      if (!changed()) show({ type: "block", revision: data.source.revision, index: data.source.index, source: data.source.text });
      return;
    }
    if (data.result) {
      // For a dialog that has since been cancelled or replaced.
      if (form.hidden || data.result.id !== saved.draft?.id) return;
      busy(false);
      if (data.result.failure === undefined) close();
      else {
        failure.textContent = data.result.failure;
        failure.hidden = false;
      }
      return;
    }
    revision = data.revision;
    document.body.classList.toggle("editable", revision !== undefined);
    if (typeof data.html === "string" && data.html !== shown) {
      shown = data.html;
      button.hidden = true;
      save();
      // Safe: src/render.ts escapes the document, and the CSP allows no script here.
      content.innerHTML = data.html;
      const open = new Set(saved.open);
      for (const e of expands()) e.element.open = open.has(e.key);
      wanted = saved.scroll ?? 0;
      restored = true;
      restore();
      comments.redrawn();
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

  if (saved.draft) show(saved.draft);
  vscode.postMessage("ready");
})();
