import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { convertFile } from "../src/lib/convert";
import { computeStats, filterByFolders, findFeatureRange } from "../src/lib/geojson";
import { parseXmlXmldom } from "../src/lib/xml";
import { ConvertError } from "../src/lib/types";

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, "fixtures", name)));
const convert = (name: string, bytes = fixture(name)) => convertFile(bytes, name, parseXmlXmldom);

describe("KML points", () => {
  const { geojson, warnings, sourceKind } = convert("points.kml");

  it("produces a FeatureCollection of points", () => {
    expect(sourceKind).toBe("kml");
    expect(geojson.type).toBe("FeatureCollection");
    expect(geojson.features).toHaveLength(2);
    expect(geojson.features.every((f) => f.geometry?.type === "Point")).toBe(true);
    expect(warnings).toEqual([]);
  });

  it("keeps name, description and altitude", () => {
    const [summit, trailhead] = geojson.features;
    expect(summit.properties).toMatchObject({
      name: "Summit",
      description: "Highest point on the ridge",
    });
    expect(summit.geometry).toEqual({ type: "Point", coordinates: [-105.6162, 40.2549, 4345] });
    expect(trailhead.geometry).toEqual({ type: "Point", coordinates: [-105.58, 40.27] });
  });

  it("converts KML aabbggrr icon colour to CSS hex", () => {
    expect(geojson.features[0].properties?.["icon-color"]).toBe("#ff0000");
  });

  it("does not add a folder property to features outside folders", () => {
    expect(geojson.features[0].properties).not.toHaveProperty("folder");
  });
});

describe("KML polygon", () => {
  const { geojson } = convert("polygon.kml");
  const f = geojson.features[0];

  it("produces a closed polygon ring with altitude", () => {
    expect(f.geometry?.type).toBe("Polygon");
    const ring = (f.geometry as GeoJSON.Polygon).coordinates[0];
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual([-122, 37, 10]);
    expect(ring[0]).toEqual(ring[4]);
  });

  it("carries stroke and fill styles", () => {
    expect(f.properties).toMatchObject({
      stroke: "#00aa00",
      "stroke-width": 3,
      fill: "#00ff00",
    });
    expect(f.properties?.["fill-opacity"]).toBeCloseTo(127 / 255);
  });
});

describe("ExtendedData", () => {
  const { geojson } = convert("extended.kml");
  const props = geojson.features[0].properties!;

  it("flattens Data and SchemaData into properties", () => {
    expect(props.status).toBe("active");
    expect(props.height_m).toBe("42");
    expect(props.capacity).toBe(12); // typed via <Schema> SimpleField type="int"
    expect(props.operator).toBe("Northwind");
  });

  it("keeps HTML descriptions verbatim (rendering is the UI's job)", () => {
    expect(props.description).toContain("<script>");
  });
});

describe("nested folders and unsupported elements", () => {
  const { geojson, warnings } = convert("folders.kml");
  const byName = Object.fromEntries(geojson.features.map((f) => [f.properties?.name, f]));

  it("tags each feature with its folder path", () => {
    expect(byName.Loose.properties).not.toHaveProperty("folder");
    expect(byName.Ridge.properties?.folder).toBe("Trails");
    expect(byName.Washout.properties?.folder).toBe("Trails / Closed");
  });

  it("keeps placemarks with no geometry as null geometry", () => {
    expect(byName["No geometry"].geometry).toBeNull();
  });

  it("drops GroundOverlay and NetworkLink features from the output", () => {
    expect(Object.keys(byName).sort()).toEqual(["Loose", "No geometry", "Ridge", "Washout"]);
  });

  it("warns about everything it skipped", () => {
    const kinds = Object.fromEntries(warnings.map((w) => [w.kind, w.count]));
    expect(kinds).toEqual({
      NetworkLink: 1,
      GroundOverlay: 1,
      ScreenOverlay: 1,
      "gx:Tour": 1,
      NullGeometry: 1,
    });
  });

  it("builds a nested layer list with counts", () => {
    const stats = computeStats(geojson);
    expect(stats.layers.map((l) => [l.key, l.depth, l.count, l.total])).toEqual([
      ["Trails", 0, 1, 3],
      ["Trails / Closed", 1, 2, 2],
      ["", 0, 1, 1],
    ]);
    expect(stats.geometryTypes).toEqual({ Point: 1, LineString: 2, "No geometry": 1 });
    expect(stats.bounds).toEqual([1, 1, 4, 4]);
  });

  it("filters to visible folders for export", () => {
    const out = filterByFolders(geojson, new Set(["Trails"]));
    expect(out.features.map((f) => f.properties?.name)).toEqual(["Ridge"]);
  });
});

