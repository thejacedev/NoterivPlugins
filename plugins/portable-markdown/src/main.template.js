// Portable Markdown (PMD) pour Noteriv
// Panneau autonome : fichiers .pmd, édition, contrôle local, moteur officiel,
// aperçu paginé, export PDF et conversions simples depuis/vers Markdown.
// Desktop uniquement. Aucune dépendance npm, aucun accès hors du coffre et
// aucun téléchargement : le moteur officiel est intégré ou importé une fois.

/*__PMD_ENGINE__*/
/*__PMD_WEB_LICENSE__*/
/*__PMD_RS_LICENSE__*/
/*__PMD_FONT_LICENSE__*/

var EMBEDDED_PMD_WASM_BASE64 = "/*__PMD_WASM_BASE64__*/";
var EMBEDDED_PMD_WASM_SHA256 = "/*__PMD_WASM_SHA256__*/";
var DEFAULT_PMD_STYLE = /*__PMD_DEFAULT_STYLE__*/;
var DEFAULT_PMD_FONTS = /*__PMD_DEFAULT_FONTS__*/;
var api = null;
var config = null;
var cachedWasmBase64 = null;
var cachedWasmBytes = null;
var changeTimer = null;
var panelCleanup = null;
var activePanel = null;
var currentFileHint = null;
var panelDrafts = Object.create(null);
var lastPanelDraftKey = null;
var draftSequence = 0;
var CONFIG_PATH = ".noteriv/plugins/portable-markdown/config.json";
var WASM_CACHE_PATH = ".noteriv/plugins/portable-markdown/pmd-wasm.base64";
var SECTION_NAMES = ["meta", "body", "style", "asset", "layout", "form", "comments", "signature", "end"];
var SECTION_RANK = { meta: 0, body: 1, style: 2, asset: 3, layout: 4, form: 5, comments: 6, signature: 7, end: 8 };
var SINGLE_SECTIONS = { meta: true, body: true, style: true, layout: true, form: true, comments: true, signature: true, end: true };

function defaultConfig() {
  return { defaultLanguage: "fr" };
}

function problem(line, code, message) {
  return { line: line, code: code, message: message };
}

function normalizeRelativePath(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  var input = value.trim().replace(/\\/g, "/");
  if (input.startsWith("/") || /^[a-zA-Z]:\//.test(input)) return null;
  var parts = [];
  var raw = input.split("/");
  for (var i = 0; i < raw.length; i += 1) {
    var part = raw[i];
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.length ? parts.join("/") : null;
}

function dirname(filePath) {
  var at = filePath.lastIndexOf("/");
  return at < 0 ? "" : filePath.slice(0, at);
}

function basename(filePath) {
  var at = filePath.lastIndexOf("/");
  return at < 0 ? filePath : filePath.slice(at + 1);
}

function replaceExtension(filePath, extension) {
  var name = basename(filePath);
  var dot = name.lastIndexOf(".");
  var stem = dot > 0 ? name.slice(0, dot) : name;
  var dir = dirname(filePath);
  return (dir ? dir + "/" : "") + stem + extension;
}

function vaultRelativePath(filePath) {
  if (typeof filePath !== "string") return null;
  var normalized = filePath.trim().replace(/\\/g, "/");
  if (!normalized || /[\r\n]/.test(normalized)) return null;
  var vaultPath = api && api.app && typeof api.app.vaultPath === "string"
    ? api.app.vaultPath.replace(/\\/g, "/").replace(/\/+$/, "")
    : "";
  if (vaultPath && normalized.startsWith(vaultPath + "/")) {
    normalized = normalized.slice(vaultPath.length + 1);
  }
  return normalizeRelativePath(normalized);
}

function rememberCurrentFile(file) {
  var candidate = typeof file === "string"
    ? file
    : file && typeof file.path === "string"
      ? file.path
      : file && typeof file.filePath === "string"
        ? file.filePath
        : null;
  var relative = vaultRelativePath(candidate);
  if (relative) currentFileHint = relative;
}

function currentNotePath(explicitPath) {
  // Le chemin explicitement saisi ne sert que de secours. Sinon, lire la note
  // active au moment de l'action évite d'utiliser le nom d'une note précédente.
  var liveFile = api && api.app ? api.app.currentFile : null;
  if (liveFile && typeof liveFile !== "string") liveFile = liveFile.path || liveFile.filePath || null;
  var candidate = typeof explicitPath === "string" && explicitPath.trim()
    ? explicitPath
    : liveFile || currentFileHint;
  return vaultRelativePath(candidate);
}

async function listPmdFiles() {
  var found = [];
  var visited = 0;
  async function walk(dir) {
    var entries = await api.vault.list(dir || "");
    for (var i = 0; i < entries.length; i += 1) {
      var entry = entries[i];
      visited += 1;
      var rawPath = entry.path || (dir ? dir + "/" + entry.name : entry.name);
      var entryPath = vaultRelativePath(rawPath);
      if (!entryPath) continue;
      var name = entry.name || basename(entryPath);
      var isDirectory = entry.isDir === true || entry.isDirectory === true;
      if (isDirectory) {
        if ([".git", ".noteriv", "node_modules", ".trash"].includes(name)) continue;
        await walk(entryPath);
      } else if (/\.pmd$/i.test(name)) {
        found.push(entryPath);
      }
    }
  }
  await walk("");
  found.sort(function(a, b) { return a.localeCompare(b); });
  return { files: found, visited: visited };
}

async function uniquePath(desired) {
  var normalized = normalizeRelativePath(desired);
  if (!normalized) throw new Error("Chemin de fichier invalide.");
  if (!(await api.vault.exists(normalized))) return normalized;
  var extension = "";
  var name = basename(normalized);
  var dot = name.lastIndexOf(".");
  var stem = normalized;
  if (dot > 0) {
    extension = name.slice(dot);
    stem = normalized.slice(0, normalized.length - extension.length);
  }
  for (var index = 2; index < 10000; index += 1) {
    var candidate = stem + "-" + index + extension;
    if (!(await api.vault.exists(candidate))) return candidate;
  }
  throw new Error("Impossible de trouver un nom de fichier disponible.");
}

function markerName(line) {
  if (line === "%PMD:end") return { name: "end", args: "" };
  var match = line.match(/^%PMD:([a-z]+)(?:\s+(.*))?$/);
  if (!match) return null;
  return { name: match[1], args: match[2] || "" };
}

function validDateValue(value) {
  var match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}:\d{2}))?$/);
  if (!match) return false;
  var year = Number(match[1]);
  var month = Number(match[2]);
  var day = Number(match[3]);
  var date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false;
  if (match[4]) {
    var hour = Number(match[4]);
    var minute = Number(match[5]);
    var second = Number(match[6]);
    if (hour > 23 || minute > 59 || second > 59) return false;
    var zone = match[7];
    if (zone !== "Z") {
      var zoneHour = Number(zone.slice(1, 3));
      var zoneMinute = Number(zone.slice(4, 6));
      if (zoneHour > 23 || zoneMinute > 59) return false;
    }
  }
  return true;
}

function validLanguage(value) {
  return /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{1,8})*$/.test(value);
}

function parseEntries(lines, startLine, kind) {
  var entries = [];
  var problems = [];
  var seen = Object.create(null);
  lines.forEach(function(line, offset) {
    var lineNumber = startLine + offset + 1;
    if (!line) {
      problems.push(problem(lineNumber, "empty-" + kind, "Ligne vide interdite dans la section " + kind + "."));
      return;
    }
    var match = line.match(/^([a-z][a-z0-9-]*):\s*(.*)$/);
    if (!match || !match[2].trim()) {
      problems.push(problem(lineNumber, "bad-" + kind, "Entrée attendue : clé: valeur."));
      return;
    }
    var key = match[1];
    var value = match[2].trim();
    if (seen[key] && (kind === "form" || ["title", "date", "lang", "subject"].includes(key))) {
      problems.push(problem(lineNumber, "duplicate-" + key, "La clé « " + key + " » ne peut apparaître qu'une fois."));
    }
    seen[key] = true;
    if (key === "date" && !validDateValue(value)) {
      problems.push(problem(lineNumber, "bad-date", "Date PMD invalide : " + value));
    }
    if (key === "lang" && !validLanguage(value)) {
      problems.push(problem(lineNumber, "bad-lang", "Balise de langue invalide : " + value));
    }
    entries.push({ key: key, value: value, line: lineNumber });
  });
  return { entries: entries, problems: problems };
}

