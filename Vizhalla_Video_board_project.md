# GLDS Menu/Visual Board Project



##### Overview

This will software that can be used to display visuals on a screen at a store for things like menus, sales, new items, announcements, etc. There will be a backend that the store can access to create different custom "slides" or views that will transition from custom "slide" or view to customer "slide" or view.  Once the user is satisfied with the custom "slides" they can deploy the changes and the screen will update.  Originally when I first started this project everything would run on a computer box at the display. It would run a light weight custom linux build that booted the environment. A user would then connection over the local network to the box's backend to configure the display.  I would like to explore different ways to implement this.



##### Where it stands

Last updated 2026-12-31. The current version is 1.2.2.

The video board works from start to finish: a technician installs the server and the players with setup programs, the store makes slides and prices in the editor, and the TVs follow by themselves. Licensing is built too. What's left before selling it is trying that with the real license server, and on the test PC.

| Part | Status |
| --- | --- |
| Board server and editor | Done |
| Players that keep playing without the server or network | Done |
| Items, prices, sales, daily specials and item pictures | Done |
| Sold out switch | Built, not tried on the test PC yet. Players need version 1.1.0. |
| Starter templates, wide and upright | Built, not tried on the test PC yet. Only the server needs version 1.1.2. |
| Undo a deploy, and bring back deleted decks | Built, not tried on the test PC yet. Only the server needs version 1.1.3. |
| Email when a TV goes offline | Built, not tried on the test PC or with a real mail service yet. Only the server needs version 1.1.4. |
| Separate sign-ins with roles, and access for support | Built, not tried on the test PC yet. Only the server needs version 1.1.5. |
| Import price files from a folder | Built, and tried with an export from LOC SMS. Not tried on the test PC yet. Only the server needs version 1.1.7. |
| Prices like 3 for $5, and names for category numbers | Built, not tried on the test PC yet. Players need version 1.2.0 for 3 for $5. |
| Upright TVs | Built, not tried on a real upright TV yet |
| Scheduling | Done |
| Backup and restore | Done, tried on the test PC |
| Automatic nightly backup | Built, not tried on the test PC yet |
| Setup program for the server (Windows) | Done, tried on the test PC |
| Setup program for a Windows player | Done, tried on the test PC |
| Setup script for a Raspberry Pi player | Built, not tried on a real Pi yet. Waiting for an SD card. |
| Version numbers | Built, not tried on the test PC yet |
| Install, user and troubleshooting guides | Done |
| Automatic build and tests on GitHub | Done |
| Licensing | Built, tested with a stand-in for the license server. Not tried with the real one or on the test PC yet. Only the server needs version 1.2.2. See below. |



##### Features

From the original plan:

- [x] Drag and drop elements in the backend creator

- [x] Animate transitions between "slides"/views

- [x] Adjustable timing between the "slides"/views

- [x] ability to add images and videos to the "slides"/views

- [x] ability to add tables, text, sections, qr codes to the "slides"/views

- [x] elements should be resizable and configurable

- [x] Views should adapt to the display resolution

- [ ] Connection to a store's server or database to use in the custom "slides"/views. Partly done: the board has its own item list, which can be filled from a CSV, JSON or XML file. Any system that can save such a file in a folder can keep the prices up to date by itself. There is no direct connection to a store's database.

Added along the way:

- [x] Editor: shapes, lists, GIFs, own fonts, animations for each item, selecting several items and locking them together, side panels that close, undo, and a preview

- [x] Headings: shadow, inset letters, two blended colors, and letters that come in one by one from the left or the right

- [x] Boxes: a shadow with its own color, distance, softness and angle

- [x] Starter templates: ready-made menu, deli, sale and announcement decks to begin with, each for wide and for upright TVs

- [x] Items: one list with codes, names, prices and the store's own fields. Slides link to it, so a price is changed in one place.

- [x] Menu items: price at the right, a description below, and the item's picture at the left

- [x] Item pictures, also for whatever is on special

- [x] A sold out switch for each item. One click says "Sold out" on every screen, or hides the item, without a deploy.

- [x] Sales with dates, with the regular price crossed out

- [x] Daily specials with days, hours and kinds such as Lunch or Dessert. The special price shows everywhere the item appears.

- [x] Schedules for slides and for whole decks, with a week view that warns about slides that never show and empty screens

