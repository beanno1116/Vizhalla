import { api, isFont, mediaUrl } from './api.js';
import { useFonts } from './renderer.js';

const PREFIX = 'board-';
/** Uploaded fonts, as decks list them. */
let uploaded = [];

const toFont = item => ({ family: PREFIX + item.id.slice(0, 16), name: (item.name ?? 'Uploaded font').replace(/\.[^.]+$/, ''), mediaId: item.id });

export async function loadFonts() {
  uploaded = (await api('GET', 'media')).data.filter(item => isFont(item.id)).map(toFont);
  useFonts(uploaded, mediaUrl);
}

export const fontStyle = font => `${font.family}, sans-serif`;
export const uploadedFonts = () => uploaded;

/** Makes the deck list exactly the uploaded fonts it uses, so screens download those and no others. */
export function syncFonts(deck) {
  const used = new Set();
  for (const slide of deck.slides) for (const element of slide.elements ?? [])
    for (const style of [element.style, ...element.runs ?? []])
      if (style?.fontFamily?.startsWith(PREFIX)) used.add(style.fontFamily.split(',')[0]);
  const known = new Map([...uploaded, ...deck.fonts ?? []].map(font => [font.family, font]));
  deck.fonts = [...used].filter(family => known.has(family)).map(family => known.get(family));
}
