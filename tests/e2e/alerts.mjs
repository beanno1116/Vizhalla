// Sets up the emails about offline screens in the editor, with a mail server that wants a secure connection and a password.
// How long a screen must be offline, and at which times, is in ScreenAlertsTests.cs.
// Usage: node tests/e2e/alerts.mjs [screenshot folder]   (same needs as two-screens.mjs, and openssl)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createSecureContext, TLSSocket } from 'node:tls';
import { check, setUp, until } from './harness.mjs';

const { server, work, shot, startServer, launch, edit, printLogs, cleanUp } = setUp(6700);
let browser, mail;
try {
  mail = await startMailServer(work, { 'board@example.com': 'pumpernickel' });
  // The board server trusts the certificate of this mail server, and no others.
  process.env.SSL_CERT_FILE = mail.certificate;
  const board = startServer();
  await until('server up', () => fetch(server));
  await edit('PUT', '/api/decks/lunch', { name: 'Lunch', slides: [{ id: 's1' }] });

  browser = await launch();
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/40[01]/.test(m.text()) && errors.push(m.text()));
  page.setDefaultTimeout(8000);
  await page.goto(server);
  await page.getByLabel('Edit key').last().fill('e2e');
  await page.getByRole('button', { name: 'Open the editor' }).click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await until('editor', async () => await page.locator('#deck-name').inputValue() !== '');
  const dialog = page.getByRole('dialog');
  const button = name => page.getByRole('button', { name, exact: true });
  const field = name => dialog.getByLabel(name, { exact: true });
  const said = words => until(words, async () => (await dialog.getByRole('status').last().textContent()).includes(words));

  await button('Alerts').click();
  await until('the settings', async () => await field('After, min').inputValue() === '10');
  check('it starts turned off, for 9 to 5', !await dialog.getByLabel('Send an email').isChecked() && await field('From').inputValue() === '09:00' && await field('To').inputValue() === '17:00');
  await dialog.getByLabel('Send an email').check();
  await button('Save').click();
  await said('Enter who gets the emails.');
  await dialog.getByLabel('Security').selectOption({ label: 'SSL/TLS' });
  check('the port follows the kind of security', await field('Port').inputValue() === '465');
  await dialog.getByLabel('Security').selectOption({ label: 'STARTTLS' });

  await field('Send to').fill('manager@example.com; owner@example.com');
  await field('Store name').fill('Main Street');
  for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) await dialog.getByLabel(day).check({ force: true });
  await field('Mail server').fill('localhost');
  await field('Port').fill(String(mail.port));
  await field('User name').fill('board@example.com');
  await field('Password').fill('wrong');
  await button('Save and send a test').click();
  await said("doesn't accept this user name and password");
  await page.screenshot({ path: shot('alerts-1-failed.png') });
  await button('Close').click();
  check('the button in the top row shows the failure', await button('Email failed').isVisible());
  await page.reload();
  await button('Email failed').click();
  await dialog.getByText("doesn't accept this user name").waitFor();
  check('the reason is still there later', true);

  await field('Password').fill('pumpernickel');
  await button('Save and send a test').click();
  await said('The test email is on its way');
  const [test] = mail.mails;
  check('the test email arrives over a secure connection', mail.mails.length === 1 && test.includes('Subject: Test from the video board (Main Street)') && /^To: manager@example.com, owner@example.com$/m.test(test) && test.includes('From: Video board <board@example.com>'));
  check('the password is not shown again', await field('Password').inputValue() === '' && await field('Password').getAttribute('placeholder') === 'Saved. Leave empty to keep it.');
  await field('After, min').fill('15');
  await button('Save').click();
  await said('Saved. Send a test email');
  await page.screenshot({ path: shot('alerts-2-saved.png') });
  await button('Close').click();
  check('the button in the top row is back', await button('Alerts').isVisible());
  const saved = await edit('GET', '/api/alerts');
  check('everything is saved', saved.settings.on && saved.settings.afterMinutes === 15 && saved.settings.when.days.length === 6 && saved.hasPassword);
  const kept = readdirSync(join(work, 'server')).filter(f => /\.(json|txt)$/.test(f)).map(f => readFileSync(join(work, 'server', f), 'utf8')).join();
  check('the password is not in the files as it is, or in the log', ![kept, board.output, JSON.stringify(saved)].some(text => text.includes('pumpernickel')));

  await button('Alerts').click();
  await until('the settings', async () => await field('Mail server').inputValue() === 'localhost');
  await field('Mail server').fill('127.0.0.1');
  await button('Save').click();
  await said('Enter the password again');
  check('another mail server does not get the saved password', true);

  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Emails about offline screens can be set up.');
} catch (error) {
  printLogs();
  throw error;
} finally {
  mail?.close();
  await cleanUp(browser);
}

/**
 * A mail server with STARTTLS and a password, like a real one. Nothing leaves this computer.
 * @param accounts passwords by user name. Resolves with { port, mails, certificate, close }.
 */
async function startMailServer(work, accounts) {
  const key = join(work, 'mail-key.pem'), certificate = join(work, 'mail-cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', certificate], { stdio: 'ignore' });
  const secureContext = createSecureContext({ key: readFileSync(key), cert: readFileSync(certificate) });
  const mails = [];
  const server = createServer(plain => {
    let socket = plain, signedIn = false, mail = null, rest = '';
    const say = text => socket.write(`${text}\r\n`);
    const onLine = line => {
      if (mail !== null) {
        if (line !== '.') { mail += `${line}\n`; return; }
        mails.push(mail);
        mail = null;
        return say('250 Thanks');
      }
      const [word] = line.toUpperCase().split(' ');
      if (word === 'EHLO') return say(socket === plain ? '250-localhost\r\n250 STARTTLS' : '250-localhost\r\n250 AUTH PLAIN');
      if (word === 'STARTTLS') {
        say('220 Go on');
        plain.removeListener('data', onData);
        socket = new TLSSocket(plain, { isServer: true, secureContext });
        socket.on('data', onData);
        socket.on('error', () => {});
        return;
      }
      if (word === 'AUTH') {
        const [, user, password] = Buffer.from(line.split(' ')[2], 'base64').toString().split('\0');
        signedIn = accounts[user] === password;
        return say(signedIn ? '235 Welcome' : '535 Wrong user name or password');
      }
      if (word === 'QUIT') { say('221 Bye'); return socket.end(); }
      if (!signedIn) return say('530 Sign in first');
      if (word === 'DATA') { mail = ''; return say('354 Go on'); }
      say('250 Fine');
    };
    const onData = data => {
      const lines = (rest + data).split('\r\n');
      rest = lines.pop();
      lines.forEach(onLine);
    };
    plain.on('data', onData);
    plain.on('error', () => {});
    say('220 localhost');
  });
  await new Promise(ready => server.listen(0, 'localhost', ready));
  return { port: server.address().port, mails, certificate, close: () => server.close() };
}
