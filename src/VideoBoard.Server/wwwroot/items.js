import { api } from './api.js';
import { askDialog, confirmDialog, h, openDialog } from './dom.js';

const FIELDS = [['name', 'Name'], ['price', 'Price'], ['salePrice', 'Sale price'], ['size', 'Size'], ['description', 'Description']];
const FIELD = /\{(\p{L}[\p{L}\p{N} _-]{0,39})\}/gu;
/** Upper and lower case, spaces, hyphens and underscores make no difference in a field's name. The same as ItemFields.Key on the server. */
const keyOf = field => field.replace(/[ _-]/g, '').toLowerCase();
let items = [];

export async function loadItems() { items = (await api('GET', 'items')).data; }
export const findItem = id => items.find(i => same(i.id, id));
export const categories = () => [...new Map(items.filter(i => i.category).map(i => [i.category.toLowerCase(), i.category])).values()].sort((a, b) => a.localeCompare(b));

/** The names of the store's own fields, such as "Calories". */
const customFields = () => [...new Map(items.flatMap(i => Object.keys(i.fields ?? {})).map(name => [keyOf(name), name]).reverse()).values()].sort((a, b) => a.localeCompare(b));
/** What can be typed on a slide to show a value of an item. */
export const placeholders = () => [...FIELDS.map(([name]) => name), ...customFields()].map(name => `{${name}}`).join(' ');

const same = (a, b) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
const byName = (a, b) => compare(a.name.toUpperCase(), b.name.toUpperCase()) || compare(a.id.toUpperCase(), b.id.toUpperCase());
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// ---- Showing item values on slides. The server does the same when deploying, in ItemFiller.cs and ItemFields.cs. Keep the two in step.

function valueOf(item, field) {
  const key = keyOf(field);
  if (key === 'code' || key === 'upc') return item.id;
  const own = Object.keys(item).find(name => name !== 'fields' && keyOf(name) === key);
  const value = own ? item[own] : Object.entries(item.fields ?? {}).find(([name]) => keyOf(name) === key)?.[1];
  return typeof value === 'number' ? value.toFixed(2) : value;
}
// A value that's missing stays visible as {price}, so it gets noticed before deploying.
const fillText = (text, item) => text?.replace(FIELD, (field, name) => valueOf(item, name) ?? field);
const fillCell = (cell, item) => {
  const missing = [...cell.matchAll(FIELD)].some(([, name]) => valueOf(item, name) == null);
  return missing ? '' : fillText(cell, item);
};

/** An element as the screen will show it: with item values instead of links. */
export function fillElement(element) {
  const { itemId, itemsFrom, ...rest } = element;
  if (itemsFrom) {
    const found = items.filter(i => i.category && same(i.category, itemsFrom.category)).sort(byName);
    if (itemsFrom.sort === 'price') found.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    return { ...rest, rows: found.map(item => itemsFrom.cells.map(cell => fillCell(cell, item))) };
  }
  const item = itemId && findItem(itemId);
  if (!item) return element;
  if (rest.runs) rest.runs = rest.runs.map(run => ({ ...run, text: fillText(run.text, item) }));
  else rest.text = fillText(rest.text, item);
  return rest;
}
export const fillSlide = slide => ({ ...slide, elements: slide.elements.map(fillElement) });

/** Links text to an item. Text that doesn't use the item yet becomes its name, and a piece that looks like a price becomes its price. */
export function linkText(element, id) {
  element.itemId = id;
  const texts = element.runs?.map(r => r.text) ?? [element.text];
  if (texts.some(text => text.match(FIELD))) return;
  if (!element.runs) { element.text = '{name}'; return; }
  const price = element.runs.findIndex(run => /^\s*\$?\s*\d*[.,]?\d+\s*$/.test(run.text));
  if (price >= 0) element.runs[price].text = element.runs[price].text.replace(/\d*[.,]?\d+/, '{price}');
  const name = element.runs.findIndex((run, i) => i !== price);
  if (name >= 0) element.runs[name].text = '{name}';
}