function parsePmd(source) {
  var problems = [];
  var sections = [];
  var assets = [];
  var meta = [];
  var body = "";
  if (typeof source !== "string") {
    return { valid: false, problems: [problem(1, "not-text", "Le document PMD doit être du texte UTF-8.")], sections: sections, assets: assets, meta: meta, body: body };
  }
  if (source.charCodeAt(0) === 0xfeff) problems.push(problem(1, "bom", "Le BOM UTF-8 est interdit."));
  if (source.includes("\r")) problems.push(problem(1, "cr", "Les retours chariot CR sont interdits ; utilisez uniquement LF."));
  if (!source.endsWith("\n")) problems.push(problem(source.split("\n").length, "final-newline", "Le fichier doit se terminer par une nouvelle ligne LF."));
  var lines = source.replace(/^\uFEFF/, "").split("\n");
  if (lines[0] !== "%PMD-0.1") problems.push(problem(1, "version", "La première ligne doit être %PMD-0.1."));

  lines.forEach(function(line, index) {
    if (!line.startsWith("%PMD:") || index === lines.length - 1) return;
    var parsed = markerName(line);
    if (!parsed || !SECTION_NAMES.includes(parsed.name)) {
      problems.push(problem(index + 1, "bad-marker", "Marqueur de section PMD inconnu ou invalide."));
      return;
    }
    if ((parsed.name !== "asset" && parsed.name !== "signature") && parsed.args) {
      problems.push(problem(index + 1, "marker-args", "Ce marqueur n'accepte pas d'arguments."));
    }
    sections.push({ name: parsed.name, args: parsed.args, line: index, number: index + 1 });
  });

  var counts = Object.create(null);
  var previousRank = -1;
  sections.forEach(function(section, index) {
    counts[section.name] = (counts[section.name] || 0) + 1;
    if (SINGLE_SECTIONS[section.name] && counts[section.name] > 1) {
      problems.push(problem(section.number, "duplicate-section", "Section %PMD:" + section.name + " en double."));
    }
    var rank = SECTION_RANK[section.name];
    if (rank < previousRank) problems.push(problem(section.number, "section-order", "Les sections PMD ne sont pas dans l'ordre prescrit."));
    previousRank = rank;
    var next = sections[index + 1];
    var end = next ? next.line : lines.length - 1;
    section.contentLines = lines.slice(section.line + 1, end);
    section.content = section.contentLines.join("\n");
  });

  ["meta", "body", "end"].forEach(function(required) {
    if (!counts[required]) problems.push(problem(1, "missing-" + required, "Section obligatoire absente : %PMD:" + required + "."));
  });
  if (sections.length && sections[0].name !== "meta") problems.push(problem(sections[0].number, "meta-first", "La section meta doit être la première."));
  if (sections.length > 1 && sections[1].name !== "body") problems.push(problem(sections[1].number, "body-second", "La section body doit suivre directement meta."));
  var lastSection = sections[sections.length - 1];
  if (lastSection && (lastSection.name !== "end" || lastSection.line !== lines.length - 2)) {
    problems.push(problem(lines.length - 1, "bad-end", "%PMD:end doit être la dernière ligne, suivie d'un LF."));
  }

  sections.forEach(function(section) {
    if (section.name === "meta") {
      var parsedMeta = parseEntries(section.contentLines, section.line + 1, "meta");
      meta = parsedMeta.entries;
      problems = problems.concat(parsedMeta.problems);
    } else if (section.name === "form") {
      problems = problems.concat(parseEntries(section.contentLines, section.line + 1, "form").problems);
    } else if (section.name === "body") {
      body = section.content;
    } else if (section.name === "asset") {
      var match = section.args.match(/^([a-z0-9][a-z0-9._-]*)\s+([^\s]+)\s+(utf8|base64)$/);
      if (!match) {
        problems.push(problem(section.number, "bad-asset", "Asset attendu : %PMD:asset <id> <type MIME> <utf8|base64>."));
        return;
      }
      if (!/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(match[2])) {
        problems.push(problem(section.number, "bad-media-type", "Type MIME d'asset invalide."));
      }
      if (assets.some(function(asset) { return asset.id === match[1]; })) {
        problems.push(problem(section.number, "duplicate-asset", "Identifiant d'asset dupliqué : " + match[1]));
      }
      var encoding = match[3];
      var content = section.content;
      if (encoding === "base64") {
        var base64 = content.replace(/\s/g, "");
        if (base64 && (!/^[a-zA-Z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 !== 0)) {
          problems.push(problem(section.number + 1, "bad-base64", "Contenu base64 invalide pour l'asset " + match[1] + "."));
        }
      } else if (content.split("\n").some(function(line) { return line.startsWith("%PMD:"); })) {
        problems.push(problem(section.number + 1, "marker-in-asset", "Une ligne d'asset UTF-8 ne peut commencer par %PMD:."));
      }
      assets.push({ id: match[1], mediaType: match[2], encoding: encoding, content: content, line: section.number });
    }
  });

  return { valid: problems.length === 0, problems: problems, sections: sections, assets: assets, meta: meta, body: body };
}

function stripScalar(value) {
  var text = String(value == null ? "" : value).trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    try { return JSON.parse(text); } catch (_) { return text.slice(1, -1); }
  }
  if (text.length >= 2 && text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
  return text;
}

function parseFlowList(value) {
  var text = String(value == null ? "" : value).trim();
  if (text.length < 2 || !text.startsWith("[") || !text.endsWith("]")) return null;
  var inner = text.slice(1, -1).trim();
  if (!inner) return [];
  var items = [];
  var current = "";
  var quote = null;
  var escaped = false;
  for (var index = 0; index < inner.length; index += 1) {
    var character = inner[index];
    if (quote) {
      current += character;
      if (escaped) escaped = false;
      else if (character === "\\" && quote === '"') escaped = true;
      else if (character === quote) {
        if (quote === "'" && inner[index + 1] === "'") {
          current += inner[index + 1];
          index += 1;
        } else {
          quote = null;
        }
      }
    } else if (character === '"' || character === "'") {
      quote = character;
      current += character;
    } else if (character === ",") {
      items.push(stripScalar(current));
      current = "";
    } else {
      current += character;
    }
  }
  if (quote || escaped) return null;
  items.push(stripScalar(current));
  return items;
}

function splitFrontmatter(markdown) {
  var normalized = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  var lines = normalized.split("\n");
  if (lines[0] !== "---") return { data: {}, body: normalized, warnings: [] };
  var end = -1;
  for (var i = 1; i < lines.length; i += 1) {
    if (lines[i] === "---" || lines[i] === "...") { end = i; break; }
  }
  if (end < 0) return { data: {}, body: normalized, warnings: ["Frontmatter YAML non terminé ; il a été conservé dans le corps."] };
  var data = {};
  var warnings = [];
  var currentKey = null;
  for (var j = 1; j < end; j += 1) {
    var line = lines[j];
    var item = line.match(/^\s*-\s+(.*)$/);
    if (item && currentKey) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = data[currentKey] ? [data[currentKey]] : [];
      data[currentKey].push(stripScalar(item[1]));
      continue;
    }
    var entry = line.match(/^([a-zA-Z][a-zA-Z0-9_-]*):\s*(.*)$/);
    if (entry) {
      currentKey = entry[1];
      var flowList = parseFlowList(entry[2]);
      if (flowList) {
        data[currentKey] = flowList;
      } else {
        if (/^\s*\[/.test(entry[2])) warnings.push("Liste YAML courte invalide ou non prise en charge : " + entry[2]);
        data[currentKey] = entry[2] ? stripScalar(entry[2]) : "";
      }
    } else if (line.trim() && !line.startsWith(" ")) {
      warnings.push("Ligne de frontmatter ignorée : " + line);
    }
  }
  return { data: data, body: lines.slice(end + 1).join("\n"), warnings: warnings };
}

function firstHeading(markdown) {
  var segments = markdownCodeSegments(markdown);
  for (var index = 0; index < segments.length; index += 1) {
    if (segments[index].code) continue;
    var masked = maskInlineCode(segments[index].text);
    var match = masked.text.match(/^#\s+(.+?)\s*#*\s*$/m);
    if (match) return restoreInlineCode(match[1], masked.tokens).replace(/[*_~`]/g, "").trim();
  }
  return "";
}

function metaValue(data, names) {
  for (var i = 0; i < names.length; i += 1) {
    if (data[names[i]] != null && data[names[i]] !== "") return data[names[i]];
  }
  return "";
}

function pushMeta(list, key, value) {
  var values = Array.isArray(value) ? value : [value];
  values.forEach(function(item) {
    var text = String(item == null ? "" : item).replace(/\s*\n\s*/g, " ").trim();
    if (text && /^[a-z][a-z0-9-]*$/.test(key)) list.push({ key: key, value: text });
  });
}

function normalizeTables(markdown) {
  var lines = markdown.split("\n");
  var output = [];
  var index = 0;
  while (index < lines.length) {
    var line = lines[index];
    var next = lines[index + 1] || "";
    var looksRow = line.includes("|") && line.trim();
    var looksDelimiter = next.includes("|") && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(next);
    if (looksRow && looksDelimiter) {
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        var row = lines[index].trim();
        if (!row.startsWith("|")) row = "| " + row;
        if (!row.endsWith("|")) row = row + " |";
        output.push(row);
        index += 1;
      }
      continue;
    }
    output.push(line);
    index += 1;
  }
  return output.join("\n");
}

function escapePmdLines(text) {
  return text.split("\n").map(function(line) {
    return line.startsWith("%PMD:") ? "\\" + line : line;
  }).join("\n");
}

function cleanHtmlForPmd(text) {
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?\s*>/gi, "\\\n")
    .replace(/<\/?[a-zA-Z][^>]*>/g, function(tag) { return "\\" + tag; });
}

function markdownCodeSegments(text) {
  var lines = text.match(/[^\n]*\n|[^\n]+$/g) || [];
  var segments = [];
  var fence = null;
  function append(code, line) {
    var last = segments[segments.length - 1];
    if (!last || last.code !== code) segments.push({ code: code, text: "" });
    segments[segments.length - 1].text += line;
  }
  lines.forEach(function(line) {
    var plain = line.replace(/\n$/, "");
    if (fence) {
      append(true, line);
      var closing = plain.match(/^ {0,3}(`+|~+)[ \t]*$/);
      if (closing && closing[1][0] === fence.character && closing[1].length >= fence.length) fence = null;
      return;
    }
    var opening = plain.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (opening) {
      append(true, line);
      fence = { character: opening[1][0], length: opening[1].length };
    } else if (/^(?: {4}|\t)/.test(plain)) {
      // Les lignes indentées sont laissées intactes par prudence : dans un
      // doute, il vaut mieux conserver du Markdown que modifier du code.
      append(true, line);
    } else {
      append(false, line);
    }
  });
  return segments;
}

function maskInlineCode(text) {
  var tokens = [];
  var output = "";
  var cursor = 0;
  var index = 0;
  while (index < text.length) {
    if (text[index] !== "`") {
      index += 1;
      continue;
    }
    var start = index;
    while (index < text.length && text[index] === "`") index += 1;
    var length = index - start;
    var search = index;
    var closingStart = -1;
    var closingEnd = -1;
    while (search < text.length) {
      var next = text.indexOf("`", search);
      if (next < 0) break;
      var runEnd = next;
      while (runEnd < text.length && text[runEnd] === "`") runEnd += 1;
      if (runEnd - next === length) {
        closingStart = next;
        closingEnd = runEnd;
        break;
      }
      search = runEnd;
    }
    if (closingStart < 0) continue;
    var token = "\uE000" + tokens.length + "\uE001";
    output += text.slice(cursor, start) + token;
    tokens.push(text.slice(start, closingEnd));
    cursor = closingEnd;
    index = closingEnd;
  }
  return { text: output + text.slice(cursor), tokens: tokens };
}

