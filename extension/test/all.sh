#!/bin/bash
# all.sh - runs every offline test, in about a minute. Needs node, python3 and ffmpeg; never touches the PC.
# test.js runs first and alone: it allows one second per answer, so it can fail when the Mac is busy.
cd "$(dirname "$0")" || exit 1
node test.js || exit 1
python3 test-image.py & image=$!
python3 test-video.py & video=$!
node test-jobs.js; jobs=$?
wait $image; image=$?
wait $video && [ $image = 0 ] && [ $jobs = 0 ]
