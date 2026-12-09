# Figure Studio Skill

**Diagrams as code, delivered three ways from one structure file: an interactive HTML page people can explore, a publication figure sized for where it is going, and a PPTX or draw.io file that is still editable.**

[中文文档](./README.zh-CN.md) · [Back to the collection](../../README.md)

![Figure Studio Skill](../../dist/imgs/covers/figure-studio.webp)

---

## What is it?

`figure-studio` lets an agent draw the diagrams engineers and researchers actually need: system architecture, C4, swimlane workflows, sequence diagrams, data flows, state machines, ER and UML class diagrams, trees, mind maps, incident timelines, trace waterfalls, quadrants, paper method figures with (a)(b)(c) panels, technical roadmaps and hand-drawn explainers.

The agent writes one structure file: which things exist, how they connect, what belongs together, in which order. No coordinates, colours or font sizes. The engine measures every label with the chosen style's own font widths, lays out, routes, checks the result against the destination, and only then draws it. So the same file re-solves for any style and any medium, and changing one line changes one thing.

Good for:

- Reading a code base and drawing its architecture, with every box linked to verified source lines
- Design reviews and incident write-ups shared as a single HTML file
- Method figures and roadmaps sized to a journal column, a thesis or a grant proposal, legible in black and white
- Slides and docs, with an editable PPTX or draw.io file alongside
- Hand-drawn explainers for social posts
- Showing what changed between two versions of a diagram
- Redrawing old Mermaid, draw.io, Excalidraw or Archify diagrams

Not for: data charts (bars, lines, scatter) and photo-real illustration.

---

## Gallery

Twelve figures, one per diagram kind or layout pattern, each in the style and medium that suits it. None has a coordinate in it: click a figure for its structure file in [`assets/examples/showcase`](./assets/examples/showcase). `node scripts/tools/build-gallery.mjs` redraws them.

<table>
<tr>
<td align="center" width="25%"><a href="./assets/examples/showcase/ai-support.fig.json"><img src="../../dist/imgs/figure-studio/gallery/ai-support.webp" alt="AI support platform" /></a><br /><sub><code>architecture</code> · product-light<br />AI support platform</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/rag-method.fig.json"><img src="../../dist/imgs/figure-studio/gallery/rag-method.webp" alt="RAG method figure" /></a><br /><sub><code>pipeline</code> · ml-paper-pastel<br />RAG method figure</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/oauth-pkce.fig.json"><img src="../../dist/imgs/figure-studio/gallery/oauth-pkce.webp" alt="OAuth with PKCE" /></a><br /><sub><code>sequence</code> · product-dark<br />OAuth with PKCE</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/order-lifecycle.fig.json"><img src="../../dist/imgs/figure-studio/gallery/order-lifecycle.webp" alt="Order state machine" /></a><br /><sub><code>lifecycle</code> · swiss-grid<br />Order state machine</sub></td>
</tr>
<tr>
<td align="center" width="25%"><a href="./assets/examples/showcase/commerce-erd.fig.json"><img src="../../dist/imgs/figure-studio/gallery/commerce-erd.webp" alt="Commerce schema" /></a><br /><sub><code>erd</code> · blueprint<br />Commerce schema</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/release-workflow.fig.json"><img src="../../dist/imgs/figure-studio/gallery/release-workflow.webp" alt="Release pipeline" /></a><br /><sub><code>workflow</code> · console-dark<br />Release pipeline</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/payment-incident.fig.json"><img src="../../dist/imgs/figure-studio/gallery/payment-incident.webp" alt="Payment incident" /></a><br /><sub><code>timeline</code> · editorial-hairline<br />Payment incident</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/checkout-trace.fig.json"><img src="../../dist/imgs/figure-studio/gallery/checkout-trace.webp" alt="Checkout trace" /></a><br /><sub><code>waterfall</code> · product-light<br />Checkout trace</sub></td>
</tr>
<tr>
<td align="center" width="25%"><a href="./assets/examples/showcase/system-design.fig.json"><img src="../../dist/imgs/figure-studio/gallery/system-design.webp" alt="System design map" /></a><br /><sub><code>mindmap</code> · sticky-notes<br />System design map</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/nsfc-roadmap.fig.json"><img src="../../dist/imgs/figure-studio/gallery/nsfc-roadmap.webp" alt="Grant roadmap (Chinese)" /></a><br /><sub><code>layers</code> · cn-thesis<br />Grant roadmap (Chinese)</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/paper-panels.fig.json"><img src="../../dist/imgs/figure-studio/gallery/paper-panels.webp" alt="Paper figure (a)(b)(c)" /></a><br /><sub><code>multipanel</code> · journal-plain<br />Paper figure (a)(b)(c)</sub></td>
<td align="center" width="25%"><a href="./assets/examples/showcase/data-flywheel.fig.json"><img src="../../dist/imgs/figure-studio/gallery/data-flywheel.webp" alt="Data flywheel" /></a><br /><sub><code>cycle</code> · chalkboard<br />Data flywheel</sub></td>
</tr>
</table>

