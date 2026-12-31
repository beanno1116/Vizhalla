import { showAlerts } from './alerts.js';
import { api, idFrom, isFont, isVideo, mediaUrl, upload } from './api.js';
import { attention } from './folder.js';
import { showBackup } from './backup.js';
import { around, Canvas, round } from './canvas.js';
import { askDialog, confirmDialog, h, openDialog } from './dom.js';
import { recoverDeck, undoDeploy } from './earlier.js';
import { fontStyle, loadFonts, uploadedFonts } from './fonts.js';
import { chooseItem, fillSlide, findItem, loadItems, setPicture, showItems, storeNow } from './items.js';
import { hasLetters, Inspector } from './inspector.js';
import { chooseScreens, licenseNews, readLicense, showLicense } from './license.js';
import { chooseMedia } from './media.js';
import { enter, renderSlide, whenReady } from './renderer.js';
import { showPeople } from './people.js';
import { drawShape, SHAPES } from './shapes.js';
import { accountButton, may } from './signin.js';
import { DeckStore, newId } from './store.js';
import { dayPlan, fillSlide as fillPlayed, nextSlide, programAt } from './program.js';
import { addDays, describeDate, describeTime, describeWhen, momentOn, storeTime } from './schedule.js';
import { problemsOf, showWeek, sourceOf } from './week.js';
import { chooseKind, showSpecials } from './specials.js';
import { chooseNewDeck } from './templates.js';
import { editSchedule } from './when.js';

// The first is what a deck has when it doesn't say.
const SCREEN_SHAPES = [['16:9', 'Wide screen (16:9)'], ['9:16', 'Upright screen (9:16)'], ['4:3', 'Older screen (4:3)']];
const shapeOf = deck => deck?.screenShape ?? SCREEN_SHAPES[0][0];
const aspectOf = deck => { const [width, height] = shapeOf(deck).split(':'); return width / height; };
const deckLabel = deck => shapeOf(deck) === '9:16' ? `${deck.name} (upright)` : deck.name;
const $ = id => document.getElementById(id);
const store = new DeckStore();
const canvas = new Canvas($('viewport'), store);
const inspector = new Inspector($('inspector'), store, { chooseMedia: pickMedia, chooseItem: pickItem, choosePicture, openSpecials: () => guard(openSpecials)(), duplicate, remove, lock, unlock, play: elements => canvas.play(elements) });
let decks = [];
let clipboard = [];

const blankSlide = id => ({ id, durationSeconds: 10, transition: { type: 'fade', durationMs: 600 }, backgroundColor: '#111827', elements: [] });
const blankDeck = name => ({ schemaVersion: 1, name, slides: [blankSlide('slide-1')] });

/** Runs something from a button and shows what went wrong, if anything. */
const guard = action => async (...args) => {
  try { await action(...args); }
  catch (error) { showError(error); }
};
function showError(error) {
  console.error(error);
  return openDialog("That didn't work", close => [h('p', {}, error.message), h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => close() }, 'OK'))]);
}

// ---- Top bar

const deckPicker = h('select', { 'aria-label': 'Deck', onchange: guard(async event => openDeck(event.target.value)) });
const deckName = h('input', { id: 'deck-name', 'aria-label': 'Deck name', oninput: event => store.change(deck => { deck.name = event.target.value; }, { key: 'deck-name', origin: 'typing' }) });
const status = h('span', { id: 'status', role: 'status' });
const undoButton = h('button', { title: 'Undo (Ctrl+Z)', onclick: () => store.undo() }, 'Undo');
const redoButton = h('button', { title: 'Redo (Ctrl+Y)', onclick: () => store.redo() }, 'Redo');
const shape = h('select', { 'aria-label': 'Screen shape', title: 'The screens this deck is made for', onchange: () => store.change(deck => { if (shape.value === SCREEN_SHAPES[0][0]) delete deck.screenShape; else deck.screenShape = shape.value; }) }, SCREEN_SHAPES.map(([value, name]) => h('option', { value }, name)));
const itemsButton = h('button', { onclick: guard(async () => { await store.save(); await showItems(redraw); await checkFolder(); }) });
const backupButton = h('button', { onclick: guard(openBackup) });
const alertsButton = h('button', { onclick: guard(() => showAlerts(showAlertsProblem)) });
const licenseButton = h('button', { onclick: guard(async () => showLicenseNews(await showLicense(may('support')))) });
$('bar').append(deckPicker, deckName,
  h('button', { onclick: guard(newDeck) }, 'New'),
  h('button', { onclick: guard(copyDeck) }, 'Copy'),
  h('button', { class: 'danger', onclick: guard(deleteDeck) }, 'Delete'),
  itemsButton,
  h('button', { title: 'Daily specials and their prices', onclick: guard(openSpecials) }, 'Specials'),
  // What someone may not do isn't there. The board server checks it too.
  ...(may('support') ? [backupButton, alertsButton] : []),
  ...(may('owner') ? [h('button', { title: 'Who can sign in, and what they can do', onclick: guard(async () => { await store.save(); await showPeople(); }) }, 'People')] : []),
  licenseButton, undoButton, redoButton, status, h('span', { class: 'space' }), shape,
  h('button', { onclick: guard(preview) }, 'Preview'),
  h('button', { class: 'primary', onclick: guard(showScreens) }, 'Deploy'),
  ...[accountButton(() => store.save())].filter(Boolean));

/** Shows the deck in the shape of its screens. */
function showShape() {
  shape.value = shapeOf(store.deck);
  canvas.aspect = aspectOf(store.deck);
  document.documentElement.style.setProperty('--shape', canvas.aspect);
}

async function refreshDecks() {
  decks = (await api('GET', 'decks')).data;
  deckPicker.replaceChildren(...decks.map(d => h('option', { value: d.id, selected: d.id === store.deckId }, deckLabel(d))));
}

async function openDeck(id) {
  try {
    await store.save();
    await store.open(id);
    localStorage.setItem('board-deck', id);
  } finally {
    await refreshDecks();
  }
}

