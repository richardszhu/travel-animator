# Travel Animator

Turn a trip into an animated travel-map video, in the spirit of Mapimator Studio and other flight-map makers.
It covers every travel mode: flights, helicopters, trains, subways, trams, buses, cars, motorcycles, bikes, walking, ferries and cruises.

- **Build routes in the UI**: search places, reorder stops, pick a mode per leg, or click the map to drop stops.
- **Or paste JSON**: the JSON tab accepts a route file and reports clear validation errors.
- **Real routes**: car, bus, tram and motorcycle legs follow real roads. Bike legs follow cycle routes and walking legs follow footpaths (OSRM).
  Ferries follow the ferry lines mapped in OpenStreetMap. Flights draw great-circle arcs that cross the antimeridian cleanly.
- **Export video**: frame-by-frame rendering waits for map tiles on every frame, so the output never stutters. Encoding uses
  WebCodecs and produces **MP4 (H.264)**, or **WebM (VP9)** where H.264 isn't available. Supported sizes are 16:9, 9:16, 1:1 and 4:5, from 720p to 4K, at 24, 30 or 60 fps.
- **CLI rendering**: `npm run render -- route.json` renders a video headlessly.

![The Travel Animator app: route editor on the left, map preview on the right](docs/images/app.jpg)

| Default map style | Satellite globe, pins and top-down vehicles |
|---|---|
| ![Subway through central London](docs/images/light-london.jpg) | ![Eurostar from London to Paris](docs/images/sat-eurostar.jpg) |
| ![Ferry from Nice to Corsica on the real ferry line](docs/images/light-ferry.jpg) | ![Flight from Rome to Tokyo on the globe](docs/images/sat-flight.jpg) |
| ![Flight from Osaka to Honolulu across the Pacific](docs/images/light-pacific.jpg) | ![Train from Tokyo to Kyoto](docs/images/sat-kyoto.jpg) |

## Quick start

```bash
npm install
npm run dev          # open http://localhost:5173
```

The app opens with a sample 13-leg trip (London → Paris → Riviera → Rome → Japan → Hawaiʻi) that uses 10 different modes.
Press **▶** to preview it and **Export video** to render it.

### Render from the command line

```bash
npm run render -- examples/world-tour.json                        # → out/world-tour.mp4
npm run render -- examples/world-tour.json --resolution 720 --speed 1.5
npm run render -- my-trip.json --aspect 9:16 --style dark -o reel.mp4
npm run render -- my-trip.json --frame 30 -o still.png            # one frame as PNG
```

The CLI uses your installed Google Chrome for H.264. If Chrome isn't installed, it falls back to Playwright's Chromium,
which outputs WebM; run `npx playwright install chromium` once in that case. On this machine a 1080p30 video renders at about 20–25 fps.

## Route JSON format

One stop per line, each with the same explicit fields, so a route can be checked by reading down the list:

```jsonc
{
  "title": "Around the World",
  "settings": {                                   // only what differs from the defaults
    "mapStyle": "satellite",
    "markerStyle": "pin"
  },
  "stops": [
    { "name": "London", "lat": 51.507, "lng": -0.128 },
    { "mode": "train", "name": "Paris", "lat": 48.857, "lng": 2.352, "via": [[1.81, 50.93]] },   // through the Channel Tunnel
    { "mode": "flight", "name": "Tokyo", "query": "Tokyo, Japan" },                              // no coordinates: looked up
    { "mode": "train", "name": "Kyoto", "lat": 35.012, "lng": 135.768 }
  ]
}
```

Give `lat`/`lng` whenever you can: a place looked up by name can land in the wrong spot (there are three Queenstowns).
The app's JSON tab and **Download** write routes in this layout.

A stop's `mode` is **how you travelled to it**, so the first stop has no mode.

