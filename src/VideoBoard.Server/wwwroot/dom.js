/** Makes an element. Properties starting with "on" are event handlers. */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value == null) continue;
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (name === 'class') node.className = value;
    else if (name in node && name !== 'list') node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.flat(Infinity).filter(child => child != null && child !== false));
  return node;
}

/** Shows a dialog and resolves with what `close` was called with, or null if it was dismissed. */
export function openDialog(title, build) {
  return new Promise(resolve => {
    let result = null;
    const dialog = h('dialog', { 'aria-label': title, onclose: () => { dialog.remove(); resolve(result); } }, h('h1', {}, title));
    const close = value => { result = value ?? null; dialog.close(); };
    dialog.append(...[build(close, dialog)].flat().filter(child => child != null && child !== false));
    document.body.append(dialog);
    dialog.showModal();
  });
}

export const confirmDialog = (title, message, action) => openDialog(title, close => [
  h('p', {}, message),
  h('div', { class: 'actions' },
    h('button', { onclick: () => close() }, 'Cancel'),
    h('button', { class: 'primary', onclick: () => close(true) }, action)),
]);

export const askDialog = (title, label, action, { value = '', type = 'text', message } = {}) => openDialog(title, close => {
  const input = h('input', { type, value, required: true, autofocus: true });
  return h('form', { onsubmit: event => { event.preventDefault(); close(input.value.trim() || null); } },
    message && h('p', {}, message),
    h('label', { class: 'field wide' }, h('span', {}, label), input),
    h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => close() }, 'Cancel'), h('button', { class: 'primary' }, action)));
});
