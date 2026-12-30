// Signs in as an owner, an editor, someone for prices only and support, and looks at what each of them gets.
// Which role may use which action of the board server is in PeopleTests.cs.
// Usage: node tests/e2e/people.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { check, setUp, until } from './harness.mjs';

const { server, shot, startServer, launch, edit, printLogs, cleanUp } = setUp(6800);
let browser;
try {
  startServer();
  await until('server up', () => fetch(server));
  await edit('PUT', '/api/decks/lunch', { name: 'Lunch', slides: [{ id: 's1', elements: [{ id: 'e1', type: 'text', x: 5, y: 5, w: 60, h: 20, itemId: '100', runs: [{ text: '{name}' }, { text: ' {price}' }], style: { fontSize: 8 } }] }] });
  await edit('PUT', '/api/items/100', { id: '100', name: 'Soup of the day', category: 'Soups', price: 3.5, salePrice: 2.5 });
  await edit('PUT', '/api/items/200', { id: '200', name: 'Turkey club', category: 'Sandwiches', price: 7.99 });
  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'lunch' });
  await edit('POST', '/api/deploy', {});

  browser = await launch();
  const errors = [];
  /** A browser of someone's own, which remembers nothing yet. */
  async function someone() {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => m.type() === 'error' && !/40[0139]/.test(m.text()) && errors.push(m.text()));
    page.setDefaultTimeout(8000);
    await page.goto(server);
    const dialog = page.getByRole('dialog').last();
    const button = name => page.getByRole('button', { name, exact: true });
    const field = name => dialog.getByLabel(name, { exact: true });
    return {
      context, page, dialog, button, field,
      async signIn(name, password) { await field('Name').fill(name); await field('Password').fill(password); await button('Sign in').click(); },
      editor: () => until('the editor', async () => await page.locator('#deck-name').inputValue() !== ''),
      buttons: () => page.locator('#bar button').allTextContents(),
    };
  }

  // The first owner, with the edit key.
  const olive = await someone();
  await olive.dialog.locator('input').fill('e2e');
  await olive.button('Open the editor').click();
  await olive.button('Not now').click();
  await olive.editor();
  check('without people there is nothing to sign out of', !(await olive.buttons()).includes('Edit key'));
  await olive.page.reload();
  await olive.editor();
  check('the browser remembers the key, and only offers once', await olive.page.getByRole('dialog').count() === 0);
  // Someone else who still has the key in the browser.
  const old = await someone();
  await old.dialog.locator('input').fill('e2e');
  await old.button('Open the editor').click();
  await old.button('Not now').click();
  await old.editor();

  await olive.button('People').click();
  await olive.field('Your name').fill('Olive');
  await olive.field('Password').fill('short');
  await olive.button('Make me the owner').click();
  check('a short password is refused', await olive.field('Password').evaluate(box => !box.validity.valid));
  await olive.field('Password').fill('correct horse');
  await olive.page.screenshot({ path: shot('people-1-first.png') });
  await olive.button('Make me the owner').click();
  await until('the name in the top row', async () => (await olive.buttons()).includes('Olive'));
  await olive.editor();
  check('the first owner is signed in right away', true);
  await old.page.reload();
  await old.field('Name').waitFor();
  check('a browser that remembers the key has to sign in now', await old.page.evaluate(() => localStorage.getItem('board-edit-key')) === null);
  await old.page.screenshot({ path: shot('people-2-sign-in.png') });

  await olive.button('People').click();
  const add = async (name, password, role) => {
    await olive.button('Add someone').click();
    await olive.field('Name').fill(name);
    await olive.field('Password').fill(password);
    await olive.dialog.getByLabel(role).check();
    if (role === 'Prices only') await olive.page.screenshot({ path: shot('people-3-add.png') });
    await olive.button('Add').click();
    await olive.dialog.getByText(`${name} can sign in now`).waitFor();
  };
  await add('Ed', 'staple battery', 'Editor');
  await add('Pat', 'purple monkey', 'Prices only');
  await olive.button('Allow support').click();
  const code = await olive.page.locator('.support-code').textContent();
  await olive.page.screenshot({ path: shot('people-4-code.png') });
  await olive.button('Done').click();
  await olive.dialog.getByText('A code is waiting for support').waitFor();
  await olive.page.screenshot({ path: shot('people-5-list.png') });

  // Support.
  await old.button('Use a support code').click();
  await old.field('Code').fill('ABCD-EFGH');
  await old.button('Sign in').click();
  await old.dialog.getByText("This code doesn't work").waitFor();
  await old.field('Code').fill(code.toLowerCase());
  await old.button('Sign in').click();
  await old.editor();
  check('support gets everything except People', (await old.buttons()).includes('Backup') && (await old.buttons()).includes('Support') && !(await old.buttons()).includes('People'));
  check('nothing of support stays in the browser', await old.page.evaluate(() => localStorage.getItem('board-session')) === null);
  await old.page.reload();
  await old.editor();
  await olive.button('Close').click();
  await olive.button('People').click();
  await olive.dialog.getByText('Support signed in').waitFor();
  await olive.button('End access').click();
  await olive.dialog.getByText('Support has no access anymore').waitFor();
  await old.button('Items').click();
  await old.field('Name').waitFor();
  check('support is out as soon as the owner ends it', true);

  // An editor.
  const ed = await someone();
  await ed.signIn('Ed', 'wrong');
  await ed.dialog.getByText("don't belong together").waitFor();
  await ed.signIn('ed', 'staple battery');
  await ed.editor();
  const his = await ed.buttons();
  check('an editor has no Backup, Alerts or People', his.includes('Items') && his.includes('Deploy') && !['Backup', 'Alerts', 'People'].some(name => his.includes(name)));
  await ed.button('Deploy').click();
  await ed.dialog.getByText('Front counter').first().waitFor();
  check('an editor cannot add or remove screens', await ed.button('Add').count() === 0 && await ed.button('Remove Front counter').count() === 0);
  await ed.button('Deploy to 1 screen').click();
  await ed.button('Done').waitFor({ timeout: 20000 });
  await ed.page.screenshot({ path: shot('people-6-editor.png') });
  await ed.button('Done').click();

  // Prices only.
  const pat = await someone();
  await pat.signIn('Pat', 'purple monkey');
  await pat.button('Change Soup of the day').waitFor();
  check('someone for prices sees items and specials, and no slides', JSON.stringify(await pat.buttons()) === '["Items","Specials","Pat"]' && await pat.page.locator('#viewport').count() === 0);
  await pat.button('Change Soup of the day').click();
  check('and no pictures', await pat.dialog.getByText('Picture').count() === 0);
  await pat.field('Price').fill('4.25');
  await pat.button('Save item').click();
  await pat.page.getByText('Showing older values: Front counter').waitFor();
  await pat.page.screenshot({ path: shot('people-7-prices.png') });
  await pat.button('Update prices on screens').click();
  await pat.page.getByText('Updated 1 screen').waitFor();
  const release = await (await fetch(`${server}/api/screens/front/release`)).json();
  check('the new price is on its way to the screen', release.items[0].price === 4.25);
  await pat.page.getByLabel('Turkey club is sold out').click();
  await pat.page.getByText('Turkey club is sold out.').waitFor();
  await pat.button('Specials').click();
  await pat.button('Add a special on Monday').click();
  await pat.button('Item').click();
  await pat.dialog.getByText('Soup of the day').click();
  await pat.button('Save special').click();
  await pat.page.locator('.special').getByText('Soup of the day').waitFor();
  await pat.page.screenshot({ path: shot('people-8-specials.png') });
  check('specials work without the slides', true);

  // Their own password, on two browsers.
  await pat.button('Pat').click();
  await pat.page.screenshot({ path: shot('people-9-account.png') });
  await pat.button('Change password').click();
  await pat.field('Current password').fill('purple monkey');
  await pat.field('New password').fill('yellow monkey');
  await pat.button('Change it').click();
  await pat.dialog.getByText('Your password is changed.').waitFor();
  await pat.button('Close').click();

  // The owner changes a role while someone is working.
  await olive.button('Change Ed').click();
  await olive.dialog.getByLabel('Prices only').check();
  await olive.button('Save').click();
  await olive.dialog.getByText('Ed is saved.').waitFor();
  await ed.button('Preview').waitFor();
  await ed.button('Deploy').click();
  await ed.button('Change Soup of the day').waitFor();
  check('a new role changes the page that is open', (await ed.buttons()).length === 3);

  await olive.button('Remove Pat').click();
  await olive.button('Remove').last().click();
  await olive.dialog.getByText('Pat is removed.').waitFor();
  await pat.button('Items').click();
  await pat.field('Name').waitFor();
  check('someone who is removed is out right away', true);

  // The way back in when the password is lost.
  await pat.button('Use the edit key').click();
  await pat.field('Edit key').fill('nope');
  await pat.button('Open the editor').click();
  await pat.dialog.getByText("That key didn't work").waitFor();
  await pat.field('Edit key').fill('e2e');
  await pat.button('Open the editor').click();
  await pat.button('People').waitFor();
  check('the edit key still opens everything, for this tab', await pat.page.evaluate(() => localStorage.getItem('board-edit-key')) === null);
  await pat.button('Edit key').click();
  await pat.button('Sign out').click();
  await pat.field('Name').waitFor();
  check('signing out works', true);

  // An unsaved change isn't lost when someone else signs in with the same role.
  await olive.button('Close').click();
  await olive.context.clearCookies();
  await olive.page.evaluate(() => localStorage.removeItem('board-session'));
  await olive.page.locator('#deck-name').fill('Lunch menu');
  await olive.signIn('Olive', 'correct horse');
  await until('the change saved', async () => (await edit('GET', '/api/decks/lunch')).name === 'Lunch menu');
  check('a change made while signed out is saved after signing in', true);

  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Everyone gets what they may use, and nothing else.');
} catch (error) {
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
