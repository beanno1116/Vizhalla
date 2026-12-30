// Turns the "sold out" switch in the editor and looks at what real players show.
// Usage: node tests/e2e/sold-out.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { readFileSync } from 'node:fs';
import { check, setUp, until } from './harness.mjs';

const { server, shot, startServer, startPlayer, launch, edit, makeMedia, printLogs, cleanUp } = setUp(6300);
let browser;
try {
  startServer();
  startPlayer('front', 1);
  await until('server up', () => fetch(server));
  const { id: picture } = await edit('POST', '/api/media', readFileSync(makeMedia().image));
  const items = [
    { id: '1', name: 'Smoked ribs', category: 'Grill', price: 12.5, description: 'With slaw', mediaId: picture },
    { id: '2', name: 'Burger', category: 'Grill', price: 8.99 },
    { id: '3', name: 'Lemonade', category: 'Drinks', price: 3 },
  ];
  for (const item of items) await edit('PUT', `/api/items/${item.id}`, item);
  const text = (id, y, more) => ({ id, type: 'text', x: 5, y, w: 40, h: 10, style: { fontSize: 5 }, ...more });
  const menu = (id, y, itemId) => text(id, y, { itemId, runs: [{ text: '{name}' }, { text: '  ${price}', color: '#ffb020' }, { text: '{description}', newLine: true, fontSize: 3 }], style: { fontSize: 5, spread: true } });
  const slides = [
    { id: 'menu', durationSeconds: 600, elements: [
      text('heading', 3, { text: 'From the grill' }), menu('ribs', 15, '1'), menu('burger', 32, '2'),
      text('line', 46, { itemId: '1', text: '{name} ${price} today' }), text('name', 56, { itemId: '1', text: '{name}' }),
      { id: 'table', type: 'table', x: 5, y: 68, w: 40, h: 25, itemsFrom: { category: 'Grill', cells: ['{name}', '${price}'] } },
      { id: 'photo', type: 'image', x: 55, y: 8, w: 38, h: 40, itemId: '1' },
      { id: 'star', type: 'shape', shape: 'star', x: 60, y: 52, w: 24, h: 42, itemId: '1', text: '${price}', style: { backgroundColor: '#b45309', fontSize: 6, align: 'center', verticalAlign: 'middle' } },
    ] },
    { id: 'only-ribs', durationSeconds: 1, elements: [text('h2', 5, { text: 'Try our ribs' }), menu('ribs2', 20, '1')] },
  ];
  await edit('PUT', '/api/decks/my-first-board', { name: 'Menu', slides });
  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'my-first-board' });
  await edit('POST', '/api/deploy', {});

  browser = await launch();
  const errors = [];
  const watch = page => { page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(8000); return page; };
  const screen = watch(await browser.newPage({ viewport: { width: 1920, height: 1080 } }));
  await screen.goto('http://127.0.0.1:6301/');
  const on = async id => (await screen.locator(`[data-element-id="${id}"]`).innerText()).replace(/\s+/g, ' ').trim();
  const has = id => screen.locator(`[data-element-id="${id}"]`).count();
  await until('menu on screen', async () => await on('ribs') === 'Smoked ribs $12.50 With slaw');

  const page = watch(await browser.newPage({ viewport: { width: 1600, height: 950 } }));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await until('deck open', async () => await page.locator('#deck-name').inputValue() === 'Menu');
  await button('Items').click();
  const ribs = page.getByRole('switch', { name: 'Smoked ribs is sold out' });
  await ribs.click();
  await page.getByText('Smoked ribs is sold out. Changed on 1 screen').waitFor();
  await until('sold out on screen', async () => await on('ribs') === 'Smoked ribs Sold out With slaw');
  check('one click marks the item on the screen, without a deploy', true);
  check('a price inside a sentence is replaced and the name stays', await on('line') === 'Smoked ribs Sold out today');
  check('a name without a price is struck through', await screen.locator('[data-element-id=name] .struck').count() === 1);
  check('a table marks only that row', await on('table') === 'Burger $8.99 Smoked ribs Sold out' && await screen.locator('[data-element-id=table] .sold-out').count() === 2);
  check('the picture gets a band', await on('photo') === 'Sold out');
  check('a shape says it too, on one line that fits', await on('star') === 'Sold out' && await screen.locator('[data-element-id=star]').evaluate(box => box.querySelector('.sold-out-label').getBoundingClientRect().width < box.getBoundingClientRect().width * 0.7));
  check('other items keep their price', await on('burger') === 'Burger $8.99');
  await screen.screenshot({ path: shot('sold-out-screen.png') });
  await page.screenshot({ path: shot('sold-out-items.png') });

  await page.getByText('Only sold out (1)').click();
  check('the list can show only what is sold out', await page.locator('.item-table tbody tr').count() === 1);
  await button('Change Smoked ribs').click();
  await page.locator('.item-form').getByLabel('Price', { exact: true }).fill('13.5');
  await button('Save item').click();
  await page.getByText('Showing older values: Front counter').waitFor();
  check('saving the item leaves it sold out', await ribs.isChecked());

  const how = page.getByLabel('On screens, when sold out:');
  await how.selectOption('hide');
  await until('hidden on screen', async () => await has('ribs') === 0);
  check('hiding removes the item everywhere', await has('photo') + await has('star') + await has('line') + await has('name') === 0 && await on('table') === 'Burger $8.99' && await on('burger') === 'Burger $8.99');
  await screen.screenshot({ path: shot('sold-out-hidden.png') });

  await page.getByRole('switch', { name: 'Smoked ribs is sold out' }).click();
  await until('back on screen', async () => await on('ribs') === 'Smoked ribs $12.50 With slaw');
  check('it comes back with the price the screen had, because a new price waits for its button', await on('star') === '$12.50');
  await button('Close').click();

  // Slides that are only about the item.
  await edit('PUT', '/api/decks/my-first-board', { name: 'Menu', slides: [{ ...slides[0], durationSeconds: 1 }, slides[1]] });
  await edit('POST', '/api/deploy', {});
  await until('slide about ribs', async () => await has('h2') === 1);
  await edit('PUT', '/api/items/1/sold-out', { soldOut: true });
  await until('slide about ribs gone', async () => await has('h2') === 0);
  let seen = 0;
  for (let i = 0; i < 25; i++) { seen += await has('h2'); await screen.waitForTimeout(150); }
  check('a slide with only that item is skipped while it is hidden', seen === 0);
  await edit('PUT', '/api/decks/my-first-board', { name: 'Menu', slides: [slides[1]] });
  await edit('POST', '/api/deploy', {});
  await until('heading alone', async () => await has('h2') === 1);
  check('but the screen is never empty because of it', await has('ribs2') === 0);

  // Specials, two at once.
  for (const id of ['1', '2']) await edit('PUT', `/api/specials/s${id}`, { itemId: id, price: 5, when: {} });
  await edit('PUT', '/api/sold-out', { show: 'mark' });
  await edit('PUT', '/api/decks/my-first-board', { name: 'Menu', slides: [
    { id: 'specials', durationSeconds: 600, needsSpecial: true, elements: [text('today', 5, { special: true, runs: [{ text: '{name}' }, { text: ' ${price}' }] })] },
    { id: 'rest', durationSeconds: 600, elements: [text('other', 5, { text: 'Welcome' })] },
  ] });
  await edit('POST', '/api/deploy', {});
  await until('specials on screen', async () => await on('today') === 'Smoked ribs Sold out Burger $8.99$5.00');
  check('of two specials, only the one that is sold out is marked', await screen.locator('[data-element-id=today] .run.sold-out').count() === 2 && await screen.locator('[data-element-id=today] .text.sold-out').count() === 0);
  await screen.screenshot({ path: shot('sold-out-specials.png') });
  await edit('PUT', '/api/sold-out', { show: 'hide' });
  await until('one special left', async () => await on('today') === 'Burger $8.99$5.00');
  check('hiding leaves the other special', true);
  await edit('PUT', '/api/items/2/sold-out', { soldOut: true });
  await until('no specials', async () => await has('other') === 1 && await has('today') === 0);
  check('without any special left its slide is skipped', true);
  if (errors.length) console.error(errors);
  check('no page errors', errors.length === 0);
} catch (error) {
  for (const [i, page] of (browser?.contexts().flatMap(c => c.pages()) ?? []).entries()) await page.screenshot({ path: shot(`sold-out-failed-${i}.png`) }).catch(() => {});
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
