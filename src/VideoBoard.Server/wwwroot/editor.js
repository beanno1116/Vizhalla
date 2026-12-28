import { api, idFrom, isFont, isVideo, mediaUrl, upload } from './api.js';
import { around, Canvas, round } from './canvas.js';
import { askDialog, confirmDialog, h, openDialog } from './dom.js';
import { fontStyle, loadFonts, uploadedFonts } from './fonts.js';
import { chooseItem, fillSlide, loadItems, showItems } from './items.js';
import { Inspector } from './inspector.js';
import { enter, renderSlide, whenReady } from './renderer.js';
import { DeckStore, newId } from './store.js';

const SHAPES = [['16/9', 'Wide screen (16:9)'], ['9/16', 'Upright screen (9:16)'], ['4/3', 'Older screen (4:3)']];
const $ = id => document.getElementById(id);
const store = new DeckStore();
const canvas = new Canvas($('viewport'), store);
const inspector = new Inspector($('inspector'), store, { chooseMedia, chooseItem: pickItem, duplicate, remove, play: elements => canvas.play(elements) });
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
const shape = h('select', { 'aria-label': 'Screen shape', title: 'Only changes how you view it here', onchange: () => setShape(shape.value) }, SHAPES.map(([value, name]) => h('option', { value }, name)));
$('bar').append(deckPicker, deckName,
  h('button', { onclick: guard(newDeck) }, 'New'),
  h('button', { onclick: guard(copyDeck) }, 'Copy'),
  h('button', { class: 'danger', onclick: guard(deleteDeck) }, 'Delete'),
  h('button', { title: 'Your items and their prices', onclick: guard(async () => { await store.save(); await showItems(redraw); }) }, 'Items'),
  undoButton, redoButton, status, h('span', { class: 'space' }), shape,
  h('button', { onclick: guard(preview) }, 'Preview'),
  h('button', { class: 'primary', onclick: guard(showScreens) }, 'Deploy'));

function setShape(value) {
  const [width, height] = value.split('/');
  canvas.aspect = width / height;
  document.documentElement.style.setProperty('--shape', value);
  renderSlides(true);
}

async function refreshDecks() {
  decks = (await api('GET', 'decks')).data;
  deckPicker.replaceChildren(...decks.map(d => h('option', { value: d.id, selected: d.id === store.deckId }, d.name)));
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
  const name = await askDialog('New deck', 'Name', 'Create', { message: 'A deck is a set of slides that plays in a loop.' });
  if (name) await addDeck(name, blankDeck(name));
}

async function copyDeck() {
  const name = await askDialog('Copy this deck', 'Name for the copy', 'Copy', { value: `${store.deck.name} copy` });
  if (name) await addDeck(name, { ...structuredClone(store.deck), name });
}

async function deleteDeck() {
  if (!await confirmDialog('Delete this deck?', `"${store.deck.name}" can't be brought back.`, 'Delete')) return;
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
  if (id) await openDeck(id); else await addDeck('My first board', blankDeck('My first board'));
}

// ---- Adding items

/** Shows the slides again after item values changed. */
function redraw() {
  canvas.render();
  inspector.render();
  renderSlides(true);
}

async function pickItem() {
  // Save first, so the server knows which items this deck uses.
  await store.save().catch(() => {});
  const item = await chooseItem();
  redraw();
  return item;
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
  const item = await chooseMedia(kind);
  if (item) await placeMedia(item);
}
async function placeMedia(item) {
  add({ type: isVideo(item.id) ? 'video' : 'image', x: 30, y: 20, w: 40, h: 40, mediaId: item.id, fit: 'contain' }, { ratio: await mediaRatio(item.id) });
}

