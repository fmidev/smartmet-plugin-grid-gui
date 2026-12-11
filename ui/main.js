// grid-gui: browse every field the grid engine knows.
//
// The state of the page is in its address (readable parameters, see readUrl()), so a
// view can be bookmarked and shared, and Back returns to the previous selection. The
// data comes from the JSON API (api.js), the images are drawn by the server.

import {api, ApiError, isAbort, renderUrl} from './api.js';
import {lineChart} from './charts.js';
import {debounce, el, fillSelect, replace, select, store} from './dom.js';
import {formatAge, formatLatLon, formatLeadTime, formatShortTime, formatTime, formatValue,
        levelsGrowDown, parseTime, timeTicks} from './format.js';
import {renderInfo} from './info.js';
import {renderKey} from './keyexplain.js';
import {colorMapLegend, differenceLegend, hsvLegend} from './legend.js';
import {fieldContent, levelContents, matchingContent, resolve} from './selection.js';
import {renderSample} from './sample.js';
import {renderSettings, viewOptions} from './settings.js';
import {renderLevelbar, renderTimebar} from './timebar.js';
import {colorMapForUnit, conversion, needsStoredUnit, resolveParameter, shownUnit, storedTemperatureUnit,
        unitChoices, unitVariants} from './units.js';

// ### State

const views = [
  {value: 'image', label: 'Image', image: true},
  {value: 'map', label: 'Map', image: true},
  {value: 'streams', label: 'Streams', image: true},
  {value: 'streamsAnimation', label: 'Animated streams', image: true},
  {value: 'info', label: 'Info'},
  {value: 'table', label: 'Values (sample)', sample: 'values'},
  {value: 'coordinates', label: 'Coordinates (sample)', sample: 'coordinates'},
  {value: 'message', label: 'Message bytes', frame: true},
];
const viewInfo = (v) => views.find((x) => x.value === v) || views[0];

// Views whose values are converted to the unit of the parameter shown
const converted = new Set(['image', 'map', 'difference']);

// Views drawn in the projection geometry
const projected = new Set(['image', 'streams', 'streamsAnimation']);

// Parameters to show first when the producer has them and none has been chosen
const preferredParameters = ['T-K', 'T-C', 'TSEA-K', 'P-PA', 'PMSL-PA', 'FF-MS', 'RH-PRCNT'];

const state = {
  producer: '',        // producer name
  generation: '',      // analysis time, '' = the newest ready one
  parameter: '',
  sel: {},             // levelId, level, forecastType, forecastNumber, geometry, time
  view: 'image',
  projection: '',      // geometry id, '' = the field's own geometry
  lock: false,         // keep the projection when the geometry changes
  compare: '',         // analysis time of generation B, '' = no comparison
  mapArea: 'data',     // the Map view: 'data' (the area of the data) or 'world'

  point: null,         // {lat, lon}
  options: {},         // rendering options that differ from the defaults
};

const data = {
  meta: null,
  producers: [],
  generations: [],
  generation: null,    // the selected generation record
  explorer: false,     // the server has the data explorer
  parameters: [],
  variants: [],        // the unit variants of the parameters, such as T-C for T-K (units.js)
  conversion: null,    // {scale, offset, convert} to the unit of the parameter shown, null = none
  contents: null,
  resolved: null,      // {choices, sel, field}
  content: null,       // {file, message, time}
  key: null,
  compareContents: null,
  compareContent: null,
  compareGeneration: null,
};

const $ = (id) => document.getElementById(id);

// ### The address of the page

const urlNames = {
  producer: 'producer', generation: 'generation', parameter: 'parameter',
  levelId: 'levelType', level: 'level', forecastType: 'forecastType',
  forecastNumber: 'member', geometry: 'geometry', time: 'time',
};

function readUrl()
{
  const q = new URLSearchParams(location.search);
  state.producer = q.get('producer') || '';
  state.generation = q.get('generation') || '';
  state.parameter = q.get('parameter') || '';
  state.sel = {};
  for (const name of ['levelId', 'level', 'forecastType', 'forecastNumber', 'geometry', 'time'])
  {
    const v = q.get(urlNames[name]);
    if (v !== null && v !== '')
      state.sel[name] = name === 'time' ? v : Number(v);
  }
  state.view = viewInfo(q.get('view') || 'image').value;
  state.projection = q.get('projection') || '';
  state.lock = q.get('lock') === '1';
  state.compare = q.get('compare') || '';
  state.mapArea = q.get('mapArea') === 'world' ? 'world' : 'data';
  const lat = parseFloat(q.get('lat'));
  const lon = parseFloat(q.get('lon'));
  state.point = Number.isFinite(lat) && Number.isFinite(lon) ? {lat, lon} : null;

  // Rendering options: the remembered ones, overridden by the address
  state.options = Object.assign({}, store.get('options', {}));
  for (const name of Object.keys(data.meta.defaults))
  {
    const v = q.get(name);
    if (v !== null)
      state.options[name] = v;
  }
}

// A change that should get its own history entry sets this before the address is written
let pushNext = false;

function writeUrl(push = false)
{
  push = push || pushNext;
  pushNext = false;
  const q = new URLSearchParams();
  q.set('producer', state.producer);
  if (data.generation)
    q.set('generation', data.generation.analysisTime);
  if (state.parameter)
    q.set('parameter', state.parameter);
  const sel = data.resolved ? data.resolved.sel : state.sel;
  for (const name of ['levelId', 'level', 'forecastType', 'forecastNumber', 'geometry', 'time'])
  {
    if (sel[name] !== undefined && sel[name] !== null)
      q.set(urlNames[name], sel[name]);
  }
  if (state.view !== 'image')
    q.set('view', state.view);
  if (state.projection)
    q.set('projection', state.projection);
  if (state.lock)
    q.set('lock', '1');
  if (state.compare)
    q.set('compare', state.compare);
  if (state.mapArea !== 'data')
    q.set('mapArea', state.mapArea);
  if (state.point)
  {
    q.set('lat', state.point.lat.toFixed(4));
    q.set('lon', state.point.lon.toFixed(4));
  }
  for (const [name, value] of Object.entries(currentOptions()))
  {
    if (String(value) !== String(data.meta.defaults[name]))
      q.set(name, value);
  }
  const url = '?' + q.toString();
  if (url !== location.search)
    history[push ? 'pushState' : 'replaceState'](null, '', url);
}

// The parameter shown: {name, stored, variant}, null when there is none. The name may be a
// unit variant of a stored parameter, such as T-C for T-K.
function shownParameter()
{
  return resolveParameter(state.parameter, data.parameters, data.variants);
}

function storedParameter()
{
  const shown = shownParameter();
  return shown ? shown.stored : '';
}

// The rendering options with the defaults filled in
function currentOptions()
{
  return Object.assign({}, data.meta.defaults, state.options);
}

// ### Status messages

let statusTimer = null;
function status(text, kind = 'info')
{
  const node = $('status');
  node.textContent = text || '';
  node.className = 'status ' + kind;
  clearTimeout(statusTimer);
  if (text && kind !== 'error')
    statusTimer = setTimeout(() => {
      node.textContent = '';
    }, 4000);
}

function report(error)
{
  if (isAbort(error))
    return;
  console.error(error);
  status(error instanceof ApiError ? error.message : String(error), 'error');
}

// ### Loading the selection, each step from the previous one

