import { fillElement } from './fill.js';
import { enter, renderSlide, useFonts, whenReady } from './renderer.js';
import { deckAt, isActive, storeTime } from './schedule.js';

const POLL_MS = 1000;
const stage = document.getElementById('stage');
const waiting = document.getElementById('waiting');
const mediaUrl = id => `/media/${id}`;

let release = null;
let showing = null; // { deckId, slide } on the screen now
let clockAhead = 0;
let wake = () => {};

async function checkForRelease() {
  try {
    const response = await fetch(`/local/release?have=${release?.id ?? ''}`);
    clockAhead = Number(response.headers.get('X-Clock-Ahead')) || 0;
    if (response.status === 200) {
      release = await response.json();
      waiting.hidden = true;
      wake(); // a deploy shows right away, not after the current slide
    } else if (response.status === 204 && !release) {
      waiting.textContent = `Waiting for content. This is screen "${response.headers.get('X-Screen-Id')}".`;
      waiting.hidden = false;
    }
  } catch {
    // The player program is restarting. Keep showing what we have.
  }
  if (release && isOutdated()) wake();
  setTimeout(checkForRelease, POLL_MS);
}

/** What should be playing now: a deck and those of its slides whose time it is. */
function programNow() {
  // Releases from before there were schedules have one deck, already filled in.
  const { decks = { deck: release.deck }, deckId: usual = 'deck', schedule, timeZone } = release;
  const now = storeTime(Date.now() + clockAhead, timeZone);
  const slidesOf = id => decks[id].slides.filter(slide => isActive(slide.when, now));
  const deckId = deckAt(schedule, usual, now);
  const slides = slidesOf(deckId);
  // The usual deck is better than an empty screen.
  return slides.length || deckId === usual ? { deckId, slides, all: decks[deckId].slides } : { deckId: usual, slides: slidesOf(usual), all: decks[usual].slides };
}

/** True when it's time for another deck, or when the slide on the screen has had its time. */
function isOutdated() {
  const { deckId, slides } = programNow();
  if (!showing) return slides.length > 0;
  return deckId !== showing.deckId || !slides.some(slide => slide.id === showing.slide.id);
}

/** Waits for the time to pass. Resolves early when something else has to show. */
function rest(ms) {
  return new Promise(done => {
    const timer = setTimeout(done, ms);
    wake = () => { clearTimeout(timer); done(); };
  });
}

/** The next slide in the deck's order, also if the last one isn't among them anymore. */
function after(last, { slides, all }) {
  const index = all.findIndex(slide => slide.id === last?.id);
  for (let step = 1; step <= all.length; step++) {
    const next = all[(index + step) % all.length];
    if (slides.includes(next)) return next;
  }
}

async function play() {
  let playing = null;
  for (;;) {
    if (!release) { await rest(60_000); continue; }
    const isNew = release !== playing;
    if (isNew) {
      playing = release;
      for (const deck of Object.values(playing.decks ?? { deck: playing.deck })) useFonts(deck.fonts, mediaUrl);
    }
    const program = programNow();
    const isOther = isNew || program.deckId !== showing?.deckId;
    const slide = after(isOther ? null : showing.slide, program);
    document.body.dataset.release = playing.version;
    if (!slide) {
      stage.replaceChildren();
      showing = null;
      await rest(60_000);
      continue;
    }

    // A single slide stays up as it is instead of fading into itself.
    if (isOther || slide.id !== showing.slide.id) {
      try {
        const filled = { ...slide, elements: slide.elements.map(e => fillElement(e, playing.items ?? [], playing.itemFields ?? [])) };
        const root = renderSlide(filled, mediaUrl);
        await whenReady(root);
        await enter(stage, root, slide.transition);
      } catch (error) {
        console.error(`Slide ${slide.id} can't be shown`, error);
      }
    }
    showing = { deckId: program.deckId, slide };
    if (release === playing && !isOutdated()) await rest(slide.durationSeconds * 1000);
  }
}

checkForRelease();
play();
