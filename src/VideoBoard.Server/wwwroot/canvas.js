import { mediaUrl } from './api.js';
import { h } from './dom.js';
import { fillElement } from './items.js';
import { animate, renderElement, renderSlide } from './renderer.js';

const SNAP_PX = 6;
const MIN_SIZE = 0.1;
const HANDLES = { nw: [0, 0], n: [50, 0], ne: [100, 0], e: [100, 50], se: [100, 100], s: [50, 100], sw: [0, 100], w: [0, 50] };
export const round = value => Math.round(value * 100) / 100;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** The slide being edited: shows it with the real renderer, and handles selecting, moving and resizing. */
export class Canvas {
  #store; #stage; #overlay; #frame; #viewport;
  /** Called before someone types in the settings of an item they double-clicked. */
  onEdit = () => {};
  #aspect = 16 / 9;
  #nodes = new Map();
  #background = { json: '', node: null };
  #live = null; // boxes being dragged, by element id

  constructor(viewport, store) {
    this.#store = store;
    this.#viewport = viewport;
    this.#stage = h('div', { class: 'stage' });
    this.#overlay = h('div', { id: 'overlay' });
    this.#frame = h('div', { id: 'frame' }, this.#stage, this.#overlay);
    viewport.append(this.#frame);
    viewport.addEventListener('pointerdown', event => this.#press(event));
    viewport.addEventListener('dblclick', event => {
      const id = event.target.closest('.element')?.dataset.elementId;
      if (!id) return;
      // The way to one item among several that are locked together.
      if (this.#store.withLocked([id]).size > 1) this.#store.select([id]);
      this.onEdit();
      document.querySelector('#inspector [data-main]')?.focus();
    });
    new ResizeObserver(() => this.#fit()).observe(viewport);
  }

  get aspect() { return this.#aspect; }
  set aspect(value) { this.#aspect = value; this.#fit(); }

  #fit() {
    const margin = 32;
    const width = Math.max(100, Math.min(this.#viewport.clientWidth - margin, (this.#viewport.clientHeight - margin) * this.#aspect));
    this.#frame.style.width = `${width}px`;
    this.#frame.style.height = `${width / this.#aspect}px`;
  }

  render() {
    const { slide } = this.#store;
    this.#frame.hidden = !slide;
    if (!slide) return;

    const { elements, ...rest } = slide;
    const json = JSON.stringify([rest.id, rest.backgroundColor, rest.backgroundGradient, rest.backgroundMediaId]);
    if (json !== this.#background.json) {
      this.#background = { json, node: renderSlide({ ...rest, elements: [] }, mediaUrl) };
      this.#nodes.clear();
      this.#stage.replaceChildren(this.#background.node);
    }

    // Only redraw what changed, so a video doesn't restart when something else moves.
    const kept = new Map();
    let before = this.#background.node.querySelector(':scope > .backdrop');
    for (const element of elements.map(fillElement)) {
      const { x, y, w, h: height, group, ...look } = element;
      const lookJson = JSON.stringify(look);
      let entry = this.#nodes.get(element.id);
      if (entry?.look !== lookJson) {
        entry?.node.remove();
        entry = { look: lookJson, node: renderElement(element, mediaUrl) };
      }
      place(entry.node, this.#live?.get(element.id) ?? { x, y, w, h: height });
      const expected = before ? before.nextSibling : this.#background.node.firstChild;
      if (expected !== entry.node) this.#background.node.insertBefore(entry.node, expected);
      before = entry.node;
      kept.set(element.id, entry);
    }
    for (const [id, { node }] of this.#nodes) if (!kept.has(id)) node.remove();
    this.#nodes = kept;
    this.#drawOverlay();
  }

  /** Plays the animations of these items once, then shows them as they normally look. */
  play(elements) {
    for (const element of elements.map(fillElement)) {
      const { node } = this.#nodes.get(element.id);
      for (const animation of node.getAnimations({ subtree: true })) animation.cancel();
      for (const animation of animate(node, element)) {
        // One look at a loop is enough while editing.
        const { iterations, duration } = animation.effect.getComputedTiming();
        if (iterations === Infinity) animation.effect.updateTiming({ iterations: Math.max(1, Math.round(3000 / duration)) });
      }
    }
  }

  #drawOverlay(guides = [], band = null) {
    const chosen = this.#store.selected;
    const together = this.#store.withLocked(this.#store.selection);
    this.#overlay.replaceChildren(
      // What will move along, when only one of the locked items is selected.
      ...(this.#store.slide?.elements ?? []).filter(e => together.has(e.id) && !this.#store.selection.has(e.id)).map(element => {
        const box = h('div', { class: 'box along' });
        place(box, this.#live?.get(element.id) ?? element);
        return box;
      }),
      ...chosen.map(element => {
        const box = h('div', { class: 'box' });
        place(box, this.#live?.get(element.id) ?? element);
        if (chosen.length === 1) for (const [name, [x, y]] of Object.entries(HANDLES)) {
          const handle = h('div', { class: 'handle', 'data-handle': name });
          Object.assign(handle.style, { left: `${x}%`, top: `${y}%`, cursor: `${name}-resize` });
          box.append(handle);
        }
        return box;
      }),
      ...guides.map(({ axis, at }) => {
        const line = h('div', { class: `guide ${axis === 'x' ? 'v' : 'h'}` });
        line.style[axis === 'x' ? 'left' : 'top'] = `${at}%`;
        return line;
      }));
    if (band) {
      const node = h('div', { class: 'band' });
      place(node, band);
      this.#overlay.append(node);
    }
  }

  #press(event) {
    const { slide } = this.#store;
    if (event.button !== 0 || !slide) return;
    // Finish any typing first, so its change isn't lost or merged into this one.
    document.activeElement?.blur();
    const adding = event.shiftKey || event.ctrlKey || event.metaKey;
    const handle = event.target.closest('.handle')?.dataset.handle;
    const id = event.target.closest('.element')?.dataset.elementId;
    if (handle) return this.#track(event, this.#resizer(handle));
    if (!id) {
      if (!adding) this.#store.select([]);
      return this.#track(event, this.#bander(event));
    }
    const { selection } = this.#store;
    const picked = this.#store.withLocked([id]);
    if (adding) {
      this.#store.select(selection.has(id) ? selection.difference(picked) : selection.union(picked));
      if (!this.#store.selection.has(id)) return;
    } else if (!selection.has(id)) this.#store.select(picked);
    // Pressing one of several selected items may start a drag of them all. If it turns out to be a click, pick just that one, with what it's locked to.
    const click = () => { if (!adding && this.#store.selection.size > 1) this.#store.select(picked); };
    this.#track(event, { ...this.#mover(), click });
  }

  /** Follows the pointer until it's released. `step` gets the distance moved, in percent of the slide. */
  #track(down, { step, done, click }) {
    const rect = this.#frame.getBoundingClientRect();
    let moved = false;
    const move = event => {
      if (event.pointerId !== down.pointerId) return;
      if (!moved && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < 3) return;
      moved = true;
      step((event.clientX - down.clientX) / rect.width * 100, (event.clientY - down.clientY) / rect.height * 100, event, rect);
    };
    const stop = event => {
      if (event.pointerId !== down.pointerId) return;
      for (const [type, handler] of [['pointermove', move], ['pointerup', stop], ['pointercancel', stop]]) window.removeEventListener(type, handler);
      const live = this.#live;
      this.#live = null;
      if (moved && event.type === 'pointerup') done(live);
      else {
        this.render();
        if (!moved && event.type === 'pointerup') click?.();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  }

  #commit = live => {
    this.#store.change(() => {
      for (const element of this.#store.slide.elements) if (live?.has(element.id)) Object.assign(element, live.get(element.id));
    });
  };

  #mover() {
    const together = this.#store.withLocked(this.#store.selection);
    const moving = this.#store.slide.elements.filter(e => together.has(e.id));
    const start = moving.map(boxOf);
    const ids = moving.map(e => e.id);
    const outer = around(start);
    const lines = this.#snapLines(ids);
    return {
      done: this.#commit,
      step: (dx, dy, event, rect) => {
        if (event.shiftKey) Math.abs(dx * rect.width) > Math.abs(dy * rect.height) ? dy = 0 : dx = 0;
        const guides = [];
        if (!event.altKey) {
          dx += snap('x', [outer.x, outer.x + outer.w / 2, outer.x + outer.w].map(v => v + dx), lines.x, SNAP_PX / rect.width * 100, guides);
          dy += snap('y', [outer.y, outer.y + outer.h / 2, outer.y + outer.h].map(v => v + dy), lines.y, SNAP_PX / rect.height * 100, guides);
        }
        this.#show(new Map(start.map((box, i) => [ids[i], { ...box, x: round(clamp(box.x + dx, -100, 200)), y: round(clamp(box.y + dy, -100, 200)) }])), guides);
      },
    };
  }

  #resizer(handle) {
    const [element] = this.#store.selected;
    const box = boxOf(element);
    const lines = this.#snapLines([element.id]);
    const [west, east, north, south] = ['w', 'e', 'n', 's'].map(side => handle.includes(side));
    return {
      done: this.#commit,
      step: (dx, dy, event, rect) => {
        let [left, top, right, bottom] = [box.x, box.y, box.x + box.w, box.y + box.h];
        if (west) left = Math.min(left + dx, right - MIN_SIZE);
        if (east) right = Math.max(right + dx, left + MIN_SIZE);
        if (north) top = Math.min(top + dy, bottom - MIN_SIZE);
        if (south) bottom = Math.max(bottom + dy, top + MIN_SIZE);
        const guides = [];
        if (event.shiftKey && (west || east) && (north || south)) {
          const height = (right - left) * box.h / box.w;
          if (north) top = bottom - height; else bottom = top + height;
        } else if (!event.altKey) {
          const [tx, ty] = [SNAP_PX / rect.width * 100, SNAP_PX / rect.height * 100];
          if (west) left = Math.min(left + snap('x', [left], lines.x, tx, guides), right - MIN_SIZE);
          if (east) right = Math.max(right + snap('x', [right], lines.x, tx, guides), left + MIN_SIZE);
          if (north) top = Math.min(top + snap('y', [top], lines.y, ty, guides), bottom - MIN_SIZE);
          if (south) bottom = Math.max(bottom + snap('y', [bottom], lines.y, ty, guides), top + MIN_SIZE);
        }
        this.#show(new Map([[element.id, { x: round(left), y: round(top), w: round(Math.min(300, right - left)), h: round(Math.min(300, bottom - top)) }]]), guides);
      },
    };
  }

  #bander(down) {
    const rect = this.#frame.getBoundingClientRect();
    const x = (down.clientX - rect.left) / rect.width * 100, y = (down.clientY - rect.top) / rect.height * 100;
    const already = [...this.#store.selection];
    let band = null;
    return {
      step: (dx, dy) => {
        band = { x: Math.min(x, x + dx), y: Math.min(y, y + dy), w: Math.abs(dx), h: Math.abs(dy) };
        this.#drawOverlay([], band);
      },
      done: () => {
        const inside = this.#store.slide.elements.filter(e => e.x >= band.x && e.y >= band.y && e.x + e.w <= band.x + band.w && e.y + e.h <= band.y + band.h);
        this.#store.select([...already, ...this.#store.withLocked(inside.map(e => e.id))]);
      },
    };
  }

  #show(live, guides) {
    this.#live = live;
    for (const [id, box] of live) place(this.#nodes.get(id).node, box);
    this.#drawOverlay(guides);
  }

  /** Edges and centers of the slide and of everything not being moved. */
  #snapLines(moving) {
    const others = this.#store.slide.elements.filter(e => !moving.includes(e.id));
    return {
      x: [0, 50, 100, ...others.flatMap(e => [e.x, e.x + e.w / 2, e.x + e.w])],
      y: [0, 50, 100, ...others.flatMap(e => [e.y, e.y + e.h / 2, e.y + e.h])],
    };
  }
}

function snap(axis, points, lines, reach, guides) {
  let best = null;
  for (const point of points) for (const line of lines) {
    const gap = line - point;
    if (Math.abs(gap) <= reach && (!best || Math.abs(gap) < Math.abs(best.gap))) best = { gap, line };
  }
  if (best) guides.push({ axis, at: best.line });
  return best?.gap ?? 0;
}

const boxOf = ({ x, y, w, h: height }) => ({ x, y, w, h: height });

export function around(boxes) {
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y));
  return { x, y, w: Math.max(...boxes.map(b => b.x + b.w)) - x, h: Math.max(...boxes.map(b => b.y + b.h)) - y };
}

function place(node, { x, y, w, h: height }) {
  Object.assign(node.style, { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${height}%` });
}
