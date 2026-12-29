# Portable Markdown for Noteriv

Edit **Portable Markdown (PMD)** files in a dedicated Noteriv desktop sidebar panel. The plugin works offline and uses the official PMD WebAssembly engine for validation, pagination, SVG previews, and PDF export.

## Features

- Find `.pmd` files recursively, with no arbitrary 1,000-entry cutoff.
- Create, edit, and save PMD documents.
- Apply a local CSS file to the current document's `%PMD:style` section without changing its body, metadata, assets, or layout section.
- Keep the sidebar compact with six collapsible sections; only Markdown conversion and PMD document selection are open by default.
- Keep unsaved drafts when closing the panel, switching files, creating a new document, or converting a note. Restore them from the draft selector.
- Read the file again before overwriting it and ask for confirmation if it changed elsewhere.
- Check the PMD 0.1 container locally.
- Validate documents with the official `pmd.wasm` engine.
- Preview generated SVG pages.
- Export PDF, record layout, and recalculate formulas.
- Convert the current Markdown note to PMD using `api.app.currentFile` at click time, and extract a PMD body to Markdown.
- Preserve fenced code blocks, indented code, and inline code during conversion.
- Embed local textual SVG images as UTF-8 assets.
- Use the official style and five Noto fonts in full builds.
- Restore the embedded engine after importing a replacement.
- Follow the active Noteriv theme, with a printer panel icon.

## Requirements

- Noteriv desktop v2.4.8 or newer for plugin sidebar panels.
- A `main.js` built with the official engine and fonts is recommended. Importing only `pmd.wasm` enables validation but does not provide the official fonts and default layout.

## Installation

1. Copy the `portable-markdown` folder into `VAULT/.noteriv/plugins/`.
2. Ensure `portable-markdown` is listed in `.noteriv/plugin-config.json`, preserving the other entries.
3. Restart Noteriv.
4. Open **Settings > Ecosystem > Plugins** and enable **Portable Markdown** if needed.
5. Open the **Portable Markdown** sidebar panel.

Noteriv downloads only `manifest.json` and `main.js` for community plugins. The full MIT notices for `pmd-web` and `pmd-rs` are therefore embedded as comments in `main.js`. The Noto SIL Open Font License is also embedded when the fonts are included.

## Usage

### Convert a Markdown note

1. Open the Markdown note in Noteriv.
2. Click **Convertir la note ouverte** in the Portable Markdown panel, or use the command palette.
3. The plugin reads the active note path when you click. The fallback path field is empty unless you type a vault-relative path yourself, such as `Notes/My-note.md`.
4. The created PMD file opens in the panel. Existing files are not overwritten, and any previous panel draft remains available in the draft selector.

Conversion warnings are shown in the panel and in a notification. Emoji, footnotes, and non-Latin scripts can be rejected by the official engine when the embedded Noto subsets lack the required glyphs. The converter warns about these cases instead of promising a successful preview or PDF export.

On macOS, open the command palette with **Cmd+Shift+P**. Plugin commands are listed under **Plugins**. PDF export was tested successfully on macOS by Christian Simon.

### Apply a CSS file to the current document

1. Open or convert a `.pmd` document in the panel.
2. Expand **Style CSS du document**, choose a UTF-8 `.css` file (maximum 2 MB), and click **Appliquer le style**.
3. The plugin replaces only `%PMD:style`, or inserts that section before the assets when it is missing. It does not save the file automatically. The previous preview is cleared and the change is preserved as a draft.
4. Expand **Enregistrement et mise en page** and click **Fixer la mise en page**. This recalculates `%PMD:layout` after the style change.
5. Click **Enregistrer**, then open **Aperçu et export** to use **Aperçu** and **Exporter PDF**.

CSS lines cannot start with `%PMD:`, which prevents accidental injection of PMD sections. Every `url(asset:...)` reference must match an asset already present in the document. Custom `@font-face` rules therefore need their font assets embedded in the PMD; choosing a CSS file does not import font files automatically. The existing layout section is preserved, but the official engine treats it as stale until **Fixer la mise en page** is used.

### Drafts and external changes

Unsaved panel text is kept in memory and can be restored after closing the panel, switching files, clicking **Nouveau**, or converting a note. Drafts last for the current application session, not across a full application restart.

Before overwriting the loaded file, the plugin reads it again. If it changed or disappeared elsewhere, the panel asks for confirmation. Cancelling preserves the draft.

### Validate, preview, and export

Load a `.pmd` file in the panel, then use **Valider**, **Aperçu**, or **Exporter PDF**. Layout recording and formula recalculation are available before saving or exporting.

The **Insert template** command refuses normal Markdown notes. In a `.pmd` file it inserts a lightweight template without the five fonts. Add the required style and font assets before expecting standalone pagination.

## Offline behavior and engine selection

The plugin does not download anything during normal use. The official engine is either embedded in `main.js` or imported in **Settings > Portable Markdown**, then stored in the vault.

An explicitly imported engine remains preferred until you click **Réutiliser le moteur intégré**. That button removes the imported cache and restores the engine shipped with the current plugin, allowing later plugin updates to use their own embedded engine.

## Conversion limits

The JavaScript converter is intentionally simpler than `pmd compile`:

- Frontmatter support is a YAML subset. Short flow lists such as `tags: [a, b]` become repeated `keyword` entries.
- An invalid date such as `2026-12-26 10:30` is omitted with a warning instead of failing the whole conversion. Use an ISO value such as `2026-12-26T10:30:00+01:00`.
- Wiki links become plain text outside code.
- Fenced code blocks, indented code, and inline code spans are left unchanged.
- Remote images become links.
- Only local textual SVG files are embedded automatically. Use `pmd compile` for PNG, JPEG, and other binary assets.
- HTML is escaped and tables receive their required outer pipes outside code.
- Markdown extraction recovers UTF-8 SVG assets, not Base64 binary assets.
- Emoji, footnotes, and non-Latin text trigger compatibility warnings because the embedded font subsets may not contain the required glyphs.

PMD 0.1 is still a draft and layout is proposed for PMD 0.2. The format may evolve.

## Development

The repository includes the build script, template, official adapter, tests, and package metadata:

```sh
node build.js
node --check main.js
node --test tests/test.js
```

The suite contains 34 tests. Without `pmd.wasm` and all five fonts, the two real-engine tests are explicitly skipped. A full build should run all 34 tests, including official engine validation, SVG generation, and stale-layout detection after a CSS change.

To compile the official engine and fonts, run `./build-pmd-wasm.sh` with Git, Node.js, rustup, and network access available. See `build-pmd-wasm.sh` for the pinned official build steps.

## Third-party notices

See `THIRD_PARTY_NOTICES.md` for details. The complete MIT texts for `pmd-web` and `pmd-rs` are also embedded in `main.js`, and the SIL Open Font License is embedded when the Noto fonts are included.

## Sources

- [Portable Markdown](https://portablemarkdown.com)
- [PMD specification](https://github.com/portable-markdown/spec)
- [Reference implementation](https://github.com/portable-markdown/pmd-rs)
- [Web viewer](https://github.com/portable-markdown/pmd-web)
- [Noteriv](https://github.com/thejacedev/Noteriv)
