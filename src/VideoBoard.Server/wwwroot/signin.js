import { api, call, useSignIn } from './api.js';
import { h, openDialog } from './dom.js';
import { solveLicense } from './license.js';

const KEY = 'board-edit-key', SESSION = 'board-session';
export const ROLES = { owner: 'Owner', editor: 'Editor', prices: 'Prices only', support: 'Support' };

let me = null;
/** Who is signed in: { name, role, isPerson, people }. Without people there is only the edit key. */
export const current = () => me;
/** Whether this one may do what that role may. */
export const may = role => ['prices', 'editor', 'support', 'owner'].indexOf(me.role) >= ['prices', 'editor', 'support', 'owner'].indexOf(role);

// What is kept for this tab goes before what the browser remembers.
const read = name => sessionStorage.getItem(name) ?? localStorage.getItem(name);
function forget() {
  for (const store of [sessionStorage, localStorage]) { store.removeItem(KEY); store.removeItem(SESSION); }
}
function keep(name, value, { thisTab = false } = {}) {
  forget();
  (thisTab ? sessionStorage : localStorage).setItem(name, value);
}
function credentials() {
  const session = read(SESSION);
  // Header values can only hold plain characters. A key with others can't be right.
  return session ? { 'X-Session': session } : { 'X-Edit-Key': encodeURI(read(KEY) ?? '') };
}
const whoAmI = async () => (await call('GET', 'me', undefined, credentials())).data;

useSignIn({
  credentials,
  async ask() {
    const now = await askWho();
    // The page was made for another role. With the same one, what isn't saved yet can still be saved.
    if (now.role !== me.role) await reload();
    me = now;
    document.querySelector('.account')?.replaceChildren(me.name);
  },
  async refused() {
    const now = await whoAmI().catch(() => me);
    if (now.role !== me.role) await reload();
  },
  unlicensed: waitForLicense,
});

/** Someone who can't solve it can sign out, so an owner can sign in here. */
function waitForLicense() {
  return solveLicense(may('support'), me.people ? [h('button', { type: 'button', onclick: signOut }, 'Sign out')] : []);
}

/** Loads the page again. Never resolves, so nothing else happens until then. */
function reload() {
  location.reload();
  return new Promise(() => {});
}

/** Finds out who this is, and asks if it isn't known. */
export async function signIn() {
  const { people } = (await call('GET', 'sign-in')).data;
  // Once there are people, a browser that remembers the edit key would let anyone in as an owner.
  if (people) localStorage.removeItem(KEY);
  try {
    if (read(SESSION) || read(KEY)) {
      me = await whoAmI();
      await waitForLicense();
      return me;
    }
  } catch (error) { if (error.status !== 401) throw error; }
  me = await askWho(read(KEY) !== null);
  await waitForLicense();
  if (!me.people) await offerFirstOwner();
  return me;
}

/** Asks for a name and password, or for the edit key when there are no people. Resolves with who it is. */
async function askWho(wasWrong = false) {
  for (let way = null; ;) {
    way ??= (await call('GET', 'sign-in')).data.people ? 'password' : 'only-key';
    const result = await openDialog(way === 'password' ? 'Sign in' : way === 'code' ? 'Support code' : 'Edit key', close => FORMS[way](close, wasWrong));
    if (result?.who) return result.who;
    // There is nothing to see without signing in, so closing the window starts over.
    way = result?.way ?? null;
  }
}

const input = (label, props) => { const box = h('input', { required: true, ...props }); return [box, h('label', { class: 'field wide' }, h('span', {}, label), box)]; };

/** A window that signs in, or says why that didn't work. */
function signInForm({ message, fields, focus, button, others = [], enter }, close, problem = '') {
  const note = h('p', { class: 'bad', role: 'status' }, problem);
  const submit = h('button', { class: 'primary' }, button);
  focus.autofocus = true;
  return h('form', { class: 'sign-in', onsubmit: async event => {
    event.preventDefault();
    submit.disabled = true;
    note.textContent = '';
    try {
      await enter();
      close({ who: await whoAmI() });
    } catch (error) {
      note.textContent = error.message;
      submit.disabled = false;
      focus.select();
    }
  } },
    message && h('p', {}, message), fields, note,
    h('div', { class: 'actions' }, others.map(([label, way]) => h('button', { type: 'button', onclick: () => close({ way }) }, label)), h('span', { class: 'space' }), submit));
}

const enterKey = (box, thisTab) => async () => {
  keep(KEY, box.value.trim(), { thisTab });
  try { await whoAmI(); } catch (error) {
    forget();
    throw error.status === 401 ? new Error("That key didn't work. Try again.") : error;
  }
};
const enterSession = async (request, options) => keep(SESSION, (await call('POST', 'sign-in', request)).data.session, options);

