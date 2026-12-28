# ComfyUI for the Mac's chat connector
# Runs in Ubuntu on the PC, with COMFY, MODELS_WIN, WORK and WORK_WIN from settings.js. Starts the Windows ComfyUI, reachable only from the PC itself, and stops
# that same process after 10 minutes without work. Its only add-on is ComfyUI-nunchaku, which the editing model needs.
cd "$COMFY" || exit 1
T=/mnt/c/Windows/System32; API=http://127.0.0.1:8189; USED=$HOME/.gpu-connector-comfyui; LOG=$USED.log; umask 077
exec 9>"$USED.lock"
flock -w 15 9 || { echo "ComfyUI is already running or starting"; exit 0; }
mkdir -p "$WORK"/{input,output,user} && touch "$USED"
tidy() { rm -f "$WORK"/{input,output}/request-*.png; }   # left over only from a request that was broken off
tidy
# Named directly, because Windows does not let programs started over SSH follow the link in ComfyUI\models
cat > "$WORK/models.yaml" <<YAML
connector:
    base_path: '$MODELS_WIN'
    diffusion_models: |
        diffusion_models
        unet
    text_encoders: |
        text_encoders
        clip
    vae: vae
YAML
export PYTHONDONTWRITEBYTECODE=1 WSLENV=PYTHONDONTWRITEBYTECODE   # leave no new files in the user's ComfyUI
./python_embeded/python.exe -s ComfyUI/main.py --listen 127.0.0.1 --port 8189 --disable-auto-launch \
  --disable-all-custom-nodes --whitelist-custom-nodes ComfyUI-nunchaku --disable-api-nodes --database-url sqlite:///:memory: \
  --extra-model-paths-config "$WORK_WIN\\models.yaml" \
  --input-directory "$WORK_WIN\\input" --output-directory "$WORK_WIN\\output" \
  --temp-directory "$WORK_WIN" --user-directory "$WORK_WIN\\user" </dev/null >"$LOG" 2>&1 9>&- &
child=$!; pid=""
stop() {
  trap - EXIT HUP INT TERM
  if [ -n "$pid" ] && $T/tasklist.exe /FI "PID eq $pid" | grep -qi '^python\.exe'; then $T/taskkill.exe /PID "$pid" /T /F; fi
  kill "$child" 2>/dev/null; tidy; exit 0
}
trap stop EXIT HUP INT TERM
for i in $(seq 180); do
  sleep 1; kill -0 "$child" 2>/dev/null || break
  pid=$($T/netstat.exe -ano | tr -d '\r' | awk '$2 ~ /:8189$/ && $4 == "LISTENING" { print $5; exit }')
  [ -n "$pid" ] && break
done
[ -n "$pid" ] || { echo "ComfyUI did not start"; tail -n 3 "$LOG" | cut -c1-300; exit 1; }
echo "ComfyUI started, PID $pid"
exec >>"$LOG" 2>&1   # from here on, losing the connection to the Mac must not stop anything
while [ $(( $(date +%s) - $(stat -c %Y "$USED") )) -lt 600 ]; do
  sleep 30 9>&- & wait -n "$child" $!   # wakes early if the server ends by itself
  kill -0 "$child" 2>/dev/null || { pid=""; exit 0; }
  case "$(curl -s -m 5 $API/queue)" in '{"queue_running": [], "queue_pending": []}'|'') ;; *) touch "$USED" ;; esac
done
echo "No images for 10 minutes, stopping"
