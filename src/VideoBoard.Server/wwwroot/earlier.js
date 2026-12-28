import { api } from './api.js';
import { h, openDialog } from './dom.js';
import { allItems, loadItems, specials } from './items.js';

const date = value => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const day = value => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// Screens that were deployed together have the same time, unless a version from before 1.1.3 did it.
const TOGETHER_MS = 5000;

/**
 * Puts earlier slides back on screens. Resolves with the names of the screens that went back, or null.
 * @param preview plays what a screen would show, given a source for program.js, the name of the screen and a caption
 * @param addDeck saves a new deck and opens it, given its name and the deck
 */
export async function undoDeploy({ preview, addDeck }) {
  const screens = (await api('GET', 'earlier-deploys')).data;
  const able = screens.filter(s => s.earlier.some(e => !e.missingMedia));
  if (!able.length) {
    await openDialog('Undo a deploy', close => [
      h('p', {}, screens.length ? "There is nothing to go back to yet. From your next deploy on, the slides that it replaces are kept here." : 'Nothing has been deployed yet.'),
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => close() }, 'OK')),
    ]);
    return null;
  }
  const latest = Math.max(...screens.map(s => Date.parse(s.current.deployedAt)));
  const chosen = new Set(able.filter(s => latest - Date.parse(s.current.deployedAt) < TOGETHER_MS).map(s => s.screenId));
  const target = new Map(able.map(s => [s.screenId, s.earlier.find(e => !e.missingMedia)]));

  return openDialog('Undo a deploy', close => {
    const note = h('p', { role: 'status' });
    const go = h('button', { class: 'primary' });
    const label = () => { go.disabled = !chosen.size; go.textContent = `Go back on ${count(chosen.size, 'screen')}`; };
    const attempt = action => async event => {
      const button = event.currentTarget;
      note.className = note.textContent = '';
      button.disabled = true;
      try { await action(); } catch (error) { note.className = 'bad'; note.textContent = error.message; }
      button.disabled = false;
      label();
    };
    const slidesOf = async screen => (await api('GET', `earlier-deploys/${screen.screenId}/${target.get(screen.screenId).id}`)).data;
    const describe = e => [e.deck, count(e.slides, 'slide'), e.others.length && `and ${e.others.join(', ')} at certain times`].filter(Boolean).join(', ');
    const row = screen => {
      const { screenId, name, current, earlier } = screen;
      const from = h('div', { class: 'quiet' }, `Now: ${describe(current)}. Deployed ${date(current.deployedAt)}.`);
      const usable = target.has(screenId);
      const box = h('input', { type: 'checkbox', checked: chosen.has(screenId), disabled: !usable, 'aria-label': `Go back on ${name}`, onchange: () => { if (box.checked) chosen.add(screenId); else chosen.delete(screenId); label(); } });
      return h('tr', { 'data-screen': screenId },
        h('td', {}, box),
        h('td', {}, name, from),
        h('td', {}, earlier.length ? h('select', { 'aria-label': `Earlier slides for ${name}`, disabled: !usable, onchange: event => {
          target.set(screenId, earlier.find(e => e.id === event.target.value));
          // Choosing one says enough.
          box.checked = true;
          chosen.add(screenId);
          label();
        } }, earlier.map(e => h('option', { value: e.id, disabled: e.missingMedia > 0, selected: e === target.get(screenId) }, `${date(e.deployedAt)}: ${describe(e)}${e.missingMedia ? ' (a file in it was deleted)' : ''}`))) : h('span', { class: 'quiet' }, 'Nothing earlier'),
        usable && h('div', { class: 'earlier-buttons' },
          h('button', { class: 'small', 'aria-label': `Preview the earlier slides for ${name}`, title: 'What the screen would show now', onclick: attempt(async () => {
            const { decks, deckId, schedule } = await slidesOf(screen);
            await loadItems();
            preview({ decks, deckId, schedule, items: allItems(), specials: specials() }, name);
          }) }, 'Preview'), ' ',
          h('button', { class: 'small', 'aria-label': `Copy the earlier slides for ${name} to the editor`, title: 'Makes a new deck of these slides, to work on. The screen stays as it is.', onclick: attempt(async () => {
            const { decks, deckId, deployedAt } = await slidesOf(screen);
            const made = [];
            // The usual deck comes last, so that's the one that's open afterwards.
            for (const id of [...Object.keys(decks).filter(id => id !== deckId), deckId]) {
              const copy = `${decks[id].name || id}, ${day(deployedAt)}`;
              await addDeck(copy, { ...decks[id], name: copy });
              made.push(`"${copy}"`);
            }
            note.textContent = `${made.join(' and ')} ${made.length === 1 ? 'is a new deck' : 'are new decks'} in the editor now.`;
          }) }, 'Copy to the editor'))));
    };
    go.addEventListener('click', attempt(async () => {
      const picked = able.filter(s => chosen.has(s.screenId));
      await api('POST', 'earlier-deploys', { screens: Object.fromEntries(picked.map(s => [s.screenId, target.get(s.screenId).id])) });
      close(picked.map(s => s.name));
    }));
    label();
    return [
      h('p', {}, 'The screens show their earlier slides again, with the prices, specials and sold out items of now.'),
      h('table', { class: 'screens earlier' }, h('thead', {}, h('tr', {}, ['', 'Screen', 'Go back to'].map(t => h('th', {}, t)))), h('tbody', {}, screens.map(row))),
      h('p', { class: 'quiet' }, "Your decks in the editor don't change. The next deploy sends them as they are there."),
      note,
      h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Cancel'), go),
    ];
  });
}

/** Lists the deleted decks. Resolves with the id of the one that was brought back, or null. */
export const recoverDeck = deleted => openDialog('Deleted decks', close => {
  const note = h('p', { role: 'status' });
  return [
    h('p', {}, 'A deck stays here for 90 days after it was deleted.'),
    h('table', { class: 'screens' }, h('tbody', {}, deleted.map(deck => h('tr', {},
      h('td', {}, deck.screenShape === '9:16' ? `${deck.name} (upright)` : deck.name, h('div', { class: 'quiet' }, `${count(deck.slides, 'slide')}. Deleted ${date(deck.deletedAt)}, kept until ${day(deck.keptUntil)}.`),
        deck.missingMedia > 0 && h('div', { class: 'bad to-check' }, `${count(deck.missingMedia, 'picture, video or font', 'pictures, videos or fonts')} in it ${deck.missingMedia === 1 ? 'was' : 'were'} deleted. Replace ${deck.missingMedia === 1 ? 'it' : 'them'} before you deploy.`)),
      h('td', {}, h('button', { 'aria-label': `Bring back ${deck.name}`, onclick: async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try { close((await api('POST', `deleted-decks/${deck.id}`)).data.id); }
        catch (error) { note.className = 'bad'; note.textContent = error.message; button.disabled = false; }
      } }, 'Bring back')))))),
    note,
    h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Cancel')),
  ];
});