---

## Three deliverables, one source

**One interactive viewer.** `finalize` writes one self-contained HTML file with no external requests, for screen figures and print figures alike. The figure fills the page like a proof on a light table, with crop marks and a scale bar; the interface floats above it with three buttons: Adjust, Present, Export. Readers zoom and pan, search nodes, source files, styles and formats from one command palette (`/` or `⌘K`), click a box for a detail card with metrics and verified source, trace upstream and downstream, probe the route between two nodes, light up one role, switch named views and drill into C4 containers. An architecture with more than 30 components opens on a grouped overview, one box per boundary; a box opens the full figure at that boundary. Adjust opens a proof book: this very figure in every style, best suited first; pick one, or another format, and it is laid out in a background worker and re-proofed on the table, nodes travelling to their new places. The same panel simulates grayscale and three kinds of colour blindness side by side, places paper figures on a true-size journal page and marks every failed check on the figure. Exports (SVG, PNG, PPTX, draw.io, Excalidraw) follow what is on screen, and "Copy command" gives the line that produces the same figure as a submission PDF.

![Interactive viewer with a node's detail card open](../../dist/imgs/figure-studio/reader.webp)

**A publication figure.** For print, slides and social, the canvas is the final size: a Nature single-column figure is 89 mm wide and 6 pt text prints at 6 pt. Geometry, font size, contrast, colour-vision deficiency and greyscale are checked before anything is delivered. A failure names the rule, the measured value and content-level repairs, never "move this box 12 px". Fixed-size media re-solve the layout: state machines turn vertical, ER domains wrap, timelines compress, multi-panel figures change their column count.

**Editable office files.** In PPTX the shapes are native and connectors are glued to them, so dragging a box drags its lines. draw.io edges carry `source` and `target`, Excalidraw arrows are bound, and ER tables, UML classes and lifelines keep their structure.

---

## What else it does

**Source evidence that is checked.** When nodes cite files and line ranges, `--repo-root` verifies them at the pinned commit: the file exists, the lines are in range, and the URL holds no credentials. If one check fails, the whole figure is refused. Only verified snippets reach the viewer; static exports carry no source badges. Upstream, downstream and route results follow declared edges only, and the page says so.

**Diffs that align by id.** `fig diff old.fig.json new.fig.json` writes a Before / Changes / After page. Elements match by `id`, never by position, so a renamed box shows as changed rather than removed and added. Multi-panel figures are compared panel by panel.

![Diff page](../../dist/imgs/figure-studio/diff.webp)

**Formulas in labels.** Write `$\sigma(QK^\top/\sqrt{d_k})V$` in any label. It is measured and set as live SVG text with sub- and superscripts, fractions and radicals, and exported to office formats as Unicode.

**One set, one look.** A lock file keeps the figures of one paper on the same style, font size and stroke seed, and `set check` verifies the set. A reference image can be turned into a style pack.

---

## Seventeen styles

![One structure file in twelve of the seventeen styles](../../dist/imgs/figure-studio/styles.webp)

| Family | Styles |
|---|---|
| Science | `ml-paper-pastel` `journal-plain` `print-grayscale` `textbook-line` `cn-thesis` |
| Hand-drawn | `sketch-marker` `whiteboard` `notebook` `chalkboard` `pencil-draft` `sticky-notes` |
| Engineering | `product-light` `product-dark` `console-dark` `editorial-hairline` `blueprint` `swiss-grid` |

Styles reach down to geometry: strokes, fills, fonts, node shapes, connector routing. Hand-drawn strokes are generated from a seed and may not stray more than a set distance from the skeleton, so a layout that passed its checks still holds once drawn. The gates enforce the obvious rules: journals refuse outlined handwriting, and print refuses dark backgrounds.

## Mediums

29 are built in: an unbounded screen canvas; single and full width for Nature, Science, IEEE and Cell; NeurIPS, ICML, CVPR, ACL; Chinese theses and NSFC proposals; 16:9 and 4:3 slides; docs and GitHub READMEs; Xiaohongshu and WeChat. Each records its source and when it was checked. For any other width use `--width 120mm`.

---

## What using it looks like

> Read this repo and draw how a checkout request flows through it. I want to click a box and see the code.

The agent reads the code, writes an `architecture` file with `sources`, runs `finalize --repo-root .`, and hands you one HTML file.

> RAG method overview for NeurIPS, full width.

You get a sheet with three styles, then PDF, SVG and an editable PPTX of the one you pick. Later, "make the reranker the focal node" or "add a cache" changes only the matching lines.

Or run it yourself:

```bash
node scripts/fig.mjs finalize arch.fig.json --repo-root . --to html,pptx
node scripts/fig.mjs finalize method.fig.json --medium paper.neurips --styles auto3
node scripts/fig.mjs preview  arch.fig.json                 # live reload on 127.0.0.1
node scripts/fig.mjs diff     old.fig.json new.fig.json
node scripts/fig.mjs import   mermaid legacy.mmd --out x.fig.json
node scripts/fig.mjs doctor
```

---

## Dependencies

None on the core path, which runs on Node 18 or newer: validation, layout, gates, SVG, HTML, PPTX, draw.io, Excalidraw, diff.

| Capability | Needs | Notes |
|---|---|---|
| PDF, PNG | A local Chrome, Edge or Chromium | Found automatically; nothing is downloaded |
| Chinese handwriting | Xiaolai font, 22 MB, OFL | Downloaded only after consent, hash-checked. Without it Chinese falls back to a system brush font |
| Source verification | `git` | Only when figures cite sources |

Apart from that one font command, the skill never touches the network and collects nothing.

---

## Status and limits

To be plain about it:

- **No agent-run benchmark or blind comparison yet.** `evals/` holds 84 tasks across six categories, and `scripts/tuning/` grades runs and summarises first-pass rate, repair rounds and top error codes. Nobody has run them end to end with an agent yet, or rated against comparable skills.
- **Very large random graphs**: 80+ node random DAGs occasionally keep a short collinear overlap, which the gate reports. Real architectures are far sparser and pass.
- **Slides are tight**: some kinds with many elements do not fit 16:9 at 18 pt and say so (`medium/physical-capacity`). Split them or deliver the interactive page.
- **Formulas** cover the common inline subset (scripts, Greek, fractions, radicals, fonts, accents). Matrices and multi-line environments are not supported.
- **PPTX connector binding** was checked by parsing the files. Drag a box in PowerPoint, Keynote or WPS before relying on it.
- **Journal rules**: Nature was checked against the official guide, Science and IEEE against their instructions, Cell against a third-party summary. Conference font sizes are recommendations; the author guidelines win.
- Figures drawn by code do not have an image model's illustrative feel. What this guarantees is correct text, editability, verifiable facts and compliance.

---

## Layout

```text
figure-studio/
├── SKILL.md                 instructions for the agent
├── references/families/     one page per diagram kind
├── references/              patterns, styles, mediums, repair, export, diff, math, import, brands …
├── styles/<style>/          STYLE.md, style.json, metrics.json, preview.svg
├── scripts/fig.mjs          command line
├── scripts/families/        one compiler per diagram kind
├── scripts/layout/          layered layout, compound grids, ports, buses
├── scripts/lib/             measuring, routing, gates, pens, rendering, exports, diff, brand fetching
├── scripts/core/            schema, Scene v2, formulas, brand marks, atomic writes
├── scripts/exporters/       viewer and diff pages
├── scripts/repo/            source evidence verification
├── scripts/tuning/          eval grading and benchmark summaries
├── assets/                  page templates, mediums, examples, bundled font
└── evals/                   84 tasks and their input files
```

## Credits

- [rough.js](https://github.com/rough-stuff/rough) (MIT) for the idea behind hand-drawn strokes and hachure fills.
- [Excalidraw](https://github.com/excalidraw/excalidraw) for the visual language of hand-drawn diagrams.
- [Patrick Hand](https://fonts.google.com/specimen/Patrick+Hand) (OFL-1.1, bundled) and [Xiaolai](https://github.com/lxgw/kose-font) (OFL-1.1, on demand).
- Okabe & Ito and Paul Tol for colour-blind-safe palettes; Machado et al. 2009 for the simulation matrices; Ottosson for OKLab.
- [PaperBanana](https://github.com/dwzhu-pku/PaperBanana) for its NeurIPS method-figure style guide.
- Sugiyama, Tagawa & Toda 1981 on layered layout; Wybrow, Marriott & Stuckey 2009 on orthogonal connector routing.
