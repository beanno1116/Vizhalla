# Installing in a store

One Windows computer runs the board server. Each TV has a small Windows computer or a Raspberry Pi that plays its slides.

This page is about building the packages, with the steps in short. For technicians there is the [install guide](../Documentation/Install-Guide.md), with pictures.

## 1. Make the packages

Set the version first, as described under [Versions](../README.md#versions). On your own computer, with the .NET 10 SDK:

```powershell
powershell -ExecutionPolicy Bypass -File install\build.ps1
```

The `dist` folder then has:

- `VideoBoardServerSetup.exe`: the setup program for the board server
- `VideoBoardServer.zip`: the same without windows, for people who like a command line
- `VideoBoardPlayerSetup.exe`: the setup program for a Windows computer behind a TV
- `videoboard-player-pi.tar.gz`: the player for the Raspberry Pis

To make only one of them, add `-Only Server`, `-Only Player` or `-Only Pi`.

The store computers don't need .NET. The setup programs are made with Inno Setup, which you install once on your own computer:

```powershell
winget install JRSoftware.InnoSetup
```

It's free to use, and its makers ask companies to buy a license.

## 2. The board server

Any 64-bit Windows 10, 11 or Server computer that stays on.

1. Copy `VideoBoardServerSetup.exe` to it and open it. If Windows says that it protected your PC, choose **More info** and then **Run anyway**. It says that because the file isn't signed.
2. Click through the pages. What is filled in is fine for most stores. You can choose the folder for the program, the folder for decks and videos, your own edit key and another port. Only the license key has to be entered. It's checked at `https://license.gldstools.com`. Without internet you can go on, and the board server checks it later.
3. The last page but one shows the addresses and the edit key. Print it or write it down. If it says that the network is public, press **Let the screens in**, but only on the store's own network.
4. Reserve the computer's address in the store's router, so the players can always find it. The page shows the address and the number of the network card that a router asks for.
5. Check that Windows has the right time and time zone. Schedules follow them.
6. The editor asks for the edit key, and then offers to make the owner's own sign-in. Let the owner of the store do that, or press **Not now**.
7. In the editor press **Deploy** and add each screen. Note its ScreenId.

To see the current addresses and the edit key again, open **Video Board Details** in the Start menu. It needs an administrator.

From a command line: unzip `VideoBoardServer.zip` and run `Install.cmd`, or `Install.cmd -Port 5300` if port 5200 is taken. It asks for the license key, or give it with `-LicenseKey`. For `VideoBoardServerSetup.exe /VERYSILENT`, add `/LicenseKey=`.

## 3. A player for each TV

### A Windows computer

Any 64-bit Windows 10 or 11 computer with Edge or Chrome.

1. Open `VideoBoardPlayerSetup.exe` on it.
2. Type the address of the board server and choose the screen from the list. The list needs a board server of the same version or newer. With an older one, type the ScreenId.
3. Choose **Only for the TV** and restart. The slides then come up by themselves.

**Only for the TV** changes these things in Windows, and removing the player undoes all but the last:

- An ordinary account named `VideoBoard`, with a random password, that signs in by itself. Windows keeps that password as a protected secret, not as readable text.
- A scheduled task that shows the slides full screen for that account, and opens them again if they close.
- No welcome screens and privacy questions for new accounts, and no locked screen after an update.
- No sleep, hibernation or turning off the display.

### A Raspberry Pi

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

Make new packages and run the same steps again. The setup program sees that the server is already there, also if it was installed from the zip file, and skips the questions about folders. Slides, items, settings, the license key and the edit key are kept. A server from before 1.2.2 has no license key yet: enter it while updating, or within 14 days in the editor. Update the server and the players together, because new kinds of items on a slide need a player that knows them.

## Backup, and moving to another computer

The board server makes a backup every night. Press **Backup** in the editor and choose a USB drive for it under **Every night**, because at first the files are on the server's own disk.

When the board server is broken or replaced:

1. Install the server on the new computer, as in step 2. It gets a new edit key. Enter the same license key.
2. In the editor press **Backup**, choose the file and pick **Replace everything**.
3. Give the new computer the old one's address in the router, and the screens find it by themselves. With another address, run the player's setup again on each TV.

For another store, use **Add what isn't here yet** instead.

## When something is wrong

| What you see | What to do |
| --- | --- |
| The TV or the editor says something about the license | See [Troubleshooting](../Documentation/Troubleshooting.md#the-license-isnt-valid) |
| "Waiting for content" on the TV | The screen has no slides yet. Deploy to it, and check that its ScreenId is the one on the TV. |
| The Pi can't reach the server | Check the address. On the server, Windows must treat the network as private: Settings, Network. |
| A screen is "Offline" in the editor | On the Pi: `sudo systemctl status videoboard-player` and `journalctl -u videoboard-player` |
| To give a Pi another server or screen | Run `install.sh` again. It asks for both. |
| To get to the Pi's desktop | From another computer, over SSH: `pkill -f kiosk.sh; pkill chromium`. A restart brings the slides back. |
| The edit key or address is lost | On the server, open **Video Board Details** in the Start menu |
| The edit key must change | Run the setup program again and choose **Use my own key** |

## Removing

- **Server:** in Windows, Settings, Apps, **GLDS Video Board Server**. It asks whether to keep the decks and media. If it was installed from the zip file, run `Uninstall.cmd` in `C:\Program Files\GLDS\VideoBoardServer` instead, with `-RemoveData` to delete the decks and media too.
- **Windows player:** in Windows, Settings, Apps, **GLDS Video Board Player**
- **Pi:** `sudo bash /opt/videoboard/uninstall.sh`
