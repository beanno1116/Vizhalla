// The page for someone who only looks after items and prices: the same lists as in the editor, without the slides.
import { h } from './dom.js';
import { itemList, loadItems } from './items.js';
import { accountButton } from './signin.js';
import { specialList } from './specials.js';

const VIEWS = [['Items', itemList], ['Specials', specialList]];
const page = h('main', { id: 'prices' });
const tabs = VIEWS.map(([name, view]) => h('button', { onclick: () => show(name, view) }, name));

async function show(name, view) {
  for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.textContent === name));
  try {
    await loadItems();
    page.replaceChildren(h('h1', {}, name), ...view());
  } catch (error) {
    page.replaceChildren(h('p', { class: 'bad', role: 'status' }, error.message), h('button', { onclick: () => show(name, view) }, 'Try again'));
  }
}

document.title = 'Video board prices';
document.body.className = 'prices-only';
document.body.replaceChildren(h('header', { id: 'bar' }, tabs, h('span', { class: 'space' }), accountButton()), page);
await show(...VIEWS[0]);
