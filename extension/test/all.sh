#!/bin/bash
# all.sh - runs every offline test, in about a minute, or two on a small machine. Needs node, python3 and ffmpeg; never touches the PC.
# test.js runs first and alone: it allows one second per answer, so it can fail when the Mac is busy.
cd "$(dirname "$0")" || exit 1
node test.js || exit 1
bad=0
python3 test-image.py & image=$!
python3 test-video.py & video=$!
others() { wait $image || bad=1; wait $video || bad=1; }
[ "$(getconf _NPROCESSORS_ONLN)" -ge 8 ] || others      # few cores, such as on GitHub: the job tests wait for the two others
node test-jobs.js || bad=1
[ "$(getconf _NPROCESSORS_ONLN)" -lt 8 ] || others
exit $bad
