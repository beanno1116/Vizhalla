import { api } from './api.js';
import { syncFonts } from './fonts.js';

const SAVE_AFTER_MS = 800;
const RETRY_MS = 5000;

/**
 * The open deck, what is selected, undo history and saving.
 * Events: "change" when anything shown has changed (detail.origin says who did it), "status" when saving state changes,
 * "conflict" when someone else saved the same deck.
 */
export class DeckStore extends EventTarget {
  deck = null;
  deckId = null;
  slideId = null;
  selection = new Set();
  status = { state: 'saved', message: '' };
  #tag = null;
  #undo = [];
  #redo = [];
  #lastKey = null;
  #lastTime = 0;
  #edits = 0;
  #saved = 0;
  #timer = 0;
  #saving = Promise.resolve();

  get slide() { return this.deck?.slides.find(s => s.id === this.slideId) ?? null; }
  get selected() { return this.slide?.elements.filter(e => this.selection.has(e.id)) ?? []; }
  get dirty() { return this.#edits !== this.#saved; }
  get canUndo() { return this.#undo.length > 0; }
  get canRedo() { return this.#redo.length > 0; }

  async open(id) {
    const { data, tag } = await api('GET', `decks/${id}`);
    this.#load(id, data, tag);
  }

  async create(id, deck) {
    const { tag } = await api('PUT', `decks/${id}`, deck, { 'If-None-Match': '*' });
    this.#load(id, deck, tag);
  }

  close() { this.#load(null, null, null); }

  #load(id, deck, tag) {
    clearTimeout(this.#timer);
    Object.assign(this, { deckId: id, deck, slideId: deck?.slides[0]?.id ?? null, selection: new Set() });
    this.#tag = tag;
    this.#undo = [];
    this.#redo = [];
    this.#lastKey = null;
    this.#saved = this.#edits;
    this.#setStatus('saved');
    this.#emit();
  }

  select(ids, { slideId = this.slideId } = {}) {
    this.slideId = slideId;
    this.selection = new Set(ids);
    this.#lastKey = null;
    this.#emit();
  }

  /** These ids plus those of everything they're locked together with. */
  withLocked(ids) {
    const wanted = new Set(ids);
    const elements = this.slide?.elements ?? [];
    const groups = new Set(elements.filter(e => e.group && wanted.has(e.id)).map(e => e.group));
    return new Set([...wanted, ...elements.filter(e => groups.has(e.group)).map(e => e.id)]);
  }

  /**
   * Edits the deck through `edit`. Edits with the same key in quick succession undo as one step,
   * so typing a word or dragging a slider isn't dozens of steps.
   */
  change(edit, { key = null, origin = null } = {}) {
    const now = Date.now();
    if (key === null || key !== this.#lastKey || now - this.#lastTime > 1500) {
      this.#undo.push(this.#snapshot());
      if (this.#undo.length > 200) this.#undo.shift();
    }
    this.#lastKey = key;
    this.#lastTime = now;
    this.#redo = [];
    edit(this.deck);
    syncFonts(this.deck);
    this.#edited(origin);
  }

  undo() { this.#step(this.#undo, this.#redo); }
  redo() { this.#step(this.#redo, this.#undo); }

  #step(from, to) {
    const target = from.pop();
    if (!target) return;
    to.push(this.#snapshot());
    this.#lastKey = null;
    Object.assign(this, { deck: target.deck, slideId: target.slideId, selection: new Set(target.selection) });
    this.#edited(null);
  }

  #snapshot() { return { deck: structuredClone(this.deck), slideId: this.slideId, selection: [...this.selection] }; }

  #edited(origin) {
    this.#edits++;
    this.#setStatus('waiting');
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.save().catch(() => {}), SAVE_AFTER_MS);
    this.#emit(origin);
  }

  /** Saves what's there now. Rejects if it can't be saved. */
  save({ overwrite = false } = {}) {
    clearTimeout(this.#timer);
    // One at a time, so an older save can't land after a newer one.
    return this.#saving = this.#saving.catch(() => {}).then(() => this.#saveNow(overwrite));
  }

  async #saveNow(overwrite) {
    if (!this.deckId || (!this.dirty && !overwrite)) return;
    const { deckId } = this;
    const edits = this.#edits;
    this.#setStatus('saving');
    try {
      const { tag } = await api('PUT', `decks/${deckId}`, this.deck, overwrite ? {} : { 'If-Match': this.#tag });
      if (this.deckId !== deckId) return;
      this.#tag = tag;
      this.#saved = edits;
      this.#setStatus(this.dirty ? 'waiting' : 'saved');
    } catch (error) {
      this.#setStatus('failed', error.message);
      if (error.status === 412) this.dispatchEvent(new Event('conflict'));
      else if (error.status === 0) this.#timer = setTimeout(() => this.save().catch(() => {}), RETRY_MS);
      throw error;
    }
  }

  #setStatus(state, message = '') {
    this.status = { state, message };
    this.dispatchEvent(new Event('status'));
  }

  #emit(origin = null) { this.dispatchEvent(new CustomEvent('change', { detail: { origin } })); }
}

export function newId(prefix, taken) {
  let n = 1;
  while (taken.includes(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}
