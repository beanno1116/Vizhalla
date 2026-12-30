// Gives items a picture in the editor and watches a real player show it, also for the special of the moment.
// Usage: node tests/e2e/pictures.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fillElement } from '../../src/web/fill.js';
import { storeTime } from '../../src/web/schedule.js';
import { check, insertTool, setUp, until } from './harness.mjs';

// ---- The rules
{
  const items = [{ id: '1', name: 'Soup' }, { id: '2', name: 'Pie', mediaId: 'pie.png' }, { id: '3', name: 'Cake', mediaId: 'cake.png' }];
  const special = (id, itemId, kind) => ({ id, itemId, kind, price: 1, when: { days: ['tue'] } });
  const specials = [special('a', '1', 'Lunch'), special('b', '2', 'Dessert'), special('c', '3', 'Dessert')];
  const now = date => storeTime(Date.parse(`${date}T12:00-05:00`), 'America/New_York');
  const shows = (element, date = '2026-12-22', more) => { const filled = fillElement({ type: 'image', fit: 'cover', ...element }, { items, specials, now: now(date), ...more }); return filled && (filled.mediaId ?? 'nothing'); };
  check('a linked image shows the picture of its item', shows({ itemId: '2' }) === 'pie.png');
  check('with several specials it shows the first that has a picture', shows({ special: true }) === 'pie.png');
  check('it is hidden without a special, or when that has no picture', shows({ special: true }, '2026-12-23') === null && shows({ special: true, specialKind: 'Lunch' }) === null);
  check('the editor shows an example on other days', shows({ special: true, specialKind: 'dessert' }, '2026-12-23', { sample: true }) === 'pie.png' && shows({ special: true, specialKind: 'Lunch' }, '2026-12-23', { sample: true }) === 'nothing');
  check('a picture is not text', fillElement({ type: 'text', itemId: '2', text: '{mediaId}' }, { items }).text === '{mediaId}');
}

