// The license in the editor and on the screens: the limit, choosing which screens stay, and being blocked. The times that go with it
// are in LicenseTests.cs. An older player is played by its requests, because it gets everything from the board server.
// Usage: node tests/e2e/license.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, license, setUp, until } from './harness.mjs';

const { server, work, shot, licenses, startServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(7100);
const KEY = '00000000-0000-4000-8000-00000000000a';
const state = join(work, 'server', 'license.json');
let browser;
try {
  // A board from before there were licenses.
  let board = startServer('--Board:LicenseKey=');
  await until('server up', () => fetch(server));
  await edit('PUT', '/api/decks/lunch', { name: 'Lunch', slides: [{ id: 's1', elements: [{ id: 'e', type: 'text', x: 10, y: 10, w: 50, h: 20, text: 'SOUP' }] }] });

  browser = await launch();
  const errors = [];
  const watch = page => { page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(8000); return page; };
  const page = watch(await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage());
  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await page.getByRole('button', { name: 'Open the editor' }).click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await until('editor', async () => await page.locator('#deck-name').inputValue() !== '');
  const dialog = page.getByRole('dialog').last();
  const button = name => page.getByRole('button', { name, exact: true });
  // For the pictures: a slide takes a moment to fade in.
  const settled = () => new Promise(done => setTimeout(done, 1000));
  const said = words => dialog.getByText(words).first().waitFor();

  await button('No license').click();
  await said('Without it, the editor and the TVs work until');
  await dialog.getByLabel('License key').fill(KEY);
  await button('Save the key').click();
  await said("The license server doesn't know this license key");
  check('a wrong key is refused', true);
  licenses.known[KEY] = license(2);
  await button('Save the key').click();
  await said('The license is valid');
  await page.screenshot({ path: shot('license-1-valid.png') });
  await button('Close').click();
  await until('the button goes', async () => !await button('No license').isVisible());
  check('a good key is used right away', true);

  await button('Deploy').click();
  for (const name of ['Front', 'Deli']) {
    await dialog.getByLabel('New screen name').fill(name);
    await button('Add').click();
    await dialog.locator(`[data-screen="${name.toLowerCase()}"]`).waitFor();
  }
  await said('All screens of your license are in use (2)');
  await dialog.getByLabel('New screen name').fill('Bakery');
  await button('Add').click();
  await said('Turn off or remove another screen first');
  check('no more screens than the license has', (await edit('GET', '/api/screens')).length === 2);

  startPlayer('front', 1);
  startPlayer('deli', 2);
  const front = watch(await browser.newPage()), deli = watch(await browser.newPage());
  await until('players', async () => { await front.goto('http://127.0.0.1:7101'); await deli.goto('http://127.0.0.1:7102'); return true; });
  const shows = (tv, words) => until(`${words} on the TV`, async () => (await tv.locator('#stage').innerText()).includes(words));
  await button('Deploy to 2 screens').click();
  await shows(front, 'SOUP');
  await shows(deli, 'SOUP');
  await until('deployed', () => button('Done').isVisible());
  await button('Turn off Deli').click();
  await shows(deli, 'This screen is turned off');
  await dialog.locator('.state', { hasText: 'Turned off' }).waitFor();
  await page.screenshot({ path: shot('license-2-deploy.png') });
  await settled();
  await deli.screenshot({ path: shot('license-3-tv-off.png') });
  await button('Turn on Deli').click();
  await shows(deli, 'SOUP');
  check('a screen can be turned off and on', true);

  // The store goes from 2 screens to 1.
  licenses.known[KEY] = license(1);
  await button('License').click();
  await button('Check now').click();
  await shows(front, 'Too many screens for the license');
  await shows(deli, 'Too many screens for the license');
  await page.reload();
  await dialog.getByText('0 of 1', { exact: false }).or(dialog.getByText('2 of 1 chosen')).first().waitFor();
  check('saving waits for a choice that fits', await button('Save').isDisabled());
  await page.screenshot({ path: shot('license-4-choose.png') });
  await settled();
  await front.screenshot({ path: shot('license-5-tv-choose.png') });
  await dialog.getByLabel('Deli').selectOption('remove');
  await button('Save').click();
  await shows(front, 'SOUP');
  await shows(deli, 'This screen was removed');
  check('the chosen one plays again, and the removed one stops', true);

  // What a player of any version gets is an ordinary release with one slide of text.
  const old = await (await fetch(`${server}/api/screens/deli/release`, { headers: { 'If-None-Match': '"before"' } })).json();
  check('a player without an update stops too', old.id === 'notice-removed' && old.deck.slides[0].elements.every(e => e.type === 'text') && !old.media.length);

  // Two weeks without the license server, by setting back what the board server remembers.
  const longAgo = days => new Date(Date.now() - days * 864e5).toISOString();
  const remember = async change => {
    await board.stop();
    writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, 'utf8')), ...change }));
    board = startServer('--Board:LicenseKey=');
    await until('server back', () => fetch(server));
  };
  licenses.down = true;
  await remember({ confirmed: longAgo(15), since: longAgo(100) });
  await until('banner', async () => await front.getByText('Video board license not valid').isVisible());
  await shows(front, 'SOUP');
  await settled();
  await front.screenshot({ path: shot('license-6-tv-banner.png') });
  await page.locator('#deck-name').fill('Lunch and dinner');
  await said('The editor is blocked');
  await page.screenshot({ path: shot('license-7-blocked.png') });
  await page.keyboard.press('Escape');
  await said('The editor is blocked');
  licenses.down = false;
  await button('Check now').click();
  await until('the last change is saved', async () => (await edit('GET', '/api/decks/lunch')).name === 'Lunch and dinner');
  await until('no banner', async () => await front.getByText('Video board license not valid').count() === 0);
  check('blocked with a banner without the license server, and nothing is lost', true);

  // Turned off more than a week ago.
  licenses.known[KEY] = license(1, { isActive: false });
  await remember({ refusedSince: longAgo(8), refused: 'This license is turned off, or it has ended.' });
  await shows(front, "The license isn't valid");
  await page.reload();
  await said('the TVs show no slides');
  licenses.known[KEY] = license(1);
  await button('Check now').click();
  await until('editor', async () => await page.locator('#deck-name').inputValue() === 'Lunch and dinner');
  await shows(front, 'SOUP');
  check('a license that was turned off stops the slides, and brings them back', true);

  if (errors.length) throw new Error(errors.join('\n'));
  console.log('The license works in the editor and on the screens.');
} catch (error) {
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
