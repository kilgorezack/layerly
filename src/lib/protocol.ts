import type { ConversionWarning, DataStats, SourceKind } from "./types";

export type WorkerRequest =
  | { type: "convert"; id: number; name: string; buffer: ArrayBuffer }
  | { type: "filter"; id: number; bytes: Uint8Array; visible: string[] };

export interface ConvertedMessage {
  type: "converted";
  id: number;
  /** UTF-8 GeoJSON, transferred (not copied) from the worker. */
  bytes: Uint8Array;
  stats: DataStats;
  warnings: ConversionWarning[];
  sourceKind: SourceKind;
  mainEntry?: string;
}

export type WorkerResponse =
  | ConvertedMessage
  | { type: "filtered"; id: number; bytes: Uint8Array; count: number }
  | { type: "progress"; id: number; stage: string }
  | { type: "error"; id: number; message: string; known: boolean };
