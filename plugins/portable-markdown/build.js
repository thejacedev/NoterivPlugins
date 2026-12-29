#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = __dirname;
const template = fs.readFileSync(path.join(root, "src", "main.template.js"), "utf8");
let engine = fs.readFileSync(path.join(root, "vendor", "pmd.js"), "utf8");
const wasmPath = path.join(root, "vendor", "pmd.wasm");
const wasm = fs.existsSync(wasmPath) ? fs.readFileSync(wasmPath) : null;
const wasmBase64 = wasm ? wasm.toString("base64") : "";
const wasmSha256 = wasm ? crypto.createHash("sha256").update(wasm).digest("hex") : "";

const fontDefinitions = [
  { file: "serif-regular.ttf", id: "serif-regular", family: "Noto Serif", weight: 400, slant: "normal" },
  { file: "serif-italic.ttf", id: "serif-italic", family: "Noto Serif", weight: 400, slant: "italic" },
  { file: "serif-bold.ttf", id: "serif-bold", family: "Noto Serif", weight: 700, slant: "normal" },
  { file: "serif-bold-italic.ttf", id: "serif-bold-italic", family: "Noto Serif", weight: 700, slant: "italic" },
  { file: "mono-regular.ttf", id: "mono-regular", family: "Noto Sans Mono", weight: 400, slant: "normal" }
];
const fontDir = path.join(root, "vendor", "fonts");
const fontLicensePath = path.join(fontDir, "OFL.txt");
const fontLicense = fs.existsSync(fontLicensePath) ? fs.readFileSync(fontLicensePath, "utf8") : "";
const pmdWebLicense = fs.readFileSync(path.join(root, "vendor", "LICENSE-pmd-web.txt"), "utf8");
const pmdRsLicense = fs.readFileSync(path.join(root, "vendor", "LICENSE-pmd-rs.txt"), "utf8");
const availableFonts = fontDefinitions.filter((font) => fs.existsSync(path.join(fontDir, font.file)));
const fontsComplete = availableFonts.length === fontDefinitions.length && Boolean(fontLicense);
const defaultFonts = fontsComplete ? availableFonts.map((font) => ({
  id: font.id,
  mediaType: "font/ttf",
  base64: fs.readFileSync(path.join(fontDir, font.file)).toString("base64")
})) : [];
const defaultStyle = fontsComplete ? [
  "/* Fonts: Noto Serif and Noto Sans Mono, subsets for Latin text.",
  "   Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic).",
  "   Licensed under the SIL Open Font License, Version 1.1: https://openfontlicense.org */",
  ...availableFonts.map((font) => `@font-face { font-family: "${font.family}"; src: url(asset:${font.id}); font-weight: ${font.weight}; font-style: ${font.slant}; }`),
  fs.readFileSync(path.join(root, "vendor", "default-style.css"), "utf8").trim()
].join("\n") : null;

engine = engine
  .replace(
    "export function compile(source = new URL('./pmd.wasm', import.meta.url)) {",
    "function compile(source) {\n  if (!source) throw new Error('Module PMD manquant.');"
  )
  .replace("export class PmdFile", "class PmdFile")
  .replace("export async function open(", "async function open(");

if (engine.includes("export ") || engine.includes("import.meta")) {
  throw new Error("Le moteur vendor/pmd.js n'a pas été adapté correctement.");
}

const wrapped = [
  "// Moteur officiel pmd-web. Les textes MIT de pmd-web et pmd-rs sont inclus dans ce fichier.",
  "var PmdEngine = (function() {",
  "  'use strict';",
  engine,
  "  return {",
  "    compile: compile,",
  "    open: open,",
  "    reset: function() { compiled = undefined; }",
  "  };",
  "})();"
].join("\n");

function licenseComment(title, text) {
  return `/*\n${title}\n\n${text.replace(/\*\//g, "* /").trim()}\n*/`;
}

const output = template
  .replace("/*__PMD_ENGINE__*/", () => wrapped)
  .replace("/*__PMD_WEB_LICENSE__*/", () => licenseComment("pmd-web, licence MIT", pmdWebLicense))
  .replace("/*__PMD_RS_LICENSE__*/", () => licenseComment("pmd-rs et pmd.wasm, licence MIT", pmdRsLicense))
  .replace("/*__PMD_WASM_BASE64__*/", () => wasmBase64)
  .replace("/*__PMD_WASM_SHA256__*/", () => wasmSha256)
  .replace("/*__PMD_DEFAULT_STYLE__*/", () => JSON.stringify(defaultStyle))
  .replace("/*__PMD_DEFAULT_FONTS__*/", () => JSON.stringify(defaultFonts))
  .replace("/*__PMD_FONT_LICENSE__*/", () => fontLicense ? `\n/*\n${fontLicense}\n*/` : "");
fs.writeFileSync(path.join(root, "main.js"), output, "utf8");
if (wasm) {
  fs.writeFileSync(path.join(root, "vendor", "pmd.wasm.sha256"), `${wasmSha256}  pmd.wasm\n`, "utf8");
  console.log(`Moteur intégré : ${wasm.length} octets, SHA-256 ${wasmSha256}.`);
} else {
  console.log("Aucun vendor/pmd.wasm : le plugin pourra importer le moteur localement dans ses réglages.");
}
if (fontsComplete) {
  const bytes = availableFonts.reduce((total, font) => total + fs.statSync(path.join(fontDir, font.file)).size, 0);
  console.log(`Style officiel et ${availableFonts.length} polices intégrés (${bytes} octets), licence OFL incluse.`);
} else if (availableFonts.length === fontDefinitions.length && !fontLicense) {
  console.log("Licence OFL manquante : les polices ne sont pas intégrées et les conversions resteront sans mise en page.");
} else {
  console.log(`Polices officielles incomplètes (${availableFonts.length}/${fontDefinitions.length}) : les conversions resteront sans mise en page.`);
}
console.log(`main.js généré (${Buffer.byteLength(output)} octets).`);