function restoreInlineCode(text, tokens) {
  var output = text;
  tokens.forEach(function(token, index) {
    output = output.split("\uE000" + index + "\uE001").join(token);
  });
  return output;
}

async function transformMarkdownBody(text, currentFile, assets, warnings) {
  var segments = markdownCodeSegments(text);
  var output = "";
  for (var index = 0; index < segments.length; index += 1) {
    var segment = segments[index];
    if (segment.code) {
      output += segment.text;
      continue;
    }
    var masked = maskInlineCode(segment.text);
    var transformed = transformWikiSyntax(masked.text, warnings);
    transformed = await transformImages(transformed, currentFile, assets, warnings);
    transformed = transformLinks(transformed, warnings);
    transformed = cleanHtmlForPmd(transformed);
    transformed = normalizeTables(transformed);
    output += restoreInlineCode(transformed, masked.tokens);
  }
  return output;
}

function engineCompatibilityWarnings(text) {
  var warnings = [];
  var emoji = null;
  var nonLatin = null;
  try {
    emoji = new RegExp("\\p{Extended_Pictographic}", "u");
    nonLatin = new RegExp("[\\p{Script=Greek}\\p{Script=Cyrillic}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Arabic}\\p{Script=Hebrew}\\p{Script=Devanagari}\\p{Script=Bengali}\\p{Script=Tamil}\\p{Script=Thai}]", "u");
  } catch (_) {
    emoji = /[\u231A-\u231B\u23E9-\u23FA\u25FD-\u25FE\u2600-\u27BF\u2B00-\u2BFF]|[\uD800-\uDBFF][\uDC00-\uDFFF]/;
    nonLatin = /[\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u1100-\u11FF\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/;
  }
  if (emoji && emoji.test(text)) {
    warnings.push("Emoji détecté : les polices Noto incorporées sont des sous-ensembles latins. Le moteur peut refuser l’aperçu ou le PDF ; incorporez une police contenant ce caractère.");
  }
  if (/\[\^[^\]\n]+\]/.test(text)) {
    warnings.push("Note de bas de page détectée : cette syntaxe n’est pas convertie par le plugin. Le moteur officiel peut refuser l’aperçu ou le PDF.");
  }
  if (nonLatin && nonLatin.test(text)) {
    warnings.push("Écriture non latine détectée : les polices incorporées peuvent ne pas contenir ces caractères. Le moteur peut refuser l’aperçu ou le PDF.");
  }
  return warnings;
}

function transformWikiSyntax(text, warnings) {
  var output = text.replace(/!\[\[([^\]]+)\]\]/g, function(_, target) {
    warnings.push("Incorporation Noteriv convertie en image simple : " + target);
    var clean = target.split("|")[0];
    return "![" + basename(clean).replace(/\.[^.]+$/, "") + "](" + clean + ")";
  });
  output = output.replace(/\[\[([^\]]+)\]\]/g, function(_, inner) {
    var parts = inner.split("|");
    var label = parts.length > 1 ? parts.slice(1).join("|") : parts[0].split("#")[0];
    warnings.push("Lien wiki converti en texte : " + inner);
    return label;
  });
  return output;
}

async function transformImages(text, currentFile, assets, warnings) {
  var pattern = /!\[([^\]]*)\]\((<[^>]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;
  var matches = Array.from(text.matchAll(pattern));
  var output = text;
  for (var i = 0; i < matches.length; i += 1) {
    var match = matches[i];
    var whole = match[0];
    var alt = match[1];
    var target = match[2].replace(/^<|>$/g, "");
    if (target.startsWith("asset:")) continue;
    var replacement = null;
    if (/^https?:\/\//i.test(target)) {
      replacement = "[" + alt + "](" + target + ")";
      warnings.push("Image distante convertie en lien, comme pmd compile : " + target);
    } else if (/\.(svg)$/i.test(target)) {
      var base = dirname(currentFile || "");
      var relative = normalizeRelativePath((base ? base + "/" : "") + target);
      if (!relative) {
        replacement = alt;
        warnings.push("Chemin d'image refusé : " + target);
      } else {
        var svg = await api.vault.read(relative);
        if (svg == null) {
          replacement = alt;
          warnings.push("Image SVG introuvable : " + relative);
        } else {
          var normalizedSvg = svg.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
          if (normalizedSvg.split("\n").some(function(line) { return line.startsWith("%PMD:"); })) {
            replacement = alt;
            warnings.push("SVG non incorporé car une ligne commence par %PMD: : " + relative);
          } else {
            var id = "image-" + (assets.length + 1) + ".svg";
            assets.push({ id: id, mediaType: "image/svg+xml", encoding: "utf8", content: normalizedSvg.replace(/\n$/, "") });
            replacement = whole.replace(match[2], "asset:" + id);
          }
        }
      }
    } else {
      replacement = alt;
      warnings.push("Image non incorporée (seuls les SVG textuels locaux sont pris en charge) : " + target);
    }
    if (replacement != null) output = output.replace(whole, replacement);
  }
  return output;
}

function transformLinks(text, warnings) {
  return text.replace(/(\!?\[[^\]]*\])\((<[^>]+>|[^)\s]+)([^)]*)\)/g, function(whole, label, rawTarget, suffix) {
    if (label.startsWith("!")) return whole;
    var target = rawTarget.replace(/^<|>$/g, "");
    if (/^(https?:|mailto:|#|asset:)/i.test(target)) return whole;
    warnings.push("Lien local converti en texte : " + target);
    return label.replace(/^\[|\]$/g, "");
  });
}

async function markdownToPmd(markdown, currentFile) {
  var warnings = [];
  var parsed = splitFrontmatter(markdown);
  warnings = warnings.concat(parsed.warnings);
  var data = parsed.data;
  var meta = [];
  var title = metaValue(data, ["title"]);
  if (Array.isArray(title)) title = title[0];
  if (!title) title = firstHeading(parsed.body);
  if (!title && currentFile) title = basename(currentFile).replace(/\.[^.]+$/, "");
  pushMeta(meta, "title", title || "Document sans titre");
  pushMeta(meta, "author", metaValue(data, ["author", "authors"]));
  var date = metaValue(data, ["date"]);
  if (Array.isArray(date)) date = date[0];
  if (date && validDateValue(String(date))) {
    pushMeta(meta, "date", date);
  } else if (date) {
    warnings.push("Date ignorée (« " + date + " ») : utilisez AAAA-MM-JJ ou une date ISO avec fuseau, par exemple 2026-12-26T10:30:00+01:00.");
  }
  var language = metaValue(data, ["lang", "language"]);
  if (Array.isArray(language)) language = language[0];
  if (language && !validLanguage(String(language))) {
    warnings.push("Langue ignorée (« " + language + " ») : balise BCP 47 invalide.");
    language = "";
  }
  pushMeta(meta, "lang", language || (config ? config.defaultLanguage : ""));
  pushMeta(meta, "subject", metaValue(data, ["subject", "description"]));
  pushMeta(meta, "keyword", metaValue(data, ["keyword", "keywords", "tags"]));

  var handled = { title: true, author: true, authors: true, date: true, lang: true, language: true, subject: true, description: true, keyword: true, keywords: true, tags: true };
  Object.keys(data).forEach(function(key) {
    var pmdKey = key.toLowerCase().replace(/_/g, "-");
    if (handled[pmdKey] || !/^[a-z][a-z0-9-]*$/.test(pmdKey)) return;
    if (Array.isArray(data[key]) && !["author", "keyword"].includes(pmdKey)) {
      warnings.push("Liste de frontmatter ignorée pour la clé " + key);
      return;
    }
    pushMeta(meta, pmdKey, data[key]);
  });

  var assets = [];
  var body = await transformMarkdownBody(parsed.body, currentFile || "", assets, warnings);
  body = escapePmdLines(body).replace(/^\n+/, "").replace(/\n+$/, "");
  warnings = warnings.concat(engineCompatibilityWarnings(body));

  if (!hasDefaultLayout()) warnings.push("Style et polices officielles absents : le conteneur est valide, mais la pagination nécessitera d'ajouter une mise en page avec les polices incorporées.");
  var source = assemblePmd(meta, body, assets);
  var validation = parsePmd(source);
  return { source: source, warnings: warnings, validation: validation };
}

function hasDefaultLayout() {
  return Boolean(DEFAULT_PMD_STYLE && DEFAULT_PMD_FONTS.length);
}

function wrappedBase64(base64) {
  return (base64.match(/.{1,76}/g) || []).join("\n");
}

function assemblePmd(meta, body, assets, includeDefaultLayout) {
  var output = ["%PMD-0.1", "%PMD:meta"];
  meta.forEach(function(entry) { output.push(entry.key + ": " + entry.value); });
  output.push("%PMD:body");
  if (body) output.push(body);
  if (includeDefaultLayout !== false && hasDefaultLayout()) {
    output.push("%PMD:style", DEFAULT_PMD_STYLE);
    DEFAULT_PMD_FONTS.forEach(function(font) {
      output.push("%PMD:asset " + font.id + " " + font.mediaType + " base64");
      output.push(wrappedBase64(font.base64));
    });
  }
  assets.forEach(function(asset) {
    output.push("%PMD:asset " + asset.id + " " + asset.mediaType + " " + asset.encoding);
    if (asset.content) output.push(asset.content);
  });
  output.push("%PMD:end", "");
  return output.join("\n");
}

