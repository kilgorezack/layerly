import * as maplibregl from "maplibre-gl";
import {
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type MapGeoJSONFeature,
  type StyleSpecification,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre 6 loads its tile worker from a URL it computes at runtime, which
// bundlers can't see. Import the self-contained worker as an asset and register it.
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { AnyFeatureCollection } from "../lib/types";
import { buildPopup } from "./popup";

maplibregl.setWorkerUrl(maplibreWorkerUrl);

export type Basemap = "satellite" | "osm";

const SRC = "layerly-data";
const ACCENT = "#ff5a1f";
const POLY: FilterSpecification = ["in", ["geometry-type"], ["literal", ["Polygon", "MultiPolygon"]]];
const LINE: FilterSpecification = [
  "in",
  ["geometry-type"],
  ["literal", ["LineString", "MultiLineString", "Polygon", "MultiPolygon"]],
];
const POINT: FilterSpecification = ["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]];

const selected = ["boolean", ["feature-state", "selected"], false] as ExpressionSpecification;
const color = (...props: string[]): ExpressionSpecification =>
  ["to-color", ...props.map((p) => ["get", p]), ACCENT] as unknown as ExpressionSpecification;
const num = (prop: string, fallback: number): ExpressionSpecification => [
  "case",
  ["==", ["typeof", ["get", prop]], "number"],
  ["get", prop],
  fallback,
];

const radiusFactor: ExpressionSpecification = [
  "*",
  ["case", selected, 1.45, 1],
  ["min", 2, ["max", 0.6, num("icon-scale", 1)]],
];

const DATA_LAYERS: { id: string; base: FilterSpecification }[] = [
  { id: "data-fill", base: POLY },
  { id: "data-line-casing", base: LINE },
  { id: "data-line", base: LINE },
  { id: "data-point", base: POINT },
];

function initialStyle(basemap: Basemap): StyleSpecification {
  return {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
      },
      satellite: {
        type: "raster",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        ],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community",
      },
      [SRC]: { type: "geojson", data: { type: "FeatureCollection", features: [] }, generateId: true },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": "#20242b" } },
      {
        id: "osm",
        type: "raster",
        source: "osm",
        layout: { visibility: basemap === "osm" ? "visible" : "none" },
      },
      {
        id: "satellite",
        type: "raster",
        source: "satellite",
        layout: { visibility: basemap === "satellite" ? "visible" : "none" },
      },
      {
        id: "data-fill",
        type: "fill",
        source: SRC,
        filter: POLY,
        paint: {
          "fill-color": color("fill"),
          "fill-opacity": ["case", selected, 0.55, num("fill-opacity", 0.28)],
        },
      },
      {
        id: "data-line-casing",
        type: "line",
        source: SRC,
        filter: LINE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["case", selected, "#ffffff", "#111318"],
          "line-opacity": ["case", selected, 1, ["*", 0.45, num("stroke-opacity", 1)]],
          "line-width": ["+", ["case", selected, 6, 2.5], num("stroke-width", 2.5)],
        },
      },
      {
        id: "data-line",
        type: "line",
        source: SRC,
        filter: LINE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": color("stroke"),
          "line-opacity": ["case", selected, 1, num("stroke-opacity", 1)],
          "line-width": ["+", ["case", selected, 1.5, 0], num("stroke-width", 2.5)],
        },
      },
      {
        id: "data-point",
        type: "circle",
        source: SRC,
        filter: POINT,
        paint: {
          "circle-color": color("marker-color", "icon-color"),
          // Zoom must be the top-level input, so the per-feature factor goes in each stop.
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            2,
            ["*", 4, radiusFactor],
            10,
            ["*", 6, radiusFactor],
            16,
            ["*", 7.5, radiusFactor],
          ],
          "circle-stroke-color": ["case", selected, "#111318", "#ffffff"],
          "circle-stroke-width": ["case", selected, 3, 1.75],
        },
      },
    ],
  };
}

export interface MapViewOptions {
  basemap: Basemap;
  onFeatureClick?: (id: number, feature: MapGeoJSONFeature) => void;
  onBackgroundClick?: () => void;
}

export class MapView {
  readonly map: maplibregl.Map;
  private selectedId: number | null = null;
  private popup: maplibregl.Popup;
  private blobUrl: string | null = null;
  private folderFilter: string[] | null = null;

