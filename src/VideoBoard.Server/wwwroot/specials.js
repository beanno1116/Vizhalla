import { api } from './api.js';
import { confirmDialog, h, openDialog } from './dom.js';
import { chooseItem, findItem, loadItems, money, priceText, specialKinds, specials, storeNow, storeZone, updateBar } from './items.js';
import { DAYS, describeWhen } from './schedule.js';
import { may } from './signin.js';
import { newId } from './store.js';
import { whenEditor } from './when.js';

const NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const priceOf = special => special.price ?? findItem(special.itemId)?.salePrice;
const nameOf = special => findItem(special.itemId)?.name ?? special.itemId;

/** Adds a special, or changes one. Resolves with true when something changed. */
function editSpecial(special, isNew) {
  const draft = structuredClone(special);
  return openDialog(isNew ? 'Add a special' : `Change ${nameOf(special)}`, close => {
    const note = h('p', { class: 'bad', role: 'status' });
    const picked = h('button', { type: 'button', 'aria-label': 'Item', onclick: async () => {
      const item = await chooseItem();
      if (item) { draft.itemId = item.id; draw(); }
    } });
    const price = h('input', { type: 'number', min: 0, max: 999999.99, step: 0.01, value: money(draft.price) });
    const kind = h('input', { value: draft.kind ?? '', maxLength: 40, list: 'special-kinds', placeholder: 'Such as Lunch or Dessert' });
    const hint = h('p', { class: 'quiet' });
    const draw = () => {
      const item = findItem(draft.itemId);
      picked.textContent = item ? item.name : 'Choose an item';
      price.placeholder = item?.salePrice == null ? '' : money(item.salePrice);
      price.required = !!item && item.salePrice == null;
      hint.textContent = !item ? '' : item.salePrice == null ? `${item.name} has no sale price, so enter one for this special.` : `Leave the price empty to use the item's sale price, ${priceText(item.salePrice, item.saleDeal)}.`;
    };
    draw();
    return h('form', { class: 'item-form', onsubmit: async event => {
      event.preventDefault();
      if (!draft.itemId) { note.textContent = 'Choose an item first.'; return; }
      const { id, itemId, when } = draft;
      try {
        await api('PUT', `specials/${id}`, { id, itemId, when, ...(kind.value.trim() ? { kind: kind.value.trim() } : {}), ...(price.value === '' ? {} : { price: +price.value }) });
        close(true);
      } catch (error) { note.textContent = error.message; }
    } },
      h('div', { class: 'field' }, h('span', {}, 'Item'), picked),
      h('label', { class: 'field' }, h('span', {}, 'Special price'), price),
      hint,
      h('label', { class: 'field' }, h('span', {}, 'Kind'), kind),
      h('datalist', { id: 'special-kinds' }, [...new Set([...specialKinds(), 'Lunch', 'Drink', 'Dessert'])].map(value => h('option', { value }))),
      h('p', { class: 'quiet' }, 'With kinds you can show the lunch special in one place and the dessert special in another.'),
      h('h2', {}, 'When'),
      whenEditor(draft.when, when => { draft.when = when; }),
      note,
      h('div', { class: 'actions' },
        !isNew && h('button', { type: 'button', class: 'danger', onclick: async () => {
          if (!await confirmDialog('Remove this special?', `${nameOf(special)}, ${describeWhen(special.when)}`, 'Remove')) return;
          try { await api('DELETE', `specials/${special.id}`); close(true); } catch (error) { note.textContent = error.message; }
        } }, 'Remove'),
        h('span', { class: 'space' }),
        h('button', { type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'primary' }, 'Save special')));
  });
}

/** Asks which kind of special to show. Resolves with { kind }, where no kind means all of them, or null. */
export function chooseKind() {
  const kinds = specialKinds();
  if (!kinds.length) return { kind: undefined };
  const namesOf = kind => specials().filter(s => !kind || s.kind?.toLowerCase() === kind.toLowerCase()).map(nameOf);
  const option = (label, kind) => {
    const names = [...new Set(namesOf(kind))];
    return h('button', { 'data-kind': kind ?? '' }, h('span', {}, label, h('small', {}, names.slice(0, 4).join(', ') + (names.length > 4 ? '\u2026' : ''))));
  };
  return openDialog('Which special?', close => {
    const list = h('div', { class: 'item-list' }, kinds.map(kind => option(`${kind} special`, kind)), option('All specials'));
    list.addEventListener('click', event => {
      const picked = event.target.closest('button');
      if (picked) close({ kind: picked.dataset.kind || undefined });
    });
    return [h('p', {}, 'It shows whatever is on special at that moment.'), list, h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Cancel'))];
  });
}

/** The specials by day, with the button that sends changes to the screens. Needs loadItems first. @param close null when it isn't in a window */
export function specialList({ close = null, changed = () => {} } = {}) {
  const week = h('div', { class: 'week' });
  const bar = updateBar(close);
  const edit = async (special, isNew) => {
    if (!await editSpecial(special, isNew)) return;
    await loadItems();
    draw();
    changed();
    await bar.check();
  };
  const add = when => edit({ id: newId('special', specials().map(s => s.id)), itemId: '', when }, true);
  const card = (special, day) => {
    const { days, ...rest } = special.when;
    const time = describeWhen(day ? rest : special.when);
    const item = findItem(special.itemId);
    const isOver = !!special.when.endDate && special.when.endDate < storeNow().date;
    return h('button', { class: `special ${isOver ? 'over' : ''}`, title: 'Change this special', onclick: () => edit(special) },
      special.kind && h('small', { class: 'kind' }, special.kind),
      h('b', {}, nameOf(special)),
      h('span', {}, item?.price != null && item.price !== priceOf(special) && h('s', {}, priceText(item.price, item.deal)), ' ', special.price == null ? priceText(item?.salePrice, item?.saleDeal) : money(special.price)),
      (rest.from || rest.to || rest.startDate || rest.endDate) && h('small', {}, time.replace(/^Every day, /, ''), isOver && ' (over)'));
  };
  const draw = () => {
    const weekly = day => specials().filter(s => s.when.days?.includes(day));
    const other = specials().filter(s => !s.when.days?.length);
    week.replaceChildren(
      ...DAYS.map(([day]) => h('section', { 'aria-label': NAMES[day] }, h('h2', {}, NAMES[day]), h('div', { class: 'cards' }, weekly(day).map(s => card(s, day)),
        h('button', { class: 'small', 'aria-label': `Add a special on ${NAMES[day]}`, onclick: () => add({ days: [day] }) }, 'Add')))),
      h('section', { 'aria-label': 'On dates' }, h('h2', {}, 'On dates'), h('div', { class: 'cards' }, other.map(s => card(s)),
        h('button', { class: 'small', 'aria-label': 'Add a special on a date', onclick: () => {
          const today = storeNow().date;
          add({ startDate: today, endDate: today });
        } }, 'Add'))));
  };
  draw();
  bar.check();
  return [
    h('p', {}, 'A special gives an item another price at certain times, everywhere it appears.', may('editor') && [' Show it on a slide with ', h('b', {}, "Today's special"), ' in the List menu.']),
    week,
    h('p', { class: 'quiet' }, `Times are the store's (${storeZone()}). Set the same prices in your register: this only changes the screens.`),
    ...bar.nodes,
  ];
}

export async function showSpecials(changed) {
  await loadItems();
  await openDialog('Specials', close => specialList({ close, changed }));
  changed();
}
