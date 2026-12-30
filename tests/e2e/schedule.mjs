// Checks the schedule rules, sets schedules in the editor and watches a real player follow them.
// Usage: node tests/e2e/schedule.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { createServer, request } from 'node:http';
import { deckAt, describeWhen, isActive, storeTime } from '../../src/web/schedule.js';
import { check, setUp, until } from './harness.mjs';

// ---- The rules
const ZONE = 'America/New_York';
const at = (text, zone = ZONE) => storeTime(Date.parse(text), zone);
const active = (when, text) => isActive(when, at(text));
check('the store\'s own time is used', JSON.stringify(at('2026-12-28T04:30Z')) === '{"date":"2026-12-27","day":"sun","minutes":1410}' && at('2026-12-28T04:30Z', 'Asia/Tokyo').date === '2026-12-28');
const breakfast = { days: ['mon', 'tue'], from: '06:00', to: '10:30' };
check('days and times', active(breakfast, '2026-12-28T06:00-05:00') && active(breakfast, '2026-12-28T10:29:59-05:00') && !active(breakfast, '2026-12-28T10:30-05:00') && !active(breakfast, '2026-12-28T05:59-05:00') && !active(breakfast, '2026-12-30T07:00-05:00'));
const holiday = { startDate: '2026-12-20', endDate: '2026-12-26' };
check('dates, with the last day included', !active(holiday, '2026-12-19T23:59-05:00') && active(holiday, '2026-12-20T00:00-05:00') && active(holiday, '2026-12-26T23:59-05:00') && !active(holiday, '2026-12-27T00:00-05:00'));
const late = { days: ['fri'], from: '22:00', to: '02:00', endDate: '2027-01-01' };
check('past midnight belongs to the day it starts', active(late, '2027-01-01T23:00-05:00') && active(late, '2027-01-02T01:59-05:00') && !active(late, '2027-01-02T02:00-05:00') && !active(late, '2027-01-01T01:00-05:00') && !active(late, '2027-01-08T23:00-05:00'));
check('daylight saving time moves with the clock on the wall', active({ from: '03:00', to: '04:00' }, '2027-03-14T07:30Z') && active({ from: '01:00', to: '02:00' }, '2026-11-01T05:30Z') && active({ from: '01:00', to: '02:00' }, '2026-11-01T06:30Z') && !active({ from: '01:00', to: '02:00' }, '2026-11-01T07:30Z'));
check('no limits means always', active({}, '2026-12-28T00:00Z') && active(undefined, '2026-12-28T00:00Z') && active({ days: [] }, '2026-12-28T00:00Z'));
const plan = [{ deckId: 'weekday', when: { days: ['thu'] } }, { deckId: 'second', when: { days: ['thu'] } }, { deckId: 'closed', when: { startDate: '2026-11-26', endDate: '2026-11-26' } }];
check('a date goes before the ordinary week, and then the higher one', deckAt(plan, 'usual', at('2026-11-26T12:00-05:00')) === 'closed' && deckAt(plan, 'usual', at('2026-11-19T12:00-05:00')) === 'weekday' && deckAt(plan, 'usual', at('2026-11-20T12:00-05:00')) === 'usual' && deckAt(undefined, 'usual', at('2026-11-20T12:00-05:00')) === 'usual');
check('it can be put into words', describeWhen({ days: ['mon', 'tue', 'wed'], from: '06:00', to: '10:30' }, 'en-US').replace(/\s/g, ' ') === 'Mon to Wed, 6:00 AM to 10:30 AM' && describeWhen({ days: ['mon', 'sat'], startDate: '2026-12-24', endDate: '2026-12-24' }, 'en-US') === 'Mon, Sat, Dec 24, 2026' && describeWhen({ to: '11:00' }, 'en-US').replace(/\s/g, ' ') === 'Every day, until 11:00 AM' && describeWhen({}) === 'Always');