function normalizeStyleCss(css) {
  if (typeof css !== "string") throw new Error("Le fichier CSS doit contenir du texte UTF-8.");
  var normalized = css.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (normalized.includes("\0")) throw new Error("Le fichier CSS contient un caractère nul.");
  if (normalized.split("\n").some(function(line) { return line.startsWith("%PMD:"); })) {
    throw new Error("Le CSS ne peut pas contenir de marqueur %PMD: en début de ligne.");
  }
  normalized = normalized.replace(/^\n+/, "").replace(/\n+$/, "");
  if (!normalized.trim()) throw new Error("Le fichier CSS est vide.");
  return normalized;
}

function replacePmdStyle(source, css) {
  if (typeof source !== "string" || !source.trim()) {
    throw new Error("Ouvrez d'abord un document PMD dans le panneau.");
  }
  var normalizedCss = normalizeStyleCss(css);
  var lines = source.replace(/\r\n?/g, "\n").split("\n");
  var styleLines = [];
  lines.forEach(function(line, index) {
    if (line === "%PMD:style") styleLines.push(index);
  });
  if (styleLines.length > 1) throw new Error("Le document contient plusieurs sections %PMD:style.");

  if (styleLines.length === 1) {
    var start = styleLines[0];
    var end = start + 1;
    while (end < lines.length && !lines[end].startsWith("%PMD:")) end += 1;
    lines.splice(start + 1, end - start - 1, normalizedCss);
  } else {
    var insertAt = -1;
    for (var index = 1; index < lines.length; index += 1) {
      if (!lines[index].startsWith("%PMD:")) continue;
      var marker = markerName(lines[index]);
      if (marker && SECTION_RANK[marker.name] > SECTION_RANK.style) {
        insertAt = index;
        break;
      }
    }
    if (insertAt < 0) throw new Error("Section %PMD:end introuvable : le document PMD est incomplet.");
    lines.splice(insertAt, 0, "%PMD:style", normalizedCss);
  }

  var revised = lines.join("\n");
  return revised.endsWith("\n") ? revised : revised + "\n";
}

async function readStyleFile(file) {
  if (!file) throw new Error("Choisissez d'abord un fichier .css.");
  if (!/\.css$/i.test(file.name || "")) throw new Error("Le fichier choisi doit porter l'extension .css.");
  if (typeof file.arrayBuffer !== "function") throw new Error("Lecture du fichier CSS impossible dans cette version de Noteriv.");
  var buffer = await file.arrayBuffer();
  if (buffer.byteLength > 2 * 1024 * 1024) throw new Error("Le fichier CSS est trop volumineux (maximum 2 Mo).");
  var css;
  try {
    css = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch (_) {
    throw new Error("Le fichier CSS doit être encodé en UTF-8.");
  }
  return normalizeStyleCss(css);
}

function yamlQuote(value) {
  return JSON.stringify(String(value));
}

async function pmdToMarkdown(source, currentFile) {
  var parsed = parsePmd(source);
  if (!parsed.valid) return { source: "", warnings: [], validation: parsed };
  var warnings = [];
  var meta = parsed.meta;
  var lines = ["---"];
  var custom = Object.create(null);
  var authors = meta.filter(function(entry) { return entry.key === "author"; }).map(function(entry) { return entry.value; });
  var keywords = meta.filter(function(entry) { return entry.key === "keyword"; }).map(function(entry) { return entry.value; });
  meta.forEach(function(entry) {
    if (["author", "keyword"].includes(entry.key)) return;
    if (["title", "date", "lang", "subject"].includes(entry.key)) lines.push(entry.key + ": " + yamlQuote(entry.value));
    else custom[entry.key] = entry.value;
  });
  if (authors.length === 1) lines.push("author: " + yamlQuote(authors[0]));
  if (authors.length > 1) {
    lines.push("authors:");
    authors.forEach(function(author) { lines.push("- " + yamlQuote(author)); });
  }
  if (keywords.length) {
    lines.push("keywords:");
    keywords.forEach(function(keyword) { lines.push("- " + yamlQuote(keyword)); });
  }
  Object.keys(custom).forEach(function(key) { lines.push(key + ": " + yamlQuote(custom[key])); });
  lines.push("---", "");

  var assets = parsed.assets;
  var assetDir = "";
  var body = parsed.body.replace(/!\[([^\]]*)\]\(asset:([a-z0-9][a-z0-9._-]*)\)/g, function(whole, alt, id) {
    var asset = assets.find(function(item) { return item.id === id; });
    if (!asset) { warnings.push("Asset introuvable : " + id); return alt; }
    if (asset.encoding === "utf8" && asset.mediaType === "image/svg+xml") {
      if (!assetDir) assetDir = replaceExtension(currentFile || "document.pmd", "") + "-assets";
      var relative = normalizeRelativePath(assetDir + "/" + id);
      if (!relative) { warnings.push("Nom d'asset refusé : " + id); return alt; }
      var link = basename(assetDir) + "/" + id;
      return "![" + alt + "](" + link + ")";
    }
    warnings.push("Asset binaire non extrait dans le Markdown : " + id);
    return alt;
  });

  var writes = [];
  if (assetDir) {
    assets.forEach(function(asset) {
      if (asset.encoding !== "utf8" || asset.mediaType !== "image/svg+xml") return;
      var relative = normalizeRelativePath(assetDir + "/" + asset.id);
      if (relative) writes.push({ path: relative, link: basename(assetDir) + "/" + asset.id, content: asset.content.replace(/\n$/, "") + "\n" });
    });
  }
  body = body.split("\n").map(function(line) { return line.replace(/^\\(%PMD:)/, "$1"); }).join("\n");
  return { source: lines.join("\n") + body.replace(/^\n+/, "") + "\n", warnings: warnings, validation: parsed, assetWrites: writes };
}

async function loadConfig() {
  var loaded = defaultConfig();
  try {
    var raw = await api.vault.read(CONFIG_PATH);
    if (raw) {
      var saved = JSON.parse(raw);
      if (typeof saved.defaultLanguage === "string") loaded.defaultLanguage = saved.defaultLanguage;
    }
  } catch (_) {}
  return loaded;
}

async function saveConfig() {
  var ok = await api.vault.write(CONFIG_PATH, JSON.stringify(config, null, 2) + "\n");
  if (!ok) throw new Error("Impossible d'enregistrer la configuration PMD.");
}

function base64ToBytes(base64) {
  var binary = atob(base64.replace(/\s/g, ""));
  var bytes = new Uint8Array(binary.length);
  for (var index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToBase64(bytes) {
  var binary = "";
  var chunk = 32768;
  for (var index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, Math.min(index + chunk, bytes.length)));
  }
  return btoa(binary);
}

function assertWasm(bytes) {
  if (!bytes || bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error("Le fichier sélectionné n'est pas un module WebAssembly valide.");
  }
  return bytes;
}

async function getWasmBytes() {
  if (cachedWasmBytes) return cachedWasmBytes;
  // Un import explicite permet de remplacer le moteur intégré, par exemple
  // pour installer une version plus récente sans reconstruire main.js.
  if (cachedWasmBase64 == null) {
    var cached = await api.vault.read(WASM_CACHE_PATH);
    cachedWasmBase64 = cached ? cached.replace(/\s/g, "") : "";
  }
  if (cachedWasmBase64) {
    cachedWasmBytes = assertWasm(base64ToBytes(cachedWasmBase64));
    return cachedWasmBytes;
  }
  if (EMBEDDED_PMD_WASM_BASE64) {
    cachedWasmBytes = assertWasm(base64ToBytes(EMBEDDED_PMD_WASM_BASE64));
    return cachedWasmBytes;
  }
  throw new Error("Aucun moteur intégré ou importé. Importez le fichier officiel pmd.wasm dans les réglages Portable Markdown.");
}

async function importWasm(bytes) {
  var valid = assertWasm(new Uint8Array(bytes));
  PmdEngine.reset();
  await PmdEngine.compile(valid);
  var encoded = bytesToBase64(valid);
  var ok = await api.vault.write(WASM_CACHE_PATH, encoded + "\n");
  if (!ok) throw new Error("Impossible d'enregistrer le moteur dans le coffre.");
  cachedWasmBase64 = encoded;
  cachedWasmBytes = valid;
  return valid.length;
}

async function restoreEmbeddedWasm() {
  if (!EMBEDDED_PMD_WASM_BASE64) {
    throw new Error("Ce build ne contient pas de moteur intégré. Conservez le moteur importé ou reconstruisez main.js avec vendor/pmd.wasm.");
  }
  var embedded = assertWasm(base64ToBytes(EMBEDDED_PMD_WASM_BASE64));
  var previous = null;
  try { previous = await getWasmBytes(); } catch (_) {}
  PmdEngine.reset();
  try {
    await PmdEngine.compile(embedded);
  } catch (error) {
    PmdEngine.reset();
    if (previous) await PmdEngine.compile(previous);
    throw error;
  }
  if (await api.vault.exists(WASM_CACHE_PATH)) {
    var deleted = await api.vault.delete(WASM_CACHE_PATH);
    if (deleted === false) {
      PmdEngine.reset();
      if (previous) await PmdEngine.compile(previous);
      throw new Error("Impossible de supprimer le moteur importé du coffre.");
    }
  }
  cachedWasmBase64 = "";
  cachedWasmBytes = embedded;
  return embedded.length;
}

async function openOfficial(source) {
  var bytes = await getWasmBytes();
  var module = await PmdEngine.compile(bytes);
  return PmdEngine.open(source, module);
}

function engineError(error) {
  var detail = error && error.message ? error.message : String(error);
  return "Moteur officiel indisponible. Importez pmd.wasm dans les réglages PMD si aucun moteur n'est intégré. Détail : " + detail;
}

function formatWarnings(warnings) {
  if (!warnings || !warnings.length) return "";
  var shown = warnings.slice(0, 8);
  return "\nAvertissement(s) :\n- " + shown.join("\n- ") + (warnings.length > 8 ? "\n- … et " + (warnings.length - 8) + " autre(s)." : "");
}

