# Notes for changing Home Rig

## Where things are

| Path | What it is |
|---|---|
| `manifest.json` | Name, version and tool list. The server reads its name and version from here |
| `icon.svg`, `icon.png` | The icon. Edit the SVG, then `sips -s format png icon.svg --out icon.png` |
| `server/index.js` | The tools for questions and pictures, and the connection to the app |
| `server/jobs.js`, `server/worker.js` | Long jobs: the tools, and the background program that does the work |
| `server/settings.js` | Reads the folders on the PC from `~/.config/gpu/config` and hands them to the scripts |
| `server/story.js`, `summary.js`, `library.js` | Reading a story file, writing summaries, searching the library |
| `server/video.js` | Sizes and times of video clips, and the text the video model gets |
| `server/upright.js` | Turns a photo the right way up on the Mac, before it goes to the PC |
| `server/*.sh`, `server/image.py`, `server/video.py` | The only code the extension runs on the PC. `image.py` holds the two picture workflows, `video.py` the one for videos |
| `pc/` | Speech and search software for the PC, and its installers. Not part of the package |
| `build.sh` | Makes the package. `CHANGELOG.md` holds the text of each release |
| `test/` | Offline tests with stand-ins for the PC, Ollama and ComfyUI |

On the Mac it also keeps pictures in `~/Pictures/GPU PC` and job records in `~/Library/Application Support/gpu-jobs`. On the PC it uses the folder `GPU_WORK`, and `~/.gpu-connector-*` in Ubuntu.

## Test and build

- `test/all.sh` runs every test in under a minute. They never touch the PC. `test.js` allows one second per answer, so it can fail when the Mac is busy.
- `./build.sh` makes `dist/home-rig-VERSION.mcpb`. The same source always gives the same file.
- Publishing is described in the [main README](../README.md).

## How it is contained

- What a chat writes is only ever sent as data, never as a command. The commands are fixed: `gpu status`, `gpu wake`, and `gpu run` with one of the scripts in `server/`.
- The speech and search software runs on the PC inside `server/seal.sh`: no network, no Windows drives, no other files, and no way to start Windows programs. Ollama and ComfyUI are Windows programs, so the seal does not cover them.
- Transcripts send only the sound and audiobooks only the text. The PC keeps both in memory and never saves them.
- ComfyUI can be reached only from the PC itself, and stops 10 minutes after the last picture. Of your add-ons it loads only ComfyUI-nunchaku, which the editing model needs. Your own settings, workflows and output folders are not touched.
- A picture to edit travels inside the request, about one megapixel in size. ComfyUI needs it as a file, so it is in `GPU_WORK\input` until the edit is done.
- `image.py` is sent along with every request and `video.py` with every queue, because the `gpu` command takes only scripts of about 5,000 characters.
- If Ollama does not let go of the card, or another program uses more than 8 GB of it, no picture is drawn and the chat says why.
- The logs of both servers are in the Ubuntu home folder on the PC: `.gpu-connector-ollama.log` and `.gpu-connector-comfyui.log`.

## How videos are made

- Workflow, prompt layout and sizes follow MiniMax's own guide; 8 steps with their speed-up file.
- `worker.js` keeps one connection open for a whole queue. On the PC, `video.py` starts ComfyUI, and the models stay loaded from one clip to the next.
- **Closing that connection ends everything**, also in the middle of a clip. ComfyUI looks once a second whether `video.py` is still there and ends itself if not. So there is no server that could be left behind, and no idle timer to go wrong.
- The model fills the card, so `video.py` looks for a game every 5 seconds by the same rule as `gate.ps1`. A test compares the two rules. The Mac's own check every minute still runs as well.
- Nothing starts if other programs use more than 3 GB of the card. The job first unloads Ollama and the picture model, and tries again a few times.
- The picture to begin with and the finished clip are in `GPU_WORK\video` until the clip has been sent.

