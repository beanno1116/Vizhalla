// Starts a new store from the templates, links an item in one, and deploys it to a real player.
// Usage: node tests/e2e/templates.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { check, setUp, until } from './harness.mjs';

const { server, shot, startServer, startOtherServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(6500);
let browser;
try {
  startServer();
  startOtherServer(1);
  startPlayer('front', 2);
  await until('servers up', async () => await fetch(server) && await fetch('http://127.0.0.1:6501'));
  browser = await launch();
  const errors = [];
  async function open(url, key) {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => m.type() === 'error' && !/40[019]|412/.test(m.text()) && errors.push(m.text()));
    page.setDefaultTimeout(8000);
    await page.goto(url);
    await page.getByLabel('Edit key').last().fill(key);
    await page.getByRole('button', { name: 'Open the editor' }).click();
    await page.getByRole('button', { name: 'Not now' }).click();
    await page.getByRole('dialog', { name: 'Make your first deck' }).waitFor();
    return page;
  }

  // ---- A new store
  const page = await open(server, 'e2e');
  const button = name => page.getByRole('button', { name, exact: true });
  const template = name => page.getByRole('radio', { name, exact: true });
  const name = page.getByRole('dialog').getByLabel('Name', { exact: true });
  const deckName = () => page.locator('#deck-name').inputValue();
  const saved = () => until('saved', async () => await page.locator('#status').textContent() === 'Saved');
  check('a new store starts with a blank deck, unless they choose a template', await template('Blank').isChecked() && await name.inputValue() === 'My first board');
  await template('Menu').check();
  check('a template brings its name', await name.inputValue() === 'Menu');
  check('all its slides are shown', await page.locator('.template-slides .stage').count() === 3);
  await page.screenshot({ path: shot('templates-1-first.png') });
  await template('Blank').check();
  check('and the blank deck its own', await name.inputValue() === 'My first board');
  await template('Menu').check();
  await button('Create').click();
  await until('the menu', async () => await deckName() === 'Menu');
  check('the new deck has the slides of the template', await page.locator('#slides li').count() === 3);

  // ---- Prices from the item list
  await edit('PUT', '/api/items/77', { id: '77', name: 'House Burger', price: 12.34, description: 'With everything on it' });
  const line = page.locator('#frame .element', { hasText: 'Cheeseburger' });
  await line.click();
  await button('Link to an item').click();
  await page.getByRole('dialog').getByRole('button', { name: /House Burger/ }).click();
  await until('linked', async () => /House Burger\s*\$12\.34With everything on it/.test(await page.locator('#frame .element', { hasText: 'House Burger' }).textContent()));
  await saved();
  check('a line of a template can be linked to an item in one step', (await edit('GET', '/api/decks/menu')).slides[0].elements.some(e => e.itemId === '77'));
  await page.screenshot({ path: shot('templates-2-editor.png') });

  // ---- The other templates
  for (const choice of ['Deli', 'Sale', 'Announcements']) {
    await button('New').click();
    await template(choice).check();
    await page.screenshot({ path: shot(`templates-3-${choice.toLowerCase()}.png`) });
    await button('Create').click();
    await until(choice, async () => await deckName() === choice);
  }
  await button('New').click();
  await template('Sale').check();
  check('a second deck from the same template gets another name', await name.inputValue() === 'Sale 2');
  await name.fill('Summer sale');
  await template('Deli').check();
  check('a name that was typed stays', await name.inputValue() === 'Summer sale');
  await button('Cancel').click();
  check('nothing is made without Create', (await edit('GET', '/api/decks')).length === 4);

  // ---- On a screen
  await edit('PUT', '/api/screens/front', { name: 'Front', deckId: 'menu' });
  await edit('POST', '/api/deploy', {});
  await until('player has it', async () => (await (await fetch('http://127.0.0.1:6502/local/release')).json()).deck.name === 'Menu');
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  screen.on('pageerror', e => errors.push(e.message));
  await screen.goto('http://127.0.0.1:6502/');
  await screen.getByText('House Burger').waitFor();
  await until('everything has come in', () => screen.evaluate(() => document.querySelectorAll('.element').length > 5 && document.getAnimations().every(a => a.playState === 'finished' || a.effect.getTiming().iterations === Infinity && a.currentTime > a.effect.getTiming().delay)));
  await screen.screenshot({ path: shot('templates-4-screen.png') });
  check('a real player shows it', true);

  // ---- An upright TV
  const frameShape = () => page.locator('#frame').boundingBox().then(box => box.width / box.height);
  const upright = async () => Math.abs(await frameShape() - 9 / 16) < 0.01;
  check('a deck is made for wide screens at first', Math.abs(await frameShape() - 16 / 9) < 0.01);
  await button('New').click();
  await template('Deli').check();
  await page.getByLabel('Made for').selectOption('upright');
  check('the choice stays when the shape changes', await template('Deli').isChecked() && await name.inputValue() === 'Deli 2');
  await page.screenshot({ path: shot('templates-5-upright.png') });
  await button('Create').click();
  await until('the upright deli', async () => await deckName() === 'Deli 2' && await upright());
  await page.reload();
  await until('it opens upright again', async () => await deckName() === 'Deli 2' && await upright());
  check('the editor remembers that a deck is upright', true);
  await page.screenshot({ path: shot('templates-6-upright-editor.png') });
  await page.getByLabel('Screen shape').selectOption('4:3');
  await until('squarer', async () => Math.abs(await frameShape() - 4 / 3) < 0.01);
  await button('Undo').click();
  await until('upright after undo', upright);
  await saved();
  check('its shape can be changed and undone', (await edit('GET', '/api/decks/deli-2')).screenShape === '9:16');
  await page.getByRole('combobox', { name: 'Deck', exact: true }).selectOption('menu');
  await until('wide again', async () => Math.abs(await frameShape() - 16 / 9) < 0.01);
  await button('Deploy').click();
  await page.getByRole('dialog').getByRole('combobox').first().selectOption({ label: 'Deli 2 (upright)' });
  check('Deploy says which decks are upright', true);
  await until('chosen', async () => (await edit('GET', '/api/screens'))[0].deckId === 'deli-2');
  await button('Close').click();
  await edit('POST', '/api/deploy', {});
  await until('player has the upright deck', async () => (await (await fetch('http://127.0.0.1:6502/local/release')).json()).deck.name === 'Deli 2');
  await screen.setViewportSize({ width: 1080, height: 1920 });
  await screen.getByText('SLICED FRESH FOR YOU').waitFor();
  await until('the old deck is gone', async () => await screen.locator('.slide').count() === 1);
  await screen.screenshot({ path: shot('templates-7-upright-screen.png') });
  check('an upright screen is filled from edge to edge', await screen.locator('.slide').evaluate(slide => { const box = slide.getBoundingClientRect(); return box.width === 1080 && box.height === 1920; }));

  // Every text must fit its box, on a stage of the size of a TV.
  const decks = [];
  for (const id of ['menu', 'deli', 'sale', 'announcements'].flatMap(id => [id, `${id}-upright`])) decks.push(await (await fetch(`${server}/template-${id}.json`)).json());
  const tooLarge = await page.evaluate(async decks => {
    const { renderSlide, whenReady } = await import('/renderer.js');
    const stage = document.createElement('div');
    stage.className = 'stage';
    Object.assign(stage.style, { position: 'fixed', left: '0', top: '0' });
    document.body.append(stage);
    const found = [];
    for (const deck of decks) for (const slide of deck.slides) {
      const size = ['1920px', '1080px'];
      [stage.style.width, stage.style.height] = deck.screenShape ? size.reverse() : size;
      const root = renderSlide(slide, id => id);
      stage.replaceChildren(root);
      await whenReady(root);
      for (const content of root.querySelectorAll('.text, table')) {
        const box = content.closest('.element');
        // Lines of large letters are higher than the letters, so allow some.
        const room = Math.max(4, parseFloat(getComputedStyle(content).fontSize) * 0.15);
        if (content.offsetHeight > box.clientHeight + room || content.scrollWidth > box.clientWidth + 4) found.push(`${deck.name} ${deck.screenShape ?? ''}, ${slide.name}: ${content.textContent}`);
      }
    }
    stage.remove();
    return found;
  }, decks);
  check(`every text fits ${tooLarge.join('; ')}`, tooLarge.length === 0);

  // ---- A store that closes the window
  const other = await open('http://127.0.0.1:6501', 'other');
  await other.keyboard.press('Escape');
  await until('a blank deck', async () => await other.locator('#deck-name').inputValue() === 'My first board');
  check('closing the window makes a blank deck', await other.locator('#slides li').count() === 1 && await other.locator('#frame .element').count() === 0);

  check(`no errors in the browser ${errors.join('; ')}`, errors.length === 0);
} catch (error) {
  printLogs();
  console.error(error);
  process.exitCode = 1;
} finally {
  await cleanUp(browser);
}
