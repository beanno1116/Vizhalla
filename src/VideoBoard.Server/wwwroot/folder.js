import { api } from './api.js';
import { askDialog, confirmDialog, h, openDialog } from './dom.js';
import { keyOf } from './fill.js';
import { may } from './signin.js';

const date = value => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const price = value => value == null ? '(empty)' : value.toFixed(2);
const FIELDS = [['code', 'UPC or code'], ['name', 'Name'], ['category', 'Category'], ['price', 'Price'], ['price quantity', 'Quantity for that price'], ['sale price', 'Sale price'], ['sale price quantity', 'Quantity for the sale price'], ['sale start', 'Sale starts'], ['sale end', 'Sale ends'], ['size', 'Size'], ['description', 'Description']];
const label = field => FIELDS.find(([id]) => keyOf(id) === keyOf(field))?.[1] ?? field;

/** Runs something from a button and shows what went wrong. */
const attempt = (say, action) => async event => {
  const button = event.currentTarget;
  button.disabled = true;
  say('');
  try { await action(); } catch (error) { say(error.message, true); }
  button.disabled = false;
};
function statusLine() {
  const note = h('p', { role: 'status' });
  return { note, say: (text, bad = false) => { note.textContent = text; note.className = bad ? 'bad' : ''; } };
}

/** What the button that opens the item list says when a price file needs someone. Null if none does. */
export const attention = ({ waiting, failed, problem }) =>
  waiting.length ? { text: 'Prices to check', why: `${waiting[0].file} waits for your OK` }
    : failed.length || problem ? { text: 'Import failed', why: problem ?? `${failed.at(-1)} isn't imported` } : null;

/** Lines above the item list about price files that need someone. Empty as long as everything goes well. @param imported runs after someone let a file through */
export function folderNews(customFields, imported) {
  const news = h('div', { class: 'folder-news' });
  const { note, say } = statusLine();
  const draw = ({ waiting, failed, problem }) => news.replaceChildren(...[
    ...waiting.map(file => h('p', {}, h('b', {}, file.file), ` waits for your OK: ${count(file.toCheck, 'thing')} to check. `,
      h('button', { class: 'small', onclick: attempt(say, async () => {
        const done = await lookAt(file.id);
        await load();
        if (done) await imported(done);
      }) }, 'Look at it'))),
    problem && h('p', { class: 'bad' }, `Import from a folder: ${problem}`),
    failed.length > 0 && h('p', {}, h('span', { class: 'bad' }, `Not imported: ${failed.join(', ')}. `),
      h('button', { class: 'small', onclick: attempt(say, async () => { await showFolder(customFields); await load(); }) }, 'See why'), ' ',
      h('button', { class: 'small', title: 'Stop showing this', onclick: attempt(say, async () => draw((await api('DELETE', 'folder-import/failed')).data)) }, 'OK, got it')),
    note,
  ].filter(Boolean));
  const load = async () => draw((await api('GET', 'folder-import')).data);
  const watch = () => {
    // Without a server there are other signs of that.
    load().catch(() => {});
    setTimeout(() => { if (news.isConnected) watch(); }, 60000);
  };
  watch();
  return { news, refresh: load };
}