async function addDeck(name, deck) {
  await store.save();
  await store.create(idFrom(name, decks.map(d => d.id), 'deck'), deck);
  localStorage.setItem('board-deck', store.deckId);
  await refreshDecks();
}

async function newDeck() {
  const deck = await chooseNewDeck({ blank: blankDeck, taken: decks.map(d => d.name), upright: shapeOf(store.deck) === '9:16', recover: await recovering() });
  if (deck) await openNew(deck);
}

/** How to bring back a deleted deck from the window for a new one. Undefined if there are none. */
async function recovering() {
  const deleted = (await api('GET', 'deleted-decks')).data;
  if (deleted.length) return { count: deleted.length, choose: () => recoverDeck(deleted) };
}

/** @param deck a new one, or { recovered } with the id of one that was brought back */
const openNew = deck => deck.recovered ? openDeck(deck.recovered) : addDeck(deck.name, deck);

async function copyDeck() {
  const name = await askDialog('Copy this deck', 'Name for the copy', 'Copy', { value: `${store.deck.name} copy` });
  if (name) await addDeck(name, { ...structuredClone(store.deck), name });
}

async function deleteDeck() {
  if (!await confirmDialog('Delete this deck?', `You can bring "${store.deck.name}" back for 90 days, with Deleted decks in the New window.`, 'Delete')) return;
  await store.save().catch(() => {});
  await api('DELETE', `decks/${store.deckId}`);
  store.close();
  await openFirst();
}

async function openFirst() {
  await loadFonts();
  await loadItems();
  await refreshDecks();
  const last = localStorage.getItem('board-deck');
  const id = decks.find(d => d.id === last)?.id ?? decks[0]?.id;
  if (id) { await openDeck(id); return; }
  const first = 'My first board';
  // The editor can't do anything without a deck, so closing the window also makes one.
  const deck = await chooseNewDeck({ title: 'Make your first deck', message: 'A deck is a set of slides that plays in a loop. Start with a blank one, or with a template that you make your own.', name: first, blank: blankDeck, taken: [], recover: await recovering() }) ?? blankDeck(first);
  await openNew(deck);
}

// ---- Adding items

/** Shows the slides again after item values changed. */
function redraw() {
  canvas.render();
  inspector.render();
  renderSlides(true);
}

/** The button itself says so when the nightly backup fails. Nobody opens the window to look for that. */
function showBackupProblem({ problem }) {
  backupButton.className = problem ? 'danger' : '';
  backupButton.textContent = problem ? 'Backup failed' : 'Backup';
  backupButton.title = problem ?? 'Save everything to a file, or bring it back';
}
showBackupProblem({});
/** The same for the emails about screens that are offline. */
function showAlertsProblem({ problem }) {
  alertsButton.className = problem ? 'danger' : '';
  alertsButton.textContent = problem ? 'Email failed' : 'Alerts';
  alertsButton.title = problem ?? 'Get an email when a screen goes offline';
}
showAlertsProblem({});
/** And for price files from a folder, in the window with the items. */
function showFolderNews(status) {
  const news = status && attention(status);
  itemsButton.className = news ? 'danger' : '';
  itemsButton.textContent = news?.text ?? 'Items';
  itemsButton.title = news?.why ?? 'Your items and their prices';
}
showFolderNews(null);
/** And for the license. Its button is only there when something is wrong. Otherwise it's in the Deploy window, with the screens. */
function showLicenseNews(status) {
  const news = status && licenseNews(status);
  licenseButton.className = 'danger';
  licenseButton.textContent = news?.text ?? '';
  licenseButton.title = news?.why ?? '';
  licenseButton.hidden = !news;
}
showLicenseNews(null);
/** Asks right away which screens stay on when there are too many, because the TVs show nothing until then. */
async function checkLicense() {
  let status = await readLicense();
  showLicenseNews(status);
  if (!status.mustChoose || !may('support') || document.querySelector('dialog[open]')) return;
  await chooseScreens(status);
  status = await readLicense();
  showLicenseNews(status);
}
const checkFolder = async () => showFolderNews((await api('GET', 'folder-import')).data);
async function watchProblems() {
  // Without a server there are other signs of that.
  try {
    await checkLicense();
    await checkFolder();
    if (may('support')) {
      showBackupProblem((await api('GET', 'nightly-backup')).data);
      showAlertsProblem((await api('GET', 'alerts')).data);
    }
  } catch { /* the next try may work */ }
  setTimeout(watchProblems, 5 * 60000);
}

async function openBackup() {
  await store.save();
  const before = JSON.stringify((await api('GET', 'backup')).data.canUndo);
  await showBackup(showBackupProblem);
  // The window can also be closed with Esc, so ask the server whether something was restored.
  if (JSON.stringify((await api('GET', 'backup')).data.canUndo) !== before) location.reload();
}

async function openSpecials() {
  await store.save();
  await showSpecials(redraw);
}

async function pickItem() {
  // Save first, so the server knows which items this deck uses.
  await store.save().catch(() => {});
  const item = await chooseItem();
  redraw();
  return item;
}

async function addSpecial() {
  await loadItems();
  const choice = await chooseKind();
  if (!choice) return;
  add({ type: 'text', x: 5, y: 25, w: 50, h: 16, special: true, ...(choice.kind ? { specialKind: choice.kind } : {}), runs: [{ text: '{name}' }, { text: '  {price}', color: '#ff3b5c' }, { text: '{description}', newLine: true, fontSize: 3.4 }], style: { fontSize: 7, fontFamily: 'Oswald, sans-serif', spread: true } });
}

/** Gives an item a picture from the settings of a slide. */
async function choosePicture(item) {
  const picture = await pickMedia('image');
  if (!picture) return;
  await setPicture(item, picture.id);
  redraw();
}