/** Cuts the link but keeps what the text says now. */
export function unlink(element) {
  const filled = fillElement(element);
  delete element.itemId;
  delete element.itemsFrom;
  Object.assign(element, filled);
}

// ---- Windows

const money = value => value == null ? '' : value.toFixed(2);
const matches = (item, words) => words.toLowerCase().split(/\s+/).every(word => [item.id, item.name, item.category, ...Object.values(item.fields ?? {})].some(text => text?.toLowerCase().includes(word)));
const searchBox = change => h('input', { type: 'search', placeholder: 'Search by name, code or category', 'aria-label': 'Search items', autofocus: true, oninput: change });
const shown = search => items.filter(i => matches(i, search.value.trim())).sort(byName);

/** Adds an item, or changes the one given. Resolves with the saved item, or null. */
function editItem(item) {
  return openDialog(item ? `Change ${item.name}` : 'Add an item', close => {
    const input = (name, props = {}) => h('input', { value: item?.[name] ?? '', ...props });
    const price = (name, props) => input(name, { type: 'number', min: 0, max: 999999.99, step: 0.01, value: money(item?.[name]), ...props });
    const boxes = {
      id: input('id', { required: true, disabled: !!item, pattern: '[A-Za-z0-9][A-Za-z0-9._\\-]{0,63}', title: 'Letters, digits, dots, hyphens and underscores' }),
      name: input('name', { required: true }),
      category: input('category', { list: 'item-categories' }),
      price: price('price'), salePrice: price('salePrice'),
      size: input('size'), description: input('description'),
    };
    (item ? boxes.name : boxes.id).autofocus = true;
    const labels = { id: 'UPC or code', name: 'Name', category: 'Category', price: 'Price', salePrice: 'Sale price', size: 'Size', description: 'Description' };
    const note = h('p', { class: 'bad', role: 'status' });
    const own = h('div');
    const addField = (name, value = '') => own.append(h('label', { class: 'field' }, h('span', {}, name), h('input', { value, 'data-field': name })));
    for (const name of customFields()) addField(name, valueOf(item ?? {}, name));
    const newField = async () => {
      const name = await askDialog('Add a field', 'Name, such as Calories', 'Add', { message: 'Every item gets this field. It can stay empty where it does not apply.' });
      if (!name) return;
      const taken = [...own.querySelectorAll('input')].find(box => keyOf(box.dataset.field) === keyOf(name));
      if (!taken) addField(name);
      (taken ?? own.querySelector('.field:last-child input')).focus();
    };
    return h('form', { class: 'item-form', onsubmit: async event => {
      event.preventDefault();
      const values = Object.entries(boxes).filter(([, box]) => box.value.trim() !== '').map(([name, box]) => [name, box.type === 'number' ? +box.value : box.value.trim()]);
      const saved = Object.fromEntries(values);
      const fields = [...own.querySelectorAll('input')].filter(box => box.value.trim() !== '').map(box => [box.dataset.field, box.value.trim()]);
      if (fields.length) saved.fields = Object.fromEntries(fields);
      try {
        const { data } = await api('PUT', `items/${encodeURIComponent(saved.id)}`, saved, item ? {} : { 'If-None-Match': '*' });
        await loadItems();
        close(data);
      } catch (error) { note.textContent = error.message; }
    } },
      Object.entries(boxes).map(([name, box]) => h('label', { class: 'field' }, h('span', {}, labels[name]), box)),
      own,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'small', title: 'Your own, such as Calories or Spice level', onclick: newField }, 'Add a field')),
      h('datalist', { id: 'item-categories' }, categories().map(value => h('option', { value }))),
      note,
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'primary' }, 'Save item')));
  });
}

