# Tools

Small web tools, published at https://leo-elo.github.io/tools/

MIT License: see `LICENSE.txt`. Emoji Comics Builder is licensed separately (see below).

## Taper Code Checker (`taper-code-checker/`)

https://leo-elo.github.io/tools/taper-code-checker/

Developed for [Taper](https://taperzine.org/) by [Leonardo Flores](https://leonardoflores.net/), from Mathias Bynens' [mothereff.in](https://github.com/mathiasbynens/mothereff.in) byte counter. A Taper work's poem code must fit in 2,048 bytes; this page counts it and checks the file against W3C standards. It is the submitters' version: its sample is the minimal Taper #18 submission template (no header buttons, no social media tags), and it has no minification table. The editors' version, with the table, is the **Editor Edition** below.

### Putting text in

- Type or paste into the box. The box starts with the current Taper template (the minimal submission template here; the publication template in the Editor Edition).
- Paste a page address (`https://…`) on its own: the page loads that page's source, if the site lets other sites read it (GitHub Pages does; many sites don't, and the page then explains how to copy the source by hand).
- Click "open a file", or drop a file anywhere on the page.
- The page remembers the last text in this browser (local storage only; nothing leaves your computer unless you run the W3C check).

### The counts

- **Total**: every byte of the text, in UTF-8, with line breaks counted as one byte each. The parentheses after it give the number of characters and list every character that takes more than one byte (emoji, accented letters, typographic quotes, invisible characters such as the emoji style selector), costliest first, with how many times each appears; hover over one for its code point and bytes.
- **Poem code (between `</header>` and `</body>`)**: everything between `</header>` and `</body>`, without the blank space at either end: the part that counts toward Taper's limit. Past 2,048 it turns red and says how many bytes over. It reads "no Taper header found" when there is no `</header>`.
- For files saved with Windows line endings (CR LF), a note gives both counts as stored on disk (one more byte per line break).

### Code Minification Opportunities (Editor Edition only)

A table of places the code could be shorter, biggest saving first. For a Taper work it looks only at the poem code; otherwise at all the text. Each row says what it found, how many, how many bytes it could save at most, and how to make the change. Checks:

| Kind | What it looks for |
| --- | --- |
| Whitespace | Indentation, spaces at line ends, blank lines, line breaks inside `<script>` and `<style>`, line breaks between tags, spaces next to punctuation in JavaScript and CSS, runs of several spaces, extra spaces inside tags. |
| Comments | `//` and `/* */` in code, `<!-- -->` in HTML. |
| Names | JavaScript variables, functions and parameters longer than one letter (with how often each is used); ids and classes longer than one letter; tags such as `div`, `span`, `main`, `strong`, `em` that have one-letter equivalents. |
| Lists | Arrays of strings that would be shorter as one string split apart (`["a","b","c","d","e"]` → `` `a b c d e`.split` ` ``); `.split(",")` → `` .split`,` ``. |
| Numbers and colors | `0.5` → `.5`, `1.50` → `1.5`, `1000` → `1e3`, `0px` → `0`, `#ffcc00` → `#fc0`, `#ff0000` → `red`. |
| JavaScript | `function` → arrow functions, `const` → `let`, `===` → `==`, `true`/`false` → `!0`/`!1`, `Math.floor(x)` → `x\|0`, `window.` before globals, `;` before `}`, `getElementById("x")` → `x` (elements with ids are globals), long names used again and again (`M=Math`). |
| HTML | Quotes around attribute values, `type` on `<script>`/`<style>`, optional closing tags (`</p>`, `</li>`…), `<br />` → `<br>`. |
| Characters | Emoji style selectors (U+FE0F, 3 bytes each, invisible), no-break spaces. |

The numbers are estimates, meant to point at places worth a look. Some overlap (renaming an id also shortens its `getElementById` calls), and some changes alter how a work looks or behaves (one-letter tags carry default styles, `==` is looser than `===`, arrow functions have no `this` of their own). Check every change by running the work. JavaScript is read with a small tokenizer that skips strings, regular expressions and comments, so unusual code can be miscounted.

### W3C validation

The "Check with the W3C validator" button sends the whole text to the W3C's [Nu Html Checker](https://validator.w3.org/nu/), the checker behind [validator.w3.org](https://validator.w3.org/#validate_by_input), through its public web service (`POST https://validator.w3.org/nu/?out=json` with `Content-Type: text/html; charset=utf-8`; see the [web service documentation](https://github.com/validator/validator/wiki/Service-%C2%BB-Input-%C2%BB-POST-body)). The Nu checker also checks CSS in `<style>` elements and `style` attributes, so one check covers HTML and CSS. Nothing is sent until the button is clicked, and the W3C's terms apply to what is sent. It is a free public service: please don't run it in a loop.

The results are sorted for Taper:

- **In the poem code**: errors and warnings on the lines between `</header>` and `</body>`, each with its line and column in the text as shown in the box and the surrounding code, the problem highlighted.
- **In the template**: messages outside the poem code. These come from the part every Taper work shares, so compare with the issue's template before changing anything. (The Taper #18 template itself passes with no messages.)
- **`<style>` inside the poem code** (closed by default): Taper puts the poem code inside `<body>`, and HTML allows `<style>` there only as the first child of its parent, with every rule inside `@scope { }`. So nearly every work with a `<style>` in its poem code gets "A “style” element in “body” must be the first child of its parent" plus one "Style rule … not allowed outside an “@scope” rule" per rule. Browsers apply these style sheets all the same; the messages are kept apart so they don't hide real problems. Problems with the CSS itself (unknown properties, bad values) still appear under the poem code.

When the text changes after a check, the results fade and the page asks for a new check. Text without a Taper header is checked as it is, so a fragment gets messages about the missing doctype and `<title>`.

Tried on Taper #17 (December 2026): 11 of the 30 works came back with no messages at all, and nearly every other message was the expected `<style>` one. The rest: an obsolete `<center>` element (Prime Minister) and warnings about `--` inside the template comment (Kitsune Tsuki), which matter only to XML tools.

## Taper Code Checker: Editor Edition (`taper-code-checker-editor/`)

https://leo-elo.github.io/tools/taper-code-checker-editor/

For Taper's editors: the same page as the Taper Code Checker plus the Code Minification Opportunities table. Its sample is the publication template (`publicationtemplate.html`: header buttons for source code, About and fullscreen, and the social media tags). It keeps its text in the browser separately from the submitters' checker.

### Files

- `index.html`: the page.
- `eff.js`: counting, the minification analysis, the W3C check.
- `eff.css`: layout, dark mode, phone layout.

No build step and no outside libraries; the only outside service is the W3C checker, used on request.

## Emoji Comics Builder (`emoji-comics-builder/`)

https://leo-elo.github.io/tools/emoji-comics-builder/

A browser based tool for creating comics with emoji. One HTML file, with no outside libraries; the comics it saves are standalone HTML files too. *Emoji Comics Builder* © 2026 by [Leonardo Flores](https://leonardoflores.net/) is licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), not the MIT License.
