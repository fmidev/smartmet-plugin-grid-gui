// The Info view: the producer, generation, file and content records of the message, the
// attributes of the message with a filter, and for GRIB messages the ecCodes dump
// (as grib_dump prints it, with the meanings of the code table values as comments).

import {api, isAbort} from './api.js';
import {el, replace} from './dom.js';

export function renderInfo(container, info, message)
{
  const sections = [];
  for (const [title, record] of Object.entries(info))
  {
    if (title === 'Attributes')
      continue;
    sections.push(el('section', {class: 'info-section'},
        el('h3', {}, title),
        el('table', {class: 'info-table'},
            el('tbody', {}, Object.entries(record).map(([k, v]) =>
                el('tr', {}, el('th', {}, k), el('td', {class: 'mono'}, String(v))))))));
  }

  const attributes = info.Attributes || [];
  const body = el('tbody');
  const filter = el('input', {type: 'search', placeholder: `Filter ${attributes.length} attributes`,
                              'aria-label': 'Filter the attributes'});
  const fill = () => {
    const f = filter.value.trim().toLowerCase();
    replace(body, attributes
        .filter(([k, v]) => !f || k.toLowerCase().includes(f) || String(v).toLowerCase().includes(f))
        .map(([k, v]) => el('tr', {}, el('th', {class: 'mono'}, k.replace(/^message\[\d+\]\./, '')),
            el('td', {class: 'mono'}, String(v)))));
  };
  filter.addEventListener('input', fill);
  fill();

  replace(container,
      el('div', {class: 'info-grid'}, sections),
      el('section', {class: 'info-section'}, el('h3', {}, 'Attributes'), filter,
          el('table', {class: 'info-table'}, body)),
      message ? renderDump(message) : null);
}

// The grib_dump section. A key and the comment lines before it (default mode) form one
// group for the filter, so that a match in the comment keeps the key and vice versa.
function renderDump({file, message})
{
  const mode = el('select', {'aria-label': 'Dump mode'},
      el('option', {value: 'default'}, 'Keys with code table meanings (grib_dump)'),
      el('option', {value: 'wmo'}, 'Octets of the sections (grib_dump -O)'));
  const filter = el('input', {type: 'search', placeholder: 'Filter the dump', 'aria-label': 'Filter the dump'});
  const pre = el('pre', {class: 'dump mono'}, el('span', {class: 'muted'}, 'Loading…'));
  const section = el('section', {class: 'info-section'},
      el('h3', {}, 'ecCodes dump'), el('div', {class: 'dump-controls'}, mode, filter), pre);

  let groups = [];

  const fill = () => {
    const f = filter.value.trim().toLowerCase();
    const shown = groups.filter((g) => !f || g.text.includes(f));
    replace(pre, shown.flatMap((g) => g.lines.map((line) =>
        el('span', {class: isComment(line) ? 'dump-comment' : null}, line + '\n'))));
  };

  const load = () => {
    replace(pre, el('span', {class: 'muted'}, 'Loading…'));
    api('dump', {file, message, mode: mode.value}, {key: 'dump'})
        .then((dump) => {
          if (!dump.available)
          {
            section.hidden = true;
            return;
          }
          groups = group(dump.text, mode.value === 'default');
          fill();
        })
        .catch((error) => {
          if (!isAbort(error))
            replace(pre, el('span', {class: 'error'}, `The dump failed: ${error.message}`));
        });
  };

  mode.addEventListener('change', load);
  filter.addEventListener('input', fill);
  load();
  return section;
}

function isComment(line)
{
  return /^\s*#/.test(line);
}

function group(text, commentsBefore)
{
  const groups = [];
  let pending = [];
  for (const line of text.replace(/\n$/, '').split('\n'))
  {
    pending.push(line);
    if (commentsBefore && isComment(line) && !line.includes('#-READ ONLY-'))
      continue;
    groups.push({lines: pending, text: pending.join('\n').toLowerCase()});
    pending = [];
  }
  if (pending.length)
    groups.push({lines: pending, text: pending.join('\n').toLowerCase()});
  return groups;
}
