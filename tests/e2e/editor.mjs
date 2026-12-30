// Uses the editor the way a person would, down to rebuilding the sample menu by hand, and deploys it to a real player.
// Usage: node tests/e2e/editor.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { join } from 'node:path';
import { check, insertTool, setUp, until } from './harness.mjs';

const { server, shot, sample, startServer, startPlayer, launch, makeMedia, edit, printLogs, cleanUp } = setUp(5300);
const menu = JSON.parse(sample('grill-menu.json'));
const fontFile = join(import.meta.dirname, '../../src/web/oswald-latin-700-normal.woff2');
let browser;
try {
  startServer();
  startPlayer('front-counter', 1);
  const files = makeMedia();
  await until('server up', () => fetch(server));
  browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[19]|412|ERR_CONN/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);

  const button = name => page.getByRole('button', { name, exact: true });
  const insert = name => insertTool(page, name);
  const panel = page.locator('#inspector');
  const setting = name => panel.getByLabel(name, { exact: true });
  const deck = async id => edit('GET', `/api/decks/${id}`);
  const saved = () => until('saved', async () => await page.locator('#status').textContent() === 'Saved');
  const center = async locator => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const drag = async (from, dx, dy) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] + dx / 2, from[1] + dy / 2); await page.mouse.move(from[0] + dx, from[1] + dy); await page.mouse.up(); };

  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('wrong');
  await button('Open the editor').click();
  await page.getByText("That key didn't work").waitFor();
  await page.getByLabel('Edit key').last().fill('e2e');
  await button('Open the editor').click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await until('first deck', async () => await page.locator('#deck-name').inputValue() === 'My first board');
  check('asks for the key and starts with an empty deck', true);

  await insert('Text');
  await setting('Text').fill('Hello');
  const frame = await page.locator('#frame').boundingBox();
  const item = page.locator('#frame .element').first();
  // Drop it a few pixels off center: it should snap to exactly the middle (30% left for a 40% wide item).
  await drag(await center(item), frame.width * 0.2 + 4, frame.height * 0.3);
  await saved();
  let [text] = (await deck('my-first-board')).slides[0].elements;
  check('dragging moves an item and snaps it to the center', text.x === 30 && text.text === 'Hello');
  await drag(await center(page.locator('.handle[data-handle=se]')), frame.width * 0.13, frame.height * 0.07);
  await saved();
  const resized = (await deck('my-first-board')).slides[0].elements[0];
  check('dragging a corner resizes it', Math.abs(resized.w - 53) < 1 && Math.abs(resized.h - 17) < 1 && resized.x === 30);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await saved();
  text = (await deck('my-first-board')).slides[0].elements[0];
  check('undo steps back through both', text.x === 10 && text.w === 40);
  await page.keyboard.press('Control+y');
  await saved();
  check('redo brings one back', (await deck('my-first-board')).slides[0].elements[0].x === 30);
  await page.keyboard.press('Control+d');
  await page.keyboard.press('Delete');
  await saved();
  check('duplicate and delete work from the keyboard', (await deck('my-first-board')).slides[0].elements.length === 1);

  // Pictures, videos, tables and QR codes on a second slide.
  await button('Add slide').click();
  await insert('Image');
  await page.getByLabel('Upload a file').setInputFiles(files.image);
  await until('image placed', async () => await page.locator('#frame img').count() === 1);
  await insert('Video');
  await page.getByLabel('Upload a file').setInputFiles(files.video);
  await until('video placed', async () => await page.locator('#frame video').count() === 1);
  await insert('Table');
  await setting('Row 1, column 1').fill('Soup');
  await button('Add row').click();
  await setting('Row 3, column 2').fill('$3.00');
  await button('QR code').click();
  await setting('Link or text').fill('https://example.com/menu');
  await saved();
  const second = (await deck('my-first-board')).slides[1].elements;
  const picture = second.find(e => e.type === 'image');
  check('pictures keep their shape', Math.abs(picture.w * 16 / (picture.h * 9) - 16 / 9) < 0.02);
  check('tables and QR codes can be edited', second.find(e => e.type === 'table').rows[0][0] === 'Soup' && second.find(e => e.type === 'table').rows[2][1] === '$3.00' && second.find(e => e.type === 'qr').text.endsWith('/menu'));
  await insert('Image');
  await page.getByRole('button', { name: 'Use backdrop.png' }).click();
  await until('image reused', async () => await page.locator('#frame img').count() === 2);
  await page.screenshot({ path: shot('editor-mixed.png') });
  check('uploads can be used again', true);

  // Deleting uploads: refused while in use, allowed once nothing needs the file.
  const uploads = async () => (await edit('GET', '/api/media')).map(m => m.name).sort().join();
  await insert('Image');
  await button('Delete backdrop.png').click();
  await page.getByRole('dialog', { name: 'Delete this file?' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByText('This file is used in the deck My first board').waitFor();
  await button('Cancel').last().click();
  for (const i of [2, 1]) { await page.locator('#inspector .layers button').getByText('Image').count() || await page.keyboard.press('Escape'); await page.locator('#inspector .layers button').getByText('Image').first().click(); await panel.getByRole('button', { name: 'Delete', exact: true }).click(); }
  await insert('Image');
  await button('Delete backdrop.png').click();
  await page.getByRole('dialog', { name: 'Delete this file?' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await until('deleted', async () => await uploads() === 'clip.mp4');
  await button('Cancel').last().click();
  check('uploads can be deleted once nothing uses them', true);

  // A font of their own, and animations, all the way to the screen.
  await button('New').click();
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Lively');
  await button('Create').click();
  await until('lively deck', async () => await page.locator('#deck-name').inputValue() === 'Lively');
  await insert('Item + price');
  await insert('Item + price');
  await insert('Item + price');
  await page.keyboard.press('Control+a');
  await button('Add your own font').click();
  await page.getByLabel('Upload a file').setInputFiles(fontFile);
  await until('font chosen', async () => (await setting('Font').locator('option:checked').textContent()).startsWith('oswald-latin-700'));
  await setting('Appears').selectOption('from-left');
  await button('One after another').click();
  await setting('Keeps doing').selectOption('flicker');
  await page.locator('#frame .element').first().click();
  await setting('Piece 2 animation').selectOption('pulse');
  await saved();
  const lively = await deck('lively');
  check('animations can be set for several items, one after another', lively.slides[0].elements.map(e => e.animation.enter.delayMs).join() === '0,200,400' && lively.slides[0].elements.every(e => e.animation.loop.type === 'flicker'));
  await page.screenshot({ path: shot('editor-animation.png') });
  await edit('PUT', '/api/screens/front-counter', { name: 'Front counter', deckId: 'lively' });
  await edit('POST', '/api/deploy', {});
  const screen = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  screen.on('pageerror', e => errors.push(e.message));
  await until('player has it', async () => (await (await fetch('http://127.0.0.1:5301/local/release')).json()).deck.name === 'Lively');
  await screen.goto('http://127.0.0.1:5301/');
  await screen.locator('.element').first().waitFor({ state: 'attached' });
  const motion = await screen.evaluate(async () => {
    const boxes = [...document.querySelectorAll('.element')];
    // Step the clock by hand, so a slow computer can't change the result.
    const at = ms => boxes.map(box => { for (const a of box.getAnimations()) { a.pause(); a.currentTime = ms; } return Math.round(box.getBoundingClientRect().right); });
    const opacityAt = ms => { at(ms); return getComputedStyle(boxes[0]).opacity; };
    const result = { start: at(0), middle: at(250), end: at(1100), dim: opacityAt(600 + 2000 * 0.04), lit: opacityAt(600 + 2000 * 0.4), font: boxes[0].style.fontFamily, loaded: [...document.fonts].filter(f => f.family.startsWith('board-')).map(f => f.status) };
    return result;
  });
  check('items start off screen, arrive in turn and end in place', motion.start.every(x => x <= 0) && motion.middle[0] > 0 && motion.middle[0] > motion.middle[1] && motion.middle[2] <= 0 && motion.end.every(x => x === motion.end[0] && x > 500));
  const scaleAt = ms => screen.evaluate(ms => { const price = document.querySelector('.element .text > span:last-child'); for (const a of price.getAnimations()) { a.pause(); a.currentTime = ms; } return new DOMMatrix(getComputedStyle(price).transform).a; }, ms);
  check('one price can pulse by itself', await scaleAt(300) === 1 && Math.abs(await scaleAt(600 + 750) - 1.07) < 0.001);
  check('looping animations run after that', motion.dim === '0.3' && motion.lit === '1');
  check('the uploaded font reaches the screen', motion.font.startsWith('board-') && motion.loaded.join() === 'loaded');
  await screen.close();
  await edit('DELETE', '/api/screens/front-counter');
  await page.locator('#bar select').first().selectOption('my-first-board');
  await until('back', async () => await page.locator('#deck-name').inputValue() === 'My first board');

  // Someone else saves the same deck.
  const other = await deck('my-first-board');
  await edit('PUT', '/api/decks/my-first-board', { ...other, name: 'Changed elsewhere' });
  await page.locator('#deck-name').fill('Changed here');
  await page.getByText('It was saved from another window').waitFor();
  await button('Load their version').click();
  await until('their version', async () => await page.locator('#deck-name').inputValue() === 'Changed elsewhere');
  check('warns instead of overwriting someone else', true);

  // Rebuild the sample menu using only the editor's own controls.
  await button('New').click();
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Rebuilt menu');
  await button('Create').click();
  await until('new deck', async () => await page.locator('#deck-name').inputValue() === 'Rebuilt menu');
  const [slide] = menu.slides;
  await setting('Seconds').fill(String(slide.durationSeconds));
  await setting('Blend two colors').check();
  await setting('From').fill(slide.backgroundGradient.from);
  await setting('To').fill(slide.backgroundGradient.to);
  await setting('Angle').fill(String(slide.backgroundGradient.angle));
  const colorOf = async (name, value) => {
    await setting(name).fill(value.slice(0, 7));
    if (value.length === 9) await setting(`${name}, how solid`).fill(String(Math.round(parseInt(value.slice(7), 16) / 2.55)));
  };
  for (const e of slide.elements) {
    await insert(e.type === 'section' ? 'Box' : 'Text');
    const s = e.style;
    if (e.runs) {
      await setting('Text').fill(e.runs[0].text);
      if (e.runs.length > 1 || e.runs[0].color) await button('Add a price or second color').click();
      for (let i = 2; i < e.runs.length; i++) await button('Add a piece').click();
      for (const [i, run] of e.runs.entries()) {
        if (e.runs.length === 1 && !run.color) break;
        await setting(`Piece ${i + 1} text`).fill(run.text);
        if (run.color || i === 1) await colorOf(`Piece ${i + 1} color`, run.color ?? '#ffffff');
      }
      if (e.runs.length === 1 && e.runs[0].color) await button('Remove piece 2').click();
    } else if (e.type === 'text') await setting('Text').fill(e.text);
    if (e.type === 'text') {
      await setting('Font').selectOption(s.fontFamily);
      await setting('Size').fill(String(s.fontSize));
      for (const [i, run] of (e.runs ?? []).entries()) if (run.fontSize) await setting(`Piece ${i + 1} size`).fill(String(run.fontSize));
      if (s.color) await colorOf('Color', s.color);
      if (s.fontWeight) await setting('Bold').check();
      if (s.outline) await setting('Outline only').check();
      if (s.glow) await colorOf('Glow', s.glow);
      if (s.align) await setting('Align').selectOption(s.align);
      await setting('Vertical').selectOption(s.verticalAlign);
    } else {
      await colorOf('Fill', s.backgroundColor);
      await setting('Rounding').fill(String(s.radius ?? 0));
    }
    for (const [name, value] of [['Left', e.x], ['Top', e.y], ['Width', e.w], ['Height', e.h]]) await setting(name).fill(String(value));
  }
  await saved();
  await page.screenshot({ path: shot('editor-menu.png') });

  await button('Deploy').click();
  await page.getByLabel('New screen name').fill('Front counter');
  await button('Add').click();
  await page.getByText('ScreenId set to "front-counter"').waitFor();
  await button('Deploy to 1 screen').click();
  await button('Deploying\u2026').waitFor();
  await page.screenshot({ path: shot('editor-deploying.png') });
  await button('Done').waitFor();
  check('the deploy button says when the screen has it', (await edit('GET', '/api/screens'))[0].upToDate);
  await until('screen reports back', () => page.locator('[data-screen=front-counter] .state').getByText('Up to date').isVisible());
  const { version } = await edit('GET', '/api/version');
  const [major, minor, fix] = version.split('.').map(Number);
  const playerSays = async text => { await until(text, () => page.locator('[data-screen=front-counter] .state').getByText(text, { exact: true }).isVisible()); };
  await playerSays(`Player ${version}`);
  check('it shows the version of the server and the player', await page.getByText(`Board server ${version}`, { exact: true }).isVisible());
  // Another player that says it's this screen. The real one checks in again within a second.
  const beatAs = async (other, text) => {
    const timer = setInterval(() => fetch(`${server}/api/screens/front-counter/heartbeat`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(other ? { 'X-Player-Version': other } : {}) }, body: '{}' }), 50);
    try { await playerSays(text); } finally { clearInterval(timer); }
  };
  await beatAs(`${major}.${minor + 1}.0`, `Player ${major}.${minor + 1}.0 is newer than the board server. Update the server.`);
  await beatAs(`${major - 1}.9.0`, `Player ${major - 1}.9.0. Update it to ${version}.`);
  await beatAs(null, 'Older player. Update it.');
  await beatAs(`${major}.${minor}.${fix + 1}`, `Player ${major}.${minor}.${fix + 1}`);
  check('it says when one of them needs an update, but not for a small fix', true);
  await playerSays(`Player ${version}`);
  await page.screenshot({ path: shot('editor-deploy.png') });
  await page.locator('[data-screen=front-counter] input').click();
  await page.locator('[data-screen=front-counter] input').click();
  check('and is ready for the next deploy when the choice changes', await button('Deploy to 1 screen').isEnabled());
  await edit('PUT', '/api/screens/patio', { name: 'Patio', deckId: 'rebuilt-menu' });
  await button('Close').click();
  await button('Deploy').click();
  await button('Deploy to 2 screens').click();
  await page.getByText("Patio hasn't connected yet.").waitFor({ timeout: 15000 });
  check('it does not keep waiting for a screen without a player', await button('Done').isVisible());
  await edit('DELETE', '/api/screens/patio');
  await button('Done').click();
  await until('window closed', async () => await page.locator('dialog').count() === 0);
  check('Done closes the window', true);
  const player = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await until('player has the menu', async () => (await (await fetch('http://127.0.0.1:5301/local/release')).json()).deck.name === 'Rebuilt menu');
  await player.goto(`http://127.0.0.1:5301/`);
  const showing = async id => { await until('player shows it', async () => await player.evaluate(() => document.body.dataset.release) === String(id)); await player.waitForTimeout(1200); return player.screenshot(); };
  const mine = await showing(2);
  check('a new screen can be added and deployed to from the editor', true);

  await edit('PUT', '/api/decks/original', menu);
  await edit('PUT', '/api/screens/front-counter', { name: 'Front counter', deckId: 'original' });
  await edit('POST', '/api/deploy', { screens: ['front-counter'] });
  const original = await showing(3);
  const different = await player.evaluate(async images => {
    const [a, b] = await Promise.all(images.map(async src => {
      const image = new Image(); image.src = `data:image/png;base64,${src}`; await image.decode();
      const context = new OffscreenCanvas(1920, 1080).getContext('2d'); context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, 1920, 1080).data;
    }));
    let count = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) count++;
    return count / (a.length / 4);
  }, [mine.toString('base64'), original.toString('base64')]);
  check(`the menu rebuilt in the editor matches the sample on screen (${(different * 100).toFixed(3)}% of pixels differ)`, different < 0.0005);

  await button('Preview').click();
  await page.locator('#preview .slide').waitFor();
  await until('preview text', () => page.locator('#preview').getByText('CLASSIC CHEESEBURGER').isVisible());
  await page.keyboard.press('Escape');
  await until('preview closed', async () => await page.locator('#preview').count() === 0);
  check('preview plays the deck and closes', true);
  await page.reload();
  await until('reopens', async () => await page.locator('#deck-name').inputValue() === 'Rebuilt menu');
  check('remembers the key and the deck', true);

  // Three headings above three columns: select with Ctrl, lock, and move them as one.
  await button('New').click();
  await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill('Columns');
  await button('Create').click();
  await until('columns deck', async () => await page.locator('#deck-name').inputValue() === 'Columns');
  for (const left of [5, 37, 69]) {
    await page.keyboard.press('Escape');
    await insert('Heading');
    await setting('Left').fill(String(left));
    await setting('Width').fill('26');
  }
  await page.keyboard.press('Escape');
  await insert('Text');
  await setting('Top').fill('60');
  await saved();
  const items = () => page.locator('#frame .element');
  const boxes = async () => (await deck('columns')).slides[0].elements;
  const selectedCount = () => page.locator('#overlay .box:not(.along)').count();
  const control = { modifiers: ['Control'] };
  await page.locator('#viewport').click({ position: { x: 5, y: 5 } });
  await items().nth(0).click();
  await items().nth(1).click(control);
  await items().nth(3).click(control);
  await items().nth(3).click(control);
  await items().nth(2).click(control);
  const drift = await page.evaluate(() => {
    const last = document.querySelectorAll('#frame .element')[2];
    last.scrollIntoView({ inline: 'center' });
    return last.getBoundingClientRect().left - document.querySelectorAll('#overlay .box')[2].getBoundingClientRect().left;
  });
  check('items stay inside their selection boxes', Math.abs(drift) < 3);
  check('Ctrl+click adds and removes items', await selectedCount() === 3);
  const area = await page.locator('#frame').boundingBox();
  const moveBy = async (index, dx, dy) => { const before = await boxes(); await page.keyboard.down('Alt'); await drag(await center(items().nth(index)), area.width * dx / 100, area.height * dy / 100); await page.keyboard.up('Alt'); await saved(); return (await boxes()).map((e, i) => [Math.round(e.x - before[i].x), Math.round(e.y - before[i].y)].join()).join(' '); };
  check('what was picked with Ctrl moves together', await moveBy(1, 3, 10) === '3,10 3,10 3,10 0,0');

  await button('Lock together').click();
  await page.locator('#viewport').click({ position: { x: 5, y: 5 } });
  check('locked items move together when one is dragged', await moveBy(2, -2, 5) === '-2,5 -2,5 -2,5 0,0' && await selectedCount() === 3);
  await page.screenshot({ path: shot('editor-locked.png') });
  await items().nth(1).dblclick();
  check('a double-click picks one of them', await selectedCount() === 1 && await page.locator('#overlay .along').count() === 2);
  await page.keyboard.type('BURGERS');
  await saved();
  check('and it can be typed in', (await boxes())[1].text.includes('BURGERS') && !(await boxes())[0].text.includes('BURGERS'));
  await page.screenshot({ path: shot('editor-locked-one.png') });
  check('dragging that one still moves them all', await moveBy(1, 1, 4) === '1,4 1,4 1,4 0,0');
  await button('Select them all').click();
  const beforeNudge = await boxes();
  await page.keyboard.press('Shift+ArrowDown');
  await saved();
  check('arrow keys move them together', (await boxes()).every((e, i) => e.y - beforeNudge[i].y === (i < 3 ? 5 : 0)));
  await page.keyboard.press('Control+d');
  await saved();
  const groups = (await boxes()).map(e => e.group);
  check('a copy is locked to itself, not to the original', groups.length === 7 && new Set(groups.slice(0, 3)).size === 1 && new Set(groups.slice(4)).size === 1 && groups[0] !== groups[4] && !groups[3]);
  await page.keyboard.press('Control+Shift+G');
  await saved();
  check('unlocking lets go', (await boxes()).slice(4).every(e => !e.group) && (await boxes())[0].group);
  await page.keyboard.press('Control+z');
  await saved();
  check('and can be undone', (await boxes())[4].group !== undefined);

  const frameWidth = async () => (await page.locator('#frame').boundingBox()).width;
  const both = await frameWidth();
  await button('Slides').click();
  const wider = await until('more room', async () => await frameWidth() > both + 100).then(frameWidth);
  await button('Settings').click();
  await until('even more room', async () => await frameWidth() > wider + 100);
  check('closing the side panels makes the slide bigger', !await page.locator('#slides').isVisible() && !await page.locator('#inspector').isVisible());
  await page.screenshot({ path: shot('editor-wide.png') });
  await page.reload();
  await until('reopened', async () => await page.locator('#frame .element').count() > 0);
  check('they stay closed after a reload', !await page.locator('#slides').isVisible() && !await page.locator('#inspector').isVisible());
  await page.locator('#frame .element').last().dblclick();
  check('double-clicking text opens the settings to type in', await page.locator('#inspector [data-main]').evaluate(box => box === document.activeElement));
  await button('Slides').click();
  await until('back to normal', async () => Math.abs(await frameWidth() - both) < 2);
  check('and they open again', await page.locator('#slides').isVisible());
  if (errors.length) console.error(errors);
  check('no page errors', errors.length === 0);
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: shot('editor-failed.png') }).catch(() => {});
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
