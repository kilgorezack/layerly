import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/fraunces/600.css";
import "@fontsource/fraunces/400-italic.css";
import "./style.css";

import wordmarkSvg from "./assets/wordmark.svg?raw";
import markSvg from "./assets/mark.svg?raw";
import { ConverterClient } from "./lib/client";
import { computeStats, findFeatureRange, normalizeGeoJSON, validateGeoJSON } from "./lib/geojson";
import { stringifyGeoJSON } from "./lib/stringify";
import type { ConversionWarning, DataStats, SourceKind } from "./lib/types";
import { JsonEditor } from "./ui/editor";
import { formatBytes, h, plural } from "./ui/format";
import { LayersPanel } from "./ui/layers";
import { MapView, type Basemap } from "./ui/map";

/** Above this size the editor shows a read-only preview instead of the full text. */
const EDITOR_LIMIT = 5 * 1024 * 1024;
/** Preview length shown for large files. */
const PREVIEW_CHARS = 1024 * 1024;
const EMPTY_TEXT = '{\n  "type": "FeatureCollection",\n  "features": []\n}\n';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

interface AppState {
  fileName: string | null;
  sourceKind: SourceKind | "edited" | null;
  mainEntry?: string;
  sourceSize: number;
  /**
   * Full GeoJSON as UTF-8 bytes: what Download, Copy and the map use. Kept as
   * bytes so a 100 MB result never has to become a JS string on the main thread.
   */
  bytes: Uint8Array;
  stats: DataStats | null;
  warnings: ConversionWarning[];
  truncated: boolean;
  busy: boolean;
}

const state: AppState = {
  fileName: null,
  sourceKind: null,
  sourceSize: 0,
  bytes: new Uint8Array(0),
  stats: null,
  warnings: [],
  truncated: false,
  busy: false,
};

/* ------------------------------------------------------------------ */
/* Branding slots                                                      */
/* ------------------------------------------------------------------ */

document.querySelectorAll<HTMLElement>("[data-slot=wordmark]").forEach((el) => (el.innerHTML = wordmarkSvg));
document.querySelectorAll<HTMLElement>("[data-slot=mark]").forEach((el) => (el.innerHTML = markSvg));

const app = $("#app");

/* ------------------------------------------------------------------ */
/* Components                                                          */
/* ------------------------------------------------------------------ */

const converter = new ConverterClient();

const savedBasemap = localStorage.getItem("layerly:basemap");
let basemap: Basemap = savedBasemap === "osm" ? "osm" : "satellite";

const mapView = new MapView($("#map"), {
  basemap,
  onFeatureClick: (id) => revealFeatureInEditor(id),
  onBackgroundClick: () => editor.highlight(null),
});

const layers = new LayersPanel({
  onChange: (visible) => {
    mapView.setFolderFilter(visible);
    updateDownloadMenu();
  },
});
$("#map-overlays").prepend(layers.el);

let editTimer: number | undefined;
const editor = new JsonEditor($("#editor"), {
  onChange: (text) => {
    window.clearTimeout(editTimer);
    setJsonStatus("pending", "Editing…");
    editTimer = window.setTimeout(() => applyEdit(text), 450);
  },
});
editor.setText(EMPTY_TEXT);

/* ------------------------------------------------------------------ */
/* UI helpers                                                          */
/* ------------------------------------------------------------------ */

function setJsonStatus(kind: "idle" | "valid" | "invalid" | "pending" | "readonly", label: string) {
  const el = $("#json-status");
  el.dataset.state = kind;
  el.textContent = label;
}

let toastTimer: number | undefined;
function toast(msg: string) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("show"), 2600);
}

function setBusy(on: boolean, text = "Converting…") {
  state.busy = on;
  $("#busy").hidden = !on;
  $("#busy-text").textContent = text;
  app.toggleAttribute("aria-busy", on);
}

function hasData() {
  return state.sourceKind !== null;
}

