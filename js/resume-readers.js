// Resume readers for every common file type, plus a reading check shown after upload.
// Word (.docx/.docm/.dotx) and PDF readers live in docx-export.js and resume-formats.js;
// this file adds old Word (.doc), OpenDocument (.odt), Rich Text (.rtf), plain text,
// web pages (.html), Apple Pages (its built-in preview), and scanned PDFs or photos
// (read with on-device text recognition). Nothing is uploaded to a server to be read.

const RESUME_FILE_TYPES = [".docx", ".docm", ".dotx", ".pdf", ".doc", ".odt", ".ott", ".rtf", ".txt", ".md", ".text", ".html", ".htm", ".pages", ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"];
window.RESUME_FILE_ACCEPT = RESUME_FILE_TYPES.join(",");
window.RESUME_FILE_RE = /\.(docx|docm|dotx|pdf|doc|odt|ott|rtf|txt|md|text|html?|pages|png|jpe?g|webp|bmp|gif)$/i;

// ---------------------------------------------------------------------------
// Old Word (.doc): a compound file holding the text in a piece table.
// ---------------------------------------------------------------------------
function readCompoundFile(buf) {
  let v = new DataView(buf),
    u8 = new Uint8Array(buf);
  if (buf.byteLength < 512 || v.getUint32(0, true) !== 0xe011cfd0 || v.getUint32(4, true) !== 0xe11ab1a1) return null;
  let ss = 1 << v.getUint16(0x1e, true),
    mss = 1 << v.getUint16(0x20, true),
    cutoff = v.getUint32(0x38, true),
    nSectors = Math.floor((buf.byteLength - ss) / ss),
    sector = (n) => ss + n * ss,
    fatSectors = [];
  for (let i = 0; i < 109; i++) {
    let s = v.getUint32(0x4c + i * 4, true);
    if (s < 0xfffffffa) fatSectors.push(s);
  }
  for (let d = v.getUint32(0x44, true), guard = 0; d < 0xfffffffa && d < nSectors && guard < 1000; guard++) {
    let per = ss / 4 - 1;
    for (let i = 0; i < per; i++) {
      let s = v.getUint32(sector(d) + i * 4, true);
      if (s < 0xfffffffa) fatSectors.push(s);
    }
    d = v.getUint32(sector(d) + per * 4, true);
  }
  let fat = [];
  for (let s of fatSectors) {
    if (s >= nSectors) continue;
    for (let i = 0; i < ss / 4; i++) fat.push(v.getUint32(sector(s) + i * 4, true));
  }
  let chain = (start, table) => {
    let out = [];
    for (let s = start; s < 0xfffffffa && s < table.length && out.length < 1e6; s = table[s]) {
      if (out.includes(s)) break;
      out.push(s);
    }
    return out;
  };
  let readChain = (start) => {
    let secs = chain(start, fat).filter((s) => s < nSectors),
      out = new Uint8Array(secs.length * ss);
    secs.forEach((s, i) => out.set(u8.subarray(sector(s), sector(s) + ss), i * ss));
    return out;
  };
  let dir = readChain(v.getUint32(0x30, true)),
    dv = new DataView(dir.buffer),
    entries = [];
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    let nameLen = dv.getUint16(off + 0x40, true),
      type = dir[off + 0x42];
    if (!type) continue;
    let name = "";
    for (let i = 0; i + 2 < nameLen && i < 64; i += 2) name += String.fromCharCode(dv.getUint16(off + i, true));
    entries.push({ name, type, start: dv.getUint32(off + 0x74, true), size: dv.getUint32(off + 0x78, true) });
  }
  let root = entries.find((e) => e.type === 5),
    ministream = root ? readChain(root.start) : new Uint8Array(),
    minifat = [];
  {
    let mf = readChain(v.getUint32(0x3c, true)),
      mv = new DataView(mf.buffer);
    for (let i = 0; i + 4 <= mf.length; i += 4) minifat.push(mv.getUint32(i, true));
  }
  return {
    stream(name) {
      let e = entries.find((x) => x.type === 2 && x.name === name);
      if (!e) return null;
      if (e.size < cutoff) {
        let secs = chain(e.start, minifat),
          out = new Uint8Array(secs.length * mss);
        secs.forEach((s, i) => out.set(ministream.subarray(s * mss, s * mss + mss), i * mss));
        return out.subarray(0, e.size);
      }
      return readChain(e.start).subarray(0, e.size);
    },
  };
}
const CP1252 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
function cp1252(b) {
  return b >= 0x80 && b < 0xa0 ? CP1252[b - 0x80] : String.fromCharCode(b);
}
async function readOldWordText(file) {
  let buf = await file.arrayBuffer(),
    cf = readCompoundFile(buf);
  if (!cf) throw new Error("This .doc file couldn’t be opened. In Word, use File › Save As › Word Document (.docx), then upload that.");
  let wd = cf.stream("WordDocument");
  if (!wd || wd.length < 0x1aa) throw new Error("This .doc file has no readable text. Save it as .docx and upload that.");
  let v = new DataView(wd.buffer, wd.byteOffset, wd.byteLength),
    flags = v.getUint16(0x0a, true);
  if (flags & 0x0100) throw new Error("This .doc file is password-protected. Remove the password in Word, then upload it again.");
  let table = cf.stream(flags & 0x0200 ? "1Table" : "0Table"),
    ccpText = v.getUint32(0x4c, true),
    ccp = [0x4c, 0x50, 0x54, 0x58, 0x5c, 0x60, 0x64, 0x68].map((o) => v.getUint32(o, true)),
    ccpAll = ccp.reduce((a, b) => a + b, 0) + 1,
    fcClx = v.getUint32(0x1a2, true),
    lcbClx = v.getUint32(0x1a6, true);
  if (!table || !lcbClx || fcClx + lcbClx > table.length) throw new Error("This .doc file uses an older layout that can’t be read here. Save it as .docx and upload that.");
  let tv = new DataView(table.buffer, table.byteOffset, table.byteLength),
    i = fcClx,
    end = fcClx + lcbClx;
  while (i < end && table[i] === 0x01) i += 3 + tv.getUint16(i + 1, true);
  if (table[i] !== 0x02) throw new Error("The text of this .doc file couldn’t be found. Save it as .docx and upload that.");
  let lcb = tv.getUint32(i + 1, true),
    plc = i + 5,
    n = Math.floor((lcb - 4) / 12),
    text = "";
  for (let k = 0; k < n && text.length < ccpAll; k++) {
    let cpStart = tv.getUint32(plc + k * 4, true),
      cpEnd = tv.getUint32(plc + (k + 1) * 4, true),
      pcd = plc + (n + 1) * 4 + k * 8,
      fc = tv.getUint32(pcd + 2, true),
      compressed = !!(fc & 0x40000000),
      len = Math.max(0, cpEnd - cpStart);
    fc &= 0x3fffffff;
    if (compressed) {
      let off = fc / 2;
      for (let j = 0; j < len && off + j < wd.length; j++) text += cp1252(wd[off + j]);
    } else for (let j = 0; j < len && fc + j * 2 + 1 < wd.length; j++) text += String.fromCharCode(v.getUint16(fc + j * 2, true));
  }
  // Stories in order: main text, footnotes, headers, (unused), comments, endnotes, text boxes.
  let at = 0,
    story = ccp.map((len) => text.slice(at, (at += len))),
    clean = (t) => {
      // Field codes: keep only each field's shown result.
      for (let guard = 0; /\x13[^\x13\x15]*?(\x14|\x15)/.test(t) && guard < 500; guard++)
        t = t.replace(/\x13[^\x13\x14\x15]*\x14([^\x13\x15]*)\x15|\x13[^\x13\x14\x15]*\x15/, "$1");
      return t
        .replace(/\x07\x07/g, "\n")
        .replace(/\x07/g, "\t")
        .replace(/[\r\x0b\x0c]/g, "\n")
        .replace(/\x1e/g, "-")
        .replace(/[\x00-\x08\x0e-\x1f]/g, "")
        .replace(/\u00a0/g, " ");
    },
    main = clean(story[0]),
    boxes = clean(story[6] || "").replace(/\n{2,}/g, "\n").trim(),
    header = clean(story[2] || "")
      .split("\n")
      .filter((l) => l.trim() && !/^\s*(page\s*)?\d+(\s*(of|\/)\s*\d+)?\s*$/i.test(l));
  let out = main.replace(/\s+$/, "");
  if (boxes) out += "\n" + boxes;
  if (!CONTACT_RE.test(main.split("\n").slice(0, 15).join("\n")) && header.some((l) => CONTACT_RE.test(l))) out = [...new Set(header)].join("\n") + "\n\n" + out;
  return out;
}
// Text boxes float beside the text (often a sidebar): read each as a block just before the
// next section heading after where it's anchored, instead of in the middle of a section.
function placeTextBoxes(lines, isBox) {
  let isHeading = (t) => (typeof jobloomSectionKey === "function" ? !!jobloomSectionKey(t) : t.trim().length < 40 && t.trim() === t.trim().toUpperCase() && /[A-Z]/.test(t)),
    out = [],
    waiting = [];
  lines.forEach((line, i) => {
    if (isBox(i)) return void waiting.push(line);
    if (waiting.length && line.trim() && isHeading(line)) out.push(...waiting.splice(0));
    out.push(line);
  });
  return out.concat(waiting);
}

