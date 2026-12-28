// Draws a slide. Shared by the player and the editor.
import qrcode from './qrcode.js';
import { drawShape, SHAPES } from './shapes.js';

const ALIGN = { left: 'left', center: 'center', right: 'right' };
const VERTICAL = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };

/** @param mediaUrl turns a media id into an address */
export function renderSlide(slide, mediaUrl) {
  const root = document.createElement('div');
  root.className = 'slide';
  root.dataset.slideId = slide.id;
  if (slide.backgroundColor) root.style.backgroundColor = slide.backgroundColor;
  const gradient = slide.backgroundGradient;
  if (gradient) root.style.backgroundImage = `linear-gradient(${gradient.angle}deg, ${gradient.from}, ${gradient.to})`;
  if (slide.backgroundMediaId) {
    const backdrop = media(slide.backgroundMediaId, mediaUrl);
    backdrop.className = 'backdrop';
    root.append(backdrop);
  }
  for (const element of slide.elements ?? []) {
    const box = renderElement(element, mediaUrl);
    boxes.set(box, element);
    root.append(box);
  }
  return root;
}

/** Makes a deck's uploaded fonts available. Fonts already loaded are left alone. */
export function useFonts(fonts, mediaUrl) {
  for (const { family, mediaId } of fonts ?? []) {
    if (loadedFonts.has(family)) continue;
    loadedFonts.add(family);
    document.fonts.add(new FontFace(family, `url("${mediaUrl(mediaId)}")`));
  }
}
const loadedFonts = new Set();
const boxes = new WeakMap(); // what each box was drawn from, for its animation

export function renderElement(element, mediaUrl) {
  const box = document.createElement('div');
  box.className = `element ${element.type}-element`;
  box.dataset.elementId = element.id;
  const style = element.style ?? {};
  const isShape = element.type === 'shape';
  Object.assign(box.style, {
    left: `${element.x}%`, top: `${element.y}%`, width: `${element.w}%`, height: `${element.h}%`,
    ...font(style),
    backgroundColor: isShape ? '' : style.backgroundColor ?? '',
    textShadow: style.glow ? `0 0 0.06em ${style.glow}, 0 0 0.18em ${style.glow}, 0 0 0.4em ${style.glow}` : '',
    padding: style.padding == null ? '' : `${style.padding}cqmin`,
    borderRadius: isShape || style.radius == null ? '' : `${style.radius}cqmin`,
    opacity: style.opacity ?? '',
    textAlign: ALIGN[style.align] ?? '',
    justifyContent: VERTICAL[style.verticalAlign] ?? '',
  });
  if (style.outline) {
    box.style.webkitTextStroke = `0.035em ${style.color ?? '#fff'}`;
    box.style.webkitTextFillColor = 'transparent';
    // A text shadow would fill the hollow letters, so glow around the drawn edges instead.
    box.style.textShadow = '';
    if (style.glow) box.style.filter = `drop-shadow(0 0 0.05em ${style.glow}) drop-shadow(0 0 0.15em ${style.glow})`;
  }
  const content = CONTENT[element.type]?.(element, mediaUrl);
  if (content) box.append(content);
  return box;
}

function font(style) {
  return {
    color: style.color ?? '',
    fontFamily: style.fontFamily ?? '',
    fontSize: style.fontSize == null ? '' : `${style.fontSize}cqmin`,
    fontWeight: style.fontWeight ?? '',
  };
}

