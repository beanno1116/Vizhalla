// Adds items in the editor, links slides to them and sends price changes to a real player.
// Usage: node tests/e2e/items.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { check, insertTool, setUp, until } from './harness.mjs';

const { server, shot, sample, startServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(5400);
let browser;
try {
  startServer();
  startPlayer('front', 1);
  await until('server up', () => fetch(server));
  browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[019]|412/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);

  const button = name => page.getByRole('button', { name, exact: true });
  const insert = name => insertTool(page, name);
  const setting = name => page.locator('#inspector').getByLabel(name, { exact: true });
  const saved = () => until('saved', async () => await page.locator('#status').textContent() === 'Saved');
  const slideText = () => page.locator('#frame .element').allInnerTexts();
  const playing = async () => (await (await fetch('http://127.0.0.1:5401/local/release')).json()).deck.slides[0].elements;
  const fillItem = async values => {
    const form = page.locator('.item-form');
    for (const [name, value] of Object.entries(values)) await form.getByLabel(name, { exact: true }).fill(value);
    await button('Save item').click();
  };
  const addItem = async values => { await button('Add an item').last().click(); await fillItem(values); await page.locator('.item-form').waitFor({ state: 'detached' }); };

  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await until('first deck', async () => await page.locator('#deck-name').inputValue() === 'My first board');

  await button('Items').click();
  await addItem({ 'UPC or code': '00012', Name: 'Cheeseburger', Category: 'Grill', Price: '8.99' });
  await addItem({ 'UPC or code': '00013', Name: 'Hot dog', Category: 'Grill', Price: '4.5' });
  await addItem({ 'UPC or code': '00014', Name: 'Lemonade', Category: 'Drinks' });
  await button('Add an item').click();
  await fillItem({ 'UPC or code': '00012', Name: 'Another' });
  await page.getByText('The code 00012 is already used by Cheeseburger.').waitFor();
  await button('Cancel').last().click();
  check('items can be added, and a code is only used once', (await edit('GET', '/api/items')).map(i => i.id).join() === '00012,00013,00014');
  await page.getByLabel('Search items').fill('drinks');
  check('the list can be searched', await page.locator('.item-table tbody tr').count() === 1);
  await page.getByLabel('Search items').fill('');
  await page.screenshot({ path: shot('items-list.png') });
  await button('Close').click();

  await insert('From item list');
  await page.locator('[data-item="00012"]').click();
  await until('item on slide', async () => (await slideText())[0] === 'Cheeseburger  8.99');
  check('an item goes on the slide with its price', true);
  await insert('Item + price');
  await button('Link to an item').click();
  await page.locator('[data-item="00013"]').click();
  await until('line linked', async () => (await slideText())[1] === 'Hot dog  4.50');
  check('an existing line can be linked and keeps its look', await setting('Piece 2 text').inputValue() === '  {price}');
  await page.screenshot({ path: shot('items-linked.png') });

  await insert('Table');
  await setting('Rows').selectOption('All in Grill');
  await setting('Column 2').fill('${price}');
  await setting('Top').fill('45');
  await until('table filled', async () => /Cheeseburger\s+\$8.99\s+Hot dog\s+\$4.50/.test((await slideText())[2]));
  check('a table can show a whole category', true);
  await saved();
  await page.screenshot({ path: shot('items-table.png') });

  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'my-first-board' });
  await edit('POST', '/api/deploy', {});
  const onScreen = async () => (await playing()).map(e => e.runs?.map(r => r.text).join('') ?? e.rows.map(r => r.join(' ')).join());
  await until('player has it', async () => (await onScreen())[0] === 'Cheeseburger  8.99');
  check('the screen shows what the editor shows', (await onScreen()).join(';') === 'Cheeseburger  8.99;Hot dog  4.50;Cheeseburger $8.99,Hot dog $4.50' && !JSON.stringify(await playing()).includes('item'));

  // An unfinished edit, then a price change.
  await insert('Heading');
  await saved();
  await button('Items').click();
  await button('Change Cheeseburger').click();
  await fillItem({ Price: '9.49' });
  await page.getByText('Showing older values: Front counter').waitFor();
  await until('new price in editor', async () => (await slideText())[0] === 'Cheeseburger  9.49');
  check('the slide being edited follows the new price', true);
  await page.waitForTimeout(2500);
  check('screens keep the old price until the button is pressed', (await onScreen())[0] === 'Cheeseburger  8.99');
  await page.screenshot({ path: shot('items-update.png') });
  await button('Update prices on screens').click();
  await until('new price on screen', async () => (await onScreen())[0] === 'Cheeseburger  9.49');
  await page.getByText('Screens are up to date with this list.').waitFor();
  check('the button updates prices without publishing the unfinished edit', (await onScreen()).length === 3 && (await onScreen())[2] === 'Cheeseburger $9.49,Hot dog $4.50');

  await button('Delete Cheeseburger').click();
  await button('Delete').last().click();
  await page.getByText('This item is used in the deck My first board').waitFor();
  check('an item in use cannot be deleted', true);
  await button('Close').click();

  await page.locator('#frame .element').first().click();
  await button('Unlink').click();
  await saved();
  const [first] = (await edit('GET', '/api/decks/my-first-board')).slides[0].elements;
  check('unlinking keeps the text', !first.itemId && first.runs[1].text === '  9.49');
  await page.keyboard.press('Escape');
  await page.locator('#frame .table-element').click();
  await setting('Rows').selectOption('Typed in here');
  await saved();
  check('a category table can be turned into typed rows', (await edit('GET', '/api/decks/my-first-board')).slides[0].elements.find(e => e.type === 'table').rows[0].join() === 'Cheeseburger,$9.49');

  // Fields of their own, and item files.
  await button('Items').click();
  await button('Change Cheeseburger').click();
  await button('Add a field').click();
  await page.getByLabel('Name, such as Calories').fill('Calories');
  await button('Add').last().click();
  await page.locator('.item-form').getByLabel('Calories', { exact: true }).fill('740');
  await page.screenshot({ path: shot('items-field.png') });
  await button('Save item').click();
  await page.getByText('Cheeseburger is saved.').waitFor();
  check('a field can be added to an item', (await edit('GET', '/api/items'))[0].fields.Calories === '740');

  const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  const chooser = page.getByLabel('Item file');
  await button('Import a file').click();
  await chooser.setInputFiles(file('bad.csv', 'code,name,price\n00012,Cheeseburger,cheap'));
  await page.getByText("Line 2: 'cheap' isn't a price.").waitFor();
  check('a file with a mistake cannot be imported', await button('Import').isDisabled());
  await chooser.setInputFiles(file('items.csv', sample('items.csv').replace('00020', '14')));
  await page.getByText('1 new item, 3 changed, 0 the same.').waitFor();
  await page.getByText('14 is new, but you already have 00014 (Lemonade)').waitFor();
  await page.screenshot({ path: shot('items-import.png') });
  check('the preview changes nothing', (await edit('GET', '/api/items')).length === 3);
  await button('Cancel').click();
  await button('Import a file').click();
  await chooser.setInputFiles(file('items.json', sample('items.json')));
  await button('Import').click();
  await page.getByText('Imported: 1 new item, 3 changed.').waitFor();
  check('a file can be imported', (await edit('GET', '/api/items')).find(i => i.id === '00014').fields['Spice level'] === 'Hot');

  const [download] = await Promise.all([page.waitForEvent('download'), button('Download list').click()]);
  await button('Import a file').click();
  await chooser.setInputFiles(await download.path());
  await page.getByText('Your list already matches this file.').waitFor();
  check('the downloaded list can be imported again without changes', true);
  await button('Cancel').click();
  await button('Close').click();

  await page.keyboard.press('Escape');
  await insert('From item list');
  await page.locator('[data-item="00014"]').click();
  await setting('Piece 2 text').fill('  {spice level}, {calories} cal');
  await until('own fields on the slide', async () => (await slideText()).includes('Spicy chicken sandwich  Hot, 680 cal'));
  await saved();
  await edit('POST', '/api/deploy', {});
  await until('own fields on the screen', async () => (await playing()).some(e => e.runs?.[1]?.text === '  Hot, 680 cal'));
  check('own fields can be shown on a slide and reach the screen', true);

  // Names on the left, prices on the right, descriptions below.
  await button('Add slide').click();
  await insert('Item + price');
  const edges = (where = page.locator('#frame')) => where.locator('.text-element').first().evaluate(box => {
    const outer = box.getBoundingClientRect();
    const pieces = [...box.querySelectorAll('.text span')].map(span => { const range = document.createRange(); range.selectNodeContents(span); const r = range.getBoundingClientRect(); return { left: (r.left - outer.left) / outer.width, right: (outer.right - r.right) / outer.width, top: (r.top - outer.top) / outer.height, size: r.height / outer.height }; });
    return { width: outer.width, pieces };
  });
  const near = (a, b) => Math.abs(a - b) < 0.01;
  check('without the option the price follows the name', (await edges()).pieces[1].right > 0.3);
  await setting('Price at right').check();
  const narrow = await edges();
  await setting('Width').fill('70');
  const wide = await edges();
  check('with it, the price stays at the right edge when the item gets wider', [narrow, wide].every(({ pieces }) => near(pieces[0].left, 0) && near(pieces[1].right, 0)) && wide.width > narrow.width * 1.7);
  await page.keyboard.press('Escape');
  await page.locator('#frame .text-element').click();
  await page.keyboard.press('Delete');

  await insert('Menu item');
  const [name, price, description] = (await edges()).pieces;
  check('a menu item has its description below', near(price.right, 0) && near(description.left, 0) && description.top > name.top + name.size * 0.8 && description.size < name.size);
  await setting('Description size').fill('4');
  let sizes = (await edges()).pieces.map(p => p.size);
  check('the description has its own size', near(sizes[0], name.size) && sizes[2] > description.size * 1.3);
  await setting('Size').fill('7');
  const bigger = (await edges()).pieces.map(p => p.size);
  check('changing the size of the name leaves the description alone', bigger[0] > sizes[0] * 1.3 && near(bigger[2], sizes[2]));
  await setting('Size').fill('5');
  await setting('Description size').fill('2.8');

  await button('Link to an item').click();
  await page.locator('[data-item="00012"]').click();
  await until('menu item linked', async () => /Cheeseburger\s+8.99\s+Beef, cheddar, pickles/.test((await slideText())[0]));
  await page.keyboard.press('Control+d');
  await button('Change item').click();
  await page.locator('[data-item="00013"]').click();
  await until('no empty line', async () => /^Hot dog\s+4.50$/.test((await slideText())[1]));
  check('an item without a description has no line for it', true);
  await setting('Piece 2 animation').selectOption('pulse');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Escape');
  await page.locator('#frame .text-element').first().click();
  await page.locator('#frame .text-element').last().click({ modifiers: ['Shift'] });
  await setting('Description size').fill('3.2');
  await saved();
  await page.screenshot({ path: shot('items-menu.png') });
  const menuSlide = (await edit('GET', '/api/decks/my-first-board')).slides[1].elements;
  check('the description size can be set for several items at once', menuSlide.length === 2 && menuSlide.every(e => e.runs[2].fontSize === 3.2 && e.style.spread));
  await page.screenshot({ path: shot('items-menu.png') });

  await edit('PUT', '/api/decks/only-menu', { name: 'Only menu', slides: [{ id: 's', elements: menuSlide }] });
  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'only-menu' });
  await edit('POST', '/api/deploy', {});
  await until('menu on player', async () => (await playing()).length === 2);
  const screen = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  screen.on('pageerror', e => errors.push(e.message));
  await screen.goto('http://127.0.0.1:5401/');
  await screen.locator('.text-element').first().waitFor();
  const shown = (await edges(screen)).pieces;
  await screen.screenshot({ path: shot('items-screen.png') });
  check('the screen lays it out the same way', shown.length === 3 && near(shown[1].right, 0) && near(shown[2].left, 0));
  if (errors.length) console.error(errors);
  check('no page errors', errors.length === 0);
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: shot('items-failed.png') }).catch(() => {});
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
