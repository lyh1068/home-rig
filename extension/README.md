<img src="icon.png" width="96" alt="Home Rig icon: a house with a graphics card fan inside">

# Home Rig

Lets chats in the Claude desktop app on a Mac use your own Windows PC with a strong graphics card.

It has a fixed set of tools. It cannot run other commands, copy other files, download models or shut the PC down.

## What you can ask for

| Ask, for example | Tool | Result |
|---|---|---|
| "Is my GPU PC on?" "Wake it" | `gpu_status`, `gpu_wake` | In the chat |
| "Ask my local model …" | `ask_local_model` | In the chat |
| "Make a picture of … on my PC" | `make_image` | `Pictures/GPU PC` |
| "Make that picture a winter scene" "Paint the car in photo.jpg red" | `edit_image` | `Pictures/GPU PC`, as a new file |
| "Make a short video of a fox in the snow" "Bring that picture to life" | `make_video` | `GPU Jobs/Videos` |
| "Transcribe my new recordings" | `make_transcripts` | `GPU Jobs/Transcripts` |
| "Make audiobooks of the first three" | `make_audiobook` | `GPU Jobs/Audiobooks` |
| "Write a spoiler-free summary of …" | `summarize_stories` | `GPU Jobs/Summaries` |
| "Find the story where she breaks off the engagement but secretly helps him" | `find_stories` | In the chat |
| "Update the story search" | `update_story_index` | The search knows new stories |
| "Translate every text in the folder into English" | `start_text_batch` | `GPU Jobs/Batch results` |
| "How is the job going?" "Show me the result" "Stop it" | `long_jobs`, `read_job_result`, `stop_long_job` | In the chat |
| "Free the graphics card" | `unload_local_model` | The memory is free for a game |

`get_local_answer` fetches an answer or picture that was not ready yet. Claude uses it by itself.

## Install

You need the [`gpu` command](../command/README.md), working. Long jobs, videos included, also need Node.js and ffmpeg on the Mac: `brew install node ffmpeg`.

1. Download `home-rig-….mcpb` from the [latest release](../../../releases/latest).
2. In the Claude desktop app, open **Settings → Extensions → Advanced settings → Install Extension…** and choose the file.
3. Start a new chat and ask: "Is my GPU PC on?"

Claude asks before it uses a tool. "Always allow" is reasonable for `gpu_status`, `get_local_answer`, `long_jobs`, `find_stories` and `stop_long_job`.

## Set up the features

Set up only what you want. Folders on the PC go in `~/.config/gpu/config` on the Mac, written the Windows way, such as `'D:\ComfyUI_windows_portable'`. [`config.example`](../command/mac/config.example) lists them all.

