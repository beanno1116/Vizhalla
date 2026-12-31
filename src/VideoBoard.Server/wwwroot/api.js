let signIn = null, asking = null, solving = null, onRefused = async () => {};

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** @param handlers `credentials` gives the headers that say who this is, `ask` signs in again, and `refused` runs when something isn't allowed, and `unlicensed` waits until the license is valid again */
export function useSignIn(handlers) {
  signIn = handlers;
  onRefused = handlers.refused;
}

/** Calls the board server once. A missing or ended sign-in is an error like any other. */
export async function call(method, path, body, headers = {}) {
  const isFile = body instanceof Blob;
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: { ...(body && !isFile ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined || isFile ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the board server.");
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new ApiError(response.status, problem?.errors?.join(' ') ?? `The server answered ${response.status}.`);
  }
  const data = response.status === 204 ? null : await response.json();
  return { data, tag: response.headers.get('ETag') };
}

/** Calls the board server as whoever is signed in. Asks to sign in when that's needed. */
export async function api(method, path, body, headers = {}) {
  for (;;) {
    try { return await call(method, path, body, { ...signIn.credentials(), ...headers }); }
    catch (error) {
      if (error.status === 403) await onRefused();
      if (error.status === 402) {
        // What was being saved goes on once the license is valid, so nothing is lost.
        solving ??= signIn.unlicensed().finally(() => { solving = null; });
        await solving;
        continue;
      }
      if (error.status !== 401) throw error;
      // Several calls can fail at once. Only ask once.
      asking ??= signIn.ask().finally(() => { asking = null; });
      await asking;
    }
  }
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
