import type { Geometry, Position } from "geojson";
import {
  FOLDER_SEP,
  type AnyFeature,
  type AnyFeatureCollection,
  type DataStats,
  type LayerInfo,
} from "./types";

const GEOMETRY_TYPES = new Set([
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
  "GeometryCollection",
]);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Check a value is a GeoJSON geometry (shallow: type + coordinates/geometries present). */
export function isGeometry(v: unknown): v is Geometry {
  if (!isObj(v) || typeof v.type !== "string" || !GEOMETRY_TYPES.has(v.type)) return false;
  if (v.type === "GeometryCollection") return Array.isArray(v.geometries);
  return Array.isArray(v.coordinates);
}

export function isFeature(v: unknown): v is AnyFeature {
  return isObj(v) && v.type === "Feature" && (v.geometry === null || isGeometry(v.geometry));
}

export type GeoJSONKind = "FeatureCollection" | "Feature" | "Geometry";

/** Explain why a value isn't valid GeoJSON, or return null when it is. */
export function validateGeoJSON(v: unknown): string | null {
  if (!isObj(v)) return "Top level must be a GeoJSON object.";
  if (v.type === "FeatureCollection") {
    if (!Array.isArray(v.features)) return 'A FeatureCollection needs a "features" array.';
    for (let i = 0; i < v.features.length; i++) {
      const f = v.features[i];
      if (!isObj(f) || f.type !== "Feature") return `features[${i}] is not a Feature.`;
      if (f.geometry !== null && !isGeometry(f.geometry))
        return `features[${i}].geometry is not a valid geometry.`;
    }
    return null;
  }
  if (v.type === "Feature") {
    return isFeature(v) ? null : "Feature.geometry is not a valid geometry.";
  }
  if (typeof v.type === "string" && GEOMETRY_TYPES.has(v.type)) {
    return isGeometry(v) ? null : `${v.type} is missing its coordinates.`;
  }
  return `Unknown GeoJSON type ${JSON.stringify(v.type ?? null)}.`;
}

/** Coerce FeatureCollection / Feature / Geometry into a FeatureCollection. */
export function normalizeGeoJSON(v: unknown): AnyFeatureCollection | null {
  if (validateGeoJSON(v) !== null) return null;
  const o = v as Record<string, unknown>;
  if (o.type === "FeatureCollection") return o as unknown as AnyFeatureCollection;
  if (o.type === "Feature") return { type: "FeatureCollection", features: [o as unknown as AnyFeature] };
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: {}, geometry: o as unknown as Geometry }],
  };
}

function eachPosition(g: Geometry | null, cb: (p: Position) => void): void {
  if (!g) return;
  switch (g.type) {
    case "Point":
      cb(g.coordinates);
      break;
    case "MultiPoint":
    case "LineString":
      g.coordinates.forEach(cb);
      break;
    case "MultiLineString":
    case "Polygon":
      g.coordinates.forEach((r) => r.forEach(cb));
      break;
    case "MultiPolygon":
      g.coordinates.forEach((p) => p.forEach((r) => r.forEach(cb)));
      break;
    case "GeometryCollection":
      g.geometries.forEach((c) => eachPosition(c, cb));
      break;
  }
}

export function folderOf(f: AnyFeature): string {
  const v = f.properties?.folder;
  return typeof v === "string" ? v : "";
}

