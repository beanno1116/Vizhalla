#!/bin/bash
# Turns a Raspberry Pi into a video board player, or updates one. Slides that are already on it are kept.
#   sudo bash install.sh
#   sudo bash install.sh --server http://192.168.1.10:5200 --screen front-counter
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
settings=/etc/videoboard/player.env
target=/opt/videoboard
fail() { echo "$*" >&2; exit 1; }

server='' screen=''
while [ $# -gt 0 ]; do
  case $1 in
    --server) server=${2:-}; shift 2 || fail "--server needs an address." ;;
    --screen) screen=${2:-}; shift 2 || fail "--screen needs an id." ;;
    *) fail "I don't know '$1'. Use --server and --screen, or neither to be asked." ;;
  esac
done

[ "$(id -u)" = 0 ] || fail "Run it with sudo: sudo bash install.sh"
[ "$(dpkg --print-architecture)" = arm64 ] || fail "This needs the 64-bit Raspberry Pi OS. Install that on the card first."
[ -f "$here/app/VideoBoard.Player" ] || fail "The app folder is missing. Unpack the whole package first."
# Whoever the desktop logs in as.
person=${SUDO_USER:-}
if [ -z "$person" ] || [ "$person" = root ]; then person=$(getent passwd 1000 | cut -d: -f1); fi
[ -n "$person" ] || fail "There is no user for the desktop to log in as."
person_home=$(getent passwd "$person" | cut -d: -f6)

# ---- Which server, and which screen

current() { sed -n "s/^$1=//p" "$settings" 2>/dev/null || true; }
ask() { # question, current value
  local answer
  read -r -p "$1${2:+ [$2]}: " answer </dev/tty
  echo "${answer:-$2}"
}
[ -n "$server" ] || server=$(ask "Address of the board server, such as 192.168.1.10" "$(current Player__ServerUrl)")
[ -n "$screen" ] || screen=$(ask "ScreenId, as the editor's Deploy window shows it" "$(current Player__ScreenId)")

[[ $server == http://* || $server == https://* ]] || server=http://$server
server=${server%/}
[[ $server =~ ^http://[^/:]+$ ]] && server=$server:5200
[[ $server =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || fail "'$server' isn't an address. Use one like 192.168.1.10 or http://192.168.1.10:5200"
[[ $screen =~ ^[a-z0-9][a-z0-9-]{0,63}$ ]] || fail "'$screen' isn't a ScreenId. It has only lowercase letters, digits and hyphens."

# ---- Program

if ! command -v chromium >/dev/null && ! command -v chromium-browser >/dev/null; then
  echo "Installing the browser..."
  apt-get update -q
  apt-get install -yq chromium || apt-get install -yq chromium-browser
fi

echo "Copying the program..."
systemctl stop videoboard-player 2>/dev/null || true
id videoboard >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin videoboard
mkdir -p "$target" /etc/videoboard
rm -rf "$target/app"
cp -r "$here/app" "$target/app"
install -m 755 "$here/kiosk.sh" "$here/uninstall.sh" "$target/"
chown -R root:root "$target"
chmod -R u=rwX,go=rX "$target"
chmod 755 "$target/app/VideoBoard.Player"
cat > "$settings" <<END
Player__ServerUrl=$server
Player__ScreenId=$screen
Player__DataDirectory=/var/lib/videoboard
DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
END
install -m 644 "$here/videoboard-player.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now videoboard-player

# ---- Full screen when the Pi starts

autostart=$person_home/.config/autostart
sudo -u "$person" mkdir -p "$autostart"
cat > "$autostart/videoboard.desktop" <<END
[Desktop Entry]
Type=Application
Name=Video Board
Exec=$target/kiosk.sh
END
chown "$person:" "$autostart/videoboard.desktop"
if command -v raspi-config >/dev/null; then
  raspi-config nonint do_boot_behaviour B4 # start the desktop without asking for a password
  raspi-config nonint do_blanking 1        # 1 means that the screen doesn't turn itself off
else
  echo "This isn't Raspberry Pi OS. Set the desktop to log in by itself and never turn the screen off."
fi

# ---- Does it work?

for _ in $(seq 60); do curl -fs -o /dev/null http://localhost:5210/ && ready=1 && break; sleep 1; done
[ "${ready:-}" ] || fail "The player doesn't start. See what's wrong with: journalctl -u videoboard-player"
echo
echo "This Pi is now the player for the screen '$screen'."
answer=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$server/api/screens/$screen/release" || true)
case $answer in
  200) echo "The board server has slides for it." ;;
  404) echo "The board server has nothing for it yet. In the editor press Deploy, add the screen if needed and deploy to it." ;;
  *) echo "WARNING: there is no board server at $server right now. Check the address, that the server is on, and its firewall. The player keeps trying." ;;
esac
echo "Restart to begin: sudo reboot"
