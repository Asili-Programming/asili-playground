# Asili Playground — Technical Requirements Document

As of 7 November 2026 · Victor Kaiuki

The playground stays a static page: HTML, one ES module, vendored CodeMirror and wasm built from the
Asili repo. New tools arrive as new exports of the wasm build, called from a Web Worker. This
document implements the [Product Requirements Document](01-product-requirements.md) (PG-n).

## Architecture

```mermaid
flowchart LR
  subgraph page["Page (main thread)"]
    ui["main.js<br/>editor, tabs, buttons, i18n"]
    cm["vendor/codemirror<br/>pinned ES modules"]
  end
  subgraph worker["Web Worker"]
    w["worker.js<br/>message protocol"]
    wasm["asili_wasm<br/>run, runBoard, runBundle, check, checkWithModules, format, lint"]
  end
  ui <--> cm
  ui <-- "postMessage: run, check, format, lint" --> w
  w --> wasm
  w -- "out, tukio, diag, formatted, linted, done, error, ready, loadfail" --> ui
```

- The worker owns the wasm instance (`worker.js`). The page posts, all with a `type` field:
  - `{type: "run", source, board, bundle}`: `bundle` is `{entry: "kuu", modules}` for a project with
    more than one file (`modules` maps each module name to its source), and `null` otherwise, when
    `source` runs through `runBoard`. `board` is the flattened pin levels (`saa, pini, hali`).
  - `{type: "check", seq, source, modules, key?}`: diagnostics for one file. `modules` lists the
    project's other module names. A background check of another project file has `seq: -1` and a `key`.
  - `{type: "format", seq, source}` and `{type: "lint", seq, source}`.
- The worker replies with `ready` or `loadfail` (`message`) once the engine loads; `out` (`text`,
  `err`) for each console line; `tukio` (`json`) for a virtual-board event; `done` or `error`
  (`message`) when a run ends; `diag` (`seq`, `key`, `json`), `formatted` (`seq`, `text`) and
  `linted` (`seq`, `json`) for the three tools. Stop is `worker.terminate()` followed by a fresh
  worker.
- `globalThis.asili_nguvu_load` (native code from `nguvu` instantiates through it, see Asili's
  `driver/wasm/README.md`) must be defined in the worker scope before the module initialises.

## Wasm exports