function updateChrome() {
  app.dataset.state = hasData() ? "loaded" : "empty";
  for (const id of ["#btn-download", "#btn-download-menu", "#btn-copy", "#btn-clear"]) {
    $<HTMLButtonElement>(id).disabled = !hasData();
  }
  updateDownloadMenu();
  renderInfo();
}

function updateDownloadMenu() {
  const visibleBtn = document.querySelector<HTMLButtonElement>('[data-export="visible"]')!;
  visibleBtn.disabled = !layers.hasHidden();
  visibleBtn.title = layers.hasHidden() ? "" : "Hide a layer in the Layers panel first";
}

const GEOM_GLYPH: Record<string, string> = {
  Point: "●",
  MultiPoint: "●",
  LineString: "╱",
  MultiLineString: "╱",
  Polygon: "▰",
  MultiPolygon: "▰",
  GeometryCollection: "◆",
  "No geometry": "○",
};

function renderInfo() {
  const info = $("#info");
  if (!hasData() || !state.stats) {
    info.replaceChildren(h("span", { class: "info-idle" }, "No file loaded"));
    return;
  }
  const s = state.stats;
  const name =
    state.fileName ??
    (state.sourceKind === "edited" ? "Untitled GeoJSON" : "GeoJSON");
  const kindLabel = state.sourceKind === "edited" ? "edited" : state.sourceKind?.toUpperCase();
  const parts: (Node | string)[] = [
    h(
      "span",
      { class: "info-file", title: state.mainEntry ? `${name} → ${state.mainEntry}` : name },
      h("span", { class: "info-kind" }, kindLabel ?? ""),
      h("span", { class: "info-name" }, name),
    ),
    h("span", { class: "info-count" }, plural(s.featureCount, "feature")),
  ];
  const types = Object.entries(s.geometryTypes).sort((a, b) => b[1] - a[1]);
  if (types.length) {
    parts.push(
      h(
        "span",
        { class: "info-types" },
        ...types.map(([t, n]) =>
          h(
            "span",
            { class: "chip", title: `${n.toLocaleString()} ${t}` },
            h("i", { "aria-hidden": "true" }, GEOM_GLYPH[t] ?? "◆"),
            `${n.toLocaleString()} ${t}`,
          ),
        ),
      ),
    );
  }
  const sizes =
    state.sourceSize && state.sourceKind !== "edited" && state.sourceKind !== "geojson"
      ? `${formatBytes(state.sourceSize)} → ${formatBytes(state.bytes.length)} GeoJSON`
      : formatBytes(state.bytes.length);
  parts.push(h("span", { class: "info-size" }, sizes));
  info.replaceChildren(...parts);
}

/* ------------------------------------------------------------------ */
/* Notices (warnings + errors)                                         */
/* ------------------------------------------------------------------ */

function showNotice(kind: "warn" | "error", title: string, items: string[] = []) {
  const box = $("#notices");
  const close = h("button", { type: "button", class: "icon-btn", "aria-label": "Dismiss" }, "×");
  const notice = h(
    "div",
    { class: `notice notice-${kind}`, role: kind === "error" ? "alert" : "status" },
    h("span", { class: "notice-icon", "aria-hidden": "true" }, kind === "error" ? "!" : "⚠"),
    h(
      "div",
      { class: "notice-body" },
      h("strong", {}, title),
      items.length ? h("ul", {}, ...items.map((i) => h("li", {}, i))) : null,
    ),
    close,
  );
  close.addEventListener("click", () => notice.remove());
  box.append(notice);
}

function clearNotices() {
  $("#notices").replaceChildren();
}

function showWarnings(warnings: ConversionWarning[]) {
  if (!warnings.length) return;
  const skipped = warnings.filter((w) => w.kind !== "NullGeometry" && w.kind !== "ExtraKml");
  const title = skipped.length
    ? "Some KML content can't be represented in GeoJSON and was skipped:"
    : "Heads up:";
  showNotice("warn", title, warnings.map((w) => w.message));
}

