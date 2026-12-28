// Puts item values on slides: "{price}" becomes "8.99". Players do it themselves, and the editor to show what it will look like.
// The server checks a deck before it's deployed, in ItemFiller.cs and ItemFields.cs. Keep them in step.
import { isActive } from './schedule.js';

export const FIELDS = [['name', 'Name'], ['price', 'Price'], ['salePrice', 'Sale price'], ['size', 'Size'], ['description', 'Description']];
const OTHER_FIELDS = ['code', 'upc', 'id', 'category', 'saleStart', 'saleEnd'];
export const FIELD = /\{(\p{L}[\p{L}\p{N} _-]{0,39})\}/gu;
/** Upper and lower case, spaces, hyphens and underscores make no difference in a field's name. */
export const keyOf = field => field.replace(/[ _-]/g, '').toLowerCase();
export const same = (a, b) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export const byName = (a, b) => compare(a.name.toUpperCase(), b.name.toUpperCase()) || compare(a.id.toUpperCase(), b.id.toUpperCase());

/** The names of the store's own fields, such as "Calories". */
export const customFields = items => [...new Map(items.flatMap(i => Object.keys(i.fields ?? {})).map(name => [keyOf(name), name]).reverse()).values()].sort((a, b) => a.localeCompare(b));

export function valueOf(item, field) {
  const key = keyOf(field);
  if (key === 'code' || key === 'upc') return item.id;
  const own = Object.keys(item).find(name => name !== 'fields' && name !== 'mediaId' && keyOf(name) === key);
  const value = own ? item[own] : Object.entries(item.fields ?? {}).find(([name]) => keyOf(name) === key)?.[1];
  return typeof value === 'number' ? value.toFixed(2) : value;
}

/** What an item costs at the moment if that's not its regular price, or null. A special goes before a sale. */
function offerFor(item, { specials = [], now }) {
  if (!now) return null;
  // An item has one price at a time. With two specials at once that's the lowest, wherever it's shown.
  const prices = specials.filter(s => same(s.itemId, item.id) && isActive(s.when, now)).map(s => s.price ?? item.salePrice).filter(price => price != null);
  if (prices.length) return Math.min(...prices);
  // A sale price without dates is only for specials, and for slides that ask for it.
  const onSale = (item.saleStart || item.saleEnd) && isActive({ startDate: item.saleStart, endDate: item.saleEnd }, now);
  return onSale ? item.salePrice ?? null : null;
}

const isKind = (special, kind) => !kind || same(special.kind, kind);
/** Specials that have started and not ended, as { item, offer, kind, own }: what it costs, and what this special asked for. @param kind such as "Dessert", or leave it out for all */
export const specialsNow = (context, kind) => !context.now ? [] : (context.specials ?? []).filter(s => isKind(s, kind) && isActive(s.when, context.now))
  .map(s => ({ item: context.items.find(i => same(i.id, s.itemId)), own: s.price, kind: s.kind })).filter(({ item }) => item)
  .map(({ item, own, kind }) => ({ item, offer: offerFor(item, context), kind, own: own ?? item.salePrice ?? null }));

/** Something to look at while editing on a day without a special. */
function sampleSpecial({ specials = [], items, now }, kind) {
  for (const s of specials.filter(s => isKind(s, kind))) {
    const item = items.find(i => same(i.id, s.itemId));
    if (item) return { item, offer: now ? s.price ?? item.salePrice ?? null : null, kind: s.kind };
  }
  return { kind, item: { id: '', name: kind ? `${kind} special` : "Today's special", price: 9.99, description: 'Its description' }, offer: now ? 7.99 : null };
}

const CURRENCY = /[$\u20ac\u00a3]\s?$/;
/**
 * Fills in one text. When the item has an offer, "${price}" becomes the regular price crossed out and then the offer,
 * and the result also has `parts`: [{ text }, { was }].
 */
function fillText(text, item, offer, { onlySale, asWritten }) {
  if (text == null) return { text };
  const parts = [];
  let plain = '', last = 0;
  for (const match of text.matchAll(FIELD)) {
    const [field, name] = match, key = keyOf(name);
    plain += text.slice(last, match.index);
    last = match.index + field.length;
    const isPrice = key === 'price' && offer != null && !asWritten;
    const regular = valueOf(item, name);
    if (isPrice && !onlySale && item.price != null && item.price !== offer) {
      const [currency = ''] = CURRENCY.exec(plain) ?? [];
      parts.push({ text: plain.slice(0, plain.length - currency.length) }, { was: currency + regular });
      plain = currency + offer.toFixed(2);
    } else if (isPrice || key === 'saleprice' && offer != null) plain += offer.toFixed(2);
    // A value that's missing stays visible as {price}, so it gets noticed before deploying.
    else plain += regular ?? field;
  }
  plain += text.slice(last);
  if (!parts.length) return { text: plain };
  parts.push({ text: plain });
  return { text: parts.map(p => p.was ? `${p.was} ` : p.text).join(''), parts: parts.filter(p => p.was || p.text) };
}

