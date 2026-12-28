// Undoes a deploy on two real players, copies earlier slides to the editor, and brings back a deleted deck.
// Usage: node tests/e2e/earlier.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { check, setUp, until } from './harness.mjs';

const { server, shot, startServer, startPlayer, makeMedia, launch, edit, printLogs, cleanUp } = setUp(6600);
let browser;
try {
  startServer();
  startPlayer('front', 1);
  startPlayer('deli', 2);
  await until('server up', async () => await fetch(server));
  const template = async name => (await fetch(`${server}/template-${name}.json`)).json();
  const menu = await template('menu'), deli = await template('deli'), sale = await template('sale');
  await edit('PUT', '/api/items/77', { id: '77', name: 'House Burger', price: 12.34 });
  const linked = menu.slides[0].elements.find(e => e.runs?.[0].text.trim() === 'Cheeseburger') ?? menu.slides[0].elements.find(e => e.runs);
  Object.assign(linked, { itemId: '77', runs: [{ text: '{name}' }, { text: '  ${price}' }] });
  await edit('PUT', '/api/decks/menu', { ...menu, name: 'Menu' });
  await edit('PUT', '/api/decks/deli', { ...deli, name: 'Deli' });
  await edit('PUT', '/api/decks/sale', { ...sale, name: 'Sale' });
  await edit('PUT', '/api/screens/front', { name: 'Front', deckId: 'menu' });
  await edit('PUT', '/api/screens/deli', { name: 'Deli counter', deckId: 'deli' });
  const playing = async port => (await (await fetch(`http://127.0.0.1:${port}/local/release`)).json());
  const isPlaying = (port, name, slides) => until(`${port} plays ${name}`, async () => { const { deck } = await playing(port); return deck.name === name && (!slides || deck.slides.length === slides); });

  browser = await launch();
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[019]|412/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => localStorage.setItem('board-edit-key', 'e2e'));
  await page.goto(server);
  const button = (name, within = page) => within.getByRole('button', { name, exact: true });
  const deployWindow = page.getByRole('dialog', { name: 'Deploy to screens' });
  const undoWindow = page.getByRole('dialog', { name: 'Undo a deploy' });
  const deckName = () => page.locator('#deck-name').inputValue();
  const saved = () => until('saved', async () => await page.locator('#status').textContent() === 'Saved');
  const openDecks = () => page.getByRole('combobox', { name: 'Deck', exact: true });
  await until('the editor', async () => await deckName() === 'Deli');

  // ---- Nothing to undo yet
  await button('Deploy').click();
  await button('Undo a deploy').click();
  check('before the first deploy it says so', /Nothing has been deployed yet/.test(await undoWindow.textContent()));
  await button('OK').click();
  await edit('POST', '/api/deploy', {});
  await Promise.all([isPlaying(6601, 'Menu', 3), isPlaying(6602, 'Deli', 3)]);
  await button('Undo a deploy').click();
  check('and after it that there is nothing earlier', /nothing to go back to yet/.test(await undoWindow.textContent()));
  await button('OK').click();
  await button('Close').click();

  // ---- A mistake on both screens
  for (const [deck, name] of [['menu', 'Menu'], ['deli', 'Deli']]) {
    await openDecks().selectOption(deck);
    await until(name, async () => await deckName() === name);
    await page.locator('#slides li').first().getByTitle('Delete slide').click();
    await saved();
  }
  await edit('POST', '/api/deploy', {});
  await Promise.all([isPlaying(6601, 'Menu', 2), isPlaying(6602, 'Deli', 2)]);
  await edit('PUT', '/api/items/77', { id: '77', name: 'House Burger', price: 13.57 });
  await button('Deploy').click();
  await button('Undo a deploy').click();
  await undoWindow.getByText('Go back to', { exact: true }).waitFor();
  check('the screens of the last deploy are chosen', await undoWindow.getByRole('checkbox', { checked: true }).count() === 2);
  await page.screenshot({ path: shot('earlier-1-undo.png') });
  await button('Preview the earlier slides for Front').click();
  await page.locator('#preview .slide').getByText('House Burger').waitFor();
  check('a preview has the slides from then with the price of now', /13\.57/.test(await page.locator('#preview .stage').textContent()));
  await page.locator('#preview .view').click();
  await until('back', async () => await page.locator('#preview').count() === 0);
  await button('Go back on 2 screens').click();
  await Promise.all([isPlaying(6601, 'Menu', 3), isPlaying(6602, 'Deli', 3)]);
  check('both players go back', true);
  check('with the price of now', JSON.stringify((await playing(6601)).deck).includes('$13.57'));
  await until('the window says so', async () => (await deployWindow.locator('.state').allTextContents()).every(text => text.startsWith('Up to date')));
  check('and tells which', /Deli counter, Front go back/.test(await deployWindow.getByRole('status').textContent()));
  check('nothing is chosen to deploy again', await deployWindow.getByRole('checkbox', { checked: true }).count() === 0 && await button('Deploy to 0 screens').isDisabled());
  await page.screenshot({ path: shot('earlier-2-done.png') });
  check('the decks in the editor stay as they were', (await edit('GET', '/api/decks/menu')).slides.length === 2);

  // ---- Back in the editor
  await button('Undo a deploy').click();
  await undoWindow.getByLabel('Go back on Deli counter').uncheck();
  check('one screen can go back by itself', await button('Go back on 1 screen').isVisible());
  await button('Go back on 1 screen').click();
  await isPlaying(6601, 'Menu', 2);
  check('going back can be undone', (await playing(6602)).deck.slides.length === 3);
  await button('Undo a deploy').click();
  await button('Copy the earlier slides for Front to the editor').click();
  await until('the copy', async () => /is a new deck in the editor now/.test(await undoWindow.getByRole('status').textContent()));
  await button('Cancel', undoWindow).click();
  await button('Close').click();
  check('earlier slides can be copied to the editor', /^Menu, /.test(await deckName()) && await page.locator('#slides li').count() === 3);

  // ---- A picture that is gone
  const { image } = makeMedia();
  await openDecks().selectOption('sale');
  await until('sale', async () => await deckName() === 'Sale');
  await page.locator('#tools').getByRole('button', { name: 'Media' }).click();
  await page.getByRole('menuitem', { name: 'Image', exact: true }).click();
  await page.getByLabel('Upload a file').setInputFiles(image);
  await until('placed', async () => await page.locator('#frame img').count() > 0);
  await saved();

  // ---- A deleted deck
  await button('Delete').first().click();
  const confirm = page.getByRole('dialog', { name: 'Delete this deck?' });
  check('deleting says how to bring it back', /for 90 days, with Deleted decks/.test(await confirm.textContent()));
  await button('Delete', confirm).click();
  await until('deleted', async () => (await edit('GET', '/api/decks')).every(d => d.id !== 'sale'));
  await page.locator('#tools').getByRole('button', { name: 'Media' }).click();
  await page.getByRole('menuitem', { name: 'Image', exact: true }).click();
  await button('Delete backdrop.png').click();
  const confirmFile = page.getByRole('dialog', { name: 'Delete this file?' });
  check('deleting a picture says which deleted deck needs it', /the deleted deck Sale/.test(await confirmFile.textContent()));
  await button('Cancel', confirmFile).click();
  await button('Cancel').click();
  await button('New').click();
  await page.screenshot({ path: shot('earlier-3-new.png') });
  await button('Deleted decks (1)').click();
  await button('Bring back Sale').waitFor();
  await page.screenshot({ path: shot('earlier-4-deleted.png') });
  await button('Bring back Sale').click();
  await until('it opens', async () => await deckName() === 'Sale');
  check('a deleted deck comes back and opens, with its picture', await page.locator('#frame img').evaluate(img => img.decode().then(() => img.naturalWidth > 0)) && await page.locator('#slides li').count() === 3);
  await button('New').click();
  await button('Create').waitFor();
  check('without deleted decks there is no button for them', await page.getByRole('button', { name: /^Deleted decks/ }).count() === 0);
  await button('Cancel').click();

  // ---- The last deck
  for (const id of ['front', 'deli']) await edit('DELETE', `/api/screens/${id}`);
  for (const { id } of await edit('GET', '/api/decks')) if (id !== 'sale') await edit('DELETE', `/api/decks/${id}`);
  await button('Delete').first().click();
  await button('Delete', confirm).click();
  await page.getByRole('dialog', { name: 'Make your first deck' }).waitFor();
  await page.getByRole('button', { name: /^Deleted decks/ }).click();
  await button('Bring back Sale').click();
  await until('it opens again', async () => await deckName() === 'Sale');
  check('also when it was the last one', (await edit('GET', '/api/decks')).length === 1);

  check(`no errors in the browser ${errors.join('; ')}`, errors.length === 0);
} catch (error) {
  printLogs();
  console.error(error);
  process.exitCode = 1;
} finally {
  await cleanUp(browser);
}
