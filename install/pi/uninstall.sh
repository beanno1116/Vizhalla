#!/bin/bash
# Removes the video board player and its slides from this Raspberry Pi.
[ "$(id -u)" = 0 ] || { echo "Run it with sudo: sudo bash /opt/videoboard/uninstall.sh"; exit 1; }
systemctl disable --now videoboard-player
rm -f /etc/systemd/system/videoboard-player.service /home/*/.config/autostart/videoboard.desktop
systemctl daemon-reload
pkill -f /opt/videoboard/kiosk.sh
userdel videoboard
rm -rf /opt/videoboard /etc/videoboard /var/lib/videoboard
echo "Removed. The desktop still logs in by itself. Change that with: sudo raspi-config"
