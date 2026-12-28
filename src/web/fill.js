// Puts item values on slides: "{price}" becomes "8.99". Players do it themselves, and the editor to show what it will look like.
// The server does the same to check a deck before it's deployed, in ItemFiller.cs and ItemFields.cs. Keep them in step.

export const FIELDS = [['name', 'Name'], ['price', 'Price'], ['salePrice', 'Sale price'], ['size', 'Size'], ['description', 'Description']];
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
  const own = Object.keys(item).find(name => name !== 'fields' && keyOf(name) === key);
  const value = own ? item[own] : Object.entries(item.fields ?? {}).find(([name]) => keyOf(name) === key)?.[1];
  return typeof value === 'number' ? value.toFixed(2) : value;
}
// A value that's missing stays visible as {price}, so it gets noticed before deploying.
const fillText = (text, item) => text?.replace(FIELD, (field, name) => valueOf(item, name) ?? field);
function isMissing(text, item, isKnown) {
  const names = [...text.matchAll(FIELD)].map(([, name]) => name);
  return names.every(isKnown) && names.some(name => valueOf(item, name) == null);
}

/**
 * An element with item values instead of links.
 * @param fields names of all custom fields, to tell a value that's missing from a name that's mistyped.
 */
export function fillElement(element, items, fields = customFields(items)) {
  const { itemId, itemsFrom, ...rest } = element;
  const known = new Set(['code', 'upc', 'id', 'category', ...FIELDS.map(([name]) => name), ...fields].map(keyOf));
  const missing = (text, item) => isMissing(text, item, name => known.has(keyOf(name)));
  if (itemsFrom) {
    const found = items.filter(i => i.category && same(i.category, itemsFrom.category)).sort(byName);
    if (itemsFrom.sort === 'price') found.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    return { ...rest, rows: found.map(item => itemsFrom.cells.map(cell => missing(cell, item) ? '' : fillText(cell, item))) };
  }
  const item = itemId && items.find(i => same(i.id, itemId));
  if (!item) return element;
  // A line below, such as the description, is left out when the item has nothing for it.
  if (rest.runs) rest.runs = rest.runs.filter((run, i) => i === 0 || !run.newLine || !missing(run.text, item)).map(run => ({ ...run, text: fillText(run.text, item) }));
  else rest.text = fillText(rest.text, item);
  return rest;
}