const TOOLS = [
  ['Text', () => add({ type: 'text', x: 10, y: 10, w: 40, h: 10, text: 'New text', style: { fontSize: 6, verticalAlign: 'middle' } })],
  ['Heading', () => add({ type: 'text', x: 5, y: 5, w: 40, h: 15, text: 'HEADING', style: { fontSize: 11, fontWeight: 700, fontFamily: 'Oswald, sans-serif', verticalAlign: 'middle', glow: '#e026d9' } })],
  ['From item list', addMenuItem],
  ['Item + price', () => add({ type: 'text', x: 5, y: 25, w: 40, h: 8, runs: [{ text: 'MENU ITEM' }, { text: '  0.00', color: '#ff3b5c', fontSize: 3.5 }], style: { fontSize: 5, fontFamily: 'Oswald, sans-serif', verticalAlign: 'middle' } })],
  ['Image', () => addMedia('image')],
  ['Video', () => addMedia('video')],
  ['Table', () => add({ type: 'table', x: 10, y: 20, w: 50, h: 50, columns: ['Item', 'Price'], rows: [['First item', '$0.00'], ['Second item', '$0.00']], style: { fontSize: 5 } })],
  ['QR code', () => add({ type: 'qr', x: 70, y: 60, w: 18, h: 32, text: 'https://example.com' })],
  ['Box', () => add({ type: 'section', x: 10, y: 20, w: 40, h: 50, style: { backgroundColor: '#00000080', radius: 2 } })],
  ['Line', () => add({ type: 'section', x: 50, y: 5, w: 0.2, h: 90, style: { backgroundColor: '#ffffff99' } })],
];
$('tools').append(...TOOLS.map(([name, action]) => h('button', { onclick: guard(action) }, name)));

function mediaRatio(id) {
  return new Promise(resolve => {
    const video = isVideo(id);
    const node = h(video ? 'video' : 'img', { [video ? 'onloadedmetadata' : 'onload']: () => resolve(video ? node.videoWidth / node.videoHeight : node.naturalWidth / node.naturalHeight), onerror: () => resolve(1) });
    node.src = mediaUrl(id);
  });
}

const KINDS = {
  image: { title: 'Choose an image', accept: '.png,.jpg,.jpeg,.gif,.webp', has: id => !isVideo(id) && !isFont(id) },
  video: { title: 'Choose a video', accept: '.mp4,.webm', has: isVideo },
  font: { title: 'Choose a font', accept: '.woff2,.woff,.ttf,.otf', has: isFont },
  any: { title: 'Choose a picture or video', accept: '.png,.jpg,.jpeg,.gif,.webp,.mp4,.webm', has: id => !isFont(id) },
};

