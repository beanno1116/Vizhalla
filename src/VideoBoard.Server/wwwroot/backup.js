import { api } from './api.js';
import { confirmDialog, h, openDialog } from './dom.js';

const date = value => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const size = bytes => bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listed = names => names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '');

/** Makes and restores backups. */
export function showBackup() {
  return openDialog('Backup and restore', close => {
    const note = h('p', { role: 'status' });
    const say = (text, bad = false) => { note.textContent = text; note.className = bad ? 'bad' : ''; };
    const last = h('p', { class: 'quiet' });
    const undoRow = h('div', { class: 'row', hidden: true });
    const found = h('div', { class: 'import-report' });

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
    const refresh = async () => {
      const { data } = await api('GET', 'backup');
      last.textContent = data.last ? `The last backup was made on ${date(data.last)}.` : 'No backup has been made yet.';
      undoRow.hidden = !data.canUndo;
      undoRow.replaceChildren(h('span', { class: 'quiet' }, data.canUndo ? `Last restore: ${date(data.canUndo)}` : ''), h('button', { class: 'small', onclick: busy('Going back\u2026', async () => {
        if (!await confirmDialog('Undo the last restore?', 'Decks, items, specials and screens go back to how they were just before it. Changes made since then are lost.', 'Undo the restore')) return;
        await api('POST', 'restore/undo');
        await done('Everything is back to how it was before the restore.');
      }) }, 'Undo it'));
    };
    const done = async text => {
      found.replaceChildren();
      await refresh();
      say(`${text} The screens keep what they show until you deploy.`);
    };

    const make = h('button', { class: 'primary', onclick: busy('Making the backup\u2026', async () => {
      const { data } = await api('POST', 'backup');
      h('a', { href: `/backup/${data.id}`, download: data.name }).click();
      await refresh();
      say(`${data.name} (${size(data.size)}) is downloading. Keep it somewhere else than on this computer.`);
    }) }, 'Download a backup');

    const line = (name, part) => [
      part.added.length > 0 && h('li', {}, `${count(part.added.length, `new ${name}`)}: ${listed(part.added)}`),
      part.changed.length > 0 && h('li', {}, `${count(part.changed.length, name)} changed: ${listed(part.changed)}`),
      part.removed.length > 0 && h('li', { class: 'bad' }, `${count(part.removed.length, name)} removed: ${listed(part.removed)}`),
    ];
    const describe = plan => {
      const lines = [...line('deck', plan.decks), ...line('item', plan.items), ...line('special', plan.specials), ...line('screen', plan.screens)].filter(Boolean);
      return lines.length ? h('ul', {}, lines) : h('p', { class: 'quiet' }, 'Nothing would change.');
    };
    const choose = report => {
      const choice = (title, text, plan, label, replace) => h('section', { class: 'piece', 'aria-label': title }, h('b', {}, title), h('p', { class: 'quiet' }, text), describe(plan),
        h('div', { class: 'row' }, h('button', { onclick: busy('Restoring\u2026', async () => {
          if (replace && !await confirmDialog('Replace everything here?', 'Decks, items, specials and screens become those of the backup. You can undo it afterwards.', 'Replace everything')) return;
          await api('POST', `restore/${report.id}?replace=${replace}`);
          await done(replace ? 'The backup is restored.' : 'What was missing is added.');
        }) }, label)));
      found.replaceChildren(
        h('p', {}, h('b', {}, `Backup of ${date(report.info.createdAt)}`), ` from ${report.info.computer}: ${count(report.decks, 'deck')}, ${count(report.items, 'item')}, ${count(report.specials, 'special')}, ${count(report.screens, 'screen')} and ${count(report.media, 'file')} (${size(report.mediaSize)}).`),
        ...(report.missingMedia ? [h('p', { class: 'bad' }, `${count(report.missingMedia, 'picture, video or font', 'pictures, videos or fonts')} that the decks use ${report.missingMedia === 1 ? "isn't" : "aren't"} in it.`)] : []),
        choice('Replace everything', 'For a new or broken board server: it becomes like the backup.', report.replace, 'Replace everything', true),
        choice("Add what isn't here yet", 'For another store: nothing that is here changes, and screens are left alone. A deck that differs comes in under another name.', report.add, 'Add', false));
    };
    const picker = h('input', { type: 'file', accept: '.zip', 'aria-label': 'Backup file', onchange: async () => {
      const [file] = picker.files;
      if (!file) return;
      say('');
      picker.disabled = true;
      found.replaceChildren(h('p', { class: 'quiet' }, `Checking ${file.name}\u2026`));
      try { choose((await api('POST', 'restore', file)).data); }
      catch (error) { found.replaceChildren(); say(error.message, true); }
      picker.disabled = false;
      picker.value = '';
    } });

    refresh().catch(error => say(error.message, true));
    return [
      h('h2', {}, 'Backup'),
      h('p', {}, 'One file with all decks, schedules, items, specials, screens, pictures, videos and fonts. The edit key is not in it.'),
      h('div', { class: 'row' }, make), last,
      h('h2', {}, 'Restore'),
      h('p', {}, 'Choose a backup. You see what it would do before anything changes.'),
      picker, found, undoRow, note,
      h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Close')),
    ];
  });
}
