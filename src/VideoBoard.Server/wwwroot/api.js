import { askDialog } from './dom.js';

const KEY = 'board-edit-key';
let asking = null;

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** Calls the board server. Asks for the edit key when it's missing or wrong. */
export async function api(method, path, body, headers = {}) {
  for (;;) {
    const key = localStorage.getItem(KEY);
    const isFile = body instanceof Blob;
    let response;
    try {
      // Header values can only hold plain characters. A key with others can't be right.
      response = await fetch(`/api/${path}`, {
        method,
        headers: { 'X-Edit-Key': encodeURI(key ?? ''), ...(body && !isFile ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body === undefined || isFile ? body : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, "Can't reach the board server.");
    }
    if (response.status === 401) {
      // Several calls can fail at once. Only ask once.
      asking ??= askForKey(key !== null).finally(() => { asking = null; });
      await asking;
      continue;
    }
    if (!response.ok) {
      const problem = await response.json().catch(() => null);
      throw new ApiError(response.status, problem?.errors?.join(' ') ?? `The server answered ${response.status}.`);
    }
    const data = response.status === 204 ? null : await response.json();
    return { data, tag: response.headers.get('ETag') };
  }
}

async function askForKey(wasWrong) {
  let key = null;
  while (!key) key = await askDialog('Edit key', 'Edit key', 'Open the editor', {
    type: 'password',
    message: wasWrong ? "That key didn't work. Try again." : 'Enter the key from when the board server was set up.',
  });
  localStorage.setItem(KEY, key);
}

export const mediaUrl = id => `/media/${id}`;
export const isVideo = id => /\.(mp4|webm)$/.test(id);
export const isFont = id => /\.(woff2?|ttf|otf)$/.test(id);
export const upload = async file => (await api('POST', 'media', file, { 'X-File-Name': encodeURIComponent(file.name ?? '') })).data;

/** Turns a name into an id that isn't taken. */
export function idFrom(name, taken, fallback) {
  const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || fallback;
  // Windows reserves names such as "con" and "lpt1".
  const safe = /^(con|prn|aux|nul|com\d|lpt\d)$/.test(base) ? `${base}-1` : base;
  let id = safe;
  for (let n = 2; taken.includes(id); n++) id = `${safe}-${n}`;
  return id;
}