// ---------------------------------------------------------------------------
// OpenDocument (.odt / .ott), as saved by LibreOffice, Google Docs and others.
// ---------------------------------------------------------------------------
const ODT_TEXT = "urn:oasis:names:tc:opendocument:xmlns:text:1.0";
const ODT_DRAW = "urn:oasis:names:tc:opendocument:xmlns:drawing:1.0";
const ODT_OFFICE = "urn:oasis:names:tc:opendocument:xmlns:office:1.0";
async function readOdtText(file) {
  let zip = await (await loadJSZip()).loadAsync(file),
    xml = await zip.file("content.xml")?.async("text");
  if (!xml) throw new Error("This OpenDocument file has no readable text.");
  let doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("This OpenDocument file couldn’t be read.");
  let body = doc.getElementsByTagNameNS(ODT_OFFICE, "text")[0] || doc.documentElement,
    own = (p) => {
      let out = "";
      (function walk(n) {
        for (let c of n.childNodes) {
          if (c.nodeType === 3) out += c.nodeValue;
          else if (c.nodeType !== 1) continue;
          else if (c.namespaceURI === ODT_TEXT && c.localName === "s") out += " ".repeat(Number(c.getAttributeNS(ODT_TEXT, "c")) || 1);
          else if (c.namespaceURI === ODT_TEXT && c.localName === "tab") out += "\t";
          else if (c.namespaceURI === ODT_TEXT && c.localName === "line-break") out += "\n";
          else if (c.namespaceURI === ODT_DRAW) continue; // frames and shapes: read as their own paragraphs
          else if (c.namespaceURI === ODT_OFFICE && c.localName === "annotation") continue;
          else if (c.namespaceURI === ODT_TEXT && /^(note|tracked-changes|deletion)$/.test(c.localName)) continue;
          else walk(c);
        }
      })(p);
      return out;
    },
    lines = [],
    boxLine = new Set();
  for (let el of body.getElementsByTagName("*")) {
    if (el.namespaceURI !== ODT_TEXT || (el.localName !== "p" && el.localName !== "h")) continue;
    let skip = false;
    for (let a = el.parentNode; a && a !== body; a = a.parentNode)
      if (a.namespaceURI === ODT_TEXT && /^(tracked-changes|note)$/.test(a.localName)) skip = true;
    if (skip) continue;
    let t = own(el),
      item = el.parentNode?.namespaceURI === ODT_TEXT && el.parentNode.localName === "list-item" && el.parentNode.firstElementChild === el;
    for (let a = el.parentNode; a && a !== body; a = a.parentNode) if (a.namespaceURI === ODT_DRAW) boxLine.add(lines.length);
    lines.push(item && t.trim() && !/^\s*[•●▪◦*-]/.test(t) ? "• " + t : t);
  }
  lines = placeTextBoxes(lines, (i) => boxLine.has(i));
  // Contact details kept in the page header (styles.xml), when the body has none.
  let text = lines.join("\n");
  if (!CONTACT_RE.test(lines.slice(0, 15).join("\n"))) {
    let sx = await zip.file("styles.xml")?.async("text"),
      sd = sx && new DOMParser().parseFromString(sx, "application/xml"),
      head = [];
    for (let h of sd ? [...sd.getElementsByTagName("*")].filter((e) => /^(header|footer)$/.test(e.localName)) : [])
      for (let el of h.getElementsByTagNameNS(ODT_TEXT, "p")) head.push(own(el));
    head = [...new Set(head.filter((l) => l.trim() && !/^\s*(page\s*)?\d+(\s*(of|\/)\s*\d+)?\s*$/i.test(l)))];
    if (head.some((l) => CONTACT_RE.test(l))) text = head.join("\n") + "\n\n" + text;
  }
  return text;
}