  constructor(container: HTMLElement, opts: MapViewOptions) {
    this.map = new maplibregl.Map({
      container,
      style: initialStyle(opts.basemap),
      center: [0, 20],
      zoom: 1.4,
      hash: "map",
      attributionControl: { compact: true },
      maxPitch: 70,
    });
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    this.map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
    this.popup = new maplibregl.Popup({ maxWidth: "340px", className: "ly-popup", focusAfterOpen: false });
    this.popup.on("close", () => this.setSelected(null));

    const interactive = DATA_LAYERS.map((l) => l.id);
    this.map.on("mousemove", (e: maplibregl.MapMouseEvent) => {
      const hit = this.featuresAt(e.point, interactive).length > 0;
      this.map.getCanvas().style.cursor = hit ? "pointer" : "";
    });
    this.map.on("click", (e: maplibregl.MapMouseEvent) => {
      const hits = this.featuresAt(e.point, interactive);
      if (!hits.length) {
        this.popup.remove();
        opts.onBackgroundClick?.();
        return;
      }
      // Prefer points over lines over polygons, i.e. the smallest target.
      const order = ["data-point", "data-line", "data-line-casing", "data-fill"];
      hits.sort((a, b) => order.indexOf(a.layer.id) - order.indexOf(b.layer.id));
      const f = hits[0];
      const id = Number(f.id);
      this.showPopup(f, e.lngLat);
      this.setSelected(id);
      opts.onFeatureClick?.(id, f);
    });

    // On phones the expanded attribution collides with the basemap switch; start it
    // collapsed (still one tap away via MapLibre's own (i) button).
    if (window.matchMedia("(max-width: 760px)").matches) {
      this.map.once("load", () =>
        container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"),
      );
    }

    new ResizeObserver(() => this.map.resize()).observe(container);
  }

  private featuresAt(point: maplibregl.Point, layers: string[]): MapGeoJSONFeature[] {
    if (!this.map.isStyleLoaded()) return [];
    const pad = 5;
    return this.map.queryRenderedFeatures(
      [
        [point.x - pad, point.y - pad],
        [point.x + pad, point.y + pad],
      ],
      { layers },
    );
  }

  private showPopup(f: MapGeoJSONFeature, at: maplibregl.LngLat) {
    const anchor =
      f.geometry.type === "Point" ? new maplibregl.LngLat(...(f.geometry.coordinates as [number, number])) : at;
    this.popup.setLngLat(anchor).setDOMContent(buildPopup(f.properties ?? {}, Number(f.id))).addTo(this.map);
  }

  private source(): GeoJSONSource | undefined {
    return this.map.getSource(SRC) as GeoJSONSource | undefined;
  }

  private whenReady(fn: () => void) {
    if (this.map.isStyleLoaded()) fn();
    else this.map.once("load", fn);
  }

  setSelected(id: number | null) {
    const src = this.source();
    if (!src) return;
    if (this.selectedId !== null) this.map.setFeatureState({ source: SRC, id: this.selectedId }, { selected: false });
    this.selectedId = id;
    if (id !== null) this.map.setFeatureState({ source: SRC, id }, { selected: true });
  }

  /**
   * Accepts a FeatureCollection, or GeoJSON bytes. Bytes are handed to
   * MapLibre's own worker via a blob URL, so large files are never parsed on
   * the main thread.
   */
  setData(data: AnyFeatureCollection | { bytes: Uint8Array }) {
    this.popup.remove();
    this.selectedId = null;
    const prevUrl = this.blobUrl;
    let payload: AnyFeatureCollection | string;
    if ("bytes" in data) {
      this.blobUrl = URL.createObjectURL(new Blob([data.bytes as BlobPart], { type: "application/geo+json" }));
      payload = this.blobUrl;
    } else {
      this.blobUrl = null;
      payload = data;
    }
    this.whenReady(() => {
      void this.source()
        ?.setData(payload as never)
        .finally(() => {
          if (prevUrl) URL.revokeObjectURL(prevUrl);
        });
    });
  }

  clear() {
    this.setData({ type: "FeatureCollection", features: [] });
    this.setFolderFilter(null);
  }

  fitBounds(b: [number, number, number, number]) {
    const [w, s, e, n] = b;
    const pad = Math.min(80, Math.round(Math.min(this.map.getContainer().clientWidth, this.map.getContainer().clientHeight) / 6));
    if (w === e && s === n) {
      this.map.flyTo({ center: [w, s], zoom: Math.max(this.map.getZoom(), 15), duration: 900 });
      return;
    }
    this.map.fitBounds(
      [
        [Math.max(-180, w), Math.max(-85, s)],
        [Math.min(180, e), Math.min(85, n)],
      ],
      { padding: pad, maxZoom: 17, duration: 900 },
    );
  }

  /** Show only features whose `folder` is in `keys` ("" = no folder). null = show everything. */
  setFolderFilter(keys: string[] | null) {
    this.folderFilter = keys;
    this.whenReady(() => {
      for (const l of DATA_LAYERS) {
        const filter = (
          keys ? ["all", l.base, ["in", ["coalesce", ["get", "folder"], ""], ["literal", keys]]] : l.base
        ) as FilterSpecification;
        this.map.setFilter(l.id, filter);
      }
      if (keys) this.popup.remove();
    });
  }

  get hasFolderFilter() {
    return this.folderFilter !== null;
  }

  setBasemap(b: Basemap) {
    this.whenReady(() => {
      this.map.setLayoutProperty("osm", "visibility", b === "osm" ? "visible" : "none");
      this.map.setLayoutProperty("satellite", "visibility", b === "satellite" ? "visible" : "none");
    });
  }
}