/** Lets someone pick an item, or add one. Resolves with the item, or null. */
export async function chooseItem() {
  await loadItems();
  return openDialog('Choose an item', close => {
    const list = h('div', { class: 'item-list' });
    const draw = () => {
      const found = shown(search);
      list.replaceChildren(...found.map(item => h('button', { 'data-item': item.id, onclick: () => close(item) },
        h('span', {}, item.name, h('small', {}, [item.id, item.category].filter(Boolean).join(', '))), h('span', {}, money(item.price)))));
      if (!found.length) list.append(h('p', { class: 'quiet' }, items.length ? 'Nothing matches.' : 'There are no items yet. Add your first one below.'));
    };
    const search = searchBox(draw);
    draw();
    return [search, list, h('div', { class: 'actions' },
      h('button', { onclick: async () => { const item = await editItem(); if (item) close(item); } }, 'Add an item'),
      h('button', { onclick: () => close() }, 'Cancel'))];
  });
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Lets someone pick an item file, shows what it would change and imports it. Resolves with a line about the result, or null. */
function importFile() {
  return openDialog('Import a file', close => {
    let file = null;
    const report = h('div', { class: 'import-report' });
    const save = h('button', { class: 'primary', disabled: true }, 'Import');
    const send = async query => (await api('POST', `item-import${query}`, file)).data;
    const fail = error => { save.disabled = true; report.replaceChildren(h('p', { class: 'bad' }, error.message)); };
    // A long list stays readable, and the total is always in the heading.
    const section = (title, lines, className) => lines.length > 0 && [h('h2', { class: className }, title),
      h('ul', {}, lines.slice(0, 200).map(line => h('li', {}, line)), lines.length > 200 && h('li', { class: 'quiet' }, `and ${lines.length - 200} more`))];
    const picker = h('input', { type: 'file', accept: '.csv,.txt,.json,.xml', 'aria-label': 'Item file', onchange: async () => {
      [file] = picker.files;
      if (!file) return;
      save.disabled = true;
      report.replaceChildren(h('p', { class: 'quiet' }, 'Checking the file\u2026'));
      try {
        const { problems, warnings, added, changed, unchanged, notInFile, newFields } = await send('');
        const nothing = added.length + changed.length === 0;
        save.disabled = nothing || problems.length > 0;
        report.replaceChildren(...[
          section(`${file.name}: ${count(problems.length, 'problem')} to fix first. Nothing is imported until then.`, problems, 'bad'),
          !problems.length && [
            h('p', {}, h('b', {}, file.name), ': ', nothing ? 'Your list already matches this file.' : `${count(added.length, 'new item')}, ${changed.length} changed, ${unchanged} the same.`),
            section('Please check', warnings, 'bad'),
            section(count(newFields.length, 'new field'), newFields),
            section(`${changed.length} changed`, changed.map(item => [`${item.name}: `, item.fields.map(f => `${f.field} ${f.from ?? '(empty)'} \u2192 ${f.to ?? '(empty)'}`).join(', ')])),
            section(count(added.length, 'new item'), added.map(item => `${item.name} (${item.id})`)),
            section(`${notInFile.length} in your list but not in the file. ${notInFile.length === 1 ? 'It stays.' : 'They stay.'}`, notInFile.map(item => `${item.name} (${item.id})`)),
          ],
        ].flat(Infinity).filter(Boolean));
      } catch (error) { fail(error); }
      // So the same file can be chosen again after fixing it.
      picker.value = '';
    } });
    save.addEventListener('click', async () => {
      save.disabled = true;
      try {
        const { added, changed } = await send('?save=true');
        await loadItems();
        close(`Imported: ${count(added.length, 'new item')}, ${changed.length} changed.`);
      } catch (error) { fail(error); }
    });
    return [
      h('p', {}, 'A CSV, JSON or XML file. Each item needs a ', h('b', {}, 'code'), ' and a ', h('b', {}, 'name'), '. It can also have a price, sale price, category, size and description. Anything else becomes a field of your own.'),
      h('p', { class: 'quiet' }, 'Items are matched by code. What the file leaves out stays as it is. You see the changes before anything is saved.'),
      picker, report,
      h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Cancel'), save),
    ];
  });
}

function downloadItems() {
  const custom = customFields();
  const cell = value => /[",;\t\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  const lines = [['code', 'name', 'category', 'price', 'sale price', 'size', 'description', ...custom],
    ...items.toSorted(byName).map(item => ['code', 'name', 'category', 'price', 'salePrice', 'size', 'description', ...custom].map(field => valueOf(item, field) ?? ''))];
  // The mark at the start tells Excel that it's UTF-8.
  const url = URL.createObjectURL(new Blob(['\ufeff', lines.map(line => line.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  h('a', { href: url, download: 'items.csv' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The item list, with the button that sends changed values to the screens. */
export async function showItems(changed) {
  await loadItems();
  await openDialog('Items', close => {
    const body = h('tbody');
    const note = h('p', { role: 'status' });
    const say = (text, bad = false) => { note.textContent = text; note.className = bad ? 'bad' : 'quiet'; };
    const waiting = h('span', { class: 'waiting' });
    const update = h('button', { class: 'primary', disabled: true }, 'Update prices on screens');
    const attempt = action => async () => { try { await action(); } catch (error) { say(error.message, true); } };
    const draw = () => {
      const found = shown(search);
      body.replaceChildren(...found.map(item => h('tr', { 'data-item': item.id },
        h('td', { class: 'quiet' }, item.id), h('td', {}, item.name, item.size && h('span', { class: 'quiet' }, ` ${item.size}`)), h('td', {}, item.category ?? ''),
        h('td', { class: 'money' }, money(item.price)), h('td', { class: 'money' }, money(item.salePrice)),
        h('td', {}, h('button', { class: 'small', 'aria-label': `Change ${item.name}`, onclick: attempt(async () => { if (await editItem(item)) await refresh(`${item.name} is saved.`); }) }, 'Change'), ' ',
          h('button', { class: 'small danger', 'aria-label': `Delete ${item.name}`, onclick: attempt(async () => {
            if (!await confirmDialog(`Delete ${item.name}?`, "It can't be brought back.", 'Delete')) return;
            await api('DELETE', `items/${encodeURIComponent(item.id)}`);
            await loadItems();
            await refresh(`${item.name} is deleted.`);
          }) }, 'Delete')))));
      if (!found.length) body.append(h('tr', {}, h('td', { colSpan: 6, class: 'quiet' }, items.length ? 'Nothing matches.' : 'There are no items yet.')));
    };
    const search = searchBox(draw);
    const check = async () => {
      const { data } = await api('GET', 'item-updates');
      update.disabled = data.length === 0;
      waiting.textContent = data.length ? `Showing older values: ${data.map(s => s.name).join(', ')}` : 'Screens are up to date with this list.';
    };
    const refresh = async text => { draw(); say(text); changed(); await check(); };
    update.addEventListener('click', attempt(async () => {
      update.disabled = true;
      try {
        const { data } = await api('POST', 'item-updates');
        say(`Updated ${data.length === 1 ? '1 screen' : `${data.length} screens`}. Screens that are on change within a few seconds.`);
      } finally { await check(); }
    }));
    draw();
    attempt(check)();
    return [
      h('div', { class: 'row' }, search, h('button', { onclick: attempt(async () => { const item = await editItem(); if (item) await refresh(`${item.name} is added.`); }) }, 'Add an item'),
        h('button', { onclick: attempt(async () => { const done = await importFile(); if (done) await refresh(done); }) }, 'Import a file'),
        h('button', { title: 'As CSV, in the layout that Import a file reads', disabled: !items.length, onclick: downloadItems }, 'Download list')),
      h('div', { class: 'item-table' }, h('table', { class: 'screens' }, h('thead', {}, h('tr', {}, ['Code', 'Name', 'Category', 'Price', 'Sale price', ''].map(t => h('th', {}, t)))), body)),
      note,
      h('div', { class: 'actions' }, waiting, h('button', { onclick: () => close() }, 'Close'), update),
    ];
  });
  changed();
}
