// Shared by the browser tests: starts the real server and players in a throwaway folder.
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = resolve(import.meta.dirname, '../..');

/** @param port the first of a few ports to use, so tests can run side by side */
export function setUp(port) {
  const shots = resolve(process.argv[2] ?? join(tmpdir(), 'board-shots'));
  mkdirSync(shots, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), 'board-e2e-'));
  const server = `http://127.0.0.1:${port}`;
  const running = new Set();
  const licenses = standInForLicenseServer();

  function start(project, args) {
    const child = spawn('dotnet', [join(root, `src/${project}/bin/Debug/net10.0/${project}.dll`), ...args], { cwd: join(root, 'src', project), stdio: ['ignore', 'pipe', 'pipe'] });
    child.output = '';
    child.stdout.on('data', d => child.output += d);
    child.stderr.on('data', d => child.output += d);
    running.add(child);
    child.stop = () => new Promise(done => { running.delete(child); child.once('exit', done); child.kill(); });
    return child;
  }

  return {
    server, work, shots,
    shot: name => join(shots, name),
    sample: name => readFileSync(join(root, 'samples', name), 'utf8'),
    startServer: (...more) => start('VideoBoard.Server', [`--Urls=${server}`, `--Board:DataDirectory=${work}/server`, '--Board:EditKey=e2e', ...licenses.settings(), ...more]),
    /** What the license server knows: change `licenses.known` to sell, change or stop a license, and `licenses.down` to pull the plug. */
    licenses,
    /** A second store, with its own data. */
    startOtherServer: offset => start('VideoBoard.Server', [`--Urls=http://127.0.0.1:${port + offset}`, `--Board:DataDirectory=${work}/other-server`, '--Board:EditKey=other', ...licenses.settings()]),
    startPlayer: (screen, offset, serverUrl = server) => start('VideoBoard.Player', [`--Urls=http://127.0.0.1:${port + offset}`, `--Player:ServerUrl=${serverUrl}`, `--Player:ScreenId=${screen}`, '--Player:PollSeconds=1', `--Player:DataDirectory=${work}/${screen}`]),
    launch: () => chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] }),
    /** Makes a short test clip and a picture. */
    makeMedia() {
      const video = join(work, 'clip.mp4'), image = join(work, 'backdrop.png');
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=3', '-pix_fmt', 'yuv420p', video]);
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'gradients=s=1920x1080:c0=0x7c2d12:c1=0x111827:d=1', '-frames:v', '1', image]);
      return { video, image };
    },
    async edit(method, path, body) {
      const raw = body instanceof Uint8Array;
      const response = await fetch(server + path, { method, headers: { 'X-Edit-Key': 'e2e', ...(raw ? {} : { 'Content-Type': 'application/json' }) }, body: raw || body === undefined ? body : JSON.stringify(body) });
      if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
      return response.status === 204 ? null : response.json();
    },
    printLogs() { for (const child of running) console.error(child.spawnargs.at(-1), child.output.slice(-1500)); },
    async cleanUp(browser) {
      await browser?.close();
      licenses.close();
      await Promise.all([...running].map(c => c.stop()));
      rmSync(work, { recursive: true, force: true });
    },
  };
}

const ANY_KEY = '00000000-0000-4000-8000-000000000001';
export const license = (screens, more = {}) => ({ isActive: true, activationDate: '2026-01-01T00:00:00', deactivationDate: null, plan: { planId: 'p', displayName: 'Basic', isActive: true }, entitlements: [], values: [{ entitlementKey: 'boardly.screens.max', valueType: 'integer', value: screens }], ...more });

/** Answers like the license server of GLDS, so the tests never call the real one. */
function standInForLicenseServer() {
  const known = { [ANY_KEY]: license(100) };
  const web = createServer((request, response) => {
    if (it.down) return response.writeHead(503).end();
    const query = new URL(request.url, 'http://localhost').searchParams;
    const found = query.get('type') === 'app' && known[query.get('licenseKey')];
    response.writeHead(found ? 200 : 400, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ success: !!found, message: `Selected application license with key ${query.get('licenseKey')}`, data: found ? { licenseKey: query.get('licenseKey'), ...found } : null }));
  });
  // Without an address to look up, the port is known right away.
  web.listen(0);
  const { port } = web.address();
  const it = { known, down: false, key: ANY_KEY, close: () => web.close(), settings: () => [`--Board:LicenseUrl=http://127.0.0.1:${port}/license`, `--Board:LicenseKey=${ANY_KEY}`] };
  return it;
}

export async function until(what, check, ms = 20000) {
  const began = Date.now();
  while (Date.now() - began < ms) {
    if (await Promise.resolve().then(check).catch(() => false)) return Date.now() - began;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(`Timed out: ${what}`);
}

export function check(what, ok) {
  if (!ok) throw new Error(`Failed: ${what}`);
  console.log(`ok  ${what}`);
}

const GROUPS = { Text: ['Text', 'Heading', 'Paragraph'], List: ['Unordered list', 'Ordered list', 'From item list', 'Item + price', 'Menu item', "Today's special"], Media: ['Image', 'Video', 'GIF', 'Item picture', "Special's picture"], Layout: ['Table'] };
/** Adds something to the slide from the menus above it. */
export async function insertTool(page, name) {
  const group = Object.keys(GROUPS).find(key => GROUPS[key].includes(name)) ?? 'Shapes';
  await page.locator('#tools').getByRole('button', { name: group }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}