async function start()
{
  try
  {
    [data.meta, data.producers] = await Promise.all([api('meta'), api('producers')]);
    findExplorer();
    readUrl();
    await loadProducer();
  }
  catch (error)
  {
    report(error);
  }
}

async function loadProducer()
{
  const producer = data.producers.find((p) => p.name === state.producer) ||
      data.producers.find((p) => p.name === store.get('producer')) || data.producers[0];
  if (!producer)
  {
    status('The grid engine has no producers', 'error');
    return;
  }
  state.producer = producer.name;
  store.set('producer', producer.name);
  data.generations = await api('generations', {producer: producer.id}, {key: 'generations'});
  await loadGeneration();
}

async function loadGeneration()
{
  const g = data.generations;
  data.generation = g.find((x) => x.analysisTime === state.generation) || g.find((x) => x.ready) || g[0] || null;
  state.generation = data.generation ? data.generation.analysisTime : '';
  if (!data.generation)
  {
    data.parameters = [];
    data.variants = [];
    data.contents = null;
    renderAll();
    return;
  }
  data.parameters = await api('parameters', {generation: data.generation.id}, {key: 'parameters', maxAge: 5000});
  data.variants = unitVariants(data.parameters);
  await loadParameter();
}

async function loadParameter()
{
  const remembered = store.get('parameter.' + state.producer);
  const exists = (n) => resolveParameter(n, data.parameters, data.variants) !== null;
  state.parameter = [state.parameter, remembered, ...preferredParameters].find((n) => n && exists(n)) ||
      (data.parameters[0] ? data.parameters[0].name : '');
  data.conversion = null;
  if (!state.parameter)
  {
    data.contents = null;
    renderAll();
    return;
  }
  store.set('parameter.' + state.producer, state.parameter);
  data.contents = await api('contents', {generation: data.generation.id, parameter: storedParameter()},
                            {key: 'contents', maxAge: 5000});
  await loadConversion();
  matchColorMap();
  await loadCompare();
  applySelection();
}

// The units the temperatures of a generation are stored in: "generation/parameter" -> unit
const storedUnits = new Map();

// The conversion of the values to the unit of the parameter shown. A temperature named in
// Kelvins may be stored in Celsius (querydata), so its values tell which it is.
async function loadConversion()
{
  const shown = shownParameter();
  if (!shown || !shown.variant)
    return;
  let from = null;
  if (needsStoredUnit(shown.variant))
  {
    const key = `${data.generation.id}/${shown.stored}`;
    from = storedUnits.get(key) || null;
    const r = from ? null : resolve(data.contents.fields, state.sel);
    const content = r && r.field ? fieldContent(r.field, r.sel.time) : null;
    if (content)
    {
      const stats = await api('stats', {file: content.file, message: content.message, geometry: r.sel.geometry},
                              {maxAge: 60000});
      if (stats.count > 0)
      {
        from = storedTemperatureUnit(shown.variant, stats.mean);
        storedUnits.set(key, from);
      }
    }
  }
  data.conversion = conversion(shown.variant, from);
}

// A colour map made for another unit, such as Kelvins when the values are shown in Celsius,
// is replaced by its counterpart in the unit shown when there is one
function matchColorMap()
{
  const unit = shownUnit(shownParameter(), data.parameters);
  const counterpart = colorMapForUnit(currentOptions().colormap, data.meta.colorMaps, unit);
  if (counterpart)
  {
    state.options.colormap = counterpart;
    store.set('options', state.options);
  }
}

// The request parameters of the unit conversion added to params
function withConversion(params)
{
  if (data.conversion)
    Object.assign(params, {scale: data.conversion.scale, offset: data.conversion.offset});
  return params;
}

// A value in the unit shown
function shownValue(value)
{
  return data.conversion && value !== null && value !== undefined ? data.conversion.convert(value) : value;
}

// The contents of generation B in compare mode
async function loadCompare()
{
  data.compareGeneration = null;
  data.compareContents = null;
  if (!state.compare || !data.generation)
    return;
  const b = data.generations.find((x) => x.analysisTime === state.compare && x.id !== data.generation.id);
  if (!b)
    return;
  data.compareGeneration = b;
  data.compareContents = await api('contents', {generation: b.id, parameter: storedParameter()},
                                   {key: 'compare', maxAge: 5000});
}

// Resolves the selection from the contents, keeping as much of the old one as exists
function applySelection()
{
  const previousGeometry = data.resolved ? data.resolved.sel.geometry : null;
  data.resolved = data.contents ? resolve(data.contents.fields, state.sel) : null;
  if (data.resolved)
  {
    state.sel = Object.assign({}, data.resolved.sel);
    if (!state.lock && previousGeometry !== null && previousGeometry !== state.sel.geometry)
      state.projection = '';
  }
  updateContent();
}

// The file and message of the selected time, the key and the compare field. Only the
// time changed: the selection panel stays as it is.
function updateContent(timeOnly = false)
{
  const r = data.resolved;
  data.content = r ? fieldContent(r.field, r.sel.time) : null;
  data.compareContent = null;
  if (r && data.compareContents)
    data.compareContent = matchingContent(data.compareContents.fields, r.sel).content;
  writeUrl();
  if (timeOnly)
    renderTimeDependent();
  else
    renderAll();
  loadKey();
}

const loadKey = debounce(async () => {
  if (!data.content)
  {
    data.key = null;
    renderKeyPanel();
    return;
  }
  try
  {
    data.key = await api('key', {file: data.content.file, message: data.content.message},
                         {key: 'key', maxAge: 60000});
    renderKeyPanel();
  }
  catch (error)
  {
    report(error);
  }
}, 150);

// ### The data panel

function generationLabel(g)
{
  const flags = [];
  if (!g.ready)
    flags.push('not ready');
  return `${formatTime(g.analysisTime)} UTC` + (flags.length ? ` (${flags.join(', ')})` : '');
}

function producerOption(p)
{
  const age = p.newestReady ? formatAge(p.newestReady) : 'no ready generation';
  return {value: p.name, label: `${p.name} · ${age}`,
          title: [p.title !== p.name ? p.title : '', p.description,
                  `${p.generations} generation(s), newest ready ${p.newestReady ? formatTime(p.newestReady) : 'none'}`]
              .filter((s) => s).join('\n')};
}

function describeLevelType(id)
{
  const lt = data.contents.levelTypes[id] || {};
  return `${id}: ${lt.description || lt.name || 'not defined'}`;
}

function describeForecastType(id)
{
  const ft = data.contents.forecastTypes[id] || {};
  return `${id}: ${ft.description || ft.name || 'not defined'}`;
}

// Tooltips of the type selections: the meaning of the selected one, and the defined
// types when it has no definition
function typeHelp(kind, id, record, defined)
{
  if (record && (record.name || record.description))
  {
    const text = [record.name, record.description].filter((x, i, a) => x && a.indexOf(x) === i).join(' — ');
    return `${kind} ${id}: ${text}${record.units ? ` (levels in ${record.units})` : ''}`;
  }
  const list = (defined || []).map((d) => `${d.id} = ${d.name || d.description}`).join(', ');
  return `${kind} ${id} has no definition in the grid configuration` +
      (list ? `. The defined ones are ${list}.` : '.') +
      ' The data itself uses this value, so it is shown as it is.';
}

function describeMember(n)
{
  if (n === -1)
    return '−1: none (deterministic)';
  if (n === 0)
    return '0: control';
  return `${n}: member ${n}`;
}

