# Harp

> Zero-configuration web server, generator, and bundler with built-in preprocessing.

## What is Harp?

Harp serves a web project locally with clean URLs and can compile it into static HTML, CSS, and JavaScript for deployment to any static host. Templates, stylesheets, and scripts are processed without a project-specific build configuration. Harp also supports layouts, partials, metadata, and global data objects.

The development server can optionally reload pages when files change. TypeScript and Sass are compiled as JavaScript and CSS assets, with inline source maps available during development.

## Features

- Zero-configuration local development server
- Clean URLs and intelligent path redirects
- Built-in preprocessing for templates, stylesheets, and scripts
- Layout and partial support, with nested layouts
- YAML front matter in `.md`, `.ejs`, and `.jade` files
- Tag-based collections and pagination
- Optional Server-Sent Events (SSE) live reload
- Inline source maps in development, with a CLI option to disable them
- Compile projects to static assets for deployment

## Supported preprocessors

| Source files | Output | Notes |
| --- | --- | --- |
| `.ejs`, `.jade`, `.pug`, `.md`, `.dj` | `.html` | Markdown and [Djot](https://djot.net) output is unsanitized. |
| `.sass`, `.scss` | `.css` | Sass and SCSS are compiled with Dart Sass. |
| `.less`, `.styl` | `.css` | Install `less` / `stylus` in your project (`npm i -D less`). |
| `.coffee`, `.cjs`, `.jsx` | `.js` | `.coffee` needs `coffeescript` in your project. |
| `.ts`, `.tsx`, `.mts`, `.cts` | `.js` | TypeScript entry points are bundled. |
| `.wat`, `.wasm.<lang>` | `.wasm` | See [WebAssembly](#webassembly). |

## Requirements

- Node.js `>=20.19.0`, or
- Bun `>=1.0.0`

## Installation

```sh
npm install --global harp
```

## Quick start

Create a public folder and an index page, then start Harp with live reload:

```sh
mkdir -p public
echo '<h1>Hello, Harp!</h1>' > public/index.html
harp ./public --reload
```

Open [http://localhost:9000](http://localhost:9000). Harp serves the project on port `9000` by default. With `--reload`, it adds a small SSE client to HTML responses and reloads the page when project files change.

To compile the project for a static host:

```sh
harp ./public ./build
```

The generated files in `./build` can be deployed to any static file host, such as [Surge](https://surge.sh).

## CLI options

```text
harp <source> [<build>]

-p, --port PORT       Server port (default: 9000)
-H, --host HOST       Server host (default: 127.0.0.1; use 0.0.0.0 to share on your network)
-s, --silent          Suppress logs
-r, --reload          Enable SSE live reload
    --no-sourcemap    Disable inline source maps
    --follow-symlinks Serve and copy symlinks that point outside the project
    --deny-symlinks   Refuse every symlink (403)
    --clean           Allow emptying a build directory h4rp did not create
-h, --help            Show help
-v, --version         Show the Harp version
```

Inline source maps are enabled by default for development requests. Use `--no-sourcemap` to turn them off.

## Safety defaults

- **Build directory.** The build directory is emptied before every build, so h4rp only does that to a directory that is empty, new, or was built by h4rp before (it leaves a `.h4rp-build` marker). Anything else stops the build with an error; pass `--clean` only for a directory whose contents may be deleted. The build is written to a temporary directory first and moved into place only when it succeeds, so a failed build keeps the previous output.
- **One source per output.** When several files would build the same output (`index.jade` and `index.md`, or `index.html` and `index.md`), the build uses the one the development server serves (a static file first, then the template order `.jade`, `.ejs`, `.md`, `.pug`, `.dj`) and skips the rest with a note.
- **Local only.** The server listens on `127.0.0.1`. Pass `-H 0.0.0.0` to open it to your network.
- **Hidden files.** Dotfiles and dot-directories (`.env`, `.DS_Store`, …) are never served (404) or copied into a build. `.well-known/` is the exception.
- **Symlinks.** A symlink that resolves outside the project is not served (404) or copied. Use `--follow-symlinks` to allow it, or `--deny-symlinks` to refuse all symlinks.
- **Sources.** Template, stylesheet, script, and WebAssembly sources (including helper files such as `util.zig` and `helper.h`) and `_` files are never served.
- **Not a sanitizer.** Markdown and Djot output keeps raw HTML (including `<script>`), so only build content you trust.
- **No type checking.** TypeScript is transpiled, not type-checked. Run `tsc --noEmit` alongside h4rp to catch type errors.

## Front matter

Templates (`.md`, `.ejs`, `.jade`) can start with a YAML block. Its values work exactly like that page's entry in `_data.json` (when both set a key, `_data.json` wins): they are locals in the page and its layout, they appear under `public`, and `layout` picks the layout.

```md
---
title: Hello
date: 2026-12-27
tags: [post]
layout: _post      # relative to the page; `false` for no layout
---
# Hello
```

## Nested layouts

A layout can wrap itself in another layout by naming it in its own front matter. The path is relative to the layout file.

```ejs
---
layout: ../_layout
---
<article class="post"><%- yield %></article>
```

Cycles (a layout that ends up wrapping itself) are reported as an error.

## Collections

Every page whose data has `tags` joins one collection per tag. `collections.all` holds every page that has data. Pages with `draft: true` are left out. Items are sorted newest first by `date`.

```ejs
<% collections.post.forEach(function(item){ %>
  <a href="<%= item.url %>"><%= item.title %></a> <%= item.data.date %>
<% }) %>
```

Each item has `url`, `path`, `slug`, `date`, `title`, and `data` (the page's full data). `item.data.date` is the text as written (`2026-01-05`); `item.date` is the parsed `Date` for sorting and formatting (`item.date.toISOString().slice(0, 10)`). Front matter dates are never turned into `Date` objects, so `<%= item.data.date %>` prints what you wrote.

## Pagination

Give a page `pagination` to render it once per chunk of a list. `data` is a dotted path into the template locals (for example `collections.post` or `public.articles._data`).

```ejs
---
pagination:
  data: collections.post
  size: 10
---
<% pagination.items.forEach(function(item){ %> ... <% }) %>
<% if (pagination.next) { %><a href="<%= pagination.next %>">Older</a><% } %>
```

Page 1 keeps the page's own URL; page N is served and compiled at `<url>/page/N/` (for `blog/index.ejs`: `/blog/page/2/`). `pagination` also has `pageNumber`, `pageCount`, `total`, `size`, `pages` (`[{ number, url }]`), `first`, `last`, and `previous`.

## Sitemap and RSS feed (optional)

Turn them on in `harp.json`. Both are generated in the development server and in `harp <source> <build>`; a file of the same name in your project always wins.

```json
{
  "url": "https://example.com",
  "sitemap": true,
  "feed": {
    "collection": "post",
    "title": "My blog",
    "description": "Notes",
    "limit": 20
  }
}
```

- `sitemap.xml` lists every HTML page (paginated pages included) with absolute clean URLs. `404`/`200` pages, `draft: true`, and pages with `sitemap: false` are left out; `lastmod` comes from `updated` or `date`.
- `feed.xml` is RSS 2.0 built from a collection (default `all`), newest first. Each item uses the page's `title`, `date`, and `description` (or `summary`).
- Both accept `"path"` to change the file name (e.g. `"feed": { "path": "rss.xml" }`). `url` is required to compile; the development server falls back to the request host.

## WebAssembly

WebAssembly sources use Harp's alternate-extension convention: `name.wasm.<lang>` compiles to `name.wasm` (and a plain `name.wat` works too). Sources are never served or copied, and `.wasm` responses are sent as `application/wasm`. Files they pull in are protected the same way by extension: `.zig`, `.rs`, `.go`, `.mbt`, `.c`, `.h`, and `.wat` are never served or copied anywhere in the project (so `util.zig` or `helper.h` stays private). To publish one of these as a download, give it another extension (`hello.c.txt`). Any other file a build reads but should not publish (a `.inc`, a data file) needs a leading underscore: `_helper.inc`, like every `_` file, is never served or copied. AssemblyScript helpers are `.ts` files, which are compiled to JavaScript like any other TypeScript; name them `_util.ts` to keep them out of the site.

The development server caches each result and reuses it until a file with one of those extensions (or `.ts`) changes anywhere in the project outside `node_modules`, so imported files are picked up too. Requests that arrive while a source is compiling share that one compile. Builds always compile fresh.

| Source | Language | Needs |
| --- | --- | --- |
| `.wat`, `.wasm.wat` | WebAssembly text | nothing (built in) |
| `.wasm.ts` | AssemblyScript | `npm i -D assemblyscript` in your project |
| `.wasm.zig` | Zig | `zig` on `PATH` |
| `.wasm.rs` | Rust (single file, `#[no_mangle] pub extern "C" fn`) | `rustc` with the `wasm32-unknown-unknown` target |
| `.wasm.go` | TinyGo (`//go:wasmexport`) | `tinygo` on `PATH`; call `_initialize()` before use |
| `.wasm.c` | C | `clang` (or `zig cc`) on `PATH` |
| `.wasm.mbt` | MoonBit (every top-level `pub fn` is exported) | `moon` on `PATH` |

AssemblyScript is installed per project rather than bundled because its optimizer (Binaryen) is about 100 MB. If a toolchain is missing, the error page says what to install.

```js
const { instance } = await WebAssembly.instantiateStreaming(fetch("/add.wasm"))
instance.exports.add(2, 3)
```

## Use Harp as a library

### Run a development server

```js
const path = require("path");
const harp = require("harp");

const projectPath = path.resolve(__dirname, "public");
const app = harp.server(projectPath, {
  reload: true,
  sourceMap: true
});

app.listen(9000, "127.0.0.1");
```

Set `sourceMap: false` to disable inline source maps. The server also accepts the `sourcemap` spelling.

### Compile a project

```js
const path = require("path");
const harp = require("harp");

const projectPath = path.resolve(__dirname, "public");
const outputPath = path.resolve(__dirname, "build");

harp.compile(projectPath, outputPath, { log: true }, (error) => {
  if (error) throw error;
  console.log("Build complete");
});
```

### Mount in Express

```js
const path = require("path");
const express = require("express");
const harp = require("harp");

const app = express();
const publicDir = path.join(__dirname, "public");

// harp.mount serves static files too, so do not add express.static for the
// same directory: it would expose `_data.json`, layouts, and sources.
app.use(harp.mount(publicDir));
app.listen(3000, "127.0.0.1");
```

`harp.mount` passes private and source paths (`_*`, dotfiles, `.jade`, `.ts`, …) on to the next middleware untouched, so never put another static server for the same directory after it either. Options are the third argument: `harp.mount("/docs", publicDir, { "follow-symlinks": false })`.

## Resources

- **Documentation:** [harp.rip/docs](http://harp.rip/docs/)
- **Source code:** [github.com/qbju/h4rp](https://github.com/qbju/h4rp)

Originally authored by [@sintaxi](https://twitter.com/sintaxi).

## License

Copyright © 2012–2021 [Chloi Inc](http://chloi.io). All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the “Software”), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
