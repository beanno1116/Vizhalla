// Puts item values on slides: "{price}" becomes "8.99". Players do it themselves, and the editor to show what it will look like.
// The server checks a deck before it's deployed, in ItemFiller.cs and ItemFields.cs. Keep them in step.
import { isActive } from './schedule.js';

export const FIELDS = [['name', 'Name'], ['price', 'Price'], ['salePrice', 'Sale price'], ['size', 'Size'], ['description', 'Description']];
const OTHER_FIELDS = ['code', 'upc', 'id', 'category', 'saleStart', 'saleEnd', 'priceQuantity', 'salePriceQuantity'];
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
  if (key === 'pricequantity' || key === 'salepricequantity') return (key === 'pricequantity' ? item.deal : item.saleDeal)?.quantity.toString();
  const own = Object.keys(item).find(name => !['fields', 'mediaId', 'soldOut', 'deal', 'saleDeal'].includes(name) && keyOf(name) === key);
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
/** True if screens leave this item out for now. */
const isHidden = (item, context) => !!item?.soldOut && !!context.hideSoldOut && !context.sample;
/** Specials that have started and not ended, as { item, offer, kind, own }: what it costs, and what this special asked for. @param kind such as "Dessert", or leave it out for all */
export const specialsNow = (context, kind) => !context.now ? [] : (context.specials ?? []).filter(s => isKind(s, kind) && isActive(s.when, context.now))
  .map(s => ({ item: context.items.find(i => same(i.id, s.itemId)), own: s.price, kind: s.kind })).filter(({ item }) => item && !isHidden(item, context))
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
const isPrice = name => name === 'price' || name === 'saleprice';
const moneyText = (price, currency) => currency + price.toFixed(2);
/** "3 for $5", the way it's on a shelf tag. */
const dealText = ({ quantity, price }, currency) => `${quantity} for ${moneyText(price, currency).replace(/\.00$/, '')}`;
/**
 * Fills in one text. When the item has an offer, "${price}" becomes the regular price crossed out and then the offer,
 * and the result also has `parts`: [{ text }, { was }]. For an item that is 3 for 5.00 it becomes "3 for $5".
 */
function fillText(text, item, offer, { onlySale, asWritten, each }) {
  if (text == null) return { text };
  const parts = [];
  let plain = '', last = 0;
  for (const match of text.matchAll(FIELD)) {
    const [field, name] = match, key = keyOf(name);
    plain += text.slice(last, match.index);
    last = match.index + field.length;
    const regular = key === 'saleprice' ? item.salePrice : item.price;
    const replaced = offer != null && (key === 'saleprice' || key === 'price' && !asWritten);
    // A value that's missing stays visible as {price}, so it gets noticed before deploying.
    if (!isPrice(key) || !replaced && regular == null) { plain += valueOf(item, name) ?? field; continue; }
    const [currency = ''] = CURRENCY.exec(plain) ?? [];
    plain = plain.slice(0, plain.length - currency.length);
    // "${price} each" can only be the price of one.
    const one = each || /^\s*(?:each|ea|apiece)\b/i.test(text.slice(last));
    const show = (price, deal) => {
      if (!deal || one) return moneyText(price, currency);
      // Someone may have typed "3 for" themselves.
      plain = plain.replace(/\d+\s+for\s*$/i, '');
      return dealText(deal, currency);
    };
    const own = () => show(regular, key === 'saleprice' ? item.saleDeal : item.deal);
    if (!replaced) { const text = own(); plain += text; continue; }
    if (key === 'price' && !onlySale && item.price != null && item.price !== offer) {
      const was = own();
      parts.push({ text: plain }, { was });
      plain = '';
    }
    // A special with a price of its own isn't the deal of the sale.
    const shown = show(offer, offer === item.salePrice ? item.saleDeal : undefined);
    plain += shown;
  }
  plain += text.slice(last);
  if (!parts.length) return { text: plain };
  parts.push({ text: plain });
  return { text: parts.map(p => p.was ? `${p.was} ` : p.text).join(''), parts: parts.filter(p => p.was || p.text) };
}

const SOLD_OUT = 'Sold out';
const PRICE = /[$\u20ac\u00a3]?\s?\{(?:sale[ _-]?)?price\}/iu;
const namesIn = text => [...text.matchAll(FIELD)].map(([, name]) => keyOf(name));

/**
 * Fills in the texts of one item. When it's sold out, "Sold out" takes the place of its price, and other prices go: those
 * are null. Without a price to replace, the texts are struck through. `soldOut` says how to draw them, "faded" or "struck".
 */
function fillTexts(texts, item, offer, options) {
  if (!item.soldOut) return texts.map(text => fillText(text, item, offer, options));
  const fill = text => fillText(text, item, null, options).text;
  const at = texts.findIndex(text => namesIn(text).some(isPrice));
  return texts.map((text, i) => {
    const names = namesIn(text);
    if (!names.some(isPrice)) return { text: fill(text), soldOut: at < 0 ? 'struck' : 'faded' };
    if (i !== at) return null;
    let before = '', after = '';
    // "2 for ${price}" is all about the price. In "{name} ${price}" the name has to stay.
    if (names.every(isPrice)) [before] = /^\s*/.exec(text);
    else [before, after] = [text.slice(0, text.search(PRICE)), text.replace(PRICE, '\0').split('\0')[1].replace(new RegExp(PRICE, 'giu'), '')].map(fill);
    if (/\S$/.test(before)) before += ' ';
    return { text: before + SOLD_OUT + after, parts: [{ text: before }, { label: SOLD_OUT }, { text: after }].filter(p => p.text || p.label), soldOut: 'faded' };
  });
}

