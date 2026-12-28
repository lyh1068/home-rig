# The `gpu` command

Lets a Mac, and Claude Code on it, use a Windows PC on the same network: check it, wake it, run jobs in Ubuntu, copy files and shut it down safely.

## What you give away

Read this before you set it up.

- **A job can do nearly anything on the PC.** `gpu run` starts commands in Ubuntu. From there they can reach your Windows files and start Windows programs, with administrator rights. Whoever uses the key on your Mac can do the same.
- **The gatekeeper limits the key, not the jobs.** The key works only for the commands below. That protects you from accidents, such as a shutdown during a game, not from a harmful job.
- **Claude Code asks before `gpu run`** as long as its permission prompts are switched on.
- Do not use it on a PC that holds things you cannot afford to lose, or that belongs to somebody else.

## Daily use

Ask Claude Code, for example "run this on the GPU box" or "is the GPU box still on?". The same commands work in Terminal:

| Command | What it does |
|---|---|
| `gpu status` | Is the PC on, and what is it doing |
| `gpu wake` | Wakes it and waits until it is ready |
| `gpu run 'COMMAND'` | Runs a command in Ubuntu on the PC |
| `gpu run -f script.sh` | Runs a local script there |
| `gpu run -i 'COMMAND' < file` | The same as `gpu run`, and passes the file to the command as its input |
| `gpu push LOCAL REMOTE` | Copies to the PC. `D:` is `/mnt/d` |
| `gpu pull REMOTE LOCAL` | Copies from the PC |
| `gpu check-off` | Says whether it is safe to shut down, and gives a code that is valid for 10 minutes |
| `gpu off CODE` | Shuts down after a 60-second countdown |
| `gpu off CODE anyway` | Shuts down although the report said no. Only for things that were in the report |
| `gpu cancel-off` | Stops the countdown. `shutdown /a` on the PC does the same |

Claude can check and wake the PC without asking. Other jobs go through Claude Code's normal permission check. Before a shutdown it must show you a fresh report and get your yes.

## What you need

- A Mac with [Claude Code](https://claude.com/claude-code).
- A PC with Windows 11 and an NVIDIA card, connected by cable if you want to wake it from the Mac.
- An administrator account on the PC with a password.

## Set up the PC

1. Install Ubuntu: in PowerShell as administrator, run `wsl --install -d Ubuntu`, restart, and choose a user name when Ubuntu opens.
2. Turn on Windows' own SSH server, in the same PowerShell:

   ```powershell
   Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
   Set-Service sshd -StartupType Automatic
   Start-Service sshd
   ```

3. Copy the folder `command/pc` to the PC. In PowerShell as administrator, run this in that folder. It puts the gatekeeper in `C:\ProgramData\gpu-gate`, where only administrators can change it, and writes `install-log.txt`, which should end with "DONE".

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install-pc.ps1
   ```

4. In Ubuntu, in the same folder: `sudo install -m 755 gpu-job /usr/local/bin/gpu-job`.
5. Look at `$gameDirs` near the top of [`gate.ps1`](pc/gate.ps1). Programs from those folders count as games. If yours are somewhere else, add the folder there and in [`video.py`](../extension/server/video.py), then repeat step 3.

## Set up the Mac

1. Copy [`mac/config.example`](mac/config.example) to `mac/config` and fill in the first part: user name and addresses.
2. With the PC on, run the installer from your copy of this repository:

   ```bash
   bash command/mac/install.sh
   ```

3. It shows the fingerprint of the computer that answered and says how to compare it with your PC. Answer yes only if they match.
4. It may ask for your Windows password once, to register the Mac's key.
5. If macOS asks whether Terminal or Claude may find devices on your local network, allow it. The wake signal needs that.
6. Open a new Terminal window and restart Claude Code.

The installer keeps your settings in `~/.config/gpu/config`; change them there afterwards. It also puts a [guide for Claude Code](mac/SKILL.md) in `~/.claude/skills/gpu-box`, and tells Claude Code in `~/.claude/settings.json` which `gpu` commands may run without asking. It saves a copy of that file first.

## Test waking it

Shut the PC down from the Start menu, wait until it is fully off, and run `gpu wake`. If nothing happens within 3 minutes, start it with the power button and look at two places:

- **BIOS, power settings:** turn on "Wake on LAN" or "Power on by PCI-E", and turn off "ErP".
- **Windows:** turn off "fast startup" in the power options, and allow the network card to wake the computer in Device Manager.

## What protects you

- The Mac's key works only with the gatekeeper.
- The PC refuses to shut down without a fresh code, or while a game, a job, heavy load or a Windows update is running.
- Commands are recorded in `C:\ProgramData\gpu-gate\log.txt`. Do not put passwords in them.

## Take the access away

In PowerShell as administrator on the PC:

```powershell
powershell -ExecutionPolicy Bypass -File C:\ProgramData\gpu-gate\remove-key.ps1
```

Run it from the account that the Mac signs in with.