function describeGeometry(id)
{
  const g = data.contents.geometries[id] || {};
  const size = g.columns ? ` (${g.columns} × ${g.rows})` : '';
  return `${id}: ${g.name || 'geometry'}${size}${g.searchConfigured === false ? ' — not in producer file' : ''}`;
}

function field(label, help, control, note)
{
  return el('div', {class: 'field'}, el('label', {title: help}, label, control), note || null);
}

// The parameter list with a filter: the filter matches names, descriptions and units, and
// the beginnings of the other names of the parameters. The unit variants of the parameters,
// such as T-C for T-K, are listed right after the stored parameter, and the filter matches
// their names, descriptions and units.
let parameterFilter = '';

function parameterPicker()
{
  const filter = el('input', {type: 'search', placeholder: `Filter ${data.parameters.length} parameters`,
                              'aria-label': 'Filter the parameters', value: parameterFilter});
  const list = el('select', {size: 8, class: 'parameter-list', 'aria-label': 'Parameter'});
  const label = (p, alias) => `${p.name} — ${p.description || ''}${p.units ? ` [${p.units}]` : ''}` +
      (alias ? ` (as ${alias})` : '');
  const variantLabel = (v) => `${v.name} — ${v.stored} in ${v.units}`;
  const fill = () => {
    parameterFilter = filter.value;
    const f = filter.value.trim().toLowerCase();
    const has = (s) => s && s.toLowerCase().includes(f);
    const options = [];
    for (const p of data.parameters)
    {
      // An alias only by its beginning: a filter such as T-C must not find every alias
      // containing it, such as MEPS-T-C-1 of T-K
      const alias = f && !has(p.name) && !has(p.description) && !has(p.units)
          ? (p.aliases || []).find((a) => a.toLowerCase().startsWith(f))
          : null;
      if (!f || has(p.name) || has(p.description) || has(p.units) || alias)
      {
        options.push({value: p.name, label: label(p, alias), exact: p.name.toLowerCase() === f,
                      title: (p.aliases || []).length ? `Also known as ${p.aliases.join(', ')}` : ''});
      }
      for (const v of data.variants.filter((x) => x.stored === p.name))
      {
        if (!f || has(v.name) || has(v.description) || has(v.units) || v.name === state.parameter)
        {
          options.push({value: v.name, label: variantLabel(v), exact: v.name.toLowerCase() === f,
                        title: `The values of ${v.stored} converted to ${v.units}`});
        }
      }
    }
    // The name typed first, so that Enter chooses it
    options.sort((a, b) => b.exact - a.exact);
    fillSelect(list, options, state.parameter);
  };
  filter.addEventListener('input', fill);
  filter.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && list.options.length)
      chooseParameter(list.options[0].value);
  });
  list.addEventListener('change', () => chooseParameter(list.value));
  fill();
  // Keep the selected parameter visible, scrolling only the list
  requestAnimationFrame(() => {
    const o = list.selectedOptions[0];
    if (o)
      list.scrollTop = Math.max(0, o.offsetTop - list.clientHeight / 2);
  });
  return el('div', {class: 'parameter-picker'}, filter, list);
}

async function chooseParameter(name)
{
  if (name === state.parameter)
    return;
  state.parameter = name;
  run(loadParameter, true);
}

// Runs a loading step and reports its errors
async function run(step, push = false)
{
  try
  {
    status('Loading…');
    pushNext = push;
    await step();
    status('');
  }
  catch (error)
  {
    pushNext = false;
    report(error);
  }
}

function renderDataPanel()
{
  const controls = [];

  controls.push(field('Producer', 'The producers of the content server, with the age of their newest ready generation',
      select(data.producers.map(producerOption), state.producer, (v) => {
        state.producer = v;
        state.generation = '';
        state.compare = '';
        run(loadProducer, true);
      })));

  if (data.generations.length)
  {
    const g = data.generation;
    const note = g ? el('div', {class: 'note small'},
        g.ready ? null : el('span', {class: 'warn'}, 'Not ready: the generation is still being loaded. '),
        g.start ? `Times ${formatShortTime(g.start)} – ${formatShortTime(g.end)}. ` : '',
        `Analysis ${formatAge(g.analysisTime)}.`) : null;
    controls.push(field('Generation', 'The model run: its analysis time',
        select(data.generations.map((x) => ({value: x.analysisTime, label: generationLabel(x)})), state.generation, (v) => {
          state.generation = v;
          if (state.compare === v)
            state.compare = '';
          run(loadGeneration, true);
        }), note));
  }
  else
    controls.push(el('div', {class: 'muted'}, 'The producer has no generations.'));

  if (data.parameters.length)
  {
    controls.push(field('Parameter', 'FMI parameter name, description and unit', parameterPicker()));
    const choices = unitChoices(storedParameter(), data.parameters, data.variants);
    if (choices.length)
      controls.push(field('Unit', 'The unit the values are shown in. The name of the parameter tells the unit, as in T-C for T-K in Celsius.',
          select(choices.map((c) => ({value: c.name, label: `${c.label} (${c.name})`})), state.parameter, chooseParameter)));
  }

  const r = data.resolved;
  if (r)
  {
    const c = r.choices;
    const s = r.sel;
    const choose = (name) => (v) => {
      state.sel[name] = Number(v);
      pushNext = true;
      applySelection();
    };
    controls.push(el('div', {class: 'field-row'},
        field('Level type', typeHelp('Level type', s.levelId, data.contents.levelTypes[s.levelId], data.meta.levelTypes),
            select(c.levelIds.map((v) => ({value: v, label: describeLevelType(v),
                                          title: typeHelp('Level type', v, data.contents.levelTypes[v], data.meta.levelTypes)})),
                   s.levelId, choose('levelId'), {title: typeHelp('Level type', s.levelId, data.contents.levelTypes[s.levelId], data.meta.levelTypes)})),
        field('Level', 'The vertical level', select(c.levels.map((v) => ({value: v, label: String(v)})), s.level, choose('level')))));
    controls.push(el('div', {class: 'field-row'},
        field('Forecast type', typeHelp('Forecast type', s.forecastType, data.contents.forecastTypes[s.forecastType], data.meta.forecastTypes),
            select(c.forecastTypes.map((v) => ({value: v, label: describeForecastType(v),
                                               title: typeHelp('Forecast type', v, data.contents.forecastTypes[v], data.meta.forecastTypes)})),
                   s.forecastType, choose('forecastType'), {title: typeHelp('Forecast type', s.forecastType, data.contents.forecastTypes[s.forecastType], data.meta.forecastTypes)})),
        field('Member', 'The ensemble member (forecast number). −1: the field is not an ensemble member. 0: the control forecast of an ensemble.',
            select(c.forecastNumbers.map((v) => ({value: v, label: describeMember(v)})), s.forecastNumber, choose('forecastNumber'),
                   {title: describeMember(s.forecastNumber)}))));
    const geometry = data.contents.geometries[s.geometry] || {};
    controls.push(field('Geometry', 'The grid of the field', select(c.geometries.map((v) => ({value: v, label: describeGeometry(v)})), s.geometry, choose('geometry')),
        geometry.searchConfigured === false
            ? el('div', {class: 'note small warn'}, 'Not in the producer file: queries without an explicit geometry do not find this grid.')
            : null));
  }
  else if (state.parameter)
    controls.push(el('div', {class: 'muted'}, 'No fields.'));

  replace($('data-controls'), controls);
}

// ### The key panel

