# Troubleshooting

Find what you see, and try the steps in order. Steps on the server need a Windows administrator.

**The TVs**
- [The TV says "Waiting for content"](#the-tv-says-waiting-for-content)
- [The TV says something about the license, or that it's turned off](#the-tv-says-something-about-the-license-or-that-its-turned-off)
- [The TV is black](#the-tv-is-black)
- [The TV shows old slides or prices](#the-tv-shows-old-slides-or-prices)
- [A screen is "Offline" in the editor](#a-screen-is-offline-in-the-editor)
- [Schedules, sales or specials change at the wrong time](#schedules-sales-or-specials-change-at-the-wrong-time)
- [A slide, sale or special doesn't show](#a-slide-sale-or-special-doesnt-show)
- [Something is wrongly sold out, or isn't](#something-is-wrongly-sold-out-or-isnt)
- [An upright TV shows the slides on their side](#an-upright-tv-shows-the-slides-on-their-side)
- [A heading looks plain on the TV](#a-heading-looks-plain-on-the-tv)
- [The shadow of a box doesn't show](#the-shadow-of-a-box-doesnt-show)
- [A video doesn't play or stutters](#a-video-doesnt-play-or-stutters)
- [The wrong slides were deployed](#the-wrong-slides-were-deployed)

**The editor**
- [The editor doesn't open](#the-editor-doesnt-open)
- [The license isn't valid](#the-license-isnt-valid)
- [I can't add a screen](#i-cant-add-a-screen)
- [Someone can't sign in](#someone-cant-sign-in)
- [A button is missing](#a-button-is-missing)
- [Support can't sign in with the code](#support-cant-sign-in-with-the-code)
- [The edit key is lost or doesn't work](#the-edit-key-is-lost-or-doesnt-work)
- [The edit key must change](#the-edit-key-must-change)
- [A template doesn't look right](#a-template-doesnt-look-right)
- [A deck is gone](#a-deck-is-gone)
- [Backup failed](#backup-failed)
- [A price file isn't imported](#a-price-file-isnt-imported)
- [Email failed](#email-failed)
- [An email about a TV is wrong, or didn't come](#an-email-about-a-tv-is-wrong-or-didnt-come)
- [Messages in the editor](#messages-in-the-editor)

**Installing and network**
- [The setup program stops or gives an error](#the-setup-program-stops-or-gives-an-error)
- [A Windows player doesn't start the slides by itself](#a-windows-player-doesnt-start-the-slides-by-itself)
- [A player can't reach the board server](#a-player-cant-reach-the-board-server)
- [The server's address changed](#the-servers-address-changed)
- [The server's computer is broken](#the-servers-computer-is-broken)

**For technicians**
- [Getting to the player's desktop](#getting-to-the-players-desktop)
- [Where to look for details](#where-to-look-for-details)
- [Before you call for help](#before-you-call-for-help)

---

## The TVs

### The TV says "Waiting for content"

![A TV that waits for its first slides](images/screen-waiting.png)

The player works, but nothing was deployed to it yet. The name in quotes is its **ScreenId**.

1. In the editor, press **Deploy** and look for a screen with exactly that ScreenId.
2. Is it there? Choose a deck for it and deploy.
3. Is it not there? Add the screen. The ScreenId is made from the name you type: `Front counter` becomes `front-counter`.
4. Still waiting after a minute? Look at the screen's status in the **Deploy** window. If it isn't online, see [A player can't reach the board server](#a-player-cant-reach-the-board-server).

### The TV says something about the license, or that it's turned off

![A TV that waits until someone chooses](images/screen-license.png)

| What the TV says | What to do |
| --- | --- |
| **Too many screens for the license** | The license has fewer screens than the store has on. An owner opens the editor and [chooses which ones stay](User-Guide.md#choose-which-screens-stay-on). |
| **The license isn't valid** | See [The license isn't valid](#the-license-isnt-valid) |
| **Video board license not valid**, small in the corner | The board server couldn't reach the license server for 14 days. See [The license isn't valid](#the-license-isnt-valid). The slides keep playing. |
| **This screen is turned off** | In the editor, press **Deploy** and then **Turn on** next to it |
| **This screen was removed** | Add it again in the editor with the same ScreenId, under **Deploy**. Or turn the TV off. |

The TV follows within a few seconds after it's solved.

### The TV is black

1. Check that the TV is on and set to the right HDMI input.
2. Check that the player behind the TV is on. Turn it off and on, and wait two minutes.
3. Is only the picture black, at certain times? Then nothing is scheduled for that time. In the editor press **Deploy**, then **Week** next to that screen. It warns about times when the screen is empty.
4. If you see a desktop instead of slides, wait a minute. If it stays, see [A Windows player doesn't start the slides by itself](#a-windows-player-doesnt-start-the-slides-by-itself), or for a Pi [Where to look for details](#where-to-look-for-details).

### The TV shows old slides or prices

1. Press **Deploy** in the editor. Changes only reach the TVs after that. For prices alone, press **Items** and then **Update prices on screens**.
2. Look at the screen's status in the **Deploy** window:
   - **Updating…** means that it's still downloading. Large videos can take several minutes.
   - **Offline** means that the player can't reach the server. See the next item.
   - **Up to date** means that the TV shows what was last deployed. Check that this screen has the right deck.
3. Is only one price wrong? It may have been typed on the slide by hand. Select the line and press **Link to an item**.

### A screen is "Offline" in the editor

The TV keeps showing its last slides, and updates by itself when it's back.

1. Check that the player has power, and that its network cable is in or the Wi-Fi works.
2. Turn the player off and on, and wait two minutes.
3. Are **all** screens offline? Then the cause is the server or the network, not the players. See [A player can't reach the board server](#a-player-cant-reach-the-board-server).

### Schedules, sales or specials change at the wrong time

All screens follow the clock and the time zone of the server's computer.

1. On the server, check the date, the time and the time zone in the Windows settings.
2. Did you change the time zone? Restart the server's computer, and deploy to all screens.
3. After a power cut, a Raspberry Pi can be behind until the server is back on.

### A slide, sale or special doesn't show

In the editor press **Deploy**, then **Week** next to the screen. It shows what plays when, and says why a slide never shows. Then check:

| What's missing | Usual cause |
| --- | --- |
| A slide | **Only at certain times** is on, or **Skip the slide without a special** is on and there is no special |
| A sale | The item has a sale price but no dates, or the dates are over |
| A special | It wasn't sent yet. Press **Update prices on screens**. Also check its day and hours, and that **Which** on the slide has the right kind. |
| The picture of a special | The item on special has no picture |
| A menu line's description | The item has no description |

### Something is wrongly sold out, or isn't

Press **Items** and look at the switch under **Sold out**. **Only sold out** lists all of them.

| What you see | Usual cause |
| --- | --- |
| It says "Sold out", but you have it again | The switch is still on. It never turns itself off. |
| The switch is on, but the TV shows the normal price | The text on the slide was typed by hand. Select it and press **Link to an item**, then deploy. |
| An item is missing instead of marked | **On screens, when sold out** is set to **Hide the item**. If only some TVs do this, their players are older than version 1.1.0. Those can't mark items, so they leave them out. See [Updating](Install-Guide.md#updating). |
| A slide is missing | Everything on it is sold out, and the TVs hide what is sold out |
| Only one TV didn't change | Look at its status in the **Deploy** window. It may be offline. |
| It's wrong after restoring a backup | The switches are as they were in the backup. Correct them, then press **Update prices on screens**. |

### An upright TV shows the slides on their side

The player's computer has to turn its picture. The editor can't do that.

1. Get to the desktop of the player's computer. See [Getting to the player's desktop](#getting-to-the-players-desktop).
2. **On Windows:** open Settings, System, Display and set **Display orientation** to **Portrait**. If it's upside down, choose **Portrait (flipped)**.
3. **On a Raspberry Pi:** open **Preferences**, **Screen Configuration**, and turn the screen there.
4. Restart the computer. The slides come up by themselves.

If the slides stand up straight but texts overlap or are cut off, the deck is made for a wide screen. Press **Deploy** and choose one with **(upright)** behind its name, or make one with **New**.

### A heading looks plain on the TV

The editor shows a shadow, blended colors, an inset look or letters that come in one by one, but the TV shows plain text.

1. Press **Deploy**. The TV may still have the slide from before you changed it.
2. Look at the player's version below the screen's status in the **Deploy** window. A player from before these effects shows the text without them. See [Updating](Install-Guide.md#updating).

### The shadow of a box doesn't show

If you don't see it in the editor either:

1. Select the box and look under **Look** at the right. **Shadow** must be checked.
2. Give it a lighter **Shadow color**. A dark shadow hardly shows on a dark background.
3. Make **Distance** or **Softness** higher. With both at 0 the shadow is hidden behind the box.

If only the TV doesn't show it:

1. Press **Deploy**. The TV may still have the slide from before you changed it.
2. Look at the player's version below the screen's status in the **Deploy** window. Box shadows need version 1.0.2 or newer. An older player shows the box without its shadow, and the window doesn't warn about that. See [Updating](Install-Guide.md#updating).

### A video doesn't play or stutters

1. Use an MP4 file with H.264 video. That works most reliably on every player.
2. Use 1920 × 1080 or smaller, and keep the file as small as you can.
3. Videos always play without sound. That's normal.

### The wrong slides were deployed

Press **Deploy**, then **Undo a deploy**, and go back on the screens that are wrong. See the [user guide](User-Guide.md#undo-a-deploy).

| What you see | What to do |
| --- | --- |
| **There is nothing to go back to yet** | Earlier slides are kept from version 1.1.3 on, starting with your first deploy after the update. For older ones, restore a [backup](User-Guide.md#make-a-backup). |
| **(a file in it was deleted)** behind the slides, or **… can't go back to this deploy** | A picture, video or font on them was deleted from the editor. Choose others. |
| **… item '…' doesn't exist** | The earlier slides show an item that was deleted. Add it to the item list again with that code, or choose other slides. |
| The mistake is back after the next deploy | Going back doesn't change the decks in the editor. Correct the deck, or use **Copy to the editor** and give the screen that copy. |
| The prices aren't those of then | Items from the item list always show the prices of now. Change them under **Items**. |

---

## The editor

### The editor doesn't open

**On the server's own computer:**

1. Open `http://localhost:5200` in a browser. Use your own number instead of 5200 if the server was installed with another port.
2. If that doesn't work, press the Windows key, type `services` and open **Services**. Find **GLDS Video Board Server**. If it isn't running, right-click it and choose **Start**.
3. If it doesn't start, look in [Where to look for details](#where-to-look-for-details).

**On another computer, while it does work on the server:**

1. Open **Video Board Details** on the server and use the address under **On other computers**. `localhost` only works on the server itself.
2. Check that this computer is on the store's own network, and not on guest Wi-Fi.
3. On the server, open Settings, Network, choose the network and check that it's set to **Private**.

### The license isn't valid

Press the red button in the top row, or **Deploy** and then **License**. If the editor is blocked, the window opens by itself after you sign in. Only an owner, support, or someone with the edit key can change it. Changes that weren't saved yet stay in the open page, and are saved once the license is valid.

| What it says | What to do |
| --- | --- |
| **The license server can't be reached**, or it answered with an error | Does the server's computer have internet? Open `https://license.gldstools.com` in a browser on it. If a firewall or a company network blocks it, allow that address, port 443. Then press **Check now**. |
| **The license server doesn't know this license key** | Compare the key with the one from GLDS, and enter it again |
| The license is turned off or has ended, or its plan isn't active | Contact GLDS. After that press **Check now**, or wait an hour. |
| It doesn't say how many screens there are | Contact GLDS. Something is missing in the license itself. |
| **There is no license key yet** | Enter the key you got from GLDS |

How long everything keeps working is in the [user guide](User-Guide.md#when-the-license-isnt-valid). Restarting the server or entering the key again doesn't make that longer.

### I can't add a screen

- **All screens of the license are in use?** Turn off or remove another one, or contact GLDS for more.
- **Only one screen, on a new server?** The license was never confirmed. Connect the computer to the internet, then press **License** and **Check now**.

### Someone can't sign in

| What you see | What to do |
| --- | --- |
| **This name and password don't belong together.** | Capital letters matter in the password, but not in the name. If it's forgotten, an owner presses **People**, then **Change** next to the name, and enters a new password. |
| **That was wrong too many times.** | Wait as long as it says, at most a minute. This slows down someone who is guessing. |
| The only owner forgot the password | Choose **Use the edit key** where you sign in. Then press **People** and enter a new password for the owner. |
| It asks for the edit key, and not for a name | There are no people on this server. That's so on a new server, and also after moving to another computer, because people aren't in a backup. Enter the edit key and add them with **People**. |
| The same, but there were people before | The file with the people may be damaged. Everyone must be added again. The log says so, see [Where to look for details](#where-to-look-for-details). |
| It asks to sign in again | You didn't use the editor on this computer for 30 days, your password was changed, or an owner removed you |

### A button is missing

You see only what your role allows. **Backup**, **Alerts**, **People** and adding or removing a screen are for owners. With **Prices only** there are no slides and no **Deploy**. An owner can change your role with **People**. See the [user guide](User-Guide.md#give-everyone-their-own-sign-in).

### Support can't sign in with the code

- A code works once. For another computer, or after closing the tab, the owner presses **New code** under **People**.
- It stops 24 hours after the owner made it, also when it was never used.
- Choose **Use a support code** where you sign in. If the page asks for the edit key, there are no people yet, and codes don't work without them.

### The edit key is lost or doesn't work

- On the server, open **Video Board Details** in the Start menu. It shows the current key and needs an administrator.
- Capital letters matter. A key that the setup program made has no letter I or O, and no digit 0 or 1.

### The edit key must change

For example, because someone who knew it left. On the server, run the setup program again and choose **Use my own key**. Decks and prices are kept. Everyone who signs in with a name notices nothing, and the screens keep playing. Without people, every browser asks for the new key once.

Scripts that send prices or decks to the board server use the edit key too, so give them the new one.

### A template doesn't look right

| What you see | What to do |
| --- | --- |
| Texts overlap or break off | The deck is made for another shape of screen, which you see at the top right. Press **New**, and choose the shape of your TV under **Made for**. On an older, squarer screen, move the texts and lower their **Size**. |
| A long name runs into the line below | Make the text smaller, or shorten the name in **Items** |
| A price didn't change with the item list | The line isn't linked. Click it and press **Link to an item**. |
| The TV shows example prices or an example web address | Change them in the editor, and deploy again |

### A deck is gone

Press **New**, then **Deleted decks** at the bottom left. A deck stays there for 90 days after it was deleted. See the [user guide](User-Guide.md#bring-back-a-deleted-deck).

If it isn't there, a restore may have replaced it. Press **Backup**, and use **Undo it** or look at a nightly backup.

### Backup failed

The button says this when the last nightly backup didn't work. Press it to see the reason. The board server tries again every hour, and older backups stay. After you fix it, press **Save and make one now** to check.

| What it says | What to do |
| --- | --- |
| It can't find the folder | Is the USB drive connected, and does it still have the same letter? A drive letter that stands for a folder on another computer doesn't work. Enter `\\computer\folder` instead. |
| It isn't allowed to save there | On a drive in the server's computer: in the folder's Properties, Security, give `NT SERVICE\GldsVideoBoardServer` the right to **Modify**. |
| It can't use a folder on another computer | Is that computer on? The board server has no user name or password, so this only works when both computers are in the same Windows domain. Give the server's computer, such as `STORE\BOARDSERVER$`, the right to change files, both under Sharing and under Security. Without a domain, use a USB drive. |
| There isn't enough room | Lower **Keep the last**, delete old files there, or use a larger drive. Each backup has all your pictures and videos in it. On its own disk the server always leaves 1 GB free. |
| Older ones can't be deleted | Delete the oldest `video-board-nightly` files there yourself, and check the rights as above. |

### A price file isn't imported

Press **Items**, **Import a file**, **From a folder…**. Under **Last files** you see what happened to each file. A file in the folder **Problems** has a note next to it with all the mistakes. Correct the file and put it in the folder above **Problems** again.

| What you see | What to do |
| --- | --- |
| The file stays in the folder, and nothing happens | Wait two minutes. Then check that the import is on, that it's the right folder, and that the file is a `.csv`, `.txt`, `.json` or `.xml` file. |
| **There is no column …** | The other system changed its files. Press **Set up the columns** and choose a new file. |
| **This file has … columns, and it was …** | The same, for files without names above the columns. A comma inside a name also does this. The system must put quotes around such a text. |
| **None of the codes in this file are in your item list** | The wrong column was chosen as the code, or the other system uses other codes than your item list |
| **… isn't a price. Write it like 8.99.** | The price has letters in it, or a comma instead of a point |
| **… can't be how many a price is for** | The column chosen as **Quantity for that price** has something else in it. Set up the columns again. |
| A price is much too high, such as 5.00 for one doughnut | It may be a price for more than one, such as 3 for 5.00. Set up the columns again and choose the **Quantity for that price**. |
| A TV shows the price of one, and another TV shows 3 for $5 | The player of the first TV is older than version 1.2.0. See [Updating](Install-Guide.md#updating). If both are new, look at **Price for several** in the settings of that text or table. |
| **The sale: … isn't a date** | Another column was chosen as **Sale starts** or **Sale ends**, or the date is written in a way the board doesn't know. `2026-12-31` and `12/31/2026` work, with or without a time. Servers older than version 1.2.1 don't read dates such as `2026-08-14 00:00:00.000`. |
| A sale from a file doesn't show, and its dates are right | Look at the last day. After that day the regular price is back. |
| **… this says how many a price is for, but not the price** | The file has a quantity for an item without a price |
| Many prices wait for an OK after you chose the **Quantity for that price** | That's right the first time: 5.00 becomes 3 for 5.00, so one costs much less. Look at a few, and press **Import it anyway**. |
| A sale price from a file doesn't show as a sale | The file has no dates for it. Set up the columns again and check **Sale prices in these files count now**. |
| **… is also on line …** | The same item is in the file twice, such as with two prices. Have the other system send only one of them. |
| It can't find the folder | Is the drive connected? A drive letter that stands for a folder on another computer doesn't work. Enter `\\computer\folder` instead. |
| It isn't allowed to read and move files there | In the folder's Properties, Security, give `NT SERVICE\GldsVideoBoardServer` the right to **Modify** |
| It can't use a folder on another computer | The board server has no user name or password, so this only works when both computers are in the same Windows domain. Give the server's computer, such as `STORE\BOARDSERVER$`, the right to change files, both under Sharing and under Security. Without a domain, share a folder on the board server's computer instead, and let the other system save there. |
| **… another program keeps it open** | The program that makes the file didn't close it. Restart that program. |
| **… can't be moved to the folder Done** | It was imported, and isn't imported again. Delete it yourself, and check the rights as above. |
| **… can't be sent to the screens** | The items are saved, but something on a slide or a special stops them, such as a special without a price. The message says what. After you fix it, the prices go out by themselves. |

**A wrong price is on the TVs?** Correct it in the item list and press **Update prices on screens**. Correct it in the other system too, or the next file brings it back.

**A file came in half?** The board waits until a file hasn't changed for a minute and no program has it open. A system that takes longer breaks between two parts should save the file under another name, such as `prices.tmp`, and rename it when it's finished.

### Email failed

The button says this when the last email about an offline TV or a price file didn't go out, or a test didn't. Press it to see the reason. The board server tries again by itself, first after 5 minutes and later every hour. After you fix it, press **Save and send a test** to check.

| What it says | What to do |
| --- | --- |
| It doesn't accept this user name and password | Many mail services refuse the password you sign in with, and want an **app password** that you make in the settings of the account. Some, often with Microsoft accounts, don't allow passwords from programs at all, or only after their administrator turns it on. Use an account at another mail service then. |
| There is no secure connection, it broke off the connection, or it doesn't work this way | **Security** and **Port** don't belong together. Try **STARTTLS** with 587, and then **SSL/TLS** with 465. |
| The board server can't find it | Check the name of the mail server for a typing mistake. Then check that the server's computer has internet. |
| It doesn't answer | Check the port. A firewall, a virus scanner or the internet provider may also block email from this computer. |
| It doesn't let this account send from … | Leave **From address** empty, or enter the address of the account itself |
| It doesn't accept … The others got the email. | Correct that address under **Send to** |
| The password was saved on another computer | The data folder was copied to this computer. Enter the password again. |
| Enter the password again, when you save | You changed the mail server, port, security or user name. The saved password is only used where you entered it for. |

### An email about a TV is wrong, or didn't come

| What you see | Usual cause |
| --- | --- |
| An email every evening or every morning | The TVs are turned off before **To**, or on after **From**. Change the times under **Alerts**. |
| An email on a day that the store is closed | Pick only the days that you're open. For a holiday, uncheck **Send an email** until you're back. |
| The TV is dark, but there is no email | The player behind it still works. Only the TV is off, or on another HDMI input. |
| A TV is offline, but there is no email | It's outside the hours, it hasn't been offline long enough, or there already was an email and it hasn't been back since. A player that just got new slides gets an extra hour, because it's quiet while it downloads videos. |
| The test works, but not every address gets it | Look in the spam folder |

### Messages in the editor

| Message | What to do |
| --- | --- |
| **Can't reach the board server.** | The server is off, or your computer has no network. Leave the page open: it saves your changes when the server is back. |
| **Your sign-in doesn't allow this. Ask an owner.** | This is for another role. See [A button is missing](#a-button-is-missing). |
| **The license isn't valid.** | See [The license isn't valid](#the-license-isnt-valid) |
| **… is the only owner** | There must always be one. Make someone else an owner first. |
| **Someone else changed this deck** | Two people or two windows have the same deck open. **Load their version** drops your last changes. **Keep mine** drops theirs. |
| **Player … Update it to …**, or **Older player. Update it.** | The player is from before the board server's version. It keeps playing, but may not show the newest things. See [Updating](Install-Guide.md#updating). |
| **Player … is newer than the board server** | Update the server too |
| **This deck is used by …** | A deck that a screen plays or has in its schedule can't be deleted. Give that screen another deck first. |
| **This item is used in …** | An item on a slide, on a screen or in the specials can't be deleted. Remove it there first. If a screen still plays it, deploy after that. |
| **This file is used in …** | The same, for a picture, video or font |
| **… has no price** or **… has no picture**, when you deploy | A slide shows something that the item doesn't have. Add it to the item, or remove it from the slide. Nothing is deployed until it's fixed. |
| **… there are no items in the category …**, when you deploy | A table shows a category that is empty or was renamed. Choose another under **Rows**. |
| **Upload a PNG, JPEG, GIF, WebP, MP4 or WebM file …** | The file is of another type. Save it as one of these first. |
| **This photo is in the HEIC or AVIF format …** | Usually a photo from an iPhone. Open it on the computer and save it as JPEG. To make new photos JPEG, on the iPhone open Settings, Camera, Formats and choose **Most Compatible**. |
| **That file is a different type than what's needed here.** | You chose a video where a picture is needed, or the other way around. |
| **There isn't enough room on the board server's disk.** | Free up space on the server, or delete videos you no longer use in the editor's video window. |
| **The code … was shortened by Excel** | Set the code column to Text in Excel, enter the codes again and save the file. |

---

## Installing and network

### The setup program stops or gives an error

| What you see | What to do |
| --- | --- |
| **Windows protected your PC** | Choose **More info**, then **Run anyway**. The file isn't signed. |
| **Port … is already used by …** | Close that program, or choose another port, such as 5300. The address then ends in that number. |
| **The license server doesn't know this license key**, or it says that the license isn't active | Check the key, or contact GLDS. The setup program can't go on without a good one. |
| **The license server can't be reached** | Connect the computer to the internet and press **Next** again. Or go on without checking: the board server then keeps trying for 14 days. |
| **There are already other files in …** | Choose an empty folder, or type the name of a new one |
| **The files are installed, but the board server did not start** | Press **Try again**. If it keeps failing, copy the text and look at [Where to look for details](#where-to-look-for-details). |
| **Windows PowerShell could not be started**, or the security settings may not allow scripts | A company policy or a virus scanner blocks it. Ask whoever manages the computer to allow the setup program. |

### A Windows player doesn't start the slides by itself

1. **Windows asks who signs in:** run `VideoBoardPlayerSetup.exe` again and choose **Only for the TV**. If it still asks, a rule of the company that manages the computer may forbid automatic sign-in.
2. **Windows shows a notice with OK first:** whoever manages the computer has set that notice. Ask them to turn it off for this one.
3. **It signs in, but no slides come up:** wait two minutes, because the player has to start first. Then check that Microsoft Edge or Google Chrome is installed.
4. **The TV goes dark after a while:** check the TV's own settings for a sleep or energy saving timer. Setup already turned off sleep in Windows.
5. **After a power cut the computer stays off:** in its BIOS, set **Restore on AC power loss**, or something named like it, to **On**.
6. **Setup says that there is already an account named VideoBoard:** that account wasn't made by setup. Rename it in Windows first.

### A player can't reach the board server

1. **Is the server on?** Check that the editor opens on the server's own computer.
2. **Is the address right?** Open **Video Board Details** on the server, and compare the address under **THE SCREENS** with the one the player uses. On a Windows player, open `VideoBoardPlayerSetup.exe` and look at the **Board server** page. You can press Cancel after that. On a Pi, this shows it:

   ```bash
   sudo cat /etc/videoboard/player.env
   ```

3. **Is Windows keeping it out?** On the server, open Settings, Network, choose the network and set it to **Private**. Only do that on the store's own network.
4. **Are both on the same network?** Guest Wi-Fi usually can't reach other devices in the store.
5. **Test it from the player,** with the server's own address. On a Windows computer, open that address in a browser: the editor should ask to sign in, or for the edit key. On a Pi:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' http://192.168.1.20:5200
   ```

   `200` means that the connection works. Anything else means that the network, the address or a firewall is in the way. If the store uses its own virus scanner with a firewall, allow the server's port there too.

**To give a player another address or screen,** run `VideoBoardPlayerSetup.exe` again on a Windows computer. On a Pi, run `sudo bash videoboard-player/install.sh` again in its home folder.

### The server's address changed

This happens when the address isn't reserved in the router. The TVs keep playing, but no longer update.

1. **Best:** in the router, give the server its old address back and reserve it. Restart the server's computer. The players find it again by themselves.
2. **Otherwise:** reserve the new address, and give that address to each player, as described just above.

### The server's computer is broken

The TVs keep playing what they have, so there is time. Follow [Moving to another computer](Install-Guide.md#moving-to-another-computer) in the install guide. You need a backup file for it, such as a nightly one from the USB drive.

---

## For technicians

### Getting to the player's desktop

The slides cover the desktop, and come back when you close them.

**On a Windows player,** press Ctrl+Alt+Del, choose **Sign out**, and sign in with another account. If you chose **Also for other work**, Alt+F4 is enough.

**On a Pi,** from another computer with SSH turned on for the Pi:

```bash
pkill -f kiosk.sh; pkill chromium
```

In both cases the slides come back after a restart.

### Where to look for details

**On the server**

- **Is it running?** In **Services**, look for **GLDS Video Board Server**.
- **What went wrong?** In **Event Viewer**, open **Windows Logs**, **Application** and look for the source **GLDS Video Board Server**.
- **Where are the files?** **Video Board Details** in the Start menu shows both folders.

**On a Windows player**

- **Is it running?** In **Services**, look for **GLDS Video Board Player**.
- **What went wrong?** In **Event Viewer**, open **Windows Logs**, **Application** and look for the source **GLDS Video Board Player**.
- **Does it have slides?** Open `http://localhost:5210` in a browser on that computer. The number can be a little higher if another program uses 5210.

**On a Pi**

```bash
sudo systemctl status videoboard-player     # is the player running?
journalctl -u videoboard-player -n 50       # the last 50 messages
sudo systemctl restart videoboard-player    # start it again
```

In the messages, **Connected to the board server** is good. **Can't sync with the board server** is followed by the reason.

### Before you call for help

Have this ready:

- What you see, with a photo of the TV or a screenshot of the editor
- Whether it's one screen or all of them
- When it started, and what changed just before
- The status of the screen in the **Deploy** window, and the versions of the server and the player that it shows
- Whether the editor opens on the server's own computer
- The messages from [Where to look for details](#where-to-look-for-details)

Don't send a password, the edit key or the license key along. If support has to look in the editor, an owner can [let them in](User-Guide.md#let-support-in) with a code.
