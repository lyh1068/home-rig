// Video clips: their sizes, how long they take, and the text the video model gets.
'use strict';
const SIZES = { draft: { landscape: [864, 480], portrait: [480, 864], square: [640, 640] }, full: { landscape: [1344, 768], portrait: [768, 1344], square: [1024, 1024] } };
const shapeOf = (w, h) => (w / h > 1.25 ? 'landscape' : w / h < 0.8 ? 'portrait' : 'square');
const frames = seconds => { const n = 24 * seconds; return n + (22 - n % 17) % 17; };      // the model makes 24 frames a second, in lengths of 17k + 5
const LOAD = 60;                          // seconds before the first clip of a queue begins: 30 if the PC still has the files in memory, up to 2 minutes if not
const work = (size, seconds) => (size === 'full' ? 385 * (seconds / 5) ** 1.7 : 90 * (seconds / 5) ** 1.45);      // measured at 5 and 10 seconds

// The layout comes from MiniMax's own guide for writing prompts; the first line is fixed there for a clip that begins with a picture.
const BEGINS = 'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n\n';
const flat = t => t.replace(/\s+/g, ' ').trim();
function prompt({ scene, sound, music, picture }) {
  let s = flat(scene).replace(/^\[Shot 1\]\s*/i, ''); if (picture && !s.includes('<Picture 1>')) s = `Continuing the scene shown in <Picture 1>. ${s}`;
  return `${picture ? BEGINS : ''}integrated_multimodal_description: [Shot 1] ${s}\n\noverall_soundscape: ${flat(sound || 'The natural sounds of the place and of what happens in it.')}\n\nnon_diegetic_music: ${flat(music || 'N/A')}`;
}
// A cut that would come after the end of the clip, or null
const lateCut = (scene, seconds) => { const m = [...scene.matchAll(/\[Shot \d+\]\s*At (\d+):(\d+(?:\.\d+)?)/gi)].find(x => Number(x[1]) * 60 + Number(x[2]) >= seconds); return m ? `${m[1]}:${m[2]}` : null; };

module.exports = { SIZES, LOAD, shapeOf, frames, work, prompt, lateCut };
