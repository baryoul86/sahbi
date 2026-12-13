#!/usr/bin/env bash
# Costruisce la NUOVA app Android di Sahbi (Capacitor, senza Chrome): AdMob + Google Play Billing nativi.
# Stesso nome di pacchetto (bond.sahbi.app) e stessa chiave di caricamento: su Google Play è un semplice aggiornamento.
set -euo pipefail
ROOT="$(pwd)"; OUT="$ROOT/out"; mkdir -p "$OUT"
SUF=""; [ "${BETA:-0}" = "1" ] && SUF="-prova"
RUN="${RUN:-1}"; P="${KEY_PASSWORD:?manca SAHBI_KEY_PASSWORD}"
REPO_URL="https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"

echo "== Chiave di caricamento (la stessa dell'app attuale)"
git fetch -q "$REPO_URL" android-key
git show FETCH_HEAD:upload.jks.enc > "$ROOT/upload.jks.enc"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:KEY_PASSWORD -in "$ROOT/upload.jks.enc" -out "$ROOT/upload.jks"
keytool -list -v -keystore "$ROOT/upload.jks" -alias sahbi -storepass "$P" | grep -E "SHA256:" | sed 's/.*SHA256: *//' > "$OUT/sha256.txt"
echo "Impronta: $(cat "$OUT/sha256.txt")"

echo "== Progetto Capacitor"
cd "$ROOT/android-app"
npm install --no-audit --no-fund
npx cap add android
npx capacitor-assets generate --android --iconBackgroundColor '#0F2E24' --splashBackgroundColor '#FFFFFF' || echo "::warning::icone non generate"
RUN="$RUN" BETA="${BETA:-0}" python3 ../android-ci/patch.py
npx cap sync android

echo "== Compilazione"
cd android
chmod +x ./gradlew
./gradlew --no-daemon -q bundleRelease assembleRelease

echo "== Firma"
BT="$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)"
AAB="$(ls app/build/outputs/bundle/release/*.aab | head -1)"
APKU="$(ls app/build/outputs/apk/release/*.apk | head -1)"
cp "$AAB" "$OUT/sahbi-app-$RUN$SUF.aab"
jarsigner -keystore "$ROOT/upload.jks" -storepass "$P" -keypass "$P" -sigalg SHA256withRSA -digestalg SHA-256 "$OUT/sahbi-app-$RUN$SUF.aab" sahbi >/dev/null
"$BT/zipalign" -f -p 4 "$APKU" "$OUT/aligned.apk"
"$BT/apksigner" sign --ks "$ROOT/upload.jks" --ks-key-alias sahbi --ks-pass env:KEY_PASSWORD --key-pass env:KEY_PASSWORD --out "$OUT/sahbi-app-$RUN$SUF.apk" "$OUT/aligned.apk"
rm -f "$OUT/aligned.apk" "$ROOT/upload.jks" "$ROOT/upload.jks.enc"
ls -la "$OUT"
echo "== FATTO"
