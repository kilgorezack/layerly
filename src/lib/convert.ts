import { kmlWithFolders, type Folder, type Root } from "@tmcw/togeojson";
import { unzipSync } from "fflate";
import {
  ConvertError,
  FOLDER_SEP,
  type AnyFeature,
  type AnyFeatureCollection,
  type ConversionWarning,
  type ConvertResult,
  type ParseXml,
} from "./types";
import { normalizeGeoJSON } from "./geojson";

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];
const ZIP_EMPTY_MAGIC = [0x50, 0x4b, 0x05, 0x06];

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  return magic.every((b, i) => bytes[i] === b);
}

export function isZip(bytes: Uint8Array): boolean {
  return startsWith(bytes, ZIP_MAGIC) || startsWith(bytes, ZIP_EMPTY_MAGIC);
}

function extOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toLowerCase() : "";
}

/**
 * Decode XML bytes, honouring the encoding in the XML declaration
 * (e.g. ISO-8859-1 KML exported by older tools). Defaults to UTF-8.
 */
export function decodeXml(bytes: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  const m = /^\s*<\?xml[^>]*encoding\s*=\s*["']([A-Za-z0-9._-]+)["']/.exec(head.replace(/^﻿|^ï»¿/, ""));
  let label = m ? m[1].toLowerCase() : "utf-8";
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    label = "utf-8";
    return new TextDecoder(label).decode(bytes);
  }
}

/* ------------------------------------------------------------------ */
/* KMZ                                                                 */
/* ------------------------------------------------------------------ */

export interface KmzContents {
  mainEntry: string;
  kml: Uint8Array;
  otherKml: string[];
}

/**
 * Unzip a KMZ and pick the main KML: doc.kml at the archive root, then any
 * doc.kml, then the first .kml in archive order. Non-KML entries (images,
 * models) are never decompressed.
 */
export function extractKmz(bytes: Uint8Array): KmzContents {
  const kmlNames: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter(file) {
        const isKml = /\.kml$/i.test(file.name) && !file.name.startsWith("__MACOSX/");
        if (isKml) kmlNames.push(file.name);
        return isKml;
      },
    });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new ConvertError(
      `Couldn't open this KMZ: it doesn't look like a valid zip archive (${why}).`,
    );
  }
  if (kmlNames.length === 0) {
    throw new ConvertError(
      "This KMZ archive doesn't contain a KML file, so there's nothing to convert.",
    );
  }
  const main =
    kmlNames.find((n) => n.toLowerCase() === "doc.kml") ??
    kmlNames.find((n) => /(^|\/)doc\.kml$/i.test(n)) ??
    kmlNames[0];
  return {
    mainEntry: main,
    kml: files[main],
    otherKml: kmlNames.filter((n) => n !== main),
  };
}

/* ------------------------------------------------------------------ */
/* KML                                                                 */
/* ------------------------------------------------------------------ */

const UNSUPPORTED: { local: string; label: string; plural: string; why: string }[] = [
  {
    local: "NetworkLink",
    label: "NetworkLink",
    plural: "NetworkLinks",
    why: "links to remote KML aren't fetched",
  },
  {
    local: "GroundOverlay",
    label: "GroundOverlay",
    plural: "GroundOverlays",
    why: "draped images can't be represented in GeoJSON",
  },
  {
    local: "ScreenOverlay",
    label: "ScreenOverlay",
    plural: "ScreenOverlays",
    why: "screen-fixed images such as legends and logos",
  },
  {
    local: "PhotoOverlay",
    label: "PhotoOverlay",
    plural: "PhotoOverlays",
    why: "photo overlays have no GeoJSON equivalent",
  },
  { local: "Tour", label: "gx:Tour", plural: "gx:Tours", why: "fly-through tours are not geographic data" },
  { local: "Model", label: "3D Model", plural: "3D Models", why: "COLLADA models are skipped" },
];

function countLocal(doc: Document, local: string): number {
  // Namespace-agnostic: matches <GroundOverlay>, <kml:GroundOverlay>, <gx:Tour>, etc.
  return doc.getElementsByTagNameNS("*", local).length;
}

function folderName(folder: Folder): string {
  const n = folder.meta?.name;
  const s = typeof n === "string" ? n.trim() : "";
  return s || "Untitled folder";
}

