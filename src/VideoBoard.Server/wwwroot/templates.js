import { ApiError, mediaUrl } from './api.js';
import { h, openDialog } from './dom.js';
import { renderSlide } from './renderer.js';

/**
 * Decks to start from. Each one is an ordinary deck in template-{id}.json, so a new one can be made in the editor. See "Starter templates" in README.md.
 * They can't use pictures, videos or uploaded fonts, because a new store doesn't have those.
 */
const TEMPLATES = [
  ['menu', 'Menu', 'Burgers, sides, drinks and a combo'],
  ['deli', 'Deli', 'Meats and cheeses by the pound, sandwiches and party trays'],
  ['sale', 'Sale', 'A big opener, three deals side by side and one large deal'],
  ['announcements', 'Announcements', 'Store hours, a closed day and a slide to find new staff'],
];

async function load(id) {
  const response = await fetch(`/template-${id}.json`).catch(() => null);
  if (!response?.ok) throw new ApiError(response?.status ?? 0, response ? `The server answered ${response.status}.` : "Can't reach the board server.");
  return response.json();
}

/** Not in use yet, by adding a number if it has to. */
function freeName(name, taken) {
  let free = name;
  for (let n = 2; taken.includes(free); n++) free = `${name} ${n}`;
  return free;
}

const picture = slide => {
  const stage = h('div', { class: 'stage', 'aria-hidden': 'true' }, renderSlide(slide, mediaUrl));
  stage.style.aspectRatio = '16/9';
  return stage;
};

/**
 * Asks for a name and what to start with. Resolves with the new deck, or null.
 * @param blank makes an empty deck  @param taken the names of the other decks
 */
export async function chooseNewDeck({ title = 'New deck', message, name = '', blank, taken }) {
  const templates = await Promise.all(TEMPLATES.map(async ([id, label, about]) => ({ id, label, about, deck: await load(id) })));
  const choices = [{ id: 'blank', label: 'Blank', about: 'One empty slide, to make your own', deck: blank('') }, ...templates];
  return openDialog(title, close => {
    let chosen = choices[0];
    const input = h('input', { value: name, required: true, autofocus: true });
    // The template's own name will do, until someone types another.
    let suggested = name;
    const about = h('p', { role: 'status' });
    const slides = h('div', { class: 'template-slides' });
    const show = choice => {
      chosen = choice;
      if (input.value === suggested) input.value = suggested = choice === choices[0] ? name : freeName(choice.label, taken);
      about.textContent = choice === choices[0] ? `${choice.about}.` : `${choice.about}. What's on it is an example, so change the items, prices, dates and links before you deploy.`;
      slides.replaceChildren(...choice.deck.slides.map(slide => h('div', {}, picture(slide), h('span', { class: 'quiet' }, slide.name ?? 'Slide 1'))));
    };
    show(chosen);
    return h('form', { class: 'new-deck', onsubmit: event => {
      event.preventDefault();
      if (input.value.trim()) close({ ...chosen.deck, name: input.value.trim() });
    } },
      h('p', {}, message ?? 'A deck is a set of slides that plays in a loop.'),
      h('label', { class: 'field wide' }, h('span', {}, 'Name'), input),
      h('h2', {}, 'Start with'),
      h('div', { class: 'templates', role: 'radiogroup', 'aria-label': 'Start with' }, choices.map(choice => h('label', { class: 'template' },
        h('input', { type: 'radio', name: 'template', checked: choice === chosen, 'aria-label': choice.label, onchange: () => show(choice) }),
        picture(choice.deck.slides[0]),
        h('span', {}, choice.label)))),
      about,
      slides,
      h('p', { class: 'quiet' }, 'The templates are made for wide screens (16:9).'),
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'primary' }, 'Create')));
  });
}
