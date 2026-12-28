#!/bin/bash
# Shows the player full screen, and opens it again if the browser ever closes. Starts when the desktop does.
url=http://localhost:5210/
profile=$HOME/.cache/videoboard-browser
browser=$(command -v chromium || command -v chromium-browser) || exit 1

exec 9>"${XDG_RUNTIME_DIR:-/tmp}/videoboard-kiosk.lock"
flock -n 9 || exit 0

while true; do
  until curl -fs -o /dev/null "$url"; do sleep 1; done
  # A fresh profile, so a power cut can't leave a "restore pages?" message on the screen.
  rm -rf "$profile"
  "$browser" --kiosk --user-data-dir="$profile" --password-store=basic --no-first-run --noerrdialogs \
    --disable-features=Translate --disable-pinch --overscroll-history-navigation=0 \
    --autoplay-policy=no-user-gesture-required "$url" 9>&-
  sleep 2
done
