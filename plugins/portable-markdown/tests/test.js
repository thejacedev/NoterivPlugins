"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const plugin = require("../main.js");

function createEnvironment(initialFiles = {}) {
  const files = new Map(Object.entries(initialFiles));
  const commands = new Map();
  const panels = new Map();
  const settings = new Map();
  const notices = [];
  let editorContent = null;

  const api = {
    vault: {
      read: async (filePath) => files.has(filePath) ? files.get(filePath) : null,
      write: async (filePath, content) => { files.set(filePath, content); return true; },
      exists: async (filePath) => files.has(filePath),
      delete: async (filePath) => files.delete(filePath),
      list: async (dir = "") => {
        const found = new Map();
        const prefix = dir ? dir.replace(/\/$/, "") + "/" : "";
        for (const filePath of files.keys()) {
          if (prefix && !filePath.startsWith(prefix)) continue;
          const remainder = filePath.slice(prefix.length);
          if (!remainder) continue;
          const slash = remainder.indexOf("/");
          if (slash < 0) found.set(remainder, { path: prefix + remainder, name: remainder, isDir: false });
          else {
            const name = remainder.slice(0, slash);
            found.set(name, { path: prefix + name, name, isDir: true });
          }
        }
        return [...found.values()];
      }
    },
    ui: {
      addCommand: (command) => commands.set(command.id, command),
      removeCommand: (id) => commands.delete(id),
      addSidebarPanel: (panel) => panels.set(panel.id, panel),
      removeSidebarPanel: (id) => panels.delete(id),
      addSettingsTab: (tab) => settings.set(tab.id, tab),
      removeSettingsTab: (id) => settings.delete(id),
      addStatusBarItem: () => {},
      removeStatusBarItem: () => {},
      showNotice: (message) => notices.push(message)
    },
    events: { on: () => {}, off: () => {}, emit: () => {} },
    editor: {
      getContent: () => editorContent,
      setContent: (content) => { editorContent = content; },
      insertAtCursor: (content) => { editorContent = (editorContent || "") + content; },
      getSelection: () => "",
      replaceSelection: (content) => { editorContent = content; },
      getCursorPosition: () => ({ line: 0, ch: 0 })
    },
    markdown: { registerCodeBlockProcessor: () => {}, unregisterCodeBlockProcessor: () => {} },
    app: { version: "4.7.0", vaultPath: "/vault", currentFile: "Notes/Test.md" }
  };

  return {
    api, files, commands, panels, settings, notices,
    setEditorContent: (content) => { editorContent = content; }
  };
}

class FakeElement {
  constructor(tagName = "div") {
    this.tagName = tagName;
    this.children = [];
    this.listeners = Object.create(null);
    this.queries = Object.create(null);
    this.dataset = {};
    this.value = "";
    this.textContent = "";
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.confirm = null;
  }
  addEventListener(type, listener) {
    (this.listeners[type] || (this.listeners[type] = [])).push(listener);
  }
  async emit(type) {
    for (const listener of this.listeners[type] || []) await listener({ target: this });
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = [...children]; this.value = ""; }
  querySelector(selector) { return this.queries[selector] || null; }
  querySelectorAll() { return []; }
  hasAttribute(name) { return name === "data-confirm" && Boolean(this.confirm); }
  focus() {}
  remove() {}
  click() { return this.emit("click"); }
}