/** Build the layer list from features' `folder` properties, in first-seen order. */
export function buildLayers(features: AnyFeature[]): LayerInfo[] {
  const byKey = new Map<string, LayerInfo>();
  const order: string[] = [];
  const ensure = (segments: string[]): LayerInfo => {
    const key = segments.join(FOLDER_SEP);
    let layer = byKey.get(key);
    if (!layer) {
      const parent = segments.length > 1 ? ensure(segments.slice(0, -1)) : null;
      layer = {
        key,
        name: segments[segments.length - 1] || "(no folder)",
        depth: segments.length - 1,
        parentKey: parent ? parent.key : null,
        count: 0,
        total: 0,
      };
      byKey.set(key, layer);
      order.push(key);
    }
    return layer;
  };

  for (const f of features) {
    const key = folderOf(f);
    const layer = key ? ensure(key.split(FOLDER_SEP)) : ensure([""]);
    layer.count++;
    for (let l: LayerInfo | undefined = layer; l; l = l.parentKey !== null ? byKey.get(l.parentKey) : undefined) {
      l.total++;
    }
  }

  // Depth-first order so children follow their parent, keeping first-seen order among siblings.
  const children = new Map<string | null, string[]>();
  for (const key of order) {
    const p = byKey.get(key)!.parentKey;
    if (!children.has(p)) children.set(p, []);
    children.get(p)!.push(key);
  }
  const out: LayerInfo[] = [];
  const visit = (parent: string | null) => {
    for (const k of children.get(parent) ?? []) {
      out.push(byKey.get(k)!);
      visit(k);
    }
  };
  visit(null);
  // Put the "(no folder)" bucket last.
  const loose = out.findIndex((l) => l.key === "");
  if (loose >= 0) out.push(out.splice(loose, 1)[0]);
  return out;
}

export function computeStats(fc: AnyFeatureCollection): DataStats {
  const geometryTypes: Record<string, number> = {};
  let w = Infinity,
    s = Infinity,
    e = -Infinity,
    n = -Infinity;
  for (const f of fc.features) {
    const t = f.geometry ? f.geometry.type : "No geometry";
    geometryTypes[t] = (geometryTypes[t] ?? 0) + 1;
    eachPosition(f.geometry, (p) => {
      const [x, y] = p;
      if (typeof x !== "number" || typeof y !== "number" || !isFinite(x) || !isFinite(y)) return;
      if (x < w) w = x;
      if (x > e) e = x;
      if (y < s) s = y;
      if (y > n) n = y;
    });
  }
  return {
    featureCount: fc.features.length,
    geometryTypes,
    bounds: isFinite(w) ? [w, s, e, n] : null,
    layers: buildLayers(fc.features),
  };
}

/** Keep only features whose folder is in `visible`. */
export function filterByFolders(fc: AnyFeatureCollection, visible: Set<string>): AnyFeatureCollection {
  return { ...fc, features: fc.features.filter((f) => visible.has(folderOf(f))) };
}

/**
 * Locate the character range of `features[index]` in a JSON text whose top
 * level is a FeatureCollection. A small scanner rather than a full parse, so it
 * stays fast on multi-megabyte documents and tolerates any formatting.
 */
export function findFeatureRange(text: string, index: number): { from: number; to: number } | null {
  const len = text.length;
  let i = 0;
  let depth = 0;
  let inFeatures = false;
  let featuresDepth = -1;
  let element = -1;
  let elementStart = -1;
  let lastKey: string | null = null;

  const skipString = (start: number): number => {
    let j = start + 1;
    while (j < len) {
      const c = text.charCodeAt(j);
      if (c === 92) j += 2; // backslash
      else if (c === 34) return j + 1; // closing quote
      else j++;
    }
    return j;
  };

  while (i < len) {
    const c = text.charCodeAt(i);
    if (c === 34) {
      const end = skipString(i);
      if (depth === 1 && !inFeatures) {
        // A key at the top level of the root object?
        let k = end;
        while (k < len && (text[k] === " " || text[k] === "\n" || text[k] === "\r" || text[k] === "\t")) k++;
        if (text[k] === ":") lastKey = text.slice(i + 1, end - 1);
      }
      i = end;
      continue;
    }
    if (c === 123 || c === 91) {
      // { or [
      depth++;
      if (!inFeatures && c === 91 && depth === 2 && lastKey === "features") {
        inFeatures = true;
        featuresDepth = depth;
      } else if (inFeatures && depth === featuresDepth + 1) {
        element++;
        if (element === index) elementStart = i;
      }
    } else if (c === 125 || c === 93) {
      // } or ]
      if (inFeatures && depth === featuresDepth + 1 && element === index && elementStart >= 0) {
        return { from: elementStart, to: i + 1 };
      }
      if (inFeatures && depth === featuresDepth) return null;
      depth--;
    }
    i++;
  }
  return null;
}
