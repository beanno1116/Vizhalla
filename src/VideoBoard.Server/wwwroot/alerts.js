import { api } from './api.js';
import { h, openDialog } from './dom.js';
import { whenEditor } from './when.js';

const date = value => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
// With the port that goes with each.
const SECURITY = [['starttls', 'STARTTLS', 587], ['tls', 'SSL/TLS', 465], ['none', 'None', 25]];

/** Sets who gets an email when a screen goes offline. @param onStatus gets the state of the emails whenever it was read */
export function showAlerts(onStatus = () => {}) {
  return openDialog('Email when a screen goes offline', close => {
    const note = h('p', { role: 'status' });
    const say = (text, bad = false) => { note.textContent = text; note.className = bad ? 'bad' : ''; };
    const field = (label, input) => h('label', { class: 'field' }, h('span', {}, label), input);
    const text = (props = {}) => h('input', { type: 'text', spellcheck: false, autocomplete: 'off', ...props });

    const on = h('input', { type: 'checkbox' });
    const to = text({ placeholder: 'manager@example.com, owner@example.com' });
    const after = h('input', { type: 'number', min: 2, max: 240, required: true });
    const storeName = text({ maxLength: 60 });
    const hours = h('div');
    const server = text({ placeholder: 'smtp.example.com' });
    const port = h('input', { type: 'number', min: 1, max: 65535, required: true });
    const security = h('select', { onchange: () => {
      // A port that someone chose on purpose stays.
      if (!port.value || SECURITY.some(([, , usual]) => usual === Number(port.value))) port.value = SECURITY.find(([id]) => id === security.value)[2];
    } }, SECURITY.map(([value, name]) => h('option', { value }, name)));
    const user = text();
    // This value keeps the browser from filling in the edit key.
    const password = h('input', { type: 'password', autocomplete: 'new-password' });
    const sender = text({ placeholder: 'The same as the user name' });
    const state = h('p', { class: 'quiet' });
    let when = {};

    const show = ({ settings, hasPassword, computer, last, lastAbout, problem, problemAt }) => {
      const { mail } = settings;
      on.checked = settings.on;
      to.value = settings.to.join(', ');
      after.value = settings.afterMinutes;
      storeName.value = settings.store ?? '';
      storeName.placeholder = computer;
      when = settings.when ?? {};
      hours.replaceChildren(whenEditor(when, value => { when = value; }, { dates: false }));
      server.value = mail.server;
      port.value = mail.port;
      security.value = mail.security;
      user.value = mail.user ?? '';
      sender.value = mail.sender ?? '';
      password.value = '';
      password.placeholder = hasPassword ? 'Saved. Leave empty to keep it.' : '';
      state.className = problem ? 'bad' : 'quiet';
      state.textContent = [
        problem && `${date(problemAt)}: ${problem}`,
        last ? `Last email: ${lastAbout}, ${date(last)}.` : 'No email about a screen has been sent yet.',
      ].filter(Boolean).join(' ');
      state.hidden = false;
      onStatus({ problem });
    };
    const save = async () => {
      if (![after, port].every(input => input.reportValidity())) return false;
      const settings = {
        on: on.checked, to: to.value.split(/[\s,;]+/).filter(Boolean), afterMinutes: Number(after.value), when, store: storeName.value,
        mail: { server: server.value, port: Number(port.value), security: security.value, user: user.value, sender: sender.value },
      };
      show((await api('PUT', 'alerts', { settings, ...(password.value ? { password: password.value } : {}) })).data);
      return true;
    };
    /** Runs something from a button, with a spinner on it, and shows what went wrong. */
    const busy = (label, action) => async event => {
      const button = event.currentTarget, before = [...button.childNodes];
      button.disabled = true;
      button.replaceChildren(h('span', { class: 'spinner' }), label);
      say('');
      try { await action(); } catch (error) { say(error.message, true); }
      button.replaceChildren(...before);
      button.disabled = false;
    };

    api('GET', 'alerts').then(({ data }) => show(data)).catch(error => say(error.message, true));
    return h('div', { class: 'alerts' },
      h('label', { class: 'row' }, on, 'Send an email when a screen goes offline'),
      field('Send to', to),
      field('After, min', after),
      field('Store name', storeName),
      h('h2', {}, 'When the screens should be on'),
      hours,
      h('p', { class: 'quiet' }, 'Outside these times there are no emails, so you can turn the TVs off at night. A screen that is still off after opening does give one.'),
      h('h2', {}, 'Mail account that sends it'),
      field('Mail server', server),
      h('div', { class: 'two' }, field('Security', security), field('Port', port)),
      field('User name', user),
      field('Password', password),
      field('From address', sender),
      h('p', { class: 'quiet' }, 'Your mail service tells you these. Many want an app password here, and not the one you sign in with.'),
      state, note,
      h('div', { class: 'actions' },
        h('button', { onclick: () => close() }, 'Close'),
        h('button', { onclick: busy('Saving\u2026', async () => { if (await save()) say(on.checked ? 'Saved. Send a test email to be sure that it works.' : 'Saved. There are no emails while this is off.'); }) }, 'Save'),
        h('button', { class: 'primary', onclick: busy('Sending\u2026', async () => {
          if (!await save()) return;
          const failed = await api('POST', 'alerts/test').then(() => null, error => error);
          show((await api('GET', 'alerts')).data);
          // Below it says the same, so once is enough.
          state.hidden = failed !== null;
          if (failed) throw failed;
          say(`The test email is on its way to ${to.value}. Not there in a few minutes? Look in the spam folder.${on.checked ? '' : ' Emails about screens are still turned off.'}`);
        }) }, 'Save and send a test')));
  });
}