const CONTENT = {
  shape(element, mediaUrl) {
    const { style = {} } = element;
    const turn = document.createElement('div');
    turn.className = 'turn';
    if (style.rotate) turn.style.rotate = `${style.rotate}deg`;
    const drawing = drawShape(element.shape, element, {
      fill: style.backgroundColor,
      border: style.borderColor,
      borderWidth: `${style.borderWidth ?? 0.4}cqmin`,
      radius: style.radius && `${style.radius}cqmin`,
    });
    const label = document.createElement('div');
    label.className = 'label';
    label.style.inset = SHAPES[element.shape]?.room ?? '0';
    if (element.text || element.runs?.length) label.append(CONTENT.text(element, mediaUrl));
    if (drawing) turn.append(drawing);
    turn.append(label);
    return turn;
  },
  text(element, mediaUrl) {
    const text = document.createElement('div');
    text.className = 'text';
    if (!element.runs?.length) {
      const kind = { bullet: 'ul', number: 'ol' }[element.style?.list];
      if (!kind) { text.append(beside(element, element.mediaId, mediaUrl, [element.text])); return text; }
      // Every line is an entry.
      const list = document.createElement(kind);
      for (const entry of element.text.split('\n').filter(line => line.trim())) list.append(Object.assign(document.createElement('li'), { textContent: entry }));
      text.append(beside(element, element.mediaId, mediaUrl, [list]));
      return text;
    }
    const lines = [];
    for (const run of element.runs) {
      const span = document.createElement('span');
      write(span, run);
      Object.assign(span.style, font(run));
      // Inline text can't be scaled or moved, only blocks can.
      if (run.loop) span.style.display = 'inline-block';
      if (!lines.length || run.newLine) lines.push([]);
      lines.at(-1).push([span, run]);
    }
    const spread = element.style?.spread;
    const drawLine = pieces => {
      const line = document.createElement('div');
      const spans = pieces.map(([span]) => span);
      // A line of small text should be as low as that text, not as high as the element's own size.
      if (pieces.every(([, run]) => run.fontSize)) line.style.fontSize = `${Math.max(...pieces.map(([, run]) => run.fontSize))}cqmin`;
      if (spread && spans.length > 1) {
        line.className = 'spread';
        const start = document.createElement('div');
        start.append(...spans.slice(0, -1));
        line.append(start, spans.at(-1));
      } else line.append(...spans);
      return line;
    };
    if (lines.length === 1 && !(spread && lines[0].length > 1)) {
      text.append(beside(element, element.mediaId, mediaUrl, lines[0].map(([span]) => span)));
      return text;
    }
    // Several specials in one element each start with a gap.
    const parts = [];
    for (const pieces of lines) {
      if (!parts.length || pieces[0][1].gap) parts.push([]);
      parts.at(-1).push(pieces);
    }
    parts.forEach((part, i) => {
      const drawn = beside(element, parts.length === 1 ? element.mediaId : part[0][0][1].mediaId, mediaUrl, part.map(drawLine));
      if (i === 0) { text.append(drawn); return; }
      const below = document.createElement('div');
      below.style.marginTop = '0.35em';
      below.append(drawn);
      text.append(below);
    });
    return text;
  },
  image: fitted,
  video: fitted,
  table(element) {
    const table = document.createElement('table');
    if (element.columns?.length) table.createTHead().append(row(element.columns, 'th'));
    table.createTBody().append(...element.rows.map(cells => row(cells, 'td')));
    return table;
  },
  qr(element) {
    // Encode as UTF-8, so any language works.
    qrcode.stringToBytes = text => [...new TextEncoder().encode(text)];
    const code = qrcode(0, 'M');
    code.addData(element.text);
    code.make();
    const quiet = 4; // the blank margin scanners need
    const count = code.getModuleCount();
    let path = '';
    for (let y = 0; y < count; y++)
      for (let x = 0; x < count; x++)
        if (code.isDark(y, x)) path += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${count + quiet * 2} ${count + quiet * 2}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    const dark = document.createElementNS(svg.namespaceURI, 'path');
    dark.setAttribute('d', path);
    svg.append(dark);
    return svg;
  },
};