// The pinned point, or the centre of the grid of the key
function keyPoint()
{
  if (state.point)
    return state.point;
  if (data.key.geometry && data.key.geometry.corners)
  {
    const c = data.key.geometry.corners;
    return {lat: (c.bottomLeft[1] + c.topRight[1]) / 2, lon: (c.bottomLeft[0] + c.topRight[0]) / 2};
  }
  return null;
}

function timeseriesUrl()
{
  if (!data.key)
    return null;
  const point = keyPoint();
  if (!point)
    return null;
  const {lat, lon} = point;
  const base = location.origin + '/timeseries';
  return `${base}?producer=${encodeURIComponent(data.key.producer.name)}` +
      `&param=time,${encodeURIComponent(data.key.key)}&latlon=${lat.toFixed(4)},${lon.toFixed(4)}` +
      `&origintime=${data.key.generation.analysisTime}&format=json`;
}

// The data explorer of the server (/api/explorer), when the server has one this page may use
const EXPLORER = '/api/explorer';

function findExplorer()
{
  fetch(EXPLORER)
      .then((response) => {
        data.explorer = response.ok;
        if (data.explorer && data.key)
          renderKeyPanel();
      })
      .catch(() => {
        data.explorer = false;
      });
}

// The field at the pinned point (or the centre of the grid) as a TimeSeries request of the data
// explorer, which draws it and offers the other views of the point
function explorerUrl()
{
  if (!data.explorer || !data.key)
    return null;
  const point = keyPoint();
  if (!point)
    return null;
  // The explorer names the runs by their ISO times: 20261024T120000 is 2026-10-24T12:00:00Z
  const t = data.key.generation.analysisTime;
  const run = /^\d{8}T\d{6}$/.test(t) ?
      `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)}T${t.slice(9, 11)}:${t.slice(11, 13)}:${t.slice(13, 15)}Z` :
      '';
  const q = new URLSearchParams({
    api: '/timeseries',
    producer: data.key.producer.name,
    source: 'grid',
    expr: data.key.key,
    locmode: 'lonlat',
    location: `${point.lon.toFixed(4)},${point.lat.toFixed(4)}`,
  });
  if (run)
    q.set('run', run);
  return `${location.origin}${EXPLORER}#${q.toString()}`;
}

function renderKeyPanel()
{
  renderKey($('key'), data.key, {timeseries: timeseriesUrl(), explorer: explorerUrl(), meta: data.meta});
}

// ### The view panel

function renderViewPanel()
{
  const tabs = el('div', {class: 'tabs', role: 'tablist', 'aria-label': 'View'});
  for (const v of views)
  {
    if (v.value === 'streamsAnimation' && !data.meta.animationEnabled)
      continue;
    const tab = el('button', {type: 'button', role: 'tab', class: 'tab',
                              'aria-selected': state.view === v.value ? 'true' : 'false'}, v.label);
    tab.addEventListener('click', () => {
      state.view = v.value;
      writeUrl(true);
      renderAll();
    });
    tabs.append(tab);
  }

  const parts = [tabs];

  if (projected.has(state.view) && data.resolved)
  {
    const own = data.resolved.sel.geometry;
    const projections = [{value: '', label: `Own geometry (${own})`}].concat(
        data.meta.projections.filter((p) => !p.blocked || String(p.id) === state.projection).map((p) => ({
          value: String(p.id),
          label: `${p.id}: ${p.name || ''}${p.columns ? ` (${p.columns} × ${p.rows})` : ''}`,
        })));
    const lock = el('input', {type: 'checkbox', checked: state.lock});
    lock.addEventListener('change', () => {
      state.lock = lock.checked;
      writeUrl();
    });
    parts.push(field('Projection', 'Draw the field in another grid geometry (interpolated)',
        select(projections, state.projection, (v) => {
          state.projection = v;
          writeUrl(true);
          renderAll();
        }, {class: 'wide'})));
    parts.push(el('label', {class: 'check', title: 'Keep the projection when the geometry changes'}, lock, ' Keep projection'));
  }

  if (viewInfo(state.view).image)
  {
    const fit = el('input', {type: 'checkbox', checked: fitToView});
    fit.addEventListener('change', () => {
      fitToView = fit.checked;
      store.set('fitToView', fitToView);
      resetZoom();
      panes.forEach((p) => fitImage(p.img));
    });
    parts.push(el('label', {class: 'check', title: 'Scale small images up to the space available. Off: one image pixel per screen pixel, the mouse wheel zooms.'},
        fit, ' Fit to view'));
  }

  if (state.view === 'map')
  {
    parts.push(field('Map area', 'The area of the data, or the whole world',
        select([{value: 'data', label: 'Area of the data'}, {value: 'world', label: 'Whole world'}], state.mapArea, (v) => {
          state.mapArea = v;
          writeUrl(true);
          renderAll();
        }, {class: 'wide'})));
  }

  // Compare with another generation of the producer: the same field in both
  if (data.generations.length > 1 && viewInfo(state.view).image)
  {
    const others = data.generations.filter((g) => !data.generation || g.id !== data.generation.id);
    parts.push(field('Compare with', 'Show the same field of another generation and the difference B − A',
        select([{value: '', label: 'Off'}].concat(others.map((g) => ({value: g.analysisTime, label: generationLabel(g)}))),
            state.compare, (v) => {
              state.compare = v;
              run(async () => {
                await loadCompare();
                updateContent();
              }, true);
            }, {class: 'wide'})));
  }

  if (data.content)
  {
    parts.push(el('div', {class: 'buttons'},
        el('a', {class: 'button small', href: renderUrl('download', {file: data.content.file, message: data.content.message})}, 'Download message'),
        el('a', {class: 'button small', href: legacyUrl(), title: 'The same field in the legacy interface'}, 'Open in legacy UI')));
  }

  replace($('view-controls'), parts);
}

// The legacy interface with the same field selected
function legacyUrl()
{
  if (!data.content || !data.resolved)
    return '../grid-gui';
  const s = data.resolved.sel;
  const producer = data.producers.find((p) => p.name === state.producer);
  const attrs = {
    pg: 'main', pi: producer ? producer.id : '', pn: state.producer, g: data.generation.id, p: storedParameter(),
    lt: s.levelId, l: s.level, ft: s.forecastType, fn: s.forecastNumber, gm: s.geometry, t: s.time,
    f: data.content.file, m: data.content.message, pre: 'Image', pro: state.projection || s.geometry,
    tgt: 'Month', tg: s.time.slice(0, 6),
  };
  // The rendering options with their legacy names
  const o = currentOptions();
  Object.assign(attrs, {
    cm: o.colormap, op: o.opacity, hu: o.hue, sa: o.saturation, bl: o.blur, cl: o.coordinateLines,
    lb: o.landBorder, lm: o.landColor, lcp: o.landColorPosition, sm: o.seaColor, scp: o.seaColorPosition,
    lsl: o.landShadingLight, lss: o.landShadingShadow, lsp: o.landShadingPosition,
    ssl: o.seaShadingLight, sss: o.seaShadingShadow, ssp: o.seaShadingPosition, mi: o.missing,
    st: o.step, min: o.minLength, max: o.maxLength, sc: o.streamColor, k: '', u: '', xx: '', yy: '', pl: '',
  });
  const session = Object.entries(attrs).map(([k, v]) => `${k}=${v}`).join(';') + ';';
  return '../grid-gui?session=' + encodeURIComponent(session);
}

// ### The rendering panel

