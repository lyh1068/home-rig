# GPU box

Lets Claude on a Mac use a Windows gaming PC as a GPU server. The PC is switched on only when it is needed, and games always come first.

There are two parts:

| Part | For | What it does |
|---|---|---|
| <img src="extension/icon.png" width="20" alt=""> **[Home Rig](extension/README.md)** | Chats in the Claude desktop app | Asks a local model, makes and edits pictures, makes short videos, transcribes recordings, reads stories aloud, summarises and searches them, and runs one instruction on many texts |
| **[The `gpu` command](command/README.md)** | Claude Code and the Terminal | Checks and wakes the PC, runs any job in Ubuntu, copies files, and shuts the PC down safely |

Home Rig works through the `gpu` command, so set that up first. You can also use the `gpu` command alone.

It was made for one home: a Mac with Apple silicon, and a PC with Windows 11, an RTX 3090 with 24 GB and 64 GB of memory. It has been used only there. The models were chosen for a card of that size, so a smaller one needs others.

**Before you start,** read [what you give away](command/README.md#what-you-give-away). A job on the PC has administrator rights.

## Install

1. Set up the [`gpu` command](command/README.md).
2. Download `home-rig-….mcpb` from the [latest release](../../releases/latest).
3. In the Claude desktop app, open **Settings → Extensions → Advanced settings → Install Extension…** and choose that file.
4. Start a new chat and ask: "Is my GPU PC on?"
5. Set up the features you want: [what each one needs](extension/README.md#set-up-the-features).

## Publish a new version of Home Rig

1. Change the version in `extension/manifest.json` and describe the change in `extension/CHANGELOG.md`.
2. Run `extension/test/all.sh`, then commit and push.
3. Push a tag with the same version:

   ```bash
   git tag vX.Y.Z && git push origin vX.Y.Z
   ```

[GitHub](.github/workflows/release.yml) then runs the tests again, builds the package and publishes it as a release. This takes a few minutes. If a test fails, or the tag and the manifest disagree, nothing is published.

## Licence

The code and documents here are under the [MIT licence](LICENSE). You may use, change and share them, as long as you keep the copyright and licence notice. They come without any warranty.

This repository contains no models. You download them yourself, and each has its own licence. MiniMax's licence for the video model limits where and how it may be used.
