# Install guide

For the technician who sets up the video board in a store. It covers the board server, the players behind the TVs, updating, and moving to another computer.

- [How it fits together](#how-it-fits-together)
- [Before you go to the store](#before-you-go-to-the-store)
- [1. Install the board server](#1-install-the-board-server)
- [2. Reserve the server's address](#2-reserve-the-servers-address)
- [3. Add the screens in the editor](#3-add-the-screens-in-the-editor)
- [4. Set up a player for each TV](#4-set-up-a-player-for-each-tv)
- [5. Check everything before you leave](#5-check-everything-before-you-leave)
- [Updating](#updating)
- [Moving to another computer](#moving-to-another-computer)
- [Removing](#removing)

## How it fits together

| Part | Where it runs | What it does |
| --- | --- | --- |
| **Board server** | One Windows computer in the store | Holds the slides, items and prices, and has the editor |
| **Editor** | A web browser on any computer in the store | Where people make slides and send them to the screens |
| **Player** | A small Windows computer or a Raspberry Pi behind each TV | Shows the slides, and keeps its own copy |

Because each player keeps a copy, the TVs go on playing when the server or the network is down.

## Before you go to the store

**Bring:**

- `VideoBoardServerSetup.exe`, for the board server
- `VideoBoardPlayerSetup.exe`, for each TV with a Windows computer
- `videoboard-player-pi.tar.gz`, for each TV with a Raspberry Pi, on a USB stick
- For each TV: an HDMI cable and a 64-bit Windows 10 or 11 computer. Or a Raspberry Pi 4 or 5 with at least 2 GB of memory, its own power supply and an SD card.

**The store needs:**

- A 64-bit Windows 10, Windows 11 or Windows Server computer that stays on, and an administrator account on it
- A private network that the server and all TVs are on. Don't use guest Wi-Fi: passwords and the edit key aren't encrypted on their way over the network.
- Access to the router, to reserve the server's address
- The store's **license key** from GLDS. It says how many screens the store can have.
- Internet on the server's computer. It checks the license once a day at `https://license.gldstools.com`. The TVs don't need internet.

## 1. Install the board server

1. Check that Windows has the right date, time and time zone. Sales, specials and schedules follow this computer's clock.
2. Open `VideoBoardServerSetup.exe`.

   If Windows says that it protected your PC, choose **More info** and then **Run anyway**. It says this because the file isn't signed.

   ![The first page of the setup program](images/setup-welcome.png)

3. **Program folder:** leave it as it is, unless the store wants another one.

   ![Choosing the program folder](images/setup-program-folder.png)

4. **Decks, pictures and videos:** leave it as it is, or choose a bigger drive if the store will use many videos. It has to be a new or empty folder.

   ![Choosing the folder for decks, pictures and videos](images/setup-data-folder.png)

5. **License:** enter the license key and press **Next**. The setup program checks it right away.

   ![Entering the license key](images/setup-license.png)

   - If the key is refused, you can't go on. Check that you copied all of it, or contact GLDS.
   - **No internet yet?** The setup program asks whether to go on without checking the key. The board server then keeps trying, and works for 14 days without an answer. Until it has had one, you can add only one screen.

6. **Edit key and port:** the edit key opens the whole editor. People can get their own sign-in later. Let the setup program make one, or choose **Use my own key**. Leave the port at 5200, unless a message says that another program uses it.

   ![Choosing the edit key and the port](images/setup-edit-key.png)

7. Check the summary and press **Install**.
8. **Addresses and edit key:** press **Print**, or write everything down. You need it for the next steps, and the store needs the editor's address and the edit key.

   ![The addresses and the edit key](images/setup-details.png)

   - A red line about a public network means that Windows is keeping the screens out. If this is the store's own network, press **Let the screens in**. Never do that on a network that guests use.
   - **Also save it on the desktop** leaves a copy that anyone who uses this computer can read. Uncheck it if that isn't wanted.

9. Press **Next** and **Finish**. The editor opens and asks for the edit key.
10. **Make your own sign-in:** let the store's owner choose a name and a password here, and press **Make me the owner**. The owner can then add others with **People**, such as someone who may only change prices. See the [user guide](User-Guide.md#give-everyone-their-own-sign-in).

   Is the owner not there? Press **Not now**. The editor then works with the edit key, and the owner can do this later with **People**.

To see the addresses and the key again later, open **Video Board Details** in the Start menu. It needs an administrator.

## 2. Reserve the server's address

The players find the server by its address, so the address must stay the same.

In the store's router, reserve the server's address. This is often called a DHCP reservation or a static lease. The router asks for two things, and the details page shows both under **THE ROUTER**:

- the address, such as `192.168.1.20`
- the number of the network card, such as `AA-BB-CC-00-11-22`

Then check it from another computer in the store: open the address under **On other computers** in a browser. You should see the editor ask you to sign in, or for the edit key if there are no people yet.

## 3. Add the screens in the editor

1. Open the editor and sign in as an owner, or with the edit key.
2. Press **Deploy**, at the top right.
3. Under **Add a screen**, type a name for each TV, such as `Front counter`, and press **Add**.
4. Below each name is its **ScreenId**, such as `front-counter`. Write it down if you use Raspberry Pis. A Windows computer lets you choose the screen from a list.

The window says how many screens of the license are in use. When all are, you can't add another one before you turn off or remove one, or the store gets more screens from GLDS.

![The Deploy window with three screens](images/deploy.png)

## 4. Set up a player for each TV

Each TV needs its own small computer. Both kinds show the same slides:

- **A Windows computer:** the easiest to set up, with no command line. Follow [A Windows computer](#a-windows-computer).
- **A Raspberry Pi:** cheaper and smaller. Follow [A Raspberry Pi](#a-raspberry-pi).

Use a network cable if there is one, because it's more reliable than Wi-Fi.

### A Windows computer

It needs 64-bit Windows 10 or 11, Microsoft Edge or Google Chrome, and an administrator account.

1. Connect it to the TV and to the store's network. Set the TV as its only display. If the TV hangs upright, turn the picture now: in Settings, System, Display, set **Display orientation** to **Portrait**.
2. Open `VideoBoardPlayerSetup.exe`. If Windows says that it protected your PC, choose **More info** and then **Run anyway**.
3. **Program folder:** leave it as it is.
4. **Board server:** type the address under **THE SCREENS** on the details page, such as `192.168.1.20`.

   ![Typing the address of the board server](images/player-server.png)

5. **Which TV is this?** Choose the screen from the list. If it isn't there, add it in the editor and press **Look again**.

   ![Choosing the screen](images/player-screen.png)

6. **What is this computer for?**

   ![Choosing what the computer is for](images/player-use.png)

   - **Only for the TV** is right for most stores. The slides come up by themselves each time the computer starts. Setup makes a Windows account named `VideoBoard`, which signs in without anyone typing a password. That account is an ordinary user and not an administrator. Don't keep other work on this computer, because anyone who stands at it can use that account.
   - **Also for other work** leaves Windows as it is. Someone starts the slides with **Show Video Board** on the desktop, and closes them with Alt+F4. This suits a demo.

7. Check the summary and press **Install**.
8. The last page says whether the board server has slides for this screen. For a TV computer, choose **Yes, restart now**.

   ![The last page of the player's setup](images/player-done.png)

After the first restart Windows prepares the new account, which can take a few minutes. After that the slides come up faster.

**After a power cut** the computer has to turn itself on. Many have a setting for that in the BIOS, called something like **Restore on AC power loss**. Set it to **On**.

**To use the computer for something else,** press Ctrl+Alt+Del, choose **Sign out**, and sign in with another account. The slides come back after a restart.

### A Raspberry Pi

You need a keyboard and mouse on the Pi for this.

1. With **Raspberry Pi Imager**, put **Raspberry Pi OS (64-bit)** on the SD card. Take the version with desktop. In its settings, choose a user name, a password and the Wi-Fi.
2. Connect the Pi to the TV, start it, and check that it's on the store's network.
3. Copy `videoboard-player-pi.tar.gz` from the USB stick to the Pi's home folder.
4. Open a terminal and run these two lines:

   ```bash
   tar -xzf videoboard-player-pi.tar.gz
   sudo bash videoboard-player/install.sh
   ```

5. It asks two questions:
   - **Address of the board server:** the one under **THE SCREENS** on the details page, such as `http://192.168.1.20:5200`
   - **ScreenId:** the one you wrote down for this TV, such as `front-counter`
6. At the end it says whether it can reach the board server. If it gives a warning, fix that first. See [Troubleshooting](Troubleshooting.md#a-player-cant-reach-the-board-server).
7. Restart the Pi:

   ```bash
   sudo reboot
   ```

The slides now come up by themselves each time the Pi starts.

**For an upright TV:** before you run the setup, turn the picture on the Pi's desktop under **Preferences**, **Screen Configuration**. In the editor, give the TV a deck that is made for upright screens.

### Before the first deploy

Until you deploy to it, the TV says which screen it is:

![A TV that waits for its first slides](images/screen-waiting.png)

## 5. Check everything before you leave

- [ ] In the editor, press **Deploy**, choose a deck for each screen and deploy. The button says **Done** when every screen that is on shows the new version.
- [ ] Every TV shows the right slides, and its status in the **Deploy** window is **Up to date**, without a red line below it.
- [ ] The **Deploy** window has the right number of screens for the license. Press **License** there: it says that the license is valid.
- [ ] Turn each player off and on. The slides come back by themselves.
- [ ] Restart the server computer. The editor works again without anyone signing in to Windows.
- [ ] In the editor, press **Backup**, then **Download a backup**. Store the file somewhere else than on the server.
- [ ] In the same window, under **Every night**, enter a folder on a USB drive that stays in the server, such as `E:\Backups`, and press **Save and make one now**. Without this, the nightly backups are on the server's own disk only.
- [ ] Does the store want an email when a TV goes offline? In the editor, press **Alerts**, fill it in and press **Save and send a test**. See the [user guide](User-Guide.md#get-an-email-when-a-tv-goes-offline).
- [ ] Does another system make price files, such as the register software? Set up the folder and the columns, put a file there and check that a price changes on a TV. See the [user guide](User-Guide.md#import-prices-from-a-folder).
- [ ] The owner can sign in with their own name, and has the editor's address and the [User guide](User-Guide.md).
- [ ] The owner keeps the edit key in a safe place. It opens everything, also when a password is lost, so the rest of the staff doesn't need it. If you saved a copy of it on the desktop, delete that file.

## Updating

Decks, items, pictures, settings, people and the edit key are kept.

1. Make a backup in the editor.
2. Run the new `VideoBoardServerSetup.exe` on the server. It sees that the server is already there and skips the questions about folders. The license key that it already has is filled in. If there is none yet, enter it.
3. Run the new `VideoBoardPlayerSetup.exe` on each Windows computer behind a TV. Press Ctrl+Alt+Del and sign out first, then sign in as an administrator. The address and the screen are already filled in.
4. On each Pi, copy the new `videoboard-player-pi.tar.gz` to the home folder and run the same two lines as when you [installed it](#a-raspberry-pi). Press Enter at both questions to keep the address and the ScreenId, then restart the Pi. To get to the desktop first, see [Getting to the player's desktop](Troubleshooting.md#getting-to-the-players-desktop).

To see which version each one has, press **Deploy** in the editor. The server's version is at the bottom, and each player's is under its status. A red line says which one needs an update.

**From a version before 1.2.2:** these versions had no license. Enter the store's license key when you update the server, or later in the editor with the red **No license** button. Without a key, everything works for 14 days after the update. Then the editor is blocked and the TVs stop showing slides. Until the key has been checked, the store keeps the screens it has, but can't add more. If the license has fewer screens than the store has, no TV shows slides until an owner [chooses which ones stay](User-Guide.md#choose-which-screens-stay-on). So check the number before you update.

The players need no update for the license.

**From a version before 1.1.5:** the editor works with the edit key until the owner makes a sign-in with **People**. From then on, every browser asks for a name and password. If staff know the edit key, change it after that, see [Troubleshooting](Troubleshooting.md#the-edit-key-must-change).

Update the server and the players on the same day. An older player may not be able to show something new on a slide.

## Moving to another computer

You need a backup file from the old server. If the old one still works, make a new backup first. If not, use the newest `video-board-nightly` file from the USB drive.

1. If the old computer still runs the board server, turn it off or remove the server from it. Otherwise two computers want the same address.
2. Install the server on the new computer, as in step 1. It gets a **new edit key**, because the key isn't in the backup. Choose **Use my own key** if the store wants to keep the old one. Use the same **license key** as before. It isn't in the backup either.
3. In the editor press **Backup**, choose the backup file and pick **Replace everything**.
   Set the folder for the nightly backups again under **Every night**, the emails under **Alerts**, the folder for price files under **Items**, **Import a file**, and the people under **People**. Those aren't in the backup.
4. In the router, give the new computer the address that the old one had. The players then find it by themselves.

   If that isn't possible, enter the new address on each player. On a Windows computer run `VideoBoardPlayerSetup.exe` again, and on a Pi `sudo bash videoboard-player/install.sh`.
5. Deploy to all screens.

**To copy a setup to another store,** install that store's server normally. Then choose the backup file and pick **Add what isn't here yet**. It brings the decks, items and specials, and leaves that store's own screens and prices alone.

## Removing

- **Board server:** in Windows, open Settings, Apps, find **GLDS Video Board Server** and uninstall it. It asks whether to keep the decks, items, pictures and videos. If you don't keep them, nightly backups on the server's own disk are deleted too.
- **Player on Windows:** uninstall **GLDS Video Board Player** in Settings, Apps. This also removes the `VideoBoard` account and the automatic sign-in. The computer's sleep settings stay off, so turn those back on yourself.
- **Player on a Raspberry Pi:** run this:

  ```bash
  sudo bash /opt/videoboard/uninstall.sh
  ```