async function settlePanel() {
  for (let index = 0; index < 8; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

function createPanelHarness() {
  const root = new FakeElement();
  const roles = {};
  for (const name of ["files", "drafts", "convert-path", "path", "style-file", "style-file-name", "source", "status", "confirm", "confirm-message", "pages"]) {
    const tagName = name === "source" ? "textarea" : name === "style-file" || name.includes("path") ? "input" : "div";
    const element = new FakeElement(tagName);
    roles[name] = element;
    root.queries['[data-role="' + name + '"]'] = element;
  }
  roles["style-file"].files = [];
  roles.drafts.hidden = true;
  roles.confirm.hidden = true;
  roles.pages.hidden = true;
  const actions = {};
  const buttons = [];
  for (const name of ["convert", "refresh", "new", "apply-style", "save", "validate", "preview", "record", "recalculate", "pdf", "extract"]) {
    const button = new FakeElement("button");
    button.dataset.action = name;
    actions[name] = button;
    buttons.push(button);
  }
  const accept = new FakeElement("button");
  const cancel = new FakeElement("button");
  accept.confirm = "accept";
  cancel.confirm = "cancel";
  buttons.push(accept, cancel);
  root.queries['[data-confirm="accept"]'] = accept;
  root.queries['[data-confirm="cancel"]'] = cancel;
  root.querySelectorAll = (selector) => selector === "button" ? buttons : selector === "[data-action]" ? Object.values(actions) : [];
  const container = {
    _innerHTML: "",
    querySelector: (selector) => selector === ".nr-pmd" ? root : null
  };
  Object.defineProperty(container, "innerHTML", {
    get() { return this._innerHTML; },
    set(value) { this._innerHTML = value; }
  });
  global.document = {
    createElement: (tagName) => new FakeElement(tagName),
    body: new FakeElement("body")
  };
  return { container, root, roles, actions, accept, cancel };
}

async function loadPanelFile(target, source) {
  env.files.set(target, source);
  const harness = createPanelHarness();
  plugin._test.renderPanel(harness.container);
  await settlePanel();
  harness.roles.files.value = target;
  await harness.roles.files.emit("change");
  await settlePanel();
  return harness;
}

function localCssFile(name, content) {
  return {
    name,
    arrayBuffer: async () => new TextEncoder().encode(content).buffer
  };
}

let env;

test.beforeEach(async () => {
  env = createEnvironment();
  await plugin.onLoad(env.api);
  plugin._test.resetDrafts();
});

test.afterEach(() => {
  plugin.onUnload();
  delete global.document;
});

test("le fichier PMD minimal officiel est structurellement valide", () => {
  const minimal = fs.readFileSync(path.join(__dirname, "minimal.pmd"), "utf8");
  const result = plugin._test.parsePmd(minimal);
  assert.equal(result.valid, true, JSON.stringify(result.problems));
  assert.equal(result.meta[0].value, "Hello");
  assert.match(result.body, /A single paragraph\./);
});

test("le contrôle local refuse CR, BOM, marqueurs inconnus et fin absente", () => {
  const minimal = fs.readFileSync(path.join(__dirname, "minimal.pmd"), "utf8");
  assert.equal(plugin._test.parsePmd(minimal.replace(/\n/g, "\r\n")).valid, false);
  assert.equal(plugin._test.parsePmd("\uFEFF" + minimal).valid, false);
  assert.equal(plugin._test.parsePmd(minimal.replace("%PMD:end", "%PMD:unknown")).valid, false);
  assert.equal(plugin._test.parsePmd(minimal.replace("%PMD:end\n", "")).valid, false);
});

test("le style CSS remplace ou insère uniquement la section style", () => {
  const source = [
    "%PMD-0.1",
    "%PMD:meta",
    "title: Test",
    "%PMD:body",
    "# Titre",
    "%PMD:style",
    "body { color: red; }",
    "%PMD:asset font-1 font/ttf base64",
    "AA==",
    "%PMD:layout",
    "version: 1",
    "%PMD:end",
    ""
  ].join("\n");
  assert.equal(plugin._test.parsePmd(source).valid, true);
  const css = "\uFEFF@page { size: A5; }\r\nbody { color: blue; }\r\n";
  const revised = plugin._test.replacePmdStyle(source, css);
  assert.equal(plugin._test.parsePmd(revised).valid, true, JSON.stringify(plugin._test.parsePmd(revised).problems));
  assert.match(revised, /%PMD:style\n@page \{ size: A5; \}\nbody \{ color: blue; \}\n%PMD:asset/);
  assert.doesNotMatch(revised, /color: red|\r|\uFEFF/);
  assert.match(revised, /# Titre/);
  assert.match(revised, /%PMD:asset font-1 font\/ttf base64\nAA==/);
  assert.match(revised, /%PMD:layout\nversion: 1\n%PMD:end\n$/);

  const withoutStyle = source.replace("%PMD:style\nbody { color: red; }\n", "");
  const inserted = plugin._test.replacePmdStyle(withoutStyle, "body { color: green; }");
  assert.equal(plugin._test.parsePmd(inserted).valid, true);
  assert.ok(inserted.indexOf("%PMD:style") < inserted.indexOf("%PMD:asset"));
  assert.match(inserted, /%PMD:style\nbody \{ color: green; \}\n%PMD:asset/);
});

test("le fichier CSS est validé avant toute modification du document", async () => {
  const minimal = fs.readFileSync(path.join(__dirname, "minimal.pmd"), "utf8");
  assert.throws(() => plugin._test.replacePmdStyle(minimal, "%PMD:body\nTexte injecté"), /marqueur %PMD:/);
  assert.throws(() => plugin._test.replacePmdStyle(minimal, " \n"), /vide/);
  await assert.rejects(
    () => plugin._test.readStyleFile({ name: "style.txt", arrayBuffer: async () => { throw new Error("ne doit pas être lu"); } }),
    /extension \.css/
  );
  await assert.rejects(
    () => plugin._test.readStyleFile({ name: "style.css", arrayBuffer: async () => Uint8Array.from([0xff]).buffer }),
    /UTF-8/
  );
});

test("les dates et langues PMD sont contrôlées", () => {
  assert.equal(plugin._test.validDateValue("2026-02-28"), true);
  assert.equal(plugin._test.validDateValue("2026-02-30"), false);
  assert.equal(plugin._test.validDateValue("2026-12-23T14:30:00+01:00"), true);
  assert.equal(plugin._test.validDateValue("2026-12-23T14:30:00"), false);
  assert.equal(plugin._test.validLanguage("fr"), true);
  assert.equal(plugin._test.validLanguage("pt-BR"), true);
  assert.equal(plugin._test.validLanguage("x"), false);
});

test("la conversion Markdown conserve les métadonnées simples et échappe les marqueurs", async () => {
  const markdown = [
    "---",
    'title: "Démonstration"',
    "authors:",
    '  - "Ada Lovelace"',
    '  - "Grace Hopper"',
    "tags:",
    "  - note",
    "  - pmd",
    "---",
    "# Démonstration",
    "",
    "Voir [[Autre note|le alias]].",
    "",
    "%PMD:ceci-est-du-texte",
    ""
  ].join("\n");
  const result = await plugin._test.markdownToPmd(markdown, "Notes/Test.md");
  assert.equal(result.validation.valid, true, JSON.stringify(result.validation.problems));
  assert.match(result.source, /title: Démonstration/);
  assert.equal((result.source.match(/^author:/gm) || []).length, 2);
  assert.equal((result.source.match(/^keyword:/gm) || []).length, 2);
  assert.match(result.source, /le alias/);
  assert.match(result.source, /\\%PMD:ceci-est-du-texte/);
});

test("les tableaux Markdown reçoivent les pipes externes exigés par PMD", () => {
  const result = plugin._test.normalizeTables("A | B\n--- | ---\n1 | 2");
  assert.equal(result, "| A | B |\n| --- | --- |\n| 1 | 2 |");
  assert.equal(plugin._test.normalizeTables("| A |\n| --- |\n| 1 |"), "| A |\n| --- |\n| 1 |");
});

test("les images distantes deviennent des liens et les images binaires locales du texte", async () => {
  const result = await plugin._test.markdownToPmd(
    "![Site](https://example.org/image.png)\n\n![Locale](image.png)",
    "Notes/Test.md"
  );
  assert.match(result.source, /\[Site\]\(https:\/\/example\.org\/image\.png\)/);
  assert.match(result.source, /\nLocale\n/);
  assert.equal(result.warnings.filter((warning) => warning.startsWith("Image ")).length, 2);
});

test("un SVG local est incorporé comme asset UTF-8 puis extrait en Markdown relatif", async () => {
  env.files.set("Notes/vector.svg", '<svg xmlns="http://www.w3.org/2000/svg"><text>Test</text></svg>\n');
  const converted = await plugin._test.markdownToPmd("# Test\n\n![Vecteur](vector.svg)", "Notes/Test.md");
  assert.equal(converted.validation.valid, true, JSON.stringify(converted.validation.problems));
  assert.match(converted.source, /%PMD:asset image-1\.svg image\/svg\+xml utf8/);
  assert.match(converted.source, /!\[Vecteur\]\(asset:image-1\.svg\)/);

  const extracted = await plugin._test.pmdToMarkdown(converted.source, "Notes/Test.pmd");
  assert.equal(extracted.validation.valid, true);
  assert.match(extracted.source, /!\[Vecteur\]\(Test-assets\/image-1\.svg\)/);
  assert.equal(extracted.assetWrites[0].path, "Notes/Test-assets/image-1.svg");
  assert.equal(extracted.assetWrites[0].link, "Test-assets/image-1.svg");
});

test("les chemins ne peuvent pas sortir du coffre", () => {
  assert.equal(plugin._test.normalizeRelativePath("Notes/../Test.md"), "Test.md");
  assert.equal(plugin._test.normalizeRelativePath("../secret"), null);
  assert.equal(plugin._test.normalizeRelativePath("/etc/passwd"), null);
  assert.equal(plugin._test.replaceExtension("Notes/Test.md", ".pmd"), "Notes/Test.pmd");
});

test("Base64 et en-tête WebAssembly sont validés", () => {
  const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  const encoded = plugin._test.bytesToBase64(bytes);
  assert.deepEqual(plugin._test.base64ToBytes(encoded), bytes);
  assert.equal(plugin._test.assertWasm(bytes).length, 8);
  assert.throws(() => plugin._test.assertWasm(new Uint8Array([1, 2, 3, 4])), /WebAssembly/);
});

test("un module WebAssembly invalide n'est pas conservé", async () => {
  const invalid = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1]);
  await assert.rejects(() => plugin._test.importWasm(invalid.buffer));
  assert.equal(env.files.has(".noteriv/plugins/portable-markdown/pmd-wasm.base64"), false);
});

test("un moteur importé persiste dans le coffre après rechargement du plugin", async () => {
  const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  const size = await plugin._test.importWasm(bytes.buffer);
  assert.equal(size, 8);
  assert.match(env.files.get(".noteriv/plugins/portable-markdown/pmd-wasm.base64"), /^AGFzbQ/);

  plugin.onUnload();
  await plugin.onLoad(env.api);
  const restored = await plugin._test.getWasmBytes();
  assert.equal(restored.length, bytes.length, "Le moteur rechargé ne doit pas être remplacé par le moteur intégré");
  assert.deepEqual(Array.from(restored), Array.from(bytes));
});

test("restaurer le moteur intégré gère les builds avec ou sans moteur embarqué", async () => {
  const cachePath = ".noteriv/plugins/portable-markdown/pmd-wasm.base64";
  const bytes = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
  await plugin._test.importWasm(bytes.buffer);

  if (!plugin._test.hasEmbeddedWasm()) {
    await assert.rejects(
      () => plugin._test.restoreEmbeddedWasm(),
      /ne contient pas de moteur intégré/
    );
    assert.equal(env.files.has(cachePath), true);
    const restored = await plugin._test.getWasmBytes();
    assert.deepEqual(Array.from(restored), Array.from(bytes));
    return;
  }

  const embeddedSize = await plugin._test.restoreEmbeddedWasm();
  assert.ok(embeddedSize > bytes.length);
  assert.equal(env.files.has(cachePath), false);
  const restored = await plugin._test.getWasmBytes();
  assert.equal(restored.length, embeddedSize);
});

test("Noteriv enregistre les commandes et la commande convertit sans écraser", async () => {
  assert.equal(env.commands.size, 4);
  assert.equal(env.panels.size, 1);
  assert.equal(env.settings.size, 1);
  env.setEditorContent("# Ma note\n\nTexte.");
  await env.commands.get("convert-current").callback();
  await env.commands.get("convert-current").callback();
  assert.equal(env.files.has("Notes/Test.pmd"), true);
  assert.equal(env.files.has("Notes/Test-2.pmd"), true);
});

test("l’icône et les styles du panneau suivent les conventions de Noteriv", () => {
  assert.equal(env.panels.get("pmd-panel").icon, "⎙");
  assert.ok(Array.from(env.panels.get("pmd-panel").icon).length <= 2, "Noteriv doit afficher l’icône comme du texte");
  const html = plugin._test.staticPanelHtml() + plugin._test.staticSettingsHtml();
  assert.match(html, /font-family:var\(--text-font/);
  assert.match(html, /font-size:13px/);
  assert.match(html, /var\(--font-mono/);
  assert.match(html, /border:1px solid var\(--border\)/);
  assert.match(html, /class="st-test-btn"/);
  assert.match(html, /class="st-text-input"/);
  assert.match(html, /class="st-select"/);
  assert.equal((html.match(/<details class="nr-pmd-section"/g) || []).length, 6);
  assert.equal((html.match(/<details class="nr-pmd-section" open>/g) || []).length, 2);
  assert.match(html, /<summary>Style CSS du document<\/summary>/);
  assert.match(html, /data-role="style-file"/);
  assert.match(html, /data-action="apply-style"/);
  assert.doesNotMatch(html, /--border-primary|background:var\(--bg-primary|background:var\(--bg-secondary|rgba\(0,0,0/);
});

test("la conversion accepte un chemin absolu explicite si currentFile est nul", async () => {
  plugin.onUnload();
  env.api.app.currentFile = null;
  await plugin.onLoad(env.api);
  env.setEditorContent("# Note absolue\n\nTexte avec **gras**.");
  const messages = [];
  const target = await plugin._test.convertCurrentToPmd("/vault/Notes/Absolu.md", (message) => messages.push(message));
  assert.equal(target, "Notes/Absolu.pmd");
  assert.equal(env.files.has("Notes/Absolu.pmd"), true);
  assert.match(env.files.get("Notes/Absolu.pmd"), /^%PMD-0\.1/);
  assert.match(messages[messages.length - 1], /créé et ouvert/);
});

test("la conversion explique lorsque le chemin de la note est indisponible", async () => {
  plugin.onUnload();
  env.api.app.currentFile = null;
  await plugin.onLoad(env.api);
  env.setEditorContent("# Sans chemin\n\nTexte.");
  const target = await plugin._test.convertCurrentToPmd();
  assert.equal(target, null);
  assert.match(env.notices[env.notices.length - 1], /chemin introuvable/i);
  plugin._test.rememberCurrentFile({ path: "/vault/Notes/Ouverte.md" });
  assert.equal(plugin._test.currentNotePath(), "Notes/Ouverte.md");
});

test("la conversion préserve les blocs, le code indenté et le code inline", async () => {
  const markdown = [
    "# Code",
    "",
    "Inline `if [[ -f x ]]`, `Array<string>`, `[[Wiki]]`, `<b>gras</b>` et `<!-- garder -->`.",
    "",
    "```html",
    "if [[ -f x ]]",
    "Array<string>",
    "<b>gras</b>",
    "<!-- garder -->",
    "[[Wiki]]",
    "```",
    "",
    "    [[Wiki]] <i>code</i> <!-- garder -->",
    ""
  ].join("\n");
  const result = await plugin._test.markdownToPmd(markdown, "Notes/Code.md");
  assert.equal(result.validation.valid, true, JSON.stringify(result.validation.problems));
  for (const expected of [
    "`if [[ -f x ]]`",
    "`Array<string>`",
    "`[[Wiki]]`",
    "`<b>gras</b>`",
    "`<!-- garder -->`",
    "```html\nif [[ -f x ]]\nArray<string>\n<b>gras</b>\n<!-- garder -->\n[[Wiki]]\n```",
    "    [[Wiki]] <i>code</i> <!-- garder -->"
  ]) assert.ok(result.source.includes(expected), "Code modifié : " + expected);
});

test("les listes YAML courtes deviennent des mots-clés et une date invalide avertit sans échouer", async () => {
  assert.deepEqual(plugin._test.parseFlowList('[a, b, "c,d"]'), ["a", "b", "c,d"]);
  const result = await plugin._test.markdownToPmd([
    "---",
    "title: Listes",
    "tags: [a, b]",
    "date: 2026-12-26 10:30",
    "---",
    "# Listes",
    ""
  ].join("\n"), "Notes/Listes.md");
  assert.equal(result.validation.valid, true, JSON.stringify(result.validation.problems));
  assert.equal((result.source.match(/^keyword:/gm) || []).length, 2);
  assert.match(result.source, /^keyword: a$/m);
  assert.match(result.source, /^keyword: b$/m);
  assert.doesNotMatch(result.source, /^date:/m);
  assert.ok(result.warnings.some((warning) => warning.startsWith("Date ignorée")), JSON.stringify(result.warnings));
});

test("la conversion signale emoji, notes de bas de page et écritures non latines", async () => {
  const result = await plugin._test.markdownToPmd("# Unicode\n\n😀\n\n[^1]: note\n\nΩ", "Notes/Unicode.md");
  assert.equal(result.validation.valid, true, JSON.stringify(result.validation.problems));
  assert.ok(result.warnings.some((warning) => warning.startsWith("Emoji détecté")), JSON.stringify(result.warnings));
  assert.ok(result.warnings.some((warning) => warning.startsWith("Note de bas de page détectée")), JSON.stringify(result.warnings));
  assert.ok(result.warnings.some((warning) => warning.startsWith("Écriture non latine détectée")), JSON.stringify(result.warnings));
});

test("la conversion lit la note active au clic plutôt que l’ancien indice", async () => {
  plugin._test.rememberCurrentFile({ path: "/vault/Notes/Alpha.md" });
  env.api.app.currentFile = "Notes/Beta.md";
  env.setEditorContent("# Beta\n\nTexte de Beta.");
  const target = await plugin._test.convertCurrentToPmd();
  assert.equal(target, "Notes/Beta.pmd");
  assert.equal(env.files.has("Notes/Alpha.pmd"), false);
  assert.match(env.files.get("Notes/Beta.pmd"), /^title: Beta$/m);
  assert.match(env.files.get("Notes/Beta.pmd"), /Texte de Beta\./);
});

test("la recherche PMD parcourt plus de 1 000 entrées", async () => {
  for (let index = 0; index < 1050; index += 1) {
    const extension = index >= 1000 ? ".pmd" : ".md";
    env.files.set("Notes/Note-" + String(index).padStart(4, "0") + extension, "contenu");
  }
  const result = await plugin._test.listPmdFiles();
  assert.equal(result.files.length, 50);
  assert.ok(result.visited >= 1050);
  assert.equal(result.files.includes("Notes/Note-1049.pmd"), true);
});

test("le modèle inséré est léger et refuse une note Markdown", () => {
  env.api.app.currentFile = "Notes/Plain.md";
  env.setEditorContent("Markdown inchangé");
  assert.equal(plugin._test.insertTemplate(), null);
  assert.equal(env.api.editor.getContent(), "Markdown inchangé");
  env.api.app.currentFile = "Notes/Document.pmd";
  const template = plugin._test.insertTemplate();
  assert.ok(template.length < 2000);
  assert.doesNotMatch(template, /%PMD:style/);
  assert.doesNotMatch(template, /font\/ttf/);
  const light = plugin._test.assemblePmd([{ key: "title", value: "Light" }], "Body", [], false);
  assert.doesNotMatch(light, /%PMD:style/);
});

test("une erreur de sauvegarde ne prétend pas que le moteur est indisponible", () => {
  const message = plugin._test.actionError("save", new Error("Écriture refusée"));
  assert.match(message, /Enregistrement impossible/);
  assert.match(message, /Écriture refusée/);
  assert.doesNotMatch(message, /Moteur officiel indisponible/);
});

test("main.js contient les deux notices MIT complètes", () => {
  const code = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  assert.match(code, /pmd-web, licence MIT/);
  assert.match(code, /pmd-rs et pmd\.wasm, licence MIT/);
  assert.equal((code.match(/Permission is hereby granted/g) || []).length >= 2, true);
});

test("les brouillons survivent à la réouverture, à Nouveau et à leur restauration", async () => {
  const first = createPanelHarness();
  plugin._test.renderPanel(first.container);
  await settlePanel();
  assert.equal(first.roles["convert-path"].value, "");
  const draft = "%PMD-0.1\n%PMD:meta\ntitle: Brouillon\n%PMD:body\nTexte non enregistré\n%PMD:end\n";
  first.roles.source.value = draft;
  await first.roles.source.emit("input");

  const second = createPanelHarness();
  plugin._test.renderPanel(second.container);
  await settlePanel();
  assert.equal(second.roles.source.value, draft);
  assert.equal(second.roles.drafts.hidden, false);

  await second.actions.new.emit("click");
  await settlePanel();
  assert.match(second.roles.source.value, /Document sans titre/);
  assert.equal(plugin._test.draftKeys().length, 2);
  const originalKey = plugin._test.draftKeys().find((key) => key !== second.roles.drafts.value);
  second.roles.drafts.value = "new:1";
  await second.roles.drafts.emit("change");
  await settlePanel();
  assert.equal(second.roles.source.value, draft);
  assert.ok(originalKey);
});

test("une conversion conserve le brouillon ouvert dans le panneau", async () => {
  const harness = createPanelHarness();
  plugin._test.renderPanel(harness.container);
  await settlePanel();
  const draft = "%PMD-0.1\n%PMD:meta\ntitle: À conserver\n%PMD:body\nBrouillon\n%PMD:end\n";
  harness.roles.source.value = draft;
  await harness.roles.source.emit("input");
  env.api.app.currentFile = "Notes/Beta.md";
  env.setEditorContent("# Beta\n\nTexte de Beta.");
  await harness.actions.convert.emit("click");
  await settlePanel();
  assert.equal(env.files.has("Notes/Beta.pmd"), true);
  assert.equal(plugin._test.draftKeys().includes("new:1"), true);
  assert.match(harness.roles.source.value, /Texte de Beta\./);
  harness.roles.drafts.value = "new:1";
  await harness.roles.drafts.emit("change");
  await settlePanel();
  assert.equal(harness.roles.source.value, draft);
});

test("Appliquer le style modifie le brouillon sans enregistrer automatiquement", async () => {
  const minimal = fs.readFileSync(path.join(__dirname, "minimal.pmd"), "utf8");
  const target = "Notes/Test.pmd";
  const harness = await loadPanelFile(target, minimal);
  harness.roles.pages.hidden = false;
  harness.roles["style-file"].files = [localCssFile("compact.css", "@page { size: A5; }\nbody { font-size: 11pt; }")];
  await harness.roles["style-file"].emit("change");
  assert.equal(harness.roles["style-file-name"].textContent, "compact.css");

  await harness.actions["apply-style"].emit("click");
  await settlePanel();
  const revised = harness.roles.source.value;
  assert.equal(plugin._test.parsePmd(revised).valid, true);
  assert.match(revised, /%PMD:style\n@page \{ size: A5; \}\nbody \{ font-size: 11pt; \}\n%PMD:end/);
  assert.equal(env.files.get(target), minimal, "Le fichier disque ne doit pas changer avant Enregistrer");
  assert.equal(harness.roles.pages.hidden, true, "L'ancien aperçu doit être invalidé");
  assert.match(harness.roles.status.textContent, /Fixer la mise en page, puis sur Enregistrer/);
  assert.equal(plugin._test.draftKeys().includes("file:" + target), true);

  await harness.actions.save.emit("click");
  await settlePanel();
  assert.match(env.files.get(target), /@page \{ size: A5; \}/);
  assert.equal(plugin._test.draftKeys().includes("file:" + target), false);
});

test("Appliquer le style refuse une référence asset absente sans modifier le PMD", async () => {
  const minimal = fs.readFileSync(path.join(__dirname, "minimal.pmd"), "utf8");
  const target = "Notes/Test.pmd";
  const harness = await loadPanelFile(target, minimal);
  harness.roles["style-file"].files = [localCssFile(
    "missing-font.css",
    '@font-face { font-family: "Missing"; src: url("asset:missing-font"); }'
  )];

  await harness.actions["apply-style"].emit("click");
  await settlePanel();
  assert.equal(harness.roles.source.value, minimal);
  assert.equal(env.files.get(target), minimal);
  assert.match(harness.roles.status.textContent, /Application du style impossible/);
  assert.match(harness.roles.status.textContent, /missing-font/);
  assert.equal(plugin._test.draftKeys().includes("file:" + target), false);
});

test("la sauvegarde demande confirmation avant d’écraser un changement externe", async () => {
  const minimal = fs.readFileSync(path.join(__dirname, "minimal.pmd"), "utf8");
  const target = "Notes/Test.pmd";
  env.files.set(target, minimal);
  const harness = createPanelHarness();
  plugin._test.renderPanel(harness.container);
  await settlePanel();
  harness.roles.files.value = target;
  await harness.roles.files.emit("change");
  await settlePanel();
  assert.equal(harness.roles.path.value, target);
  const draft = minimal.replace("Hello", "Brouillon");
  harness.roles.source.value = draft;
  await harness.roles.source.emit("input");
  const external = minimal.replace("Hello", "Modification externe");
  env.files.set(target, external);

  await harness.actions.save.emit("click");
  await settlePanel();
  assert.equal(harness.roles.confirm.hidden, false);
  assert.match(harness.roles["confirm-message"].textContent, /modifié ailleurs/);
  assert.equal(env.files.get(target), external);
  await harness.cancel.emit("click");
  await settlePanel();
  assert.equal(env.files.get(target), external);
  assert.equal(harness.roles.source.value, draft);
  assert.equal(plugin._test.draftKeys().includes("file:" + target), true);

  await harness.actions.save.emit("click");
  await settlePanel();
  assert.equal(harness.roles.confirm.hidden, false);
  await harness.accept.emit("click");
  await settlePanel();
  assert.match(env.files.get(target), /Brouillon/);
  assert.equal(harness.roles.confirm.hidden, true);
  assert.equal(plugin._test.draftKeys().includes("file:" + target), false);
});

test("main.js est compatible avec l’évaluation Function utilisée par Noteriv", () => {
  const code = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  const wrapped = '"use strict";\nvar module = { exports: {} };\nvar exports = module.exports;\n' + code + '\nreturn module.exports;';
  const evaluated = new Function(wrapped)();
  assert.equal(typeof evaluated.onLoad, "function");
  assert.equal(typeof evaluated.onUnload, "function");
});

test("le vrai moteur intégré ouvre un PMD converti avec sa mise en page et produit une page SVG", async (t) => {
  if (!plugin._test.hasEmbeddedWasm()) {
    t.skip("Aucun vendor/pmd.wasm intégré ; exécuter build-pmd-wasm.sh pour activer ce test.");
    return;
  }
  if (!plugin._test.hasDefaultLayout()) {
    t.skip("Les cinq polices officielles sont absentes ; exécuter build-pmd-wasm.sh pour activer ce test.");
    return;
  }
  const converted = await plugin._test.markdownToPmd([
    "---",
    "title: Test PMD",
    "lang: fr",
    "---",
    "# Test PMD",
    "",
    "Texte avec **gras**, *italique*, ***les deux***, `code` et des accents : éàç.",
    ""
  ].join("\n"), "Test.md");
  assert.equal(converted.validation.valid, true, JSON.stringify(converted.validation.problems));
  const file = await plugin._test.openOfficial(converted.source);
  assert.equal(file.info.valid, true, JSON.stringify(file.info.problems));
  assert.ok(file.info.pages >= 1);
  assert.match(file.page(0), /<svg[\s>]/);
});

test("le vrai moteur détecte une mise en page obsolète après un changement de style", async (t) => {
  if (!plugin._test.hasEmbeddedWasm()) {
    t.skip("Aucun vendor/pmd.wasm intégré ; exécuter build-pmd-wasm.sh pour activer ce test.");
    return;
  }
  if (!plugin._test.hasDefaultLayout()) {
    t.skip("Les cinq polices officielles sont absentes ; exécuter build-pmd-wasm.sh pour activer ce test.");
    return;
  }
  const converted = await plugin._test.markdownToPmd("# Style\n\nUn paragraphe pour vérifier la pagination.", "Style.md");
  const initial = await plugin._test.openOfficial(converted.source);
  assert.equal(initial.info.valid, true, JSON.stringify(initial.info.problems));
  const recorded = initial.recorded();
  const styleMatch = converted.source.match(/%PMD:style\n([\s\S]*?)\n%PMD:asset /);
  assert.ok(styleMatch, "Section style officielle introuvable");
  const changedCss = styleMatch[1].replace("font-size: 10.5pt", "font-size: 12pt");
  assert.notEqual(changedCss, styleMatch[1]);

  const revised = plugin._test.replacePmdStyle(recorded, changedCss);
  const stale = await plugin._test.openOfficial(revised);
  assert.equal(stale.info.stale, true, JSON.stringify(stale.info.problems));
  const fixed = await plugin._test.openOfficial(stale.recorded());
  assert.equal(fixed.info.valid, true, JSON.stringify(fixed.info.problems));
  assert.equal(fixed.info.stale, false);
});