/** Shows what a file that waits would do, and lets someone decide. Resolves with a line about the result, or null. */
function lookAt(id) {
  return openDialog('Check these prices', close => {
    const { note, say } = statusLine();
    const body = h('div', { class: 'import-report' });
    let tag = null;
    const list = (title, lines) => lines.length > 0 && [h('h2', {}, title), h('ul', {}, lines.slice(0, 200).map(line => h('li', {}, line)), lines.length > 200 && h('li', { class: 'quiet' }, `and ${lines.length - 200} more`))];
    const load = async () => {
      yes.disabled = true;
      const { data } = await api('GET', `folder-import/waiting/${id}`);
      const { changed, added, warnings, newFields } = data.import;
      ({ tag } = data);
      body.replaceChildren(...[
        h('p', {}, h('b', {}, data.file), `, from ${date(data.at)}. The TVs keep their prices until you decide.`),
        data.newer && h('p', { class: 'bad' }, 'Other files were imported after this one came, so it may bring back older prices.'),
        data.alarms.length > 0 && [h('h2', { class: 'bad' }, `${count(data.alarms.length, 'price')} that may be wrong`),
          h('table', { class: 'screens' }, h('thead', {}, h('tr', {}, ['Item', '', 'Now', 'In the file'].map(t => h('th', {}, t)))),
            h('tbody', {}, data.alarms.slice(0, 200).map(a => h('tr', {}, h('td', {}, a.name, ' ', h('span', { class: 'quiet' }, a.id)), h('td', { class: 'quiet' }, a.field), h('td', {}, price(a.from)), h('td', {}, h('b', {}, price(a.to))))))),
          data.alarms.length > 200 && h('p', { class: 'quiet' }, `and ${data.alarms.length - 200} more`)],
        data.several > 0 && h('p', { class: 'quiet' }, `${count(data.several, 'price')} in this file ${data.several === 1 ? 'is' : 'are'} for more than one, such as 3 for 5.00. To compare them, the prices above are for one.`),
        list('Please check', warnings),
        list(`Everything it changes: ${count(changed.length, 'item')}`, changed.map(item => `${item.name}: ${item.fields.map(f => `${f.field} ${f.from ?? '(empty)'} \u2192 ${f.to ?? '(empty)'}`).join(', ')}`)),
        list(count(added.length, 'new item'), added.map(item => `${item.name} (${item.id})`)),
        list(count(newFields.length, 'new field'), newFields),
      ].flat(Infinity).filter(Boolean));
      yes.disabled = false;
    };
    const yes = h('button', { class: 'primary', disabled: true, onclick: attempt(say, async () => {
      try { await api('POST', `folder-import/waiting/${id}`, { tag }); }
      catch (error) {
        // Something changed since. What's shown now is up to date, but someone has to look first.
        if (error.status === 409) await load();
        throw error;
      }
      close('The file is imported, and the new prices are on their way to the screens.');
    }) }, 'Import it anyway');
    const no = h('button', { onclick: attempt(say, async () => {
      await api('DELETE', `folder-import/waiting/${id}`);
      close('The file is not imported. It is in the folder Problems.');
    }) }, "Don't import it");
    load().catch(error => say(error.message, true));
    return [body, note, h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Decide later'), no, yes)];
  });
}

/** Lets someone match the columns of a sample file with the fields of an item. Resolves with the setup, or null. */
function matchColumns(before, customFields) {
  return openDialog('Set up the columns', close => {
    const { note, say } = statusLine();
    let file = null, report = null, choices = [];
    const own = [...customFields];
    for (const { field } of before?.match ?? []) if (!FIELDS.some(([id]) => keyOf(id) === keyOf(field)) && !own.some(name => keyOf(name) === keyOf(field))) own.push(field);
    const headings = h('input', { type: 'checkbox', checked: before?.headings ?? true, onchange: () => load(`?headings=${headings.checked}`) });
    const headingsRow = h('label', { class: 'row', hidden: true }, headings, 'The first line has the names of the columns');
    const body = h('div', { class: 'columns' });
    const saleNow = h('input', { type: 'checkbox', checked: !before?.match.some(m => keyOf(m.field) === keyOf('sale price')) || before.saleNow });
    const saleRow = h('label', { class: 'row', hidden: true, title: 'Otherwise they are only used for daily specials' }, saleNow, 'Sale prices in these files count now, until a file comes without them');
    // With dates in the file, those say when a sale is.
    const showSaleRow = () => { const has = field => choices.some(c => c.value === field); saleRow.hidden = !has('sale price') || has('sale start') || has('sale end'); };
    const use = h('button', { class: 'primary', disabled: true, onclick: () => {
      const match = report.columns.map((column, i) => ({ column: column.name, field: choices[i].value })).filter(m => m.field);
      if (!match.some(m => m.field === 'code')) { say('Choose which column has the UPC or code.', true); return; }
      const twice = match.find((m, i) => match.findIndex(o => keyOf(o.field) === keyOf(m.field)) !== i);
      if (twice) { say(`${label(twice.field)} is chosen for more than one column.`, true); return; }
      close({ match, headings: !report.isCsv || headings.checked, count: report.columns.length, saleNow: !saleRow.hidden && saleNow.checked });
    } }, 'Use these columns');
    const options = () => [h('option', { value: '' }, 'Leave out'), ...FIELDS.map(([value, name]) => h('option', { value }, name)), ...own.map(value => h('option', { value }, value)), h('option', { value: '+' }, 'A new field\u2026')];
    const chooser = column => {
      const earlier = name => before?.match.find(m => m.column.toLowerCase() === name.toLowerCase())?.field;
      // What was chosen before counts, unless this is another kind of file.
      const wanted = report.columns.some(c => earlier(c.name)) ? earlier(column.name) : column.suggested;
      const select = h('select', { 'aria-label': `What ${column.name} is` }, options());
      let last = wanted && [...FIELDS.map(([id]) => id), ...own].find(name => keyOf(name) === keyOf(wanted)) || '';
      select.value = last;
      select.addEventListener('change', async () => {
        if (select.value === '+') {
          select.value = last;
          const name = await askDialog('A new field', 'Name, such as Calories', 'Add', { message: 'Every item gets this field. Slides can show it.' });
          if (!name) return;
          const known = [...FIELDS.map(([id]) => id), ...own].find(n => keyOf(n) === keyOf(name));
          if (!known) {
            own.push(name);
            for (const other of choices) other.lastChild.before(h('option', { value: name }, name));
          }
          select.value = known ?? name;
        }
        last = select.value;
        say('');
        showSaleRow();
      });
      return select;
    };
    const load = async (query = '') => {
      if (!file) return;
      say('');
      use.disabled = true;
      try {
        report = (await api('POST', `folder-import/columns${query}`, file)).data;
        headingsRow.hidden = !report.isCsv;
        headings.checked = report.headings;
        choices = report.columns.map(chooser);
        showSaleRow();
        body.replaceChildren(h('p', { class: 'quiet' }, `${file.name} has ${count(report.items, 'item')}.`),
          h('table', { class: 'screens' }, h('thead', {}, h('tr', {}, ['In the file', 'Examples', 'On the board'].map(t => h('th', {}, t)))),
            h('tbody', {}, report.columns.map((column, i) => h('tr', {}, h('td', {}, column.name), h('td', { class: 'quiet' }, column.samples.join(', ')), h('td', {}, choices[i]))))));
        use.disabled = false;
      } catch (error) { body.replaceChildren(); say(error.message, true); }
    };
    const picker = h('input', { type: 'file', accept: '.csv,.txt,.json,.xml', 'aria-label': 'Sample file', onchange: async () => {
      [file] = picker.files;
      await load();
      picker.value = '';
    } });
    return [
      h('p', {}, 'Choose one file from the system that makes them. Then say what each column is. You do this once: every file after that is read the same way.'),
      h('p', { class: 'quiet' }, 'Nothing is imported yet.'),
      picker, headingsRow, body, saleRow, note,
      h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Cancel'), use),
    ];
  });
}

const OUTCOMES = { imported: 'Imported', waiting: 'Waits for an OK', failed: 'Not imported', rejected: 'Someone said no', replaced: 'Replaced by a newer file' };
function outcome(entry) {
  const { added, changed, skipped, screens, several } = entry;
  const details = ['imported', 'waiting'].includes(entry.outcome) && [
    added + changed === 0 ? 'no changes' : [changed && `${changed} changed`, added && `${added} new`].filter(Boolean).join(', '),
    several > 0 && `${count(several, 'price')} for more than one`,
    skipped > 0 && `${skipped} not in the list`,
    screens > 0 && `sent to ${count(screens, 'screen')}`,
  ].filter(Boolean).join(', ');
  return [h('span', { class: entry.outcome === 'failed' ? 'bad' : '' }, OUTCOMES[entry.outcome]), details && `: ${details}`,
    entry.messages?.length > 0 && h('ul', { class: 'quiet' }, entry.messages.map(m => h('li', {}, m)))];
}

/** Sets up the import from a folder, for who may do that, and shows the last files. @param customFields the store's own fields */
export function showFolder(customFields) {
  return openDialog('Import from a folder', close => {
    const { note, say } = statusLine();
    const field = (name, input) => h('label', { class: 'field' }, h('span', {}, name), input);
    const on = h('input', { type: 'checkbox' });
    const folder = h('input', { type: 'text', spellcheck: false, autocomplete: 'off', placeholder: 'C:\\PriceFiles' });
    const addNew = h('input', { type: 'checkbox' });
    const checking = h('input', { type: 'checkbox', onchange: () => { limit.disabled = !checking.checked; } });
    const limit = h('input', { type: 'number', min: 1, max: 500, required: true, 'aria-label': 'Percent' });
    const columnsText = h('p', { class: 'quiet' });
    const recent = h('div', { class: 'import-report' });
    const state = h('p', { class: 'bad', hidden: true });
    const emails = h('p', { class: 'quiet' });
    const usual = h('button', { class: 'small', onclick: () => { columns = undefined; showColumns(); say('Press Save to use the standard names.'); } }, 'Use the standard names');
    let columns;
    const showColumns = () => {
      columnsText.textContent = columns ? `Set up: ${columns.match.map(m => `${label(m.field)} is ${m.column}`).join(', ')}. Other columns are left out.${columns.saleNow ? ' Sale prices count now.' : ''}` : 'The files use the same names as Import a file: code, name, price and so on. If yours have other names, set up the columns.';
      usual.hidden = !columns;
    };
    const show = status => {
      const { settings } = status;
      on.checked = settings.on;
      folder.value = settings.folder ?? '';
      addNew.checked = settings.addNew;
      checking.checked = settings.limit > 0;
      limit.disabled = !checking.checked;
      limit.value = settings.limit || 50;
      ({ columns } = settings);
      showColumns();
      state.hidden = !status.problem;
      state.textContent = [status.problemAt && `Since ${date(status.problemAt)}:`, status.problem].filter(Boolean).join(' ');
      emails.textContent = status.emails ? 'The people under Alerts also get an email when a file fails or waits.' : 'To also get an email when a file fails or waits, set up Alerts.';
      recent.replaceChildren(h('h2', {}, 'Last files'), status.recent.length
        ? h('table', { class: 'screens' }, h('tbody', {}, status.recent.map(entry => h('tr', {}, h('td', { class: 'quiet when' }, date(entry.at)), h('td', {}, entry.file), h('td', {}, outcome(entry))))))
        : h('p', { class: 'quiet' }, 'No files yet.'));
    };
    const save = async () => {
      if (checking.checked && !limit.reportValidity()) return;
      const settings = { on: on.checked, folder: folder.value, addNew: addNew.checked, limit: checking.checked ? Number(limit.value) : 0, columns };
      let status;
      try { status = (await api('PUT', 'folder-import', { settings })).data; }
      catch (error) {
        if (error.status !== 409) throw error;
        if (!await confirmDialog('Import the files that are there now?', error.message, 'Import them too')) return;
        status = (await api('PUT', 'folder-import', { settings, alsoExisting: true })).data;
      }
      show(status);
      say(on.checked ? 'Saved. Files in this folder are imported one to two minutes after they come.' : 'Saved. No files are imported from a folder.');
    };
    api('GET', 'folder-import').then(({ data }) => show(data)).catch(error => say(error.message, true));
    const setUp = may('support') && [
      h('label', { class: 'row' }, on, 'Import the files in this folder by itself'),
      field('Folder', folder),
      h('p', { class: 'quiet' }, 'On the computer of the board server, or a shared folder such as \\\\computer\\folder. CSV, JSON and XML files are imported, and the new prices go straight to the TVs. Finished files move to Done, and files with a mistake to Problems.'),
      h('h2', {}, 'Columns'), columnsText,
      h('div', { class: 'row' }, h('button', { class: 'small', onclick: attempt(say, async () => {
        const chosen = await matchColumns(columns, customFields);
        if (chosen) { columns = chosen; showColumns(); say('Press Save to use these columns.'); }
      }) }, 'Set up the columns'), usual),
      h('h2', {}, 'Checks'),
      h('label', { class: 'row' }, checking, 'Wait for my OK when a price changes by more than', limit, '%'),
      h('p', { class: 'quiet' }, 'A price that becomes zero or empty also waits. This catches a misplaced decimal before customers see it.'),
      h('label', { class: 'row' }, addNew, "Add items that aren't in the list yet"),
      emails,
    ];
    return h('div', { class: 'folder' }, ...[setUp, state, note, recent,
      h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Close'), setUp && h('button', { class: 'primary', onclick: attempt(say, save) }, 'Save'))].flat().filter(Boolean));
  });
}