function setOption(name, value)
{
  if (name === null)
    state.options = {};
  else
    state.options[name] = value;
  store.set('options', state.options);
  writeUrl();
  renderSettingsPanel();
  renderViewer();
}

function renderSettingsPanel()
{
  const view = compareActive() ? 'image' : state.view;
  renderSettings($('settings'), data.meta, currentOptions(), view, setOption);
}

// ### Times

function times()
{
  return data.resolved && data.resolved.field ? data.resolved.field.times : [];
}

function selectTime(time, push = false)
{
  if (!time || !data.resolved)
    return;
  state.sel.time = time;
  data.resolved.sel.time = time;
  pushNext = push;
  updateContent(true);
}

function stepTime(step)
{
  const t = times();
  const i = t.indexOf(state.sel.time);
  if (i < 0)
    return;
  const j = Math.max(0, Math.min(t.length - 1, i + step));
  selectTime(t[j]);
}

// Playing the times: the next time is shown when its image has loaded
const player = {timer: null, delay: 600};

function play()
{
  if (player.timer)
  {
    clearTimeout(player.timer);
    player.timer = null;
    renderTimeControls();
    return;
  }
  const next = async () => {
    const t = times();
    const i = t.indexOf(state.sel.time);
    selectTime(t[(i + 1) % t.length]);
    await imagesLoaded();
    if (player.timer)
      player.timer = setTimeout(next, player.delay);
  };
  player.timer = setTimeout(next, 0);
  renderTimeControls();
}

function imagesLoaded()
{
  const images = [...document.querySelectorAll('#viewer img')];
  return Promise.all(images.map((img) => img.complete ? null : new Promise((resolve) => {
    img.addEventListener('load', resolve, {once: true});
    img.addEventListener('error', resolve, {once: true});
  })));
}

function renderTimeControls()
{
  const t = times();
  if (!t.length)
  {
    replace($('timecontrols'));
    replace($('timebar'));
    return;
  }
  const current = state.sel.time;
  const i = t.indexOf(current);
  const analysis = data.generation ? data.generation.analysisTime : '';

  const button = (label, title, onclick, disabled) => {
    const b = el('button', {type: 'button', title, disabled}, label);
    b.addEventListener('click', onclick);
    return b;
  };

  // The times grouped by day: long histories stay readable
  const groups = [];
  for (const x of t)
  {
    const day = formatTime(x).slice(0, 10);
    if (!groups.length || groups[groups.length - 1].group !== day)
      groups.push({group: day, options: []});
    groups[groups.length - 1].options.push({value: x, label: `${formatShortTime(x)} UTC  (${formatLeadTime(x, analysis)})`});
  }
  const timeSelect = select(groups, current, (v) => selectTime(v, true), {'aria-label': 'Time'});

  const speed = select([
    {value: 1500, label: 'slow'}, {value: 600, label: 'normal'}, {value: 200, label: 'fast'},
  ], player.delay, (v) => {
    player.delay = Number(v);
  }, {'aria-label': 'Animation speed'});

  replace($('timecontrols'),
      button('«', 'First time (Home)', () => selectTime(t[0]), i <= 0),
      button('‹', 'Previous time (←)', () => stepTime(-1), i <= 0),
      timeSelect,
      button('›', 'Next time (→)', () => stepTime(1), i >= t.length - 1),
      button('»', 'Last time (End)', () => selectTime(t[t.length - 1]), i >= t.length - 1),
      button(player.timer ? 'Pause' : 'Play', 'Play the times (Space)', play, t.length < 2),
      speed,
      el('span', {class: 'muted small'}, `${i + 1} / ${t.length}`));

  renderTimebar($('timebar'), t, current, {
    select: (time) => selectTime(time, true),
    preview: (time) => preview(time ? {time} : null),
  }, analysis);
}

// ### The viewer

function compareActive()
{
  return Boolean(data.compareGeneration) && viewInfo(state.view).image;
}

// The rendering parameters of the view (only the options it uses and that differ from
// the defaults, so that the image cache is shared with other users)
function renderParams(view, content)
{
  const params = {file: content.file, message: content.message, geometry: data.resolved.sel.geometry};
  if (projected.has(view) && state.projection)
    params.projection = state.projection;
  if (view === 'map' && state.mapArea === 'data')
  {
    const area = mapArea();
    if (area)
      params.area = area;
  }
  const options = currentOptions();
  for (const name of viewOptions[view] || [])
  {
    if (String(options[name]) !== String(data.meta.defaults[name]))
      params[name] = options[name];
  }
  return converted.has(view) ? withConversion(params) : params;
}

// The area of the data on the map with a margin: "lon0,lat0,lon1,lat1", or null when the
// data covers (nearly) the whole world
function mapArea()
{
  const g = data.contents && data.contents.geometries[data.resolved.sel.geometry];
  if (!g || !g.bbox)
    return null;
  let [lon0, lat0, lon1, lat1] = g.bbox;
  const mx = Math.max(1, (lon1 - lon0) * 0.05);
  const my = Math.max(1, (lat1 - lat0) * 0.05);
  lon0 = Math.max(-180, lon0 - mx);
  lon1 = Math.min(180, lon1 + mx);
  lat0 = Math.max(-90, lat0 - my);
  lat1 = Math.min(90, lat1 + my);
  if (lon1 - lon0 > 300 && lat1 - lat0 > 150)
    return null;
  // Whole degrees, so that small differences between grids share the cached images
  return [Math.floor(lon0), Math.floor(lat0), Math.ceil(lon1), Math.ceil(lat1)].join(',');
}

function imageUrl(view, content)
{
  return renderUrl(view, renderParams(view, content));
}

function differenceUrl(a, b)
{
  return renderUrl('difference', Object.assign(renderParams('difference', a), {file2: b.file, message2: b.message}));
}

// The panes of the viewer: [{label, img, content}]
let panes = [];
// What the panes of the viewer show apart from the time: the layout and the panes
let viewerArrangement = '';

