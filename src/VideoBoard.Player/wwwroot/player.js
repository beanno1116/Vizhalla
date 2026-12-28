import { fillSlide, nextSlide, programAt } from './program.js';
import { enter, renderSlide, useFonts, whenReady } from './renderer.js';
import { storeTime } from './schedule.js';

const POLL_MS = 1000;
const stage = document.getElementById('stage');
const waiting = document.getElementById('waiting');
const mediaUrl = id => `/media/${id}`;

let release = null;
let showing = null; // { deckId, slide, look } on the screen now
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
      const version = Object.assign(document.createElement('small'), { textContent: `Player ${response.headers.get('X-Player-Version')}` });
      waiting.replaceChildren(`Waiting for content. This is screen "${response.headers.get('X-Screen-Id')}".`, version);
      waiting.hidden = false;
    }
  } catch {
    // The player program is restarting. Keep showing what we have.
  }
  if (release && isOutdated()) wake();
  setTimeout(checkForRelease, POLL_MS);
}

const programNow = () => programAt(release, storeTime(Date.now() + clockAhead, release.timeZone));

/** True when it's time for another deck, when the slide on the screen has had its time, or when a price on it changed. */
function isOutdated() {
  const { deckId, slides, context } = programNow();
  if (!showing) return slides.length > 0;
  const slide = slides.find(slide => slide.id === showing.slide.id);
  return deckId !== showing.deckId || !slide || JSON.stringify(fillSlide(slide, context)) !== showing.look;
}

/** Waits for the time to pass. Resolves early when something else has to show. */
function rest(ms) {
  return new Promise(done => {
    const timer = setTimeout(done, ms);
    wake = () => { clearTimeout(timer); done(); };
  });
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
    // A slide whose prices change halfway is drawn again. Otherwise it's the turn of the next one.
    const current = !isOther && program.slides.find(s => s.id === showing.slide.id);
    const isStale = current && JSON.stringify(fillSlide(current, program.context)) !== showing.look;
    const slide = isStale ? current : nextSlide(isOther ? null : showing.slide, program);
    document.body.dataset.release = playing.version;
    if (!slide) {
      stage.replaceChildren();
      showing = null;
      await rest(60_000);
      continue;
    }

    // A single slide stays up as it is instead of fading into itself.
    const filled = fillSlide(slide, program.context);
    if (isOther || isStale || slide.id !== showing.slide.id) {
      try {
        const root = renderSlide(filled, mediaUrl);
        await whenReady(root);
        await enter(stage, root, slide.transition);
      } catch (error) {
        console.error(`Slide ${slide.id} can't be shown`, error);
      }
    }
    showing = { deckId: program.deckId, slide, look: JSON.stringify(filled) };
    if (release === playing && !isOutdated()) await rest(slide.durationSeconds * 1000);
  }
}

checkForRelease();
play();