function actionError(action, error) {
  var labels = {
    refresh: "Actualisation impossible",
    convert: "Conversion PMD impossible",
    "apply-style": "Application du style impossible",
    save: "Enregistrement impossible",
    preview: "Aperçu impossible",
    record: "Enregistrement de la mise en page impossible",
    recalculate: "Recalcul impossible",
    pdf: "Export PDF impossible",
    extract: "Extraction Markdown impossible"
  };
  var detail = error && error.message ? error.message : String(error);
  return (labels[action] || "Action impossible") + " : " + detail;
}

function showNotice(message, duration) {
  if (api) api.ui.showNotice(message, duration || 5000);
}

function formatProblems(problems) {
  if (!problems || !problems.length) return "Aucun problème détecté.";
  return problems.slice(0, 12).map(function(item) {
    return "Ligne " + (item.line || "?") + " [" + (item.code || "erreur") + "] " + item.message;
  }).join("\n") + (problems.length > 12 ? "\n… et " + (problems.length - 12) + " autre(s)." : "");
}

async function convertCurrentToPmd(explicitPath, reporter) {
  if (!api) return null;
  function report(message, kind) {
    if (typeof reporter === "function") reporter(message, kind);
    showNotice(message, kind === "error" ? 9000 : kind === "warning" ? 12000 : 7000);
  }
  var currentFile = currentNotePath(explicitPath);
  var content = api.editor.getContent();
  if (!currentFile || content == null) {
    report("Note ou chemin introuvable. Ouvrez une note Markdown et, si nécessaire, indiquez son chemin dans le panneau, par exemple Notes/Ma-note.md.", "error");
    return null;
  }
  if (content.startsWith("%PMD-")) {
    report("Le document actif est déjà un fichier PMD.", "error");
    return null;
  }
  try {
    var converted = await markdownToPmd(content, currentFile);
    if (!converted.validation.valid) {
      report("Conversion produite invalide :\n" + formatProblems(converted.validation.problems), "error");
      return null;
    }
    var target = await uniquePath(replaceExtension(currentFile, ".pmd"));
    var ok = await api.vault.write(target, converted.source);
    if (!ok) throw new Error("Écriture refusée par Noteriv.");
    if (converted.warnings.length) console.warn("PMD conversion:", converted.warnings);
    var panelError = null;
    if (activePanel) {
      try {
        await activePanel.refresh();
        if (activePanel.load) await activePanel.load(target);
      } catch (error) {
        panelError = error;
      }
    }
    var warningDetails = formatWarnings(converted.warnings);
    if (panelError) {
      report("Fichier créé : " + target + ", mais son affichage a échoué : " + panelError.message + warningDetails, "error");
    } else {
      report("Fichier créé et ouvert : " + target + warningDetails, converted.warnings.length ? "warning" : "ok");
    }
    return target;
  } catch (error) {
    report("Conversion PMD impossible : " + error.message, "error");
    return null;
  }
}

async function validateCurrent() {
  if (!api) return;
  var content = api.editor.getContent();
  if ((content == null || !content.startsWith("%PMD-")) && activePanel) content = activePanel.getSource();
  if (content == null || !content.startsWith("%PMD-")) {
    showNotice("Ouvrez un document PMD dans le panneau Portable Markdown.");
    return;
  }
  var local = parsePmd(content);
  if (!local.valid) {
    showNotice("Structure PMD invalide :\n" + formatProblems(local.problems), 8000);
    return;
  }
  try {
    var file = await openOfficial(content);
    showNotice(file.info.valid ? "PMD valide selon le moteur officiel (" + file.info.pages + " page(s))." : "PMD invalide :\n" + formatProblems(file.info.problems), 8000);
  } catch (error) {
    showNotice("Structure locale valide, mais " + engineError(error), 9000);
  }
}

async function extractPanelMarkdown() {
  if (!activePanel) {
    showNotice("Ouvrez d'abord le panneau Portable Markdown et chargez un document.");
    return;
  }
  try {
    await activePanel.extractMarkdown();
  } catch (error) {
    showNotice(actionError("extract", error), 9000);
  }
}

function insertTemplate() {
  if (!api) return null;
  var currentPath = currentNotePath();
  if (!currentPath || !/\.pmd$/i.test(currentPath)) {
    showNotice("Ouvrez un fichier .pmd avant d’insérer un modèle. Aucun texte n’a été ajouté à la note Markdown.", 8000);
    return null;
  }
  var title = basename(currentPath).replace(/\.[^.]+$/, "");
  // Ne pas injecter les cinq polices dans l'éditeur : le modèle reste léger.
  // La mise en page officielle pourra être ajoutée lors d'un build complet.
  var template = assemblePmd([
    { key: "title", value: title },
    { key: "lang", value: config.defaultLanguage || "fr" }
  ], "# " + title + "\n\nVotre texte.", [], false);
  api.editor.insertAtCursor(template);
  showNotice("Modèle PMD inséré sans les polices incorporées.");
  return template;
}

function pluginStyles() {
  return [
    '.nr-pmd{display:flex;flex-direction:column;gap:6px;padding:10px;color:var(--text-primary);background:transparent;font-family:var(--text-font,var(--font-sans,"Inter",system-ui,sans-serif));font-size:13px;line-height:1.45}',
    '.nr-pmd *{box-sizing:border-box}.nr-pmd button,.nr-pmd select{max-width:100%;font-family:inherit}',
    '.nr-pmd .row{display:flex;flex-wrap:wrap;gap:6px}',
    '.nr-pmd .nr-pmd-section{padding:0 7px 7px;border:1px solid color-mix(in srgb,var(--text-primary) 10%,transparent);border-radius:6px;background:transparent}',
    '.nr-pmd .nr-pmd-section>summary{padding:6px 0;color:var(--text-primary);font-size:12px;font-weight:600;line-height:1.4;cursor:pointer;user-select:none}',
    '.nr-pmd .nr-pmd-section>summary:focus-visible{outline:1px solid var(--accent);outline-offset:2px}',
    '.nr-pmd .nr-pmd-section[open]>summary{margin-bottom:6px}',
    '.nr-pmd .section-body{display:flex;flex-direction:column;gap:6px}',
    '.nr-pmd .file-name{overflow-wrap:anywhere}',
    '.nr-pmd .st-test-btn{padding:5px 10px;border:1px solid color-mix(in srgb,var(--text-primary) 12%,transparent);border-radius:6px;background:transparent;color:var(--text-secondary);font-size:12px;font-weight:400;line-height:1.4;cursor:pointer;transition:background .12s ease,border-color .12s ease,color .12s ease}',
    '.nr-pmd .st-test-btn:hover:not(:disabled){border-color:color-mix(in srgb,var(--text-primary) 22%,transparent);background:color-mix(in srgb,var(--text-primary) 6%,transparent);color:var(--text-primary)}',
    '.nr-pmd .st-test-btn:focus-visible{outline:1px solid var(--accent);outline-offset:2px}',
    '.nr-pmd .st-test-btn:disabled{opacity:.45;cursor:wait}',
    '.nr-pmd .st-select,.nr-pmd .st-text-input{width:100%;max-width:100%;border:1px solid color-mix(in srgb,var(--text-primary) 12%,transparent);border-radius:6px;background-color:transparent;color:var(--text-secondary);font-size:12px}',
    '.nr-pmd .st-select{padding:5px 28px 5px 10px}',
    '.nr-pmd .st-text-input{padding:5px 8px;font-family:var(--font-mono,var(--editor-font,"JetBrains Mono",monospace))}',
    '.nr-pmd .st-select:hover,.nr-pmd .st-text-input:hover{border-color:color-mix(in srgb,var(--text-primary) 22%,transparent);color:var(--text-primary)}',
    '.nr-pmd .st-select:focus,.nr-pmd .st-text-input:focus{border-color:color-mix(in srgb,var(--accent) 55%,transparent);color:var(--text-primary);outline:none}',
    '.nr-pmd textarea.st-text-input{min-height:180px;resize:vertical;padding:8px;font-size:12px;line-height:1.55;tab-size:2}',
    '.nr-pmd .status{white-space:pre-wrap;overflow-wrap:anywhere;padding:7px 8px;border:1px solid var(--border);border-radius:6px;background:transparent;color:var(--text-secondary);font-size:12px}',
    '.nr-pmd .status:empty{display:none}',
    '.nr-pmd .error{color:var(--red,#f38ba8)}.nr-pmd .ok{color:var(--green,#a6e3a1)}',
    '.nr-pmd .pages{max-height:360px;overflow:auto;display:flex;flex-direction:column;align-items:center;gap:10px;padding:8px 0;background:transparent}',
    '.nr-pmd .pages[hidden]{display:none}',
    '.nr-pmd .page{max-width:100%;height:auto;background:white;box-shadow:0 1px 4px color-mix(in srgb,var(--text-primary) 18%,transparent)}',
    '.nr-pmd .label{text-align:center;color:var(--text-muted);font-size:11px}',
    '.nr-pmd .help{color:var(--text-muted);font-size:11px;line-height:1.45}',
    '.nr-pmd .section-label{display:flex;flex-direction:column;gap:5px;color:var(--text-secondary);font-size:12px}',
    '.nr-pmd code{font-family:var(--font-mono,var(--editor-font,"JetBrains Mono",monospace));font-size:.92em}',
    '.nr-pmd-settings{max-width:640px;gap:12px}',
    '.nr-pmd-settings h2{color:var(--text-primary);font-size:14px;font-weight:600;line-height:1.4}',
    '.nr-pmd-settings p{color:var(--text-secondary);font-size:12px;line-height:1.55}',
    '.nr-pmd-settings .engine-status{padding:8px;border:1px solid var(--border);border-radius:6px;background:transparent;color:var(--text-secondary);font-size:12px;overflow-wrap:anywhere}',
    '.nr-pmd input[type="file"]{width:100%;padding:6px 0;border:0;background:transparent;color:var(--text-secondary);font-family:inherit;font-size:12px}'
  ].join("");
}