function showError(message: string) {
  if (hasData()) {
    showNotice("error", message);
  } else {
    const el = $("#empty-error");
    el.textContent = message;
    el.hidden = false;
  }
}

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function setEditorFromBytes(bytes: Uint8Array) {
  state.truncated = bytes.length > EDITOR_LIMIT;
  const note = $("#truncation-note");
  if (state.truncated) {
    const head = decoder.decode(bytes.subarray(0, PREVIEW_CHARS + 1024));
    const cut = head.lastIndexOf("\n", PREVIEW_CHARS);
    editor.setText(`${head.slice(0, cut > 0 ? cut : PREVIEW_CHARS)}\n\n… preview truncated …\n`, { readOnly: true });
    note.hidden = false;
    note.replaceChildren(
      h("strong", {}, "Large file: read-only preview. "),
      `Showing the first ${formatBytes(PREVIEW_CHARS)} of ${formatBytes(state.bytes.length)}. Download and Copy include the full data.`,
    );
    setJsonStatus("readonly", "Preview");
  } else {
    editor.setText(decoder.decode(bytes));
    note.hidden = true;
    setJsonStatus("valid", "Valid");
  }
  $("#json-error").hidden = true;
}

async function loadFile(file: File) {
  if (state.busy) return;
  $("#empty-error").hidden = true;
  if (file.size > 200 * 1024 * 1024) {
    showError(`"${file.name}" is ${formatBytes(file.size)}. That's too large to convert in a browser tab.`);
    return;
  }
  setBusy(true, "Reading file…");
  try {
    const res = await converter.convert(file, (stage) => setBusy(true, stage));
    setBusy(true, "Drawing map…");
    clearNotices();
    state.fileName = file.name;
    state.sourceKind = res.sourceKind;
    state.mainEntry = res.mainEntry;
    state.sourceSize = file.size;
    state.bytes = res.bytes;
    state.stats = res.stats;
    state.warnings = res.warnings;
    mapView.setData({ bytes: res.bytes });
    layers.setLayers(res.stats.layers, { reset: true });
    setEditorFromBytes(res.bytes);
    updateChrome();
    showWarnings(res.warnings);
    if (res.stats.bounds) mapView.fitBounds(res.stats.bounds);
    else if (res.stats.featureCount === 0) showNotice("warn", `"${file.name}" converted, but it has no features.`);
    document.title = `${file.name} · Layerly`;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const known = e instanceof Error && e.name === "ConvertError";
    if (!known) console.error(e);
    showError(known ? msg : `Couldn't convert "${file.name}": ${msg}`);
  } finally {
    setBusy(false);
  }
}

function applyEdit(text: string) {
  if (state.truncated) return;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    showJsonError(text, e instanceof Error ? e.message : String(e));
    return;
  }
  const problem = validateGeoJSON(value);
  if (problem) {
    showJsonError(text, problem);
    return;
  }
  const fc = normalizeGeoJSON(value)!;
  $("#json-error").hidden = true;
  setJsonStatus("valid", "Valid");
  state.bytes = encoder.encode(text);
  state.stats = computeStats(fc);
  if (!state.sourceKind) state.sourceKind = "edited";
  else if (state.fileName && !state.fileName.endsWith(" (edited)")) state.fileName = `${state.fileName} (edited)`;
  editor.highlight(null);
  mapView.setData(fc);
  layers.setLayers(state.stats.layers);
  updateChrome();
}

function showJsonError(text: string, message: string) {
  setJsonStatus("invalid", "Invalid");
  // Browsers word JSON.parse errors differently: Chrome gives "position N (line L column C)",
  // Firefox "at line L column C", Safari neither. Normalise to "message (line L)".
  let line: number | null = null;
  const lc = /line (\d+)/.exec(message);
  const pos = /position (\d+)/.exec(message);
  if (lc) line = Number(lc[1]);
  else if (pos) line = text.slice(0, Math.min(Number(pos[1]), text.length)).split("\n").length;
  const clean = message
    .replace(/^JSON\.parse: /, "")
    .replace(/\s*(in JSON )?at (position|line) \d+.*$/, "")
    .replace(/\.$/, "");
  $("#json-error-text").textContent = `${clean}${line ? ` (line ${line})` : ""}.`;
  $("#json-error").hidden = false;
}