/**
 * An element as it should look now, with item values instead of links. Null for a special on a day without one,
 * or for its picture if it has none.
 * @param context {
 *   items, specials,
 *   fields: names of all custom fields, to tell a value that's missing from a name that's mistyped,
 *   now: from storeTime, or leave it out for regular prices,
 *   sample: show an example when there is no special now
 * }
 */
export function fillElement(element, context) {
  const { items, fields = customFields(items), sample } = context;
  const { itemId, itemsFrom, special, specialKind, ...rest } = element;
  if (!itemId && !itemsFrom && !special) return element;

  if (element.type === 'image') {
    if (!special) return { ...rest, mediaId: items.find(i => same(i.id, itemId))?.mediaId };
    // With several specials at once, the first that has a picture.
    const pictured = list => list.find(({ item }) => item?.mediaId)?.item.mediaId;
    const mediaId = pictured(specialsNow(context, specialKind)) ?? (sample ? pictured((context.specials ?? []).filter(s => isKind(s, specialKind)).map(s => ({ item: items.find(i => same(i.id, s.itemId)) }))) : undefined);
    return mediaId || sample ? { ...rest, mediaId } : null;
  }

  const known = new Set([...OTHER_FIELDS, ...FIELDS.map(([name]) => name), ...fields].map(keyOf));
  const texts = itemsFrom?.cells ?? rest.runs?.map(r => r.text) ?? [rest.text ?? ''];
  const names = text => [...text.matchAll(FIELD)].map(([, name]) => keyOf(name));
  const isMissing = (text, item, offer) => names(text).every(name => known.has(name)) && names(text).some(name => valueOf(item, name) == null && !(offer != null && ['price', 'saleprice'].includes(name)));
  const options = {
    // Entries in a list can't have a part that's crossed out.
    onlySale: rest.style?.sale === 'only' || !!rest.style?.list && !rest.runs,
    // "Was {price}, now {salePrice}" already says it.
    asWritten: texts.some(text => names(text).includes('saleprice')),
  };

  if (itemsFrom) {
    const found = items.filter(i => i.category && same(i.category, itemsFrom.category)).map(item => ({ item, offer: offerFor(item, context) })).sort((a, b) => byName(a.item, b.item));
    const price = ({ item, offer }) => offer ?? item.price ?? Infinity;
    if (itemsFrom.sort === 'price') found.sort((a, b) => price(a) - price(b));
    return { ...rest, rows: found.map(({ item, offer }) => itemsFrom.cells.map(cell => {
      if (isMissing(cell, item, offer)) return '';
      const filled = fillText(cell, item, offer, options);
      return filled.parts ? filled : filled.text;
    })) };
  }

  const pictured = !!rest.style?.picture;
  if (special) {
    // One line for an item that is on special in two ways.
    const now = specialsNow(context, specialKind).filter(({ item }, i, all) => all.findIndex(other => other.item === item) === i);
    if (!now.length && !sample) return null;
    const { text, ...look } = rest;
    // Several specials go below each other, each with the same pieces.
    const shown = now.length ? now : [sampleSpecial(context, specialKind)];
    // With several, each has its own picture, beside its own lines.
    if (pictured) look.mediaId = shown.length === 1 ? shown[0].item.mediaId : undefined;
    const runs = shown.flatMap(({ item, offer, kind }, n) => (rest.runs ?? [{ text: text ?? '' }])
      // {special} is its kind.
      .map(run => ({ ...run, text: run.text.replace(FIELD, (field, name) => keyOf(name) === 'special' ? kind ?? 'Special' : field) }))
      .filter(run => !isMissing(run.text, item, offer))
      .map((run, i) => ({ ...run, ...fillText(run.text, item, offer, options), ...(n > 0 && i === 0 ? { newLine: true, gap: true } : {}), ...(pictured && shown.length > 1 && i === 0 ? { mediaId: item.mediaId } : {}) })));
    return { ...look, runs };
  }

  const item = items.find(i => same(i.id, itemId));
  if (!item) return element;
  if (pictured) rest.mediaId = item.mediaId;
  const offer = offerFor(item, context);
  if (rest.runs) {
    // A line below, such as the description, is left out when the item has nothing for it.
    rest.runs = rest.runs.filter((run, i) => i === 0 || !run.newLine || !isMissing(run.text, item, offer)).map(run => ({ ...run, ...fillText(run.text, item, offer, options) }));
    return rest;
  }
  const filled = fillText(rest.text, item, offer, options);
  if (!filled.parts) return { ...rest, text: filled.text };
  const { text, ...look } = rest;
  return { ...look, runs: [filled] };
}