function staticPanelHtml() {
  return [
    '<div class="nr-pmd">',
    '<style>', pluginStyles(), '</style>',
    '<details class="nr-pmd-section" open>',
    '<summary>Conversion Markdown</summary>',
    '<div class="section-body">',
    '<div class="help">Convertit la note Markdown active, puis ouvre le PMD créé dans ce panneau.</div>',
    '<div class="row"><button type="button" class="st-test-btn" data-action="convert">Convertir la note ouverte</button></div>',
    '<input type="text" class="st-text-input" data-role="convert-path" aria-label="Chemin de secours de la note Markdown" placeholder="Chemin de secours : Notes/Ma-note.md">',
    '</div>',
    '</details>',
    '<details class="nr-pmd-section" open>',
    '<summary>Document PMD</summary>',
    '<div class="section-body">',
    '<div class="help">Fichiers .pmd du coffre. Aperçu et PDF utilisent le moteur officiel configuré.</div>',
    '<select class="st-select" data-role="drafts" aria-label="Brouillons non enregistrés" hidden></select>',
    '<select class="st-select" data-role="files" aria-label="Fichiers PMD"></select>',
    '<div class="row"><button type="button" class="st-test-btn" data-action="refresh">Actualiser</button><button type="button" class="st-test-btn" data-action="new">Nouveau</button></div>',
    '<input type="text" class="st-text-input" data-role="path" aria-label="Chemin du fichier PMD" placeholder="dossier/document.pmd">',
    '</div>',
    '</details>',
    '<details class="nr-pmd-section">',
    '<summary>Style CSS du document</summary>',
    '<div class="section-body">',
    '<label class="section-label">Fichier CSS<input type="file" data-role="style-file" accept=".css,text/css"></label>',
    '<div data-role="style-file-name" class="help file-name">Aucun fichier CSS choisi.</div>',
    '<div class="row"><button type="button" class="st-test-btn" data-action="apply-style">Appliquer le style</button></div>',
    '<div class="help">Remplace uniquement %PMD:style dans le document courant, sans enregistrer. Cliquez ensuite sur Fixer la mise en page, puis sur Enregistrer. Les références asset: doivent correspondre à des assets présents.</div>',
    '</div>',
    '</details>',
    '<details class="nr-pmd-section">',
    '<summary>Source PMD</summary>',
    '<div class="section-body"><textarea class="st-text-input" data-role="source" aria-label="Source PMD" spellcheck="false"></textarea></div>',
    '</details>',
    '<details class="nr-pmd-section">',
    '<summary>Enregistrement et mise en page</summary>',
    '<div class="section-body">',
    '<div class="row"><button type="button" class="st-test-btn" data-action="save">Enregistrer</button><button type="button" class="st-test-btn" data-action="validate">Valider</button></div>',
    '<div class="row"><button type="button" class="st-test-btn" data-action="record">Fixer la mise en page</button><button type="button" class="st-test-btn" data-action="recalculate">Recalculer</button></div>',
    '</div>',
    '</details>',
    '<details class="nr-pmd-section">',
    '<summary>Aperçu et export</summary>',
    '<div class="section-body">',
    '<div class="row"><button type="button" class="st-test-btn" data-action="preview">Aperçu</button><button type="button" class="st-test-btn" data-action="pdf">Exporter PDF</button><button type="button" class="st-test-btn" data-action="extract">Extraire en .md</button></div>',
    '</div>',
    '</details>',
    '<div data-role="status" class="status" role="status">Prêt.</div>',
    '<div data-role="confirm" class="status error" role="alert" hidden>',
    '<div data-role="confirm-message"></div>',
    '<div class="row"><button type="button" class="st-test-btn" data-confirm="accept">Confirmer</button><button type="button" class="st-test-btn" data-confirm="cancel">Annuler</button></div>',
    '</div>',
    '<div data-role="pages" class="pages" hidden></div>',
    '</div>'
  ].join("");
}