function revealFeatureInEditor(id: number) {
  if (window.matchMedia("(max-width: 760px)").matches) return; // JSON pane hidden on mobile map view
  const text = editor.getText();
  const range = findFeatureRange(text, id);
  if (range) editor.highlight(range);
  else if (state.truncated) toast(`Feature ${(id + 1).toLocaleString()} is beyond the JSON preview`);
}

function reset() {
  clearNotices();
  state.fileName = null;
  state.sourceKind = null;
  state.mainEntry = undefined;
  state.sourceSize = 0;
  state.bytes = new Uint8Array(0);
  state.stats = null;
  state.warnings = [];
  mapView.clear();
  layers.setLayers([], { reset: true });
  setEditorFromBytes(encoder.encode(EMPTY_TEXT));
  setJsonStatus("idle", "Empty");
  $("#empty-error").hidden = true;
  document.title = "Layerly: KMZ & KML to GeoJSON converter";
  updateChrome();
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

const fileInput = $<HTMLInputElement>("#file-input");
const openPicker = () => fileInput.click();
$("#btn-open").addEventListener("click", openPicker);
$("#btn-choose").addEventListener("click", openPicker);
fileInput.addEventListener("change", () => {
  const f = fileInput.files?.[0];
  fileInput.value = "";
  if (f) void loadFile(f);
});

$("#btn-sample").addEventListener("click", async () => {
  try {
    const res = await fetch("/sample/layerly-sample.kmz");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    await loadFile(new File([blob], "layerly-sample.kmz", { type: "application/vnd.google-earth.kmz" }));
  } catch (e) {
    showError(`Couldn't load the sample file (${e instanceof Error ? e.message : e}).`);
  }
});

function baseName() {
  const n = (state.fileName ?? "layerly").replace(/ \(edited\)$/, "");
  return n.replace(/\.(kmz|kml|geojson|json)$/i, "") || "layerly";
}

function saveBytes(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/geo+json" }));
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

$("#btn-download").addEventListener("click", () => {
  saveBytes(state.bytes, `${baseName()}.geojson`);
  toast(`Saved ${baseName()}.geojson (${formatBytes(state.bytes.length)})`);
});

const menu = $("#download-menu");
const menuBtn = $("#btn-download-menu");
function setMenu(open: boolean) {
  menu.hidden = !open;
  menuBtn.setAttribute("aria-expanded", String(open));
  if (open) menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
}
menuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  setMenu(menuBtn.getAttribute("aria-expanded") !== "true");
});
document.addEventListener("click", (e) => {
  if (menuBtn.getAttribute("aria-expanded") === "true" && !menu.contains(e.target as Node)) setMenu(false);
});
menu.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    setMenu(false);
    menuBtn.focus();
  }
});
menu.querySelector('[data-export="all"]')!.addEventListener("click", () => {
  setMenu(false);
  $("#btn-download").click();
});
menu.querySelector('[data-export="visible"]')!.addEventListener("click", async () => {
  setMenu(false);
  const visible = layers.visibleKeys();
  if (!visible) return;
  setBusy(true, "Filtering visible layers…");
  try {
    const out = await converter.filter(state.bytes, visible);
    const name = `${baseName()}-visible.geojson`;
    saveBytes(out.bytes, name);
    toast(`Saved ${name} (${plural(out.count, "feature")})`);
  } catch (e) {
    showError(`Export failed: ${e instanceof Error ? e.message : e}`);
  } finally {
    setBusy(false);
  }
});

$("#btn-copy").addEventListener("click", async () => {
  const text = decoder.decode(state.bytes);
  try {
    await navigator.clipboard.writeText(text);
    toast(`Copied ${formatBytes(state.bytes.length)} of GeoJSON`);
  } catch {
    const ta = h("textarea", { style: "position:fixed;opacity:0" }) as HTMLTextAreaElement;
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    toast(ok ? "Copied to clipboard" : "Copy failed: your browser blocked clipboard access");
  }
});

