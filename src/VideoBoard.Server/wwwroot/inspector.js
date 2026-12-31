import { h } from './dom.js';
import { around, round } from './canvas.js';
import { fontStyle, uploadedFonts } from './fonts.js';
import { SHAPES } from './shapes.js';
import { whenEditor } from './when.js';
import { categories, categoryLabel, fillElement, findItem, linkPicture, linkPictureToSpecial, linkText, linkToSpecial, placeholders, specialKinds, unlink } from './items.js';

const FONTS = [['', 'Standard'], ['Oswald, sans-serif', 'Oswald (narrow)'], ['Impact, sans-serif', 'Impact'], ['Arial, sans-serif', 'Arial'], ['Verdana, sans-serif', 'Verdana'], ['Georgia, serif', 'Georgia']];
const TRANSITIONS = [['none', 'None'], ['fade', 'Fade'], ['slide-left', 'Slide left'], ['slide-up', 'Slide up'], ['zoom', 'Zoom']];
const ENTRANCES = [['', 'None'], ['fade', 'Fade in'], ['from-left', 'Slide from left'], ['from-right', 'Slide from right'], ['from-top', 'Drop from top'], ['from-bottom', 'Rise from bottom'], ['zoom', 'Zoom in'], ['bounce', 'Bounce in'], ['wipe', 'Wipe across'], ['spin', 'Spin in']];
const LOOPS = [['', 'None'], ['pulse', 'Pulse'], ['float', 'Float'], ['sway', 'Sway'], ['flicker', 'Neon flicker'], ['blink', 'Blink'], ['shake', 'Shake'], ['spin', 'Spin']];
export const TYPE_NAMES = { text: 'Text', image: 'Image', video: 'Video', table: 'Table', qr: 'QR code', section: 'Box', shape: 'Shape' };
export const hasLetters = e => ['text', 'table', 'shape'].includes(e.type);

export const describe = element => {
  if (element.type === 'image' && element.special) return "Image: today's special";
  if (element.type === 'image' && element.itemId) return `Image: ${findItem(element.itemId)?.name ?? element.itemId}`;
  const e = fillElement(element);
  const text = e.runs?.map(r => (r.newLine ? ' ' : '') + r.text).join('') ?? e.text ?? (e.type === 'table' ? e.rows?.[0]?.join(' ') : '');
  return `${SHAPES[e.shape]?.name ?? TYPE_NAMES[e.type] ?? e.type}${text ? `: ${text.replace(/\s+/g, ' ').slice(0, 40)}` : ''}`;
};

/** The settings panel for the slide or for whatever is selected. */
export class Inspector {
  #root; #store; #actions;

  /** @param actions { chooseMedia(kind), chooseItem(), choosePicture(item), openSpecials(), duplicate(), remove(), lock(), unlock(), play(elements) } */
  constructor(root, store, actions) {
    this.#root = root;
    this.#store = store;
    this.#actions = actions;
  }

