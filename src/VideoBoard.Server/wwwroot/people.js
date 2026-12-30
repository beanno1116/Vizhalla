import { api } from './api.js';
import { confirmDialog, h, openDialog } from './dom.js';
import { createFirstOwner, current, ROLES } from './signin.js';

const CAN = [
  ['prices', 'Items, prices, specials and sold out, and sending those to the screens'],
  ['editor', 'Also decks, pictures, schedules and Deploy'],
  ['owner', 'Everything, also people, adding screens, backups and alerts'],
];
const moment = value => new Date(value).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Adds someone, or changes the one given. Resolves with a line about the result, or null. */
function editPerson(person) {
  return openDialog(person ? `Change ${person.name}` : 'Add someone', close => {
    const name = h('input', { value: person?.name ?? '', required: true, maxLength: 40, autocomplete: 'off', spellcheck: false, autofocus: true });
    // Readable, because the owner has to tell it to someone.
    const password = h('input', { required: !person, minLength: 8, maxLength: 200, autocomplete: 'off', spellcheck: false, placeholder: person ? 'Leave empty to keep it' : 'At least 8 characters' });
    const chosen = person?.role ?? 'prices';
    const roles = CAN.map(([role, can]) => h('label', { class: 'role' }, h('input', { type: 'radio', name: 'role', value: role, checked: role === chosen }), h('span', {}, h('b', {}, ROLES[role]), h('small', {}, can))));
    const note = h('p', { class: 'bad', role: 'status' });
    return h('form', { class: 'item-form', onsubmit: async event => {
      event.preventDefault();
      const role = event.target.elements.role.value;
      try {
        const { data } = await api(person ? 'PUT' : 'POST', person ? `people/${person.id}` : 'people', { name: name.value, role, ...(password.value ? { password: password.value } : {}) });
        close(person ? `${data.name} is saved.${password.value ? ' The old password no longer works.' : ''}` : `${data.name} can sign in now, with the password you chose.`);
      } catch (error) { note.textContent = error.message; }
    } },
      h('label', { class: 'field' }, h('span', {}, 'Name'), name),
      h('label', { class: 'field' }, h('span', {}, person ? 'New password' : 'Password'), password),
      h('p', { class: 'quiet' }, 'They can change the password themselves after signing in.'),
      h('fieldset', { class: 'roles' }, h('legend', {}, 'What they can do'), roles),
      note,
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'primary' }, person ? 'Save' : 'Add')));
  });
}

const showCode = ({ code, until }) => openDialog('Code for support', close => [
  h('p', {}, 'Read this code to support. They choose ', h('b', {}, 'Use a support code'), ' on the page where you sign in.'),
  h('p', { class: 'support-code' }, code),
  h('p', { class: 'quiet' }, `It works once, and it isn't shown again. Support can do everything except manage people, until ${moment(until)} or until you end it here.`),
  h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => close() }, 'Done')),
]);

/** Who can sign in, and access for support. Resolves when the window closes. */
export async function showPeople() {
  if (!current().people) {
    if (!await createFirstOwner({ later: 'Cancel', message: 'Now everyone uses the same edit key, and it opens everything. Start with your own name and password. After that you can add others, and choose what each of them can do.' })) return;
    // The page then shows whose it is.
    location.reload();
    return;
  }
  let status = (await api('GET', 'people')).data;
  await openDialog('People', close => {
    const body = h('tbody');
    const support = h('div', { class: 'row support' });
    const note = h('p', { role: 'status' });
    const attempt = action => async () => {
      note.className = '';
      note.textContent = '';
      try { await action(); } catch (error) { note.className = 'bad'; note.textContent = error.message; }
    };
    const refresh = async (text = '') => { status = (await api('GET', 'people')).data; draw(); note.textContent = text; };
    const draw = () => {
      body.replaceChildren(...status.people.map(person => h('tr', { 'data-person': person.name },
        h('td', {}, person.name), h('td', {}, ROLES[person.role]),
        h('td', {}, h('button', { class: 'small', 'aria-label': `Change ${person.name}`, onclick: attempt(async () => {
          const done = await editPerson(person);
          if (done) await refresh(done);
        }) }, 'Change'), ' ',
          h('button', { class: 'small danger', 'aria-label': `Remove ${person.name}`, onclick: attempt(async () => {
            const last = status.people.length === 1;
            if (!await confirmDialog(`Remove ${person.name}?`, last ? 'Nobody else can sign in with a name, so after this the edit key is the only way in again.' : "They're signed out right away.", 'Remove')) return;
            await api('DELETE', `people/${person.id}`);
            if (last) { location.reload(); return; }
            await refresh(`${person.name} is removed.`);
          }) }, 'Remove')))));
      const { used, until } = status.support ?? {};
      support.replaceChildren(...[
        h('span', {}, !until ? 'Support has no access.' : used ? `Support signed in ${moment(used)}, and has access until ${moment(until)}.` : `A code is waiting for support, until ${moment(until)}.`),
        h('button', { onclick: attempt(async () => {
          if (until && !await confirmDialog('Make a new code?', 'The one from before stops working, and support is signed out.', 'Make a new code')) return;
          await showCode((await api('POST', 'support')).data);
          await refresh();
        }) }, until ? 'New code' : 'Allow support'),
        until && h('button', { class: 'danger', onclick: attempt(async () => { await api('DELETE', 'support'); await refresh('Support has no access anymore.'); }) }, 'End access'),
      ].filter(Boolean));
    };
    draw();
    return h('div', { class: 'people' },
      h('table', { class: 'screens' }, h('thead', {}, h('tr', {}, ['Name', 'Role', ''].map(t => h('th', {}, t)))), body),
      h('div', { class: 'row' }, h('button', { onclick: attempt(async () => { const done = await editPerson(); if (done) await refresh(done); }) }, 'Add someone')),
      h('p', { class: 'quiet' }, 'The edit key still opens everything. If people know it who should no longer have that, change it with the setup program on the board server.'),
      h('h2', {}, 'Support'),
      support, note,
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => close() }, 'Close')));
  });
}
