#!/bin/sh
# Runs when the container starts. If a run directory is mounted at /data
# (docker run -v ./my-run:/data:ro), expose it to the app and list its
# *_sim.root files in the Simulation dropdown. A matching *_rec.root next to
# a sim file is picked up automatically by the app.
set -e
ROOT=/usr/share/nginx/html
LIST="$ROOT/assets/config/user-files.json"
echo '[]' > "$LIST"

if [ -d /data ]; then
  mkdir -p "$ROOT/assets/files/root"
  ln -sfn /data "$ROOT/assets/files/root/user"
  first=1
  printf '[' > "$LIST"
  find /data -maxdepth 3 -name '*_sim.root' | sort | while read -r f; do
    rel=${f#/data/}
    label=$(basename "$rel" _sim.root)
    [ "$first" = 1 ] || printf ',' >> "$LIST"
    first=0
    printf '{"label":"%s (your data)","path":"assets/files/root/user/%s"}' "$label" "$rel" >> "$LIST"
  done
  printf ']' >> "$LIST"
  echo "PIONEER display: listed $(grep -o '_sim.root' "$LIST" | wc -l) simulation file(s) from /data"
fi