$("#btn-clear").addEventListener("click", reset);

$("#btn-format").addEventListener("click", () => {
  if (state.truncated) return;
  try {
    const formatted = stringifyGeoJSON(JSON.parse(editor.getText())) + "\n";
    editor.setText(formatted);
    applyEdit(formatted);
  } catch {
    toast("Fix the JSON error first, then format");
  }
});

/* Basemap switcher */
function renderBasemap() {
  document.querySelectorAll<HTMLButtonElement>("[data-basemap]").forEach((b) => {
    b.setAttribute("aria-checked", String(b.dataset.basemap === basemap));
  });
}
document.querySelectorAll<HTMLButtonElement>("[data-basemap]").forEach((b) =>
  b.addEventListener("click", () => {
    basemap = b.dataset.basemap as Basemap;
    localStorage.setItem("layerly:basemap", basemap);
    mapView.setBasemap(basemap);
    renderBasemap();
  }),
);
renderBasemap();

/* Mobile view toggle */
document.querySelectorAll<HTMLButtonElement>(".view-toggle [data-view]").forEach((b) =>
  b.addEventListener("click", () => {
    app.dataset.view = b.dataset.view!;
    document
      .querySelectorAll(".view-toggle [data-view]")
      .forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    if (b.dataset.view === "map") mapView.map.resize();
  }),
);

/* ------------------------------------------------------------------ */
/* Drag & drop (anywhere on the page)                                  */
/* ------------------------------------------------------------------ */

let dragDepth = 0;
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  app.classList.add("dragging");
});
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer!.dropEffect = "copy";
});
window.addEventListener("dragleave", (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) app.classList.remove("dragging");
});
window.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  app.classList.remove("dragging");
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (!files.length) return;
  if (files.length > 1) toast(`Opened ${files[0].name}; Layerly loads one file at a time`);
  void loadFile(files[0]);
});

/* Keyboard shortcut: O to open (outside the editor) */
window.addEventListener("keydown", (e) => {
  const target = e.target as HTMLElement;
  if (target.closest(".cm-editor, input, textarea")) return;
  if (e.key === "o" && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    openPicker();
  }
});

/* ------------------------------------------------------------------ */
/* Resizable divider                                                   */
/* ------------------------------------------------------------------ */

const workspace = $("#workspace");
const divider = $("#divider");
function setSplit(pct: number) {
  const clamped = Math.min(80, Math.max(25, pct));
  workspace.style.setProperty("--split", `${clamped}%`);
  divider.setAttribute("aria-valuenow", String(Math.round(clamped)));
  return clamped;
}
setSplit(Number(localStorage.getItem("layerly:split")) || 60);
divider.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  divider.setPointerCapture(e.pointerId);
  app.classList.add("resizing");
  const rect = workspace.getBoundingClientRect();
  const move = (ev: PointerEvent) => {
    const pct = setSplit(((ev.clientX - rect.left) / rect.width) * 100);
    localStorage.setItem("layerly:split", String(pct));
  };
  const up = () => {
    app.classList.remove("resizing");
    divider.removeEventListener("pointermove", move);
    divider.removeEventListener("pointerup", up);
    divider.removeEventListener("pointercancel", up);
  };
  divider.addEventListener("pointermove", move);
  divider.addEventListener("pointerup", up);
  divider.addEventListener("pointercancel", up);
});
divider.addEventListener("dblclick", () => {
  setSplit(60);
  localStorage.removeItem("layerly:split");
});
divider.addEventListener("keydown", (e) => {
  const cur = parseFloat(workspace.style.getPropertyValue("--split")) || 60;
  if (e.key === "ArrowLeft") setSplit(cur - 2);
  else if (e.key === "ArrowRight") setSplit(cur + 2);
  else return;
  e.preventDefault();
});

updateChrome();

// Debug handle for local development and browser tests only (stripped from production builds).
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__layerly = { mapView, editor, state, layers };
}