describe("KMZ", () => {
  const docKml = fixture("folders.kml");
  const otherKml = fixture("points.kml");

  it("converts doc.kml from the archive and ignores images", () => {
    const kmz = zipSync({
      "a-first.kml": otherKml,
      "doc.kml": docKml,
      "files/scan.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });
    const res = convertFile(kmz, "survey.kmz", parseXmlXmldom);
    expect(res.sourceKind).toBe("kmz");
    expect(res.mainEntry).toBe("doc.kml");
    expect(res.geojson.features.map((f) => f.properties?.name)).toContain("Washout");
    expect(res.warnings.find((w) => w.kind === "ExtraKml")?.message).toContain("a-first.kml");
  });

  it("falls back to the first .kml when there is no doc.kml", () => {
    const kmz = zipSync({ "images/x.jpg": new Uint8Array(3), "layers/points.kml": otherKml });
    const res = convertFile(kmz, "x.kmz", parseXmlXmldom);
    expect(res.mainEntry).toBe("layers/points.kml");
    expect(res.geojson.features).toHaveLength(2);
  });

  it("errors clearly when the archive has no KML", () => {
    const kmz = zipSync({ "readme.txt": strToU8("hello") });
    expect(() => convertFile(kmz, "empty.kmz", parseXmlXmldom)).toThrow(/doesn't contain a KML/);
  });

  it("errors clearly on a .kmz that isn't a zip", () => {
    expect(() => convertFile(strToU8("not a zip"), "bad.kmz", parseXmlXmldom)).toThrow(/no zip header/);
  });

  it("errors clearly on a corrupt zip", () => {
    const kmz = zipSync({ "doc.kml": docKml });
    const corrupt = kmz.slice(0, 40);
    expect(() => convertFile(corrupt, "corrupt.kmz", parseXmlXmldom)).toThrow(ConvertError);
  });
});

describe("errors and other inputs", () => {
  it("rejects malformed KML", () => {
    expect(() => convert("malformed.kml")).toThrow(/malformed/);
  });

  it("rejects empty files", () => {
    expect(() => convertFile(new Uint8Array(0), "empty.kml", parseXmlXmldom)).toThrow(/empty/);
    expect(() => convertFile(strToU8("   \n"), "blank.kml", parseXmlXmldom)).toThrow(/whitespace/);
  });

  it("rejects XML that isn't KML", () => {
    expect(() => convertFile(strToU8("<gpx><trk/></gpx>"), "x.kml", parseXmlXmldom)).toThrow(
      /doesn't look like KML/,
    );
  });

  it("loads GeoJSON directly and wraps a bare Feature", () => {
    const feature = { type: "Feature", properties: { a: 1 }, geometry: { type: "Point", coordinates: [0, 0] } };
    const res = convertFile(strToU8(JSON.stringify(feature)), "f.geojson", parseXmlXmldom);
    expect(res.sourceKind).toBe("geojson");
    expect(res.geojson).toEqual({ type: "FeatureCollection", features: [feature] });
  });

  it("rejects JSON that isn't GeoJSON", () => {
    expect(() => convertFile(strToU8('{"hello":"world"}'), "x.json", parseXmlXmldom)).toThrow(/isn't GeoJSON/);
    expect(() => convertFile(strToU8("{oops"), "x.json", parseXmlXmldom)).toThrow(/malformed/);
  });

  it("decodes ISO-8859-1 KML using its XML declaration", () => {
    const head = '<?xml version="1.0" encoding="ISO-8859-1"?><kml><Placemark><name>Caf';
    const tail = "</name><Point><coordinates>0,0</coordinates></Point></Placemark></kml>";
    const bytes = new Uint8Array([...strToU8(head), 0xe9, ...strToU8(tail)]);
    const res = convertFile(bytes, "latin.kml", parseXmlXmldom);
    expect(res.geojson.features[0].properties?.name).toBe("Café");
  });
});

describe("findFeatureRange", () => {
  it("finds features in pretty and compact JSON", () => {
    const fc = {
      type: "FeatureCollection",
      bbox: [0, 0, 1, 1],
      features: [
        { type: "Feature", properties: { s: 'a "}{" b' }, geometry: null },
        { type: "Feature", properties: { n: 2 }, geometry: { type: "Point", coordinates: [1, 1] } },
      ],
    };
    for (const text of [JSON.stringify(fc), JSON.stringify(fc, null, 2)]) {
      const r = findFeatureRange(text, 1)!;
      expect(JSON.parse(text.slice(r.from, r.to))).toEqual(fc.features[1]);
      const r0 = findFeatureRange(text, 0)!;
      expect(JSON.parse(text.slice(r0.from, r0.to))).toEqual(fc.features[0]);
      expect(findFeatureRange(text, 2)).toBeNull();
    }
  });
});
