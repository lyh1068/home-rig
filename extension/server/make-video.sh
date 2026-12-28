# Video job from the Mac's chat connector
# Runs in Ubuntu on the PC. The first line on standard input is video.py from this extension, written as one JSON
# string, because the gpu command takes only short scripts. The requests follow it, and video.py reads those as data.
exec python3 -c 'import json, sys; exec(compile(json.loads(sys.stdin.readline()), "video.py", "exec"))'
