# Installing in a store

One Windows computer runs the board server. Each TV has a Raspberry Pi that plays its slides.

## 1. Make the packages

On your own computer, with the .NET 10 SDK:

```powershell
powershell -ExecutionPolicy Bypass -File install\build.ps1
```

The `dist` folder then has `VideoBoardServer.zip` and `videoboard-player-pi.tar.gz`. The store computers don't need .NET.

## 2. The board server

Any 64-bit Windows 10, 11 or Server computer that stays on.

1. Unzip `VideoBoardServer.zip` on it and run `Install.cmd`.
2. Write down the address and the edit key it shows. There is also a "Video Board Editor" shortcut on the desktop.
3. Reserve the computer's address in the store's router, so the Pis can always find it.
4. Check that Windows has the right time and time zone. Schedules follow them.
5. In the editor press **Deploy** and add each screen. Note its ScreenId.

If port 5200 is taken: `Install.cmd -Port 5300`.

## 3. A Raspberry Pi for each TV

You need a Raspberry Pi 4 or 5 with 2 GB of memory or more, its own power supply, a good SD card and an HDMI cable. Use a network cable if you can.

1. Put **Raspberry Pi OS (64-bit)**, the version with desktop, on the card with Raspberry Pi Imager. In its settings choose a user name, a password and the Wi-Fi.
2. Start the Pi on the store's network. Copy `videoboard-player-pi.tar.gz` to its home folder, such as with a USB stick.
3. Open a terminal there and run:

   ```bash
   tar -xzf videoboard-player-pi.tar.gz
   sudo bash videoboard-player/install.sh
   ```

4. Give it the board server's address and the ScreenId, then restart with `sudo reboot`.

The slides come up by themselves from then on. After a power cut a Pi gets the time from the board server. If that is off too, it can be behind until the server is back. The clock battery for a Raspberry Pi 5 prevents that. If the server or the network is down, even right after a power cut, the Pi plays what it already has.

For an upright TV, turn the picture under Preferences, Screen Configuration.

## Updating

Make new packages and run the same steps again. Slides, items, settings and the edit key are kept. Update the server and the Pis together, because new kinds of items on a slide need a player that knows them.

## Backup, and moving to another computer

Press **Backup** in the editor now and then, and keep the file somewhere else than on the board server.

When the board server is broken or replaced:

1. Install the server on the new computer, as in step 2. It gets a new edit key.
2. In the editor press **Backup**, choose the file and pick **Replace everything**.
3. Give the new computer the old one's address in the router, and the screens find it by themselves. With another address, run `install.sh` again on each Pi.

For another store, use **Add what isn't here yet** instead.

## When something is wrong

| What you see | What to do |
| --- | --- |
| "Waiting for content" on the TV | The screen has no slides yet. Deploy to it, and check that its ScreenId is the one on the TV. |
| The Pi can't reach the server | Check the address. On the server, Windows must treat the network as private: Settings, Network. |
| A screen is "Offline" in the editor | On the Pi: `sudo systemctl status videoboard-player` and `journalctl -u videoboard-player` |
| To give a Pi another server or screen | Run `install.sh` again. It asks for both. |
| To get to the Pi's desktop | From another computer, over SSH: `pkill -f kiosk.sh; pkill chromium`. A restart brings the slides back. |
| The edit key is lost | On the server, as administrator, open `C:\ProgramData\GLDS\VideoBoard\Server\edit-key.txt` |

## Removing

- **Server:** `C:\Program Files\GLDS\VideoBoardServer\Uninstall.cmd`. Add `-RemoveData` to delete the decks and media too.
- **Pi:** `sudo bash /opt/videoboard/uninstall.sh`
