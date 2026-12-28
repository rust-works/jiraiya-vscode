# jiraiya-vscode

A prototype VS Code extension for JFM (JIRA-Flavoured Markdown), the format
[jiraiya](https://github.com/rust-works/jiraiya) reads and writes.

- **Highlighting** of directives, attributes, emoji and decision items in
  Markdown files.
- **Validation** as you type, by the same converter jiraiya uses to write to
  Jira and Confluence.
- **Live preview** that follows your typing and looks close to Confluence, in
  light and dark themes.
- **Simple editing** in the preview: tick tasks, change a status, or edit the
  source of one block.
- An optional **WYSIWYG editor**: type into the page itself.
- **Confluence comments** beside the text they are about, also offline.

Your text is converted on your computer, and no credentials are needed. Only
syncing comments uses jiraiya's login.

## Requirements

`jiraiya` must be installed. If VS Code cannot find it, set `jfm.path` to its
full path.

## Try it

```bash
npm ci
code .        # then press F5, and open page.md in the new window
```

To install it in your own VS Code instead:

```bash
npm ci && npm run package
code --install-extension jiraiya-vscode-0.0.1.vsix
```

## Preview

Run **JFM: Open Preview to the Side**, or press the eye button at the top of a
Markdown editor. [examples/page.md](examples/page.md) shows most of what it can
draw. When the text cannot be converted, the last good page stays, with the
error above it.

The preview and the WYSIWYG editor contact nothing except the `https:` address
of an external image, and not even that with `jfm.images` set to `local` or
`none`. Some things are therefore only labelled:

- Attachments show their name, and cards their address.
- Macros show their name and parameters. Only the table of contents is built, up to five on a page.
- Local images show if they are in the workspace folder, or beside the document
  when it is in none.
- A link to a page by a relative address is not followed.

## Editing in the preview

- **Tasks:** click a box to tick or untick it.
- **Statuses:** click one to change its text and colour.
- **Any top-level block:** point at it and press **Edit source**, double-click it,
  or focus it and press Enter. Cmd+Enter or Ctrl+Enter applies; Escape cancels.

A change goes into the editor's buffer as one replacement of the text that
differs. Nothing is saved for you, and undo works as usual. A change is refused
when the document has changed since the preview was drawn, or when jiraiya cannot
write it without loss (`lossy=true`) or without rewriting the whole document.

Editing needs a jiraiya that has `convert splice` and
`convert to-adf --source-map`, which no release up to 0.2.0 has. With an older
one the preview works as before, without editing. Editing is also off in an
untrusted workspace and for read-only documents.

To tick a task or change a status, the extension writes the document to a
temporary file that only you can read, for `convert splice`, and removes it.

## Confluence comments

In a JFM file with a `page_id`, run **JFM: Sync Comments**, or press the button
in **Confluence Comments** in the Explorer. jiraiya then copies the page's
comments, replies and versions to this computer, and they are shown from that
copy, also offline.

- **In the text editor**, each comment is a thread on the words it is about, and
  follows them as you type.
- **In the preview and the WYSIWYG editor**, those words are highlighted, with a
  dotted line if the comment is resolved. Click them to read the thread. When
  the words are not known for sure, or are in a code block of the preview, a
  marker beside the block opens it instead. The other comments are below the
  page.
- **In the list** are all of them, also those on the whole page, those whose
  words are not in your version or cannot be placed for sure, and those no
  longer on Confluence. Clicking one shows it in the WYSIWYG editor if that is
  in front, and otherwise in the text, where one with no place opens on the
  file's first line.

The text editor shows up to 200, open ones first; the others open from the list. Two
comments on the same words in one paragraph may both be shown on both.

Each says which version of the page it was made on. A place that is uncertain is
never shown as if it were known.

Comments can only be read here for now. A sync changes nothing on Confluence and
never sends what is queued in jiraiya, also with `"send": "auto"` in its
settings. It does not change your file. With `"store": "repo"` in
`.jiraiya/settings.json`, jiraiya also writes the comments to `.jiraiya/` in the
repository, and the extension says so.

New authors' names are looked up during a sync, and only the names are kept.
Images in comments are never loaded. Comments need a jiraiya that has
`confluence sync`, which 0.2.0 has not. Syncing is off in an untrusted workspace.

## WYSIWYG editor

The text editor stays the default. To edit a page as it looks, run
**JFM: Open in WYSIWYG Editor**, press the pencil button at the top of a
Markdown editor, or pick **JFM WYSIWYG** from **Reopen Editor With**.

You can type, format text, make headings and lists, tick tasks and add or delete
table rows and columns. Macros, images, cards, mentions, statuses, dates and
emoji are shown but cannot be changed here, though they can be deleted or moved
with the text around them. So are nodes the editor does not know.

### From the keyboard

As in Confluence, Markdown is formatted as you type it, and Backspace straight
afterwards takes that back:

- At the start of a line, then Space: `#` to `######`, `*`, `-`, `1.`, `>`,
  `[]` (task), `<>` (decision), ```` ``` ```` with an optional language, `---`.
- Around words: `**bold**`, `*italic*`, `~~struck~~`, `` `code` ``,
  `[text](https://…)`.
- `:tada:` for an emoji, and `//` for today's date.

Type `/` for a menu that inserts headings, lists, tasks, decisions, tables,
panels, expands, columns, code, quotes, dividers, dates and statuses. Keep
typing to narrow it, and use the arrows, Enter and Escape. Some take what
follows: `/status green Done`, `/date 2027-01-31`, `/expand Details`,
`/code rust`.

| Keys (Ctrl for Cmd outside macOS) | Does |
|-----------------------------------|------|
| Cmd+Alt+0 to 6                    | Paragraph or heading |
| Cmd+Shift+7, 8, 9                 | Numbered list, bulleted list, quote |
| Cmd+B, I, U                       | Bold, italic, underline |
| Cmd+Shift+S, M                    | Strikethrough, code |
| Cmd+Shift+I                       | Table |
| Cmd+Alt+arrows                    | Add a table row or column |
| Tab, Shift+Tab                    | Next or previous cell, indent or outdent |
| Cmd+Enter                         | New line below a table, panel or the like |

The file stays the document. A moment after you stop typing, `convert splice`
writes the change into it and leaves the rest byte for byte, frontmatter
included. Nothing is saved for you. Undo, redo and save are VS Code's own, and
changes made to the file elsewhere appear in the page.

A change is not written, and the page says why, when JFM cannot say it exactly
(`lossy=true`), when it would rewrite the whole document, when the result would
not pass validation, or when it would read differently from what is shown. What
you typed stays on screen, where undo and redo then work on it alone. The same
holds when the file changes while you have typing that is not yet in it.

Closing the editor writes typing that has not reached the file, and opens the
file to show it. What cannot be written goes to a new untitled document.

A copy made in the editor pastes as it was. From anywhere else only plain
formatting is pasted: headings, lists, tasks, tables, quotes, code, bold,
italic, underline, strikethrough and `http`, `https` and `mailto` links.

The view is read-only when the file does not already pass validation, when the
workspace is not trusted, when the file system is read-only, and with a jiraiya
that has no `convert splice` (no release up to 0.2.0 has it).

The page loads nothing from the network. It uses
[ProseMirror](https://prosemirror.net) and Atlassian's
[`@atlaskit/adf-schema`](https://www.npmjs.com/package/@atlaskit/adf-schema),
about 100 KB gzipped, with Atlassian's feature flags all off. Their licences are
in `out/webview/THIRD_PARTY_NOTICES.txt` in the package.

To see the text beside it, run **JFM: Open in WYSIWYG Editor to the Side**.
The cursor is then carried between the two: move it in one, and the other moves
to the same place and scrolls there, without taking the focus. It needs a
jiraiya with `convert to-adf --text-map`; without one the cursors stay apart.
It follows text that reads the same on both sides. Within a macro, a mention or
a status it goes to the start of the block, and it waits while there is typing
that is not yet in the file.

## In the text editor

In a file with JFM frontmatter, type `/` at the start of a line or after a space
for a menu that inserts headings, lists, tasks, decisions, tables, panels,
expands, columns, code, quotes, dividers, dates and statuses. Tab moves through
what there is to fill in. `//` becomes today's date, and Undo gives the slashes
back.

Cmd+B, I, U, Cmd+Shift+S and M format the selection, Cmd+Alt+0 to 6 set the
heading level, Cmd+Shift+7, 8 and 9 make a numbered list, bulleted list or
quote, and Cmd+Shift+I inserts a table (Ctrl for Cmd outside macOS). In these
files they take the place of VS Code's own uses of the same keys.

Turn all of this off with `jfm.textEditorInput`.

## Settings

| Setting        | Default    | Meaning                                                                    |
|----------------|------------|----------------------------------------------------------------------------|
| `jfm.path`     | `jiraiya`  | The executable. User settings only, so a workspace cannot change it.        |
| `jfm.validate` | `jfmFiles` | `jfmFiles` (files with JFM frontmatter), `allMarkdown`, or `off`.           |
| `jfm.images` | `all` | Which images show: `all`, `local`, `remote` (`https:`) or `none`. |
| `jfm.textEditorInput` | `true` | The `/` menu, `//` and shortcuts in the [text editor](#in-the-text-editor). |

**JFM: Validate This File** checks any Markdown file on demand.

## Known limits

- Some problems, such as an invalid status colour, carry no line number. They
  appear on the first line and say so.
- The converter stops at the first syntax error, so fixing one may show another.
- Problems are read from the converter's messages, which are not a stable
  interface. A machine-readable output from jiraiya would replace this.
- Highlighting uses regular expressions, so it does not check that `:::` blocks
  are matched, and it skips directives inside block quotes.
- The preview does not scroll with the editor.
- Only a top-level block can be edited as source. To change one item of a list
  or one cell of a table, you edit the whole list or table.
- The preview does not colour code, and knows only common emoji by name. Others
  show as `:name:`.
- The preview does not come back when VS Code restarts.
- The WYSIWYG editor cannot add macros, images or mentions, or change a link,
  status, date or panel once it is there: delete it and type a new one, or use
  the text editor.
- Pausing on an empty line in the WYSIWYG editor writes `::paragraph`, which is
  how JFM says an empty paragraph.
- Quitting VS Code or reloading its window can drop what the WYSIWYG editor has
  not yet written.
- Macros, mentions and the like copied from another file's editor paste as text.
- It reads the whole document after every pause, so very large pages lag.

## Development

```bash
npm test                  # message parsing, grammar and rendering
npm run test:integration  # in a real VS Code, with the installed jiraiya
npm run test:large        # times both views on pages of up to 1.1 MB
```

The unit and integration tests of editing are skipped unless the jiraiya in use can do it.
`JFM_TEST_JIRAIYA=/path/to/jiraiya` in front of either picks another one. CI
builds the commit named by `JIRAIYA_REV` in `.github/workflows/ci.yml`, runs both on Linux and
fails if a test is skipped, except cursor sync, which no jiraiya on its main branch can do yet.

`npm test` also renders every parent and child, and every pair of marks, that the ADF schema allows,
a list of attribute values (`test/coverage/variants.ts`), and every example in the JFM specification.
It reads the schema and examples from `test/fixtures/coverage.json`. After a change to either in
jiraiya, make that file again from a checkout of jiraiya with a debug build:

```bash
npm run coverage:generate -- ../jiraiya
```
