#!/usr/bin/env bash
set -euo pipefail

project="$(cd -- "$(dirname -- "$0")" && pwd)"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [[ -z "$sdk" ]]; then
  echo 'Set ANDROID_HOME to an Android SDK containing platform and build-tools 35.' >&2
  exit 1
fi
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
source="$project/app/src/main"
out="${1:-$project/app/build/outputs/apk/sdk-debug/athena-debug.apk}"
scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT
mkdir -p "$scratch/classes" "$scratch/dex" "$(dirname -- "$out")"

"$tools/aapt2" compile --dir "$source/res" -o "$scratch/resources.zip"
sed 's/<manifest /<manifest package="app.athena.lab" /' "$source/AndroidManifest.xml" > "$scratch/AndroidManifest.xml"
"$tools/aapt2" link -I "$platform" --manifest "$scratch/AndroidManifest.xml" \
  --rename-manifest-package app.athena.lab --min-sdk-version 26 --target-sdk-version 34 \
  --version-code 3 --version-name 0.3.0 --debug-mode \
  -o "$scratch/base.apk" "$scratch/resources.zip"
javac --release 17 -classpath "$platform" -d "$scratch/classes" \
  "$source/java/app/athena/lab/MainActivity.java"
find "$scratch/classes" -name '*.class' -print > "$scratch/classes.list"
"$tools/d8" --lib "$platform" --min-api 26 --output "$scratch/dex" "@$scratch/classes.list"
jar --update --file "$scratch/base.apk" -C "$scratch/dex" classes.dex
"$tools/zipalign" -f 4 "$scratch/base.apk" "$scratch/aligned.apk"

keystore="${ATHENA_ANDROID_DEBUG_KEYSTORE:-$project/app/build/debug.keystore}"
if [[ ! -f "$keystore" ]]; then
  mkdir -p "$(dirname -- "$keystore")"
  keytool -genkeypair -keystore "$keystore" -storepass android -keypass android \
    -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 3650 -dname 'CN=Android Debug,O=Local Development,C=US'
fi
"$tools/apksigner" sign --ks "$keystore" --ks-key-alias androiddebugkey \
  --ks-pass pass:android --key-pass pass:android --out "$out" "$scratch/aligned.apk"
"$tools/apksigner" verify --verbose "$out"
