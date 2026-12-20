# diagramgen

Turn text into clean SVG diagrams - flowcharts, sequence diagrams and class diagrams - with zero runtime dependencies.

diagramgen is an open-source, text-first alternative to drag-and-drop diagram tools like Lucidchart: you write a small DSL, it computes the layout and emits one standalone SVG that opens anywhere and diffs cleanly in git.

```console
$ diagramgen render deploy.dsl --out deploy.svg
diagramgen: wrote deploy.svg
```

## Requirements

- Node.js 24 or newer (diagramgen runs TypeScript directly through Node's type stripping - there is no build step)

## Install

```console
$ git clone https://github.com/shivang-jindal/diagramgen
$ cd diagramgen
$ node src/cli.ts --help
$ npm link        # optional: puts `diagramgen` on your PATH
```

diagramgen is not published on npm yet; `npm link` from a checkout is the supported install.

## Usage

```
diagramgen render <file.dsl> [options]
diagramgen check <file.dsl>
```

| Option | Meaning |
| --- | --- |
| `-o, --out <path>` | Write the SVG to `<path>` instead of stdout |
| `--theme <light\|dark>` | Color theme, `light` by default |
| `--direction <LR\|TB>` | Layout direction for flow and class diagrams: left-to-right (default) or top-to-bottom |
| `-w, --watch` | With `--out`: re-render whenever the `.dsl` file changes |

`check` validates a file without rendering: it prints every syntax error with `line:column`, lists unknown node references, and exits non-zero when there is anything to fix.

### Watch mode

Editing a diagram and re-running the command gets old quickly. `--watch` keeps
the process alive and rewrites the SVG every time the source file changes
(requires `--out`):

```sh
diagramgen render deploy.dsl --out deploy.svg --watch
```

A broken edit reports the diagnostics and keeps the last good SVG on disk; fix
the file and it rebuilds. Press Ctrl-C to stop.

Exit codes: `0` success, `1` invalid diagram / check findings / unreadable file, `2` usage error.

## The DSL

The first content line names the diagram type: `flow`, `sequence` or `class`. Lines starting with `#` or `//` are comments (inside a class body only `//` is a comment, so `#protected` members survive).

### Flow

```
flow
start[Start] -> check{Logged in?}
check --yes--> home[Dashboard]
check --no--> login[Log in] -> check
home -> done((Done))
```

- `A -> B` connects nodes, `A -> B -> C` chains them
- `A --label--> B` labels the edge, `A -.-> B` draws it dashed
- Bracket type picks the shape: `[rect]`, `(rounded)`, `{decision}`, `((circle))`
- A node can be declared on its own line: `start[Start]`
- Layout is layered (BFS depth becomes columns), so branches spread out and cycles are routed around the diagram

### Sequence

```
sequence
User -> API: POST /orders
API -> DB: insert order
note over DB: retry on timeout
DB --> API: order id
API -> User: 201 created
API -> API: audit log
```

Participants are inferred from first use (or pinned with `participant Name`), lifelines are drawn automatically, `->` is a request, `-->` a dashed reply and `X -> X` a self message. A `note over X: text` (or a full-width `note: text`) takes its own row in the timeline.

### Class

```
class
class Shape {
  +name: string
  +area(): number
}
class Circle
class Logger
Shape <|-- Circle : extends
Circle --> Logger : uses
```

- `class Name` declares a class, `class Name { ... }` adds members (one per line, or `;`-separated on one line)
- Relations: `<|--` / `--|>` inheritance, `-->` / `<--` association, `..>` / `<..` dependency, `--` plain (dotted variants like `<|..` are dashed)
- An optional `: label` names the relation
- Inheritance puts the parent first and draws a hollow triangle at it; other arrows point at their target
- Referencing an undeclared class is a warning: `render` still draws a plain box, `check` reports it

## Output

One self-contained SVG per diagram:

- accessible: `role="img"`, `<title>` and `<desc>` derived from the diagram
- themed with inline CSS custom properties (`--dg-bg`, `--dg-node-fill`, ...) - override one variable to recolor, no external stylesheet
- no external fonts (system font stack) and no network references
- all user text is XML-escaped, so labels cannot inject markup

## Honest limits

- Text is measured with a character-width estimate, not real font metrics; boxes are sized for the built-in system font stack and unusual fonts may clip a label
- One statement per line; labels cannot contain their closing bracket
- No subgraphs, groups, icons, images or manual positioning
- Layout is heuristic: it never overlaps boxes, but it does not minimize edge crossings optimally
- Sequence diagrams are always vertical and have no activation bars, `alt`/`loop` fragments or multi-line notes
- Class relations are plain lines and arrows: no multiplicities, roles or aggregation diamonds
- SVG only - no PNG or PDF export

## Project layout

```
src/cli.ts      argument parsing, file IO, exit codes
src/dsl.ts      parser for the three diagram languages
src/layout.ts   layered layout engine + sequence timeline
src/svg.ts      SVG rendering, escaping, themes
src/theme.ts    light and dark color variables
test/           node:test suites and real .dsl fixtures
```

## Development

```console
$ node --test          # tests (no install needed)
$ npm install
$ npm run typecheck    # tsc --noEmit
```

CI runs both on Node 24.

## License

MIT - see [LICENSE](LICENSE).
