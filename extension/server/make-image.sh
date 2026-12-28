# Image request from the Mac's chat connector
# Runs in Ubuntu on the PC. The first line on standard input is image.py from this extension, written as one JSON
# string, because the gpu command takes only short scripts. The request follows it, and image.py reads that as data.
exec python3 -c 'import json, sys; exec(compile(json.loads(sys.stdin.readline()), "image.py", "exec"))'