// ---------------------------------------------------------------------------
// Rich Text (.rtf)
// ---------------------------------------------------------------------------
function rtfToText(rtf) {
  if (!/^\s*\{\\rtf/.test(rtf)) throw new Error("This doesn’t look like a Rich Text file.");
  const SKIP = /^(fonttbl|colortbl|stylesheet|info|pict|object|themedata|colorschememapping|latentstyles|datastore|xmlnstbl|listtable|listoverridetable|revtbl|rsidtbl|generator|bkmkstart|bkmkend|fldinst|shppict|nonshppict|wgrffmtfilter|mmathPr|pgdsctbl|filetbl|docvar|blipuid|sp|shprslt|ftnsep|ftnsepc|aftnsep|footnote)$/;
  // Shape groups are marked optional ({\*\shpinst …}) but hold text-box text.
  const KEEP_STARRED = /^(shpinst|shptxt)$/;
  const HEADER = /^(header|footer)[lrf]?$/;
  const SYMBOLS = { par: "\n", line: "\n", sect: "\n", page: "\n", tab: "\t", cell: "\t", row: "\n", bullet: "•", emdash: "—", endash: "–", lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”", emspace: " ", enspace: " " };
  let out = "",
    main = "",
    head = "",
    inHeader = false,
    box = false,
    starred = false,
    stack = [],
    skip = false,
    uc = 1,
    pendingSkip = 0,
    i = 0;
  while (i < rtf.length) {
    let ch = rtf[i];
    if (ch === "{") {
      stack.push({ skip, uc, inHeader, box });
      i++;
      if (rtf.startsWith("\\*", i)) (starred = true), (i += 2);
      continue;
    }
    if (ch === "}") {
      let s = stack.pop() || { skip: false, uc: 1, inHeader: false };
      if (inHeader && !s.inHeader) (head += out + "\n"), (out = main);
      skip = s.skip;
      uc = s.uc;
      inHeader = s.inHeader;
      if (box && !s.box) out += "\u0002\n";
      box = !!s.box;
      i++;
      continue;
    }
    if (ch === "\\") {
      let next = rtf[i + 1];
      if (next === "'" ) {
        let b = parseInt(rtf.substr(i + 2, 2), 16);
        if (pendingSkip) pendingSkip--;
        else if (!skip && !isNaN(b)) out += cp1252(b);
        i += 4;
        continue;
      }
      if (next === "\\" || next === "{" || next === "}") {
        if (!skip) out += next;
        i += 2;
        continue;
      }
      if (next === "~") {
        if (!skip) out += " ";
        i += 2;
        continue;
      }
      if (next === "_") {
        if (!skip) out += "-";
        i += 2;
        continue;
      }
      if (next === "-" || next === "*" || next === ":") {
        i += 2;
        continue;
      }
      if (next === "\n" || next === "\r") {
        if (!skip) out += "\n";
        i += 2;
        continue;
      }
      let m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i, i + 40));
      if (!m) {
        i += 2;
        continue;
      }
      i += m[0].length;
      let word = m[1],
        arg = m[2] === undefined ? null : Number(m[2]);
      if (word === "shptxt" && !skip) {
        out += "\n\u0001";
        box = true;
        continue;
      }
      if (starred) {
        starred = false;
        if (!KEEP_STARRED.test(word)) skip = true;
        continue;
      }
      if (HEADER.test(word) && !skip) {
        main = out;
        out = "";
        inHeader = true;
      } else if (SKIP.test(word)) skip = true;
      else if (word === "uc") uc = arg ?? 1;
      else if (word === "u") {
        if (!skip) out += String.fromCharCode(arg < 0 ? arg + 65536 : arg);
        pendingSkip = uc;
      } else if (!skip && SYMBOLS[word] !== undefined) out += SYMBOLS[word];
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (pendingSkip) {
      pendingSkip--;
      i++;
      continue;
    }
    if (!skip) out += ch;
    i++;
  }
  let inBox = false,
    boxed = new Set(),
    lines = out
      .replace(/\t\n/g, "\n")
      .split("\n")
      .map((l, i) => {
        if (l.includes("\u0001")) inBox = true;
        if (inBox && l.replace(/[\u0001\u0002]/g, "").trim()) boxed.add(i);
        if (l.includes("\u0002")) inBox = false;
        return l.replace(/[\u0001\u0002]/g, "");
      }),
    text = placeTextBoxes(lines, (i) => boxed.has(i))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n"),
    header = head.split("\n").filter((l) => l.trim() && !/^\s*(page\s*)?\d+(\s*(of|\/)\s*\d+)?\s*$/i.test(l));
  if (!CONTACT_RE.test(text.split("\n").filter((l) => l.trim()).slice(0, 15).join("\n")) && header.some((l) => CONTACT_RE.test(l))) text = [...new Set(header)].join("\n") + "\n\n" + text;
  return text;
}

// ---------------------------------------------------------------------------
// Web pages (.html) and Apple Pages (.pages, read from the preview it saves inside)
// ---------------------------------------------------------------------------
function htmlToText(html) {
  let doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,noscript,template,svg,head").forEach((n) => n.remove());
  let out = "",
    BLOCK = /^(P|DIV|SECTION|ARTICLE|HEADER|FOOTER|ASIDE|MAIN|NAV|H[1-6]|UL|OL|TABLE|TR|BLOCKQUOTE|PRE|ADDRESS|DL|DT|DD|FIGURE|HR)$/;
  (function walk(n) {
    for (let c of n.childNodes) {
      if (c.nodeType === 3) out += c.nodeValue.replace(/\s+/g, " ");
      else if (c.nodeType !== 1) continue;
      else if (c.tagName === "BR") out += "\n";
      else if (c.tagName === "LI") {
        out += "\n• ";
        walk(c);
        out += "\n";
      } else if (c.tagName === "TD" || c.tagName === "TH") {
        walk(c);
        out += "\t";
      } else if (BLOCK.test(c.tagName)) {
        out += "\n";
        walk(c);
        out += "\n";
      } else walk(c);
    }
  })(doc.body || doc.documentElement);
  return out
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, "").replace(/^ +/, ""))
    .join("\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
async function readPagesFile(file) {
  let zip = await (await loadJSZip()).loadAsync(file).catch(() => null),
    pdf = zip && (zip.file("QuickLook/Preview.pdf") || zip.file("preview.pdf") || zip.file(/(^|\/)preview\.pdf$/i)[0]);
  if (!pdf) throw new Error("This Pages file doesn’t include a readable copy. In Pages, choose File › Export To › Word (or PDF), then upload that file.");
  return readPdfText(new Blob([await pdf.async("arraybuffer")], { type: "application/pdf" }));
}

// ---------------------------------------------------------------------------
// Scanned PDFs and photos: text recognition in the browser (Tesseract, Apache-2.0).
// ---------------------------------------------------------------------------
const TESS = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/";
function loadTesseract() {
  return new Promise((resolve, reject) => {
    if (window.Tesseract) return resolve(window.Tesseract);
    let s = document.createElement("script");
    s.src = TESS + "tesseract.min.js";
    s.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error("Text recognition did not load")));
    s.onerror = () => reject(new Error("Couldn’t load text recognition for this scanned resume. Check your connection and try again."));
    document.head.appendChild(s);
  });
}
async function recognizeImages(images, onPage) {
  let T = await loadTesseract(),
    worker = await T.createWorker("eng", 1, {
      workerPath: TESS + "worker.min.js",
      corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1",
    }),
    pages = [];
  try {
    for (let i = 0; i < images.length; i++) {
      onPage?.(i + 1, images.length);
      let { data } = await worker.recognize(images[i]);
      pages.push(data.text || "");
    }
  } finally {
    await worker.terminate().catch(() => {});
  }
  // Bullets are often recognized as », «, *, © or similar: show them as "•".
  return pages
    .join("\n\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^([ \t]*)[»«*·©®°¢¬¤eo](?=\s+[A-Z])\s+/gm, "$1• ")
    .replace(/\n{3,}/g, "\n\n");
}
async function pdfPageImages(file, maxPages = 6) {
  let pdfjs = await loadPdfJs(),
    pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise,
    out = [];
  for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
    let page = await pdf.getPage(n),
      vp = page.getViewport({ scale: 2.5 }),
      canvas = document.createElement("canvas");
    canvas.width = vp.width;
    canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
    out.push(canvas);
  }
  return out;
}
function ocrToast(msg) {
  if (typeof toast === "function") toast(msg);
}

