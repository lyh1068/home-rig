---
name: gpu-box
description: Use the user's Windows PC with an NVIDIA card and Ubuntu in WSL as an on-demand GPU server through the `gpu` command. Use when a task needs CUDA, a lot of GPU memory or a lot of RAM, such as training, local model inference, or image, video and audio generation, when a task could use a local LLM through Ollama, or when the user mentions the GPU box, the gaming PC or the Windows machine, or asks to wake it, check it or turn it off.
---

# GPU box

The user's Windows PC is on the home network and is usually off. It may also be their gaming PC, so games come first.

| Command | Use |
|---|---|
| `gpu status` | Is it on, and what is it doing |
| `gpu wake` | Wake it and wait until ready (up to 3 minutes) |
| `gpu run 'COMMAND'` | Run in Ubuntu, starting in the home folder. Returns the real exit code |
| `gpu run -f script.sh` | Run a short local script there |
| `gpu run -i 'COMMAND' < file` | The same as `gpu run`, with a file as the command's input. Without `-i`, input is not passed on |
| `gpu push LOCAL REMOTE`, `gpu pull REMOTE LOCAL` | Copy files with rsync |
| `gpu check-off` | Check whether it is safe to shut down. Prints a one-time code |
| `gpu off CODE` | Shut down with a 60-second countdown |
| `gpu cancel-off` | Stop the countdown |

If `gpu` answers with git errors, this session still has the oh-my-zsh alias `gpu` = `git push upstream`. Check with `type gpu`. A new session fixes it. Until then `~/.local/bin/gpu` works for everything except `gpu off`, which needs a new session.

The PC's addresses and folders are in `~/.config/gpu/config`.

## Starting work
1. Run `gpu status`. If the PC is off and the task really needs it, run `gpu wake`.
2. If a game is running, do not start a job. Tell the user and ask.
3. Check free disk space in the status before downloading models or large data, and ask the user where big files belong.

## Running jobs
- Keep long jobs attached: run `gpu run` as a background command on the Mac and read its output later. The Mac must stay awake for that. Do not detach a job inside Ubuntu. The shutdown check cannot see detached jobs, and Ubuntu closes itself when idle.
- Give each project its own folder and virtual environment.
- Windows drives are at `/mnt/c`, `/mnt/d` and so on. They are slow for many small files, so keep code and environments in the Ubuntu home folder.
- Do not change, move or delete files outside the task's own folder unless the user asked for that.
- A server started with `gpu run` dies soon after the Mac's connection drops if it still prints to that connection. Send its output to a file on the PC: `</dev/null >~/NAME.log 2>&1`.
- Commands are logged on the PC in plain text, so never put passwords or tokens in them.

## Ollama, pictures and videos
If this session has the tools of Home Rig, the desktop app extension from the same repository, use them: `ask_local_model`, `make_image`, `edit_image` and `make_video`. They start what they need on the PC and stop it again. Without them, copy from the scripts in the repository's `extension/server` folder.

- Ollama and ComfyUI are Windows programs. Started through `gpu run`, they end when that command ends.
- Ollama has no password. While it listens on the network, any device there can use it, so do not leave it running for no reason. Stop only a server that you started.
- Started through `gpu run`, ComfyUI does not find models behind a linked folder, because Windows refuses to follow the link ("untrusted mount point"). Name the real folder in a file passed with `--extra-model-paths-config`, as `serve-comfyui.sh` does.
- A large language model and ComfyUI rarely fit on the card together. Unload one, and check that its memory is free, before using the other.

## Turning it off
Only the user decides this. When the work is finished, offer it; do not do it unasked.
1. Run `gpu check-off`.
2. Show the user the whole report, including the notes, and ask whether to shut down.
3. Only after a clear yes to that report, run `gpu off CODE`. An earlier or general approval does not count.
4. If it is refused, report why. Use `gpu off CODE anyway` only if the user has seen the blockers and says to go ahead.
5. Confirm with `gpu status` about two minutes later.

Always run it as a command of its own, typed exactly `gpu off CODE`: no path in front, no variables, not inside a script and not joined to other commands. The rule that makes Claude Code ask the user matches that exact text, so any other form could skip the question.

Never shut down, restart or sleep the PC in any other way, including through `gpu run`. Never use the PC's SSH key directly.

## If something fails
- The connection drops during a job: the job may still be running without output. `gpu status` lists it. Either let it finish or stop that one process with `gpu run 'pkill -f PATTERN'`, using a pattern that matches only your job. Write important results to files so they survive this.
- `gpu wake` gets no answer: ask the user to press the power button.
- "Command is not allowed with this key": the PC accepts only the commands above. Do not look for a way around it; tell the user what you needed.
