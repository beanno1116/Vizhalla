import { enter, renderSlide, useFonts, whenReady } from './renderer.js';

const POLL_MS = 1000;
const stage = document.getElementById('stage');
const waiting = document.getElementById('waiting');
const mediaUrl = id => `/media/${id}`;

let release = null;
let wake = () => {};

async function checkForRelease() {
  try {
    const response = await fetch(`/local/release?have=${release?.id ?? ''}`);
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
  setTimeout(checkForRelease, POLL_MS);
}

/** Waits for the time to pass. Resolves early when a new release arrives. */
function rest(ms) {
  return new Promise(done => {
    const timer = setTimeout(done, ms);
    wake = () => { clearTimeout(timer); done(); };
  });
}

async function play() {
  let playing = null;
  let index = 0;
  for (;;) {
    if (!release) { await rest(60_000); continue; }
    const isNew = release !== playing;
    if (isNew) { playing = release; index = 0; useFonts(playing.deck.fonts, mediaUrl); }
    const { slides } = playing.deck;
    const slide = slides[index % slides.length];

    // A single slide stays up as it is instead of fading into itself.
    if (isNew || slides.length > 1) {
      try {
        const root = renderSlide(slide, mediaUrl);
        await whenReady(root);
        await enter(stage, root, slide.transition);
      } catch (error) {
        console.error(`Slide ${slide.id} can't be shown`, error);
      }
    }
    index = (index + 1) % slides.length;
    document.body.dataset.release = playing.version;
    if (release === playing) await rest(slide.durationSeconds * 1000);
  }
}

checkForRelease();
play();