| Stop field | Meaning |
|---|---|
| `name` | Label shown on the map |
| `lat`, `lng` / `coords` | Position; `coords` is `[lng, lat]` |
| `query` | Place to look up when no coordinates are given (Photon / OSM geocoder) |
| `mode` | `flight` `helicopter` `train` `subway` `tram` `bus` `car` `motorcycle` `bike` `walk` `ferry` `cruise`, plus aliases such as `plane`, `metro`, `tube`, `taxi`, `boat`, `bicycle`, `coach` |
| `path` | Overrides the line shape: `auto` `arc` `straight` `curve` `road` `bike` `foot` `sea` |
| `via` | `[[lng, lat], …]` intermediate points; road legs are routed through them and curves are splined through them |
| `geometry` | `[[lng, lat], …]` exact line to draw, with no routing |
| `duration` | Seconds to animate the leg into this stop |
| `dwell` | Seconds to pause after arriving |
| `color` | Line colour override |
| `hideLabel` | `true` hides the stop's label |
| `layover` | `true` for a place you only passed through, such as an airport connection: a smaller hollow marker, a label tagged "layover" and a brief pause |

| Setting | Values (default) |
|---|---|
| `aspect` | `16:9` `9:16` `1:1` `4:5` |
| `resolution` | `720` `1080` `1440` `2160`; this is the short side (`1080`) |
| `fps` | `24` `30` `60` (`30`) |
| `mapStyle` | `liberty` `bright` `positron` `dark` `fiord` `satellite` |
| `projection` | `globe` `mercator` |
| `camera` | `follow` (tracks the vehicle and zooms out mid-leg), `leg` (frames each leg), `overview` (whole trip) |
| `speed` | `0.1`–`10` (`1`) |
| `pitch` | `0`–`60` degrees of camera tilt |
| `lineWidth`, `iconScale` | Look of lines and icons |
| `intro`, `outro` | Seconds to hold the overview at the start and end |
| `units` | `km` `mi` |
| `stopZoom` | Minimum zoom at every departure and arrival so each stop is readable (default `5`; `0` only frames the leg) |
| `markerStyle` | `dot` or `pin` (red map pins with labels underneath) |
| `vehicleStyle` | `badge` (emoji in a circle), `topdown` (flat shapes seen from above) or `3d` (low-poly 3D plane, bus, car, train and ferry that turn with the route; the plane climbs above its shadow). Other modes use badges |
| `modeStyles` | Per-mode overrides, e.g. `{"flight": {"color": "#8ec5ff", "dash": "twotone"}}`; dash is `solid`, `dashed`, `dotted` or `twotone` (coloured line with a white dashed centre) |
| `showLabels` `showTitle` `showLegInfo` `showStats` `showUpcoming` | Toggle overlays |

In the JSON tab, **Copy baked** copies the route with every coordinate and road/ferry geometry written in, so it renders later
with no network lookups other than map tiles.

## Default path per mode

| Mode | Default path |
|---|---|
| car, bus, tram, motorcycle | `road`: real roads |
| bike | `bike`: cycle network |
| walk | `foot`: footpaths |
| ferry, cruise | `sea`: OSM ferry lines; falls back to a curve when none is mapped (e.g. ocean crossings) |
| flight | `arc`: great circle with a slight bow |
| helicopter | `straight` |
| train, subway | `curve`: no free public rail router exists, so add `via` points to trace the line (see the sample's Eurostar and Tokaidō legs) |

## How it works

- `src/trip.ts` validates JSON, geocodes stops and builds each leg's geometry.
- `src/engine/timeline.ts` is a pure, deterministic function from time to camera, vehicle position, label reveal and so on.
  Its unit tests check, for example, that the camera never jumps between frames.
- `src/engine/stage.ts` holds a MapLibre map at a fixed logical size (short side 540 px) rendered at a `pixelRatio` that matches the
  output resolution. Route lines are MapLibre layers, so they wrap correctly on the globe. Vehicles, labels and captions are drawn on a 2D overlay.
- `src/engine/exporter.ts` renders every frame, waits for MapLibre's `idle` event, composites the frame and encodes it with mediabunny (WebCodecs).
- `scripts/render.ts` starts Vite, opens `/?headless` in headless Chrome and saves the download.

## Data sources

Map tiles come from OpenFreeMap (OpenMapTiles schema, © OpenStreetMap contributors); the satellite style uses Esri World Imagery.
Geocoding uses Photon (komoot) and routing uses the OSRM servers at routing.openstreetmap.de. All of them are free, public services with fair-use limits.
Results are cached in `localStorage`. Attribution is drawn into every video.

## Scripts

```bash
npm run dev        # app
npm test           # unit tests (vitest)
npm run typecheck
npm run build      # production build to dist/
npm run render -- <route.json> [options]
```