/** Lets someone pick an uploaded file, add a new one or delete old ones. Resolves with the file, or null. */
async function chooseMedia(name = 'any') {
  const kind = KINDS[name];
  // Save first, so the server knows which files this deck uses when one is deleted.
  await store.save().catch(() => {});
  const item = await openDialog(kind.title, close => {
    const list = h('div', { class: 'library' }, h('p', {}, 'Loading\u2026'));
    const note = h('p', { role: 'status' });
    const say = (text, bad = false) => { note.textContent = text; note.className = bad ? 'bad' : 'quiet'; };
    const picker = h('input', { type: 'file', accept: kind.accept, 'aria-label': 'Upload a file', onchange: async () => {
      const [file] = picker.files;
      if (!file) return;
      say(`Uploading ${file.name}\u2026`);
      picker.disabled = true;
      try {
        const uploaded = await upload(file);
        if (kind.has(uploaded.id)) return close(uploaded);
        say("That file is a different type than what's needed here.", true);
      } catch (error) { say(error.message, true); }
      picker.disabled = false;
      picker.value = '';
    } });
    const sampleOf = item => {
      if (isVideo(item.id)) return h('video', { src: mediaUrl(item.id), preload: 'metadata', muted: true });
      if (!isFont(item.id)) return h('img', { src: mediaUrl(item.id), loading: 'lazy', alt: '' });
      const text = h('span', { class: 'font-sample' }, 'Menu 12.99');
      const font = uploadedFonts().find(f => f.mediaId === item.id);
      if (font) text.style.fontFamily = fontStyle(font);
      return text;
    };
    const tile = item => {
      const label = item.name ?? `Uploaded ${isVideo(item.id) ? 'video' : isFont(item.id) ? 'font' : 'image'}`;
      const node = h('div', { class: 'tile' },
        h('button', { 'aria-label': `Use ${label}`, onclick: () => close(item) }, sampleOf(item)),
        h('div', { class: 'tile-row' }, h('span', { title: label }, label),
          h('button', { class: 'small danger', 'aria-label': `Delete ${label}`, onclick: async () => {
            if (!await confirmDialog('Delete this file?', `${label} will be gone from the board server.`, 'Delete')) return;
            try { await api('DELETE', `media/${item.id}`); node.remove(); say(`${label} is deleted.`); }
            catch (error) { say(error.message, true); }
          } }, 'Delete')));
      return node;
    };
    api('GET', 'media').then(({ data }) => {
      const items = data.filter(item => kind.has(item.id));
      list.replaceChildren(...items.map(tile));
      if (!items.length) list.append(h('p', { class: 'quiet' }, 'Nothing uploaded yet.'));
    }, error => say(error.message, true));
    return [list, h('h2', {}, 'Upload a new one'), picker, note, h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Cancel'))];
  });
  if (name === 'font') await loadFonts();
  return item;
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
    if (store.selected.some(e => e.type === 'text' || e.type === 'table')) store.change(() => {
      for (const e of store.selected) if (e.type === 'text' || e.type === 'table') (e.style ??= {}).fontFamily = fontStyle(font);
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
  store.change(() => {
    for (const item of items) {
      const copy = { ...structuredClone(item), id: newId(item.type, store.slide.elements.map(e => e.id)) };
      copy.x = Math.min(200, round(copy.x + shift.x));
      copy.y = Math.min(200, round(copy.y + shift.y));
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

window.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open], #preview') || !store.slide) return;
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
    else if (key === 'a') act(() => store.select(store.slide.elements.map(e => e.id)));
    else if (key === 'c' && store.selection.size) act(() => { clipboard = structuredClone(store.selected); });
    else if (key === 'x' && store.selection.size) act(() => { clipboard = structuredClone(store.selected); remove(); });
    else if (key === 'v') act(() => insertCopies(clipboard, store.slide.elements.some(e => clipboard.some(c => c.x === e.x && c.y === e.y)) ? { x: 2, y: 2 } : { x: 0, y: 0 }));
    return;
  }
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (arrow && store.selection.size && !event.target.closest('#slides')) act(() => {
    const step = event.shiftKey ? 5 : 0.5;
    store.change(() => store.selected.forEach(e => {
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

async function preview() {
  const stage = h('div', { class: 'stage' });
  const view = h('div', { id: 'preview' }, stage, h('p', { class: 'quiet' }, 'Press Esc to go back'));
  const fit = () => {
    const width = Math.min(innerWidth, innerHeight * canvas.aspect);
    Object.assign(stage.style, { width: `${width}px`, height: `${width / canvas.aspect}px` });
  };
  let playing = true, wake = () => {};
  const stop = () => {
    if (!playing) return;
    playing = false;
    wake();
    view.remove();
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', fit);
    document.removeEventListener('fullscreenchange', onFullscreen);
    if (document.fullscreenElement) document.exitFullscreen();
  };
  const onKey = event => { if (event.key === 'Escape') stop(); };
  // The browser uses Esc itself to leave full screen, so watch for that too.
  const onFullscreen = () => { if (!document.fullscreenElement) stop(); };
  document.body.append(view);
  fit();
  view.addEventListener('click', stop);
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', fit);
  document.addEventListener('fullscreenchange', onFullscreen);
  view.requestFullscreen?.().catch(() => {});

  const slides = store.deck.slides.map(fillSlide);
  for (let i = Math.max(0, slides.findIndex(s => s.id === store.slideId)); playing; i = (i + 1) % slides.length) {
    const root = renderSlide(slides[i], mediaUrl);
    await whenReady(root);
    if (!playing) break;
    await enter(stage, root, slides[i].transition);
    await new Promise(done => { const timer = setTimeout(done, (slides[i].durationSeconds ?? 10) * 1000); wake = () => { clearTimeout(timer); done(); }; if (!playing) wake(); });
    if (slides.length === 1) await new Promise(done => { wake = done; if (!playing) done(); });
  }
}

async function showScreens() {
  await store.save();
  await refreshDecks();
  let screens = (await api('GET', 'screens')).data;
  const chosen = new Set(screens.filter(s => s.deckId === store.deckId).map(s => s.id));
  let timer = 0;
  await openDialog('Deploy to screens', (close, dialog) => {
    const body = h('tbody');
    const note = h('p', { role: 'status' });
    const deploy = h('button', { class: 'primary' });
    const attempt = action => async (...args) => {
      note.className = '';
      try { await action(...args); } catch (error) { note.className = 'bad'; note.textContent = error.message; }
    };
    const statusOf = s => !s.online ? 'Offline, updates when it returns' : s.upToDate ? 'Up to date' : s.deployedVersion ? 'Updating\u2026' : 'Online, nothing deployed yet';
    const empty = h('p', {}, 'Add your first screen below.');
    const draw = () => {
      empty.hidden = screens.length > 0;
      for (const id of chosen) if (!screens.some(s => s.id === id && s.deckId)) chosen.delete(id);
      body.replaceChildren(...screens.map(screen => h('tr', { 'data-screen': screen.id },
        h('td', {}, h('input', { type: 'checkbox', checked: chosen.has(screen.id), disabled: !screen.deckId, 'aria-label': `Deploy to ${screen.name}`, onchange: event => { event.target.checked ? chosen.add(screen.id) : chosen.delete(screen.id); label(); } })),
        h('td', {}, screen.name, h('div', { class: 'quiet' }, `ScreenId: ${screen.id}`)),
        h('td', {}, h('select', { 'aria-label': `Deck for ${screen.name}`, onchange: attempt(async event => {
          await api('PUT', `screens/${screen.id}`, { name: screen.name, deckId: event.target.value });
          chosen.add(screen.id);
          await refresh();
        }) }, !screen.deckId && h('option', { value: '', selected: true, disabled: true }, 'Choose a deck'), decks.map(d => h('option', { value: d.id, selected: d.id === screen.deckId }, d.name)))),
        h('td', { class: 'quiet state' }, statusOf(screen)),
        h('td', {}, h('button', { class: 'small danger', 'aria-label': `Remove ${screen.name}`, onclick: attempt(async () => {
          if (!await confirmDialog(`Remove ${screen.name}?`, 'It keeps showing its last slides, but you can no longer update it from here.', 'Remove')) return;
          await api('DELETE', `screens/${screen.id}`);
          await refresh();
        }) }, 'Remove')))));
      label();
    };
    const label = () => {
      deploy.disabled = chosen.size === 0;
      deploy.textContent = chosen.size === 1 ? 'Deploy to 1 screen' : `Deploy to ${chosen.size} screens`;
    };
    const refresh = async () => { screens = (await api('GET', 'screens')).data; draw(); };
    const poll = async () => {
      try {
        screens = (await api('GET', 'screens')).data;
        // Only touch the status text, so an open drop-down isn't closed.
        for (const s of screens) { const cell = body.querySelector(`[data-screen="${s.id}"] .state`); if (cell) cell.textContent = statusOf(s); }
      } catch { /* the next try may work */ }
      if (dialog.open) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 2000);
    deploy.addEventListener('click', attempt(async () => {
      await api('POST', 'deploy', { screens: [...chosen] });
      note.textContent = 'Deployed. Screens that are on update within a few seconds.';
      await refresh();
    }));
    const name = h('input', { placeholder: 'Name, such as Front counter', 'aria-label': 'New screen name', required: true });
    draw();
    return [
      empty,
      h('table', { class: 'screens' }, h('thead', {}, h('tr', {}, ['', 'Screen', 'Deck', 'Status', ''].map(t => h('th', {}, t)))), body),
      h('h2', {}, 'Add a screen'),
      h('form', { class: 'row', onsubmit: attempt(async event => {
        event.preventDefault();
        const id = idFrom(name.value, screens.map(s => s.id), 'screen');
        await api('PUT', `screens/${id}`, { name: name.value.trim(), deckId: store.deckId });
        chosen.add(id);
        name.value = '';
        note.textContent = `Added. Start its player with ScreenId set to "${id}".`;
        await refresh();
      }) }, name, h('button', {}, 'Add')),
      note,
      h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Close'), deploy),
    ];
  });
  clearTimeout(timer);
}

// ---- Keeping the page in step with the deck

store.addEventListener('change', ({ detail }) => {
  if (detail.origin !== 'typing') deckName.value = store.deck?.name ?? '';
  undoButton.disabled = !store.canUndo;
  redoButton.disabled = !store.canRedo;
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

setShape(SHAPES[0][0]);
guard(openFirst)();
