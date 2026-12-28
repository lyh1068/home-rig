# seal.sh - runs one command in Ubuntu on the PC, cut off from Windows and from other files.
# Sent through `gpu run`, with JOB (a folder in the home folder), NET (yes/no) and CMD filled in.
# Inside, other home files, the Windows drives and the link that starts Windows programs are gone.
# NET=yes is for installing: the job folder can be written. NET=no is for running: there is no network,
# the job folder is read-only unless it has a folder called out, and /tmp is in memory.
set -e
export J="$HOME/$JOB" NET CMD H="$HOME" DNS="$(cat /etc/resolv.conf)"
mkdir -p "$J/tmp"
net=(); [ "$NET" = no ] && net=(--net)
exec unshare --user --map-root-user --mount --pid --fork --kill-child --mount-proc --ipc --uts "${net[@]}" bash -c '
  set -e
  mount -t tmpfs none /mnt; mkdir -p /mnt/wsl /mnt/.j /mnt/.m; printf "%s\n" "$DNS" > /mnt/wsl/resolv.conf
  mount --bind "$J" /mnt/.j; mount --bind "$H/miniforge3" /mnt/.m
  mount -t tmpfs none "$H"; mkdir -p "$J" "$H/miniforge3"
  mount --bind /mnt/.j "$J"; mount --bind /mnt/.m "$H/miniforge3"; mount -o remount,ro,bind "$H/miniforge3"
  umount /mnt/.j /mnt/.m; rmdir /mnt/.j /mnt/.m
  if [ "$NET" = yes ]; then mount --bind "$J/tmp" /tmp
  else
    mount -t tmpfs none /tmp
    [ ! -d "$J/out" ] || mount --bind "$J/out" "$J/out"
    mount -o remount,ro,bind "$J"
  fi
  mount -t tmpfs none /run
  cd "$J"
  # Dropping every privilege last means the command cannot undo the mounts above.
  exec env -i HOME="$H" LANG=C.UTF-8 PATH=/usr/local/bin:/usr/bin:/bin LD_LIBRARY_PATH=/usr/lib/wsl/lib \
    setpriv --no-new-privs --bounding-set=-all --inh-caps=-all bash -c "$CMD"'