`asili-wasm` (Asili's `driver/wasm`, built with the `wasm-browser` feature) exports the functions
below:

| Export | Returns | Backs | Built on |
| --- | --- | --- | --- |
| `run(source)` | Output through `console`; error as one string | PG-4 | Exists. The page does not call it: it uses `runBoard` for one file |
| `runBoard(source, triples)` | Output through `console`, board events tagged on the console channel | PG-4, board | Exists (`driver/wasm`, `platform::write_event`) |
| `runBundle(entry, modules)` | Output through `console`; error as one string | PG-5 | Exists |
| `check(source)` | JSON array of `{line, column, code, message}` (`[]` when clean) | PG-3, PG-8 | Exists. The CLI's compile front end (`parse_tokens` + `semantic_check_with_env_and_modules`), not a second checker |
| `checkWithModules(source, modules)` | As `check`; `modules` is a comma-separated list of the project's other module names | PG-3, PG-8 | Exists. Lets `leta <module>` resolve to a project file |
| `format(source)` | Formatted source | PG-6 | Exists. `pata-fmt` library |
| `lint(source)` | JSON array of `{line, column, code, message}`; `code` is a rule code (`LINT001`…) | PG-7 | Exists. `pata-lint` library; checks the file in the editor only |
| `test(files)` | Per-test pass or fail and output | PG-9 | Not exported yet (task 15). Same runner as `pata jaribu` (`NativeProgram::run_function`) |
| `trace(files)` | Trace events as JSON | PG-14 (v2) | Not exported. `asili-trace` |

Status of this table: every export above exists except `test` and `trace`. Task 12 (structured
runtime errors) is open: `run`, `runBoard` and `runBundle` still return one string.

Every export reuses the crate the CLI uses, so the playground cannot disagree with `pata` (Asili's
write-once rule). Runtime errors also need a line: `run` should return structured errors, not only a
string.

Feasibility (task 10, done): since Asili `4bfe016`, `pata-fmt` and `pata-lint` are libraries only
(`pata nadhifu` and `pata kagua` call them) and no longer depend on `clap`; they still depend on
`pata-config`, `toml` and `serde`. Both build for `wasm32-unknown-unknown` (`cargo check`), and
their string-in, string-out APIs are the exports `format` and `lint`.

## Editor

- IDE shell (menu bar, primary and secondary sidebars, editor tabs, bottom tabbed panel, status
  bar; layout in [03-app-flow.md](03-app-flow.md)). Built as plain HTML and CSS grid around the
  existing editor, so the worker and the engine calls stay as they are. Each open program is a tab
  holding its text; one editor instance shows the active tab.
- The shell is data-driven: `layout.js` owns the registries (menus, sidebar sections, panel tabs,
  status items) and renders them. `main.js` registers its features; it does not build markup. This
  keeps the layout procedural (one renderer), dynamic (entries can be added or hidden at run time)
  and scalable (a new panel such as Majaribio is one registration).
- Commands are data too: `commands.js` holds one registry (id, title, run, optional key and
  enabled test). The menus, the palette and the key handler all read it, so a command is added once.
  Key combinations are written as `Ctrl+Shift+P` and matched against the event; keys are ignored in
  text fields except where the table in [03-app-flow.md](03-app-flow.md) says otherwise.
- The activity bar is a list of registered views in `layout.js`, rendered on the far left.
- CodeMirror 6, vendored as pinned pre-bundled ES modules under `vendor/`, regenerated by
  `vendor-src/build.mjs` (`npm ci && npm run build` in `vendor-src/`; run by a maintainer, not at build time). Removes the five `esm.sh` imports.
- Asili highlighting stays a `StreamLanguage` whose keyword and type lists are generated from the
  compiler (the Asili repo's `editor_word_lists` test already checks `main.js` against
  `asili_lexer::KEYWORDS` via `ASILI_PLAYGROUND_DIR`).
- Diagnostics are line decorations (a `StateField` of `Decoration.line`, from the vendored
  `@codemirror/state` and `@codemirror/view`), with the message as the line's `title`. This does not
  vendor `@codemirror/lint`: it would be a new npm package, and the two packages already pinned are
  enough. Revisit if gutter markers or a diagnostics panel are wanted.

## Files, sharing and embedding

- Files live in memory as `{name: source}`; the first file is the entry unless the user marks
  another. The sample manifest gains an optional `files` list for multi-file samples.
- Share link: `#k=` + base64url of deflate-compressed JSON of the files (`CompressionStream`, no
  library). Over about 8 KB of URL, warn that the link may be too long for some apps.
- Decided for the first slice (task 7, `share.js`): the payload is `{"v":1,"files":{name: source}}`
  as JSON, compressed with `CompressionStream("deflate-raw")`, then base64url. A single-file program
  is `files: {"kuu.as": source}`; the entry is the first key, so multi-file links need no new format.
  Decoding a link that fails (bad base64, bad deflate, not version 1) shows a notice and leaves the
  current sample in place. `share.js` has no DOM, so Node can test the round trip
  (`scripts/test_share.mjs`).
- Share button (`Shiriki`) copies the link to the clipboard and shows a status message; if the
  clipboard is refused, the link is placed in the address bar.
- `?sample=<id>` opens that sample from the manifest (its `id`) instead of the first one.
- `?embed=1`: hides the header controls except Run, Stop and the status, the board pane, and the
  footer; shows the editor and the output. Sized for an `<iframe>`. Works with `#k=` and `?sample=`.
- Language: `?lugha=` then `localStorage` key `asili-lugha` (shared with the website) then `sw`.
  Both sets of strings are one `STRINGS` table (`sw` and `en` keys) at the top of `main.js`;
  `i18n/*.json` was not created (task 5 in [05-implementation-plan.md](05-implementation-plan.md)).

## Samples

- `samples/manifest.json` grows from 3 to one sample per language area (the wiki's Language Tour
  sections) and per browser-capable stdlib module, each tagged with an area.
- CI runs every sample through native `pata` and through the wasm build and compares output, the
  same agreement the Asili repo's `driver/wasm/tests/agree.sh` checks for examples.

## Hosting and self-hosting

- Hosted: the website repo's `site.yml` builds the wasm (`build.sh`, `ASILI_DIR` = an Asili checkout
  at `main`) and copies the playground into `public/playground/` (see the website's Technical
  Requirements). This repo's CI sends a `repository_dispatch` to the website on push to `main`.
- Self-hosted: `build.sh`, then `pata jenga --tenda` serves the directory with the existing Asili
  static server (`src/kuu.as`). Only relative paths, so both work unchanged.

## CI

| Check | Fails when |
| --- | --- |
| Word lists match the compiler (exists) | Highlighter lists drift from Asili |
| Samples agree with native `pata` | Any sample's output differs |
| Wasm size budget | Gzipped wasm over budget |
| No external requests | A built page references a URL outside the site |
| Lint and format of `main.js` and `worker.js` | Style errors |
