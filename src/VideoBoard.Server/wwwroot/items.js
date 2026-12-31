import { api, mediaUrl } from './api.js';
import { askDialog, confirmDialog, h, openDialog } from './dom.js';
import { byName, customFields as customFieldsOf, FIELD, FIELDS, fillElement as fill, inStock, keyOf, same, valueOf } from './fill.js';
import { folderNews, showFolder } from './folder.js';
import { chooseMedia } from './media.js';
import { describeWhen, storeTime } from './schedule.js';
import { may } from './signin.js';

let items = [], specialList = [], timeZone, soldOutShow = 'mark', categoryNames = {};

export async function loadItems() {
  const [list, offers, soldOut, names] = await Promise.all([api('GET', 'items'), api('GET', 'specials'), api('GET', 'sold-out'), api('GET', 'category-names')]);
  items = list.data;
  ({ specials: specialList, timeZone } = offers.data);
  soldOutShow = soldOut.data.show;
  categoryNames = names.data;
}
export const allItems = () => items;
export const specials = () => specialList;
/** The store's date, weekday and time now. */
export const storeNow = () => storeTime(Date.now(), timeZone);
/** The kinds of specials in use, such as "Lunch" and "Dessert". */
export const specialKinds = () => [...new Map(specialList.filter(s => s.kind).map(s => [s.kind.toLowerCase(), s.kind])).values()].sort((a, b) => a.localeCompare(b));
export const storeZone = () => timeZone;
export const findItem = id => items.find(i => same(i.id, id));
export const categories = () => [...new Map(items.filter(i => i.category).map(i => [i.category.toLowerCase(), i.category])).values()].sort((a, b) => a.localeCompare(b));
/** What the store calls a category. Some systems only know a number for it. */
const categoryName = category => Object.entries(categoryNames).find(([key]) => same(key, category))?.[1];
export const categoryLabel = category => { const name = categoryName(category); return name ? `${name} (${category})` : category; };
const isNumber = category => /^\d+$/.test(category);

const customFields = () => customFieldsOf(items);
/** What can be typed on a slide to show a value of an item. */
export const placeholders = () => [...FIELDS.map(([name]) => name), ...customFields()].map(name => `{${name}}`).join(' ');

// ---- Items on slides

/** An element as the screen will show it: with item values instead of links. What is sold out is marked here, also if screens hide it. */
export const fillElement = element => fill(element, { items, specials: specialList, now: storeNow(), sample: true });
export const fillSlide = slide => ({ ...slide, elements: slide.elements.map(fillElement) });

/** Shows whatever the special is at the moment. */
export function linkToSpecial(element) {
  linkText(element, '');
  delete element.itemId;
  element.special = true;
}

/** Links text to an item. Text that doesn't use the item yet becomes its name, and a piece that looks like a price becomes its price. */
export function linkText(element, id) {
  delete element.special;
  delete element.specialKind;
  element.itemId = id;
  // From now on it's the picture of the item.
  if (element.type === 'text') delete element.mediaId;
  const texts = element.runs?.map(r => r.text) ?? [element.text ?? ''];
  if (texts.some(text => text.match(FIELD))) return;
  if (!element.runs) { element.text = element.type === 'shape' ? '${price}' : '{name}'; return; }
  const price = element.runs.findIndex(run => /^\s*\$?\s*\d*[.,]?\d+\s*$/.test(run.text));
  if (price >= 0) element.runs[price].text = element.runs[price].text.replace(/\d*[.,]?\d+/, '{price}');
  const name = element.runs.findIndex((run, i) => i !== price);
  if (name >= 0) element.runs[name].text = '{name}';
  const below = element.runs.find((run, i) => run.newLine && i !== price && i !== name);
  if (below) below.text = '{description}';
}

/** Makes an image show the picture of an item. */
export function linkPicture(element, id) {
  unlinkPicture(element);
  element.itemId = id;
}

/** Makes an image show the picture of whatever the special is. */
export function linkPictureToSpecial(element) {
  unlinkPicture(element);
  element.special = true;
}

function unlinkPicture(element) {
  for (const name of ['mediaId', 'itemId', 'special', 'specialKind']) delete element[name];
}