function renderViewer()
{
  const viewer = $('viewer');
  const previous = panes;
  panes = [];
  // Only a single image has the point charts beside it (fitImage())
  if (!data.content || !viewInfo(state.view).image || compareActive())
    placePoint(null);

  if (!data.content)
  {
    replace(viewer, el('div', {class: 'empty'}, data.contents ? 'No field at this selection.' : ''));
    replace($('legend'));
    renderReadout(null);
    return;
  }

  const view = viewInfo(state.view);

  // The readout belongs to the view: an old image value must not stay there
  if (!view.image)
  {
    lastReadout = null;
    renderReadout('');
  }

  if (view.sample)
  {
    renderSample(viewer, {file: data.content.file, message: data.content.message,
                          geometry: data.resolved.sel.geometry, mode: view.sample, units: units(), convert: shownValue,
                          readout: renderReadout});
    replace($('legend'));
    return;
  }

  if (view.frame)
  {
    replace(viewer, el('iframe', {class: 'frame', title: view.label,
                                  src: renderUrl(state.view, {file: data.content.file, message: data.content.message,
                                                              geometry: data.resolved.sel.geometry})}));
    replace($('legend'));
    return;
  }

  if (state.view === 'info')
  {
    const box = el('div', {class: 'info'}, el('div', {class: 'muted'}, 'Loading…'));
    replace(viewer, box);
    replace($('legend'));
    api('info', {file: data.content.file, message: data.content.message}, {key: 'info'})
        .then((info) => renderInfo(box, info, {file: data.content.file, message: data.content.message}))
        .catch(report);
    return;
  }

  // Images
  const makePane = (label, src, content, kind) => {
    const img = el('img', {src, alt: label || viewInfo(state.view).label, draggable: 'false'});
    img.addEventListener('error', () => status(`The ${(label || 'field').toLowerCase()} image failed`, 'error'));
    img.addEventListener('load', () => fitImage(img));
    const marker = el('div', {class: 'marker', hidden: true});
    const wrap = el('div', {class: 'pane-image'}, img, marker);
    const viewport = el('div', {class: 'pane-viewport', title: 'Wheel: zoom, drag: pan, double click: whole image'}, wrap);
    const pane = {label, img, marker, wrap, viewport, content, kind};
    img.addEventListener('mousemove', (event) => hover(pane, event));
    img.addEventListener('mouseleave', () => hover(null));
    img.addEventListener('click', (event) => {
      if (!zoom.dragged)
        pin(pane, event);
    });
    enableZoom(pane);
    panes.push(pane);
    return el('figure', {class: 'pane'}, label ? el('figcaption', {}, label) : null, viewport);
  };

  // The panes wanted: [{label, src, content, kind}], null for a missing field B
  const compare = compareActive();
  const specs = [];
  if (compare)
  {
    const a = data.content;
    const b = data.compareContent;
    specs.push({label: `A: ${formatTime(data.generation.analysisTime)}`, src: imageUrl('image', a), content: a, kind: 'a'});
    if (b)
    {
      specs.push({label: `B: ${formatTime(data.compareGeneration.analysisTime)}`, src: imageUrl('image', b), content: b, kind: 'b'});
      specs.push({label: 'B − A', src: differenceUrl(a, b), content: a, kind: 'diff'});
    }
    else
      specs.push(null);
  }
  else
    specs.push({label: '', src: imageUrl(state.view, data.content), content: data.content, kind: 'a'});

  // A zoom applies to one image layout: the same view, geometry and projection
  const layout = [state.view, data.resolved.sel.geometry, state.projection, compare, state.mapArea].join('/');
  const arrangement = [layout, ...specs.map((x) => (x ? `${x.kind}:${x.label}` : 'missing'))].join('|');

  // Only the time or the rendering options changed: the images change in place, so that
  // each one shows the previous image until the new one has loaded and nothing blinks
  const shown = specs.filter((x) => x);
  if (viewerArrangement === arrangement && previous.length === shown.length &&
      previous.every((p) => viewer.contains(p.img)))
  {
    previous.forEach((pane, i) => {
      pane.content = shown[i].content;
      if (pane.img.getAttribute('src') !== shown[i].src)
        pane.img.src = shown[i].src;
    });
    panes = previous;
  }
  else
  {
    const label = compare ? `B: ${formatTime(data.compareGeneration.analysisTime)}` : '';
    const children = specs.map((x) => (x ? makePane(x.label, x.src, x.content, x.kind)
        : el('figure', {class: 'pane missing'}, el('figcaption', {}, label),
             el('div', {class: 'empty'}, 'Generation B has no field at this time.'))));
    replace(viewer, el('div', {class: compare ? 'panes compare' : 'panes'}, children));
    viewerArrangement = arrangement;
  }

  viewer.classList.toggle('pixelated', true);
  if (zoom.layout !== layout)
  {
    zoom.layout = layout;
    Object.assign(zoom, {scale: 1, x: 0, y: 0});
  }
  applyZoom();
  renderLegend();
  showMarker();
  preloadNeighbours();
}

// Whether images are scaled up to the space available. Off by default: grids are often
// smaller than the screen, and an image scaled up shows its grid cells as blocks.
let fitToView = store.get('fitToView', false);

// The narrowest point charts placed beside the image, the narrowest image column (room for
// the legend and the readout) and the gaps of the layout (CSS)
const pointWidth = 360;
const imageColumnWidth = 360;
const stageGap = 12;
const viewerGap = 8;

// Places the charts of the pinned point beside the image (width: the width of the image
// column in pixels) or below it (width null)
function placePoint(width)
{
  $('stage').classList.toggle('beside', width !== null);
  $('stage-image').style.width = width === null ? '' : width + 'px';
}

// Scales the image to the space available: only down unless fitToView is on. The size is
// set in pixels so that a position in the image maps exactly to the grid (no letterboxing).
// A single image leaves room for the charts of the pinned point beside it when it can.
function fitImage(img)
{
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (!nw || !nh)
    return;
  const pane = img.closest('.pane');
  const viewport = img.closest('.pane-viewport');
  const single = panes.length === 1;
  const stageWidth = $('stage').clientWidth;
  const levelbar = $('levelbar').offsetWidth;
  const besideImage = levelbar ? levelbar + viewerGap : 0;
  const availableWidth = Math.max(100, (single ? stageWidth - besideImage
                                                : (pane ? pane.clientWidth : $('viewer').clientWidth)) - 2);
  const top = (viewport || img).getBoundingClientRect().top + window.scrollY;
  const reserve = compareActive() ? 60 : 110;
  const availableHeight = Math.max(240, window.innerHeight - top - reserve);
  let scale = Math.min(availableWidth / nw, availableHeight / nh, fitToView ? Infinity : 1);
  // Scaled up by a whole number, so that every grid cell gets as many pixels
  if (scale > 1)
    scale = Math.floor(scale);
  const w = Math.floor(nw * scale);
  const width = w + 'px';
  const height = Math.floor(nh * scale) + 'px';
  img.style.width = width;
  img.style.height = height;
  if (viewport)
  {
    viewport.style.width = width;
    viewport.style.height = height;
  }
  if (single)
  {
    const column = Math.max(imageColumnWidth, w + 2 + besideImage);
    placePoint(state.point && column + stageGap + pointWidth <= stageWidth ? column : null);
  }
}

// Fits the images again, and places the charts of the point, after the space changed
function layoutImages()
{
  if (panes.length)
    panes.forEach((p) => fitImage(p.img));
  else
    placePoint(null);
}

// ### Zooming: the same zoom in every pane, so that compared fields stay aligned

const zoom = {scale: 1, x: 0, y: 0, dragged: false};

function applyZoom()
{
  for (const pane of panes)
  {
    pane.wrap.style.transform = zoom.scale === 1 ? '' : `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`;
    // The marker keeps its size
    pane.wrap.style.setProperty('--marker-scale', String(1 / zoom.scale));
  }
}

function resetZoom()
{
  Object.assign(zoom, {scale: 1, x: 0, y: 0});
  applyZoom();
}

// Keeps the zoomed image covering the viewport
function clampZoom(viewport)
{
  const w = viewport.clientWidth;
  const h = viewport.clientHeight;
  zoom.x = Math.min(0, Math.max(w - w * zoom.scale, zoom.x));
  zoom.y = Math.min(0, Math.max(h - h * zoom.scale, zoom.y));
}

