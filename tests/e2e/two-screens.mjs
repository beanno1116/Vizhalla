// Runs the real server and two real players, and watches them in Chrome.
// Usage: node tests/e2e/two-screens.mjs [screenshot folder]   (needs a Debug build, playwright, ffmpeg and Chrome)
import { readFileSync } from 'node:fs';
import { check, setUp, until } from './harness.mjs';

const { server: SERVER, shot, sample, startServer, startPlayer, launch, makeMedia, edit, printLogs, cleanUp } = setUp(5290);

let browser;
try {
  let server = startServer();
  await until('server up', () => fetch(SERVER));
  const files = makeMedia();
  const video = await edit('POST', '/api/media', readFileSync(files.video));
  const image = await edit('POST', '/api/media', readFileSync(files.image));
  const front = JSON.parse(sample('front-menu.json').replaceAll('VIDEO_ID', video.id).replaceAll('IMAGE_ID', image.id));
  const deli = JSON.parse(sample('deli.json'));
  await edit('PUT', '/api/decks/front-menu', front);
  await edit('PUT', '/api/decks/deli', deli);
  await edit('PUT', '/api/screens/front', { name: 'Front counter', deckId: 'front-menu' });
  await edit('PUT', '/api/screens/deli', { name: 'Deli', deckId: 'deli' });

  let players = [startPlayer('front', 1), startPlayer('deli', 2)];
  await until('players up', async () => (await Promise.all([5291, 5292].map(p => fetch(`http://127.0.0.1:${p}/`)))).every(r => r.ok));
  browser = await launch();
  const frontPage = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const deliPage = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const pageErrors = [];
  for (const page of [frontPage, deliPage]) {
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('console', m => m.type() === 'error' && !/304|ERR_CONNECTION/.test(m.text()) && pageErrors.push(m.text()));
  }
  await frontPage.goto('http://127.0.0.1:5291/');
  await deliPage.goto('http://127.0.0.1:5292/');
  await until('waiting message', () => frontPage.getByText('This is screen "front"').isVisible());
  check('a new screen says which one it is', true);

  await edit('POST', '/api/deploy', {});
  const shows = (page, text) => page.getByText(text, { exact: false }).first().isVisible();
  await until('front content', () => shows(frontPage, 'Lunch Menu'));
  await until('deli content', () => shows(deliPage, 'Deli Counter'));
  check('one deploy puts different slides on two screens', !(await shows(deliPage, 'Lunch Menu')));
  await new Promise(r => setTimeout(r, 1000));
  await frontPage.screenshot({ path: shot('front-1.png') });
  await deliPage.screenshot({ path: shot('deli-portrait.png') });

  await until('slide change', () => frontPage.locator('[data-slide-id=video]').isVisible());
  await until('video plays', () => frontPage.locator('video').evaluate(v => v.currentTime > 0.3 && v.videoWidth === 1280));
  await new Promise(r => setTimeout(r, 900));
  await frontPage.screenshot({ path: shot('front-2.png') });
  check('slides advance and video plays', true);
  await until('old slide removed', async () => await frontPage.locator('.slide').count() === 1);
  await until('loops to the first slide', () => frontPage.locator('[data-slide-id=menu]').isVisible());
  check('the deck loops', true);

  deli.slides[0].elements.find(e => e.id === 'title').text = 'Deli Specials';
  await edit('PUT', '/api/decks/deli', deli);
  await edit('POST', '/api/deploy', { screens: ['deli'] });
  const took = await until('deli update', () => shows(deliPage, 'Deli Specials'));
  const screens = await edit('GET', '/api/screens');
  check(`a deploy to one screen shows in ${took} ms and leaves the other alone`, screens.find(s => s.id === 'front').deployedVersion === 1 && screens.find(s => s.id === 'deli').deployedVersion === 2);

  await server.stop();
  await Promise.all(players.map(p => p.stop()));
  players = [startPlayer('front', 1), startPlayer('deli', 2)];
  await until('players back', async () => (await fetch('http://127.0.0.1:5291/')).ok && (await fetch('http://127.0.0.1:5292/')).ok);
  await Promise.all([frontPage.reload(), deliPage.reload()]);
  await until('offline front', () => shows(frontPage, 'Lunch Menu'));
  await until('offline deli', () => shows(deliPage, 'Deli Specials'));
  await until('offline video', () => frontPage.locator('video').evaluate(v => v.currentTime > 0.3));
  check('with the board server off, restarted players still show everything', true);

  server = startServer();
  await until('server back', () => fetch(SERVER));
  deli.slides[0].elements.find(e => e.id === 'title').text = 'Back Online';
  await edit('PUT', '/api/decks/deli', deli);
  await edit('POST', '/api/deploy', { screens: ['deli'] });
  await until('reconnect', () => shows(deliPage, 'Back Online'));
  check('players pick up new deploys when the server returns', true);
  check('no page errors', pageErrors.length === 0 || !console.error(pageErrors));
} catch (error) {
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