/** The content, with a picture at its left if the element asks for one. The picture is centered on the content. */
function beside({ style, h }, mediaId, mediaUrl, content) {
  const all = document.createDocumentFragment();
  if (!style?.picture || !mediaId) { all.append(...content); return all; }
  const line = document.createElement('div');
  line.className = 'pictured';
  const picture = media(mediaId, mediaUrl);
  // Never higher than the element itself.
  line.style.setProperty('--picture', `min(${style.pictureSize ?? 12}cqmin, ${h}cqh - ${2 * (style.padding ?? 0)}cqmin)`);
  const words = document.createElement('div');
  words.append(...content);
  line.append(picture, words);
  all.append(line);
  return all;
}

function row(cells, tag) {
  const tr = document.createElement('tr');
  for (const value of cells) {
    const cell = document.createElement(tag);
    write(cell, typeof value === 'string' ? { text: value } : value);
    tr.append(cell);
  }
  return tr;
}

/** Puts in a text, with the regular price crossed out if there's an offer. */
function write(node, { text, parts }) {
  if (!parts) { node.textContent = text; return; }
  for (const part of parts) {
    if (!part.was) { node.append(part.text); continue; }
    const was = document.createElement('s');
    was.textContent = part.was;
    node.append(was);
  }
}

function fitted(element, mediaUrl) {
  // Only while editing. A deck with an item that lacks its picture can't be deployed.
  if (!element.mediaId) return Object.assign(document.createElement('div'), { className: 'no-picture', textContent: 'No picture yet' });
  const node = media(element.mediaId, mediaUrl);
  node.style.objectFit = element.fit ?? 'contain';
  return node;
}

function media(id, mediaUrl) {
  if (!/\.(mp4|webm)$/.test(id)) {
    const image = new Image();
    image.src = mediaUrl(id);
    return image;
  }
  const video = document.createElement('video');
  // Browsers only start videos by themselves when they're muted.
  Object.assign(video, { src: mediaUrl(id), muted: true, loop: true, playsInline: true, preload: 'auto' });
  return video;
}

/** Resolves once the slide's media can be shown, or after the time limit so one bad file can't stall the board. */
export function whenReady(root, limitMs = 5000) {
  const waits = [...root.querySelectorAll('img')].map(image => image.decode().catch(() => {}));
  for (const face of document.fonts) waits.push(face.load().catch(() => {}));
  for (const video of root.querySelectorAll('video'))
    waits.push(video.readyState >= 2 ? null : new Promise(done => {
      video.addEventListener('loadeddata', done, { once: true });
      video.addEventListener('error', done, { once: true });
    }));
  return Promise.race([Promise.all(waits), new Promise(done => setTimeout(done, limitMs))]);
}

const TRANSITIONS = {
  fade: [{ opacity: 0 }, { opacity: 1 }],
  'slide-left': [{ transform: 'translateX(100%)' }, { transform: 'none' }],
  'slide-up': [{ transform: 'translateY(100%)' }, { transform: 'none' }],
  zoom: [{ transform: 'scale(1.15)', opacity: 0 }, { transform: 'none', opacity: 1 }],
};

/** Brings a slide in over whatever is on the stage, then removes what was there. */
export async function enter(stage, root, transition) {
  const previous = [...stage.children];
  stage.append(root);
  for (const video of root.querySelectorAll('video')) video.play().catch(() => {});
  const animations = [...root.children].flatMap(box => animate(box, boxes.get(box)));
  // Hold items at their starting point until the slide is in place.
  for (const animation of animations) animation.pause();
  const frames = TRANSITIONS[transition?.type];
  if (frames && transition.durationMs > 0 && previous.length > 0)
    await root.animate(frames, { duration: transition.durationMs, easing: 'ease-in-out' }).finished.catch(() => {});
  for (const animation of animations) animation.play();
  for (const old of previous) {
    for (const animation of old.getAnimations({ subtree: true })) animation.cancel();
    // Let go of the video decoder now, not whenever the browser cleans up.
    for (const video of old.querySelectorAll('video')) { video.pause(); video.removeAttribute('src'); video.load(); }
    old.remove();
  }
}

