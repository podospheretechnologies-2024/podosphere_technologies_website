#!/usr/bin/env bash
# Copy the uploaded files (pictures, videos and the clients' PDFs in uploads/.private) to a folder
# of the day outside the app, so that a wrong delete or a broken deploy does not lose them.
#
# Private copies of reels (.private/reels) are left out: they are deleted after a few days, and a
# copy here would keep them longer than people are told.
#
# Files that did not change are hard links to the copy of the day before: they take no extra space.
# Only the first copy is as big as the uploads folder; after that a day costs what was added.
# This stays on the same disk. It does not help when the server itself is lost: for that, take a
# snapshot of the server or copy BACKUP_DIR to another machine.
#
# Usage: ./scripts/backup-uploads.sh          make today's copy
#        ./scripts/backup-uploads.sh --size   only say how big it would be, change nothing
# The background worker runs it every night at 2:30 IST (admin/server/files-backup.worker.ts).
# Env overrides: UPLOAD_DIRECTORY (as in .env), BACKUP_DIR, KEEP_DAYS, MIN_FREE_MB

set -euo pipefail
umask 077

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
UPLOADS="${UPLOAD_DIRECTORY:-uploads}"
[[ "$UPLOADS" = /* ]] || UPLOADS="$ROOT/$UPLOADS"
BACKUP_DIR="${BACKUP_DIR:-$HOME/podo-backups/uploads}"
KEEP_DAYS="${KEEP_DAYS:-14}"
MIN_FREE_MB="${MIN_FREE_MB:-4000}"

fail() {
  echo "$*" >&2
  exit 1
}

[[ "$KEEP_DAYS" =~ ^[1-9][0-9]*$ ]] || fail "KEEP_DAYS must be a whole number above 0."
[[ -d "$UPLOADS" ]] || fail "No uploads folder at $UPLOADS. Set UPLOAD_DIRECTORY as in .env."
UPLOADS="$(cd "$UPLOADS" && pwd -P)"

# The newest finished copy. Names are dates, so the order of the names is the order in time.
last_copy() {
  [[ -d "$BACKUP_DIR" ]] || return 0
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' | sort | tail -n 1
}

free_mb() {
  df -Pm "$BACKUP_DIR" | awk 'NR==2 { print $4 }'
}

mb_of() {
  du -sm "$1" | cut -f1
}

# Runs find in folder $1 over the files that belong in a copy.
find_files() {
  local folder="$1"
  shift
  (cd "$folder" && find . -path ./.private/reels -prune -o -type f "$@")
}

# MB of files that are not in the last copy yet (all of them when there is none).
new_mb() {
  local previous="$1"
  find_files "$UPLOADS" -printf '%s %P\n' | while read -r size name; do
    [[ -n "$previous" && -f "$previous/$name" ]] || echo "$size"
  done | awk '{ sum += $1 } END { printf "%d\n", (sum + 1048575) / 1048576 }'
}

PREVIOUS="$(last_copy)"
NEW_MB="$(new_mb "$PREVIOUS")"

if [[ "${1:-}" = "--size" ]]; then
  echo "Uploads: $(mb_of "$UPLOADS") MB in $UPLOADS"
  echo "The next copy adds about $NEW_MB MB in $BACKUP_DIR"
  echo "Last copy: ${PREVIOUS:-none}"
  exit 0
fi
[[ $# -eq 0 ]] || fail "Unknown option: $1"

BACKUP_DIR="$(realpath -m "$BACKUP_DIR")"
case "$BACKUP_DIR/" in
  "$UPLOADS"/*) fail "BACKUP_DIR must not be inside the uploads folder." ;;
esac
mkdir -p "$BACKUP_DIR"

exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || fail "Another copy is running."

TODAY="$BACKUP_DIR/$(date +%F)"
# A finished copy is never opened again, so nothing can spoil it.
if [[ -d "$TODAY" ]]; then
  echo "OK: $TODAY was made before."
  exit 0
fi

# Work in a folder that no one takes for a copy, and start it anew when a run was cut off.
WORK="$BACKUP_DIR/.unfinished"
rm -rf "${WORK:?}"

count_files() {
  find_files "$1" -printf '.' | wc -c
}
# An empty uploads folder is a fault of the server, not a reason to let the good copies go.
if [[ -n "$PREVIOUS" ]] && (($(count_files "$UPLOADS") == 0 && $(count_files "$PREVIOUS") > 0)); then
  fail "The uploads folder $UPLOADS is empty. The copies are kept as they are."
fi

# The site needs the disk more than the backup does, and a deploy stops below 3000 MB free.
FREE_MB="$(free_mb)"
((FREE_MB - NEW_MB >= MIN_FREE_MB)) ||
  fail "Not enough disk: $FREE_MB MB free, $NEW_MB MB needed, $MIN_FREE_MB MB must stay free."

# Hard links to the last copy, so files that are still the same need no space.
if [[ -n "$PREVIOUS" ]]; then cp -al "$PREVIOUS" "$WORK"; else mkdir "$WORK"; fi
# --remove-destination: a changed file gets its own place, the older copies keep the old one.
# --update skips files that are already there. Uploads never change under the same name.
find_files "$UPLOADS" -print0 |
  (cd "$UPLOADS" && xargs -0 -r cp -a --update --remove-destination --parents -t "$WORK")

# A file deleted in the app leaves the copies after KEEP_DAYS, not at once. Clients can ask us to
# delete their files, so they must not stay here for ever.
(cd "$WORK" && find . -type f -printf '%P\0') | while IFS= read -r -d '' name; do
  [[ -e "$UPLOADS/$name" ]] || rm -f -- "$WORK/$name"
done

# A file deleted while this runs is not missing, a file of another size was cut off.
MISSING="$(find_files "$UPLOADS" -mmin +5 -printf '%P\0' |
  while IFS= read -r -d '' name; do
    [[ ! -e "$UPLOADS/$name" ]] ||
      [[ "$(stat -c %s -- "$UPLOADS/$name")" = "$(stat -c %s -- "$WORK/$name" 2>/dev/null)" ]] || printf .
  done | wc -c)"
((MISSING == 0)) || fail "$MISSING files are missing in the new copy. It is not kept."

mv -T "$WORK" "$TODAY"
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' | sort |
  head -n "-$KEEP_DAYS" | while read -r old; do rm -rf "${old:?}"; done

echo "OK: $TODAY, $(count_files "$TODAY") files. All copies together $(mb_of "$BACKUP_DIR") MB, $(free_mb) MB free on the disk."