export async function setPicture(item, mediaId) {
  await api('PUT', `items/${encodeURIComponent(item.id)}`, { ...item, mediaId });
  await loadItems();
}

/** Cuts the link but keeps what the text says now, or the picture it shows. */
export function unlink(element) {
  // Text gets regular prices, because it can't change back after a sale. The same goes for what is sold out.
  const filled = fill(element, { items: inStock(items), specials: specialList, sample: true, now: element.type === 'image' ? storeNow() : undefined });
  for (const run of filled.runs ?? []) delete run.gap;
  if (element.special) delete element.text;
  delete element.special;
  delete element.specialKind;
  delete element.itemId;
  delete element.itemsFrom;
  Object.assign(element, filled);
}

// ---- Windows

/** A small picture of an item, or an empty space of that size so names line up. */
const thumbnail = item => h('span', { class: 'thumbnail' }, item.mediaId && h('img', { src: mediaUrl(item.mediaId), alt: '', loading: 'lazy' }));
export const money = value => value == null ? '' : value.toFixed(2);
/** A price as the store has it, such as "8.99" or "3 for 5.00". */
export const priceText = (price, deal) => deal ? `${deal.quantity} for ${money(deal.price)}` : money(price);
const matches = (item, words) => words.toLowerCase().split(/\s+/).every(word => [item.id, item.name, item.category, item.category && categoryName(item.category), ...Object.values(item.fields ?? {})].some(text => text?.toLowerCase().includes(word)));
const searchBox = change => h('input', { type: 'search', placeholder: 'Search by name, code or category', 'aria-label': 'Search items', autofocus: true, oninput: change });
const shown = search => items.filter(i => matches(i, search.value.trim())).sort(byName);