### The local model, summaries and text batches
1. Install [Ollama](https://ollama.com/download) on Windows.
2. The Mac talks to it over your home network, so let it listen there. In a Windows terminal, run `setx OLLAMA_HOST 0.0.0.0`, and allow Ollama if the Windows firewall asks. It has no password, so do this only in a network you trust.
3. Get the model, about 18 GB: `ollama pull hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_XL`. Another model needs a change of `DEFAULT_MODEL` in `server/index.js`; in a chat you can name any model you have.
4. For long texts, also run `setx OLLAMA_CONTEXT_LENGTH 65536`, `setx OLLAMA_FLASH_ATTENTION 1` and `setx OLLAMA_KV_CACHE_TYPE q8_0`. These were set in all tests.
5. Quit Ollama and turn off its start with Windows. Home Rig starts it when needed and stops it again.

### Pictures
1. Unpack a [portable ComfyUI](https://github.com/Comfy-Org/ComfyUI/releases) on the PC and set `GPU_COMFYUI` to the folder that contains `python_embeded`. Version 0.4.0 was tested.
2. For editing, install the add-on [ComfyUI-nunchaku](https://github.com/nunchux-ai/ComfyUI-nunchaku) in it, as its own page describes. Version 1.0.2 was tested.
3. Put the models in `ComfyUI\models`, or in a folder of your own and set `GPU_MODELS` to it. The names must stay as they are:

   | Folder | For making | For editing |
   |---|---|---|
   | `diffusion_models` | `z_image_turbo_bf16.safetensors` | `svdq-int4_r128-qwen-image-edit-2509-lightningv2.0-4steps.safetensors` |
   | `text_encoders` | `qwen_3_4b.safetensors` | `qwen_2.5_vl_7b_fp8_scaled.safetensors` |
   | `vae` | `ae.safetensors` | `qwen_image_vae.safetensors` |
   | Get them from | [Comfy-Org/Z-Image-Turbo](https://huggingface.co/Comfy-Org/Z-Image-Turbo) | [nunchaku-qwen-image-edit-2509](https://huggingface.co/nunchaku-ai/nunchaku-qwen-image-edit-2509) for the first, [Comfy-Org/Qwen-Image](https://huggingface.co/Comfy-Org/Qwen-Image) for the others |
   | Size | 21 GB | 22 GB |

   The editing model is the kind for RTX 30 and 40 cards. An RTX 50 card needs the `fp4` file from the same place, and its name in `EDITOR` in `server/image.py`. This was not tested.

### Videos
1. Unpack a portable ComfyUI and set `GPU_VIDEO_COMFYUI` to its folder. Version 0.50.0 was tested.
2. Put these five files from [Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3), 37 GB, in its `ComfyUI\models`, or in a folder of your own and set `GPU_VIDEO_MODELS`:

   | Folder | File |
   |---|---|
   | `diffusion_models` | `minimax_h3_fl2va_pruned_w6a8.safetensors` |
   | `text_encoders` | `qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` |
   | `loras` | `minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors` |
   | `vae` | `minimax_h3_video_vae_int8_convrot.safetensors`, `minimax_h3_audio_vae_fp32.safetensors` |

3. Read [MiniMax's licence](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) first. It has limits on where and how the model may be used.

Models load many times faster from an SSD. If a model folder is a link, put the real folder in the settings: ComfyUI cannot follow the link when it is started from the Mac.

### Transcripts, audiobooks and story search
Install [Miniforge](https://github.com/conda-forge/miniforge) in Ubuntu, in `~/miniforge3`. Then run these on the Mac from your copy of this repository, with the PC on, in this order:

| Feature | Installer | Space |
|---|---|---|
| Transcripts | `extension/pc/install-transcripts.sh` | 6 GB on the PC |
| Audiobooks | `extension/pc/install-audiobooks.sh` | 12 GB more on the PC |
| Story search | `extension/pc/install-search.sh` | 1.2 GB more on the PC, 0.7 GB on the Mac, and the index |

Running an installer again repairs that feature. The story search needs a Mac with Apple silicon, and a library of stories: see [NOTES.md](NOTES.md#your-story-library).

## Good to know

- **Games come first.** Nothing starts during a game. If you start one, a long job lets go of the card within about two minutes and carries on some minutes after you quit. A video lets go within about 10 seconds, and that clip starts over afterwards. To play at once, ask for the job to be stopped.
- **The first answer is slower.** Loading the model takes about 45 seconds from an SSD; after that, answers take seconds. It unloads about 10 minutes after the last question.
- **One kind of work at a time.** The language model, the model that makes pictures, the one that edits them and the one for videos do not fit on the card together, and every switch means loading again. Ask for all your pictures in one go, then for the edits.
- **One long job at a time**, with at most 500 files and 12 hours. The PC must already be on, and stays on afterwards. During a text batch or summaries you can still ask the same model questions.
- **Nothing is done twice.** Files that already have a result are skipped, so after a stop you can ask a chat to "carry on with the rest". To redo a file, move its result away first.
- **Before shutting down:** Ollama stops by itself about 8 minutes after its model unloads. Until then the shutdown check lists it as a job.

## Your files

Put files in these folders inside `GPU Jobs` in your home folder:

| Folder | Put in |
|---|---|
| `Recordings` | Sound or video to transcribe |
| `Stories` | Your own `.txt` or `.md` stories. Stories from the library need no copying |
| `Texts` | `.txt`, `.md` or `.srt` files for a text batch |
| `Pictures` | Photos or pictures to edit, or to begin a video with: PNG, JPEG, HEIC, WebP, TIFF or BMP |

Chats can use only files directly in these four folders, chosen by name, and pictures made earlier. Stories may also come from the library. They cannot add, change or delete them.

## What Claude sees

| Feature | Sent to Claude | Stays on your machines |
|---|---|---|
| Local model, making pictures | The question, the answer, a small preview of the picture | The full picture |
| Editing pictures | Its file name, what to change, a small preview of the result | The original and the full result. Ask for "no preview" and Claude does not get the result either |
| Videos | The description it wrote, the file name and progress | The clip, until a chat asks for six still frames of it with `read_job_result`. A picture you begin with stays here too |
| Transcripts, audiobooks, summaries, batches | File names, titles and progress | The files and results, until a chat opens one with `read_job_result` |
| Story search | Your question; for each story its title, file name, genre, popularity and up to 160 characters | The rest of the text |

The local model sees only what is in the question, not the rest of the chat. Ollama has no password: while it runs, other devices on your home network and Tailscale can use it.

## Feature by feature

### Pictures
- **Making:** a chat chooses the description, the shape (square, landscape or portrait) and the seed. The model is Z-Image Turbo.
- **Editing:** a chat names one picture and says what to change and what must stay. The model is Qwen Image Edit 2509. The picture can be one made earlier or one of yours in `GPU Jobs/Pictures`.
- **Time:** the first picture takes about 2 minutes and the first edit up to 5, because the model has to load. After that each takes about half a minute.
- **An edit never changes the original.** The result is a new file of about one megapixel, so a large photo comes back smaller.
- **What works:** in tests it changed the light, the season and a colour, added an animal and painted lettering, and left the rest alone. A whole new style, such as watercolour, came out weak.
- **Small things can change too.** The model draws the whole picture again. Check faces and small lettering.
- Place, date and camera details of a photo are left out of the copy that goes to the PC, and the PC keeps no copy afterwards.
- Your own ComfyUI settings, workflows and output folders are not touched.

### Videos
- **What you get:** an MP4 file of 3 to 10 seconds with sound, from a description alone or beginning with a picture. People in it can speak. The model is MiniMax H3.
- **Two sizes**, each also upright or square. Times are per clip, plus half a minute to 2 minutes of loading for the first one of a queue:

  | Size | 5 seconds | 10 seconds |
  |---|---|---|
  | Draft, 864x480 | 1.5 minutes | 4 minutes |
  | Full, 1344x768 | 6.5 minutes | 21 minutes |

- **A good way to work:** let a chat make a few pictures for the first frame, pick one, have two drafts made from it, then ask for the full size. The full size is a new take, not a sharper copy of the draft.
- **Several at once:** ask for up to 4 versions of a clip, and add more while it runs.
- **Claude cannot watch a clip.** It can look at six still frames if you ask it to, but you have to judge the movement and the sound.
- **What goes wrong:** people sometimes appear who were not asked for, and objects can change during a fast scene.
- The clip carries its description and settings inside the file. Keep that in mind if you pass one on.
- MiniMax's licence for this model has limits on where and how it may be used. Read it before you share or publish a clip.

### Transcripts
You get a text file with times and an SRT file for subtitles. In a clear Chinese test clip about 5% of the characters were wrong, mostly words that sound the same. Check names and numbers.

### Audiobooks
- For stories that are mainly in Chinese, read by the voice Serena. One hour of sound takes about 45 MB.
- Ask for up to 100 stories at a time, and add more while it runs.
- Every passage is transcribed again and compared with the text, because the voice sometimes skips a sentence. The job tells you at which times words may still be wrong.
- A stopped story carries on where it was for two weeks.

### Summaries

| Kind | What the model reads | Time |
|---|---|---|
| Spoiler-free | Only the opening, at most 3,000 characters | 15 seconds to a minute |
| Full, gives everything away | Every character, up to 250,000 | 2 minutes for 5,000 characters, 7 for 50,000, 28 for 200,000 |

- Summaries are in Chinese unless you ask for English.
- **A spoiler-free one can still spoil** a story that itself begins with the ending.
- **A full one has mistakes.** About 4 in 100 statements were wrong in tests. Stories with a twist, tangled family ties or more than about 60,000 characters do worse. Check the story before relying on a detail.

### Story search
- It searches a [library of your own](NOTES.md#your-story-library), and works with the PC off. The tests used about 13,000 Chinese stories.
- Concrete details work best: 72% of detailed Chinese descriptions had the right story in the first 8, but only 23% of vague ones. If it is not there, add a detail or a character's name.
- "Stories like 《…》" works well too.
- After adding stories, ask a chat to update the story search. This needs the PC.

### Text batches
Long texts are split and each part is handled separately. That suits translation. For a story, use a summary instead.

## Remove it

- **Home Rig:** uninstall it under **Extensions** in the app's settings.
- **Only the story search:** delete `~/Library/Application Support/gpu-jobs/search` on the Mac and `~/gpu-search` in Ubuntu on the PC. Getting it back takes over an hour of indexing.
- **The speech software:** delete `~/gpu-transcripts` and `~/gpu-audiobooks` in Ubuntu on the PC. The story search installer needs `~/gpu-audiobooks`.

How it works inside, the test results and how to change it: [NOTES.md](NOTES.md). What changed when: [CHANGELOG.md](CHANGELOG.md).
