import { h, openDialog } from './dom.js';
import { DAYS, describeWhen } from './schedule.js';

/** Controls for when something shows. Calls `change` with the new value after every edit. @param dates false leaves out the first and last day */
export function whenEditor(value, change, { dates = true } = {}) {
  const when = structuredClone(value ?? {});
  const summary = h('p', { class: 'quiet when-summary', role: 'status' });
  const describe = () => { summary.textContent = describeWhen(when); };
  const set = (name, next) => {
    if (next == null || next.length === 0) delete when[name]; else when[name] = next;
    describe();
    change(structuredClone(when));
  };
  const box = (label, name, type) => h('label', { class: 'field' }, h('span', {}, label), h('input', { type, value: when[name] ?? '', oninput: event => set(name, event.target.value) }));
  const days = DAYS.map(([id, name]) => h('label', { class: 'day' }, h('input', { type: 'checkbox', checked: !!when.days?.includes(id), 'aria-label': name, onchange: event => {
    const picked = new Set(when.days);
    if (event.target.checked) picked.add(id); else picked.delete(id);
    set('days', DAYS.map(([day]) => day).filter(day => picked.has(day)));
  } }), h('span', {}, name.slice(0, 2))));
  describe();
  return h('div', { class: 'when' },
    h('div', { class: 'days', role: 'group', 'aria-label': 'Days', title: 'None picked means every day' }, days),
    h('div', { class: 'pair' }, box('From', 'from', 'time'), box('To', 'to', 'time')),
    dates && box('First day', 'startDate', 'date'), dates && box('Last day', 'endDate', 'date'),
    summary);
}

/**
 * Edits which decks a screen shows at which times. Resolves with the new schedule, or null.
 * @param decks [{ id, name }]
 */
export function editSchedule(screen, decks) {
  const rules = structuredClone(screen.schedule ?? []);
  const usual = decks.find(d => d.id === screen.deckId);
  return openDialog(`Schedule for ${screen.name}`, close => {
    const list = h('div', { class: 'rules' });
    const draw = () => list.replaceChildren(...rules.map((rule, i) => h('section', { class: 'piece', 'aria-label': `Time ${i + 1}` },
      h('div', { class: 'row' },
        h('select', { 'aria-label': 'Deck to show', onchange: event => { rule.deckId = event.target.value; } }, decks.map(d => h('option', { value: d.id, selected: d.id === rule.deckId }, d.name))),
        i > 0 && h('button', { class: 'small', title: 'When two overlap, the higher one shows', onclick: () => { rules.splice(i - 1, 0, ...rules.splice(i, 1)); draw(); } }, 'Move up'),
        h('button', { class: 'small danger', onclick: () => { rules.splice(i, 1); draw(); } }, 'Remove')),
      whenEditor(rule.when, when => { rule.when = when; }))));
    draw();
    return [
      h('p', {}, 'Pick other decks for certain times. The rest of the time this screen shows ', h('b', {}, usual?.name ?? 'its usual deck'), '.'),
      list,
      h('div', { class: 'row' }, h('button', { onclick: () => {
        rules.push({ deckId: (decks.find(d => d.id !== screen.deckId) ?? decks[0]).id, when: { from: '06:00', to: '10:30' } });
        draw();
        list.lastElementChild.scrollIntoView({ block: 'nearest' });
      } }, 'Add a time')),
      h('p', { class: 'quiet' }, 'If two overlap, one with dates goes first, and then the higher one. For a range past midnight, set To earlier than From.'),
      h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Cancel'), h('button', { class: 'primary', onclick: () => close(rules) }, 'Save schedule')),
    ];
  });
}
