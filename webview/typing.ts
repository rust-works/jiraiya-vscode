// Markdown as you type, and the menu that `/` opens.
import type { Node as PMNode } from "@atlaskit/editor-prosemirror/model";
import { Plugin, Transaction } from "@atlaskit/editor-prosemirror/state";
import type { EditorView } from "@atlaskit/editor-prosemirror/view";
import { Match, matches, typed } from "../src/wysiwyg/typing";

interface Undo {
  /** The transaction of a rule, and the text whose typing ran it. */
  tr: Transaction;
  from: number;
  to: number;
  text: string;
}

/** Runs the rules, and takes the last one back on Backspace. */
export function markdown(): Plugin<Undo | null> {
  const plugin: Plugin<Undo | null> = new Plugin<Undo | null>({
    state: {
      init: () => null,
      apply: (tr, last) => tr.getMeta(plugin) ?? (tr.selectionSet || tr.docChanged ? null : last),
    },
    props: {
      handleTextInput(view, from, to, text) {
        if (view.composing) return false;
        const tr = typed(view.state, from, to, text);
        if (!tr) return false;
        view.dispatch(tr.setMeta(plugin, { tr, from, to, text }));
        return true;
      },
      handleKeyDown(view, event) {
        const last = plugin.getState(view.state);
        if (event.key !== "Backspace" || !last || event.metaKey || event.ctrlKey || event.altKey) return false;
        const tr = view.state.tr;
        for (let i = last.tr.steps.length - 1; i >= 0; i--) {
          tr.step(last.tr.steps[i].invert(last.tr.docs[i]));
        }
        view.dispatch(tr.insertText(last.text, last.from, last.to).scrollIntoView());
        return true;
      },
    },
  });
  return plugin;
}

interface Open {
  /** Where the `/` is. */
  from: number;
  found: Match[];
}

/** The `/` and what follows it up to the cursor, and what it may stand for. */
function query(view: EditorView): Open | undefined {
  const { $head, empty } = view.state.selection;
  const block: PMNode = $head.parent;
  if (!empty || !view.editable || !block.isTextblock || block.type.spec.code) return undefined;
  const before = block.textBetween(0, $head.parentOffset, undefined, "\ufffc");
  const match = /(?:^|\s)\/([^/\ufffc]{0,60})$/.exec(before);
  if (!match || /^\s/.test(match[1])) return undefined;
  const from = $head.pos - match[1].length - 1;
  // Only what can be done where the cursor is.
  const without = view.state.apply(view.state.tr.delete(from, $head.pos));
  const found = matches(match[1]).filter((m) => m.insert.run(m.argument)(without));
  return found.length > 0 ? { from, found } : undefined;
}

export function slashMenu(): Plugin {
  let open: Open | undefined;
  let chosen = 0;
  /** The `/` that Escape has closed the menu of. */
  let dismissed: number | undefined;
  const menu = document.createElement("div");
  menu.id = "slash-menu";
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", "Insert");
  menu.hidden = true;

  const hide = () => {
    open = undefined;
    menu.hidden = true;
  };

  function draw(): void {
    menu.replaceChildren(
      ...open!.found.map((match, index) => {
        const option = document.createElement("div");
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(index === chosen));
        const title = document.createElement("span");
        title.textContent = match.argument ? `${match.insert.title}: ${match.argument}` : match.insert.title;
        const hint = document.createElement("small");
        hint.textContent = `/${match.insert.words[0]}${match.insert.takes ? ` ${match.insert.takes}` : ""}`;
        option.append(title, hint);
        option.dataset.index = String(index);
        return option;
      }),
    );
    menu.children[chosen]?.scrollIntoView({ block: "nearest" });
  }

  function choose(view: EditorView, index: number): void {
    const match = open?.found[index];
    if (!match) return;
    const from = open!.from;
    hide();
    view.dispatch(view.state.tr.delete(from, view.state.selection.head));
    match.insert.run(match.argument)(view.state, view.dispatch);
    view.focus();
  }

  return new Plugin({
    view(view) {
      document.body.append(menu);
      menu.addEventListener("mousedown", (event) => {
        event.preventDefault();
        const option = (event.target as Element).closest<HTMLElement>("[data-index]");
        if (option) choose(view, Number(option.dataset.index));
      });
      view.dom.addEventListener("blur", hide);
      return {
        update(view, before) {
          // Only typing opens it, so that moving past a `/` does not.
          const changed = !before.doc.eq(view.state.doc);
          if (!changed && before.selection.eq(view.state.selection)) return;
          const next = changed || open ? query(view) : undefined;
          if (!next || next.from === dismissed) {
            if (!next) dismissed = undefined;
            return hide();
          }
          if (open?.from !== next.from || open.found.length !== next.found.length) chosen = 0;
          open = next;
          menu.hidden = false;
          draw();
          const { left, bottom, top } = view.coordsAtPos(next.from);
          const height = menu.offsetHeight;
          menu.style.left = `${Math.max(8, Math.min(left, window.innerWidth - menu.offsetWidth - 8))}px`;
          menu.style.top = `${bottom + height + 4 < window.innerHeight ? bottom + 4 : Math.max(8, top - height - 4)}px`;
        },
        destroy: () => menu.remove(),
      };
    },
    props: {
      handleKeyDown(view, event) {
        if (!open || event.metaKey || event.ctrlKey || event.altKey) return false;
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (step) {
          chosen = (chosen + step + open.found.length) % open.found.length;
          draw();
        } else if (event.key === "Enter" || event.key === "Tab") choose(view, chosen);
        else if (event.key === "Escape") {
          dismissed = open.from;
          hide();
        } else return false;
        // VS Code is not to act on it too.
        event.stopPropagation();
        return true;
      },
    },
  });
}