function enableZoom(pane)
{
  const viewport = pane.viewport;
  viewport.addEventListener('wheel', (event) => {
    event.preventDefault();
    const r = viewport.getBoundingClientRect();
    const px = event.clientX - r.left;
    const py = event.clientY - r.top;
    const scale = Math.min(32, Math.max(1, zoom.scale * (event.deltaY < 0 ? 1.25 : 0.8)));
    // The point under the pointer stays in place
    zoom.x = px - (px - zoom.x) * scale / zoom.scale;
    zoom.y = py - (py - zoom.y) * scale / zoom.scale;
    zoom.scale = scale;
    clampZoom(viewport);
    applyZoom();
  }, {passive: false});

  viewport.addEventListener('mousedown', (event) => {
    if (event.button !== 0 || zoom.scale === 1)
      return;
    event.preventDefault();
    const start = {x: event.clientX, y: event.clientY, zx: zoom.x, zy: zoom.y};
    zoom.dragged = false;
    const move = (e) => {
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.abs(dx) + Math.abs(dy) > 3)
        zoom.dragged = true;
      zoom.x = start.zx + dx;
      zoom.y = start.zy + dy;
      clampZoom(viewport);
      applyZoom();
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      // The click that ends a drag does not pin a point
      setTimeout(() => {
        zoom.dragged = false;
      }, 0);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });

  viewport.addEventListener('dblclick', (event) => {
    event.preventDefault();
    resetZoom();
  });
}

window.addEventListener('resize', debounce(layoutImages, 150));

// Loads the images of the next and the previous time into the browser cache
const preloadNeighbours = debounce(() => {
  const t = times();
  const i = t.indexOf(state.sel.time);
  if (i < 0 || !viewInfo(state.view).image || compareActive())
    return;
  for (const j of [i + 1, i - 1])
  {
    const c = fieldContent(data.resolved.field, t[j]);
    if (c)
      new Image().src = imageUrl(state.view, c);
  }
}, 400);

// Hovering the time or level bar shows that field in the first pane
function preview(target)
{
  if (!panes.length || compareActive())
    return;
  const pane = panes[0];
  if (!target)
  {
    pane.img.src = imageUrl(state.view, data.content);
    $('readout').classList.remove('preview');
    renderReadout(lastReadout);
    return;
  }
  let content = null;
  let text = '';
  if (target.time)
  {
    content = fieldContent(data.resolved.field, target.time);
    text = `Preview ${formatShortTime(target.time)} UTC`;
  }
  else
  {
    content = target;
    text = `Preview level ${target.level}`;
  }
  if (content)
  {
    pane.img.src = imageUrl(state.view, content);
    $('readout').textContent = text;
    $('readout').classList.add('preview');
  }
}

// ### Values under the pointer

function relativePosition(img, event)
{
  const r = img.getBoundingClientRect();
  return {x: (event.clientX - r.left) / r.width, y: (event.clientY - r.top) / r.height};
}

let lastReadout = null;

const hoverValue = debounce(async (pane, pos) => {
  try
  {
    const params = {file: pane.content.file, message: pane.content.message, x: pos.x, y: pos.y};
    if (projected.has(state.view) && state.projection)
      params.projection = state.projection;
    const a = await api('value', params, {key: 'hover'});
    a.value = shownValue(a.value);
    let text = `${formatLatLon(a.lat, a.lon)}  ` +
        (a.i !== undefined ? `(i ${a.i.toFixed(1)}, j ${a.j.toFixed(1)})  ` : '');
    if (compareActive() && data.compareContent)
    {
      const b = await api('value', {file: data.compareContent.file, message: data.compareContent.message,
                                    lat: a.lat, lon: a.lon}, {key: 'hoverB'});
      b.value = shownValue(b.value);
      const d = a.value !== null && b.value !== null ? b.value - a.value : null;
      text += `A ${formatValue(a.value, units())}  B ${formatValue(b.value, units())}  B−A ${formatValue(d, units())}`;
    }
    else
      text += formatValue(a.value, units());
    lastReadout = text;
    renderReadout(text);
  }
  catch (error)
  {
    if (!isAbort(error))
      renderReadout('');
  }
}, 60);

function hover(pane, event)
{
  if (!pane)
  {
    hoverValue.cancel();
    return;
  }
  hoverValue(pane, relativePosition(pane.img, event));
}

function renderReadout(text)
{
  $('readout').textContent = text || ' ';
}

function units()
{
  const shown = shownParameter();
  if (shown && shown.variant)
    return shown.variant.units;
  const p = shown ? data.parameters.find((x) => x.name === shown.stored) : null;
  return p ? p.units : '';
}

// ### The pinned point: its time series and vertical profile

let markerPosition = null;   // relative position in the image at the click

async function pin(pane, event)
{
  const pos = relativePosition(pane.img, event);
  try
  {
    const params = {file: pane.content.file, message: pane.content.message, x: pos.x, y: pos.y};
    if (projected.has(state.view) && state.projection)
      params.projection = state.projection;
    const v = await api('value', params);
    state.point = {lat: v.lat, lon: v.lon};
    markerPosition = {x: pos.x, y: pos.y, projection: state.projection, geometry: data.resolved.sel.geometry};
    writeUrl();
    showMarker();
    renderPoint();
    layoutImages();
    renderKeyPanel();
  }
  catch (error)
  {
    report(error);
  }
}

function unpin()
{
  state.point = null;
  markerPosition = null;
  writeUrl();
  showMarker();
  renderPoint();
  layoutImages();
  renderKeyPanel();
}

function showMarker()
{
  const valid = markerPosition && state.point && markerPosition.projection === state.projection &&
      markerPosition.geometry === (data.resolved && data.resolved.sel.geometry);
  for (const pane of panes)
  {
    pane.marker.hidden = !valid;
    if (valid)
    {
      pane.marker.style.left = (markerPosition.x * 100) + '%';
      pane.marker.style.top = (markerPosition.y * 100) + '%';
    }
  }
}

// The charts of the pinned point and what they show. A new time only moves the mark of the
// time series and a new level that of the profile, so the charts follow an animation.
const pointCharts = {head: '', seriesKey: '', profileKey: '', series: null, profile: null};

