import { convertFile, parseGeoJSONText } from "./convert";
import { stringifyGeoJSON } from "./stringify";
import { computeStats, filterByFolders } from "./geojson";
import type { ConvertedMessage, WorkerRequest, WorkerResponse } from "./protocol";
import { ConvertError } from "./types";
import { parseXmlNative } from "./xml-native";

type Pending = {
  resolve: (msg: WorkerResponse) => void;
  reject: (e: Error) => void;
  onProgress?: (stage: string) => void;
};

/**
 * Runs conversion off the main thread. If a worker can't be created (very old
 * browser, CSP), falls back to converting on the main thread with the
 * browser's native DOMParser.
 */
export class ConverterClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor() {
    try {
      this.worker = new Worker(new URL("../worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => this.handle(ev.data);
      this.worker.onerror = (ev) => {
        ev.preventDefault();
        this.failAll(new Error(ev.message || "The conversion worker crashed."));
      };
    } catch {
      this.worker = null;
    }
  }

  private handle(msg: WorkerResponse) {
    const p = this.pending.get(msg.id);
    if (!p) return;
    if (msg.type === "progress") {
      p.onProgress?.(msg.stage);
      return;
    }
    this.pending.delete(msg.id);
    if (msg.type === "error") p.reject(msg.known ? new ConvertError(msg.message) : new Error(msg.message));
    else p.resolve(msg);
  }

  private failAll(err: Error) {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  private request(req: WorkerRequest, transfer: Transferable[], onProgress?: (s: string) => void) {
    return new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject, onProgress });
      this.worker!.postMessage(req, transfer);
    });
  }

  async convert(file: File, onProgress?: (stage: string) => void): Promise<ConvertedMessage> {
    onProgress?.("Reading file…");
    const buffer = await file.arrayBuffer();
    onProgress?.(/\.kmz$/i.test(file.name) ? "Unzipping & converting…" : "Converting…");
    if (this.worker) {
      const msg = await this.request(
        { type: "convert", id: this.nextId++, name: file.name, buffer },
        [buffer],
        onProgress,
      );
      return msg as ConvertedMessage;
    }
    await new Promise((r) => setTimeout(r, 30)); // let the spinner paint
    const res = convertFile(new Uint8Array(buffer), file.name, parseXmlNative);
    return {
      type: "converted",
      id: 0,
      bytes: new TextEncoder().encode(stringifyGeoJSON(res.geojson)),
      stats: computeStats(res.geojson),
      warnings: res.warnings,
      sourceKind: res.sourceKind,
      mainEntry: res.mainEntry,
    };
  }

  async filter(bytes: Uint8Array, visible: string[]): Promise<{ bytes: Uint8Array; count: number }> {
    if (this.worker) {
      const msg = await this.request({ type: "filter", id: this.nextId++, bytes, visible }, []);
      if (msg.type !== "filtered") throw new Error("Unexpected worker response");
      return msg;
    }
    const fc = filterByFolders(parseGeoJSONText(new TextDecoder().decode(bytes)), new Set(visible));
    return { bytes: new TextEncoder().encode(stringifyGeoJSON(fc)), count: fc.features.length };
  }
}
