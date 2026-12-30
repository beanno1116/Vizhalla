// Makes a backup in one store's editor, restores it in another's, and watches a real player there.
// Usage: node tests/e2e/backup.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, setUp, until } from './harness.mjs';

const { server, work, shot, startServer, startOtherServer, startPlayer, launch, makeMedia, edit, printLogs, cleanUp } = setUp(5900);
const other = server.replace('5900', '5901');
let browser;
try {
  startServer();
  startOtherServer(1);
  startPlayer('front', 2, other);
  await until('servers up', async () => await fetch(server) && await fetch(other));

  // ---- The old store
  const media = makeMedia();
  const picture = await edit('POST', '/api/media', new Uint8Array(readFileSync(media.image)));
  const text = (words, more) => ({ id: 's1', ...more, elements: [{ id: 'e1', type: 'text', x: 10, y: 30, w: 80, h: 30, ...words }] });
  await edit('PUT', '/api/items/1', { id: '1', name: 'Soup', price: 4 });
  await edit('PUT', '/api/decks/lunch', { name: 'Lunch', slides: [text({ itemId: '1', text: '{name} {price}' }, { backgroundMediaId: picture.id })] });
  await edit('PUT', '/api/screens/front', { name: 'Front', deckId: 'lunch' });
  await edit('POST', '/api/deploy', {});

  browser = await launch();
  const errors = [];
  async function open(url, key) {
    const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true })).newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => m.type() === 'error' && !/40[019]|412/.test(m.text()) && errors.push(m.text()));
    page.setDefaultTimeout(8000);
    await page.goto(url);
    await page.getByLabel('Edit key').last().fill(key);
    await page.getByRole('button', { name: 'Open the editor' }).click();
    await page.getByRole('button', { name: 'Not now' }).click();
    // A store without decks first asks what to start with.
    if (url === other) await page.getByRole('button', { name: 'Create' }).click();
    await until('editor', async () => await page.locator('#deck-name').inputValue() !== '');
    return page;
  }
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const said = (page, words) => until(words, async () => (await page.getByRole('dialog').getByRole('status').textContent()).includes(words));

  const old = await open(server, 'e2e');
  await button(old, 'Backup').click();
  await until('no backup yet', async () => await old.getByText('No backup has been made yet.').isVisible());
  check('there is nothing to undo at first', !await button(old, 'Undo it').isVisible());
  const [download] = await Promise.all([old.waitForEvent('download'), button(old, 'Download a backup').click()]);
  const file = join(work, download.suggestedFilename());
  await download.saveAs(file);
  await said(old, 'is downloading');
  check('a backup is downloaded as one file', /^video-board-\d{4}-\d\d-\d\d\.zip$/.test(download.suggestedFilename()) && readFileSync(file).length > 1000);
  check('the time of the last backup is shown', await old.getByText('The last backup was made on').isVisible());

  // ---- Every night
  const dialog = old.getByRole('dialog');
  check('nightly backups are on by themselves', await dialog.getByLabel('Make a backup every night').isChecked() && await dialog.getByLabel('Time').inputValue() === '02:00' && await dialog.getByLabel('Keep the last').inputValue() === '7');
  check('it warns that they are on the same disk', await dialog.getByText("on the board server's own disk").isVisible());
  await old.screenshot({ path: shot('backup-0-nightly.png') });
  const nights = join(work, 'usb');
  await dialog.getByLabel('Folder').fill('usb');
  await button(old, 'Save').click();
  await said(old, 'Enter the whole folder');
  await dialog.getByLabel('Folder').fill(nights);
  await dialog.getByLabel('Time').fill('03:30');
  await button(old, 'Save').click();
  await said(old, 'Saved. The board server can use this folder.');
  await button(old, 'Save and make one now').click();
  await said(old, `The backup is in ${nights}.`);
  check('a nightly backup is in the chosen folder', readdirSync(nights).length === 1 && /^video-board-nightly-.+\.zip$/.test(readdirSync(nights)[0]));

  // The drive is gone: a file in its place can't be used as a folder.
  const saved = readFileSync(join(nights, readdirSync(nights)[0]));
  const name = readdirSync(nights)[0];
  rmSync(nights, { recursive: true });
  writeFileSync(nights, '');
  const failed = await fetch(`${server}/api/nightly-backup`, { method: 'POST', headers: { 'X-Edit-Key': 'e2e' } });
  check('a backup that fails says so', failed.status === 400 && (await failed.json()).errors[0].includes(nights));
  await old.reload();
  await button(old, 'Backup failed').click();
  await until('the reason', async () => await dialog.getByText("The board server can't").isVisible());
  await old.screenshot({ path: shot('backup-0-nightly-failed.png') });
  rmSync(nights);
  mkdirSync(nights);
  writeFileSync(join(nights, name), saved);
  await dialog.getByLabel('Keep the last').fill('3');
  await button(old, 'Save and make one now').click();
  await said(old, 'The backup is in');
  await until('the button is back', async () => await old.locator('#bar').getByText('Backup', { exact: true }).count() === 1);
  check('the button in the top row shows the failure, until it works again', true);
  await button(old, 'Look at this one').click();
  await old.getByRole('region', { name: 'Replace everything' }).getByText('Nothing would change.').waitFor();
  check('a nightly backup can be restored from the list', true);

  // ---- The new store
  const page = await open(other, 'other');
  const decks = () => page.getByLabel('Deck', { exact: true }).locator('option').allTextContents();
  await button(page, 'Backup').click();
  const wrong = join(work, 'wrong.zip');
  writeFileSync(wrong, 'hello');
  await page.getByLabel('Backup file').setInputFiles(wrong);
  await said(page, "isn't a backup");
  check('a wrong file is refused with a reason', true);

  await page.getByLabel('Backup file').setInputFiles(file);
  const replace = page.getByRole('region', { name: 'Replace everything' });
  await replace.waitFor();
  const plan = await replace.innerText();
  check('it shows first what would change', plan.includes('1 new deck: Lunch') && plan.includes('1 deck removed: My first board'));
  await page.screenshot({ path: shot('backup-1-check.png') });

  await button(page, 'Add').click();
  await said(page, "What was missing is added");
  await button(page, 'Close').click();
  await until('both decks', async () => (await decks()).join() === 'Lunch,My first board');
  check('adding keeps what was here', true);

  await button(page, 'Backup').click();
  await page.getByLabel('Backup file').setInputFiles(file);
  await replace.getByRole('button').click();
  await page.getByRole('dialog', { name: 'Replace everything here?' }).getByRole('button', { name: 'Replace everything' }).click();
  await said(page, 'The backup is restored.');
  await page.screenshot({ path: shot('backup-2-done.png') });
  await page.keyboard.press('Escape');
  await until('one deck', async () => (await decks()).join() === 'Lunch');
  check('replacing makes it like the old store, also when closed with Esc', true);

  const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await tv.goto('http://127.0.0.1:5902');
  await until('the player shows the restored board', async () => (await tv.locator('body').innerText()).includes('Soup 4.00'));
  check('a player of the new server shows the board, with its picture', (await fetch(`${other}/media/${picture.id}`)).ok);
  await tv.screenshot({ path: shot('backup-3-tv.png') });

  await button(page, 'Backup').click();
  await button(page, 'Undo it').click();
  await button(page, 'Undo the restore').click();
  await said(page, 'Everything is back');
  await button(page, 'Close').click();
  await until('both decks again', async () => (await decks()).join() === 'Lunch,My first board');
  check('a restore can be undone', true);

  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Backup and restore work.');
} catch (error) {
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
