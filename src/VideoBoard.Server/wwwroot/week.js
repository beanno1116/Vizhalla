import { api } from './api.js';
import { h, openDialog } from './dom.js';
import { allItems, loadItems, specials, storeNow, storeZone } from './items.js';
import { inStock } from './fill.js';
import { dayPlan } from './program.js';
import { addDays, describeDate, describeTime, describeWhen } from './schedule.js';

const LOOK_AHEAD_DAYS = 366;

/** What the screen would get if it were deployed now, with everything in stock: this looks ahead for days. */
export async function sourceOf(screen) {
  await loadItems();
  const ids = [...new Set([screen.deckId, ...(screen.schedule ?? []).map(rule => rule.deckId)])];
  const decks = Object.fromEntries(await Promise.all(ids.map(async id => [id, (await api('GET', `decks/${id}`)).data])));
  return { decks, deckId: screen.deckId, schedule: screen.schedule, items: inStock(allItems()), specials: specials() };
}

/** What probably isn't meant: slides and decks that never show, and times with an empty screen. */
export function problemsOf(source) {
  const today = storeNow();
  const seen = new Set(), problems = [], empty = new Map(), doubles = new Map();
  for (let day = 0; day < LOOK_AHEAD_DAYS; day++) {
    const date = addDays(today.date, day);
    for (const { from, to, program, specials: offers } of dayPlan(source, date)) {
      if (day === 0 && to <= today.minutes) continue;
      for (const { item, own } of offers) {
        const other = offers.find(o => o.item === item && o.own !== own);
        if (other) doubles.set(item.name, [own, other.own].map(price => price?.toFixed(2)).sort());
      }
      for (const slide of program.slides) seen.add(`${program.deckId}/${slide.id}`);
      if (day < 7 && !program.slides.length) empty.set(span(from, to), [...empty.get(span(from, to)) ?? [], date]);
    }
  }
  for (const [name, prices] of doubles)
    problems.push(`${name} has two specials at the same time, for ${prices.join(' and ')}. The lowest price shows everywhere.`);
  // Text that isn't linked keeps its price, whatever is on special.
  const offered = allItems().filter(item => item.name.length > 2 && (item.saleStart || item.saleEnd || source.specials.some(s => s.itemId === item.id)));
  for (const deck of Object.values(source.decks)) for (const slide of deck.slides) for (const element of slide.elements) {
    if (element.itemId || element.itemsFrom || element.special) continue;
    const lines = element.rows?.map(row => row.join(' ')) ?? [element.runs?.map(run => run.text).join(' ') ?? element.text ?? ''];
    for (const item of offered) if (lines.some(line => line.toLowerCase().includes(item.name.toLowerCase()) && /\d[.,]\d\d/.test(line)))
      problems.push(`${slide.name || `Slide ${deck.slides.indexOf(slide) + 1}`} of ${deck.name} has the price of ${item.name} typed in, so it won't change with a sale or special. Use Link to an item.`);
  }
  for (const [time, dates] of empty)
    problems.push(`Nothing shows ${time} on ${dates.map(date => describeDate(date, undefined, { weekday: 'short', month: 'short', day: 'numeric' })).join('; ')}.`);
  for (const [id, deck] of Object.entries(source.decks)) {
    const missing = deck.slides.filter(slide => !seen.has(`${id}/${slide.id}`));
    if (missing.length === deck.slides.length && id !== source.deckId) {
      problems.push(`The deck ${deck.name} never shows. It's scheduled for: ${source.schedule.filter(rule => rule.deckId === id).map(rule => describeWhen(rule.when)).join('; ')}.`);
      continue;
    }
    for (const slide of missing) {
      const why = [slide.when && `Its time is: ${describeWhen(slide.when)}.`, slide.needsSpecial && 'It needs a special.'].filter(Boolean).join(' ');
      problems.push(`${slide.name || `Slide ${deck.slides.indexOf(slide) + 1}`} of ${deck.name} never shows. ${why}`.trim());
    }
  }
  // The place for a kind of special stays empty if there is none of that kind.
  for (const deck of Object.values(source.decks)) for (const slide of deck.slides) for (const { special, specialKind } of slide.elements)
    if (special && specialKind && !slide.needsSpecial && !source.specials.some(s => s.kind?.toLowerCase() === specialKind.toLowerCase()))
      problems.push(`${slide.name || `Slide ${deck.slides.indexOf(slide) + 1}`} of ${deck.name} has a place for the ${specialKind} special, but there is no such special.`);
  return problems;
}

