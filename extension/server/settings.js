// The user's own settings, from the file that the gpu command uses too: ~/.config/gpu/config.
// Folders are written there the Windows way, such as 'D:\ComfyUI'. command/mac/config.example explains each one.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const FILE = process.env.GPU_CONFIG || path.join(os.homedir(), '.config/gpu/config');

function get(name) {                              // read as text: nothing in the file is run
  let text; try { text = fs.readFileSync(FILE, 'utf8'); } catch { throw new Error(`The gpu settings file is missing: ${FILE}`); }
  const m = new RegExp(`^${name}=(?:"([^"\\n]*)"|'([^'\\n]*)'|([^\\s#]*))`, 'm').exec(text);
  return m ? (m[1] || m[2] || m[3] || '').trim() : '';
}
function place(name, otherwise) {                 // a file or folder on the PC. Quotes are refused, because the scripts put it between quotes
  const w = get(name).replace(/\\+$/, '') || otherwise;
  if (!w) throw new Error(`${name} is not set in ${FILE}. The README of Home Rig says what belongs there.`);
  if (!/^[A-Za-z]:(\\[^\\/:*?"'<>|\x00-\x1f]+)+$/.test(w)) throw new Error(`${name} in ${FILE} should be a place on the PC, written like 'D:\\ComfyUI'. It is: ${w}`);
  return w;
}
const linux = w => `/mnt/${w[0].toLowerCase()}${w.slice(2).replace(/\\/g, '/')}`;      // the same place, seen from Ubuntu
const work = () => place('GPU_WORK', 'C:\\HomeRig');
const comfy = (folder, models) => { const c = place(folder); return { COMFY: linux(c), MODELS_WIN: place(models, `${c}\\ComfyUI\\models`), WORK: linux(work()), WORK_WIN: work() }; };
const NEEDS = {
  ollama: () => ({ OLLAMA: get('GPU_OLLAMA') && linux(place('GPU_OLLAMA')) }),      // empty: where its installer puts it
  pictures: () => comfy('GPU_COMFYUI', 'GPU_MODELS'),
  videos: () => comfy('GPU_VIDEO_COMFYUI', 'GPU_VIDEO_MODELS'),
};
// Puts the settings into a script for the PC, after its first line, which names the job in gpu status.
function forPC(script, kind) {
  const set = Object.entries(NEEDS[kind]()).map(([k, v]) => `${k}='${v}'`).join(' ');
  return script.replace('\n', () => `\nexport ${set}\n`);
}
module.exports = { get, forPC };
