#!/usr/bin/env bash
set -euo pipefail

root=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
cd "$root"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "Commit the source changes before preparing an APK release." >&2
  exit 1
fi

remote_refs=$(git ls-remote origin refs/heads/main 'refs/heads/apk-release/build-*')
source=$(git rev-parse HEAD)
remote_main=$(awk '$2 == "refs/heads/main" { print $1 }' <<<"$remote_refs")
if [[ "$source" != "$remote_main" ]]; then
  echo "Check out the source commit currently on origin/main before building." >&2
  exit 1
fi

last_build=$(awk -F / '/refs\/heads\/apk-release\/build-[0-9]+$/ { sub(/^build-/, "", $NF); if ($NF+0 > max) max=$NF+0 } END { print (max > 2 ? max : 2) }' <<<"$remote_refs")
build_number=$((last_build + 1))
tag="build-$build_number"
release_branch="apk-release/$tag"

(cd android && SOBOK_BUILD_NUMBER="$build_number" ./gradlew --no-daemon assembleDebug)
apk="$root/android/app/build/outputs/apk/debug/app-debug.apk"
"$root/scripts/verify-release-apk.sh" "$apk" "$build_number" "$root/android/release-certificate.sha256"

scratch=$(mktemp -d)
checkout="$scratch/sobok-release"
cleanup() {
  if [[ -d "$checkout" ]]; then
    git worktree remove --force "$checkout"
  fi
  rmdir "$scratch"
}
trap cleanup EXIT
git worktree add --detach "$checkout" "$source"
mkdir "$checkout/release"
cp "$apk" "$checkout/release/sobok-debug.apk"
(cd "$checkout/release" && sha256sum sobok-debug.apk > sobok-debug.apk.sha256)
git -C "$checkout" add release/sobok-debug.apk release/sobok-debug.apk.sha256
git -C "$checkout" commit -m "Prepare signed Sobok APK $build_number"
git -C "$checkout" push origin "HEAD:refs/heads/$release_branch"
echo "GitHub Actions will verify and publish $tag from $release_branch."
