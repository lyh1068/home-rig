# Ollama for the Mac's chat connector
# Runs in Ubuntu on the PC, with OLLAMA from settings.js. Starts the Windows Ollama and stops that same process
# again after 8 minutes with no model loaded or loading, even if the Mac has gone away.
cd /mnt/c || exit 1
T=/mnt/c/Windows/System32; API=http://127.0.0.1:11434; LOG=$HOME/.gpu-connector-ollama.log; umask 077
curl -s -m 3 $API/api/version >/dev/null && { echo "Ollama is already running"; exit 0; }
[ -n "$OLLAMA" ] || OLLAMA=$(wslpath "$($T/cmd.exe /c 'echo %LOCALAPPDATA%' 2>/dev/null | tr -d '\r')")/Programs/Ollama/ollama.exe
[ -f "$OLLAMA" ] || { echo "Ollama was not found at $OLLAMA. Set GPU_OLLAMA in ~/.config/gpu/config on the Mac"; exit 1; }
"$OLLAMA" serve </dev/null >"$LOG" 2>&1 &
child=$!; pid=""
stop() {
  trap - EXIT HUP INT TERM
  if [ -n "$pid" ] && $T/tasklist.exe /FI "PID eq $pid" | grep -qi '^ollama\.exe'; then $T/taskkill.exe /PID "$pid" /T /F; fi
  kill "$child" 2>/dev/null; exit 0
}
trap stop EXIT HUP INT TERM
for i in $(seq 30); do
  sleep 1
  pid=$($T/netstat.exe -ano | tr -d '\r' | awk '$2 ~ /:11434$/ && $4 == "LISTENING" { print $5; exit }')
  [ -n "$pid" ] && break
done
[ -n "$pid" ] || { echo "Ollama did not start"; tail -n 3 "$LOG" | cut -c1-300; exit 1; }
echo "Ollama started, PID $pid"
exec >>"$LOG" 2>&1   # from here on, losing the connection to the Mac must not stop anything
idle=0
while [ $idle -lt 16 ]; do
  sleep 30 & wait -n "$child" $!   # wakes early if the server ends by itself
  kill -0 "$child" 2>/dev/null || { pid=""; exit 0; }
  # an open request counts as work: Ollama does not list a model until it has finished loading
  if $T/netstat.exe -ano | tr -d '\r' | awk '$2 ~ /:11434$/ && $4 == "ESTABLISHED" { f = 1 } END { exit !f }'; then idle=0; continue; fi
  case "$(curl -s -m 5 $API/api/ps)" in
    *'"models":[]'*) idle=$((idle + 1)) ;;
    '') ;;
    *) idle=0 ;;
  esac
done
echo "No model loaded for 8 minutes, stopping"
