#!/usr/bin/env bash
set -euo pipefail

apk=$1
build_number=$2
certificate=$3
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
if [[ -z "$sdk" ]]; then
  echo "Set ANDROID_HOME to an Android SDK with Build Tools installed." >&2
  exit 1
fi
signer="$sdk/build-tools/35.0.0/apksigner"
if [[ ! -x "$signer" ]]; then
  echo "Install Android SDK Build Tools 35.0.0." >&2
  exit 1
fi

verified=$("$signer" verify --print-certs "$apk")
actual=$(awk -F ': ' '/^Signer #[0-9]+ certificate SHA-256 digest:/{print $2}' <<<"$verified")
if [[ "$actual" != "$(cat "$certificate")" ]]; then
  echo "The APK signing certificate does not match the original Sobok certificate." >&2
  printf '%s\n' "$verified" >&2
  exit 1
fi

package=$("${signer%/*}/aapt" dump badging "$apk" | sed -n '1p')
if [[ "$package" != "package: name='com.sobok.baby' versionCode='$build_number' "* ]]; then
  echo "The APK application ID or version code does not match this release." >&2
  exit 1
fi
