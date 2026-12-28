#!/bin/bash
# install.sh - sets up the gpu command and Claude's instructions on the Mac.
# Run it yourself in Terminal: it may ask for your Windows password once.
set -eu
SRC=$(cd "$(dirname "$0")" && pwd)
CONF="$HOME/.config/gpu"; KEY="$HOME/.ssh/gpu_claude"; BIN="$HOME/.local/bin"
SKILL="$HOME/.claude/skills/gpu-box"; SETTINGS="$HOME/.claude/settings.json"
[ -f "$CONF/config" ] || [ -f "$SRC/config" ] || { echo "First copy $SRC/config.example to $SRC/config and fill it in."; exit 1; }

echo "1/5 Installing the gpu command"
mkdir -p "$CONF" "$BIN" "$SKILL" "$HOME/.ssh"; chmod 700 "$HOME/.ssh"
cp "$SRC/gpu" "$BIN/gpu"; chmod 755 "$BIN/gpu"
if [ -f "$CONF/config" ]; then echo "    Keeping your settings in $CONF/config"; else cp "$SRC/config" "$CONF/"; fi
cp "$SRC/SKILL.md" "$SKILL/SKILL.md"
. "$CONF/config"
case ":$PATH:" in
  *":$BIN:"*) ;;
  *) if ! grep -qs 'added by gpu-box' "$HOME/.zshrc"; then
       printf '\nexport PATH="$HOME/.local/bin:$PATH" # added by gpu-box\n' >> "$HOME/.zshrc"
       echo "    Added ~/.local/bin to your PATH in ~/.zshrc"
     fi ;;
esac
# A shell alias or function called gpu would run instead of this command. The oh-my-zsh git plugin
# has one that means "git push upstream", so look at what the user's own shell ends up with.
if command -v zsh >/dev/null 2>&1; then
  clash=$(DISABLE_AUTO_UPDATE=true zsh -ic 'whence -w gpu' </dev/null 2>/dev/null | tail -1 || true)
  case "$clash" in
    "gpu: alias")
      printf '\nunalias gpu 2>/dev/null # added by gpu-box: frees the name for the gpu command\n' >> "$HOME/.zshrc"
      echo "    Your shell had an alias called gpu. Added a line to the end of ~/.zshrc that removes it" ;;
    "gpu: function")
      echo "    WARNING: your shell has a function called gpu, which hides this command. Rename it before you use gpu." ;;
  esac
fi

echo "2/5 Creating a key that only Claude's gpu command uses"
if [ -f "$KEY" ]; then echo "    Keeping the existing key"; else ssh-keygen -q -t ed25519 -N "" -C claude-mac -f "$KEY"; fi

echo "3/5 Telling Claude Code what it may do without asking"
if command -v python3 >/dev/null 2>&1; then
  python3 - "$SETTINGS" <<'EOF'
import json, os, shutil, sys, time
path = sys.argv[1]
data = {}
if os.path.exists(path):
    with open(path) as f: data = json.load(f)
    shutil.copy(path, path + '.backup-' + time.strftime('%Y%m%d%H%M%S'))
perms = data.setdefault('permissions', {})
# "gpu run" is left out on purpose: an allow rule would let jobs skip Claude Code's own safety check
rules = {
    'allow': ['Bash(gpu status)', 'Bash(gpu wake)', 'Bash(gpu check-off)', 'Bash(gpu cancel-off)'],
    'ask':   ['Bash(gpu off *)'],
    'deny':  ['Bash(ssh *gpu_claude*)'],
}
for kind, wanted in rules.items():
    have = perms.setdefault(kind, [])
    have.extend(r for r in wanted if r not in have)
with open(path, 'w') as f:
    json.dump(data, f, indent=2, ensure_ascii=False); f.write('\n')
print('    Updated ' + path)
EOF
else
  echo "    python3 not found, so this step was skipped. Claude will ask before every gpu command."
fi

echo "4/5 Registering the key with the PC (your own Windows login is used once)"
if [ ! -s "$CONF/known_hosts" ]; then
  # From now on the gpu command talks only to the computer with this key
  for h in $GPU_HOSTS; do
    host=$(ssh-keyscan -T 5 -t ed25519 "$h" 2>/dev/null | awk '$2 == "ssh-ed25519" { print "gpu-box", $2, $3; exit }' || true)
    [ -n "$host" ] && break
  done
  [ -n "$host" ] || { echo "The PC does not answer at: $GPU_HOSTS. Is it on, and is its OpenSSH Server running?"; exit 1; }
  echo "    This computer answered at $h. The first time, check that it is your PC: run this in PowerShell there"
  echo "        ssh-keygen -lf C:\\ProgramData\\ssh\\ssh_host_ed25519_key.pub"
  echo "    and compare the part that begins with SHA256:"
  echo "        $(echo "$host" | ssh-keygen -lf - | cut -d' ' -f2)"
  read -r -p "    Is it the same? Type yes: " same
  [ "$same" = yes ] || { echo "Nothing was registered."; exit 1; }
  echo "$host" > "$CONF/known_hosts"
fi
PUB=$(cat "$KEY.pub"); ok=no
for h in $GPU_HOSTS; do
  if ssh -o ConnectTimeout=5 -o HostKeyAlias=gpu-box -o "UserKnownHostsFile=$CONF/known_hosts" -o StrictHostKeyChecking=yes \
       "$GPU_USER@$h" "powershell -NoProfile -ExecutionPolicy Bypass -File C:\\ProgramData\\gpu-gate\\add-key.ps1 \"$PUB\""; then ok=yes; break; fi
done
if [ $ok = no ]; then
  echo
  echo "Could not register it from here. On the PC, open PowerShell as administrator and run this one line:"
  echo "powershell -ExecutionPolicy Bypass -File C:\\ProgramData\\gpu-gate\\add-key.ps1 \"$PUB\""
  echo "Then test on the Mac with: $BIN/gpu status"
  exit 1
fi

echo "5/5 Testing"
"$BIN/gpu" status
echo; echo "Done. Open a new Terminal window and restart Claude Code to pick this up."
