// Uses the menus above the slide: shapes, lists, paragraphs and GIFs, up to a real player.
// Usage: node tests/e2e/shapes.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { check, insertTool, setUp, until } from './harness.mjs';

const { server, shot, sample, startServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(5500);
let browser;
try {
  startServer();
  startPlayer('front', 1);
  await until('server up', () => fetch(server));
  await edit('POST', '/api/item-import?save=true', new Uint8Array(Buffer.from(sample('items.json'))));
  browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[019]|412/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);
  const button = name => page.getByRole('button', { name, exact: true });
  const setting = name => page.locator('#inspector').getByLabel(name, { exact: true });
  const saved = () => until('saved', async () => await page.locator('#status').textContent() === 'Saved');
  const elements = async slide => (await edit('GET', '/api/decks/my-first-board')).slides[slide].elements;
  const place = async (x, y, w, h) => { for (const [name, value] of [['Left', x], ['Top', y], ['Width', w], ['Height', h]]) if (value !== undefined) await setting(name).fill(String(value)); };

  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await until('first deck', async () => await page.locator('#deck-name').inputValue() === 'My first board');

  const groups = page.locator('#tools > .tool-group > button, #tools > button:not(.panel-toggle)');
  check('the tools are in groups', (await groups.allInnerTexts()).map(t => t.replace(/\W+$/, '').trim()).join() === 'Text,List,Media,Layout,Shapes,QR code');
  await groups.nth(4).click();
  const names = (await page.getByRole('menuitem').allInnerTexts()).map(t => t.trim());
  await page.screenshot({ path: shot('shapes-menu.png') });
  const crowded = await page.getByRole('menuitem').evaluateAll(entries => entries.filter(entry => entry.scrollWidth > entry.clientWidth || entry.getBoundingClientRect().right > entry.parentElement.getBoundingClientRect().right).length);
  check('the shapes menu is wide enough for its names', crowded === 0);
  await page.keyboard.press('Escape');
  check('Esc closes a menu', await page.getByRole('menuitem').count() === 0);
  await groups.nth(0).click();
  await groups.nth(1).click();
  check('only one menu is open at a time', (await page.getByRole('menuitem').allInnerTexts())[0] === 'Unordered list');
  await page.locator('#viewport').click({ position: { x: 5, y: 5 } });
  check('clicking elsewhere closes it', await page.getByRole('menuitem').count() === 0);

  const shapes = names.filter(name => !['Box', 'Line'].includes(name));
  for (const [i, name] of shapes.entries()) {
    await page.keyboard.press('Escape');
    await insertTool(page, name);
    await place(2 + i % 6 * 16.3, 8 + Math.floor(i / 6) * 45, 14, 25);
  }
  await saved();
  check('every shape can be added', (await elements(0)).length === 12 && shapes.length === 12);
  // Each should reach all four sides of its box.
  const loose = await page.locator('#frame .shape-element').evaluateAll(boxes => boxes.filter(box => {
    const outer = box.getBoundingClientRect(), inner = box.querySelector('.shape path, .shape ellipse, .shape rect:not(mask *)').getBoundingClientRect();
    return ['left', 'top', 'right', 'bottom'].some(side => Math.abs(outer[side] - inner[side]) > 4);
  }).length);
  check('shapes fill their boxes', loose === 0);
  await page.screenshot({ path: shot('shapes-all.png') });

  // Adjusting.
  await button('Add slide').click();
  await insertTool(page, 'Star');
  await setting('Points').fill('8');
  await setting('Depth, %').fill('30');
  await setting('Border').fill('#ffffff');
  await setting('Border width').fill('0.8');
  await setting('Turn, degrees').fill('15');
  await setting('Text').fill('SALE');
  await setting('Color').fill('#111111');
  await place(8, 10, 20, 36);
  await saved();
  const [star] = await elements(1);
  check('a star can be adjusted', star.points === 8 && star.depth === 30 && star.style.borderColor === '#ffffff' && star.style.rotate === 15 && star.text === 'SALE');
  check('it is drawn that way', (await page.locator('#frame .shape path').getAttribute('d')).split('L').length === 16);
  await page.keyboard.press('Escape');
  await insertTool(page, 'Price tag');
  await button('Link to an item').click();
  await page.locator('[data-item="00012"]').click();
  await setting('Text').fill('${price}');
  await place(35, 12, 24, 20);
  await until('price in the tag', async () => (await page.locator('#frame .shape-element').nth(1).innerText()).trim() === '$8.99');
  check('a price tag can show the price of an item', true);

  await page.keyboard.press('Escape');
  await insertTool(page, 'Unordered list');
  await setting('Entries, one on each line').fill('Lettuce\nTomato\n\nOnion');
  await place(8, 55);
  await page.keyboard.press('Escape');
  await insertTool(page, 'Ordered list');
  await place(40, 55);
  check('lists have one entry for every line', await page.locator('#frame ul > li').count() === 3 && await page.locator('#frame ol > li').count() === 3);
  await page.keyboard.press('Escape');
  await insertTool(page, 'Paragraph');
  await place(65, 12, 30);
  await page.keyboard.press('Escape');
  await insertTool(page, 'GIF');
  await page.getByLabel('Upload a file').setInputFiles({ name: 'dot.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64') });
  await until('gif placed', async () => await page.locator('#frame img').count() === 1);
  await place(70, 55, 10, 15);
  await saved();
  await page.screenshot({ path: shot('shapes-used.png') });

  // A shadow behind a box.
  await page.keyboard.press('Escape');
  await insertTool(page, 'Box');
  await place(70, 75, 20, 15);
  await saved();
  const box = page.locator('#frame .section-element');
  const shadowOf = where => where.evaluate(node => getComputedStyle(node).boxShadow);
  const plain = (await elements(1)).at(-1);
  check('a new box has no shadow', !plain.style.boxShadow && await shadowOf(box) === 'none');
  await setting('Shadow').check();
  await setting('Shadow color').fill('#102030');
  await setting('Distance').fill('2');
  await setting('Softness').fill('3');
  await setting('Shadow angle').fill('90');
  await saved();
  const { boxShadow } = (await elements(1)).at(-1).style;
  check('a box can have one', boxShadow.color === '#102030' && boxShadow.distance === 2 && boxShadow.blur === 3 && boxShadow.angle === 90);
  // In percent of the screen's shorter side, so it looks the same at any size.
  const isDrawn = async (where, height) => {
    const [, x, y, blur] = /^rgb\(16, 32, 48\) (\S+)px (\S+)px (\S+)px 0px$/.exec(await shadowOf(where))?.map(Number) ?? [];
    return Math.abs(x - height * 0.02) < 0.1 && Math.abs(y) < 0.1 && Math.abs(blur - height * 0.03) < 0.1;
  };
  check('it is drawn that way', await isDrawn(box, await page.locator('#frame > .stage').evaluate(node => node.clientHeight)));
  await page.screenshot({ path: shot('shapes-box-shadow.png') });
  await setting('Shadow').uncheck();
  await saved();
  check('turning it off leaves nothing behind', JSON.stringify((await elements(1)).at(-1)) === JSON.stringify(plain));
  await page.getByRole('button', { name: 'Undo' }).click();
  await until('shadow is back', async () => await isDrawn(box, await page.locator('#frame > .stage').evaluate(node => node.clientHeight)));
  // It comes in from outside the screen, and its shadow should not show before that.
  await setting('Appears').selectOption('from-left');
  const starts = await box.evaluate(node => { const [animation] = node.getAnimations(); animation.pause(); animation.currentTime = 0; return node.getBoundingClientRect().right - node.closest('.stage').getBoundingClientRect().left; });
  check('its shadow waits outside the screen too', starts < -10);
  await setting('Appears').selectOption('');
  await saved();

  await edit('PUT', '/api/screens/front', { name: 'Front', deckId: 'my-first-board' });
  await edit('POST', '/api/deploy', {});
  const screen = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  screen.on('pageerror', e => errors.push(e.message));
  await until('player has it', async () => (await fetch('http://127.0.0.1:5501/local/release')).status === 200);
  await screen.goto('http://127.0.0.1:5501/');
  await until('second slide', async () => await screen.locator('[data-slide-id=slide-2]').count() === 1 && await screen.locator('.slide').count() === 1);
  await screen.screenshot({ path: shot('shapes-screen.png') });
  check('all of it reaches the screen', await screen.locator('.shape path').count() === 2 && await screen.locator('li').count() === 6 && (await screen.locator('.shape-element').nth(1).innerText()).trim() === '$8.99');
  check('so does the shadow of the box', await isDrawn(screen.locator('.section-element'), 1080));
  if (errors.length) console.error(errors);
  check('no page errors', errors.length === 0);
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: shot('shapes-failed.png') }).catch(() => {});
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