async function renderPoint()
{
  const section = $('point');
  const body = $('point-body');
  if (!state.point || !data.resolved || !data.resolved.field)
  {
    section.hidden = true;
    Object.assign(pointCharts, {head: '', seriesKey: '', profileKey: '', series: null, profile: null});
    return;
  }
  section.hidden = false;
  const s = data.resolved.sel;
  const {lat, lon} = state.point;

  // The point and its chart boxes, kept while the point stays the same
  const head = `${lat},${lon}`;
  if (pointCharts.head !== head || !body.querySelector('.charts'))
  {
    const close = el('button', {type: 'button', class: 'small'}, 'Remove point (Esc)');
    close.addEventListener('click', unpin);
    replace(body, el('div', {class: 'point-head'}, el('span', {class: 'mono'}, formatLatLon(lat, lon)), close),
        el('div', {class: 'charts'}, el('div', {class: 'chart-box series'}, el('div', {class: 'muted small'}, 'Loading…')),
           el('div', {class: 'chart-box profile'})));
    Object.assign(pointCharts, {head, seriesKey: '', profileKey: '', series: null, profile: null});
  }
  const seriesBox = body.querySelector('.chart-box.series');
  const profileBox = body.querySelector('.chart-box.profile');

  const common = {generation: data.generation.id, parameter: storedParameter(), levelId: s.levelId,
                  forecastType: s.forecastType, forecastNumber: s.forecastNumber, geometry: s.geometry, lat, lon};
  const u = units();
  const unitKey = `${state.parameter}/${data.conversion ? data.conversion.scale + '/' + data.conversion.offset : ''}`;

  // The time series: drawn again only when something else than the time changes
  const seriesKey = JSON.stringify([common, s.level, unitKey]);
  if (seriesKey === pointCharts.seriesKey && pointCharts.series)
    pointCharts.series.setMark(parseTime(s.time).getTime());
  else
  {
    pointCharts.seriesKey = seriesKey;
    pointCharts.series = null;
    try
    {
      const ts = await api('series', {...common, level: s.level}, {key: 'series', maxAge: 5000});
      if (pointCharts.seriesKey !== seriesKey)
        return;
      const points = ts.times.map((t, i) => [parseTime(t).getTime(), shownValue(ts.values[i])]);
      const ticks = points.length ? timeTicks(points[0][0], points[points.length - 1][0]) : undefined;
      pointCharts.series = lineChart(seriesBox, {
        title: `${state.parameter} at level ${s.level}${u ? ` [${u}]` : ''}`,
        points,
        keyFormat: ticks && ticks.format,
        keyTicks: ticks,
        mark: parseTime(data.resolved.sel.time).getTime(),
        describe: (p) => `${formatShortTime(isoTime(p[0]))} UTC: ${formatValue(p[1], u)}`,
        onClick: (p) => selectTime(isoTime(p[0]), true),
        onHover: (p) => preview(p ? {time: isoTime(p[0])} : null),
      });
    }
    catch (error)
    {
      if (isAbort(error))
        return;
      pointCharts.seriesKey = '';
      replace(seriesBox);
      report(error);
    }
  }

  if (data.resolved.choices.levels.length < 2)
  {
    pointCharts.profileKey = '';
    pointCharts.profile = null;
    replace(profileBox);
    return;
  }

  // The profile: drawn again only when something else than the level changes. The old
  // profile stays until the new one has loaded.
  const profileKey = JSON.stringify([common, s.time, unitKey]);
  if (profileKey === pointCharts.profileKey && pointCharts.profile)
  {
    pointCharts.profile.setMark(s.level);
    return;
  }
  pointCharts.profileKey = profileKey;
  try
  {
    const pr = await api('profile', {...common, time: s.time}, {key: 'profile', maxAge: 5000});
    if (pointCharts.profileKey !== profileKey)
      return;
    const lt = data.contents.levelTypes[s.levelId] || {};
    pointCharts.profile = lineChart(profileBox, {
      title: `Profile at ${formatShortTime(s.time)} UTC`,
      points: pr.levels.map((l, i) => [l, shownValue(pr.values[i])]),
      vertical: true,
      invertKeys: levelsGrowDown(lt),
      mark: data.resolved.sel.level,
      describe: (p) => `Level ${p[0]}${lt.units ? ' ' + lt.units : ''}: ${formatValue(p[1], u)}`,
      onClick: (p) => {
        state.sel.level = p[0];
        pushNext = true;
        applySelection();
      },
      onHover: (p) => preview(p ? levelContents(data.contents.fields, data.resolved.sel).find((l) => l.level === p[0]) || null : null),
    });
  }
  catch (error)
  {
    if (isAbort(error))
      return;
    pointCharts.profileKey = '';
    pointCharts.profile = null;
    replace(profileBox);
    report(error);
  }
}

// Milliseconds -> "20261024T150000"
function isoTime(ms)
{
  return new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15);
}

// ### The legend

const renderLegend = debounce(async () => {
  const legend = $('legend');
  if (!data.content || !viewInfo(state.view).image || state.view.startsWith('streams'))
  {
    replace(legend);
    return;
  }
  const o = currentOptions();
  const u = units();
  try
  {
    if (compareActive() && data.compareContent)
    {
      const params = {file: data.content.file, message: data.content.message, geometry: data.resolved.sel.geometry,
                      file2: data.compareContent.file, message2: data.compareContent.message};
      if (state.projection)
        params.projection = state.projection;
      const stats = await api('stats', withConversion(params), {key: 'legend', maxAge: 60000});
      differenceLegend(legend, stats.range, u, 'B − A');
    }
    else if (o.colormap && o.colormap !== 'None')
    {
      const params = {file: data.content.file, message: data.content.message, geometry: data.resolved.sel.geometry};
      if (state.projection && projected.has(state.view))
        params.projection = state.projection;
      const [colormap, stats] = await Promise.all([
        api('colormap', {name: o.colormap}, {maxAge: 60000}),
        api('stats', withConversion(params), {maxAge: 60000}).catch(() => null),
      ]);
      const parameter = data.parameters.find((x) => x.name === storedParameter());
      colorMapLegend(legend, colormap, u, stats, data.meta.colorMapRanges || {}, (name) => setOption('colormap', name),
                     parameter ? parameter.description : '');
    }
    else
    {
      const params = {file: data.content.file, message: data.content.message, geometry: data.resolved.sel.geometry};
      if (state.projection && projected.has(state.view))
        params.projection = state.projection;
      const stats = await api('stats', withConversion(params), {key: 'legend', maxAge: 60000});
      hsvLegend(legend, stats, o, u);
    }
  }
  catch (error)
  {
    if (!isAbort(error))
      replace(legend);
  }
}, 100);

// ### The level bar

function renderLevels()
{
  const r = data.resolved;
  if (!r || !viewInfo(state.view).image || compareActive())
  {
    replace($('levelbar'));
    return;
  }
  const levels = levelContents(data.contents.fields, r.sel);
  renderLevelbar($('levelbar'), levels, r.sel.level, {
    select: (level) => {
      state.sel.level = level;
      pushNext = true;
      applySelection();
    },
    preview: (l) => preview(l),
  }, data.contents.levelTypes[r.sel.levelId]);
}

// ### Everything

function renderAll()
{
  renderDataPanel();
  renderSettingsPanel();
  renderTimeDependent();
}

// The parts that change with the time
function renderTimeDependent()
{
  renderViewPanel();
  renderTimeControls();
  renderViewer();
  renderLevels();
  renderPoint();
  document.title = data.content
      ? `${state.parameter} ${state.producer} ${formatTime(state.sel.time)} — Grid GUI`
      : 'Grid GUI';
}

// ### Keyboard

document.addEventListener('keydown', (event) => {
  const target = event.target;
  if (event.altKey || event.ctrlKey || event.metaKey ||
      (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)))
    return;
  const t = times();
  switch (event.key)
  {
    case 'ArrowLeft':
      stepTime(-1);
      break;
    case 'ArrowRight':
      stepTime(1);
      break;
    case 'Home':
      selectTime(t[0]);
      break;
    case 'End':
      selectTime(t[t.length - 1]);
      break;
    case 'ArrowUp':
    case 'ArrowDown':
    {
      if (!data.resolved)
        return;
      const levels = data.resolved.choices.levels;
      const i = levels.indexOf(data.resolved.sel.level);
      const lt = data.contents.levelTypes[data.resolved.sel.levelId] || {};
      // Up is towards smaller pressures and model levels, but towards larger heights
      const up = levelsGrowDown(lt) ? -1 : 1;
      const j = i + (event.key === 'ArrowUp' ? up : -up);
      if (j < 0 || j >= levels.length)
        return;
      state.sel.level = levels[j];
      applySelection();
      break;
    }
    case ' ':
      play();
      break;
    case 'c':
    {
      const others = data.generations.filter((g) => g.id !== data.generation.id);
      state.compare = state.compare ? '' : (others[0] ? others[0].analysisTime : '');
      run(async () => {
        await loadCompare();
        updateContent();
      }, true);
      break;
    }
    case 'Escape':
      unpin();
      break;
    case '?':
      $('help').showModal();
      break;
    default:
      return;
  }
  event.preventDefault();
});

window.addEventListener('popstate', () => {
  readUrl();
  run(loadProducer);
});

$('help-button').addEventListener('click', () => $('help').showModal());

start();