// ---------------------------------------------------------------------------
// One reader for every type. Returns { text, type, info } where info notes how the
// file was read, for the reading check.
// ---------------------------------------------------------------------------
function cleanReadText(text) {
  let t = cleanResumeGlyphs(String(text || "").replace(/\r\n?/g, "\n"));
  return typeof unspaceHeadings === "function" ? unspaceHeadings(t) : t;
}
const baseReadResumeFile = window.readResumeFile;
window.readResumeFile = async function (file) {
  let name = String(file?.name || "").toLowerCase(),
    ext = (name.match(/\.([a-z0-9]+)$/) || [])[1] || "",
    mime = file?.type || "",
    info = { format: ext || "file" },
    result;
  if (/^(docx|docm|dotx)$/.test(ext)) {
    let zip = await (await loadJSZip()).loadAsync(file).catch(() => null);
    if (!zip) throw new Error("This Word file couldn’t be opened. If it was renamed from .doc, upload the .doc itself.");
    let parts = await wordDocumentParts(zip);
    info.textBoxes = parts.paras.filter((p) => {
      for (let a = p.parentNode; a; a = a.parentNode) if (a.localName === "txbxContent") return true;
      return false;
    }).length;
    info.tables = parts.body.getElementsByTagNameNS(WNS, "tbl").length;
    info.headerContact = parts.extraTop.length > 0;
    info.pictures = parts.body.getElementsByTagNameNS("http://schemas.openxmlformats.org/drawingml/2006/picture", "pic").length;
    result = { text: await readWordDocxText(file), type: "docx" };
  } else if (ext === "pdf" || mime === "application/pdf") {
    let text = await readPdfText(file);
    info.columns = window.lastPdfColumns || 0;
    if (text.replace(/\s/g, "").length < 60) {
      ocrToast("This PDF is a scanned image. Reading it with text recognition — this can take up to a minute…");
      text = await recognizeImages(await pdfPageImages(file), (i, n) => n > 1 && ocrToast(`Reading scanned page ${i} of ${n}…`));
      info.ocr = true;
      result = { text, type: "scan" };
    } else result = { text, type: "pdf" };
  } else if (ext === "doc") result = { text: await readOldWordText(file), type: "doc" };
  else if (ext === "odt" || ext === "ott") result = { text: await readOdtText(file), type: "odt" };
  else if (ext === "rtf" || mime === "application/rtf" || mime === "text/rtf") result = { text: rtfToText(await file.text()), type: "rtf" };
  else if (/^(txt|md|text)$/.test(ext) || mime === "text/plain") result = { text: await file.text(), type: "txt" };
  else if (ext === "html" || ext === "htm" || mime === "text/html") result = { text: htmlToText(await file.text()), type: "html" };
  else if (ext === "pages") result = { text: await readPagesFile(file), type: "pages" };
  else if (/^(png|jpe?g|webp|bmp|gif)$/.test(ext) || /^image\//.test(mime)) {
    ocrToast("Reading your resume image with text recognition — this can take up to a minute…");
    result = { text: await recognizeImages([file]), type: "image" };
    info.ocr = true;
  } else if (typeof baseReadResumeFile === "function") return baseReadResumeFile(file);
  else throw new Error("Upload a resume as Word, PDF, OpenDocument, Rich Text, plain text, or an image.");
  result.text = cleanReadText(result.text);
  if (result.text.trim().length < 80)
    throw new Error(
      info.ocr
        ? "Almost no text could be recognized in this scan. Upload a clearer scan, or the original Word or PDF file."
        : "Too little text was found in this file. If it’s a picture of your resume, upload it as an image or scanned PDF; otherwise upload the Word or PDF version.",
    );
  result.info = info;
  queueReadingCheck(file.name, result);
  return result;
};

