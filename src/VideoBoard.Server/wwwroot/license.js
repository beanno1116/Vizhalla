import { api } from './api.js';
import { h, openDialog } from './dom.js';

const day = value => new Date(value).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const moment = value => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const count = n => `${n} ${n === 1 ? 'screen' : 'screens'}`;

export const readLicense = async () => (await api('GET', 'license')).data;

/** What the button in the top row says when the license needs someone. Null if it doesn't. */
export const licenseNews = status =>
  status.mustChoose ? { text: 'Choose screens', why: 'There are more screens on than the license has, so none shows slides' }
    : status.warn ? { text: status.state === 'none' ? 'No license' : 'Check the license', why: `${status.problem} The editor works until ${day(status.ends)}.` } : null;

/** What happens, in words. */
function explain({ state, problem, ends, blocked, screensStopped, warn, plan, screens, used, confirmed }) {
  const lines = [];
  if (blocked) lines.push(h('p', { class: 'bad' }, `${problem ?? 'The license is not confirmed.'} The editor is blocked${screensStopped ? ', and the TVs show no slides' : ', and the TVs show a small line that says so'}, until this is solved.`));
  else if (state === 'none') lines.push(h('p', { class: 'bad' }, `There is no license key yet. Enter the one you got from GLDS. Without it, the editor and the TVs work until ${day(ends)}.`));
  else if (state === 'refused') lines.push(h('p', { class: 'bad' }, `${problem} Everything works until ${day(ends)}. Contact GLDS before then.`));
  else if (state === 'unreachable') lines.push(h('p', { class: warn ? 'bad' : '' }, `${problem} The board server keeps trying. Everything works until ${day(ends)}.`));
  else if (state === 'new') lines.push(h('p', {}, 'The license key is being checked.'));
  else lines.push(h('p', {}, 'The license is valid.'));
  lines.push(h('p', { class: 'quiet' }, [
    screens != null && `${plan ? `${plan}, ` : ''}${count(screens)}. ${used} in use.`,
    confirmed && `Last confirmed ${moment(confirmed)}.`,
  ].filter(Boolean).join(' ')));
  return lines;
}

/** The key, and whether it works. @param stuck stays open until the editor isn't blocked anymore */
function licenseWindow(status, { stuck = false, footer = [] } = {}) {
  return openDialog(stuck ? 'The license needs attention' : 'License', (close, dialog) => {
    // Nothing else works, so there is nothing to go back to.
    if (stuck) dialog.addEventListener('cancel', event => event.preventDefault());
    const note = h('p', { role: 'status' });
    const about = h('div');
    const { mayChange } = status;
    const again = h('button', { type: 'button', onclick: event => run(() => api('POST', 'license/check'))(event) }, 'Check now');
    const key = h('input', { type: 'text', spellcheck: false, autocomplete: 'off', required: true, placeholder: 'As you got it from GLDS' });
    const show = next => {
      status = next;
      about.replaceChildren(...explain(next));
      again.hidden = next.state === 'none';
      if (next.key) key.value = next.key;
      if (stuck && !next.blocked) close(next);
    };
    const run = action => async event => {
      event.preventDefault();
      const buttons = [...dialog.querySelectorAll('button')];
      for (const button of buttons) button.disabled = true;
      note.className = '';
      note.textContent = 'Asking the license server\u2026';
      try {
        const { data } = await action();
        show(data);
        note.textContent = data.state === 'valid' ? 'The license server says that it is valid.' : data.state === 'unreachable' ? 'There was no answer. It is checked again within an hour.' : '';
      } catch (error) { note.className = 'bad'; note.textContent = error.message; }
      for (const button of buttons) button.disabled = false;
    };
    show(status);
    return h('form', { class: 'license', onsubmit: run(() => api('PUT', 'license', { key: key.value.trim() })) },
      about,
      mayChange ? h('label', { class: 'field wide' }, h('span', {}, 'License key'), key) : h('p', {}, 'Ask an owner to sign in and look at the license.'),
      note,
      h('div', { class: 'actions' }, footer,
        !stuck && h('button', { type: 'button', onclick: () => close(status) }, 'Close'),
        mayChange ? [again, h('button', { class: 'primary' }, 'Save the key')]
          : h('button', { type: 'button', class: 'primary', onclick: run(() => api('GET', 'license')) }, 'Try again')));
  });
}

/** Shows the license, and first asks which screens stay if there are too many. Resolves with how it is afterwards. @param mayChange whether this one may change it */
export async function showLicense(mayChange) {
  const status = { ...await readLicense(), mayChange };
  if (status.mustChoose && mayChange) await chooseScreens(status);
  else await licenseWindow(status);
  return readLicense();
}

/** Waits until the editor isn't blocked. @param mayChange whether this one may change the license, @param footer more buttons, such as one to sign out */
export async function solveLicense(mayChange, footer) {
  const status = { ...(await readLicense()), mayChange };
  if (status.blocked) await licenseWindow(status, { stuck: true, footer });
}

/** Lets someone decide which screens stay on. Until then none of them shows slides. */
export function chooseScreens({ screens: most, plan }) {
  return openDialog('Choose which screens stay on', close => {
    const note = h('p', { role: 'status' });
    const rows = h('tbody');
    const left = h('b');
    const save = h('button', { class: 'primary', disabled: true }, 'Save');
    let choices = {};
    const label = () => {
      const on = Object.values(choices).filter(choice => choice === 'on').length;
      left.textContent = `${on} of ${most} chosen to stay on.`;
      left.className = on > most ? 'bad' : '';
      save.disabled = on > most;
    };
    const load = async () => {
      const list = (await api('GET', 'screens')).data.filter(screen => !screen.off);
      choices = Object.fromEntries(list.map(screen => [screen.id, 'on']));
      rows.replaceChildren(...list.map(screen => h('tr', {}, h('td', {}, screen.name, h('div', { class: 'quiet' }, `ScreenId: ${screen.id}`)),
        h('td', {}, h('select', { 'aria-label': screen.name, onchange: event => { choices[screen.id] = event.target.value; label(); } },
          [['on', 'Stays on'], ['off', 'Turn off'], ['remove', 'Remove']].map(([value, name]) => h('option', { value }, name)))))));
      label();
    };
    const attempt = action => async event => {
      event.preventDefault();
      note.className = '';
      note.textContent = '';
      try { await action(); } catch (error) {
        note.className = 'bad';
        note.textContent = error.message;
        if (error.status === 409) await load().catch(() => {});
      }
    };
    save.addEventListener('click', attempt(async () => { await api('PUT', 'screens', choices); close(true); }));
    load().catch(error => { note.className = 'bad'; note.textContent = error.message; });
    return [
      h('p', { class: 'bad' }, `The license${plan ? ` (${plan})` : ''} has ${count(most)}, and more are on. None of the TVs shows slides until you choose.`),
      h('p', {}, 'A screen that is turned off keeps its deck and schedule, and you can turn it on again later under Deploy. Need them all? Contact GLDS for more screens, and then press Check again.'),
      h('table', { class: 'screens' }, h('thead', {}, h('tr', {}, ['Screen', ''].map(t => h('th', {}, t)))), rows),
      h('p', {}, left), note,
      h('div', { class: 'actions' },
        h('button', { onclick: () => close() }, 'Later'),
        h('button', { onclick: attempt(async () => {
          const { data } = await api('POST', 'license/check');
          if (!data.mustChoose) return close(true);
          note.textContent = data.problem ?? `The license still has ${count(data.screens)}.`;
        }) }, 'Check again'), save),
    ];
  });
}
