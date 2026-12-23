# jiraiya-vscode

A prototype VS Code extension for JFM (JIRA-Flavoured Markdown), the format
[jiraiya](https://github.com/rust-works/jiraiya) reads and writes.

- **Highlighting** of directives, attributes, emoji and decision items in
  Markdown files.
- **Validation** as you type, by the same converter jiraiya uses to write to
  Jira and Confluence. Nothing is sent anywhere, and no credentials are needed.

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
- There is no preview yet.

## Development

```bash
npm test                  # message parsing and grammar
npm run test:integration  # in a real VS Code, with the installed jiraiya
```
