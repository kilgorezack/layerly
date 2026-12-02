/// <reference lib="webworker" />
import { stringifyGeoJSON } from "./lib/stringify";
import { convertFile, parseGeoJSONText } from "./lib/convert";
import { computeStats, filterByFolders } from "./lib/geojson";
import { parseXmlXmldom } from "./lib/xml";
import type { WorkerRequest, WorkerResponse } from "./lib/protocol";

const post = (msg: WorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);
const encoder = new TextEncoder();

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    if (req.type === "convert") {
      const res = convertFile(new Uint8Array(req.buffer), req.name, parseXmlXmldom);
      post({ type: "progress", id: req.id, stage: "Formatting GeoJSON…" });
      const bytes = encoder.encode(stringifyGeoJSON(res.geojson));
      post(
        {
          type: "converted",
          id: req.id,
          bytes,
          stats: computeStats(res.geojson),
          warnings: res.warnings,
          sourceKind: res.sourceKind,
          mainEntry: res.mainEntry,
        },
        [bytes.buffer],
      );
    } else if (req.type === "filter") {
      const text = new TextDecoder().decode(req.bytes);
      const fc = filterByFolders(parseGeoJSONText(text), new Set(req.visible));
      const bytes = encoder.encode(stringifyGeoJSON(fc));
      post({ type: "filtered", id: req.id, bytes, count: fc.features.length }, [bytes.buffer]);
    }
  } catch (e) {
    post({
      type: "error",
      id: req.id,
      message: e instanceof Error ? e.message : String(e),
      known: e instanceof Error && e.name === "ConvertError",
    });
  }
};
