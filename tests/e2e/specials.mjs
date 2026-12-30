// Sets sales and daily specials in the editor and watches a real player change its prices on time.
// Usage: node tests/e2e/specials.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { fillElement } from '../../src/web/fill.js';
import { storeTime } from '../../src/web/schedule.js';
import { check, insertTool, setUp, until } from './harness.mjs';

const ZONE = 'America/New_York';
// ---- The rules
{
  const items = [{ id: '1', name: 'Burger', price: 8.99, salePrice: 6.99, saleStart: '2026-12-20', saleEnd: '2026-12-26', category: 'Grill' }, { id: '2', name: 'Fries', price: 3, salePrice: 2, category: 'Grill' }];
  const specials = [{ id: 'a', itemId: '1', price: 5, when: { days: ['tue'] } }];
  const line = (element, date, more) => { const filled = fillElement({ itemId: '1', ...element }, { items, specials, now: date && storeTime(Date.parse(date), ZONE), ...more }); return filled.runs?.map(r => r.text).join('|') ?? filled.text; };
  const sale = '2026-12-23T12:00-05:00', tuesday = '2026-12-22T12:00-05:00', later = '2026-12-30T12:00-05:00';
  check('a sale crosses out the regular price on its dates', line({ text: '{name} ${price}!' }, sale) === 'Burger $8.99 $6.99!' && line({ text: '{name} ${price}!' }, later) === 'Burger $8.99!');
  check('a special goes before a sale', line({ text: '{price}' }, tuesday) === '8.99 5.00');
  check('it can show only the sale price', line({ text: '{price}', style: { sale: 'only' } }, sale) === '6.99');
  check('text that mentions both prices is left as written', line({ text: 'Was {price}, now {salePrice}' }, tuesday) === 'Was 8.99, now 5.00');
  check('a sale price without dates does nothing by itself', line({ itemId: '2', text: '{price}' }, sale) === '3.00');
  const table = fillElement({ itemsFrom: { category: 'Grill', cells: ['{name}', '${price}'], sort: 'price' } }, { items, specials, now: storeTime(Date.parse(sale), ZONE) });
  const kinds = [{ id: 'l', itemId: '1', kind: 'Lunch', price: 5, when: {} }, { id: 'd', itemId: '2', kind: 'Dessert', price: 1, when: {} }];
  const place = (specialKind, text = '{special}: {name}') => fillElement({ special: true, specialKind, text }, { items, specials: kinds, now: storeTime(Date.parse(later), ZONE) })?.runs.map(r => r.text).join('|');
  const twice = [...kinds, { id: 'h', itemId: '1', kind: 'Happy hour', price: 4, when: {} }];
  const priceIn = element => { const filled = fillElement(element, { items, specials: twice, now: storeTime(Date.parse(later), ZONE) }); return filled.runs?.map(r => r.text).join('|') ?? filled.rows.find(r => r[0] === 'Burger')[1].text; };
  check('with two specials at once an item still has one price everywhere', [{ special: true, specialKind: 'Lunch', text: '{price}' }, { special: true, specialKind: 'Happy hour', text: '{price}' }, { itemId: '1', text: '{price}' }, { itemsFrom: { category: 'Grill', cells: ['{name}', '{price}'] } }].every(e => priceIn(e) === '8.99 4.00') && priceIn({ special: true, text: '{name} {price}' }) === 'Burger 8.99 4.00|Fries 3.00 1.00');
  check('one kind of special can be picked out', place('dessert') === 'Dessert: Fries' && place('Lunch') === 'Lunch: Burger' && place() === 'Lunch: Burger|Dessert: Fries' && place('Drink') === undefined);
  check('tables too', table.rows[0].join() === 'Fries,$3.00' && table.rows[1][1].parts.map(p => p.was ?? p.text).join() === '$8.99,$6.99');
}

