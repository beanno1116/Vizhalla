// Vector shapes. They stretch with their box and stay sharp at any size.

const point = (x, y) => `${+x.toFixed(2)} ${+y.toFixed(2)}`;
/** Corners around a center, from the top, stretched so they touch all four sides of a 100 by 100 square. */
function around(radii) {
  const corners = radii.map((radius, i) => { const angle = i / radii.length * 2 * Math.PI; return [Math.sin(angle) * radius, -Math.cos(angle) * radius]; });
  const [xs, ys] = [0, 1].map(axis => corners.map(corner => corner[axis]));
  const fit = (value, all) => (value - Math.min(...all)) / (Math.max(...all) - Math.min(...all)) * 100;
  return `M${corners.map(([x, y]) => point(fit(x, xs), fit(y, ys))).join('L')}Z`;
}
const star = ({ points, depth }) => around(Array.from({ length: points * 2 }, (_, i) => i % 2 ? 1 - depth / 100 : 1));

/**
 * `path` draws in a 100 by 100 square. `ratio` is the usual width to height. `room` is the inset for text inside.
 * `points` and `depth` are the starting values of what can be adjusted, for shapes that have them.
 * The server checks the names, in DeckValidator.cs.
 */
export const SHAPES = {
  square: { name: 'Square' },
  circle: { name: 'Circle' },
  triangle: { name: 'Triangle', path: () => 'M50 0L100 100L0 100Z', room: '35% 0 0' },
  diamond: { name: 'Diamond', path: () => 'M50 0L100 50L50 100L0 50Z' },
  polygon: { name: 'Polygon', points: 6, path: ({ points }) => around(Array(points).fill(1)) },
  star: { name: 'Star', points: 5, depth: 60, path: star },
  burst: { name: 'Burst', points: 16, depth: 20, path: star },
  heart: { name: 'Heart', path: () => 'M50 100L8 55C-10 32 5 0 28 0C40 0 47 7 50 16C53 7 60 0 72 0C95 0 110 32 92 55Z', room: '0 0 15%' },
  tag: { name: 'Price tag', ratio: 2, hole: true, path: () => 'M28 0L100 0L100 100L28 100L0 50Z', room: '0 0 0 22%' },
  arrow: { name: 'Arrow', ratio: 1.8, depth: 40, path: ({ depth }) => `M0 25L${100 - depth} 25L${100 - depth} 0L100 50L${100 - depth} 100L${100 - depth} 75L0 75Z` },
  bubble: { name: 'Speech bubble', ratio: 1.5, path: () => 'M8 0L92 0Q100 0 100 10L100 68Q100 78 92 78L42 78L22 100L24 78L8 78Q0 78 0 68L0 10Q0 0 8 0Z', room: '0 0 22%' },
  ribbon: { name: 'Ribbon', ratio: 4, path: () => 'M0 0L100 0L92 50L100 100L0 100L8 50Z', room: '0 8%' },
};

function svg(tag, attributes, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}
let holes = 0;

/** @param look { fill, border, borderWidth, radius }, the last two as CSS lengths */
export function drawShape(name, { points, depth } = {}, { fill, border, borderWidth, radius } = {}) {
  const shape = SHAPES[name];
  if (!shape) return null;
  const outline = name === 'square' ? svg('rect', { width: '100%', height: '100%' })
    : name === 'circle' ? svg('ellipse', { cx: '50%', cy: '50%', rx: '50%', ry: '50%' })
    : svg('path', { d: shape.path({ points: points ?? shape.points, depth: depth ?? shape.depth }), 'vector-effect': 'non-scaling-stroke' });
  Object.assign(outline.style, { fill: fill ?? 'transparent', stroke: border ?? 'none', strokeWidth: borderWidth ?? '0', strokeLinejoin: 'round' });
  if (name === 'square' && radius) outline.style.rx = radius;
  const root = svg('svg', { class: 'shape', width: '100%', height: '100%', 'aria-hidden': 'true' });
  // A path stretches to fill its box, but its border stays equally wide all around.
  const drawing = shape.path ? svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', overflow: 'visible' }, outline) : outline;
  if (!shape.hole) { root.append(drawing); return root; }
  // The hole is cut out separately, so it stays round when the tag is stretched.
  const id = `hole-${++holes}`;
  root.append(
    svg('mask', { id, maskUnits: 'userSpaceOnUse', x: '-50%', y: '-50%', width: '200%', height: '200%' },
      svg('rect', { x: '-50%', y: '-50%', width: '200%', height: '200%', fill: '#fff' }),
      svg('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'xMinYMid meet' }, svg('circle', { cx: 27, cy: 50, r: 7, fill: '#000' }))),
    svg('g', { mask: `url(#${id})` }, drawing));
  return root;
}
