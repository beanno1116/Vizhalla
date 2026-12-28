// Uses the editor the way a person would, down to rebuilding the sample menu by hand, and deploys it to a real player.
// Usage: node tests/e2e/editor.mjs [screenshot folder]   (same needs as two-screens.mjs)
import { join } from 'node:path';
import { check, setUp, until } from './harness.mjs';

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
  await until('first deck', async () => await page.locator('#deck-name').inputValue() === 'My first board');
  check('asks for the key and starts with an empty deck', true);

  await button('Text').click();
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
  await button('Image').click();
  await page.getByLabel('Upload a file').setInputFiles(files.image);
  await until('image placed', async () => await page.locator('#frame img').count() === 1);
  await button('Video').click();
  await page.getByLabel('Upload a file').setInputFiles(files.video);
  await until('video placed', async () => await page.locator('#frame video').count() === 1);
  await button('Table').click();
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
  await button('Image').click();
  await page.getByRole('button', { name: 'Use backdrop.png' }).click();
  await until('image reused', async () => await page.locator('#frame img').count() === 2);
  await page.screenshot({ path: shot('editor-mixed.png') });
  check('uploads can be used again', true);

  // Deleting uploads: refused while in use, allowed once nothing needs the file.
  const uploads = async () => (await edit('GET', '/api/media')).map(m => m.name).sort().join();
  await button('Image').click();
  await button('Delete backdrop.png').click();
  await button('Delete').last().click();
  await page.getByText('This file is used in the deck My first board').waitFor();
  await button('Cancel').last().click();
  for (const i of [2, 1]) { await page.locator('#inspector .layers button').getByText('Image').count() || await page.keyboard.press('Escape'); await page.locator('#inspector .layers button').getByText('Image').first().click(); await panel.getByRole('button', { name: 'Delete', exact: true }).click(); }
  await button('Image').click();
  await button('Delete backdrop.png').click();
  await button('Delete').last().click();
  await until('deleted', async () => await uploads() === 'clip.mp4');
  await button('Cancel').last().click();
  check('uploads can be deleted once nothing uses them', true);

  // A font of their own, and animations, all the way to the screen.
  await button('New').click();
  await page.getByLabel('Name', { exact: true }).last().fill('Lively');
  await button('Create').click();
  await until('lively deck', async () => await page.locator('#deck-name').inputValue() === 'Lively');
  await button('Item + price').click();
  await button('Item + price').click();
  await button('Item + price').click();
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
  await page.getByLabel('Name', { exact: true }).last().fill('Rebuilt menu');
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
    await button(e.type === 'section' ? 'Box' : 'Text').click();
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
  await until('screen reports back', () => page.locator('[data-screen=front-counter] .state').getByText('Up to date').isVisible());
  await page.screenshot({ path: shot('editor-deploy.png') });
  await button('Close').click();
  const player = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await until('player has the menu', async () => (await (await fetch('http://127.0.0.1:5301/local/release')).json()).deck.name === 'Rebuilt menu');
  await player.goto(`http://127.0.0.1:5301/`);
  const showing = async id => { await until('player shows it', async () => await player.evaluate(() => document.body.dataset.release) === String(id)); await player.waitForTimeout(1200); return player.screenshot(); };
  const mine = await showing(1);
  check('a new screen can be added and deployed to from the editor', true);

  await edit('PUT', '/api/decks/original', menu);
  await edit('PUT', '/api/screens/front-counter', { name: 'Front counter', deckId: 'original' });
  await edit('POST', '/api/deploy', { screens: ['front-counter'] });
  const original = await showing(2);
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
  if (errors.length) console.error(errors);
  check('no page errors', errors.length === 0);
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: shot('editor-failed.png') }).catch(() => {});
  printLogs();
  throw error;
} finally {
  await cleanUp(browser);
}