// ---------------------------------------------------------------------------
// Reading check: after an upload, show what was found so problems surface right away.
// ---------------------------------------------------------------------------
const SECTION_LABELS = { summary: "Summary", skills: "Skills", experience: "Experience", projects: "Projects", education: "Education", certifications: "Certifications", additional: "Other sections" };
window.resumeReadingReport = function (text, info = {}) {
  let lines = String(text || "").split("\n"),
    found = [];
  for (let l of lines) {
    let k = typeof jobloomSectionKey === "function" ? jobloomSectionKey(l) : "";
    if (k && !found.includes(k)) found.push(k);
  }
  let words = (text.match(/[A-Za-z][A-Za-z'+#.-]*/g) || []).length,
    email = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text),
    phone = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/.test(text),
    longLines = lines.filter((l) => l.trim().length > 220).length,
    odd = (text.match(/[�]|\(cid:\d+\)/g) || []).length,
    notes = [],
    warnings = [];
  if (info.columns) notes.push("Two-column layout: each column was read top to bottom, left column first.");
  if (info.textBoxes) notes.push(`${info.textBoxes} text-box line${info.textBoxes === 1 ? "" : "s"} included.`);
  if (info.tables) notes.push("Table layout read row by row.");
  if (info.headerContact) notes.push("Contact details were found in the page header and added at the top.");
  if (info.ocr) warnings.push("This was a scan or picture, read with text recognition. Check names, numbers and dates for misread characters.");
  if (info.type && !/^(docx|pdf)$/.test(info.type)) notes.push("Downloads of the tailored resume will use a clean standard layout, since this file type can’t be edited in place.");
  for (let k of ["experience", "skills", "education"]) if (!found.includes(k)) warnings.push(`No “${SECTION_LABELS[k]}” heading was found. If your resume has one under another name, matching still works, but tailoring by section may skip it.`);
  if (!email && !phone) warnings.push("No email or phone number was found. If they’re shown as icons or images, add them as text.");
  if (words < 150) warnings.push(`Only ${words} words were read. Parts of this resume may be images or graphics that can’t be read.`);
  if (longLines > 2) warnings.push("Some lines are very long, which can mean side-by-side text was merged. Check the text under My profile › Resume library.");
  if (odd > 5) warnings.push("Some characters couldn’t be decoded (an unusual font). Check the text, or upload the Word version.");
  return { sections: found.map((k) => SECTION_LABELS[k]), words, email, phone, notes, warnings };
};
let readingQueue = [],
  readingTimer = null;
function queueReadingCheck(name, result) {
  readingQueue.push({ name, report: window.resumeReadingReport(result.text, { ...result.info, type: result.type }) });
  clearTimeout(readingTimer);
  readingTimer = setTimeout(showReadingCheck, 600);
}
function showReadingCheck() {
  let items = readingQueue.splice(0);
  if (!items.length) return;
  let esc2 = typeof esc === "function" ? esc : (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  document.getElementById("reading-check")?.remove();
  let body = items
    .map(({ name, report: r }) => {
      let ok = !r.warnings.length;
      return `<section class="rc-file"><h4>${ok ? "✓" : "⚠"} ${esc2(name)}</h4>
<p class="rc-line"><b>Sections found:</b> ${r.sections.length ? r.sections.map((s) => `<span class="tag">${esc2(s)}</span>`).join(" ") : "none"}</p>
<p class="rc-line"><b>Read:</b> ${r.words} words · email ${r.email ? "✓" : "✗"} · phone ${r.phone ? "✓" : "✗"}</p>
${r.notes.map((n) => `<p class="rc-note">${esc2(n)}</p>`).join("")}
${r.warnings.map((w) => `<p class="rc-warn">${esc2(w)}</p>`).join("")}
${ok ? '<p class="rc-ok">Everything important was read.</p>' : ""}</section>`;
    })
    .join("");
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div id="reading-check" class="docx-ask" role="dialog" aria-modal="true" aria-labelledby="rc-title"><div class="docx-ask-box rc-box">
<h3 id="rc-title">Resume reading check</h3>
<p class="help">What The Looney Bin read from your file. You can fix any of the text under My profile › Resume library.</p>
${body}
<div class="docx-ask-actions"><button class="btn btn-primary btn-sm" data-close>Done</button></div></div></div>`,
  );
  let box = document.getElementById("reading-check");
  box.querySelector("[data-close]").onclick = () => box.remove();
  box.onclick = (e) => e.target === box && box.remove();
  box.querySelector("[data-close]").focus();
}

// Pickers that take a resume list every readable type.
for (let input of document.querySelectorAll("input[data-resume-picker]")) input.accept = window.RESUME_FILE_ACCEPT;