/** Adds an item, or changes the one given. Resolves with the saved item, or null. */
function editItem(item) {
  return openDialog(item ? `Change ${item.name}` : 'Add an item', close => {
    const input = (name, props = {}) => h('input', { value: item?.[name] ?? '', ...props });
    const price = (name, props) => input(name, { type: 'number', min: 0, max: 999999.99, step: 0.01, value: money(item?.[name]), ...props });
    const several = deal => h('input', { type: 'number', min: 1, max: 999, step: 1, value: item?.[deal]?.quantity ?? '', placeholder: '1', title: 'With 3, the price is for three, such as 3 for 5.00' });
    const boxes = {
      id: input('id', { required: true, disabled: !!item, pattern: '[A-Za-z0-9][A-Za-z0-9._\\-]{0,63}', title: 'Letters, digits, dots, hyphens and underscores' }),
      name: input('name', { required: true }),
      category: input('category', { list: 'item-categories', value: item?.category ? categoryName(item.category) ?? item.category : '' }),
      price: price('price', { value: money(item?.deal?.price ?? item?.price) }), quantity: several('deal'),
      salePrice: price('salePrice', { value: money(item?.saleDeal?.price ?? item?.salePrice) }), saleQuantity: several('saleDeal'),
      saleStart: input('saleStart', { type: 'date' }), saleEnd: input('saleEnd', { type: 'date' }),
      size: input('size'), description: input('description'),
    };
    (item ? boxes.name : boxes.id).autofocus = true;
    const labels = { id: 'UPC or code', name: 'Name', category: 'Category', price: 'Price', quantity: 'Price is for', salePrice: 'Sale price', saleQuantity: 'Sale price is for', saleStart: 'Sale starts', saleEnd: 'Sale ends', size: 'Size', description: 'Description' };
    boxes.saleStart.title = boxes.saleEnd.title = 'The sale price shows on these days, next to the regular price. Without dates it is only used for specials.';
    const note = h('p', { class: 'bad', role: 'status' });
    const own = h('div');
    let { mediaId } = item ?? {};
    const picture = h('div', { class: 'row item-picture' });
    const drawPicture = () => picture.replaceChildren(...[
      mediaId && thumbnail({ mediaId }),
      h('button', { type: 'button', class: 'small', onclick: async () => {
        const chosen = await chooseMedia('image');
        if (chosen) { mediaId = chosen.id; drawPicture(); }
      } }, mediaId ? 'Change picture' : 'Choose a picture'),
      mediaId && h('button', { type: 'button', class: 'small', onclick: () => { mediaId = undefined; drawPicture(); } }, 'Remove it'),
    ].filter(Boolean));
    drawPicture();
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
      const { quantity, saleQuantity, ...saved } = Object.fromEntries(values);
      // The server works out the price of one.
      if (quantity > 1 && saved.price != null) { saved.deal = { quantity, price: saved.price }; delete saved.price; }
      if (saleQuantity > 1 && saved.salePrice != null) { saved.saleDeal = { quantity: saleQuantity, price: saved.salePrice }; delete saved.salePrice; }
      // The box shows names, and the item keeps the number.
      if (saved.category) saved.category = same(categoryName(item?.category ?? ''), saved.category) ? item.category : Object.entries(categoryNames).find(([, name]) => same(name, saved.category))?.[0] ?? saved.category;
      const fields = [...own.querySelectorAll('input')].filter(box => box.value.trim() !== '').map(box => [box.dataset.field, box.value.trim()]);
      if (fields.length) saved.fields = Object.fromEntries(fields);
      if (mediaId) saved.mediaId = mediaId;
      try {
        const { data } = await api('PUT', `items/${encodeURIComponent(saved.id)}`, saved, item ? {} : { 'If-None-Match': '*' });
        await loadItems();
        close(data);
      } catch (error) { note.textContent = error.message; }
    } },
      Object.entries(boxes).map(([name, box]) => h('label', { class: 'field' }, h('span', {}, labels[name]), box)),
      may('editor') && h('div', { class: 'field' }, h('span', {}, 'Picture'), picture),
      own,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'small', title: 'Your own, such as Calories or Spice level', onclick: newField }, 'Add a field')),
      h('datalist', { id: 'item-categories' }, categories().map(value => h('option', { value: categoryName(value) ?? value }))),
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
      list.replaceChildren(...found.map(item => h('button', { 'data-item': item.id, onclick: () => close(item) }, items.some(i => i.mediaId) && thumbnail(item),
        h('span', { class: 'name' }, item.name, h('small', {}, [item.id, item.category && categoryLabel(item.category)].filter(Boolean).join(', '))), h('span', {}, priceText(item.price, item.deal)))));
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
      h('p', {}, 'A CSV, JSON or XML file. Each item needs a ', h('b', {}, 'code'), ' and a ', h('b', {}, 'name'), '. It can also have a price, price quantity, sale price, sale price quantity, sale start, sale end, category, size and description. Anything else becomes a field of your own.'),
      h('p', { class: 'quiet' }, 'Items are matched by code. What the file leaves out stays as it is. You see the changes before anything is saved.'),
      picker, report,
      h('div', { class: 'actions' }, h('button', { title: 'Files that another system puts in a folder', onclick: async () => { await showFolder(customFields()); close(); } }, 'From a folder\u2026'), h('span', { class: 'space' }), h('button', { onclick: () => close() }, 'Cancel'), save),
    ];
  });
}

