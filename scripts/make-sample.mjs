// Builds public/sample/layerly-sample.kmz: a small, made-up trail map with
// nested folders, KML styles and ExtendedData. Run: node scripts/make-sample.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";

const c = (pts) => pts.map(([x, y, z]) => (z === undefined ? `${x},${y}` : `${x},${y},${z}`)).join(" ");
const ring = (cx, cy, rx, ry, n = 18, wobble = 0.12) =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((i % n) / n) * Math.PI * 2;
    const w = 1 + Math.sin(a * 3) * wobble;
    return [+(cx + Math.cos(a) * rx * w).toFixed(5), +(cy + Math.sin(a) * ry * w).toFixed(5)];
  });

const placemark = (name, style, geom, data = {}, desc) => `
      <Placemark>
        <name>${name}</name>${desc ? `\n        <description><![CDATA[${desc}]]></description>` : ""}
        <styleUrl>#${style}</styleUrl>${
          Object.keys(data).length
            ? `\n        <ExtendedData>${Object.entries(data)
                .map(([k, v]) => `<Data name="${k}"><value>${v}</value></Data>`)
                .join("")}</ExtendedData>`
            : ""
        }
        ${geom}
      </Placemark>`;

const point = (x, y, z) => `<Point><coordinates>${c([[x, y, z]])}</coordinates></Point>`;
const line = (pts) => `<LineString><tessellate>1</tessellate><coordinates>${c(pts)}</coordinates></LineString>`;
const poly = (pts) =>
  `<Polygon><outerBoundaryIs><LinearRing><coordinates>${c(pts)}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;

const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
  <Document>
    <name>Layerly sample: Glacier Basin trails</name>
    <description>Made-up sample data for trying Layerly. Geometry is approximate.</description>
    <Style id="trail"><LineStyle><color>ff2fb9e9</color><width>3</width></LineStyle></Style>
    <Style id="trail-closed"><LineStyle><color>ff2b39d9</color><width>3</width></LineStyle></Style>
    <Style id="lake"><LineStyle><color>ffd8b04a</color><width>1.5</width></LineStyle><PolyStyle><color>8cd8b04a</color></PolyStyle></Style>
    <Style id="zone"><LineStyle><color>ff24a0ef</color><width>2</width></LineStyle><PolyStyle><color>4024a0ef</color></PolyStyle></Style>
    <Style id="poi"><IconStyle><color>ff24a0ef</color></IconStyle></Style>
    <Style id="camp"><IconStyle><color>ff807a1f</color></IconStyle></Style>
    <Folder>
      <name>Trails</name>${placemark(
        "Lake Loop",
        "trail",
        line([[-105.6455, 40.3125, 2888], [-105.6475, 40.3110, 2895], [-105.6512, 40.3098, 2930], [-105.6545, 40.3105, 2975], [-105.6588, 40.3093, 3040], [-105.6612, 40.3068, 3105]]),
        { difficulty: "moderate", length_km: "1.9", surface: "dirt" },
      )}${placemark(
        "Ridge Spur",
        "trail",
        line([[-105.6612, 40.3068, 3105], [-105.6655, 40.3049, 3170], [-105.6702, 40.3041, 3236], [-105.6748, 40.3022, 3301]]),
        { difficulty: "strenuous", length_km: "1.4", surface: "talus" },
      )}
      <Folder>
        <name>Closed for season</name>${placemark(
          "Upper Basin Cutoff",
          "trail-closed",
          line([[-105.6588, 40.3093, 3040], [-105.6601, 40.3125, 3090], [-105.6629, 40.3151, 3142]]),
          { reason: "snowpack", reopens: "2027-06-15" },
        )}
      </Folder>
    </Folder>
    <Folder>
      <name>Water</name>${placemark("Bear Lake", "lake", poly(ring(-105.6455, 40.3134, 0.0019, 0.0011)), { area_ha: "4.2" })}${placemark(
        "Nymph Lake",
        "lake",
        poly(ring(-105.6535, 40.3092, 0.0009, 0.0006, 14, 0.18)),
        { area_ha: "0.9" },
      )}
    </Folder>
    <Folder>
      <name>Points of interest</name>${placemark(
        "Trailhead",
        "poi",
        point(-105.6448, 40.3118, 2880),
        { parking: "yes", restrooms: "yes" },
        "<b>Main trailhead.</b> Shuttle stop every 15 minutes in summer.",
      )}${placemark("Overlook", "poi", point(-105.6702, 40.3041, 3236), { elevation_m: "3236" }, "Panoramic view of the basin.")}
      <Folder>
        <name>Campsites</name>${placemark("Site A", "camp", point(-105.6562, 40.3080, 3010), { sites: "4", permit: "required" })}${placemark(
          "Site B",
          "camp",
          point(-105.6623, 40.3055, 3120),
          { sites: "2", permit: "required" },
        )}
      </Folder>
    </Folder>
    <Folder>
      <name>Management zones</name>${placemark(
        "Wildlife closure",
        "zone",
        poly([[-105.6680, 40.3110], [-105.6620, 40.3128], [-105.6600, 40.3170], [-105.6680, 40.3180], [-105.6715, 40.3140], [-105.6680, 40.3110]]),
        { status: "seasonal", agency: "Sample Parks Dept." },
      )}
    </Folder>
  </Document>
</kml>
`;

// A KMZ normally bundles icons/images alongside doc.kml; include a tiny one to show it's ignored.
const png = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=="),
  (ch) => ch.charCodeAt(0),
);
mkdirSync("public/sample", { recursive: true });
writeFileSync("public/sample/layerly-sample.kmz", zipSync({ "doc.kml": strToU8(kml), "files/icon.png": png }));
console.log("wrote public/sample/layerly-sample.kmz");