// Frames without an end point finish at the item's normal look, whatever that is.
// Distances use cqw and cqh, percentages of the stage, so items start just outside it.
const ENTRANCES = {
  fade: () => ({ frames: [start({ opacity: 0 })] }),
  'from-left': e => ({ frames: [start({ transform: `translateX(${-(e.x + e.w)}cqw)` })] }),
  'from-right': e => ({ frames: [start({ transform: `translateX(${100 - e.x}cqw)` })] }),
  'from-top': e => ({ frames: [start({ transform: `translateY(${-(e.y + e.h)}cqh)` })] }),
  'from-bottom': e => ({ frames: [start({ transform: `translateY(${100 - e.y}cqh)` })] }),
  zoom: () => ({ frames: [start({ transform: 'scale(0)', opacity: 0 })] }),
  bounce: () => ({ easing: 'ease-out', frames: [start({ transform: 'scale(0)' }), { transform: 'scale(1.15)', offset: 0.6 }, { transform: 'scale(0.94)', offset: 0.8 }] }),
  // Leave room around the box, so a glow isn't cut off.
  wipe: () => ({ easing: 'ease-in-out', frames: [{ clipPath: 'inset(-50% 150% -50% -50%)' }, { clipPath: 'inset(-50%)' }] }),
  spin: () => ({ frames: [start({ transform: 'rotate(-360deg) scale(0)', opacity: 0 })] }),
};
const LOOPS = {
  pulse: () => smooth([{ transform: 'none' }, { transform: 'scale(1.07)' }, { transform: 'none' }]),
  float: () => smooth([{ transform: 'none' }, { transform: 'translateY(-1.5cqh)' }, { transform: 'none' }]),
  sway: () => smooth([0, 2.5, 0, -2.5, 0].map(angle => ({ transform: `rotate(${angle}deg)` }))),
  // A neon tube that stutters, then stays lit for a while.
  flicker: e => dim(e, [[0, 1], [0.04, 0.3], [0.08, 1], [0.12, 0.45], [0.16, 1], [0.55, 1], [0.58, 0.5], [0.61, 1], [1, 1]]),
  blink: e => dim(e, [[0, 1], [0.45, 1], [0.5, 0], [0.95, 0], [1, 1]]),
  shake: () => [[0, 0], [0.04, -0.6], [0.08, 0.6], [0.12, -0.6], [0.16, 0.6], [0.2, 0], [1, 0]].map(([offset, x]) => ({ offset, transform: `translateX(${x}cqw)` })),
  spin: () => [{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }],
};

const smooth = frames => frames.map(frame => ({ ...frame, easing: 'ease-in-out' }));
const dim = (element, steps) => steps.map(([offset, light]) => ({ offset, opacity: light * (element.style?.opacity ?? 1) }));
function start(frame) { return { ...frame, offset: 0 }; }

/** Starts an item's animations and returns them. */
export function animate(box, element) {
  const { enter: entrance, loop } = element?.animation ?? {};
  const animations = [];
  const type = entrance && ENTRANCES[entrance.type]?.(element);
  const delay = type ? entrance.delayMs ?? 0 : 0, duration = type ? entrance.durationMs ?? 600 : 0;
  if (type) animations.push(box.animate(type.frames, { delay, duration, easing: type.easing ?? 'cubic-bezier(0.2, 0.8, 0.3, 1)', fill: 'backwards' }));
  if (loop && LOOPS[loop.type]) animations.push(box.animate(LOOPS[loop.type](element), { delay: delay + duration, duration: loop.durationMs ?? 2000, iterations: Infinity }));
  const pieces = box.querySelectorAll('.text span');
  for (const [i, run] of (element?.runs ?? []).entries())
    if (run.loop && LOOPS[run.loop.type]) animations.push(pieces[i].animate(LOOPS[run.loop.type]({}), { delay: delay + duration, duration: run.loop.durationMs ?? 2000, iterations: Infinity }));
  return animations;
}