/** Flatten togeojson's folder tree into features tagged with a `folder` path. */
function flattenTree(root: Root): { features: AnyFeature[]; dropped: number } {
  const features: AnyFeature[] = [];
  let dropped = 0;
  const walk = (node: Root | Folder, path: string[]) => {
    for (const child of node.children) {
      if (child.type === "folder") {
        walk(child, [...path, folderName(child)]);
        continue;
      }
      const props = child.properties ?? {};
      const kind = props["@geometry-type"];
      if (kind === "groundoverlay" || kind === "networklink") {
        // Reported as warnings instead; GeoJSON can't carry them faithfully.
        dropped++;
        continue;
      }
      const properties: Record<string, unknown> = { ...props };
      // togeojson wraps CDATA descriptions as {"@type":"html", value}; keep a plain string.
      const desc = properties.description;
      if (desc && typeof desc === "object" && "value" in desc) {
        properties.description = String((desc as { value: unknown }).value ?? "");
      }
      if (path.length) properties.folder = path.join(FOLDER_SEP);
      features.push({ ...child, properties });
    }
  };
  walk(root, []);
  return { features, dropped };
}

export function convertKmlDocument(doc: Document): {
  geojson: AnyFeatureCollection;
  warnings: ConversionWarning[];
} {
  const root = doc.documentElement;
  if (!root) throw new ConvertError("This KML file is empty.");
  const rootName = (root.localName || root.nodeName).replace(/^.*:/, "");
  const looksLikeKml =
    rootName === "kml" ||
    ["Document", "Folder", "Placemark"].includes(rootName) ||
    countLocal(doc, "Placemark") > 0;
  if (!looksLikeKml) {
    throw new ConvertError(
      `This doesn't look like KML: the root element is <${root.nodeName}>, expected <kml>.`,
    );
  }

  const warnings: ConversionWarning[] = [];
  for (const u of UNSUPPORTED) {
    const n = countLocal(doc, u.local);
    if (n > 0) {
      warnings.push({
        kind: u.label,
        count: n,
        message: `${n} ${n === 1 ? u.label : u.plural} skipped: ${u.why}.`,
      });
    }
  }

  const tree = kmlWithFolders(doc);
  const { features } = flattenTree(tree);

  const nullGeom = features.filter((f) => f.geometry == null).length;
  if (nullGeom > 0) {
    warnings.push({
      kind: "NullGeometry",
      count: nullGeom,
      message: `${nullGeom} ${nullGeom === 1 ? "placemark has" : "placemarks have"} no geometry; kept with "geometry": null but not drawn on the map.`,
    });
  }

  return { geojson: { type: "FeatureCollection", features }, warnings };
}

export function convertKmlText(text: string, parseXml: ParseXml) {
  if (!text.trim()) throw new ConvertError("This KML file is empty.");
  return convertKmlDocument(parseXml(text));
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

/**
 * Convert a dropped file (KMZ, KML, or GeoJSON) to a GeoJSON FeatureCollection.
 * Format is detected from content first (zip magic bytes, leading `<` or `{`)
 * and from the file extension second, so misnamed files still work.
 */
export function convertFile(bytes: Uint8Array, filename: string, parseXml: ParseXml): ConvertResult {
  if (bytes.length === 0) throw new ConvertError(`"${filename}" is empty (0 bytes).`);

  const ext = extOf(filename);

  if (isZip(bytes)) {
    const kmz = extractKmz(bytes);
    const { geojson, warnings } = convertKmlText(decodeXml(kmz.kml), parseXml);
    if (kmz.otherKml.length) {
      const n = kmz.otherKml.length;
      warnings.push({
        kind: "ExtraKml",
        count: n,
        message: `Converted ${kmz.mainEntry}; ${n} other KML ${n === 1 ? "file" : "files"} in the archive (${kmz.otherKml.slice(0, 3).join(", ")}${n > 3 ? ", …" : ""}) ${n === 1 ? "was" : "were"} not included.`,
      });
    }
    return { geojson, warnings, sourceKind: "kmz", mainEntry: kmz.mainEntry };
  }

  if (ext === "kmz") {
    throw new ConvertError(
      `"${filename}" isn't a valid KMZ: KMZ files are zip archives, but this one has no zip header.`,
    );
  }

  const text = decodeXml(bytes);
  const first = text.replace(/^﻿/, "").trimStart()[0];
  if (!first) throw new ConvertError(`"${filename}" contains only whitespace.`);

  if (first === "{" || first === "[" || ext === "geojson" || ext === "json") {
    return { geojson: parseGeoJSONText(text), warnings: [], sourceKind: "geojson" };
  }

  if (first === "<") {
    const { geojson, warnings } = convertKmlText(text, parseXml);
    return { geojson, warnings, sourceKind: "kml" };
  }

  throw new ConvertError(
    `Couldn't recognise "${filename}". Layerly reads .kmz, .kml, .geojson and .json files.`,
  );
}

export function parseGeoJSONText(text: string): AnyFeatureCollection {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new ConvertError(
      `This JSON file is malformed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  const fc = normalizeGeoJSON(value);
  if (!fc) {
    throw new ConvertError(
      "This JSON parsed fine but isn't GeoJSON (expected a FeatureCollection, Feature, or Geometry).",
    );
  }
  return fc;
}