function makePanel(container) {
  container.innerHTML = staticPanelHtml();
  var root = container.querySelector(".nr-pmd");
  var elements = {
    files: root.querySelector('[data-role="files"]'),
    drafts: root.querySelector('[data-role="drafts"]'),
    convertPath: root.querySelector('[data-role="convert-path"]'),
    path: root.querySelector('[data-role="path"]'),
    styleFile: root.querySelector('[data-role="style-file"]'),
    styleFileName: root.querySelector('[data-role="style-file-name"]'),
    source: root.querySelector('[data-role="source"]'),
    status: root.querySelector('[data-role="status"]'),
    confirm: root.querySelector('[data-role="confirm"]'),
    confirmMessage: root.querySelector('[data-role="confirm-message"]'),
    pages: root.querySelector('[data-role="pages"]')
  };
  var state = {
    path: "",
    source: "",
    loadedSource: null,
    dirty: false,
    file: null,
    urls: [],
    busy: false,
    token: 0,
    draftKey: "new:" + (++draftSequence),
    confirmResolve: null
  };
  // Le champ de secours reste vide : currentNotePath lira api.app.currentFile
  // au moment du clic, sauf si l'utilisateur a explicitement saisi un chemin.
  elements.convertPath.value = "";

  function say(message, kind) {
    elements.status.textContent = message;
    elements.status.className = "status" + (kind ? " " + kind : "");
  }

  function clearPages() {
    state.urls.forEach(function(url) { URL.revokeObjectURL(url); });
    state.urls = [];
    elements.pages.replaceChildren();
    elements.pages.hidden = true;
    state.file = null;
  }

  function setBusy(value) {
    state.busy = value;
    root.querySelectorAll("button").forEach(function(button) {
      // Une confirmation doit rester cliquable pendant l'action qui l'attend.
      button.disabled = value && !button.hasAttribute("data-confirm");
    });
    if (elements.styleFile) elements.styleFile.disabled = value;
  }

  function draftSnapshot() {
    return {
      draftKey: state.draftKey,
      path: state.path,
      pathInput: elements.path.value,
      source: elements.source.value,
      loadedSource: state.loadedSource,
      dirty: true
    };
  }

  function refreshDrafts() {
    var keys = Object.keys(panelDrafts);
    elements.drafts.replaceChildren();
    elements.drafts.hidden = keys.length === 0;
    if (!keys.length) return;
    var placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Restaurer un brouillon non enregistré…";
    elements.drafts.append(placeholder);
    keys.sort().forEach(function(key) {
      var draft = panelDrafts[key];
      var option = document.createElement("option");
      option.value = key;
      option.textContent = (draft.pathInput || draft.path || "Document sans titre") + " (brouillon)";
      elements.drafts.append(option);
    });
    if (state.dirty && panelDrafts[state.draftKey]) elements.drafts.value = state.draftKey;
  }

  function preserveDraft() {
    if (!state.dirty) return;
    panelDrafts[state.draftKey] = draftSnapshot();
    lastPanelDraftKey = state.draftKey;
    refreshDrafts();
  }

  function applyDraft(draft) {
    state.draftKey = draft.draftKey;
    state.path = draft.path || "";
    state.source = draft.source || "";
    state.loadedSource = typeof draft.loadedSource === "string" ? draft.loadedSource : null;
    state.dirty = true;
    elements.path.value = draft.pathInput || state.path;
    elements.source.value = state.source;
    elements.files.value = state.path;
    clearPages();
    lastPanelDraftKey = state.draftKey;
    refreshDrafts();
  }

  function resolveConfirmation(value) {
    var resolve = state.confirmResolve;
    state.confirmResolve = null;
    elements.confirm.hidden = true;
    elements.confirmMessage.textContent = "";
    if (resolve) resolve(value);
  }

  function askConfirmation(message, acceptLabel) {
    if (state.confirmResolve) resolveConfirmation(false);
    return new Promise(function(resolve) {
      state.confirmResolve = resolve;
      elements.confirmMessage.textContent = message;
      elements.confirm.hidden = false;
      var accept = root.querySelector('[data-confirm="accept"]');
      var cancel = root.querySelector('[data-confirm="cancel"]');
      accept.textContent = acceptLabel;
      accept.disabled = false;
      cancel.disabled = false;
      cancel.focus();
    });
  }

  async function refresh() {
    var result = await listPmdFiles();
    var found = result.files;
    elements.files.replaceChildren();
    var placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = found.length ? "Choisir un fichier PMD…" : "Aucun fichier .pmd trouvé";
    elements.files.append(placeholder);
    found.forEach(function(path) {
      var option = document.createElement("option");
      option.value = path;
      option.textContent = path;
      elements.files.append(option);
    });
    if (state.path && found.includes(state.path)) elements.files.value = state.path;
    say(found.length + " fichier(s) PMD trouvé(s), " + result.visited + " entrée(s) parcourue(s).");
  }

  async function load(path) {
    if (!path) return;
    preserveDraft();
    var key = "file:" + path;
    var savedDraft = panelDrafts[key];
    var content = await api.vault.read(path);
    if (content == null) {
      say("Fichier introuvable : " + path, "error");
      return;
    }
    if (savedDraft) {
      applyDraft(savedDraft);
      say("Brouillon restauré pour " + path + ". Le fichier sur disque n'a pas été écrasé.");
      return;
    }
    state.path = path;
    state.source = content;
    state.loadedSource = content;
    state.dirty = false;
    state.draftKey = key;
    elements.path.value = path;
    elements.source.value = content;
    elements.files.value = path;
    clearPages();
    lastPanelDraftKey = null;
    refreshDrafts();
    var local = parsePmd(content);
    say(local.valid ? "Structure locale valide. Modifications non enregistrées : non." : "Structure locale invalide :\n" + formatProblems(local.problems), local.valid ? "ok" : "error");
  }

  async function restoreDraft(key) {
    var draft = panelDrafts[key];
    if (!draft) return;
    preserveDraft();
    applyDraft(draft);
    say("Brouillon restauré : " + (draft.pathInput || draft.path || "document sans titre") + ". Pensez à l'enregistrer.");
  }

  function newDocument() {
    preserveDraft();
    var base = "Sans-titre";
    var title = "Document sans titre";
    state.path = "";
    state.loadedSource = null;
    state.source = assemblePmd([
      { key: "title", value: title },
      { key: "lang", value: config.defaultLanguage || "fr" }
    ], "# " + title + "\n\nVotre texte.", []);
    state.dirty = true;
    state.draftKey = "new:" + (++draftSequence);
    elements.files.value = "";
    elements.path.value = base + ".pmd";
    elements.source.value = state.source;
    clearPages();
    preserveDraft();
    say("Nouveau document. Le brouillon précédent est conservé dans la liste des brouillons.");
    elements.path.focus();
  }

  async function applyStyle() {
    if (!elements.source.value.trim()) throw new Error("Ouvrez d'abord un document PMD dans le panneau.");
    var file = elements.styleFile && elements.styleFile.files ? elements.styleFile.files[0] : null;
    var css = await readStyleFile(file);
    var revised = replacePmdStyle(elements.source.value, css);
    var local = parsePmd(revised);
    if (!local.valid) throw new Error("Le PMD résultant est invalide :\n" + formatProblems(local.problems));

    var missing = [];
    var assetPattern = /url\(\s*(['"]?)asset:([a-z0-9][a-z0-9._-]*)\1\s*\)/gi;
    var match;
    while ((match = assetPattern.exec(css)) !== null) {
      var id = match[2];
      var present = local.assets.some(function(asset) { return asset.id === id; });
      if (!present && !missing.includes(id)) missing.push(id);
    }
    if (missing.length) {
      throw new Error("Asset(s) référencé(s) absent(s) du PMD : " + missing.join(", ") + ". Ajoutez-les avant d'appliquer ce style.");
    }

    elements.source.value = revised;
    elements.styleFileName.textContent = file.name;
    state.source = revised;
    state.dirty = true;
    state.token += 1;
    clearPages();
    preserveDraft();
    say("Style appliqué : " + file.name + ". Cliquez sur Fixer la mise en page, puis sur Enregistrer.", "ok");
    return revised;
  }

  async function save() {
    var desired = normalizeRelativePath(elements.path.value);
    if (!desired || !/\.pmd$/i.test(desired)) {
      say("Le chemin doit être relatif au coffre et se terminer par .pmd.", "error");
      return null;
    }
    var target = desired;
    if (!state.path || target !== state.path) target = await uniquePath(desired);
    var content = elements.source.value.replace(/\r\n?/g, "\n");
    content = content.endsWith("\n") ? content : content + "\n";

    if (state.path && target === state.path) {
      // Comparer à la version chargée ou enregistrée, pas au brouillon modifié.
      var disk = await api.vault.read(target);
      if (disk == null) {
        var recreate = await askConfirmation("Le fichier " + target + " n’existe plus sur le disque. Le recréer avec le contenu du panneau ?", "Recréer le fichier");
        if (!recreate) {
          preserveDraft();
          say("Enregistrement annulé. Le brouillon est conservé.");
          return null;
        }
      } else if (disk !== state.loadedSource) {
        var overwrite = await askConfirmation("Le fichier " + target + " a été modifié ailleurs depuis son chargement. Écraser cette version avec le contenu du panneau ?", "Écraser la version sur disque");
        if (!overwrite) {
          preserveDraft();
          say("Enregistrement annulé pour éviter d’écraser les changements externes. Le brouillon est conservé.", "error");
          return null;
        }
      }
    }

    var ok = await api.vault.write(target, content);
    if (!ok) throw new Error("Écriture refusée par Noteriv pour " + target + ".");
    var previousKey = state.draftKey;
    delete panelDrafts[previousKey];
    state.path = target;
    state.source = content;
    state.loadedSource = content;
    state.dirty = false;
    state.draftKey = "file:" + target;
    if (lastPanelDraftKey === previousKey) lastPanelDraftKey = null;
    elements.path.value = target;
    elements.source.value = state.source;
    await refresh();
    elements.files.value = target;
    refreshDrafts();
    say("Enregistré : " + target, "ok");
    return target;
  }

  async function officialOpen() {
    var source = elements.source.value.replace(/\r\n?/g, "\n");
    var file = await openOfficial(source);
    state.file = file;
    return file;
  }

  async function validate() {
    var local = parsePmd(elements.source.value);
    if (!local.valid) {
      clearPages();
      say("Structure locale invalide :\n" + formatProblems(local.problems), "error");
      return null;
    }
    try {
      var file = await officialOpen();
      if (!file.info.valid) {
        clearPages();
        say("Moteur officiel : PMD invalide.\n" + formatProblems(file.info.problems), "error");
        return file;
      }
      say("PMD valide selon le moteur officiel : " + file.info.pages + " page(s), " + (file.info.title || "sans titre") + "." + (file.info.stale ? " Mise en page enregistrée obsolète." : ""), file.info.stale ? "" : "ok");
      return file;
    } catch (error) {
      say("Structure locale valide. " + engineError(error), "error");
      return null;
    }
  }

  async function preview() {
    clearPages();
    var file = await validate();
    if (!file || !file.info.valid) return;
    var token = ++state.token;
    elements.pages.hidden = false;
    for (var index = 0; index < file.info.pages; index += 1) {
      if (token !== state.token) return;
      var label = document.createElement("div");
      label.className = "label";
      label.textContent = "Page " + (file.info.labels[index] || index + 1);
      var image = document.createElement("img");
      image.className = "page";
      image.alt = "Page " + (index + 1) + " du document PMD";
      var blob = new Blob([file.page(index)], { type: "image/svg+xml" });
      var url = URL.createObjectURL(blob);
      state.urls.push(url);
      image.src = url;
      elements.pages.append(label, image);
    }
  }

  async function rewriteWith(method) {
    var file = await officialOpen();
    if (!file.info.valid) {
      say("Correction impossible : le PMD est invalide.\n" + formatProblems(file.info.problems), "error");
      return;
    }
    var revised = method === "record" ? file.recorded() : file.recalculate();
    elements.source.value = revised;
    state.source = revised;
    state.dirty = true;
    preserveDraft();
    clearPages();
    say(method === "record" ? "Mise en page recalculée. Enregistrez le fichier pour conserver la section layout." : "Formules recalculées. Enregistrez le fichier pour conserver les valeurs.", "ok");
  }

  async function downloadPdf() {
    var file = await officialOpen();
    if (!file.info.valid) {
      say("PDF impossible : le PMD est invalide.\n" + formatProblems(file.info.problems), "error");
      return;
    }
    if (file.info.stale) {
      say("PDF refusé par le moteur : enregistrez d'abord une mise en page à jour.", "error");
      return;
    }
    var bytes = file.pdf();
    var blob = new Blob([bytes], { type: "application/pdf" });
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = basename(state.path || elements.path.value || "document.pmd").replace(/\.pmd$/i, "") + ".pdf";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
    say("Export PDF demandé.", "ok");
  }

  async function extractMarkdown() {
    var converted = await pmdToMarkdown(elements.source.value, state.path || elements.path.value || "document.pmd");
    if (!converted.validation.valid) {
      say("Extraction impossible :\n" + formatProblems(converted.validation.problems), "error");
      return;
    }
    var origin = state.path || elements.path.value || "document.pmd";
    var target = await uniquePath(replaceExtension(origin, ".md"));
    var markdownSource = converted.source;
    var assetTargets = [];
    for (var i = 0; i < converted.assetWrites.length; i += 1) {
      var asset = converted.assetWrites[i];
      var assetTarget = await uniquePath(asset.path);
      if (assetTarget !== asset.path) {
        var newLink = basename(dirname(assetTarget)) + "/" + basename(assetTarget);
        markdownSource = markdownSource.split("](" + asset.link + ")").join("](" + newLink + ")");
      }
      assetTargets.push({ path: assetTarget, content: asset.content });
    }
    var ok = await api.vault.write(target, markdownSource);
    if (!ok) throw new Error("Écriture du Markdown refusée pour " + target + ".");
    for (var j = 0; j < assetTargets.length; j += 1) {
      var written = await api.vault.write(assetTargets[j].path, assetTargets[j].content);
      if (!written) throw new Error("Écriture refusée pour l'asset " + assetTargets[j].path + ".");
    }
    say("Markdown créé : " + target + (converted.warnings.length ? "\n" + converted.warnings.join("\n") : ""), converted.warnings.length ? "" : "ok");
  }

  async function run(action) {
    if (state.busy) return;
    setBusy(true);
    try {
      if (action === "refresh") await refresh();
      else if (action === "convert") await convertCurrentToPmd(elements.convertPath.value, say);
      else if (action === "new") newDocument();
      else if (action === "apply-style") await applyStyle();
      else if (action === "save") await save();
      else if (action === "validate") await validate();
      else if (action === "preview") await preview();
      else if (action === "record") await rewriteWith("record");
      else if (action === "recalculate") await rewriteWith("recalculate");
      else if (action === "pdf") await downloadPdf();
      else if (action === "extract") await extractMarkdown();
    } catch (error) {
      say(actionError(action, error), "error");
    } finally {
      setBusy(false);
    }
  }

  root.querySelectorAll("[data-action]").forEach(function(button) {
    button.addEventListener("click", function() { run(button.dataset.action); });
  });
  root.querySelector('[data-confirm="accept"]').addEventListener("click", function() { resolveConfirmation(true); });
  root.querySelector('[data-confirm="cancel"]').addEventListener("click", function() { resolveConfirmation(false); });
  elements.files.addEventListener("change", function() { if (elements.files.value) runLoad(elements.files.value); });
  elements.drafts.addEventListener("change", function() { if (elements.drafts.value) restoreDraft(elements.drafts.value).catch(function(error) { say(error.message, "error"); }); });
  if (elements.styleFile) {
    elements.styleFile.addEventListener("change", function() {
      var file = elements.styleFile.files && elements.styleFile.files[0];
      elements.styleFileName.textContent = file ? file.name : "Aucun fichier CSS choisi.";
    });
  }
  elements.source.addEventListener("input", function() {
    state.dirty = true;
    state.source = elements.source.value;
    preserveDraft();
    clearPages();
    clearTimeout(changeTimer);
    changeTimer = setTimeout(function() {
      var local = parsePmd(elements.source.value);
      say(local.valid ? "Structure locale valide. Brouillon conservé ; pense à enregistrer." : formatProblems(local.problems), local.valid ? "" : "error");
    }, 350);
  });
  elements.path.addEventListener("input", function() {
    state.dirty = true;
    preserveDraft();
  });

  async function runLoad(path) {
    if (state.busy) return;
    setBusy(true);
    try {
      await load(path);
    } catch (error) {
      say("Chargement impossible : " + error.message, "error");
    } finally {
      setBusy(false);
    }
  }

  if (lastPanelDraftKey && panelDrafts[lastPanelDraftKey]) {
    applyDraft(panelDrafts[lastPanelDraftKey]);
    say("Brouillon non enregistré restauré. Utilisez la liste des brouillons pour en ouvrir un autre.");
  } else {
    refreshDrafts();
  }
  refresh().catch(function(error) { say("Actualisation impossible : " + error.message, "error"); });

  var controller = {
    refresh: refresh,
    load: load,
    applyStyle: applyStyle,
    extractMarkdown: extractMarkdown,
    getSource: function() { return elements.source.value; },
    getDirty: function() { return state.dirty; },
    cleanup: function() {
      state.token += 1;
      clearTimeout(changeTimer);
      preserveDraft();
      if (!state.dirty && lastPanelDraftKey === state.draftKey) lastPanelDraftKey = null;
      resolveConfirmation(false);
      clearPages();
      container.innerHTML = "";
      if (activePanel === controller) activePanel = null;
    }
  };
  activePanel = controller;
  return controller;
}
function renderPanel(container) {
  if (panelCleanup) panelCleanup();
  var controller = makePanel(container);
  panelCleanup = controller.cleanup;
  return controller.cleanup;
}

function staticSettingsHtml() {
  return [
    '<div class="nr-pmd nr-pmd-settings">',
    '<style>', pluginStyles(), '</style>',
    '<h2>Portable Markdown</h2>',
    '<p>Le contrôle structurel et les conversions fonctionnent localement. La validation complète, la pagination fidèle et le PDF utilisent le moteur officiel <code>pmd.wasm</code>, sans accès réseau.</p>',
    '<p data-role="engine-status" class="engine-status"></p>',
    '<label class="section-label">Importer le moteur officiel <code>pmd.wasm</code><input class="st-text-input" data-role="engine-file" type="file" accept=".wasm,application/wasm"></label>',
    '<p class="help">Si le moteur n’est pas déjà intégré au plugin, téléchargez <code>pmd.wasm</code> depuis <code>https://portablemarkdown.com/pmd.wasm</code>, puis importez-le ici. Il sera conservé en Base64 dans le coffre et restera disponible hors ligne après un redémarrage. Un moteur importé reste prioritaire jusqu’à ce que vous restauriez le moteur intégré.</p>',
    '<label class="section-label">Langue par défaut pour les nouvelles conversions<input class="st-text-input" data-role="language" type="text" maxlength="20"></label>',
    '<div class="row"><button type="button" class="st-test-btn" data-action="save">Enregistrer les réglages</button><button type="button" class="st-test-btn" data-action="test">Tester le moteur</button><button type="button" class="st-test-btn" data-action="restore">Réutiliser le moteur intégré</button></div>',
    '<div data-role="status" class="status" role="status"></div>',
    '</div>'
  ].join("");
}

function renderSettings(container) {
  container.innerHTML = staticSettingsHtml();
  var engineFile = container.querySelector('[data-role="engine-file"]');
  var engineStatus = container.querySelector('[data-role="engine-status"]');
  var language = container.querySelector('[data-role="language"]');
  var status = container.querySelector('[data-role="status"]');
  engineStatus.textContent = EMBEDDED_PMD_WASM_BASE64
    ? "Moteur officiel intégré au plugin." + (EMBEDDED_PMD_WASM_SHA256 ? " SHA-256 : " + EMBEDDED_PMD_WASM_SHA256 : "")
    : "Moteur non intégré : importez pmd.wasm ci-dessous, ou utilisez un moteur déjà importé.";
  language.value = config.defaultLanguage;
  engineFile.addEventListener("change", async function() {
    var file = engineFile.files && engineFile.files[0];
    if (!file) return;
    status.textContent = "Import et compilation du moteur…";
    try {
      var bytes = await file.arrayBuffer();
      var size = await importWasm(bytes);
      status.textContent = "Moteur importé (" + size + " octets). Il est maintenant utilisable hors ligne.";
      engineStatus.textContent = "Moteur officiel importé et conservé dans le coffre.";
    } catch (error) { status.textContent = engineError(error); }
  });
  container.querySelector('[data-action="save"]').addEventListener("click", async function() {
    try {
      if (language.value && !validLanguage(language.value)) throw new Error("Balise de langue invalide.");
      config.defaultLanguage = language.value;
      await saveConfig();
      status.textContent = "Réglages enregistrés.";
    } catch (error) { status.textContent = error.message; }
  });
  container.querySelector('[data-action="test"]').addEventListener("click", async function() {
    status.textContent = "Compilation du moteur local…";
    try {
      var bytes = await getWasmBytes();
      await PmdEngine.compile(bytes);
      status.textContent = "Moteur officiel local compilé avec succès (" + bytes.length + " octets). Aucun réseau utilisé.";
    } catch (error) { status.textContent = engineError(error); }
  });
  var restore = container.querySelector('[data-action="restore"]');
  restore.disabled = !EMBEDDED_PMD_WASM_BASE64;
  restore.addEventListener("click", async function() {
    status.textContent = "Restauration du moteur intégré…";
    try {
      var size = await restoreEmbeddedWasm();
      status.textContent = "Moteur intégré restauré (" + size + " octets). Le moteur importé a été retiré du coffre.";
      engineStatus.textContent = "Moteur officiel intégré au plugin, sans remplacement importé.";
    } catch (error) { status.textContent = error.message; }
  });
  return function() { container.innerHTML = ""; };
}

module.exports = {
  onLoad: async function(pluginApi) {
    api = pluginApi;
    currentFileHint = null;
    rememberCurrentFile(api.app.currentFile);
    api.events.on("file-open", rememberCurrentFile);
    api.events.on("file-save", rememberCurrentFile);
    config = await loadConfig();
    api.ui.addCommand({ id: "convert-current", name: "PMD: Convertir la note courante en .pmd", icon: "⎙", callback: function() { return convertCurrentToPmd(); } });
    api.ui.addCommand({ id: "validate-current", name: "PMD: Valider le document courant", icon: "checkmark", callback: validateCurrent });
    api.ui.addCommand({ id: "insert-template", name: "PMD: Insérer un modèle de document", icon: "add", callback: insertTemplate });
    api.ui.addCommand({ id: "extract-panel", name: "PMD: Extraire le document du panneau en Markdown", icon: "download", callback: extractPanelMarkdown });
    // Noteriv dessine les icônes courtes comme du texte ; un nom comme "printer" serait remplacé par un glyphe générique.
    api.ui.addSidebarPanel({ id: "pmd-panel", title: "Portable Markdown", icon: "⎙", render: renderPanel });
    api.ui.addSettingsTab({ id: "pmd-settings", name: "Portable Markdown", render: renderSettings });
  },

  onUnload: function() {
    clearTimeout(changeTimer);
    if (panelCleanup) panelCleanup();
    panelCleanup = null;
    activePanel = null;
    currentFileHint = null;
    if (api) {
      api.events.off("file-open", rememberCurrentFile);
      api.events.off("file-save", rememberCurrentFile);
      api.ui.removeSidebarPanel("pmd-panel");
      api.ui.removeSettingsTab("pmd-settings");
      api.ui.removeCommand("convert-current");
      api.ui.removeCommand("validate-current");
      api.ui.removeCommand("insert-template");
      api.ui.removeCommand("extract-panel");
    }
    api = null;
    config = null;
    cachedWasmBase64 = null;
    cachedWasmBytes = null;
    PmdEngine.reset();
  },

  _test: {
    parsePmd: parsePmd,
    markdownToPmd: markdownToPmd,
    pmdToMarkdown: pmdToMarkdown,
    splitFrontmatter: splitFrontmatter,
    parseFlowList: parseFlowList,
    engineCompatibilityWarnings: engineCompatibilityWarnings,
    listPmdFiles: listPmdFiles,
    normalizeTables: normalizeTables,
    normalizeRelativePath: normalizeRelativePath,
    replaceExtension: replaceExtension,
    validDateValue: validDateValue,
    validLanguage: validLanguage,
    base64ToBytes: base64ToBytes,
    bytesToBase64: bytesToBase64,
    assertWasm: assertWasm,
    getWasmBytes: getWasmBytes,
    importWasm: importWasm,
    restoreEmbeddedWasm: restoreEmbeddedWasm,
    openOfficial: openOfficial,
    assemblePmd: assemblePmd,
    normalizeStyleCss: normalizeStyleCss,
    replacePmdStyle: replacePmdStyle,
    readStyleFile: readStyleFile,
    hasDefaultLayout: hasDefaultLayout,
    staticPanelHtml: staticPanelHtml,
    staticSettingsHtml: staticSettingsHtml,
    convertCurrentToPmd: convertCurrentToPmd,
    insertTemplate: insertTemplate,
    actionError: actionError,
    formatWarnings: formatWarnings,
    currentNotePath: currentNotePath,
    rememberCurrentFile: rememberCurrentFile,
    vaultRelativePath: vaultRelativePath,
    renderPanel: renderPanel,
    resetDrafts: function() {
      panelDrafts = Object.create(null);
      lastPanelDraftKey = null;
      draftSequence = 0;
    },
    draftKeys: function() { return Object.keys(panelDrafts); },
    hasEmbeddedWasm: function() { return Boolean(EMBEDDED_PMD_WASM_BASE64); }
  }
};