const FORMS = {
  'only-key'(close, wasWrong) {
    const [key, field] = input('Edit key', { type: 'password' });
    return signInForm({ message: 'Enter the key from when the board server was set up.', fields: field, focus: key, button: 'Open the editor', enter: enterKey(key, false) }, close, wasWrong ? 'The key this browser had no longer works.' : '');
  },
  key(close) {
    const [key, field] = input('Edit key', { type: 'password' });
    return signInForm({ message: 'The key from when the board server was set up opens everything, also when a password is lost. This browser forgets it when you close the tab.', fields: field, focus: key, button: 'Open the editor', others: [['Back', 'password']], enter: enterKey(key, true) }, close);
  },
  password(close) {
    const [name, nameField] = input('Name', { autocomplete: 'username', spellcheck: false });
    const [password, passwordField] = input('Password', { type: 'password', autocomplete: 'current-password' });
    return signInForm({ message: 'An owner can give you a name and password, or a new password.', fields: [nameField, passwordField], focus: name, button: 'Sign in', others: [['Use the edit key', 'key'], ['Use a support code', 'code']],
      enter: () => enterSession({ name: name.value, password: password.value }) }, close);
  },
  code(close) {
    const [code, field] = input('Code', { autocomplete: 'off', spellcheck: false, placeholder: 'ABCD-EFGH' });
    // Support often works on a computer of the store, so nothing may stay behind there.
    return signInForm({ message: 'An owner gets this code with Allow support, in the People window. It works once.', fields: field, focus: code, button: 'Sign in', others: [['Back', 'password']],
      enter: () => enterSession({ code: code.value }, { thisTab: true }) }, close);
  },
};

const newPassword = label => input(label, { type: 'password', autocomplete: 'new-password', minLength: 8, maxLength: 200, title: 'At least 8 characters' });

/** Makes the first owner, and signs in as that one. Resolves with true if there is one now. */
export function createFirstOwner({ message, later }) {
  return openDialog('Make your own sign-in', close => {
    const [name, nameField] = input('Your name', { autocomplete: 'username', maxLength: 40, spellcheck: false, autofocus: true });
    const [password, passwordField] = newPassword('Password');
    const note = h('p', { class: 'bad', role: 'status' });
    return h('form', { class: 'sign-in', onsubmit: async event => {
      event.preventDefault();
      try {
        await api('POST', 'people', { name: name.value, password: password.value, role: 'owner' });
        await enterSession({ name: name.value, password: password.value });
        me = await whoAmI();
        close(true);
      } catch (error) { note.textContent = error.message; }
    } },
      h('p', {}, message),
      nameField, passwordField,
      h('p', { class: 'quiet' }, 'At least 8 characters. From then on, everyone signs in with a name and password. The edit key keeps working for you, so keep it in a safe place.'),
      note,
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => close() }, later), h('button', { class: 'primary' }, 'Make me the owner')));
  });
}

const offerFirstOwner = () => createFirstOwner({ later: 'Not now', message: 'Give yourself a name and password, and you can add others who may only change prices, for example. Without it, everyone uses the edit key, and it opens everything. You can also do this later, with People.' });

export async function signOut() {
  await call('POST', 'sign-out', undefined, credentials()).catch(() => {});
  forget();
  await reload();
}

function changePassword() {
  return openDialog('Change your password', close => {
    const [before, beforeField] = input('Current password', { type: 'password', autocomplete: 'current-password', autofocus: true });
    const [after, afterField] = newPassword('New password');
    const note = h('p', { class: 'bad', role: 'status' });
    return h('form', { class: 'sign-in', onsubmit: async event => {
      event.preventDefault();
      try { await api('POST', 'me/password', { before: before.value, after: after.value }); close(true); } catch (error) { note.textContent = error.message; }
    } },
      beforeField, afterField,
      h('p', { class: 'quiet' }, 'At least 8 characters. Your other browsers are signed out.'),
      note,
      h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'primary' }, 'Change it')));
  });
}

/** The button with someone's name, to sign out or change the password. Nothing when there is only the edit key. @param before runs first, to save what's open */
export function accountButton(before = async () => {}) {
  if (!me.people) return null;
  return h('button', { class: 'account', title: 'Sign out, or change your password', onclick: () => openDialog(me.name, close => {
    const note = h('p', { role: 'status' });
    return [
      h('p', {}, me.isPerson ? `You're signed in as ${ROLES[me.role]}.` : me.role === 'support' ? 'You have access as support, until the owner ends it or the 24 hours are over.' : "You're signed in with the edit key, as an owner."),
      note,
      h('div', { class: 'actions' },
        h('button', { onclick: () => close() }, 'Close'),
        me.isPerson && h('button', { onclick: async () => { if (await changePassword()) note.textContent = 'Your password is changed.'; } }, 'Change password'),
        h('button', { class: 'primary', onclick: async () => {
          try { await before(); } catch (error) { note.className = 'bad'; note.textContent = `Your last change isn't saved. ${error.message}`; return; }
          await signOut();
        } }, 'Sign out')),
    ];
  }) }, me.name);
}