- [x] Deploy window that says when every screen has the new version, and which are offline

- [x] Backup of a whole store in one file. Restoring replaces everything or adds what's missing, and can be undone.

- [x] A backup every night by itself, with a choice of time, folder and how many to keep. The editor shows it when one fails.

- [x] Undo a deploy: the slides from before go back on the TVs, with the prices of now. Deleted decks can be brought back for 90 days.

- [x] An email when a TV goes offline during store hours, through the store's own mail account

- [x] A sign-in for each person, as owner, editor or for prices only. An owner can let support in with a code that works once and ends after 24 hours.

- [x] Price files from any system are picked up from a folder and go to the TVs by themselves. The columns are matched once, and a price that looks wrong waits for someone's OK.

- [x] Prices for more than one, such as 3 for $5. Each text or table shows the deal or the price of one.

- [x] Names for categories that another system only knows by a number

- [x] A license per store with a number of screens. Screens can be turned off without losing their deck and schedule.

- [x] One version number for the server, players and setup programs. The editor says which player needs an update.



##### Architecture

- One Windows computer in the store runs the board server, as a Windows service. The editor is a web page on it, protected with a name and password for each person. An edit key is the owner's way in when a password is lost.

- Each TV has a small computer with the player: Windows or a Raspberry Pi. The player keeps its own copy of the slides and shows them in a full-screen browser.

- Players fetch from the server, never the other way around. They fill in prices, specials and schedules themselves, so those change on time without the server too.

- Built with .NET 10 and plain JavaScript. Everything is stored as files in one folder, so there is no database to install.

- Still light weight and extensible



##### Next steps

1. Try the licensing with the real license server and with the setup program on the test PC

2. Try the Raspberry Pi player when the SD card arrives

3. Look at a certificate to sign the setup programs, so Windows no longer warns about them



##### Ideas for later

- A web address for each screen, for signage displays that have their own browser and need no extra device

- A direct connection to a store's server or database, to keep items and prices up to date

- Updating the players automatically, now that each one reports its version

- Support signs in without the store's help, for when no owner is around. The sign-in page shows a code, and a small tool at GLDS turns it into a reply that works once, for that store only. No password is the same in every store. GLDS has to guard the tool's private key well, because whoever has it can get in everywhere. Until then, an owner lets support in with a code.

- A record of who changed what, now that everyone can have their own sign-in

- Touch-screen forms, for version 3 or 4



##### Licensing

The license

- One license per store, with the number of screens included in it. The value in the license server is `boardly.screens.max`. Only the `boardly` part may still change.

- Every screen that is on in the editor counts, also one without a player. A screen that is turned off doesn't.

- Never more screens than the license has. To add one, turn off or remove another, or get more screens.

- When the number drops below what's in use, no TV shows slides until an owner has chosen which screens stay on, and which are turned off or removed. The board server notices within a day, or right away with **Check now**.



Checking it

- The technician enters the key in the setup program, which checks it. A key that is refused stops a new installation.

- Without internet the technician can go on. The grace period starts then, and one screen can be added until the license is confirmed.

- The board server checks once a day. The screens follow the board server, and don't contact the license server themselves. The player setup has no license key step, and players need no update.

- An unknown key, a license that is turned off or past its end date, a plan that isn't active, and a license without a number of screens all count as not valid.



When something is wrong

| What happened | How long everything works | After that |
| --- | --- | --- |
| The license server can't be reached | 14 days | The editor is blocked. The TVs keep playing, with a small banner in the bottom right corner. |
| The license is turned off or not valid | 7 days | The editor is blocked, and the TVs show no slides |
| No key yet, for boards from before 1.2.2 | 14 days | The editor is blocked, and the TVs show no slides |

- The 14 days for the license server, and the TVs stopping when a license is turned off, are decided. The 7 days, the 14 days without a key, the installation without internet and the one screen before the first confirmation are proposals, and easy to change.



Moving to another computer

- Install there with the same key. The license isn't in a backup.



Known gap

- A player that can't reach the store's own board server keeps playing its last slides, because it's meant to survive a broken server. So a TV that is cut off from the board server on purpose doesn't notice the license.



Later, in the license server

- Say when one key is used in two stores. It can't do that yet.

- Sign its answers, so nobody can pretend to be the license server