async function addItemPicture() {
  const item = await pickItem();
  if (!item) return;
  if (!item.mediaId) await choosePicture(item);
  const { mediaId } = findItem(item.id) ?? {};
  // Without a picture there would be nothing to show.
  if (mediaId) add({ type: 'image', x: 30, y: 20, w: 40, h: 40, itemId: item.id, fit: 'contain' }, { ratio: await mediaRatio(mediaId) });
}

async function addSpecialPicture() {
  await loadItems();
  const choice = await chooseKind();
  if (choice) add({ type: 'image', x: 55, y: 20, w: 35, h: 50, special: true, ...(choice.kind ? { specialKind: choice.kind } : {}), fit: 'contain' });
}

async function addMenuItem() {
  const item = await pickItem();
  if (item) add({ type: 'text', x: 5, y: 25, w: 40, h: 8, itemId: item.id, runs: [{ text: '{name}' }, { text: '  {price}', color: '#ff3b5c', fontSize: 3.5 }], style: { fontSize: 5, fontFamily: 'Oswald, sans-serif', verticalAlign: 'middle' } });
}

function add(element, { ratio } = {}) {
  const { slide, selected } = store;
  if (!slide) return;
  if (ratio) element.h = round(Math.min(80, element.w * canvas.aspect / ratio));
  // Go below what's selected, so a list can be built quickly.
  const under = selected.length ? around(selected) : null;
  if (under && under.y + under.h + element.h <= 100) Object.assign(element, { x: under.x, y: round(under.y + under.h) });
  const item = { id: newId(element.type, slide.elements.map(e => e.id)), style: {}, ...element };
  store.change(() => store.slide.elements.push(item));
  store.select([item.id]);
}

async function addMedia(kind) {
  const item = await pickMedia(kind);
  if (item) await placeMedia(item);
}
async function placeMedia(item) {
  add({ type: isVideo(item.id) ? 'video' : 'image', x: 30, y: 20, w: 40, h: 40, mediaId: item.id, fit: 'contain' }, { ratio: await mediaRatio(item.id) });
}

function addShape(shape) {
  const { ratio = 1 } = SHAPES[shape];
  add({ type: 'shape', shape, x: 40, y: 30, w: ratio > 3 ? 40 : 20, h: 20, ...(shape === 'tag' ? { text: '$0.00' } : {}), style: { backgroundColor: shape === 'star' || shape === 'burst' ? '#facc15' : '#ff3b5c', fontSize: 5, fontWeight: 700, align: 'center', verticalAlign: 'middle' } }, { ratio });
}

const LISTED = 'First entry\nSecond entry\nThird entry';
const TOOLS = [
  ['Text', [
    ['Text', () => add({ type: 'text', x: 10, y: 10, w: 40, h: 10, text: 'New text', style: { fontSize: 6, verticalAlign: 'middle' } })],
    ['Heading', () => add({ type: 'text', x: 5, y: 5, w: 40, h: 15, text: 'HEADING', style: { fontSize: 11, fontWeight: 700, fontFamily: 'Oswald, sans-serif', verticalAlign: 'middle', glow: '#e026d9' } })],
    ['Paragraph', () => add({ type: 'text', x: 10, y: 20, w: 40, h: 25, text: 'Write a few sentences here. The text wraps to fit the width of the box.', style: { fontSize: 3.5 } })],
  ]],
  ['List', [
    ['Unordered list', () => add({ type: 'text', x: 10, y: 20, w: 40, h: 25, text: LISTED, style: { fontSize: 5, list: 'bullet' } })],
    ['Ordered list', () => add({ type: 'text', x: 10, y: 20, w: 40, h: 25, text: LISTED, style: { fontSize: 5, list: 'number' } })],
    ['From item list', addMenuItem],
    ['Item + price', () => add({ type: 'text', x: 5, y: 25, w: 40, h: 8, runs: [{ text: 'MENU ITEM' }, { text: '  0.00', color: '#ff3b5c', fontSize: 3.5 }], style: { fontSize: 5, fontFamily: 'Oswald, sans-serif', verticalAlign: 'middle' } })],
    ['Menu item', () => add({ type: 'text', x: 5, y: 25, w: 40, h: 12, runs: [{ text: 'MENU ITEM' }, { text: '  0.00', color: '#ff3b5c' }, { text: 'Description', newLine: true, fontSize: 2.8 }], style: { fontSize: 5, fontFamily: 'Oswald, sans-serif', spread: true } })],
    ["Today's special", addSpecial],
  ]],
  ['Media', [
    ['Image', () => addMedia('image')],
    ['Video', () => addMedia('video')],
    ['GIF', () => addMedia('gif')],
    ['Item picture', addItemPicture],
    ["Special's picture", addSpecialPicture],
  ]],
  ['Layout', [
    ['Table', () => add({ type: 'table', x: 10, y: 20, w: 50, h: 50, columns: ['Item', 'Price'], rows: [['First item', '$0.00'], ['Second item', '$0.00']], style: { fontSize: 5 } })],
  ]],
  ['Shapes', [
    ...Object.entries(SHAPES).map(([id, { name }]) => [name, () => addShape(id), id]),
    ['Box', () => add({ type: 'section', x: 10, y: 20, w: 40, h: 50, style: { backgroundColor: '#00000080', radius: 2 } }), 'box'],
    ['Line', () => add({ type: 'section', x: 50, y: 5, w: 0.2, h: 90, style: { backgroundColor: '#ffffff99' } }), 'line'],
  ]],
  ['QR code', [
    ['QR code', () => add({ type: 'qr', x: 70, y: 60, w: 18, h: 32, text: 'https://example.com' })],
  ]],
];

