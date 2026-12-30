// Looks ahead in the editor: the week of a screen, warnings and a preview at any time.
// Usage: node tests/e2e/week.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { check, setUp, until } from './harness.mjs';

const { server, shot, startServer, launch, edit, printLogs, cleanUp } = setUp(5800);
let browser;
try {
  startServer('--Board:TimeZone=America/New_York');
  await until('server up', () => fetch(server));
  const text = words => ({ id: 'e1', type: 'text', x: 5, y: 10, w: 90, h: 20, text: words, style: { fontSize: 10 } });
  const slide = (id, words, more) => ({ id, durationSeconds: 3600, transition: { type: 'none', durationMs: 0 }, elements: [text(words)], ...more });
  await edit('PUT', '/api/items/1', { name: 'Cheeseburger', price: 8.99, salePrice: 6.99 });
  await edit('PUT', '/api/specials/s1', { itemId: '1', when: { days: ['tue'], from: '11:00', to: '14:00' } });
  await edit('PUT', '/api/decks/breakfast', { name: 'Breakfast', slides: [slide('a', 'Pancakes')] });
  await edit('PUT', '/api/decks/closed', { name: 'Closed', slides: [slide('a', 'We are closed')] });
  await edit('PUT', '/api/decks/lunch', { name: 'Lunch', slides: [{ ...slide('a', ''), elements: [{ ...text('{name} {price}'), itemId: '1' }] }] });
  const usual = { name: 'Front counter', deckId: 'lunch' };
  const schedule = [{ deckId: 'breakfast', when: { days: ['mon', 'tue', 'wed', 'thu', 'fri'], from: '06:00', to: '10:30' } }, { deckId: 'closed', when: { startDate: '2027-01-01', endDate: '2027-01-01' } }];
  await edit('PUT', '/api/screens/front', { ...usual, schedule });

  browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[019]|412/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(new Date('2026-12-28T12:00-05:00')); // a Monday
  const button = name => page.getByRole('button', { name, exact: true });
  const open = async () => { await button('Deploy').click(); await button('Week for Front counter').click(); await page.locator('.plan section').first().waitFor(); };
  const blocks = async n => (await page.locator('.plan section').nth(n).locator('.block').allTextContents()).join();
  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.locator('#slides li').first().waitFor();

  await open();
  check('a week shows which deck is on when', await blocks(0) === 'Lunch,Breakfast,Lunch' && await blocks(4) === 'Closed' && await blocks(5) === 'Lunch');
  check('with the specials', /Specials: Cheeseburger, 11:00 AM to 2:00 PM/.test((await page.locator('.plan section').nth(1).textContent()).replace(/\u202f/g, ' ')) && !/Specials/.test(await page.locator('.plan section').nth(2).textContent()));
  await page.getByText('Every slide gets its turn').waitFor();
  check('and nothing to worry about', await page.getByText('Please check').count() === 0);
  await page.screenshot({ path: shot('week.png') });
  await button('Later week').click();
  check('it can go to the next week', await blocks(4) === 'Lunch,Breakfast,Lunch');
  await button('Earlier week').click();

  const played = async () => (await page.locator('#preview .slide').innerText()).replace(/\s+/g, ' ').trim();
  const plays = (words, caption) => until(`plays ${words}`, async () => await page.locator('#preview .slide').count() === 1 && await played() === words && (await page.locator('#preview b').textContent()).replace(/\u202f/g, ' ').includes(caption));
  await page.locator('.plan section').nth(1).getByRole('button', { name: /Breakfast/ }).click();
  await plays('Pancakes', 'Tuesday, Dec 29, 6:00 AM: Breakfast');
  check('clicking a block plays what will be on', true);
  await button('Next change').click();
  await plays('Cheeseburger 8.99', 'Dec 29, 10:30 AM: Lunch');
  await button('Next change').click();
  await plays('Cheeseburger 8.996.99', 'Dec 29, 11:00 AM: Lunch');
  await page.screenshot({ path: shot('week-preview.png') });
  await button('Next change').click();
  await plays('Cheeseburger 8.99', 'Dec 29, 2:00 PM: Lunch');
  check('and it can jump from change to change, prices included', true);
  await page.keyboard.press('Escape');
  await until('preview closed', async () => await page.locator('#preview').count() === 0);
  check('Esc goes back to the week', await page.locator('.plan').isVisible());
  await page.getByLabel('Date and time to preview').fill('2027-01-01T09:00');
  await button('Preview at this time').click();
  await plays('We are closed', 'Friday, Jan 1, 9:00 AM: Closed');
  check('any date and time can be played', true);
  await page.keyboard.press('Escape');
  await until('preview closed', async () => await page.locator('#preview').count() === 0);
  await button('Close').last().click();
  await button('Close').click();

  // Mistakes that are easy to make.
  const lunch = await edit('GET', '/api/decks/lunch');
  await edit('PUT', '/api/decks/lunch', { ...lunch, slides: [
    { ...lunch.slides[0], when: { from: '09:00' } },
    slide('b', 'Christmas', { name: 'Christmas', when: { startDate: '2026-12-20', endDate: '2026-12-26' } }),
    slide('d', 'CHEESEBURGER 8.99', { when: { from: '09:00' } }),
    slide('c', 'Early bird', { when: { days: ['mon'], from: '07:00', to: '09:00' } }),
  ] });
  await edit('PUT', '/api/specials/s2', { itemId: '1', price: 5, when: { days: ['tue'], from: '13:00', to: '15:00' } });
  await edit('PUT', '/api/screens/front', { ...usual, schedule: [...schedule, { deckId: 'breakfast', when: { days: ['mon'], from: '06:00', to: '10:00' } }, { deckId: 'closed', when: { startDate: '2026-11-26', endDate: '2026-11-26' } }] });
  await button('Deploy').click();
  await page.getByText('6 things to check in Week').waitFor();
  check('Deploy says that something needs a look', true);
  await page.screenshot({ path: shot('week-deploy.png') });
  await button('Week for Front counter').click();
  await page.getByText('Please check').waitFor();
  const warnings = (await page.locator('.import-report li').allTextContents()).map(t => t.replace(/\u202f/g, ' '));
  check('slides that never show are named, with their time', warnings.some(w => /^Christmas of Lunch never shows\. Its time is: Dec 20, 2026 to Dec 26, 2026\.$/.test(w)) && warnings.some(w => /^Slide 4 of Lunch never shows/.test(w)));
  check('an item with two specials at once, and a price typed by hand, are pointed out', warnings.includes('Cheeseburger has two specials at the same time, for 5.00 and 6.99. The lowest price shows everywhere.') && warnings.includes("Slide 3 of Lunch has the price of Cheeseburger typed in, so it won't change with a sale or special. Use Link to an item."));
  check('so are times with an empty screen', warnings.some(w => /^Nothing shows 12:00 AM to 6:00 AM on Tue, Dec 29; Wed, Dec 30; Thu, Dec 31\.$/.test(w)) && !warnings.some(w => /Nothing.*Dec 28/.test(w)) && await page.locator('.block.deck-none').count() > 0);
  await page.screenshot({ path: shot('week-warnings.png') });
  if (errors.length) console.error(errors);
  check('no page errors', errors.length === 0);
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: shot('week-failed.png') }).catch(() => {});
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