  render(origin) {
    // Leave the panel alone while someone types in it. Rebuilding would lose their place.
    if (origin === 'typing' && this.#root.contains(document.activeElement)) return;
    const { slide, selected } = this.#store;
    const scroll = this.#root.scrollTop;
    this.#root.replaceChildren(...(!slide ? [] : selected.length ? this.#forElements(selected) : this.#forSlide(slide)).flat().filter(Boolean));
    this.#root.scrollTop = scroll;
  }

  // Applies to everything selected. `typing` edits merge into one undo step and don't rebuild the panel.
  #set(name, edit, typing = true) {
    const key = typing ? `${[...this.#store.selection]}/${name}` : null;
    this.#store.change(() => this.#store.selected.forEach(edit), { key, origin: typing ? 'typing' : null });
  }
  #setSlide(name, edit, typing = true) {
    this.#store.change(() => edit(this.#store.slide), { key: typing ? `${this.#store.slideId}/${name}` : null, origin: typing ? 'typing' : null });
  }

  #forElements(elements) {
    const [first] = elements;
    const single = elements.length === 1;
    const has = (...types) => elements.every(e => types.includes(e.type));
    return [
      h('h2', {}, single ? SHAPES[first.shape]?.name ?? TYPE_NAMES[first.type] : `${elements.length} items selected`),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: this.#actions.duplicate }, 'Duplicate'),
        h('button', { class: 'small', title: 'Draw on top of other items', onclick: () => this.#layer(true) }, 'To front'),
        h('button', { class: 'small', title: 'Draw behind other items', onclick: () => this.#layer(false) }, 'To back'),
        h('button', { class: 'small danger', onclick: this.#actions.remove }, 'Delete')),
      this.#locked(elements),
      single ? this.#content(first) : this.#arrange(),
      has('text') && this.#pictureBeside(first, single),
      elements.every(hasLetters) && this.#type(first, has('text', 'shape')),
      this.#animation(first, elements, has('text', 'shape')),
      this.#box(first, has('image', 'video'), has('shape'), has('section')),
      single && this.#position(first),
    ].flat();
  }

  #locked(elements) {
    const together = this.#store.withLocked(this.#store.selection);
    if (elements.length === 1) return together.size > 1 && [
      h('p', { class: 'quiet' }, `Locked together with ${together.size - 1} other ${together.size === 2 ? 'item' : 'items'}. They all move when you drag this one.`),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => this.#store.select(together) }, 'Select them all'),
        h('button', { class: 'small', onclick: this.#actions.unlock }, 'Unlock this one')),
    ];
    const isLocked = elements.every(e => e.group && e.group === elements[0].group);
    return [
      isLocked && h('p', { class: 'quiet' }, 'Locked together. Double-click one to change just that one.'),
      h('div', { class: 'row' },
        !isLocked && h('button', { class: 'small', title: 'They move as one from now on (Ctrl+G)', onclick: this.#actions.lock }, 'Lock together'),
        elements.some(e => e.group) && h('button', { class: 'small', title: 'Ctrl+Shift+G', onclick: this.#actions.unlock }, 'Unlock')),
    ];
  }

  #content(element) {
    switch (element.type) {
      case 'text': return [...this.#link(element), ...this.#text(element)];
      case 'shape': return [...this.#shape(element), ...this.#link(element), ...this.#text(element)];
      case 'qr': return [area('Link or text', element.text, value => this.#set('text', e => { e.text = value; }))];
      case 'table': return [this.#tableSource(element), ...(element.itemsFrom ? this.#itemTable(element) : this.#table(element))];
      case 'image': case 'video': return [
        element.type === 'image' && this.#pictureLink(element),
        !element.itemId && !element.special && h('div', { class: 'row' }, h('button', { onclick: async () => {
          const item = await this.#actions.chooseMedia(element.type);
          if (item) this.#set('media', e => { e.mediaId = item.id; }, false);
        } }, `Change ${element.type}`)),
        select('Fit', element.fit ?? 'contain', [['contain', 'Show all of it'], ['cover', 'Fill the box, crop edges'], ['fill', 'Stretch']], value => this.#set('fit', e => { e.fit = value; }, false)),
      ].flat();
      default: return [];
    }
  }

  #link(element) {
    const pick = async () => {
      const item = await this.#actions.chooseItem();
      if (item) this.#set('item', e => linkText(e, item.id), false);
    };
    if (element.special) return [
      h('p', {}, "Shows today's special"),
      this.#specialKind(element),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: this.#actions.openSpecials }, 'Set the specials'),
        h('button', { class: 'small', onclick: pick }, 'Link to one item'),
        h('button', { class: 'small', title: 'Keeps the text as it is now', onclick: () => this.#set('item', unlink, false) }, 'Unlink')),
      h('p', { class: 'quiet' }, `Filled in from the special: ${placeholders()}. {special} is its kind. On a day without one this item is hidden. Here you see an example.`),
      check('Skip the slide without a special', !!this.#store.slide.needsSpecial, on => this.#setSlide('needsSpecial', s => assign(s, 'needsSpecial', on || undefined), false)),
    ];
    if (!element.itemId) return [h('div', { class: 'row' },
      h('button', { class: 'small', title: 'Shows the name and price from your item list', onclick: pick }, 'Link to an item'),
      h('button', { class: 'small', title: 'Shows whatever the special is at that moment', onclick: () => this.#set('item', linkToSpecial, false) }, "Link to today's special"))];
    const item = findItem(element.itemId);
    return [
      h('p', { class: item ? null : 'bad' }, item ? `Linked to ${item.name}` : `Item ${element.itemId} doesn't exist anymore`),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: pick }, 'Change item'),
        h('button', { class: 'small', title: 'Keeps the text as it is now', onclick: () => this.#set('item', unlink, false) }, 'Unlink')),
      h('p', { class: 'quiet' }, `Filled in from the item: ${placeholders()}`),
    ];
  }

  /** The picture at the left of a menu item. */
  #pictureBeside(element, single) {
    const { style = {}, itemId, special } = element;
    const item = itemId && findItem(itemId);
    const change = (text, onclick) => h('div', { class: 'row' }, h('button', { class: 'small', onclick }, text));
    return [
      h('h2', {}, 'Picture'),
      check('Left of the text', !!style.picture, on => this.#set('picture', e => {
        assign(e.style ??= {}, 'picture', on ? 'left' : undefined);
        if (!on) { delete e.style.pictureSize; delete e.mediaId; }
      }, false)),
      style.picture && [
        number('Picture size', style.pictureSize ?? 12, { min: 1, max: 100, step: 0.5 }, value => this.#style('pictureSize', value)),
        single && special && h('p', { class: 'quiet' }, "It's the picture of the item that's on special, if it has one."),
        single && item && [
          !item.mediaId && h('p', { class: 'bad' }, `${item.name} has no picture yet`),
          change(item.mediaId ? "Change the item's picture" : 'Choose its picture', () => this.#actions.choosePicture(item)),
        ],
        single && !itemId && !special && change(element.mediaId ? 'Change picture' : 'Choose a picture', async () => {
          const chosen = await this.#actions.chooseMedia('image');
          if (chosen) this.#set('picture', e => { e.mediaId = chosen.id; }, false);
        }),
      ],
    ].flat(Infinity);
  }

  #pictureLink(element) {
    const pick = async () => {
      const item = await this.#actions.chooseItem();
      if (item) this.#set('item', e => linkPicture(e, item.id), false);
    };
    const button = (text, onclick, title) => h('button', { class: 'small', onclick, title }, text);
    const unlinkButton = fillElement(element).mediaId && button('Unlink', () => this.#set('item', unlink, false), 'Keeps the picture that shows now');
    if (element.special) return [
      h('p', {}, "Shows the picture of today's special"),
      this.#specialKind(element),
      h('div', { class: 'row' }, button('Set the specials', this.#actions.openSpecials), button('Link to one item', pick), unlinkButton),
      h('p', { class: 'quiet' }, 'Without a special, or when its item has no picture, this is hidden. With several at once it shows the first that has a picture.'),
    ];
    if (!element.itemId) return [h('div', { class: 'row' },
      button('Link to an item', pick, 'Shows the picture from your item list'),
      button("Link to today's special", () => this.#set('item', linkPictureToSpecial, false), 'Shows the picture of whatever the special is at that moment'))];
    const item = findItem(element.itemId);
    return [
      h('p', { class: item?.mediaId ? null : 'bad' }, !item ? `Item ${element.itemId} doesn't exist anymore` : item.mediaId ? `Shows the picture of ${item.name}` : `${item.name} has no picture yet`),
      h('div', { class: 'row' },
        item && button(item.mediaId ? "Change the item's picture" : 'Choose its picture', () => this.#actions.choosePicture(item), 'It changes everywhere this item is shown'),
        button('Change item', pick), unlinkButton),
    ];
  }

  #shape(element) {
    const shape = SHAPES[element.shape] ?? {};
    const set = (name, value) => this.#set(name, e => { e[name] = value; });
    return [
      select('Shape', element.shape, Object.entries(SHAPES).map(([id, { name }]) => [id, name]), value => this.#set('shape', e => { e.shape = value; delete e.points; delete e.depth; }, false)),
      shape.points && number(element.shape === 'polygon' ? 'Sides' : 'Points', element.points ?? shape.points, { min: 3, max: 60, step: 1 }, value => set('points', Math.round(value))),
      shape.depth && number(element.shape === 'arrow' ? 'Head, %' : 'Depth, %', element.depth ?? shape.depth, { min: 1, max: 95, step: 1 }, value => set('depth', value)),
    ];
  }

  #specialKind({ specialKind = '' }) {
    const kinds = specialKinds();
    if (specialKind && !kinds.some(kind => kind.toLowerCase() === specialKind.toLowerCase())) kinds.push(specialKind);
    const current = kinds.find(kind => kind.toLowerCase() === specialKind.toLowerCase()) ?? '';
    return select('Which', current, [['', 'All specials'], ...kinds.map(kind => [kind, `${kind} special`])], kind => this.#set('specialKind', e => assign(e, 'specialKind', kind || undefined), false));
  }

  #tableSource(element) {
    const { itemsFrom } = element;
    const names = categories();
    if (itemsFrom && !names.some(name => name.toLowerCase() === itemsFrom.category.toLowerCase())) names.push(itemsFrom.category);
    const current = names.find(name => name.toLowerCase() === itemsFrom?.category.toLowerCase()) ?? '';
    return select('Rows', current, [['', 'Typed in here'], ...names.map(name => [name, `All in ${categoryLabel(name)}`])], category => this.#set('source', e => {
      if (!category) {
        unlink(e);
        if (!e.rows.length) e.rows = [['', '']];
      } else {
        e.itemsFrom = { cells: ['{name}', '{price}'], sort: 'name', ...e.itemsFrom, category };
        delete e.rows;
        if (e.columns) e.columns.length = Math.min(e.columns.length, e.itemsFrom.cells.length);
      }
    }, false));
  }

  #itemTable(element) {
    const { cells, sort } = element.itemsFrom;
    const box = (label, value, edit) => h('input', { value: value ?? '', 'aria-label': label, oninput: event => this.#set(label, e => edit(e, event.target.value)) });
    const grid = h('div', { class: 'table-grid' },
      element.columns && cells.map((_, c) => box(`Heading ${c + 1}`, element.columns[c], (e, v) => { while (e.columns.length < c) e.columns.push(''); e.columns[c] = v; })),
      cells.map((cell, c) => box(`Column ${c + 1}`, cell, (e, v) => { e.itemsFrom.cells[c] = v; })));
    grid.style.gridTemplateColumns = `repeat(${cells.length}, minmax(0, 1fr))`;
    return [
      select('Order', sort ?? 'name', [['name', 'By name'], ['price', 'By price, lowest first']], value => this.#set('sort', e => { e.itemsFrom.sort = value; }, false)),
      h('h2', {}, 'Columns'), grid,
      h('p', { class: 'quiet' }, `Filled in from each item: ${placeholders()}`),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => this.#set('columns', e => { e.itemsFrom.cells.push(''); e.columns?.push(''); }, false) }, 'Add column'),
        cells.length > 1 && h('button', { class: 'small', onclick: () => this.#set('columns', e => { e.itemsFrom.cells.pop(); if (e.columns) e.columns.length = Math.min(e.columns.length, e.itemsFrom.cells.length); }, false) }, 'Remove column')),
      check('Heading row', !!element.columns, on => this.#set('columns', e => { if (on) e.columns = cells.map(() => ''); else delete e.columns; }, false)),
    ];
  }

  #text(element) {
    if (!element.runs?.length) return [
      area(element.style?.list ? 'Entries, one on each line' : 'Text', element.text, value => this.#set('text', e => { e.text = value; })),
      !element.style?.list && h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => this.#set('runs', e => {
        e.runs = [{ text: e.text ?? '' }, { text: ' 0.00', color: '#ff3b5c' }];
        delete e.text;
      }, false) }, 'Add a price or second color'),
      h('button', { class: 'small', title: 'Such as a description, with its own size', onclick: () => this.#set('runs', e => {
        e.runs = [{ text: e.text ?? '' }, lineBelow(e)];
        delete e.text;
      }, false) }, 'Add a line below')),
    ];
    return [
      h('h2', {}, 'Text pieces'),
      ...element.runs.map((run, i) => {
        const edit = (name, change) => this.#set(`run${i}${name}`, e => change(e.runs[i]));
        return h('div', { class: 'piece' },
          h('textarea', { value: run.text, rows: run.text.split('\n').length, 'aria-label': `Piece ${i + 1} text`, 'data-main': i === 0 ? '' : null, oninput: event => edit('text', r => { r.text = event.target.value; }) }),
          h('div', { class: 'row' },
            colorInputs(`Piece ${i + 1} color`, run.color, value => edit('color', r => assign(r, 'color', value)), { clear: false }),
            h('input', { type: 'number', min: 0.5, max: 100, step: 0.1, value: run.fontSize ?? '', placeholder: 'Size', title: 'Size. Leave empty to match the rest.', 'aria-label': `Piece ${i + 1} size`, oninput: event => { if (event.target.checkValidity()) edit('size', r => assign(r, 'fontSize', event.target.value === '' ? undefined : +event.target.value)); } }),
            h('select', { 'aria-label': `Piece ${i + 1} animation`, title: 'Animate just this piece', onchange: event => {
              const type = event.target.value;
              this.#set('pieceLoop', e => assign(e.runs[i], 'loop', type ? { durationMs: 1500, ...e.runs[i].loop, type } : undefined), false);
              this.#play();
            } }, LOOPS.map(([id, name]) => h('option', { value: id, selected: id === (run.loop?.type ?? '') }, id ? name : 'Still'))),
            h('button', { class: 'small', title: 'Remove this piece', 'aria-label': `Remove piece ${i + 1}`, onclick: () => this.#set('runs', e => {
              e.runs.splice(i, 1);
              if (e.runs[0]) delete e.runs[0].newLine;
              // One plain piece left is just text again.
              if (e.runs.length === 1 && Object.keys(e.runs[0]).length === 1 && e.runs[0].text) { e.text = e.runs[0].text; delete e.runs; }
              else if (e.runs.length === 0) { e.text = 'Text'; delete e.runs; }
            }, false) }, '\u2715')),
          i > 0 && h('label', { class: 'quiet' }, h('input', { type: 'checkbox', checked: !!run.newLine, 'aria-label': `Piece ${i + 1} on a new line`, onchange: event => this.#set('newLine', e => assign(e.runs[i], 'newLine', event.target.checked || undefined), false) }), ' On a new line'));
      }),
      h('div', { class: 'row' }, h('button', { class: 'small', onclick: () => this.#set('runs', e => e.runs.push({ text: ' more' }), false) }, 'Add a piece'),
        h('button', { class: 'small', title: 'Such as a description, with its own size', onclick: () => this.#set('runs', e => e.runs.push(lineBelow(e)), false) }, 'Add a line below')),
    ];
  }

  #table(element) {
    const width = Math.max(1, element.columns?.length ?? 0, ...element.rows.map(r => r.length));
    const cell = (label, value, edit) => h('input', { value: value ?? '', 'aria-label': label, oninput: event => this.#set(label, e => edit(e, event.target.value)) });
    const put = (list, i, value) => { while (list.length < i) list.push(''); list[i] = value; };
    const grid = h('div', { class: 'table-grid' },
      element.columns && Array.from({ length: width }, (_, c) => cell(`Heading ${c + 1}`, element.columns[c], (e, v) => put(e.columns, c, v))),
      element.columns && h('span'),
      element.rows.map((row, r) => [
        ...Array.from({ length: width }, (_, c) => cell(`Row ${r + 1}, column ${c + 1}`, row[c], (e, v) => put(e.rows[r], c, v))),
        h('button', { class: 'small', title: 'Remove row', 'aria-label': `Remove row ${r + 1}`, disabled: element.rows.length === 1, onclick: () => this.#set('rows', e => e.rows.splice(r, 1), false) }, '\u2715'),
      ]));
    grid.style.gridTemplateColumns = `repeat(${width}, minmax(0, 1fr)) auto`;
    return [
      h('h2', {}, 'Cells'), grid,
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => this.#set('rows', e => e.rows.push(Array(width).fill('')), false) }, 'Add row'),
        h('button', { class: 'small', onclick: () => this.#set('columns', e => { e.columns?.push(''); e.rows.forEach(r => put(r, width, '')); }, false) }, 'Add column'),
        width > 1 && h('button', { class: 'small', onclick: () => this.#set('columns', e => { if (e.columns) e.columns.length = Math.min(e.columns.length, width - 1); e.rows.forEach(r => { r.length = Math.min(r.length, width - 1); }); }, false) }, 'Remove column')),
      check('Heading row', !!element.columns, on => this.#set('columns', e => { if (on) e.columns = Array(width).fill(''); else delete e.columns; }, false)),
    ];
  }

  #style(name, value, typing) { this.#set(name, e => assign(e.style ??= {}, name, value), typing); }

  // Changes one part of an effect. Items in the selection without this effect stay without it.
  #part(effect, name, value) { this.#set(effect + name, e => { if (e.style?.[effect]) e.style[effect] = { ...e.style[effect], [name]: value }; }); }

  /** @param effect "textShadow" or "boxShadow" @param sizes { start, max, step, unit } for the distance and softness */
  #shadow(effect, shadow, { start, max, step, unit = '' }) {
    const change = (name, value) => this.#part(effect, name, value);
    return [
      check('Shadow', !!shadow, on => this.#style(effect, on ? { color: '#000000', angle: 135, ...start } : undefined, false)),
      shadow && [
        color('Shadow color', shadow.color, value => change('color', value), { clear: false }),
        number(`Distance${unit}`, shadow.distance, { min: 0, max, step }, value => change('distance', value)),
        number(`Softness${unit}`, shadow.blur, { min: 0, max, step }, value => change('blur', value)),
        number('Shadow angle', shadow.angle, { min: 0, max: 360, step: 15 }, value => change('angle', value)),
      ],
    ].flat();
  }

  #type(element, isText) {
    const style = element.style ?? {};
    const every = this.#store.selected;
    // Hollow letters have no color to blend.
    const blend = isText && !style.outline && style.gradient;
    const [below] = every.every(e => linesBelow(e).length) ? linesBelow(element) : [];
    const fonts = [...FONTS, ...uploadedFonts().map(font => [fontStyle(font), font.name])];
    if (!fonts.some(([value]) => value === (style.fontFamily ?? ''))) fonts.push([style.fontFamily, style.fontFamily]);
    return [
      h('h2', {}, 'Lettering'),
      select('Font', style.fontFamily ?? '', fonts, value => this.#style('fontFamily', value || undefined, false)),
      h('div', { class: 'row' }, h('button', { class: 'small', onclick: async () => {
        const item = await this.#actions.chooseMedia('font');
        const font = item && uploadedFonts().find(f => f.mediaId === item.id);
        if (font) this.#style('fontFamily', fontStyle(font), false);
      } }, 'Add your own font')),
      number('Size', style.fontSize ?? 4, { min: 0.5, max: 100, step: 0.1 }, value => this.#resizeText(value)),
      below && number('Description size', below.fontSize ?? style.fontSize ?? 4, { min: 0.5, max: 100, step: 0.1 }, value => this.#set('belowSize', e => { for (const run of linesBelow(e)) run.fontSize = value; })),
      every.every(e => e.itemId || e.itemsFrom || e.special) && select('During a sale', style.sale ?? '', [['', 'Cross out the regular price'], ['only', 'Only the sale price']], value => this.#style('sale', value || undefined, false)),
      every.every(e => e.itemId || e.itemsFrom || e.special) && select('Price for several', style.deal ?? '', [['', '3 for $5'], ['each', 'Price of one']], value => this.#style('deal', value || undefined, false)),
      !blend && color('Color', style.color, value => this.#style('color', value)),
      isText && !style.outline && check('Blend two colors', !!blend, on => this.#style('gradient', on ? { from: '#facc15', to: '#ff3b5c', angle: 180 } : undefined, false)),
      blend && [
        color('From', blend.from, value => this.#part('gradient', 'from', value), { clear: false }),
        color('To', blend.to, value => this.#part('gradient', 'to', value), { clear: false }),
        number('Blend angle', blend.angle ?? 180, { min: 0, max: 360, step: 5 }, value => this.#part('gradient', 'angle', value)),
      ],
      check('Bold', style.fontWeight >= 600, on => this.#style('fontWeight', on ? 700 : undefined, false)),
      isText && [
        every.every(e => e.type === 'text' && !e.runs?.length) && select('List', style.list ?? '', [['', 'None'], ['bullet', 'Bullets'], ['number', 'Numbers']], value => this.#style('list', value || undefined, false)),
        select('Align', style.align ?? 'left', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']], value => this.#style('align', value, false)),
        select('Vertical', style.verticalAlign ?? 'top', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], value => this.#style('verticalAlign', value, false)),
        every.every(e => e.runs?.length > 1) && check('Price at right', !!style.spread, on => this.#style('spread', on || undefined, false)),
        check('Outline only', !!style.outline, on => this.#style('outline', on || undefined, false)),
        color('Glow', style.glow, value => this.#style('glow', value)),
        this.#shadow('textShadow', style.textShadow, { start: { distance: 6, blur: 6 }, max: 100, step: 1, unit: ', %' }),
        !style.outline && check('Inset', !!style.inset, on => this.#style('inset', on ? 5 : undefined, false)),
        !style.outline && style.inset && number('Depth, %', style.inset, { min: 1, max: 20, step: 1 }, value => this.#style('inset', value)),
      ],
    ].flat(Infinity);
  }

  // Pieces with their own size keep their proportion to the rest. Lines below have their own setting.
  #resizeText(size) {
    this.#set('fontSize', e => {
      const below = linesBelow(e);
      const before = e.style?.fontSize ?? 4;
      for (const run of e.runs ?? []) if (run.fontSize && !below.includes(run)) run.fontSize = Math.min(100, Math.max(0.1, round(run.fontSize * size / before)));
      (e.style ??= {}).fontSize = size;
    });
  }

  #animation(first, elements, isText) {
    const { enter, loop } = first.animation ?? {};
    // Leaves out empty parts, so an item without animation has none in the file.
    const edit = (name, part, change, typing) => this.#set(name, e => {
      const animation = { ...e.animation, [part]: change(e.animation?.[part]) };
      if (!animation[part]) delete animation[part];
      assign(e, 'animation', Object.keys(animation).length ? animation : undefined);
    }, typing);
    const seconds = (label, part, name, value, min, max) => number(label, value / 1000, { min, max, step: 0.1 }, v => edit(name + part, part, a => a && { ...a, [name]: Math.round(v * 1000) }));
    return [
      h('h2', {}, 'Animation'),
      select('Appears', enter?.type ?? '', ENTRANCES, type => { edit('enter', 'enter', a => type ? { durationMs: 600, delayMs: 0, ...a, type } : undefined, false); this.#play(); }),
      enter && [
        seconds('Takes, sec', 'enter', 'durationMs', enter.durationMs ?? 600, 0, 10),
        elements.length === 1 && seconds('Waits, sec', 'enter', 'delayMs', enter.delayMs ?? 0, 0, 600),
      ],
      isText && check('Letter by letter', enter?.letterDelayMs != null, on => {
        edit('letters', 'enter', a => {
          const { letterDelayMs, letterOrder, ...rest } = a ?? { type: 'from-bottom', durationMs: 600, delayMs: 0 };
          return on ? { ...rest, letterDelayMs: letterDelayMs ?? 60, ...(letterOrder && { letterOrder }) } : rest;
        }, false);
        this.#play();
      }),
      isText && enter?.letterDelayMs != null && select('Letter order', enter.letterOrder ?? 'left-to-right', [['left-to-right', 'Left to right'], ['right-to-left', 'Right to left']], order => {
        edit('letterOrder', 'enter', a => {
          if (a?.letterDelayMs == null) return a;
          const { letterOrder, ...rest } = a;
          return order === 'right-to-left' ? { ...rest, letterOrder: order } : rest;
        }, false);
        this.#play();
      }),
      isText && enter?.letterDelayMs != null && number('Between, sec', enter.letterDelayMs / 1000, { min: 0, max: 5, step: 0.01 }, value => edit('letterDelay', 'enter', a => a?.letterDelayMs == null ? a : { ...a, letterDelayMs: Math.round(value * 1000) })),
      select('Keeps doing', loop?.type ?? '', LOOPS, type => { edit('loop', 'loop', a => type ? { durationMs: 2000, ...a, type } : undefined, false); this.#play(); }),
      loop && seconds('Every, sec', 'loop', 'durationMs', loop.durationMs ?? 2000, 0.2, 60),
      (enter || loop) && h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => this.#play() }, 'Play'),
        enter && elements.length > 1 && h('button', { class: 'small', title: 'Top to bottom, a fifth of a second apart', onclick: () => { this.#stagger(); this.#play(); } }, 'One after another')),
    ].flat();
  }

  #play() { this.#actions.play(this.#store.selected); }

  #stagger() {
    this.#store.change(() => {
      const items = this.#store.selected.filter(e => e.animation?.enter).toSorted((a, b) => a.y - b.y || a.x - b.x);
      const first = Math.min(...items.map(e => e.animation.enter.delayMs ?? 0));
      items.forEach((e, i) => { e.animation.enter.delayMs = first + i * 200; });
    });
  }

  #box(element, isMedia, isShape, isBox) {
    const style = element.style ?? {};
    return [
      h('h2', {}, element.type === 'section' || isShape ? 'Look' : 'Background'),
      !isMedia && color('Fill', style.backgroundColor, value => this.#style('backgroundColor', value)),
      isShape && [
        color('Border', style.borderColor, value => this.#style('borderColor', value)),
        number('Border width', style.borderWidth ?? 0.4, { min: 0, max: 20, step: 0.1 }, value => this.#style('borderWidth', value)),
        number('Turn, degrees', style.rotate ?? 0, { min: -360, max: 360, step: 5 }, value => this.#style('rotate', value || undefined)),
      ],
      (!isShape || element.shape === 'square') && number('Rounding', style.radius ?? 0, { min: 0, max: 50, step: 0.5 }, value => this.#style('radius', value || undefined)),
      element.type !== 'section' && number('Padding', style.padding ?? 0, { min: 0, max: 50, step: 0.5 }, value => this.#style('padding', value || undefined)),
      number('Opacity %', Math.round((style.opacity ?? 1) * 100), { min: 0, max: 100, step: 5 }, value => this.#style('opacity', value === 100 ? undefined : value / 100)),
      isBox && this.#shadow('boxShadow', style.boxShadow, { start: { distance: 1, blur: 2 }, max: 20, step: 0.5 }),
    ].flat(Infinity);
  }

  #position(element) {
    const place = (label, name, min, max) => number(label, element[name], { min, max, step: 0.5 }, value => this.#set(name, e => { e[name] = value; }));
    return [
      h('h2', {}, 'Position, % of the screen'),
      h('div', { class: 'pair' }, place('Left', 'x', -100, 200), place('Top', 'y', -100, 200), place('Width', 'w', 0.1, 300), place('Height', 'h', 0.1, 300)),
    ];
  }

  #arrange() {
    const line = (label, edit) => h('button', { class: 'small', onclick: () => {
      const outer = around(this.#store.selected);
      this.#set('align', e => edit(e, outer), false);
    } }, label);
    return [h('h2', {}, 'Line up'), h('div', { class: 'row' },
      line('Left', (e, o) => { e.x = o.x; }),
      line('Center', (e, o) => { e.x = round(o.x + (o.w - e.w) / 2); }),
      line('Right', (e, o) => { e.x = round(o.x + o.w - e.w); }),
      line('Top', (e, o) => { e.y = o.y; }),
      line('Middle', (e, o) => { e.y = round(o.y + (o.h - e.h) / 2); }),
      line('Bottom', (e, o) => { e.y = round(o.y + o.h - e.h); }),
      h('button', { class: 'small', disabled: this.#store.selected.length < 3, onclick: () => this.#spread() }, 'Space evenly down'))];
  }

  #spread() {
    this.#store.change(() => {
      const items = this.#store.selected.toSorted((a, b) => a.y - b.y);
      const outer = around(items);
      const gap = (outer.h - items.reduce((sum, e) => sum + e.h, 0)) / (items.length - 1);
      let y = outer.y;
      for (const e of items) { e.y = round(y); y += e.h + gap; }
    });
  }

  #layer(front) {
    this.#store.change(() => {
      const { slide, selection } = this.#store;
      const chosen = slide.elements.filter(e => selection.has(e.id)), rest = slide.elements.filter(e => !selection.has(e.id));
      slide.elements = front ? [...rest, ...chosen] : [...chosen, ...rest];
    });
  }

  #forSlide(slide) {
    const gradient = slide.backgroundGradient;
    const transition = slide.transition ?? {};
    return [
      h('h2', {}, 'Slide'),
      field('Name', h('input', { value: slide.name ?? '', oninput: event => this.#setSlide('name', s => assign(s, 'name', event.target.value || undefined)) })),
      number('Seconds', slide.durationSeconds ?? 10, { min: 1, max: 86400, step: 1 }, value => this.#setSlide('duration', s => {
        s.durationSeconds = value;
        if (s.transition?.durationMs > value * 1000) s.transition.durationMs = value * 1000;
      })),
      select('Enters with', transition.type ?? 'fade', TRANSITIONS, value => this.#setSlide('transition', s => { s.transition = { durationMs: 600, ...s.transition, type: value }; }, false)),
      transition.type !== 'none' && number('Speed, sec', (transition.durationMs ?? 600) / 1000, { min: 0, max: Math.min(10, slide.durationSeconds ?? 10), step: 0.1 }, value => this.#setSlide('speed', s => { s.transition = { type: 'fade', ...s.transition, durationMs: Math.round(value * 1000) }; })),
      h('h2', {}, 'Schedule'),
      check('Only at certain times', !!slide.when, on => this.#setSlide('when', s => { if (on) s.when = {}; else delete s.when; }, false)),
      (slide.needsSpecial || slide.elements.some(e => e.special)) && check('Skip without a special', !!slide.needsSpecial, on => this.#setSlide('needsSpecial', s => assign(s, 'needsSpecial', on || undefined), false)),
      slide.when && whenEditor(slide.when, value => this.#setSlide('when', s => { s.when = value; })),
      h('h2', {}, 'Slide background'),
      check('Blend two colors', !!gradient, on => this.#setSlide('gradient', s => {
        if (on) s.backgroundGradient = { from: '#5b0f8f', to: '#2408c9', angle: 180 }; else delete s.backgroundGradient;
      }, false)),
      gradient ? [
        color('From', gradient.from, value => this.#setSlide('from', s => { s.backgroundGradient.from = value; }), { clear: false }),
        color('To', gradient.to, value => this.#setSlide('to', s => { s.backgroundGradient.to = value; }), { clear: false }),
        number('Angle', gradient.angle ?? 180, { min: 0, max: 360, step: 5 }, value => this.#setSlide('angle', s => { s.backgroundGradient.angle = value; })),
      ] : color('Color', slide.backgroundColor, value => this.#setSlide('background', s => assign(s, 'backgroundColor', value))),
      h('div', { class: 'row' },
        h('button', { onclick: async () => {
          const item = await this.#actions.chooseMedia();
          if (item) this.#setSlide('media', s => { s.backgroundMediaId = item.id; }, false);
        } }, slide.backgroundMediaId ? 'Change picture or video' : 'Picture or video'),
        slide.backgroundMediaId && h('button', { onclick: () => this.#setSlide('media', s => { delete s.backgroundMediaId; }, false) }, 'Remove it')),
      h('h2', {}, 'Items on this slide, top first'),
      slide.elements.length === 0 && h('p', { class: 'quiet' }, 'Nothing yet. Add something with the buttons above the slide.'),
      h('ul', { class: 'layers' }, slide.elements.toReversed().map(e => h('li', {}, h('button', { class: 'small', onclick: () => this.#store.select([e.id]) }, describe(e))))),
    ].flat();
  }
}

/** The pieces from the first new line on, such as a description. */
function linesBelow(element) {
  const start = element.runs?.findIndex(run => run.newLine) ?? -1;
  return start < 0 ? [] : element.runs.slice(start);
}
const lineBelow = e => ({ text: e.itemId ? '{description}' : 'Description', newLine: true, fontSize: round((e.style?.fontSize ?? 4) * 0.55) });

function assign(target, name, value) {
  if (value === undefined) delete target[name]; else target[name] = value;
}

const field = (label, input) => h('label', { class: 'field' }, h('span', {}, label), input);
const area = (label, value, change) => h('label', { class: 'field wide' }, h('span', {}, label), h('textarea', { value: value ?? '', rows: 3, 'data-main': '', oninput: event => change(event.target.value) }));
const check = (label, value, change) => field(label, h('span', {}, h('input', { type: 'checkbox', checked: value, onchange: event => change(event.target.checked) })));
const select = (label, value, options, change) => field(label, h('select', { 'aria-label': label, onchange: event => change(event.target.value) }, options.map(([id, name]) => h('option', { value: id, selected: id === value }, name))));
const number = (label, value, { min, max, step }, change) => field(label, h('input', {
  type: 'number', min, max, step: 'any', value: round(value),
  oninput: event => { if (event.target.value !== '' && event.target.checkValidity()) change(+event.target.value); },
  onkeydown: event => {
    const direction = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    event.target.value = Math.min(max, Math.max(min, round(+event.target.value + direction * step * (event.shiftKey ? 10 : 1))));
    event.target.dispatchEvent(new Event('input'));
  },
}));

const color = (label, value, change, options) => h('div', { class: 'field' }, h('span', {}, label), colorInputs(label, value, change, options));

/** A color picker plus how solid it is, since the browser's picker has no transparency. */
function colorInputs(label, value, change, { clear = true } = {}) {
  const [, hex = '#ffffff', alpha = 'ff'] = /^(#[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value ?? '') ?? [];
  const picker = h('input', { type: 'color', value: hex, 'aria-label': label });
  const solid = h('input', { type: 'number', min: 0, max: 100, value: Math.round(parseInt(alpha, 16) / 2.55), title: 'How solid, 0 to 100', 'aria-label': `${label}, how solid`, placeholder: '%' });
  const off = clear && h('button', { class: 'small', disabled: value === undefined, 'aria-label': `Clear ${label}`, title: 'Use none', onclick: () => { change(undefined); off.disabled = true; picker.value = '#ffffff'; solid.value = 100; } }, 'None');
  const send = () => {
    if (!solid.checkValidity() || solid.value === '') return;
    const part = Math.round(solid.value * 2.55);
    change(picker.value + (part >= 255 ? '' : part.toString(16).padStart(2, '0')));
    if (off) off.disabled = false;
  };
  picker.addEventListener('input', send);
  solid.addEventListener('input', send);
  return h('span', { class: 'color' }, picker, solid, off);
}