let closeMenu = () => {};
$('tools').append(...TOOLS.map(([group, tools]) => {
  // A menu with one entry of the same name would only be an extra click.
  if (tools.length === 1 && tools[0][0] === group) return h('button', { onclick: guard(tools[0][1]) }, group);
  const button = h('button', { 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => {
    const wasOpen = !menu.hidden;
    closeMenu();
    if (wasOpen) return;
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    closeMenu = () => { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); closeMenu = () => {}; };
    menu.firstElementChild.focus();
  } }, group, h('span', { class: 'caret' }, '\u25be'));
  const menu = h('div', { class: `menu ${group === 'Shapes' ? 'grid' : ''}`, role: 'menu', 'aria-label': group, hidden: true }, tools.map(([name, action, icon]) =>
    h('button', { role: 'menuitem', onclick: () => { closeMenu(); button.focus(); guard(action)(); } }, icon && shapeIcon(icon), name)));
  menu.addEventListener('keydown', event => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (event.key === 'Escape') { closeMenu(); button.focus(); } else if (!step) return;
    else menu.children[(Array.prototype.indexOf.call(menu.children, event.target) + step + menu.children.length) % menu.children.length].focus();
    event.preventDefault();
    // These keys would otherwise also act on the slide.
    event.stopPropagation();
  });
  return h('div', { class: 'tool-group' }, button, menu);
}));
window.addEventListener('pointerdown', event => { if (!event.target.closest('.tool-group')) closeMenu(); }, true);

/** Makes the button that closes and opens a side panel, to make room for the slide. */
function panelToggle(id, name, icon) {
  const key = `board-hide-${id}`;
  const button = h('button', { class: 'panel-toggle', 'aria-controls': id, onclick: () => show($(id).hidden) }, h('span', { class: `panel-icon ${icon}` }), name);
  const show = open => {
    $(id).hidden = !open;
    document.body.classList.toggle(`no-${id}`, !open);
    button.setAttribute('aria-expanded', String(open));
    button.title = `${open ? 'Close' : 'Open'} the ${name.toLowerCase()} panel`;
    if (open) localStorage.removeItem(key); else localStorage.setItem(key, '1');
  };
  show(localStorage.getItem(key) === null);
  return { button, show };
}
const slidesPanel = panelToggle('slides', 'Slides', 'left');
const settingsPanel = panelToggle('inspector', 'Settings', 'right');
$('tools').prepend(slidesPanel.button);
$('tools').append(h('span', { class: 'space' }), settingsPanel.button);
canvas.onEdit = () => settingsPanel.show(true);

function shapeIcon(id) {
  const drawing = SHAPES[id] ? drawShape(id, {}, { fill: 'currentColor' }) : h('i', { class: id });
  return h('span', { class: `icon ${SHAPES[id]?.ratio ? 'wide' : ''}` }, drawing);
}

function mediaRatio(id) {
  return new Promise(resolve => {
    const video = isVideo(id);
    const node = h(video ? 'video' : 'img', { [video ? 'onloadedmetadata' : 'onload']: () => resolve(video ? node.videoWidth / node.videoHeight : node.naturalWidth / node.naturalHeight), onerror: () => resolve(1) });
    node.src = mediaUrl(id);
  });
}

/** Picks an uploaded file. Saves first, so the server knows which files this deck uses when one is deleted. */
async function pickMedia(kind) {
  await store.save().catch(() => {});
  return chooseMedia(kind);
}

const viewport = $('viewport');
viewport.addEventListener('dragover', event => { event.preventDefault(); viewport.classList.add('dropping'); });
viewport.addEventListener('dragleave', () => viewport.classList.remove('dropping'));
viewport.addEventListener('drop', guard(async event => {
  event.preventDefault();
  viewport.classList.remove('dropping');
  for (const file of [...event.dataTransfer.files]) {
    const item = await upload(file);
    if (!isFont(item.id)) { await placeMedia(item); continue; }
    await loadFonts();
    const font = uploadedFonts().find(f => f.mediaId === item.id);
    // Use it on the selected text, if there is any. Either way it's now in the font list.
    if (store.selected.some(e => hasLetters(e))) store.change(() => {
      for (const e of store.selected) if (hasLetters(e)) (e.style ??= {}).fontFamily = fontStyle(font);
    });
    else inspector.render();
  }
}));

// A file dropped beside the slide would otherwise replace the editor with that file.
for (const type of ['dragover', 'drop']) window.addEventListener(type, event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });

// ---- Working with the selection

function insertCopies(items, shift) {
  if (!items.length || !store.slide) return;
  const ids = [];
  // Copies of locked items are locked to each other, not to the originals.
  const groups = new Map();
  for (const { group } of items) if (group && !groups.has(group) && items.filter(e => e.group === group).length > 1)
    groups.set(group, newId('group', [...store.slide.elements.map(e => e.group), ...groups.values()]));
  store.change(() => {
    for (const item of items) {
      const copy = { ...structuredClone(item), id: newId(item.type, store.slide.elements.map(e => e.id)) };
      copy.x = Math.min(200, round(copy.x + shift.x));
      copy.y = Math.min(200, round(copy.y + shift.y));
      if (groups.has(copy.group)) copy.group = groups.get(copy.group); else delete copy.group;
      store.slide.elements.push(copy);
      ids.push(copy.id);
    }
  });
  store.select(ids);
}

function duplicate() {
  const { selected } = store;
  if (!selected.length) return;
  const outer = around(selected);
  // A copy right below suits menus. If there's no room, offset it so it can be seen.
  insertCopies(selected, outer.y + outer.h * 2 <= 100 ? { x: 0, y: outer.h } : { x: 2, y: 2 });
}

function remove() {
  if (!store.selection.size) return;
  const gone = store.selection;
  store.change(() => { store.slide.elements = store.slide.elements.filter(e => !gone.has(e.id)); });
  store.select([]);
}

/** Locks the selected items together, along with anything they were already locked to. */
function lock() {
  const ids = store.withLocked(store.selection);
  if (ids.size < 2) return;
  const group = newId('group', store.slide.elements.map(e => e.group));
  store.change(() => { for (const e of store.slide.elements) if (ids.has(e.id)) e.group = group; });
  store.select(ids);
}

