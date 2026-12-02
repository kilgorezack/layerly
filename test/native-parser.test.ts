// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { convertFile } from "../src/lib/convert";
import { parseXmlNative } from "../src/lib/xml";

const fixture = (name: string) => new Uint8Array(readFileSync(join(__dirname, "fixtures", name)));

describe("browser DOMParser path (main-thread fallback)", () => {
  it("converts nested folders the same way as the worker parser", () => {
    const { geojson, warnings } = convertFile(fixture("folders.kml"), "folders.kml", parseXmlNative);
    expect(geojson.features.map((f) => [f.properties?.name, f.properties?.folder])).toEqual([
      ["Loose", undefined],
      ["Ridge", "Trails"],
      ["Washout", "Trails / Closed"],
      ["No geometry", "Trails / Closed"],
    ]);
    expect(warnings.map((w) => w.kind)).toContain("GroundOverlay");
  });

  it("reports malformed KML", () => {
    expect(() => convertFile(fixture("malformed.kml"), "malformed.kml", parseXmlNative)).toThrow(/malformed/);
  });
});
