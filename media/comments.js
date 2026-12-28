// Shows comment threads, in the preview and in the WYSIWYG editor: one in a box
// by its words when these are clicked, and those with no place below the page.
// It changes neither the document nor the comments.
globalThis.jfmComments = (post) => {
  const content = document.getElementById("content");
  const box = document.getElementById("thread");
  const below = document.getElementById("threads");
  /** What is known of each thread, and its text once it has been asked for. */
  let cards = [];
  let bodies = new Map();
  /** The threads in the box, and whether to put the focus back when it closes. */
  let open = [];
  let from;

  const groups = [
    ["page", "Comments on the whole page"],
    ["unplaced", "Comments not placed in this version"],
    ["gone", "Comments no longer on Confluence"],
  ];

  const element = (name, className, text) => {
    const e = document.createElement(name);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  const time = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  };

  /** Puts in the text of a card's comments, or asks for it. */
  const fill = (card) => {
    const html = bodies.get(card.dataset.card);
    if (!html) {
      post({ type: "thread", id: card.dataset.card });
      return;
    }
    // Safe: src/render.ts escapes the comments, and the CSP allows no script here.
    card.querySelectorAll(".comment-body").forEach((body, i) => (body.innerHTML = html[i] ?? ""));
  };

  const draw = ({ id, resolved, place, quote, comments }) => {
    const card = element("article", `thread-card${resolved ? " resolved" : ""}`);
    card.dataset.card = id;
    card.append(element("div", "thread-place", place));
    if (quote) card.append(element("blockquote", "thread-quote", quote));
    for (const { author, time: at, label } of comments) {
      const comment = element("div", "comment");
      const head = element("div", "comment-head");
      head.append(element("strong", "", author), element("span", "", [time(at), label].filter(Boolean).join(" · ")));
      comment.append(head, element("div", "comment-body", "…"));
      card.append(comment);
    }
    return card;
  };

  const anchorsOf = (id) =>
    [...content.querySelectorAll("[data-thread]")].filter((e) => e.dataset.thread.split(" ").includes(id));

  const close = () => {
    if (box.hidden) return;
    const inside = box.contains(document.activeElement);
    box.hidden = true;
    open = [];
    if (inside) from?.focus?.({ preventScroll: true });
    from = undefined;
  };

  /** Puts the box under its words. It is part of the page, so it scrolls with them. */
  const place = () => {
    const anchor = open.flatMap(anchorsOf).find((e) => e.getClientRects().length);
    if (!anchor) return false;
    const { left, bottom } = anchor.getClientRects()[0];
    const width = document.documentElement.clientWidth;
    box.style.top = `${bottom + window.scrollY + 6}px`;
    box.style.left = `${Math.max(8, Math.min(left, width - box.offsetWidth - 8)) + window.scrollX}px`;
    return true;
  };

  const show = (ids) => {
    const wanted = ids.map((id) => cards.find((c) => c.id === id)).filter(Boolean);
    if (!wanted.length) return close();
    open = wanted.map((c) => c.id);
    const button = element("button", "thread-close", "×");
    button.type = "button";
    button.setAttribute("aria-label", "Close");
    button.addEventListener("click", close);
    box.replaceChildren(button, ...wanted.map(draw));
    box.hidden = false;
    box.querySelectorAll(".thread-card").forEach(fill);
    if (!place()) close();
  };

  const drawBelow = () => {
    const wasOpen = below.querySelector("details")?.open ?? false;
    below.replaceChildren();
    for (const [group, title] of groups) {
      const own = cards.filter((c) => c.group === group);
      if (!own.length) continue;
      const gone = group === "gone";
      const part = element(gone ? "details" : "div", "thread-group");
      part.append(element(gone ? "summary" : "h2", "", title), ...own.map(draw));
      const fillAll = () => part.querySelectorAll(".thread-card").forEach(fill);
      if (gone) {
        part.addEventListener("toggle", () => part.open && fillAll());
        part.open = wasOpen;
      } else fillAll();
      below.append(part);
    }
    below.hidden = !below.childElementCount;
  };

  const reveal = (id) => {
    const card = [...below.querySelectorAll(".thread-card")].find((c) => c.dataset.card === id);
    const anchor = card ?? anchorsOf(id)[0];
    if (!anchor) return;
    for (let e = anchor; e; e = e.parentElement) if (e.localName === "details") e.open = true;
    anchor.scrollIntoView({ block: "center" });
    if (card) {
      card.classList.remove("found");
      void card.offsetWidth;
      card.classList.add("found");
    } else show([id]);
  };

  window.addEventListener("message", ({ data }) => {
    if (data.type === "threads") {
      if (JSON.stringify(cards) === JSON.stringify(data.cards)) {
        // Only their text can have changed, and what is shown stays until it has.
        bodies = new Map();
        document.querySelectorAll("#thread .thread-card, #threads div .thread-card, #threads details[open] .thread-card").forEach(fill);
        return;
      }
      cards = data.cards;
      bodies = new Map();
      drawBelow();
      if (open.length) show(open);
    } else if (data.type === "thread") {
      bodies.set(data.id, data.bodies);
      document.querySelectorAll(".thread-card").forEach((card) => card.dataset.card === data.id && fill(card));
      if (!box.hidden) place();
    } else if (data.type === "reveal") reveal(data.id);
  });

  const threadsAt = (target) => (target instanceof Element ? target.closest("#content [data-thread]") : null);

  document.addEventListener("click", (event) => {
    const { target } = event;
    if (box.contains(target)) return;
    const anchor = threadsAt(target);
    // What is under a comment keeps what a click on it does.
    if (!anchor || target.closest("input, summary, [data-status]")) return close();
    from = anchor;
    show(anchor.dataset.thread.split(" "));
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") return close();
    const { target } = event;
    if ((event.key !== "Enter" && event.key !== " ") || !(target instanceof HTMLElement)) return;
    // The button's own click does it for a button.
    if (target.dataset.thread === undefined || target.localName === "button") return;
    event.preventDefault();
    from = target;
    show(target.dataset.thread.split(" "));
    box.focus({ preventScroll: true });
  });

  window.addEventListener("resize", () => box.hidden || place());

  return {
    close,
    /** The page has been drawn anew, and the words may be elsewhere. */
    redrawn: () => {
      if (!box.hidden && !place()) close();
    },
  };
};