function unlock() {
  const gone = store.selection;
  if (!store.selected.some(e => e.group)) return;
  store.change(() => {
    const { elements } = store.slide;
    for (const e of elements) if (gone.has(e.id)) delete e.group;
    // One item left over isn't locked to anything.
    for (const e of elements) if (e.group && elements.filter(other => other.group === e.group).length === 1) delete e.group;
  });
}

window.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]') || !store.slide) return;
  const typing = event.target.matches('input, textarea, select');
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (command && key === 's') { event.preventDefault(); store.save().catch(() => {}); return; }
  if (typing) return;
  const act = action => { event.preventDefault(); action(); };
  if (command) {
    if (key === 'z') act(() => event.shiftKey ? store.redo() : store.undo());
    else if (key === 'y') act(() => store.redo());
    else if (key === 'd') act(duplicate);
    else if (key === 'g') act(() => event.shiftKey ? unlock() : lock());
    else if (key === 'a') act(() => store.select(store.slide.elements.map(e => e.id)));
    else if (key === 'c' && store.selection.size) act(() => { clipboard = structuredClone(store.selected); });
    else if (key === 'x' && store.selection.size) act(() => { clipboard = structuredClone(store.selected); remove(); });
    else if (key === 'v') act(() => insertCopies(clipboard, store.slide.elements.some(e => clipboard.some(c => c.x === e.x && c.y === e.y)) ? { x: 2, y: 2 } : { x: 0, y: 0 }));
    return;
  }
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (arrow && store.selection.size && !event.target.closest('#slides')) act(() => {
    const step = event.shiftKey ? 5 : 0.5;
    const together = store.withLocked(store.selection);
    store.change(() => store.slide.elements.filter(e => together.has(e.id)).forEach(e => {
      e.x = round(Math.min(200, Math.max(-100, e.x + arrow[0] * step)));
      e.y = round(Math.min(200, Math.max(-100, e.y + arrow[1] * step)));
    }), { key: 'nudge' });
  });
  else if (key === 'delete' || key === 'backspace') act(remove);
  else if (key === 'escape') store.select([]);
});

// ---- Slide list

const thumbs = new Map();
function renderSlides(force = false) {
  const slides = store.deck?.slides ?? [];
  const list = $('slides').querySelector('ol') ?? $('slides').appendChild(h('ol'));
  if (!$('slides').querySelector(':scope > button')) $('slides').append(h('button', { onclick: () => addSlide() }, 'Add slide'));
  const rows = slides.map((slide, index) => {
    const json = JSON.stringify([slide, index, slides.length, slide.id === store.slideId]);
    const old = thumbs.get(slide.id);
    if (!force && old?.json === json) return [slide.id, old];
    return [slide.id, { json, node: slideRow(slide, index, slides.length) }];
  });
  thumbs.clear();
  for (const [id, row] of rows) thumbs.set(id, row);
  const nodes = rows.map(([, row]) => row.node);
  if (nodes.length !== list.children.length || nodes.some((node, i) => list.children[i] !== node)) list.replaceChildren(...nodes);
}

function slideRow(slide, index, count) {
  const stage = h('div', { class: 'stage' }, renderSlide(fillSlide(slide), mediaUrl));
  stage.style.aspectRatio = 'var(--shape)';
  const name = slide.name || `Slide ${index + 1}`;
  const row = h('li', { draggable: true, 'aria-current': String(slide.id === store.slideId) },
    h('button', { class: 'thumb', 'aria-label': `Open ${name}`, onclick: () => store.select([], { slideId: slide.id }) }, stage),
    h('div', { class: 'slide-row' }, h('span', {}, `${name}, ${slide.durationSeconds ?? 10}s`),
      slide.when && h('span', { class: 'scheduled', title: describeWhen(slide.when) }, describeWhen(slide.when)),
      h('button', { class: 'small', title: 'Move up', 'aria-label': `Move ${name} up`, disabled: index === 0, onclick: () => moveSlide(index, index - 1) }, '\u2191'),
      h('button', { class: 'small', title: 'Move down', 'aria-label': `Move ${name} down`, disabled: index === count - 1, onclick: () => moveSlide(index, index + 1) }, '\u2193'),
      h('button', { class: 'small', title: 'Copy slide', 'aria-label': `Copy ${name}`, onclick: () => addSlide(slide) }, '\u29c9'),
      h('button', { class: 'small', title: 'Delete slide', 'aria-label': `Delete ${name}`, disabled: count === 1, onclick: () => deleteSlide(index) }, '\u2715')));
  row.addEventListener('dragstart', event => { event.dataTransfer.setData('text/slide', String(index)); event.dataTransfer.effectAllowed = 'move'; });
  row.addEventListener('dragover', event => { if (event.dataTransfer.types.includes('text/slide')) { event.preventDefault(); row.classList.add('drop'); } });
  row.addEventListener('dragleave', () => row.classList.remove('drop'));
  row.addEventListener('drop', event => {
    event.preventDefault();
    row.classList.remove('drop');
    const from = +event.dataTransfer.getData('text/slide');
    if (from !== index) moveSlide(from, from < index ? index - 1 : index);
  });
  return row;
}

function addSlide(copyOf) {
  const id = newId('slide', store.deck.slides.map(s => s.id));
  const slide = copyOf ? { ...structuredClone(copyOf), id } : blankSlide(id);
  store.change(deck => deck.slides.splice(deck.slides.findIndex(s => s.id === (copyOf?.id ?? store.slideId)) + 1, 0, slide));
  store.select([], { slideId: id });
}
function moveSlide(from, to) {
  store.change(deck => deck.slides.splice(to, 0, ...deck.slides.splice(from, 1)));
}
function deleteSlide(index) {
  const { id } = store.deck.slides[index];
  store.change(deck => deck.slides.splice(index, 1));
  if (id === store.slideId) store.select([], { slideId: store.deck.slides[Math.min(index, store.deck.slides.length - 1)].id });
}

// ---- Preview and deploy

