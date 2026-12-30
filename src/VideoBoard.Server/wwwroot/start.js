import { h, openDialog } from './dom.js';
import { signIn } from './signin.js';

// The editor itself only loads for someone who may use it.
try {
  const { role } = await signIn();
  await import(role === 'prices' ? './prices.js' : './editor.js');
} catch (error) {
  console.error(error);
  await openDialog("That didn't work", () => [h('p', {}, error.message), h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: () => location.reload() }, 'Try again'))]);
}
