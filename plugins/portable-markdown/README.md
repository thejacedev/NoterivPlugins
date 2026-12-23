# Portable Markdown for Noteriv

Edit **Portable Markdown (PMD)** files in a dedicated Noteriv desktop sidebar panel. The plugin works offline and uses the official PMD WebAssembly engine for validation, pagination, SVG previews, and PDF export.

## Features

- Find, create, edit, and save `.pmd` files in the vault.
- Check the PMD 0.1 container locally.
- Validate documents with the official `pmd.wasm` engine.
- Preview generated SVG pages.
- Export PDF, record layout, and recalculate formulas.
- Convert the current Markdown note to PMD and extract a PMD body to Markdown.
- Embed local textual SVG images as UTF-8 assets.
- Use the official style and five Noto fonts in full builds.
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

## Usage

### Convert a Markdown note

1. Open the Markdown note in Noteriv.
2. Click **Convertir la note ouverte** in the Portable Markdown panel.
3. If Noteriv does not provide the note path, enter its vault-relative path, such as `Notes/My-note.md`, and click the button again.
4. The created PMD file opens in the panel. Existing files are never overwritten.

On macOS, open the command palette with **Cmd+Shift+P**. Plugin commands are listed under **Plugins**.

### Validate, preview, and export

Load a `.pmd` file in the panel, then use **Valider**, **Aperçu**, or **Exporter PDF**. Layout recording and formula recalculation are available before saving or exporting.

## Offline behavior

The plugin does not download anything during normal use. The official engine is either embedded in `main.js` or imported once in **Settings > Portable Markdown**, then stored in the vault. An explicitly imported engine takes precedence over the embedded engine.

## Conversion limits

The JavaScript converter is intentionally simpler than `pmd compile`:

- Frontmatter support is a YAML subset.
- Wiki links become plain text.
- Remote images become links.
- Only local textual SVG files are embedded automatically. Use `pmd compile` for PNG, JPEG, and other binary assets.
- HTML is escaped and tables receive their required outer pipes.
- Complex Markdown constructs should be checked after conversion.
- Markdown extraction recovers UTF-8 SVG assets, not Base64 binary assets.

PMD 0.1 is still a draft and layout is proposed for PMD 0.2. The format may evolve.

## Development

The source archive contains the build script and tests:

```sh
node build.js
node --check main.js
node --test tests/test.js
```

A full build with `pmd.wasm` and all five fonts runs 17 tests, including official engine validation and SVG generation.

## Third-party notices

See `THIRD_PARTY_NOTICES.md` for the MIT and SIL Open Font License texts applying to the included third-party components.

## Sources

- [Portable Markdown](https://portablemarkdown.com)
- [PMD specification](https://github.com/portable-markdown/spec)
- [Reference implementation](https://github.com/portable-markdown/pmd-rs)
- [Web viewer](https://github.com/portable-markdown/pmd-web)
- [Noteriv](https://github.com/thejacedev/Noteriv)