/** Shows something full screen until someone closes it. @param play gets { stage, setAspect(value), isOpen(), rest(ms) } */
async function fullScreen(play, caption = []) {
  let { aspect } = canvas;
  const stage = h('div', { class: 'stage' });
  const view = h('div', { class: 'view' }, stage, h('div', { class: 'caption quiet', onclick: event => event.stopPropagation() }, caption, h('span', {}, 'Press Esc to go back')));
  const dialog = h('dialog', { id: 'preview', 'aria-label': 'Preview' }, view);
  const fit = () => {
    const width = Math.min(innerWidth, innerHeight * aspect);
    Object.assign(stage.style, { width: `${width}px`, height: `${width / aspect}px` });
  };
  let playing = true, wake = () => {};
  const stop = () => {
    if (!playing) return;
    playing = false;
    wake();
    window.removeEventListener('resize', fit);
    document.removeEventListener('fullscreenchange', onFullscreen);
    if (document.fullscreenElement) document.exitFullscreen();
    dialog.remove();
  };
  // The browser uses Esc itself to leave full screen, so watch for that too.
  const onFullscreen = () => { if (!document.fullscreenElement) stop(); };
  document.body.append(dialog);
  dialog.showModal();
  fit();
  dialog.addEventListener('close', stop);
  view.addEventListener('click', stop);
  window.addEventListener('resize', fit);
  document.addEventListener('fullscreenchange', onFullscreen);
  view.requestFullscreen?.().catch(() => {});
  await play({
    stage,
    setAspect: value => { aspect = value; fit(); },
    isOpen: () => playing,
    wake: () => wake(),
    rest: ms => new Promise(done => { const timer = setTimeout(done, ms); wake = () => { clearTimeout(timer); done(); }; if (!playing) wake(); }),
  });
}

/** Every slide of this deck, whatever its schedule. */
function preview() {
  const slides = store.deck.slides.map(fillSlide);
  return fullScreen(async ({ stage, isOpen, rest }) => {
    for (let i = Math.max(0, slides.findIndex(s => s.id === store.slideId)); isOpen(); i = (i + 1) % slides.length) {
      const root = renderSlide(slides[i], mediaUrl);
      await whenReady(root);
      if (!isOpen()) break;
      await enter(stage, root, slides[i].transition);
      await rest((slides[i].durationSeconds ?? 10) * 1000);
      if (slides.length === 1) await rest(2 ** 31 - 1);
    }
  });
}

/** What a screen will show from a date and time on, with the clock running. @param start such as 2026-12-29T11:00 */
function previewAt(source, screenName, start) {
  let clock = Date.parse(`${start}Z`), since = Date.now(), jump = () => {};
  const now = () => storeTime(clock + Date.now() - since, 'UTC');
  const look = program => JSON.stringify([program.deckId, program.slides.map(slide => fillPlayed(slide, program.context))]);
  const title = h('b');
  const later = h('button', { class: 'small', title: 'Goes to the next time that something is different', onclick: () => {
    const before = now(), was = look(programAt(source, before));
    for (let day = 0; day < 400; day++) {
      const date = addDays(before.date, day);
      const part = dayPlan(source, date).find(({ from }) => (day > 0 || from > before.minutes) && look(programAt(source, momentOn(date, from))) !== was);
      if (!part) continue;
      clock = Date.parse(`${date}T00:00Z`) + part.from * 60_000;
      since = Date.now();
      return jump();
    }
    later.disabled = true;
    later.textContent = 'Nothing changes after this';
  } }, 'Next change');
  return fullScreen(async ({ stage, setAspect, isOpen, rest, wake }) => {
    let last = null, shown = '';
    let jumped = false;
    jump = () => { jumped = true; last = null; shown = ''; wake(); };
    while (isOpen()) {
      jumped = false;
      const moment = now(), program = programAt(source, moment);
      const slide = nextSlide(last, program);
      setAspect(aspectOf(source.decks[program.deckId]));
      title.textContent = `${screenName}, ${describeDate(moment.date, undefined, { weekday: 'long', month: 'short', day: 'numeric' })}, ${describeTime(moment.minutes)}: ${source.decks[program.deckId].name}`;
      if (!slide) { stage.replaceChildren(); title.textContent += ' has nothing to show'; await rest(5000); continue; }
      const filled = fillPlayed(slide, program.context), json = JSON.stringify(filled);
      if (json !== shown) {
        const root = renderSlide(filled, mediaUrl);
        await whenReady(root);
        if (!isOpen()) break;
        await enter(stage, root, slide.transition);
        shown = json;
      }
      if (jumped) continue;
      last = slide;
      // Like a real screen: something else can start before the slide is over.
      const was = look(program);
      for (let left = (slide.durationSeconds ?? 10) * 1000; left > 0 && isOpen() && !jumped && look(programAt(source, now())) === was; left -= 1000) await rest(Math.min(left, 1000));
    }
  }, [title, later]);
}

const SCREENS_TAKE_MS = 60000;
// A player checks in every 5 seconds, unless its settings say otherwise.
const FIRST_CONTACT_MS = 8000;

/** What there is to say about the version of a player. Only the first two numbers matter: the last one is for small fixes. */
function playerNote({ online, playerVersion }, serverVersion) {
  if (!online) return null;
  if (!playerVersion) return ['Older player. Update it.', true];
  const [player, server] = [playerVersion, serverVersion].map(version => version.split('.').map(Number));
  const difference = player[0] - server[0] || player[1] - server[1];
  if (!difference) return [`Player ${playerVersion}`, false];
  return difference < 0 ? [`Player ${playerVersion}. Update it to ${serverVersion}.`, true] : [`Player ${playerVersion} is newer than the board server. Update the server.`, true];
}

