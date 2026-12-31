// Imports price files from a folder: matches the columns of another system, holds a strange price for an OK, and shows a file that failed.
// What happens to all kinds of files is in FolderImportTests.cs.
// Usage: node tests/e2e/folder-import.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, setUp, until } from './harness.mjs';

const { server, work, shot, startServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(6900);
let browser;
try {
  const folder = join(work, 'prices');
  mkdirSync(folder);
  // Written elsewhere first, so the board never sees half a file.
  const drop = (name, text) => { writeFileSync(join(work, name), text); renameSync(join(work, name), join(folder, name)); };
  startServer('--Board:ImportSeconds=1');
  startPlayer('front', 1);
  await until('server up', () => fetch(server));
  await edit('PUT', '/api/items/00012', { name: 'Cheeseburger', price: 8.99 });
  await edit('PUT', '/api/items/00013', { name: 'Hot dog', price: 4.5 });
  await edit('PUT', '/api/decks/menu', { name: 'Menu', slides: [{ id: 's1', elements: [{ id: 'e1', type: 'text', x: 5, y: 5, w: 80, h: 20, itemId: '00012', text: '{name} {price}' }] }] });
  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'menu' });
  await edit('POST', '/api/deploy', {});
  const playing = async () => (await (await fetch('http://127.0.0.1:6901/local/release')).json()).deck.slides[0].elements[0].text;
  await until('first price on the screen', async () => await playing() === 'Cheeseburger 8.99');

  browser = await launch();
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[0149]/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);
  const button = name => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog').last();
  const openEditor = async () => { await page.goto(server); await until('editor', async () => await page.locator('#deck-name').inputValue() !== ''); };
  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await button('Not now').click();
  await until('editor', async () => await page.locator('#deck-name').inputValue() !== '');

  const openFolder = async () => { await button('Import a file').click(); await button('From a folder\u2026').click(); await page.getByRole('heading', { name: 'Last files' }).waitFor(); };
  await button('Items').click();
  await openFolder();
  check('it starts turned off, with the check on', !await dialog.getByLabel('Import the files in this folder').isChecked() && await dialog.getByLabel('Percent').inputValue() === '50');
  await button('Set up the columns').click();
  const sample = 'F01,F29,F30,Cal,F1000\n0000000000012,Cheeseburger,9.4900,740,PAL\n0000000000014,Lemonade,2.99,180,PAL\n';
  await dialog.getByLabel('Sample file').setInputFiles({ name: 'export.csv', mimeType: 'text/csv', buffer: Buffer.from(sample) });
  await dialog.getByLabel('What F30 is').waitFor();
  check('usual names are filled in already', await dialog.getByLabel('What F01 is').inputValue() === 'code' && await dialog.getByLabel('What F30 is').inputValue() === 'price' && await dialog.getByLabel('What F1000 is').inputValue() === '');
  await dialog.getByLabel('What F1000 is').selectOption('Price');
  await button('Use these columns').click();
  await dialog.getByText('Price is chosen for more than one column.').waitFor();
  await dialog.getByLabel('What F1000 is').selectOption('Leave out');
  await dialog.getByLabel('What Cal is').selectOption('A new field\u2026');
  await page.getByLabel('Name, such as Calories').fill('Calories');
  await button('Add').click();
  await until('the new field', async () => await dialog.getByLabel('What Cal is').inputValue() === 'Calories');
  check('a column can become a field of your own', true);
  await page.screenshot({ path: shot('folder-1-columns.png') });
  await button('Use these columns').click();
  await dialog.getByText('Price is F30').waitFor();
  await dialog.getByLabel('Import the files in this folder').check();
  await button('Save').click();
  await dialog.getByText('Enter the folder where the files come.').waitFor();
  await dialog.getByLabel('Folder', { exact: true }).fill(folder);
  drop('export.csv', sample);
  await button('Save').click();
  await page.getByText('There is already 1 price file in this folder: export.csv.').waitFor();
  await button('Import them too').click();
  await dialog.getByText('Saved. Files in this folder').waitFor();
  await until('the new price on the screen', async () => await playing() === 'Cheeseburger 9.49');
  check('a file goes from the folder to the screen', !existsSync(join(folder, 'export.csv')) && readdirSync(join(folder, 'Done')).length === 1);
  await button('Close').last().click();
  await button('Close').last().click();

  drop('export.csv', 'F01,F29,F30,Cal,F1000\n12,Cheeseburger,94.90,740,PAL\n13,Hot dog,4.75,520,PAL\n');
  await until('the file waits', async () => (await edit('GET', '/api/folder-import')).waiting.length === 1);
  check('a misplaced decimal does not reach the screen', await playing() === 'Cheeseburger 9.49');
  await openEditor();
  await button('Prices to check').click();
  await page.getByText('waits for your OK: 1 thing to check.').waitFor();
  await page.screenshot({ path: shot('folder-2-waiting.png') });
  await button('Look at it').click();
  await dialog.getByText('1 price that may be wrong').waitFor();
  check('it shows the price that may be wrong, and the rest', await dialog.locator('tbody tr').innerText().then(t => /Cheeseburger 00012\s+Price\s+9.49\s+94.90/.test(t)) && await dialog.getByText('Hot dog: Price 4.50 \u2192 4.75').isVisible());
  await page.screenshot({ path: shot('folder-3-check.png') });
  await edit('PUT', '/api/items/00012', { name: 'Cheeseburger', price: 9.59 });
  await button('Import it anyway').click();
  await dialog.getByText('Look at the prices again.').waitFor();
  await until('the current price', async () => (await dialog.locator('tbody tr').innerText()).includes('9.59'));
  check('nobody approves something else than they saw', true);
  await button("Don't import it").click();
  await page.getByText('waits for your OK').waitFor({ state: 'detached' });
  check('after no, the prices stay', (await edit('GET', '/api/items')).find(i => i.id === '00012').price === 9.59);

  drop('export.csv', 'F01,F29,F30,Cal\n12,Cheeseburger,19.90,740\n');
  await until('it waits', async () => (await edit('GET', '/api/folder-import')).waiting.length === 1);
  await openEditor();
  await button('Prices to check').click();
  await button('Look at it').click();
  await button('Import it anyway').click();
  await until('approved price on the screen', async () => await playing() === 'Cheeseburger 19.90');
  check('after yes, it goes to the screen', true);

  drop('monday.csv', 'F01,F29,F30,Cal\n12,Cheeseburger,call us,740\n');
  await until('it fails', async () => (await edit('GET', '/api/folder-import')).failed.length === 1);
  await openEditor();
  await button('Import failed').click();
  await button('See why').click();
  await dialog.getByText("'call us' isn't a price").waitFor();
  await page.screenshot({ path: shot('folder-4-failed.png') });
  await button('Close').last().click();
  await button('OK, got it').click();
  await page.getByText('Not imported: monday.csv').waitFor({ state: 'detached' });
  await button('Close').last().click();
  await button('Items').waitFor();
  check('a file that failed is shown until someone has seen it', true);

  // What LOC SMS exports: no names above the columns, NULL for what isn't there, and prices for more than one.
  await button('Items').click();
  await openFolder();
  await button('Set up the columns').click();
  await dialog.getByLabel('Sample file').setInputFiles({ name: 'loc.csv', mimeType: 'text/csv', buffer: Buffer.from('0000000000012,6 OZ,CHEESEBURGER,8.99,1,NULL,NULL\r\n0000000000013,5 OZ,HOT DOG,5.00,3,NULL,NULL\r\n0000000000014,12 OZ,LEMONADE,2.99,1,5.00,2\r\n') });
  await dialog.getByLabel('What Column 1 is').waitFor();
  const chosen = await dialog.locator('select').evaluateAll(all => all.map(s => s.value).join());
  check('a file without names above the columns is recognized', !await dialog.getByLabel('The first line has the names').isChecked() && chosen === 'code,size,name,price,price quantity,sale price,sale price quantity');
  await page.screenshot({ path: shot('folder-5-loc.png') });
  await button('Use these columns').click();
  await dialog.getByText('Sale prices count now.').waitFor();
  await button('Save').click();
  await dialog.getByText('Saved. Files in this folder').waitFor();
  drop('loc.csv', '0000000000012,6 OZ,CHEESEBURGER,18.99,1,30.00,2\r\n');
  const screen = await (await browser.newContext()).newPage();
  await screen.goto('http://127.0.0.1:6901');
  await until('the sale on the screen', async () => /18\.99[\s\S]*2 for 30/.test(await screen.locator('body').innerText()));
  check('a sale without dates shows on the screen, as the deal that it is', true);
  await screen.context().close();
  await edit('PUT', '/api/folder-import', { settings: { on: true, folder, columns: { match: [['F01', 'code'], ['F29', 'name'], ['F30', 'price'], ['Cal', 'Calories']].map(([column, field]) => ({ column, field })) } } });
  await button('Close').last().click();
  await button('Close').last().click();

  await edit('POST', '/api/people', { name: 'Olive', role: 'owner', password: 'pumpernickel' });
  await edit('POST', '/api/people', { name: 'Pat', role: 'prices', password: 'pumpernickel' });
  drop('export.csv', 'F01,F29,F30,Cal\n12,Cheeseburger,1.99,740\n');
  await until('it waits', async () => (await edit('GET', '/api/folder-import')).waiting.length === 1);
  const pat = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  pat.setDefaultTimeout(8000);
  await pat.goto(server);
  await pat.getByLabel('Name').fill('Pat');
  await pat.getByLabel('Password').fill('pumpernickel');
  await pat.getByRole('button', { name: 'Sign in' }).click();
  await pat.getByRole('button', { name: 'Look at it' }).click();
  await pat.getByRole('button', { name: "Don't import it" }).click();
  await pat.getByText('waits for your OK').waitFor({ state: 'detached' });
  await pat.getByRole('button', { name: 'Import a file' }).click();
  await pat.getByRole('button', { name: 'From a folder\u2026' }).click();
  await pat.getByText('Someone said no').first().waitFor();
  check('someone who only does prices can decide, but not change the folder', await pat.getByRole('button', { name: 'Save', exact: true }).count() === 0);

  check('no errors in the editor', errors.length === 0 || (console.error(errors), false));
  console.log(`Screenshots are in ${shot('')}`);
} catch (error) {
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
