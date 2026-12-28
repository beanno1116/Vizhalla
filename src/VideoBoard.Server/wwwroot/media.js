import { api, isFont, isVideo, mediaUrl, upload } from './api.js';
import { confirmDialog, h, openDialog } from './dom.js';
import { fontStyle, loadFonts, uploadedFonts } from './fonts.js';

const KINDS = {
  image: { title: 'Choose an image', accept: '.png,.jpg,.jpeg,.gif,.webp', has: id => !isVideo(id) && !isFont(id) },
  video: { title: 'Choose a video', accept: '.mp4,.webm', has: isVideo },
  gif: { title: 'Choose a GIF', accept: '.gif', has: id => id.endsWith('.gif') },
  font: { title: 'Choose a font', accept: '.woff2,.woff,.ttf,.otf', has: isFont },
  any: { title: 'Choose a picture or video', accept: '.png,.jpg,.jpeg,.gif,.webp,.mp4,.webm', has: id => !isFont(id) },
};

/** Lets someone pick an uploaded file, add a new one or delete old ones. Resolves with the file, or null. */
export async function chooseMedia(name = 'any') {
  const kind = KINDS[name];
  const item = await openDialog(kind.title, close => {
    const list = h('div', { class: 'library' }, h('p', {}, 'Loading\u2026'));
    const note = h('p', { role: 'status' });
    const say = (text, bad = false) => { note.textContent = text; note.className = bad ? 'bad' : 'quiet'; };
    const picker = h('input', { type: 'file', accept: kind.accept, 'aria-label': 'Upload a file', onchange: async () => {
      const [file] = picker.files;
      if (!file) return;
      say(`Uploading ${file.name}\u2026`);
      picker.disabled = true;
      try {
        const uploaded = await upload(file);
        if (kind.has(uploaded.id)) return close(uploaded);
        say("That file is a different type than what's needed here.", true);
      } catch (error) { say(error.message, true); }
      picker.disabled = false;
      picker.value = '';
    } });
    const sampleOf = item => {
      if (isVideo(item.id)) return h('video', { src: mediaUrl(item.id), preload: 'metadata', muted: true });
      if (!isFont(item.id)) return h('img', { src: mediaUrl(item.id), loading: 'lazy', alt: '' });
      const text = h('span', { class: 'font-sample' }, 'Menu 12.99');
      const font = uploadedFonts().find(f => f.mediaId === item.id);
      if (font) text.style.fontFamily = fontStyle(font);
      return text;
    };
    const tile = item => {
      const label = item.name ?? `Uploaded ${isVideo(item.id) ? 'video' : isFont(item.id) ? 'font' : 'image'}`;
      const node = h('div', { class: 'tile' },
        h('button', { 'aria-label': `Use ${label}`, onclick: () => close(item) }, sampleOf(item)),
        h('div', { class: 'tile-row' }, h('span', { title: label }, label),
          h('button', { class: 'small danger', 'aria-label': `Delete ${label}`, onclick: async () => {
            // A file that's still in use can't be deleted at all. The server says so afterwards.
            const lost = await api('GET', `media/${item.id}/lost`).then(r => r.data, () => []);
            if (!await confirmDialog('Delete this file?', `${label} will be gone from the board server.${lost.length ? ` It's also in ${lost.join(', ')}, which you can't fully bring back without it.` : ''}`, 'Delete')) return;
            try { await api('DELETE', `media/${item.id}`); node.remove(); say(`${label} is deleted.`); }
            catch (error) { say(error.message, true); }
          } }, 'Delete')));
      return node;
    };
    api('GET', 'media').then(({ data }) => {
      const items = data.filter(item => kind.has(item.id));
      list.replaceChildren(...items.map(tile));
      if (!items.length) list.append(h('p', { class: 'quiet' }, 'Nothing uploaded yet.'));
    }, error => say(error.message, true));
    return [list, h('h2', {}, 'Upload a new one'), picker, note, h('div', { class: 'actions' }, h('button', { onclick: () => close() }, 'Cancel'))];
  });
  if (name === 'font') await loadFonts();
  return item;
}