/** The same for pieces that each have their own look. */
const fillRuns = (runs, item, offer, options) => fillTexts(runs.map(run => run.text), item, offer, options).map((filled, i) => filled && { ...runs[i], ...filled }).filter(Boolean);

/** The items as if everything is in stock, for what lasts longer than running out of something. */
export const inStock = items => items.map(({ soldOut, ...item }) => item);

/**
 * An element as it should look now, with item values instead of links. Null for a special on a day without one,
 * or for its picture if it has none.
 * @param context {
 *   items, specials,
 *   fields: names of all custom fields, to tell a value that's missing from a name that's mistyped,
 *   now: from storeTime, or leave it out for regular prices,
 *   sample: show an example when there is no special now,
 *   hideSoldOut: leave out items that are sold out instead of marking them
 * }
 */
export function fillElement(element, context) {
  const { items, fields = customFields(items), sample } = context;
  const { itemId, itemsFrom, special, specialKind, ...rest } = element;
  if (!itemId && !itemsFrom && !special) return element;

  const linked = itemId && items.find(i => same(i.id, itemId));
  if (isHidden(linked, context)) return null;
  const mark = item => item?.soldOut ? { soldOut: SOLD_OUT } : {};
  if (element.type === 'image') {
    if (!special) return { ...rest, mediaId: linked?.mediaId, ...mark(linked) };
    // With several specials at once, the first that has a picture.
    const pictured = list => list.find(({ item }) => item?.mediaId)?.item;
    const item = pictured(specialsNow(context, specialKind)) ?? (sample ? pictured((context.specials ?? []).filter(s => isKind(s, specialKind)).map(s => ({ item: items.find(i => same(i.id, s.itemId)) }))) : undefined);
    return item || sample ? { ...rest, mediaId: item?.mediaId, ...mark(item) } : null;
  }

  const known = new Set([...OTHER_FIELDS, ...FIELDS.map(([name]) => name), ...fields].map(keyOf));
  const texts = itemsFrom?.cells ?? rest.runs?.map(r => r.text) ?? [rest.text ?? ''];
  const isMissing = (text, item, offer) => namesIn(text).every(name => known.has(name)) && namesIn(text).some(name => valueOf(item, name) == null && !((offer != null || item.soldOut) && isPrice(name)));
  const options = {
    each: rest.style?.deal === 'each',
    // Entries in a list can't have a part that's crossed out.
    onlySale: rest.style?.sale === 'only' || !!rest.style?.list && !rest.runs,
    // "Was {price}, now {salePrice}" already says it.
    asWritten: texts.some(text => namesIn(text).includes('saleprice')),
  };

  if (itemsFrom) {
    const found = items.filter(i => i.category && same(i.category, itemsFrom.category) && !isHidden(i, context)).map(item => ({ item, offer: offerFor(item, context) })).sort((a, b) => byName(a.item, b.item));
    const price = ({ item, offer }) => offer ?? item.price ?? Infinity;
    if (itemsFrom.sort === 'price') found.sort((a, b) => price(a) - price(b));
    return { ...rest, rows: found.map(({ item, offer }) => fillTexts(itemsFrom.cells, item, offer, options).map((filled, i) => {
      if (!filled || isMissing(itemsFrom.cells[i], item, offer)) return '';
      return filled.parts || filled.soldOut ? filled : filled.text;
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
    const runs = shown.flatMap(({ item, offer, kind }, n) => fillRuns((rest.runs ?? [{ text: text ?? '' }])
      // {special} is its kind.
      .map(run => ({ ...run, text: run.text.replace(FIELD, (field, name) => keyOf(name) === 'special' ? kind ?? 'Special' : field) }))
      .filter(run => !isMissing(run.text, item, offer)), item, offer, options)
      .map((run, i) => ({ ...run, ...(n > 0 && i === 0 ? { newLine: true, gap: true } : {}), ...(pictured && shown.length > 1 && i === 0 ? { mediaId: item.mediaId } : {}) })));
    return { ...look, runs };
  }

  const item = linked;
  if (!item) return element;
  if (pictured) rest.mediaId = item.mediaId;
  const offer = offerFor(item, context);
  if (rest.runs) {
    // A line below, such as the description, is left out when the item has nothing for it.
    rest.runs = fillRuns(rest.runs.filter((run, i) => i === 0 || !run.newLine || !isMissing(run.text, item, offer)), item, offer, options);
    return rest;
  }
  const [filled] = fillTexts([rest.text ?? ''], item, offer, options);
  // An entry in a list is plain text, so it has to say it in words.
  if (rest.style?.list) return { ...rest, text: filled.soldOut === 'struck' ? `${filled.text} (${SOLD_OUT.toLowerCase()})` : filled.text };
  if (!filled.parts && !filled.soldOut) return { ...rest, text: filled.text };
  const { text, ...look } = rest;
  return { ...look, runs: [filled] };
}