// ---- The editor and a player
const { server, work, shot, startServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(6100);
let browser;
try {
  startServer();
  startPlayer('front', 1);
  await until('server up', () => fetch(server));
  const file = (name, color) => {
    const path = join(work, `${name}.png`);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=${color}:s=600x400,format=rgba`, '-vf', "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(hypot((X-300)/300,(Y-200)/200),1),255,0)'", '-frames:v', '1', path]);
    return path;
  };
  const files = { soup: file('soup', '0xe08030'), stew: file('stew', '0x9a3412'), pie: file('pie', '0xfacc15') };
  await edit('PUT', '/api/items/1', { id: '1', name: 'Soup', price: 4 });
  await edit('PUT', '/api/items/2', { id: '2', name: 'Pie', price: 3, salePrice: 2 });

  browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[019]|412/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);
  const button = name => page.getByRole('button', { name, exact: true });
  const dialog = name => page.getByRole('dialog', { name, exact: true });
  const saved = () => until('saved', async () => await page.locator('#status').textContent() === 'Saved');
  const items = async () => Object.fromEntries((await edit('GET', '/api/items')).map(item => [item.name, item.mediaId]));
  const deck = () => edit('GET', '/api/decks/my-first-board');
  const upload = async path => { await dialog('Choose an image').getByLabel('Upload a file').setInputFiles(path); await dialog('Choose an image').waitFor({ state: 'detached' }); };
  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await until('first deck', async () => await page.locator('#deck-name').inputValue() === 'My first board');

  // In the item list
  await button('Items').click();
  await button('Change Pie').click();
  await button('Choose a picture').click();
  await upload(files.pie);
  await page.screenshot({ path: shot('pictures-1-item.png') });
  await button('Save item').click();
  await dialog('Change Pie').waitFor({ state: 'detached' });
  check('an item gets a picture in its window', !!(await items()).Pie && await page.locator('.item-table .thumbnail img').count() === 1);
  await button('Change Pie').click();
  await button('Save item').click();
  await dialog('Change Pie').waitFor({ state: 'detached' });
  check('saving it again keeps the picture', !!(await items()).Pie);
  await page.screenshot({ path: shot('pictures-2-list.png') });
  await button('Close').click();

  // On a slide, for an item that has no picture yet
  await insertTool(page, 'Item picture');
  await page.locator('[data-item="1"]').click();
  await upload(files.soup);
  await until('on the slide', async () => await page.locator('#frame .image-element img').count() === 1);
  const box = (await saved(), (await deck()).slides[0].elements[0]);
  check('choosing an item without a picture asks for one', !!(await items()).Soup && box.itemId === '1' && !box.mediaId);
  check('it has the shape of the picture', Math.abs(box.w * 16 / (box.h * 9) - 1.5) < 0.02);
  await page.screenshot({ path: shot('pictures-3-slide.png') });

  await button('Deploy').click();
  await page.getByLabel('New screen name').fill('Front');
  await button('Add').click();
  await button('Deploy to 1 screen').click();
  await button('Done').click({ timeout: 30000 });
  const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await tv.goto('http://127.0.0.1:6101');
  const onTv = () => tv.locator('.image-element img').evaluateAll(images => images.filter(i => i.naturalWidth).map(i => new URL(i.src).pathname.split('/').pop()));
  await until('picture on the player', async () => (await onTv()).join() === (await items()).Soup);
  check('a player shows it', true);

  // Another picture for the item
  const before = (await items()).Soup;
  await button("Change the item's picture").click();
  await upload(files.stew);
  await until('changed', async () => (await items()).Soup !== before);
  check('the player waits for the button', (await onTv()).join() === before);
  await button('Items').click();
  await button('Update prices on screens').click();
  await until('new picture on the player', async () => (await onTv()).join() === (await items()).Soup);
  check('Update prices on screens sends the new picture', true);
  await button('Close').click();

  // The special of the moment
  await edit('PUT', '/api/specials/s1', { itemId: '2', kind: 'Dessert', when: {} });
  await insertTool(page, "Special's picture");
  await page.locator('[data-kind="Dessert"]').click();
  await until('special on the slide', async () => await page.locator('#frame .image-element img').count() === 2);
  await saved();
  await edit('POST', '/api/deploy', {});
  await until('both on the player', async () => (await onTv()).join() === [(await items()).Soup, (await items()).Pie].join());
  check("a player shows the special's picture", true);
  await page.screenshot({ path: shot('pictures-4-special.png') });
  await tv.screenshot({ path: shot('pictures-5-tv.png') });
  await edit('DELETE', '/api/specials/s1');
  await edit('POST', '/api/item-updates');
  await until('only the item left', async () => (await onTv()).length === 1);
  check('it goes when the special is over', true);

  // Linking and unlinking
  await page.locator('#frame .image-element').first().click();
  await button('Unlink').click();
  await saved();
  const loose = (await deck()).slides[0].elements[0];
  check('unlinking keeps the picture', !loose.itemId && loose.mediaId === (await items()).Soup);
  await button("Link to today's special").click();
  await saved();
  const linked = (await deck()).slides[0].elements[0];
  check('an image can be linked to the special', linked.special === true && !linked.mediaId);

  // Beside the name of a menu item
  await button('Add slide').click();
  await edit('PUT', '/api/items/1', { ...(await edit('GET', '/api/items')).find(i => i.id === '1'), description: 'With bread, butter and a little parsley' });
  await insertTool(page, 'Menu item');
  await button('Link to an item').click();
  await page.locator('[data-item="1"]').click();
  const beside = page.getByLabel('Left of the text', { exact: true });
  await beside.check();
  const middle = async (where, n = 0) => where.locator('.text-element').nth(n).evaluate(e => {
    const box = node => node.getBoundingClientRect(), [picture, words] = e.querySelector('.pictured').children;
    return { off: Math.abs(box(picture).top + box(picture).height / 2 - box(words).top - box(words).height / 2), left: box(picture).right < box(words).left, inside: box(picture).height <= box(e).height + 1, lines: words.children.length };
  });
  const isRight = m => m.off < 1 && m.left && m.inside && m.lines === 2;
  check('a menu item shows its picture at the left, centered on name and description', isRight(await middle(page.locator('#frame'))));
  await insertTool(page, 'Menu item');
  await button('Choose a picture').waitFor({ state: 'detached' });
  await beside.check();
  await button('Choose a picture').click();
  await upload(files.pie);
  await page.locator('#frame .pictured').nth(1).waitFor();
  check('text that is not linked can have one too', isRight(await middle(page.locator('#frame'), 1)));
  await page.getByLabel('Picture size').fill('7');
  await until('smaller', async () => Math.abs(await page.locator('#frame .pictured > img').nth(1).evaluate(i => i.offsetHeight / i.closest('.stage').offsetHeight) - 0.07) < 0.005);
  check('its size can be set', true);
  await page.locator('#frame .text-element').first().click();
  await saved();
  await page.screenshot({ path: shot('pictures-6-menu-item.png') });
  await edit('PUT', '/api/specials/s1', { itemId: '1', kind: 'Lunch', price: 3, when: {} });
  await edit('PUT', '/api/specials/s2', { itemId: '2', kind: 'Dessert', when: {} });
  const deckNow = await deck();
  deckNow.slides = [{ ...deckNow.slides[1], elements: [...deckNow.slides[1].elements, { id: 'both', type: 'text', x: 50, y: 25, w: 45, h: 40, special: true, runs: [{ text: '{name}' }, { text: '  {price}', color: '#ff3b5c' }, { text: '{description}', newLine: true, fontSize: 3 }], style: { fontSize: 6, spread: true, picture: 'left' } }] }];
  await edit('PUT', '/api/decks/my-first-board', deckNow);
  await edit('POST', '/api/deploy', {});
  await until('menu on the player', async () => await tv.locator('.pictured > img').count() === 4);
  check('a player shows it too, and one for each special', isRight(await middle(tv)) && (await tv.locator('[data-element-id="both"] .pictured > img').evaluateAll(all => new Set(all.map(i => i.src)).size)) === 2);
  await tv.waitForTimeout(1000);
  await tv.screenshot({ path: shot('pictures-7-menu-tv.png') });

  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Item pictures work.');
} catch (error) {
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
