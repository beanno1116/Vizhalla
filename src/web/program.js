// What a screen shows at a given moment. The players run on it, and the editor uses it to look ahead.
//
// A "source" is what a release holds: { decks, deckId, schedule, items, itemFields, specials, soldOut }.
import { fillElement, specialsNow } from './fill.js';
import { deckAt, isActive, momentOn } from './schedule.js';

/** The deck and those of its slides whose time it is. @param now from storeTime or momentOn */
export function programAt(source, now) {
  // Releases from before there were schedules have one deck, already filled in.
  const { decks = { deck: source.deck }, deckId: usual = 'deck', schedule, items = [], itemFields = [], specials, soldOut } = source;
  const context = { items, fields: itemFields, specials, now, hideSoldOut: soldOut === 'hide' };
  // A slide about desserts isn't helped by a lunch special.
  const hasSpecial = slide => {
    const wanted = slide.elements.filter(e => e.special);
    return wanted.length ? wanted.some(e => specialsNow(context, e.specialKind).length) : specialsNow(context).length > 0;
  };
  // With everything on it sold out and hidden, only a heading would be left.
  const isGone = slide => {
    const links = context.hideSoldOut ? slide.elements.filter(e => e.itemId || e.itemsFrom || e.special) : [];
    return links.some(e => !e.special) && links.every(e => { const filled = fillElement(e, context); return !filled || e.itemsFrom && !filled.rows.length; });
  };
  const program = (deckId, skipGone = true) => ({ deckId, all: decks[deckId].slides, slides: decks[deckId].slides.filter(slide => isActive(slide.when, now) && (!slide.needsSpecial || hasSpecial(slide)) && !(skipGone && isGone(slide))), context });
  const deckId = deckAt(schedule, usual, now);
  // The usual deck is better than an empty screen, and so are headings without items.
  for (const [id, skipGone] of [[deckId, true], [usual, true], [deckId, false]]) {
    const found = program(id, skipGone);
    if (found.slides.length) return found;
  }
  return program(usual, false);
}

/** The next slide in the deck's order, also if the last one isn't among them anymore. */
export function nextSlide(last, { slides, all }) {
  const index = all.findIndex(slide => slide.id === last?.id);
  for (let step = 1; step <= all.length; step++) {
    const next = all[(index + step) % all.length];
    if (slides.includes(next)) return next;
  }
}

/** The slide with the names and prices of that moment. */
export const fillSlide = (slide, context) => ({ ...slide, elements: slide.elements.map(e => fillElement(e, context)).filter(Boolean) });

const minutesOf = time => { const [hours, minutes] = time.split(':'); return hours * 60 + +minutes; };

/** A day in parts: [{ from, to, program, specials }], in minutes since midnight. A new part starts when something changes. */
export function dayPlan(source, date) {
  const whens = [...(source.schedule ?? []).map(rule => rule.when), ...Object.values(source.decks).flatMap(deck => deck.slides.map(slide => slide.when)), ...(source.specials ?? []).map(special => special.when)];
  const times = [...new Set([0, ...whens.flatMap(when => [when?.from, when?.to]).filter(Boolean).map(minutesOf)])].sort((a, b) => a - b);
  const parts = [];
  times.forEach((from, i) => {
    const program = programAt(source, momentOn(date, from));
    const specials = specialsNow(program.context);
    const key = JSON.stringify([program.deckId, program.slides.map(slide => slide.id), specials.map(({ item, offer, kind }) => [item.id, offer, kind])]);
    const to = times[i + 1] ?? 24 * 60;
    if (parts.at(-1)?.key === key) parts.at(-1).to = to;
    else parts.push({ from, to, program, specials, key });
  });
  return parts;
}
