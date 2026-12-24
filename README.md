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

Your text is converted on your computer, and no credentials are needed.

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

The preview contacts nothing except the `https:` address of an external image.
Some things are therefore only labelled:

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

## Settings

| Setting        | Default    | Meaning                                                                    |
|----------------|------------|----------------------------------------------------------------------------|
| `jfm.path`     | `jiraiya`  | The executable. User settings only, so a workspace cannot change it.        |
| `jfm.validate` | `jfmFiles` | `jfmFiles` (files with JFM frontmatter), `allMarkdown`, or `off`.           |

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

## Development

```bash
npm test                  # message parsing, grammar and rendering
npm run test:integration  # in a real VS Code, with the installed jiraiya
```

The integration test of editing is skipped unless the jiraiya in use can do it.
`JFM_TEST_JIRAIYA=/path/to/jiraiya npm run test:integration` picks another one.

`npm test` also renders every parent and child, and every pair of marks, that the ADF schema allows,
a list of attribute values (`test/coverage/variants.ts`), and every example in the JFM specification.
It reads the schema and examples from `test/fixtures/coverage.json`. After a change to either in
jiraiya, make that file again from a checkout of jiraiya with a debug build:

```bash
npm run coverage:generate -- ../jiraiya
```