async function showScreens() {
  await store.save();
  await refreshDecks();
  let screens = (await api('GET', 'screens')).data;
  const { version } = (await api('GET', 'version')).data;
  let { screens: most } = await readLicense();
  const chosen = new Set(screens.filter(s => !s.off && (s.deckId === store.deckId || s.schedule?.some(rule => rule.deckId === store.deckId))).map(s => s.id));
  let timer = 0;
  await openDialog('Deploy to screens', (close, dialog) => {
    const body = h('tbody');
    const note = h('p', { role: 'status' });
    const deploy = h('button', { class: 'primary' });
    const attempt = action => async (...args) => {
      note.className = '';
      try { await action(...args); } catch (error) { note.className = 'bad'; note.textContent = error.message; }
    };
    const NOTICES = { off: 'Turned off', choose: 'No slides: too many screens for the license', license: 'No slides: the license is not valid' };
    const statusOf = s => s.notice ? NOTICES[s.notice] : !s.online ? 'Offline, updates when it returns' : s.upToDate ? 'Up to date' : s.deployedVersion ? 'Updating\u2026' : 'Online, nothing deployed yet';
    const stateOf = s => {
      const [text, bad] = playerNote(s, version) ?? [];
      return [statusOf(s), text && h('div', { class: `player-version ${bad ? 'bad' : ''}` }, text)].filter(Boolean);
    };
    const empty = h('p', {}, may('support') ? 'Add your first screen below.' : 'There are no screens yet. An owner can add them here.');
    const inUse = h('p', { class: 'quiet' });
    const draw = () => {
      const on = screens.filter(s => !s.off).length;
      inUse.textContent = most == null ? '' : on < most ? `${on} of the ${most} screens of your license ${on === 1 ? 'is' : 'are'} in use.` : `All screens of your license are in use (${most}). To add one, turn off or remove another, or contact GLDS for more.`;
      empty.hidden = screens.length > 0;
      for (const id of chosen) if (!screens.some(s => s.id === id && s.deckId && !s.off)) chosen.delete(id);
      body.replaceChildren(...screens.map(screen => h('tr', { 'data-screen': screen.id },
        h('td', {}, h('input', { type: 'checkbox', checked: chosen.has(screen.id), disabled: !screen.deckId || screen.off, 'aria-label': `Deploy to ${screen.name}`, onchange: event => { event.target.checked ? chosen.add(screen.id) : chosen.delete(screen.id); label(); } })),
        h('td', {}, screen.name, h('div', { class: 'quiet' }, `ScreenId: ${screen.id}`)),
        h('td', {}, h('select', { 'aria-label': `Deck for ${screen.name}`, onchange: attempt(async event => {
          await api('PUT', `screens/${screen.id}`, { name: screen.name, deckId: event.target.value });
          chosen.add(screen.id);
          await refresh();
        }) }, !screen.deckId && h('option', { value: '', selected: true, disabled: true }, 'Choose a deck'), decks.map(d => h('option', { value: d.id, selected: d.id === screen.deckId }, deckLabel(d)))),
          h('div', {}, h('button', { class: 'small', disabled: !screen.deckId, 'aria-label': `Schedule for ${screen.name}`, title: 'Show other decks at certain times', onclick: attempt(async () => {
            const schedule = await editSchedule(screen, decks.map(d => ({ ...d, name: deckLabel(d) })));
            if (!schedule) return;
            await api('PUT', `screens/${screen.id}`, { name: screen.name, deckId: screen.deckId, schedule });
            chosen.add(screen.id);
            await refresh();
            note.textContent = 'The schedule is saved. Deploy to put it on the screen.';
          }) }, screen.schedule?.length ? `Schedule (${screen.schedule.length})` : 'Schedule'), ' ',
            h('button', { class: 'small', disabled: !screen.deckId, 'aria-label': `Week for ${screen.name}`, title: 'See what it shows this week, and preview any time', onclick: attempt(async () => {
              const source = await sourceOf(screen);
              await showWeek(screen, source, start => previewAt(source, screen.name, start));
            }) }, 'Week')),
          h('div', { class: 'bad to-check' })),
        h('td', { class: 'quiet state' }, stateOf(screen)),
        h('td', {}, may('support') && h('button', { class: 'small', 'aria-label': `Turn ${screen.off ? 'on' : 'off'} ${screen.name}`, title: screen.off ? 'Show its slides again' : "Show no slides on it, so it doesn't count for the license", onclick: attempt(async () => {
          await api('PUT', `screens/${screen.id}/off`, { off: !screen.off });
          note.textContent = screen.off ? `${screen.name} is on again, and shows what was last deployed to it.` : `${screen.name} is off. It keeps its deck and schedule.`;
          await refresh();
        }) }, screen.off ? 'Turn on' : 'Turn off'), ' ', may('support') && h('button', { class: 'small danger', 'aria-label': `Remove ${screen.name}`, onclick: attempt(async () => {
          if (!await confirmDialog(`Remove ${screen.name}?`, 'Its TV stops showing slides, and its schedule is gone. To keep them for later, turn it off instead.', 'Remove')) return;
          await api('DELETE', `screens/${screen.id}`);
          await refresh();
        }) }, 'Remove')))));
      label();
      checkSchedules();
    };
    // Says it here too, so nobody deploys a slide that never shows without knowing.
    const counted = new Map();
    const checkSchedules = async () => {
      for (const screen of screens.filter(s => s.deckId)) {
        const key = JSON.stringify([screen.deckId, screen.schedule]);
        if (!counted.has(key)) counted.set(key, sourceOf(screen).then(source => problemsOf(source).length, () => 0));
        const count = await counted.get(key);
        const line = body.querySelector(`[data-screen="${screen.id}"] .to-check`);
        if (line) line.textContent = count ? `${count === 1 ? '1 thing' : `${count} things`} to check in Week` : '';
      }
    };
    let deploying = false, done = false;
    const label = () => {
      if (deploying) return;
      done = false;
      deploy.disabled = chosen.size === 0;
      deploy.textContent = chosen.size === 1 ? 'Deploy to 1 screen' : `Deploy to ${chosen.size} screens`;
    };
    const refresh = async () => {
      screens = (await api('GET', 'screens')).data;
      const status = await readLicense();
      most = status.screens;
      showLicenseNews(status);
      draw();
    };
    const poll = async () => {
      try {
        screens = (await api('GET', 'screens')).data;
        // Only touch the status text, so an open drop-down isn't closed.
        for (const s of screens) { const cell = body.querySelector(`[data-screen="${s.id}"] .state`); if (cell) cell.replaceChildren(...stateOf(s)); }
      } catch { /* the next try may work */ }
      if (dialog.open) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    deploy.addEventListener('click', attempt(async () => {
      if (done) return close();
      if (deploying) return;
      const targets = [...chosen];
      const isTarget = s => targets.includes(s.id);
      const names = list => list.map(s => s.name).join(', ');
      deploying = true;
      body.inert = true;
      note.textContent = '';
      deploy.replaceChildren(h('span', { class: 'spinner' }), 'Deploying\u2026');
      deploy.setAttribute('aria-busy', 'true');
      let late = [];
      try {
        await api('POST', 'deploy', { screens: targets });
        // Done means that the screens show it, not only that the server has it. Ones that are off can't be waited for.
        const began = Date.now();
        for (;;) {
          await refresh();
          const waited = Date.now() - began;
          late = screens.filter(s => isTarget(s) && s.online && !s.upToDate && !s.notice);
          // A screen that was just added hasn't been heard from yet, but may be on.
          const unheard = waited < FIRST_CONTACT_MS && screens.some(s => isTarget(s) && !s.lastSeen);
          if (!late.length && !unheard || !dialog.open || waited > SCREENS_TAKE_MS) break;
          await new Promise(next => setTimeout(next, 500));
        }
      } finally {
        deploying = false;
        body.inert = false;
        deploy.removeAttribute('aria-busy');
        label();
      }
      const off = screens.filter(s => isTarget(s) && !s.online && s.lastSeen), unheard = screens.filter(s => isTarget(s) && !s.lastSeen);
      if (late.length) {
        note.textContent = `Deployed, but still waiting for ${names(late)}. A large video can take a while to arrive. The list shows when it's there.`;
        return;
      }
      done = true;
      deploy.textContent = 'Done';
      note.textContent = [
        off.length && `${names(off)} ${off.length === 1 ? 'is' : 'are'} off and will update when back on.`,
        unheard.length && `${names(unheard)} ${unheard.length === 1 ? "hasn't" : "haven't"} connected yet. The slides will show once the player is running.`,
      ].filter(Boolean).join(' ');
    }));
    const name = h('input', { placeholder: 'Name, such as Front counter', 'aria-label': 'New screen name', required: true });
    draw();
    return [
      empty,
      h('table', { class: 'screens' }, h('thead', {}, h('tr', {}, ['', 'Screen', 'Deck', 'Status', ''].map(t => h('th', {}, t)))), body),
      may('support') && h('h2', {}, 'Add a screen'),
      may('support') && h('div', { class: 'row' }, inUse, h('button', { class: 'small', title: 'The license key of this store, and whether it is valid', onclick: attempt(async () => { await showLicense(true); await refresh(); }) }, 'License')),
      may('support') && h('form', { class: 'row', onsubmit: attempt(async event => {
        event.preventDefault();
        const id = idFrom(name.value, screens.map(s => s.id), 'screen');
        await api('PUT', `screens/${id}`, { name: name.value.trim(), deckId: store.deckId });
        chosen.add(id);
        name.value = '';
        note.textContent = `Added. Start its player with ScreenId set to "${id}".`;
        await refresh();
      }) }, name, h('button', {}, 'Add')),
      note,
      h('div', { class: 'actions' }, h('span', { class: 'quiet version' }, `Board server ${version}`),
        h('button', { title: 'Put the slides from before a deploy back on the screens', onclick: attempt(async () => {
          note.textContent = '';
          const names = await undoDeploy({ addDeck, preview: (source, name) => { const { date, minutes } = storeNow(); return previewAt(source, name, new Date(Date.parse(`${date}T00:00Z`) + minutes * 60_000).toISOString().slice(0, 16)); } });
          // It may have put decks in the editor, or given screens their old deck back.
          // With nothing chosen, a habitual press on Deploy can't send the mistake again.
          if (names) chosen.clear();
          await refresh();
          if (names) note.textContent = `${names.join(', ')} ${names.length === 1 ? 'goes' : 'go'} back to the earlier slides. The list shows when ${names.length === 1 ? "it's" : "they're"} there. To take this back, press Undo a deploy again.`;
        }) }, 'Undo a deploy'), h('button', { onclick: () => close() }, 'Close'), deploy),
    ];
  });
  clearTimeout(timer);
}

// ---- Keeping the page in step with the deck

store.addEventListener('change', ({ detail }) => {
  if (detail.origin !== 'typing') deckName.value = store.deck?.name ?? '';
  undoButton.disabled = !store.canUndo;
  redoButton.disabled = !store.canRedo;
  showShape();
  canvas.render();
  inspector.render(detail.origin);
  renderSlides();
});
store.addEventListener('status', () => {
  const { state, message } = store.status;
  status.className = state === 'failed' ? 'bad' : '';
  status.textContent = { saved: 'Saved', waiting: 'Saving\u2026', saving: 'Saving\u2026', failed: `Not saved. ${message}` }[state];
  status.title = status.textContent;
});
let resolving = false;
store.addEventListener('conflict', guard(async () => {
  if (resolving) return;
  resolving = true;
  try {
    const choice = await openDialog('Someone else changed this deck', close => [
      h('p', {}, 'It was saved from another window or computer while you were editing.'),
      h('div', { class: 'actions' },
        h('button', { onclick: () => close('theirs') }, 'Load their version'),
        h('button', { class: 'primary', onclick: () => close('mine') }, 'Keep mine')),
    ]);
    if (choice === 'theirs') await store.open(store.deckId);
    else if (choice === 'mine') await store.save({ overwrite: true });
  } finally { resolving = false; }
}));
window.addEventListener('beforeunload', event => { if (store.dirty) event.preventDefault(); });

showShape();
guard(openFirst)().then(watchProblems);