// ---- The editor and a player
const { server, shot, startServer, startPlayer, launch, edit, printLogs, cleanUp } = setUp(5600);
let browser, proxy;
try {
  startServer(`--Board:TimeZone=${ZONE}`);
  await until('server up', () => fetch(server));
  // Reaches the server through something that answers with a time three hours ahead.
  proxy = createServer((incoming, outgoing) => incoming.pipe(request(server + incoming.url, { method: incoming.method, headers: incoming.headers }, answer => {
    outgoing.writeHead(answer.statusCode, { ...answer.headers, date: new Date(Date.now() + 3 * 3600_000).toUTCString() });
    answer.pipe(outgoing);
  }))).listen(5609, '127.0.0.1');
  startPlayer('front', 1);
  startPlayer('fast', 2, 'http://127.0.0.1:5609');

  const text = words => ({ id: 'e1', type: 'text', x: 10, y: 10, w: 80, h: 20, text: words, style: { fontSize: 10 } });
  const slide = (id, words, more) => ({ id, durationSeconds: 2, transition: { type: 'none', durationMs: 0 }, elements: [text(words)], ...more });
  await edit('PUT', '/api/items/1', { name: 'Pancakes', price: 6.5 });
  await edit('PUT', '/api/decks/breakfast', { name: 'Breakfast', slides: [{ ...slide('s1', ''), elements: [{ ...text('{name} {price}'), itemId: '1' }] }] });
  await edit('PUT', '/api/decks/closed', { name: 'Closed', slides: [slide('s1', 'We are closed today')] });
  await edit('PUT', '/api/decks/lunch', { name: 'Lunch', slides: [slide('a', 'Lunch menu'), slide('b', 'Taco Tuesday')] });
  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'lunch' });
  await edit('PUT', '/api/screens/fast', { name: 'Fast', deckId: 'lunch' });

  browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[019]|412/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.locator('#slides li').first().waitFor();
  await page.locator('#bar select').first().selectOption('lunch');
  await until('lunch open', async () => await page.locator('#deck-name').inputValue() === 'Lunch');
  await button('Open Slide 2').click();
  const panel = page.locator('#inspector');
  await panel.getByLabel('Only at certain times').check();
  await panel.getByLabel('Tue', { exact: true }).check();
  await panel.getByLabel('From', { exact: true }).fill('11:00');
  await until('saved', async () => await page.locator('#status').textContent() === 'Saved');
  check('a slide can be scheduled', JSON.stringify((await edit('GET', '/api/decks/lunch')).slides[1].when) === '{"days":["tue"],"from":"11:00"}');
  check('the slide list says when', /^Tue, from 11:00/.test(await page.locator('#slides .scheduled').textContent()));
  await page.screenshot({ path: shot('schedule-slide.png') });

  await button('Deploy').click();
  await button('Schedule for Front counter').click();
  const time = n => page.getByRole('region', { name: `Time ${n}` });
  await button('Add a time').click();
  await time(1).getByLabel('Deck to show').selectOption('breakfast');
  await button('Add a time').click();
  await time(2).getByLabel('Deck to show').selectOption('closed');
  await time(2).getByLabel('From', { exact: true }).fill('');
  await time(2).getByLabel('To', { exact: true }).fill('');
  await time(2).getByLabel('First day').fill('2026-11-26');
  await time(2).getByLabel('Last day').fill('2026-11-26');
  await page.screenshot({ path: shot('schedule-screen.png') });
  await button('Save schedule').click();
  await page.getByText('The schedule is saved.').waitFor();
  check('a screen can have other decks at certain times', JSON.stringify((await edit('GET', '/api/screens')).find(s => s.id === 'front').schedule) === '[{"deckId":"breakfast","when":{"from":"06:00","to":"10:30"}},{"deckId":"closed","when":{"startDate":"2026-11-26","endDate":"2026-11-26"}}]');
  await page.screenshot({ path: shot('schedule-deploy.png') });
  await page.getByRole('button', { name: /^Deploy to/ }).click();
  await button('Done').waitFor({ timeout: 20000 });
  await button('Done').click();

  // Tell the page what time it is, the way the player program does when its own clock is off.
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  screen.on('pageerror', e => errors.push(e.message));
  let now = '2026-12-28T12:00-05:00'; // a Monday
  await screen.route('**/local/release*', async route => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, headers: { ...answer.headers(), 'x-clock-ahead': String(Date.parse(now) - Date.now()) } });
  });
  await screen.goto('http://127.0.0.1:5601/');
  const shows = words => until(`shows ${words}`, async () => await screen.locator('.slide').count() === 1 && (await screen.locator('.slide').innerText()).trim() === words, 6000);
  await shows('Lunch menu');
  await new Promise(done => setTimeout(done, 4500));
  check('a slide stays away when it is not its time', (await screen.locator('.slide').innerText()).trim() === 'Lunch menu');
  now = '2026-12-29T12:00-05:00';
  await shows('Taco Tuesday');
  await shows('Lunch menu');
  check('it joins in on its day', true);
  now = '2026-12-29T10:29:58-05:00';
  await shows('Pancakes 6.50');
  now = '2026-12-29T10:30-05:00';
  await shows('Lunch menu');
  check('the breakfast deck makes way for lunch by itself, with prices from the item list', true);
  now = '2026-11-26T08:00-05:00';
  await shows('We are closed today');
  check('a holiday goes before breakfast', true);

  // Prices and schedules hold without the server.
  now = '2026-12-30T07:00-05:00';
  await edit('PUT', '/api/items/1', { name: 'Pancakes', price: 7 });
  check('a price in a scheduled deck counts as older', (await edit('GET', '/api/item-updates')).map(s => s.id).join() === 'front');
  await edit('POST', '/api/item-updates');
  await shows('Pancakes 7.00');
  check('and can be updated', true);

  const ahead = async port => Number((await fetch(`http://127.0.0.1:${port}/local/release`)).headers.get('x-clock-ahead'));
  check('a player follows the clock of the server', await ahead(5601) === 0 && Math.abs(await ahead(5602) - 3 * 3600_000) < 2500);
  if (errors.length) console.error(errors);
  check('no page errors', errors.length === 0);
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: shot('schedule-failed.png') }).catch(() => {});
  printLogs();
  throw error;
} finally {
  proxy?.close();
  proxy?.closeAllConnections();
  await cleanUp(browser);
}