// ---- The editor and a player
const { server, shot, startServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(5700);
let browser;
try {
  startServer(`--Board:TimeZone=${ZONE}`);
  startPlayer('front', 1);
  startPlayer('patio', 2);
  await until('server up', () => fetch(server));
  for (const item of [{ id: '1', name: 'Cheeseburger', price: 8.99, salePrice: 6.99, description: 'With fries' }, { id: '2', name: 'Fish tacos', price: 10 }, { id: '3', name: 'Soup', price: 4, salePrice: 3 }]) await edit('PUT', `/api/items/${item.id}`, item);

  browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[019]|412/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);
  const button = name => page.getByRole('button', { name, exact: true });
  const setting = name => page.locator('#inspector').getByLabel(name, { exact: true });
  const saved = () => until('saved', async () => await page.locator('#status').textContent() === 'Saved');
  const slideText = async n => (await page.locator('#frame .element').nth(n).innerText()).replace(/\s+/g, ' ').trim();
  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await until('first deck', async () => await page.locator('#deck-name').inputValue() === 'My first board');

  // A menu slide, and a slide for the special.
  await insertTool(page, 'Item + price');
  await button('Link to an item').click();
  await page.locator('[data-item="1"]').click();
  await until('linked', async () => await slideText(0) === 'Cheeseburger 8.99');
  await button('Add slide').click();
  await insertTool(page, "Today's special");
  check('without specials there is an example to design with', /^Today's special .*Its description$/.test(await slideText(0)));

  await button('Set the specials').click();
  await button('Add a special on Tuesday').click();
  const form = page.locator('.item-form');
  await form.getByRole('button', { name: 'Item' }).click();
  await page.locator('.item-list [data-item="1"]').click();
  await form.getByText('Leave the price empty').waitFor();
  await form.getByLabel('From', { exact: true }).fill('11:00');
  await form.getByLabel('To', { exact: true }).fill('14:00');
  await page.screenshot({ path: shot('specials-edit.png') });
  await button('Save special').click();
  const day = name => page.getByRole('region', { name });
  await day('Tuesday').getByText('Cheeseburger').waitFor();
  await button('Add a special on Tuesday').click();
  await form.getByRole('button', { name: 'Item' }).click();
  await page.locator('.item-list [data-item="2"]').click();
  await button('Save special').click();
  check('an item without a sale price needs one for the special', await form.getByLabel('Special price').evaluate(box => box.validity.valueMissing));
  await form.getByLabel('Special price').fill('7.5');
  await button('Save special').click();
  await day('Tuesday').getByText('Fish tacos').waitFor();
  await button('Add a special on a date').click();
  await form.getByRole('button', { name: 'Item' }).click();
  await page.locator('.item-list [data-item="3"]').click();
  await form.getByLabel('First day').fill('2026-12-31');
  await form.getByLabel('Last day').fill('2026-12-31');
  await button('Save special').click();
  await day('On dates').getByText('Soup').waitFor();
  await page.screenshot({ path: shot('specials-week.png') });
  check('specials are listed by day', (await edit('GET', '/api/specials')).specials.length === 3 && await day('Tuesday').locator('.special').count() === 2);
  await button('Close').click();
  await setting('Skip the slide without a special').check();
  await saved();
  await page.screenshot({ path: shot('specials-slide.png') });

  const deck = await edit('GET', '/api/decks/my-first-board');
  for (const slide of deck.slides) Object.assign(slide, { durationSeconds: 2, transition: { type: 'none', durationMs: 0 } });
  await edit('PUT', '/api/decks/my-first-board', deck);
  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'my-first-board' });
  await edit('POST', '/api/deploy', {});

  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  screen.on('pageerror', e => errors.push(e.message));
  let now = '2026-12-29T10:59:50-05:00'; // a Tuesday
  await screen.route('**/local/release*', async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, headers: { ...answer.headers(), 'x-clock-ahead': String(Date.parse(now) - Date.now()) } });
  });
  await screen.goto('http://127.0.0.1:5701/');
  const text = async () => await screen.locator('.slide').count() === 1 ? (await screen.locator('.slide').innerText()).replace(/\s+/g, ' ').trim() : '';
  const shows = words => until(`shows ${words}`, async () => await text() === words, 8000);
  // Fish tacos all day, the burger from 11.
  await shows('Fish tacos 10.007.50');
  await shows('Cheeseburger 8.99');
  now = '2026-12-29T11:00-05:00';
  await shows('Cheeseburger 8.996.99 With fries Fish tacos 10.007.50');
  await screen.screenshot({ path: shot('specials-screen.png') });
  await shows('Cheeseburger 8.996.99');
  await screen.screenshot({ path: shot('specials-menu.png') });
  check('at 11 the special starts, on its own slide and on the menu', true);
  now = '2026-12-29T14:00-05:00';
  await shows('Cheeseburger 8.99');
  check('and at 2 it is over', true);
  now = '2026-12-30T12:00-05:00';
  await shows('Cheeseburger 8.99');
  await new Promise(done => setTimeout(done, 4500));
  check('on a day without a special its slide is skipped', await text() === 'Cheeseburger 8.99');
  now = '2026-12-31T12:00-05:00';
  await shows('Soup 4.003.00');
  check('a special on one date shows on that date', true);

  // A price on the only slide has to change without waiting for another slide.
  await edit('PUT', '/api/decks/single', { name: 'Single', slides: [{ ...deck.slides[0], durationSeconds: 3600 }] });
  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'single' });
  await edit('POST', '/api/deploy', {});
  now = '2026-12-29T10:59-05:00';
  await shows('Cheeseburger 8.99');
  now = '2026-12-29T11:00-05:00';
  await shows('Cheeseburger 8.996.99');
  check('a slide that stays up changes its price on time', true);

  // A sale, from the item window, waits for the button.
  await button('Items').click();
  await button('Change Cheeseburger').click();
  await form.getByLabel('Sale starts').fill('2027-01-04');
  await form.getByLabel('Sale ends').fill('2027-01-10');
  await button('Save item').click();
  await page.getByText('Showing older values: Front counter').waitFor();
  await page.screenshot({ path: shot('specials-items.png') });
  now = '2027-01-06T09:00-05:00';
  await shows('Cheeseburger 8.99');
  await button('Update prices on screens').click();
  await shows('Cheeseburger 8.996.99');
  now = '2027-01-11T00:00-05:00';
  await shows('Cheeseburger 8.99');
  check('a sale starts and ends on its dates, once it is approved', true);
  await button('Delete Cheeseburger').click();
  await button('Delete').last().click();
  await page.getByText(/used in .*the specials/).waitFor();
  check('an item with a special cannot be deleted', true);
  await button('Close').click();

  // The deck was also changed from here, so open it again.
  await page.reload();
  await button('Open Slide 2').click();
  await page.locator('#frame .element').first().click();
  await button('Unlink').click();
  await saved();
  const [plain] = (await edit('GET', '/api/decks/my-first-board')).slides[1].elements;
  check('unlinking a special leaves ordinary text with the regular price', !plain.special && plain.runs.length === 3 && plain.runs[1].text === '  8.99' && !plain.runs[1].parts);
  // Lunch and dessert at the same time, each in its own place.
  await button('Specials').click();
  await day('Tuesday').getByText('Cheeseburger').click();
  await form.getByLabel('Kind').fill('Lunch');
  await button('Save special').click();
  await day('Tuesday').getByText('Lunch', { exact: true }).waitFor();
  await button('Add a special on Tuesday').click();
  await form.getByRole('button', { name: 'Item' }).click();
  await page.locator('.item-list [data-item="3"]').click();
  await form.getByLabel('Kind').fill('Dessert');
  await page.screenshot({ path: shot('specials-kind.png') });
  await button('Save special').click();
  await day('Tuesday').getByText('Dessert', { exact: true }).waitFor();
  await page.screenshot({ path: shot('specials-kinds.png') });
  await button('Close').click();
  await button('Add slide').click();
  await insertTool(page, "Today's special");
  await page.getByText('Which special?').waitFor();
  await page.screenshot({ path: shot('specials-which.png') });
  await page.getByRole('button', { name: /^Dessert special/ }).click();
  await until('dessert placed', async () => /^Soup/.test(await slideText(0)));
  await insertTool(page, "Today's special");
  await page.getByRole('button', { name: /^Lunch special/ }).click();
  await until('lunch placed', async () => /^Cheeseburger/.test(await slideText(1)));
  await setting('Piece 1 text').fill('{special}: {name}');
  await page.screenshot({ path: shot('specials-two.png') });
  check('the kind is chosen when adding it', /^Lunch: Cheeseburger/.test(await slideText(1)));
  await setting('Which').selectOption('Dessert special');
  check('and can be changed later', /^Dessert: Soup/.test(await slideText(1)));
  await setting('Which').selectOption('Lunch special');
  await saved();
  const both = (await edit('GET', '/api/decks/my-first-board')).slides[2];
  await edit('PUT', '/api/decks/single', { name: 'Single', slides: [{ ...both, durationSeconds: 3600 }] });
  await edit('POST', '/api/deploy', {});
  now = '2026-12-29T12:00-05:00';
  await until('both on the screen', async () => await text() === 'Soup 4.003.00 Lunch: Cheeseburger 8.996.99 With fries');
  now = '2026-12-29T15:00-05:00';
  await until('only dessert', async () => await text() === 'Soup 4.003.00');
  check('each place follows its own kind on the screen', true);
  // Every way to show a price, on another screen and in a scheduled deck.
  const at = (id, y, more) => ({ id, type: 'text', x: 5, y, w: 60, h: 12, style: { fontSize: 5 }, ...more });
  await edit('PUT', '/api/items/1', { id: '1', name: 'Cheeseburger', category: 'Grill', price: 8.99, salePrice: 6.99 });
  await edit('PUT', '/api/decks/patio-lunch', { name: 'Patio lunch', slides: [{ id: 's', durationSeconds: 3600, elements: [
    at('line', 2, { itemId: '1', text: '{name} ${price}' }),
    at('pieces', 15, { itemId: '1', runs: [{ text: '{name}' }, { text: ' {price}' }], style: { fontSize: 5, spread: true } }),
    at('list', 28, { itemId: '1', text: '{name}\n{price}', style: { fontSize: 5, list: 'bullet' } }),
    at('tag', 45, { type: 'shape', shape: 'tag', w: 30, itemId: '1', text: '${price}' }),
    at('table', 60, { type: 'table', h: 30, itemsFrom: { category: 'Grill', cells: ['{name}', '{price}'], sort: 'name' } }),
  ] }] });
  await edit('PUT', '/api/decks/empty', { name: 'Usual', slides: [{ id: 's', elements: [] }] });
  await edit('PUT', '/api/screens/patio', { name: 'Patio', deckId: 'empty', schedule: [{ deckId: 'patio-lunch', when: { days: ['tue'] } }] });
  await edit('POST', '/api/deploy', {});
  const patio = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  let patioNow = '2026-12-29T10:00-05:00';
  await patio.route('**/local/release*', async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, headers: { ...answer.headers(), 'x-clock-ahead': String(Date.parse(patioNow) - Date.now()) } });
  });
  await patio.goto('http://127.0.0.1:5702/');
  const prices = () => patio.locator('.element').evaluateAll(all => all.map(e => { const copy = e.cloneNode(true); copy.querySelectorAll('s').forEach(s => s.remove()); return /\d+\.\d\d/.exec(copy.textContent)?.[0]; }).join());
  await until('regular prices', async () => await prices() === '8.99,8.99,8.99,8.99,8.99');
  patioNow = '2026-12-29T11:00-05:00';
  await until('special prices', async () => await prices() === '6.99,6.99,6.99,6.99,6.99');
  await patio.waitForTimeout(700);
  await patio.screenshot({ path: shot('specials-patio.png') });
  check('lines, lists, price tags and tables on another screen all get the special price', true);
  if (errors.length) console.error(errors);
  check('no page errors', errors.length === 0);
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: shot('specials-failed.png') }).catch(() => {});
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
