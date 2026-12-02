import type { Feature, FeatureCollection, Geometry } from "geojson";

export type AnyFeature = Feature<Geometry | null>;
export type AnyFeatureCollection = FeatureCollection<Geometry | null>;

/** Parses XML text into a DOM document. Must throw ConvertError on malformed input. */
export type ParseXml = (text: string) => Document;

export type SourceKind = "kml" | "kmz" | "geojson";

export interface ConversionWarning {
  /** Stable identifier, e.g. "NetworkLink". */
  kind: string;
  count: number;
  message: string;
}

export interface ConvertResult {
  geojson: AnyFeatureCollection;
  warnings: ConversionWarning[];
  sourceKind: SourceKind;
  /** For KMZ: the path of the KML file inside the archive that was converted. */
  mainEntry?: string;
}

export interface LayerInfo {
  /** Full folder path, e.g. "Trails / Closed". Empty string = features with no folder. */
  key: string;
  /** Display name (last path segment). */
  name: string;
  depth: number;
  parentKey: string | null;
  /** Features directly in this folder. */
  count: number;
  /** Features in this folder and all sub-folders. */
  total: number;
}

export interface DataStats {
  featureCount: number;
  geometryTypes: Record<string, number>;
  /** [west, south, east, north], or null when nothing has coordinates. */
  bounds: [number, number, number, number] | null;
  layers: LayerInfo[];
}

export class ConvertError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConvertError";
  }
}

/** Separator used to join KML folder names into the `folder` property. */
export const FOLDER_SEP = " / ";