function downloadItems() {
  const custom = customFields();
  const cell = value => /[",;\t\r\n]|^\s|\s$/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  const columns = ['code', 'name', 'category', 'price', ...items.some(i => i.deal) ? ['price quantity'] : [], 'sale price', ...items.some(i => i.saleDeal) ? ['sale price quantity'] : [], 'sale start', 'sale end', 'size', 'description', ...custom];
  // With a quantity beside it, it's the price of all of them.
  const value = (item, column) => column === 'price' ? money(item.deal?.price ?? item.price) : column === 'sale price' ? money(item.saleDeal?.price ?? item.salePrice) : valueOf(item, column) ?? '';
  const lines = [columns, ...items.toSorted(byName).map(item => columns.map(column => value(item, column)))];
  // The mark at the start tells Excel that it's UTF-8.
  const url = URL.createObjectURL(new Blob(['\ufeff', lines.map(line => line.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
  h('a', { href: url, download: 'items.csv' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The line at the bottom of a window that says which screens show older prices, with the button that updates them. @param close null when it isn't in a window */
export function updateBar(close) {
  const note = h('p', { role: 'status' });
  const say = (text, bad = false) => { note.textContent = text; note.className = bad ? 'bad' : 'quiet'; };
  const waiting = h('span', { class: 'waiting' });
  const attempt = action => async () => { try { await action(); } catch (error) { say(error.message, true); } };
  const check = attempt(async () => {
    const { data } = await api('GET', 'item-updates');
    update.disabled = data.length === 0;
    waiting.textContent = data.length ? `Showing older values: ${data.map(s => s.name).join(', ')}` : 'Screens are up to date with this list.';
  });
  const update = h('button', { class: 'primary', disabled: true, onclick: attempt(async () => {
    update.disabled = true;
    try {
      const { data } = await api('POST', 'item-updates');
      say(`Updated ${data.length === 1 ? '1 screen' : `${data.length} screens`}. Screens that are on change within a few seconds.`);
    } finally { await check(); }
  }) }, 'Update prices on screens');
  return { nodes: [note, h('div', { class: 'actions' }, waiting, close && h('button', { onclick: () => close() }, 'Close'), update)], say, attempt, check };
}

/** Lets someone name the categories. Resolves with true when it's saved. */
function nameCategories() {
  return openDialog('Category names', close => {
    const note = h('p', { class: 'bad', role: 'status' });
    const boxes = categories().sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(category => {
      const inside = items.filter(i => same(i.category, category)).sort(byName);
      return { category, inside, box: h('input', { value: categoryName(category) ?? '', maxLength: 60, placeholder: category, 'aria-label': `Name of ${category}` }) };
    });
    return h('form', { onsubmit: async event => {
      event.preventDefault();
      // Names of categories without items now stay, for when they come back.
      const names = Object.fromEntries([...Object.entries(categoryNames).filter(([key]) => !boxes.some(b => same(b.category, key))), ...boxes.map(({ category, box }) => [category, box.value])]);
      try { await api('PUT', 'category-names', names); await loadItems(); close(true); } catch (error) { note.textContent = error.message; }
    } },
      h('p', {}, 'For systems that only export a number, such as 12 for the deli. You see these names when you choose a category for a table. Later imports keep them.'),
      h('div', { class: 'item-table' }, h('table', { class: 'screens' }, h('thead', {}, h('tr', {}, ['In the list', 'Items', 'Your name for it'].map(t => h('th', {}, t)))),
        h('tbody', {}, boxes.map(({ category, inside, box }) => h('tr', {}, h('td', {}, category), h('td', { class: 'quiet' }, `${inside.length}: ${inside.slice(0, 3).map(i => i.name).join(', ')}${inside.length > 3 ? '\u2026' : ''}`), h('td', {}, box)))))),
      note,
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'primary' }, 'Save names')));
  });
}

/** The item list, with the button that sends changed values to the screens. Needs loadItems first. @param close null when it isn't in a window */
export function itemList({ close = null, changed = () => {} } = {}) {
  const body = h('tbody');
  const { nodes, say, attempt, check } = updateBar(close);
  const onlySoldOut = h('input', { type: 'checkbox', onchange: () => draw() });
  const soldOutCount = h('span');
  // Unlike other changes, this goes to the screens right away.
  const sendSoldOut = async (path, body, text) => {
    const { data } = await api('PUT', path, body);
    await loadItems();
    await refresh(`${text} ${data.length ? `Changed on ${count(data.length, 'screen')}, within a few seconds for those that are on.` : 'No screen shows it now.'}`);
  };
  const show = h('select', { onchange: attempt(async () => {
    const hides = show.value === 'hide';
    try { await sendSoldOut('sold-out', { show: show.value }, hides ? 'Screens now hide what is sold out.' : 'Screens now show what is sold out, with "Sold out" instead of the price.'); } finally { show.value = soldOutShow; }
  }) }, h('option', { value: 'mark' }, 'Say "Sold out"'), h('option', { value: 'hide' }, 'Hide the item'));
  show.value = soldOutShow;
  const names = h('button', { onclick: attempt(async () => { if (await nameCategories()) await refresh('The names are saved.'); }) }, 'Category names');
  const draw = () => {
    const unnamed = categories().filter(c => isNumber(c) && !categoryName(c)).length;
    names.hidden = !categories().length;
    names.title = unnamed ? `${count(unnamed, 'category is', 'categories are')} only a number` : 'What you call each category';
    names.textContent = unnamed ? `Name ${count(unnamed, 'category', 'categories')}` : 'Category names';
    const total = items.filter(i => i.soldOut).length;
    soldOutCount.textContent = `Only sold out (${total})`;
    if (!total) onlySoldOut.checked = false;
    onlySoldOut.disabled = !total;
    const found = shown(search).filter(i => !onlySoldOut.checked || i.soldOut);
    body.replaceChildren(...found.map(item => h('tr', { 'data-item': item.id },
      h('td', { class: 'quiet' }, item.id), h('td', {}, items.some(i => i.mediaId) && thumbnail(item), item.name, item.size && h('span', { class: 'quiet' }, ` ${item.size}`)), h('td', {}, item.category ? categoryLabel(item.category) : ''),
      h('td', { class: 'money' }, priceText(item.price, item.deal)), h('td', { class: 'money' }, priceText(item.salePrice, item.saleDeal), (item.saleStart || item.saleEnd) && h('div', { class: 'quiet' }, describeWhen({ startDate: item.saleStart, endDate: item.saleEnd }))),
      h('td', {}, h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: !!item.soldOut, 'aria-label': `${item.name} is sold out`, title: 'Changes it on every screen right away', onchange: event => {
        const { checked } = event.target;
        event.target.disabled = true;
        return attempt(async () => {
          try { await sendSoldOut(`items/${encodeURIComponent(item.id)}/sold-out`, { soldOut: checked }, checked ? `${item.name} is sold out.` : `${item.name} is back.`); } finally { draw(); }
        })();
      } })),
      h('td', {}, h('button', { class: 'small', 'aria-label': `Change ${item.name}`, onclick: attempt(async () => { if (await editItem(item)) await refresh(`${item.name} is saved.`); }) }, 'Change'), ' ',
        h('button', { class: 'small danger', 'aria-label': `Delete ${item.name}`, onclick: attempt(async () => {
          if (!await confirmDialog(`Delete ${item.name}?`, "It can't be brought back.", 'Delete')) return;
          await api('DELETE', `items/${encodeURIComponent(item.id)}`);
          await loadItems();
          await refresh(`${item.name} is deleted.`);
        }) }, 'Delete')))));
    if (!found.length) body.append(h('tr', {}, h('td', { colSpan: 7, class: 'quiet' }, items.length ? 'Nothing matches.' : 'There are no items yet.')));
  };
  const search = searchBox(draw);
  const refresh = async text => { draw(); say(text); changed(); await check(); };
  draw();
  check();
  const { news, refresh: refreshNews } = folderNews(customFields(), async text => { await loadItems(); await refresh(text); });
  return [
    news,
    h('div', { class: 'row' }, search, h('button', { onclick: attempt(async () => { const item = await editItem(); if (item) await refresh(`${item.name} is added.`); }) }, 'Add an item'),
      h('button', { onclick: attempt(async () => { const done = await importFile(); if (done) await refresh(done); await refreshNews(); }) }, 'Import a file'),
      h('button', { title: 'As CSV, in the layout that Import a file reads', disabled: !items.length, onclick: downloadItems }, 'Download list'), names),
    h('div', { class: 'row sold-out-row' }, h('label', {}, onlySoldOut, ' ', soldOutCount), h('label', {}, 'On screens, when sold out: ', show)),
    h('div', { class: 'item-table' }, h('table', { class: 'screens' }, h('thead', {}, h('tr', {}, ['Code', 'Name', 'Category', 'Price', 'Sale price', 'Sold out', ''].map(t => h('th', {}, t)))), body)),
    ...nodes,
  ];
}

export async function showItems(changed) {
  await loadItems();
  await openDialog('Items', close => itemList({ close, changed }));
  changed();
}
