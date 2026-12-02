import { describe, expect, it } from "vitest";
import { stringifyGeoJSON } from "../src/lib/stringify";

describe("stringifyGeoJSON", () => {
  const fc = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { note: "[\n 1,\n 2\n]", list: [1, 2], mixed: [1, "a"] },
        geometry: { type: "LineString", coordinates: [[-105.5, 40.25, 4345], [1e-7, -2]] },
      },
    ],
  };
  const text = stringifyGeoJSON(fc);

  it("round-trips exactly", () => {
    expect(JSON.parse(text)).toEqual(fc);
  });

  it("puts each position on one line", () => {
    expect(text).toContain("[-105.5, 40.25, 4345]");
    expect(text).toContain("[1e-7, -2]");
  });

  it("leaves mixed arrays expanded", () => {
    expect(text).toMatch(/"mixed": \[\n\s+1,\n\s+"a"\n\s+\]/);
  });
});
