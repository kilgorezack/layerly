<p align="center">
  <img src="src/assets/wordmark.svg" alt="Layerly" width="260">
</p>

# Layerly

**Peel back the layers on your map data.**

Layerly converts KMZ and KML files to GeoJSON and shows them on a map, with the GeoJSON in an editor beside it. Everything runs in your browser. There's no backend, nothing is uploaded, and your files never leave your device.

- **Drop a file anywhere** (or use the picker): `.kmz`, `.kml`, plus `.geojson` / `.json` so it also works as a plain GeoJSON viewer.
- **KMZ aware**: unzips the archive, converts `doc.kml` (or the first `.kml` if there's no `doc.kml`), and never decompresses embedded images.
- **Faithful conversion**: names, descriptions, `ExtendedData` (including typed `SchemaData`), KML styles (stroke, fill, icon colour) and altitude are all kept. The KML folder hierarchy is saved on each feature as a `folder` property, e.g. `"Trails / Closed"`.
- **Layers panel**: KML folders become toggleable layers with feature counts. Hiding a layer only changes the map, unless you choose **Download ▾ → Visible layers only**.
- **Click to inspect**: clicking a feature opens a popup with its properties (HTML descriptions are sanitised) and highlights that feature in the JSON.
- **Live editing**: edit the GeoJSON and the map updates. Invalid JSON shows an inline error and the map keeps the last valid version.
- **Honest about gaps**: NetworkLinks, GroundOverlays, ScreenOverlays, PhotoOverlays, `gx:Tour`s and 3D Models can't be represented in GeoJSON. Layerly lists what it skipped in a banner instead of dropping it silently.
- **Basemaps**: Esri World Imagery (default) and OpenStreetMap. No API keys.
- **Shareable view**: the map position syncs to the URL as `#map=zoom/lat/lng`, like geojson.io.
- **Big files**: conversion runs in a Web Worker. Results over 5 MB open as a read-only preview in the editor; Download and Copy still give you the full data.

## Local development

Requires Node.js 20.19+ (or 22.12+).

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

```bash
npm test           # Vitest unit tests (converter, formatting, sanitiser)
npm run build      # type-check + production build to dist/
npm run preview    # serve dist/ locally
node scripts/make-sample.mjs   # regenerate public/sample/layerly-sample.kmz
```

## Deploying to Vercel

Layerly is a static Vite site, so Vercel detects it automatically and you don't need a `vercel.json`. Settings if you're asked: framework **Vite**, build command `npm run build`, output directory `dist`. No environment variables are needed.

**Option A: Git import**

1. Push this repo to GitHub, GitLab or Bitbucket.
2. In Vercel, choose **Add New… → Project** and import the repo.
3. Keep the detected Vite settings and click **Deploy**.

**Option B: Vercel CLI**

```bash
npm i -g vercel
vercel            # first run links the project and creates a preview deployment
vercel --prod     # production deployment
```

After the first deploy, consider changing `og:image` / `twitter:image` in `index.html` to an absolute URL on your domain (e.g. `https://your-domain/og-image.png`). Some link unfurlers ignore relative image URLs.

## How it works

| Piece | Library |
| --- | --- |
| Map | [MapLibre GL JS](https://maplibre.org/) |
| JSON editor | [CodeMirror 6](https://codemirror.net/) (JSON mode, folding, lint) |
| Unzipping KMZ | [fflate](https://github.com/101arrowz/fflate) |
| KML → GeoJSON | [@tmcw/togeojson](https://github.com/placemark/togeojson) |

The flow:

1. The file's bytes go to a Web Worker (`src/worker.ts`). Its format is detected from its content (zip magic bytes, a leading `<` or `{`) before its extension, so misnamed files still work.
2. The worker unzips the KMZ if needed, parses the KML, runs `kmlWithFolders`, flattens the folder tree into `folder` properties, and counts any unsupported elements.
3. The worker sends the GeoJSON back as UTF-8 bytes (transferred, not copied). MapLibre loads it from a blob URL in its own worker, so the main thread never parses large files.

The browser's `DOMParser` isn't available inside Web Workers, so the worker parses with [`@xmldom/xmldom`](https://github.com/xmldom/xmldom), a standards-based DOM that togeojson supports. If a worker can't start, Layerly falls back to converting on the main thread with the native `DOMParser`. The tests run the fixtures through both parsers.

Source layout:

```
src/
  lib/        converter, GeoJSON helpers, worker protocol (no DOM/UI code)
  ui/         map, editor, layers panel, popup
  main.ts     app wiring and state
  worker.ts   conversion worker
test/         Vitest specs + KML fixtures
scripts/      sample KMZ generator
```

## Privacy

Layerly has no server. The only network requests are for basemap tiles (Esri / OpenStreetMap) and, if you click it, the bundled sample file. Your KMZ, KML and GeoJSON data stays in the browser tab.
