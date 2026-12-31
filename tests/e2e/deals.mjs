// Prices for more than one, such as 3 for 5.00: in the item list, on slides and on a real player. Also names for category numbers.
// Usage: node tests/e2e/deals.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { check, setUp, until } from './harness.mjs';

const { server, shot, startServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(7000);
let browser;
try {
  startServer();
  startPlayer('front', 1);
  await until('server up', () => fetch(server));
  for (const item of [
    { id: '1', name: 'Glazed doughnut', category: '14', price: 1.89 },
    { id: '2', name: 'Cinnamon roll', category: '14', price: 4.19, saleDeal: { quantity: 3, price: 10 }, saleStart: '2020-01-01' },
    { id: '3', name: 'Rye bread', category: '14', price: 4.99 },
    { id: '4', name: 'Potato salad', category: '27', price: 3.49 },
  ]) await edit('PUT', `/api/items/${item.id}`, item);
  const text = (id, y, itemId, value) => ({ id, type: 'text', x: 5, y, w: 60, h: 10, itemId, text: value, style: { fontSize: 6 } });
  await edit('PUT', '/api/decks/my-first-board', { name: 'Bakery', slides: [{ id: 's1', durationSeconds: 600, elements: [
    text('line', 5, '1', '{name} ${price}'), text('typed', 17, '1', 'Today 3 for ${price}'), text('each', 29, '1', 'Just ${price} each'),
    { id: 'table', type: 'table', x: 5, y: 45, w: 60, h: 45, rows: [['', '']], style: { fontSize: 5 } },
  ] }] });
  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'my-first-board' });

  browser = await launch();
  const errors = [];
  const watch = page => { page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(8000); return page; };
  const page = watch(await browser.newPage({ viewport: { width: 1600, height: 950 } }));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await button('Not now').click();
  await until('deck open', async () => await page.locator('#deck-name').inputValue() === 'Bakery');

  await button('Items').click();
  await button('Change Glazed doughnut').click();
  const form = page.locator('.item-form');
  await form.getByLabel('Price', { exact: true }).fill('5');
  await form.getByLabel('Price is for', { exact: true }).fill('3');
  await page.screenshot({ path: shot('deals-1-item.png') });
  await button('Save item').click();
  await page.getByText('Glazed doughnut is saved.').waitFor();
  const row = id => page.locator(`tr[data-item="${id}"]`);
  check('the list shows the deal', /3 for 5\.00/.test(await row('1').innerText()) && /4\.19[\s\S]*3 for 10\.00/.test(await row('2').innerText()));
  const saved = (await edit('GET', '/api/items')).find(i => i.id === '1');
  check('the price of one is worked out', saved.price === 1.67 && saved.deal.quantity === 3);

  await button('Name 2 categories').click();
  await page.getByLabel('Name of 14').fill('Bakery');
  await page.screenshot({ path: shot('deals-2-names.png') });
  await button('Save names').click();
  await page.getByText('The names are saved.').waitFor();
  check('a number gets a name, and one is left to do', /Bakery \(14\)/.test(await row('1').innerText()) && await button('Name 1 category').isVisible());
  await button('Change Rye bread').click();
  check('the item shows the name of its category', await form.getByLabel('Category').inputValue() === 'Bakery');
  await button('Save item').click();
  await page.getByText('Rye bread is saved.').waitFor();
  check('and keeps the number', (await edit('GET', '/api/items')).find(i => i.id === '3').category === '14');
  await button('Change Potato salad').click();
  await form.getByLabel('Category').fill('bakery');
  await button('Save item').click();
  await page.getByText('Potato salad is saved.').waitFor();
  check('a name that is typed becomes the number', (await edit('GET', '/api/items')).find(i => i.id === '4').category === '14');
  await edit('PUT', '/api/items/4', { name: 'Potato salad', category: '27', price: 3.49 });
  const [download] = await Promise.all([page.waitForEvent('download'), button('Download list').click()]);
  const csv = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
  const back = await (await fetch(`${server}/api/item-import`, { method: 'POST', headers: { 'X-Edit-Key': 'e2e' }, body: csv.replace(/^(4,.*),14,/m, '$1,27,') })).json();
  check('the list that is downloaded can be imported again without changes', csv.includes('5.00,3,') && back.changed.length === 0 && back.problems.length === 0);
  await button('Close').last().click();

  const canvas = id => page.locator(`#canvas [data-element-id="${id}"], .stage [data-element-id="${id}"]`).last();
  await canvas('table').click();
  await page.getByLabel('Rows', { exact: true }).selectOption({ label: 'All in Bakery (14)' });
  await page.getByLabel('Column 2', { exact: true }).fill('${price}');
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot('deals-3-editor.png') });
  await until('deck saved', async () => (await edit('GET', '/api/decks/my-first-board')).slides[0].elements[3].itemsFrom?.cells[1] === '${price}');
  await edit('POST', '/api/deploy', {});
  const screen = watch(await browser.newPage({ viewport: { width: 1920, height: 1080 } }));
  await screen.goto('http://127.0.0.1:7001/');
  const on = async id => (await screen.locator(`[data-element-id="${id}"]`).innerText()).replace(/\s+/g, ' ').trim();
  await until('deal on the screen', async () => await on('line') === 'Glazed doughnut 3 for $5');
  check('the screen shows the deal', true);
  check('a quantity that was typed is not there twice', await on('typed') === 'Today 3 for $5');
  check('"each" is always the price of one', await on('each') === 'Just $1.67 each');
  check('a table shows deals and a sale', await on('table') === 'Cinnamon roll $4.193 for $10 Glazed doughnut 3 for $5 Rye bread $4.99');
  await screen.screenshot({ path: shot('deals-4-screen.png') });

  await canvas('table').click();
  await page.getByLabel('Price for several').selectOption({ label: 'Price of one' });
  await until('choice saved', async () => (await edit('GET', '/api/decks/my-first-board')).slides[0].elements[3].style.deal === 'each');
  await edit('POST', '/api/deploy', {});
  await until('price of one in the table', async () => await on('table') === 'Cinnamon roll $4.19$3.34 Glazed doughnut $1.67 Rye bread $4.99');
  check('each part of a slide can show the price of one instead', await on('line') === 'Glazed doughnut 3 for $5');
  await screen.screenshot({ path: shot('deals-5-each.png') });

  check('no errors in the browser', errors.length === 0 || (console.error(errors), false));
  console.log(`Screenshots are in ${shot('')}`);
} catch (error) {
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