const span = (from, to) => from === 0 && to === 24 * 60 ? 'all day' : `${describeTime(from)} to ${describeTime(to % (24 * 60))}`;
const clock = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** A week of one screen, by day. @param preview gets a date and time, such as 2026-12-29T11:00 */
export function showWeek(screen, source, preview) {
  const now = storeNow();
  let first = now.date;
  const ids = Object.keys(source.decks);
  return openDialog(`Week for ${screen.name}`, close => {
    const days = h('div', { class: 'week plan' });
    const title = h('b');
    const at = h('input', { type: 'datetime-local', 'aria-label': 'Date and time to preview', value: `${now.date}T${clock(now.minutes)}`, required: true });
    const show = start => { at.value = start; preview(start); };
    const draw = () => {
      title.textContent = `${describeDate(first)} to ${describeDate(addDays(first, 6))}`;
      days.replaceChildren(...Array.from({ length: 7 }, (_, i) => {
        const date = addDays(first, i), plan = dayPlan(source, date);
        // One block for each deck. Slides that come and go within it are in its description.
        const blocks = [];
        for (const part of plan) {
          const empty = !part.program.slides.length, before = blocks.at(-1);
          if (before && before.deckId === part.program.deckId && before.empty === empty) { before.to = part.to; before.parts.push(part); }
          else blocks.push({ from: part.from, to: part.to, deckId: part.program.deckId, empty, parts: [part] });
        }
        const offers = new Map();
        for (const { from, to, specials: list } of plan) for (const { item, kind } of list) {
          const key = `${kind}/${item.id}`, last = offers.get(key)?.at(-1);
          if (last?.to === from) last.to = to; else offers.set(key, [...offers.get(key) ?? [], { name: kind ? `${kind}: ${item.name}` : item.name, from, to }]);
        }
        const name = describeDate(date, undefined, { weekday: 'long', month: 'short', day: 'numeric' });
        return h('section', { 'aria-label': name }, h('h2', {}, describeDate(date, undefined, { weekday: 'short', month: 'short', day: 'numeric' })),
          h('div', {},
            h('div', { class: 'bar' }, blocks.map(({ from, to, deckId, empty, parts }) => {
              const text = empty ? 'Nothing' : source.decks[deckId].name;
              const node = h('button', {
                class: `block deck-${empty ? 'none' : ids.indexOf(deckId) % 6}`,
                title: [`${text}, ${span(from, to)}`, ...parts.map(part => `${span(part.from, part.to)}: ${part.program.slides.map(slide => slide.name || `Slide ${part.program.all.indexOf(slide) + 1}`).join(', ') || 'no slides'}`)].join('\n'),
                'aria-label': `Preview ${text}, ${span(from, to)}`, onclick: () => show(`${date}T${clock(from)}`),
              }, text);
              node.style.flexGrow = to - from;
              return node;
            })),
            offers.size > 0 && h('small', { class: 'quiet' }, 'Specials: ', [...offers.values()].flat().map(({ name, from, to }) => `${name}, ${span(from, to)}`).join('; '))));
      }));
    };
    const move = by => h('button', { class: 'small', 'aria-label': by < 0 ? 'Earlier week' : 'Later week', onclick: () => { first = addDays(first, by); draw(); } }, by < 0 ? '\u2190' : '\u2192');
    draw();
    const problems = problemsOf(source);
    return [
      h('p', { class: 'quiet' }, `As saved now, in the store's time (${storeZone()}). Deploy to put it on the screen. Click a block to see it play.`),
      h('div', { class: 'row' }, move(-7), move(7), title),
      h('div', { class: 'hours quiet', 'aria-hidden': 'true' }, [0, 6, 12, 18].map(hour => h('span', {}, describeTime(hour * 60)))),
      days,
      problems.length ? h('div', { class: 'import-report' }, h('h2', { class: 'bad' }, 'Please check'), h('ul', {}, problems.map(text => h('li', {}, text)))) : h('p', { class: 'quiet' }, 'Every slide gets its turn within a year, and the screen is never empty this week.'),
      h('form', { class: 'actions', onsubmit: event => { event.preventDefault(); show(at.value); } }, at, h('button', {}, 'Preview at this time'), h('span', { class: 'space' }), h('button', { type: 'button', class: 'primary', onclick: () => close() }, 'Close')),
    ];
  });
}