**Test results on a real PC**
- Three spoken lines, two English and one Chinese, came out word for word.
- The longest clip, 10 seconds in full size, took 20 minutes.
- A pretend game, a copy of `ping` in a folder named like Steam's, was noticed in the middle of a full-size clip: the card was free after 7 seconds. The job carried on by itself 3.5 minutes after the game ended.
- Stopping in the middle of a clip took 4 seconds and left nothing on the PC.
- Straight after a clip the language model answered in 38 seconds, and the next clip made it leave the card again.
- From inside the app: 3 and 5 second clips, adding to a running queue, stopping, carrying on with the rest, still frames, and a clip that begins with a picture made just before.
- Not tested: beginning with a photo of a real person, a queue that runs all night, a real game instead of the pretend one.

## How summaries are made

**Spoiler-free:** the model gets only the opening, so it does not know how the story goes on. A second look compares the text with that opening and corrects it.

**Full:**
1. The model reads the story and lists the names. Only names that are really in the text are kept.
2. It writes up one section after another, at most about 3,500 characters each. It sees the section, the names and its notes so far. The job checks that nothing was cut off, and has a write-up done again in two halves if a quarter of the section is missing.
3. It puts the events in the order they really happened, and copies a sentence from the story as proof of what became of each person. The job checks that the sentence is there. The model then looks at each person again, seeing only that passage.
4. It writes the overview.
5. It compares the ending it wrote with the last 8,000 characters of the story and corrects it. If that comes to nothing, the first ending stays.

English summaries are written in Chinese first and then translated, because written straight in English they lost the point of a story.

Stories over about 60,000 characters do not fit in the model's view at once. The names then come from the first 60,000, and the order of events from the notes. A warning at the top of the summary says so.

**Test results**
- Twelve full summaries checked against the stories: about 4 in 100 statements in the overview, the characters and the ending were wrong, and about as many again imprecise. The detailed plot was not counted; it has mistakes too.
- One story with tangled family ties had about five wrong statements each of the two times it was tried.
- Endings are the weak point. In eight summaries, seven had the main truth of the ending wrong or left out. Step 5 put five of those right and made none worse.
- Four crime stories chosen at random all had something wrong or missing in the ending before step 5 was added. One still left out a murder after it.
- Two novels of about 200,000 characters both had the ending partly wrong. Step 5 corrected one. In the other the model misread the last scene every time.
- No help: writing the ending from the last part of the text, or shortening the plot in steps first.

## How the story search works

- It reads the list and the stories described below, and changes neither. Copies of the same story count once.
- The PC turns every piece of about 1,000 characters into numbers that stand for its meaning, once. A search does the same with the question on the Mac and compares them, in about a second.
- The small model for this listens only on the Mac, uses about 1 GB of memory and stops after ten quiet minutes.

**Test results**, with about 13,000 stories

| Question | Right story in the first 8 |
|---|---|
| Detailed description in Chinese (120 questions) | 72% |
| Detailed description in English, translated by Claude first | 61% |
| Detailed description in English, not translated | 38% |
| Vague description | 23% |

For "stories like this one", another part of the same series came first for 83% of 60 stories. A normal search leaves those parts out.

## Your story library

The story search was made for a collection of Chinese stories, and its texts, genres and tests are Chinese. It needs two things:

- `~/GPU Jobs/Library/stories`: the stories as `.md` or `.txt` files, in folders. A file directly in `stories` can be searched, but not read aloud or summarised from there.
- `~/GPU Jobs/Library/list.json`: the list of them.

```json
{ "articles": [
  { "p": "folder/title.md", "title": "Title", "genre": "古代言情", "chars": 12000,
    "tags": ["…"], "series": null, "popularity": { "score": 80, "votes": 1200 }, "duplicate_of": null }
] }
```

`p`, `title`, `genre` and `chars` are needed, the rest is optional. `GENRES` in `server/jobs.js` lists the genres one can search for. The first index of 13,000 stories took over an hour.
