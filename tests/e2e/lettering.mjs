// Dresses up a heading: shadow, blended colors, inset and letter by letter, up to a real player.
// Usage: node tests/e2e/lettering.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { check, insertTool, setUp, until } from './harness.mjs';

const { server, shot, startServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(6200);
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
  const setting = name => page.locator('#inspector').getByLabel(name, { exact: true });
  const saved = () => until('saved', async () => await page.locator('#status').textContent() === 'Saved');
  const heading = async () => (await edit('GET', '/api/decks/my-first-board')).slides[0].elements[0];
  const box = page.locator('#frame .element').first();
  const look = () => box.evaluate(node => ({ shadow: node.style.textShadow, filter: node.querySelector('.text > div')?.style.filter ?? '', plain: node.querySelector('.text').children.length === 0 }));

  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await page.getByRole('button', { name: 'Open the editor', exact: true }).click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await until('first deck', async () => await page.locator('#deck-name').inputValue() === 'My first board');
  await insertTool(page, 'Heading');
  await setting('Text').fill('BIG SALE');
  await saved();
  const before = await heading();
  check('a new heading has none of it', (await look()).plain && !before.style.textShadow && !before.style.gradient && !before.style.inset && !before.animation);

  await setting('Shadow').check();
  await setting('Shadow color').fill('#102030');
  await setting('Distance, %').fill('10');
  await setting('Softness, %').fill('4');
  await setting('Shadow angle').fill('90');
  await saved();
  const { textShadow } = (await heading()).style;
  check('a shadow can be set', textShadow.color === '#102030' && textShadow.distance === 10 && textShadow.blur === 4 && textShadow.angle === 90);
  check('it is drawn next to the glow', /224, 38, 217.*16, 32, 48/.test(await box.evaluate(node => getComputedStyle(node).textShadow)));

  await setting('Blend two colors').check();
  await setting('From').fill('#00ff00');
  await setting('To').fill('#0000ff');
  await setting('Blend angle').fill('90');
  await setting('Inset').check();
  await setting('Depth, %').fill('8');
  await saved();
  const { style } = await heading();
  check('colors can blend and letters can be inset', style.gradient.from === '#00ff00' && style.gradient.to === '#0000ff' && style.gradient.angle === 90 && style.inset === 8);
  const both = await look();
  check('they go together with the shadow and the glow', both.shadow === '' && /url\(.*drop-shadow.*drop-shadow/.test(both.filter));
  check('the inset follows the letter size', await box.evaluate(node => Math.abs(node.querySelector('.filter feOffset').getAttribute('dy') / parseFloat(getComputedStyle(node).fontSize) - 0.08) < 0.001));
  await page.screenshot({ path: shot('lettering-editor.png') });

  await setting('Outline only').check();
  check('hollow letters have no fill to change', await setting('Blend two colors').count() === 0 && await setting('Inset').count() === 0 && (await look()).plain);
  await setting('Outline only').uncheck();
  check('the fill comes back after that', await setting('From').inputValue() === '#00ff00');

  await setting('Letter by letter').check();
  await setting('Between, sec').fill('0.4');
  await saved();
  const { animation } = await heading();
  check('letters can come in one by one', animation.enter.letterDelayMs === 400 && animation.enter.type === 'from-bottom');
  check('it still reads the same', (await box.innerText()).trim() === 'BIG SALE' && await box.locator('.letter').count() === 7);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const moving = where => where.locator('.letter').evaluateAll(letters => letters.filter(letter => letter.getAnimations().length).length);
  check('Play shows it', await moving(box) === 7);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await until('letters in place', async () => await moving(box) === 0);
  check('the blend is whole again after playing twice', await box.evaluate(node => !node.querySelector('.blended').style.backgroundSize && ![...node.querySelectorAll('.letter')].some(letter => letter.style.backgroundImage)));

  // How long each letter waits, from left to right.
  const waits = where => where.locator('.letter').evaluateAll(letters => letters.map(letter => letter.getAnimations()[0]?.effect.getTiming().delay).join());
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  check('the first letter comes first', await waits(box) === '0,400,800,1200,1600,2000,2400');
  await setting('Letter order').selectOption('right-to-left');
  check('or the last one does', await waits(box) === '2400,2000,1600,1200,800,400,0');
  await setting('Appears').selectOption('from-left');
  check('the order stays with another entrance', await waits(box) === '2400,2000,1600,1200,800,400,0');
  await saved();
  check('the order is saved', (await heading()).animation.enter.letterOrder === 'right-to-left');

  await edit('PUT', '/api/screens/front', { name: 'Front', deckId: 'my-first-board' });
  await edit('POST', '/api/deploy', {});
  await until('player has it', async () => (await fetch('http://127.0.0.1:6201/local/release')).status === 200);
  const screen = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  screen.on('pageerror', e => errors.push(e.message));
  await screen.goto('http://127.0.0.1:6201/');
  await until('some letters are there and some are not', async () => { const left = await moving(screen); return left > 1 && left < 6; });
  check('the screen starts at the right too', await screen.locator('.letter').evaluateAll(letters => letters[0].getAnimations().length === 1 && letters.at(-1).getAnimations().length === 0));
  await screen.screenshot({ path: shot('lettering-screen-midway.png') });
  await until('all letters are there', async () => await screen.locator('.letter').count() === 7 && await moving(screen) === 0);
  await screen.screenshot({ path: shot('lettering-screen.png') });
  check('all of it reaches the screen', await screen.locator('.blended').count() === 1 && await screen.locator('.filter').count() === 1);

  // Without the effects, it's what it was.
  await page.bringToFront();
  await setting('Shadow').uncheck();
  await setting('Blend two colors').uncheck();
  await setting('Inset').uncheck();
  await setting('Appears').selectOption('');
  await saved();
  const { id: _, ...after } = await heading(), { id: __, ...first } = before;
  check('turning everything off leaves nothing behind', JSON.stringify(after) === JSON.stringify(first) && (await look()).plain);
  if (errors.length) console.error(errors);
  check('no page errors', errors.length === 0);
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: shot('lettering-failed.png') }).catch(() => {});
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
