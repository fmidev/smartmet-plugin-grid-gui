# Grid-GUI Plugin — Feature List

A structured inventory of user-facing features in the SmartMet Grid-GUI plugin.
Use as a checklist when drafting release notes. When new functionality is added,
append the new entry under the matching section (and bump the *Last updated*
line at the bottom).

The plugin is served by SmartMet Server at `/grid-gui` and is administered
through a web browser.

---

## 0. New user interface (/gui)

The page at `/gui/` ([docs/user-interface.md](docs/user-interface.md)); the legacy page
at `/grid-gui` offers the features of sections 1–8.

- **No page reloads** — every selection is built in the browser from a JSON API.
- **Readable, bookmarkable addresses** — the selection and the options are in the
  address; Back returns to the previous selection.
- **Explained parameter key** — every part of the key has a tooltip and a description,
  with the interpolation methods (area, time, level) a query of the key uses, and
  copy buttons for the key, its full query form and a TimeSeries URL.
- **Producer freshness** — the age of each producer's newest ready generation; the
  newest ready generation is the default, generations being loaded are marked.
- **Parameter filter** — by name, description, unit and the other names of the parameter.
- **Hover values** — value, coordinates and grid point under the pointer.
- **Pinned point** — time series and vertical profile charts; click a chart to select
  that time or level.
- **Legends** — colour map, single-hue scale and difference scale, computed as the
  server colours the image.
- **Zoom and pan** — mouse wheel zoom around the pointer, drag to pan, the same zoom in
  compared images; grid cells stay sharp.
- **Time and level bars with previews**, animation that waits for each image, keyboard
  shortcuts.
- **Compare mode** — the same field in two generations side by side with the
  difference image B − A.
- **Structured Info view** with an attribute filter, and the ecCodes dump of GRIB messages
  (`grib_dump` with the code table meanings as comments, or `grib_dump -O` octets).
- **Map of the data area** — the Map view draws the lat/lon box of the data at full
  resolution (or the whole world).
- **Colour map suggestions** when the field does not fit the chosen colour map.
- **Named colour picker** — the named colours as dots on a hue × lightness plane, greys
  in their own strip, with a name filter.
- **Sample tables** of values and coordinates that can be moved over the whole grid;
  hovering a cell shows its indexes, coordinates and value.
- **Explanations** of undefined forecast and level types, and a legend note when the
  field's values do not fit the chosen colour map.
- **Light and dark themes.**
- **Open in data explorer** — when the server has the data explorer (`/api/explorer`),
  the key panel opens the time series of the field at the pinned point (or the centre of
  the grid) there, with the other views of the explorer one click away.
- **Private** — like `/grid-gui`, `/gui` is never announced to frontends and accepts only
  local and private network addresses unless `ip_filters` says otherwise.

## 1. Grid data selection

- **Producer** dropdown — pick a data producer registered in the Content Server.
- **Generation** dropdown — pick a model generation (forecast cycle) for the producer.
- **Parameter** dropdown — pick a meteorological parameter (FMI parameter name).
- **Level type** dropdown — filter parameters by level type (pressure, height, …).
- **Level value** dropdown — pick a numeric level inside the chosen level type.
- **Forecast type / forecast number** — choose deterministic, control, perturbed,
  ensemble member, etc.
- **Time** dropdown — pick a forecast time from the available times.
- **Time grouping** — group times by year, month, day, or hour for faster scanning
  of long forecast histories.
- **Year selector** — jump to a specific year when scrubbing through long archives.
- **File / message navigation** — previous / next buttons step through the available
  files and messages for the current selection.

## 2. Geometry & projection

- **Geometry** dropdown — pick the source grid geometry (the data's native grid).
- **Projection** dropdown — pick a different geometry to render the data into;
  the plugin reprojects on-the-fly via the grid engine.
- **Projection lock** — keep the current projection choice when the geometry or
  producer changes, so comparisons stay in the same map view.
- **Blocked projections** — geometries listed in the config as too large to render
  are skipped automatically.

## 3. Presentation modes

Set by the *Presentation* dropdown.

- **Image** — color-mapped grid rendered as a still PNG.
- **Streams** — vector-field streamlines rendered as a still WebP.
- **Streams animation** — animated WebP showing flow over time.
- **Map** — grid overlaid on the world map.
- **Table (sample)** — sampled tabular dump of grid values.
- **Coordinates (sample)** — sampled tabular dump of grid coordinates.
- **Info** — grid metadata: dimensions, projection parameters, geometry id, etc.
- **Message** — raw GRIB/NetCDF message contents.
- **Download** — original file download.

## 4. Image-rendering controls

- **Color map** — pick a named CSV color map (e.g. "Dali Temperature (Celsius)")
  from the configured color-map files.
- **HSV fallback** — when no color map is selected, render with adjustable hue,
  saturation, and blur for quick value-range inspection.
- **Opacity / alpha** — blend grid colors with background layers.
- **Coordinate lines** — draw lat/lon grid lines on top of the image.
- **Land border** — outline the continents.
- **Land mask / sea mask** — paint solid colors over land or sea pixels.
- **Land shading** — light + shadow shading from elevation data.
- **Sea shading** — light + shadow shading from bathymetry data.
- **Land color / sea color positioning** — order land/sea fills relative to the
  data layer.
- **Missing-value indicator** — pick how `ParamValueMissing` is rendered (color or
  transparent).
- **Linear interpolation** when reprojecting to a different geometry; nearest-neighbor
  when rendering in the native geometry.

## 5. Streamline controls

- **Stream color** — color of the streamline strokes.
- **Step** — sampling step between flow integration points.
- **Min length / max length** — clip streamlines outside this length range.
- **Animation** — animated WebP loop over multiple frames.

## 6. Interactive value lookup

- **Click-to-value** — click anywhere on the Image, Streams, or Streams-animation
  view to read out the grid value at that point. The value is shown in the
  *Grid value* field next to the image.
- **Cross-projection value lookup** — when the selected projection differs from
  the data's geometry, the click is mapped via the projection grid's lat/lon to
  the original data grid (linear interpolation), so the value matches the
  rendered pixel.

## 7. Output & export

- **Image download** — the rendered Image/Streams output is a normal image URL
  and can be saved from the browser.
- **File download** — the original GRIB/NetCDF/QueryData file can be downloaded
  via the Download presentation.
- **Info & Message views** — printable HTML pages for inspection / copying.

## 8. Performance & caching

- **Server-side image cache** — rendered images are hash-keyed and cached on
  disk; repeated views are served from the cache.
- **Configurable cache size** — `imageCache.maxImages` / `minImages` cap the cache.
- **Cache directory** — set by `imageCache.directory` (default `/tmp/`).
- **Thread-safe generation** — concurrent requests for the same image share a
  single render.

## 9. Configuration & administration

- **Hot-reload** of color-map CSV files when they change on disk.
- **Hot-reload** of producer / parameter mapping lists.
- **Static config** (main `.conf`, list of color-map files, blocked projections)
  is read once at start; requires a restart to pick up additions.
- **Config validation** via `make configtest` (libconfig syntax check).

## 10. Integration & deployment

- **Loaded by SmartMet Server** as a shared object (`grid-gui.so`) at startup.
- **Engine dependency**: the grid engine (`smartmet-engine-grid`) must be loaded
  in the same server.
- **Supported input formats** (via grid-files): GRIB1, GRIB2, NetCDF, QueryData.
- **HTTP entry point**: `/grid-gui` on the SmartMet Server port.

---

*Last updated: 2026-10-25.*
