#!/bin/sh
# Runs when the container starts. If a run folder is mounted at /data
# (docker run -v "$PWD":/data:ro ..., or ./pioneer-display), expose it to the
# app and list what it holds in assets/config/user-files.json:
#   simulations  *_sim.root, each with the *_rec.root next to it if there is one
#   geometries   *.gdml (not the *_raw.gdml duplicate), geometry *.root,
#                *.tg, and mesh parts (.obj .stl .ply .gltf .glb)
# The browser pairs each run with its geometry (same geometry SHA1) and checks
# what each .root really is, so a wrong guess here is harmless.
set -e
ROOT=/usr/share/nginx/html
LIST="$ROOT/assets/config/user-files.json"
echo '{"simulations":[],"geometries":[]}' > "$LIST"

[ -d /data ] || exit 0

mkdir -p "$ROOT/assets/files/root"
ln -sfn /data "$ROOT/assets/files/root/user"
URL=assets/files/root/user

# JSON string body: escape backslashes and double quotes.
esc() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

FILES=$(mktemp)
find /data -maxdepth 4 -type f ! -path '*/.*' | sort > "$FILES"

{
  printf '{"simulations":['
  sep=''
  grep -E '_sim\.root$' "$FILES" | while read -r f; do
    rel=${f#/data/}
    reco=${f%_sim.root}_rec.root
    printf '%s{"label":"%s","path":"%s/%s"' "$sep" "$(esc "$rel")" "$URL" "$(esc "$rel")"
    [ -f "$reco" ] && printf ',"reco":"%s/%s"' "$URL" "$(esc "${reco#/data/}")"
    printf '}'
    sep=','
  done
  printf '],"geometries":['
  sep=''
  grep -Ei '\.(gdml|root|tg|obj|stl|ply|gltf|glb)$' "$FILES" | grep -Ev '(_sim|_rec|_hst(_[a-z]+)?)\.root$|_raw\.gdml$' | while read -r f; do
    rel=${f#/data/}
    printf '%s{"label":"%s","path":"%s/%s"}' "$sep" "$(esc "$rel")" "$URL" "$(esc "$rel")"
    sep=','
  done
  printf ']}'
} > "$LIST"
echo "PIONEER display: /data has $(grep -c '_sim\.root$' "$FILES" || true) simulation(s); listed in $LIST"
rm -f "$FILES"
