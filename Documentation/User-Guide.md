# User guide

For the people in the store who make the slides and keep the prices up to date.

- [The basics](#the-basics)
- [Open the editor](#open-the-editor)
- [Give everyone their own sign-in](#give-everyone-their-own-sign-in)
- [Let support in](#let-support-in)
- [Around the editor](#around-the-editor)
- [Start from a template](#start-from-a-template)
- [Make a slide](#make-a-slide)
- [Dress up a heading](#dress-up-a-heading)
- [Give a box a shadow](#give-a-box-a-shadow)
- [Put it on the screens](#put-it-on-the-screens)
- [Turn a screen off, or remove it](#turn-a-screen-off-or-remove-it)
- [Undo a deploy](#undo-a-deploy)
- [Bring back a deleted deck](#bring-back-a-deleted-deck)
- [Items and prices](#items-and-prices)
- [Import prices from a folder](#import-prices-from-a-folder)
- [Sold out](#sold-out)
- [Sales](#sales)
- [Daily specials](#daily-specials)
- [Pictures and videos](#pictures-and-videos)
- [Show things at certain times](#show-things-at-certain-times)
- [Make a backup](#make-a-backup)
- [Get an email when a TV goes offline](#get-an-email-when-a-tv-goes-offline)
- [The license](#the-license)
- [Keyboard shortcuts](#keyboard-shortcuts)

## The basics

| Word | What it means |
| --- | --- |
| **Slide** | One picture on the TV, with text, prices and photos |
| **Deck** | A set of slides that plays over and over |
| **Screen** | A TV. Each one plays a deck. |
| **Item** | Something you sell, with its price |
| **Deploy** | Send your work to the TVs |

**The most important thing to know:** the editor saves every change right away, but the TVs only change when you press **Deploy**. You can try things without customers seeing them.

![A menu slide on a TV](images/screen.jpg)

## Open the editor

1. On the board server's computer, double-click **Video Board Editor** on the desktop. On another computer in the store, open the address you got when the board was installed, such as `http://192.168.1.20:5200`.
2. Sign in with the name and password that the owner gave you. The browser remembers it for 30 days after you last used the editor.

![Signing in](images/sign-in.png)

**Does it ask for an edit key instead?** Then nobody has a sign-in of their own yet. Enter the key from when the board was installed. Anyone with that key can change everything, so it's better to [give everyone their own sign-in](#give-everyone-their-own-sign-in).

![The question for the edit key](images/edit-key.png)

The button with your name, at the top right, is for **Change password** and **Sign out**. Sign out on a computer that others use too.

## Give everyone their own sign-in

This is for the owner. Until you add people, everything works as before, with the one edit key.

1. The first time you enter the edit key, the editor offers to make your own sign-in. Later you can do that with **People** in the top row. Choose your name and a password, and press **Make me the owner**.
2. Press **People**, then **Add someone**.
3. Enter a name and a password of at least 8 characters, and choose what they can do.
4. Tell them the name and the password. They can change the password themselves, with the button that has their name.

![The People window](images/people.png)

| Role | What they can do |
| --- | --- |
| **Prices only** | Items, prices, specials, sold out and the price file, and **Update prices on screens**. They can also say yes or no to a price file that waits. They see only those lists, without slides and without **Deploy**. |
| **Editor** | The same, and also decks, pictures, schedules, **Deploy** and **Undo a deploy** |
| **Owner** | Everything, also people, adding and removing screens, backups, restoring, alerts and importing from a folder |

This is all that someone with **Prices only** sees:

![The page for someone who only looks after prices](images/prices-only.png)

- **Someone forgot their password?** Press **Change** next to their name and enter a new one.
- **Someone leaves?** Press **Remove**. They're signed out right away.
- **You forgot your own password?** Another owner can give you a new one. You can also choose **Use the edit key** where you sign in, and change it under **People**.
- **The edit key still opens everything.** Keep it in a safe place. If people know it who should no longer have that, have it changed, see [Troubleshooting](Troubleshooting.md#the-edit-key-must-change).

The people are only on the server itself, not in a backup.

## Let support in

When someone from support has to look at your board, don't give them your password or the edit key. Give them a code:

1. Press **People**, then **Allow support**.
2. Read the code to them. They choose **Use a support code** where you sign in.

They can then do everything except manage people. It ends by itself 24 hours after you pressed **Allow support**, or earlier when you press **End access**. A code works once, so for a second time or another computer press **New code**.

## Around the editor

![The editor](images/editor.jpg)

- **Top row:** choose a deck, change its name, and open **Items**, **Specials**, **Backup**, **Alerts** and **People**. **Preview**, **Deploy** and your name are at the right. You only see what [your role](#give-everyone-their-own-sign-in) allows.
- **Left:** the slides in this deck. Drag them to change their order. The small buttons below a slide move, copy or delete it.
- **Second row:** everything you can add to a slide.
- **Middle:** the slide you're working on.
- **Right:** the settings of what you selected. With nothing selected, these are the settings of the slide itself, such as its background and how many seconds it shows.

**Slides** and **Settings**, at the ends of the second row, hide the side panels to make more room.

## Start from a template

A template is a deck that is already designed. You only change what it says.

![The four templates](images/templates.jpg)

| Template | Its slides |
| --- | --- |
| **Menu** | Burgers, sides and drinks, a combo |
| **Deli** | Meats and cheeses by the pound, sandwiches, party trays |
| **Sale** | A big opener, three deals side by side, one large deal |
| **Announcements** | Store hours, a closed day, a slide to find new staff |

1. Press **New** in the top row. In a new store this window opens by itself.
2. Choose under **Made for** whether your TV hangs wide or upright.
3. Choose a template under **Start with**, or **Blank** for one empty slide. You see all its slides below.
4. Change the name if you like, and press **Create**.

![The window for a new deck](images/new-deck.png)

**Make it yours:**

- Double-click a text to change it. For a table, click it and type in the boxes at the right.
- **To use prices from your item list,** click a line and press **Link to an item** at the right. The line keeps its look. On a deal or a party tray, the name and the price are separate, so link both. In a table, choose a category under **Rows**.
- Delete what you don't need, such as a slide or a line.
- Click the QR code to enter your own web address. It starts with an example.
- The templates have no photos. Drag one from your computer onto the slide.

> **Everything on a template is an example.** Check the items, prices, hours, dates and the QR code before you press **Deploy**. Prices that you don't link or change stay as they are.

### Upright TVs

Every template also comes in an upright version, with the same slides in a layout of their own.

![The templates for upright TVs](images/templates-upright.jpg)

- A deck remembers the shape of the screens it's made for. You see it at the top right, and can change it there. In the lists of decks an upright one has **(upright)** behind its name.
- Changing the shape doesn't move anything on the slides. For a TV that hangs the other way, start a new deck from the template for that shape.
- A TV always fills its whole screen, so a wide deck looks wrong on an upright TV. Under **Deploy**, choose a deck that fits each TV.
- There are no templates for older, squarer screens. Texts overlap there until you move them and make them smaller.
- If the slides lie on their side, the TV's computer still has to turn its picture. See [Troubleshooting](Troubleshooting.md#an-upright-tv-shows-the-slides-on-their-side).

## Make a slide

1. Press **Add slide** at the left.
2. Add something from the second row:

   | Menu | What's in it |
   | --- | --- |
   | **Text** | Text, headings and paragraphs |
   | **List** | Lists, menu items, items from your item list, and today's special |
   | **Media** | Images, videos, GIFs, and the pictures of items and specials |
   | **Layout** | Tables |
   | **Shapes** | Stars, bursts, price tags, arrows, boxes and lines |
   | **QR code** | A code that customers scan with their phone |

3. Drag it to its place. Drag a corner or side to change its size.
4. Double-click text to change it. Fonts, colors and sizes are at the right, under **Lettering**.

**Good to know:**

- Things snap to each other and to the middle of the slide. Hold Alt to turn that off for a moment.
- Ctrl+click selects several things at once, to move or change them together. **Lock together** keeps them together from then on.
- **Duplicate** puts a copy right below, which is handy for menu lines.
- Under **Animation** you choose how something appears, and whether it keeps moving. Used sparingly it draws attention.
- **Undo** goes back a step, as often as you like until you close the page or open another deck. It only changes the editor. For the TVs, see [Undo a deploy](#undo-a-deploy).
- **Preview** plays the whole deck full screen. Press Esc to go back.

To start a whole new set of slides, press **New** in the top row, and choose **Blank** or a [template](#start-from-a-template). **Copy** makes a copy of the deck you have open.

## Dress up a heading

![Headings with a glow, a shadow, an inset look and two colors](images/headings.png)

Choose **Text**, **Heading**, or select text that is already on the slide. The settings are at the right. They also work for other text, and for the text inside a shape.

### Change how the letters look

These are under **Lettering**. You can combine them.

| Setting | What it does | What you can change |
| --- | --- | --- |
| **Blend two colors** | Runs from one color to another across the letters. It takes the place of **Color**. | **From**, **To** and **Blend angle**: 180 runs from top to bottom, 90 from left to right |
| **Glow** | A neon glow around the letters. A new heading has one. | Its color. **None** turns it off. |
| **Shadow** | A shadow behind the letters, so they stand out from a busy background | **Shadow color**, **Distance**, **Softness** and **Shadow angle**: 135 falls to the bottom right, 180 straight down |
| **Inset** | Makes the letters look pressed into the slide | **Depth** |
| **Outline only** | Draws just the edges of the letters | The edges have the text's **Color** |

- Distance, softness and depth are percentages of the letter size, so they still fit when you make the text bigger or smaller.
- A dark shadow hardly shows next to a glow or on a dark background. Turn the glow off, or give the shadow a lighter color.
- **Inset** shows best on light or bright letters. On black ones you hardly see it.
- With **Outline only** on, **Blend two colors** and **Inset** aren't there, because the letters have nothing to fill.
- In a line with pieces, such as a name and a price, a piece with its own color keeps that color.

### Bring it in letter by letter

1. Under **Animation**, check **Letter by letter**. The letters rise into place one after another, and you see it right away.
2. Choose another way to come in under **Appears**, such as **Fade in** or **Bounce in**.
3. Choose under **Letter order** whether it starts with the first letter, **Left to right**, or with the last one, **Right to left**.
4. Set the pace: **Between, sec** is the time from one letter to the next, and **Takes, sec** is how long each letter moves.
5. Press **Play** to see it again.

- **Appears** sets where each letter comes from, and **Letter order** which letter goes first. For a heading that comes in from the right, choose **Slide from right** and **Right to left**.
- Keep it for headings. With 0.06 seconds between letters, 100 letters take about 6 seconds.
- **Right to left** starts at the very end, so with two lines the bottom one comes first.

![The settings of a heading](images/heading-settings.png)

## Give a box a shadow

![Boxes without a shadow, with the standard one, and with a soft, a sharp, an all-around and a light one](images/box-shadows.png)

A shadow lifts a box off the background, so what's on it stands out.

1. Choose **Shapes**, **Box**, or select a box that is already on the slide.
2. At the right, under **Look**, check **Shadow**.
3. Change it as you like:

   | Setting | What it does |
   | --- | --- |
   | **Shadow color** | Its color, and next to that how solid it is. A lower number makes it lighter. |
   | **Distance** | How far it falls from the box. With 0 it shows evenly all around. |
   | **Softness** | How blurry its edge is. With 0 it's sharp. |
   | **Shadow angle** | Which way it falls: 135 to the bottom right, 180 straight down |

![The settings of a box](images/box-settings.png)

To get the looks in the picture above:

| Look | Shadow color | Distance | Softness | Shadow angle |
| --- | --- | --- | --- | --- |
| **Standard**, what you start with | Black, 100 | 1 | 2 | 135 |
| **Soft** | Black, 60 | 3 | 6 | 180 |
| **Sharp** | Dark brown, 100 | 2 | 0 | 135 |
| **All around** | Black, 100 | 0 | 5 | Doesn't matter |
| **Light** | Light yellow, 100 | 0 | 5 | Doesn't matter |

- To change several boxes at once, Ctrl+click them first.
- It works for a **Line** too, but not for the other shapes, such as stars. For a shadow behind letters, see [Dress up a heading](#dress-up-a-heading).
- Distance and softness are percentages of the screen, like **Rounding**, so the shadow looks the same on every TV.
- A dark shadow hardly shows on a dark background. Give it a lighter color there.

## Put it on the screens

1. Press **Deploy**, at the top right.
2. Choose the deck for each screen, and check the screens you want to update.
3. Press the blue button. It says **Done** once every screen that is on shows the new version.

![The Deploy window](images/deploy.png)

| Status | What it means |
| --- | --- |
| **Up to date** | The TV shows what you last deployed |
| **Updating…** | It's on its way. Large videos take longer. |
| **Offline, updates when it returns** | The player is off or has no network. It updates by itself when it's back. |
| **Online, nothing deployed yet** | The player is on and waits for its first deck |
| **Turned off** | Someone turned this screen off. See below. |

Below the status is the version of the player. A red line that says to update it is for your technician. The TV keeps playing in the meantime.

## Turn a screen off, or remove it

Both are in the **Deploy** window, next to each screen. Either way the TV stops showing slides, and it no longer counts for [the license](#the-license).

- **Turn off** is for a TV that you don't use for a while. It keeps its deck and schedule. With **Turn on**, the slides that were last deployed to it come back.
- **Remove** is for a TV that won't come back. Its schedule goes too.

The TV says that the screen is turned off or was removed, so it's clear that nothing is broken. You can turn the TV itself off too.

![A screen that is turned off](images/screen-off.png)

## Undo a deploy

Deployed too early, or the wrong deck? Put the slides from before back on the TVs.

1. Press **Deploy**, then **Undo a deploy**.
2. The screens of your last deploy are already checked, each with the slides it showed before that. Uncheck a screen that should stay as it is, or choose slides from longer ago under **Go back to**.
3. Press **Preview** if you want to see them first.
4. Press **Go back on … screens**. The TVs that are on change within a few seconds.

![The window to undo a deploy](images/undo-deploy.png)

**What changes, and what doesn't:**

- **Prices stay current.** Items from your item list show the prices, specials and sold out marks of now, not those of then. Prices that were typed on a slide come back as they were.
- **Your decks in the editor don't change.** They still have your latest work, and the mistake too. Correct it before you deploy again.
- If you had given a screen the wrong deck or schedule, it gets its earlier one back.
- Changed your mind? Press **Undo a deploy** again. The slides you just took off are the first in the list.

**To work on the earlier slides,** press **Copy to the editor** in the same window. It makes a new deck of them, named after the day they were deployed. The TV stays as it is.

The last 10 different sets of slides are kept for each screen. Updating prices, turning on **Sold out** and deploying the same slides again don't count. If you delete a picture or video from the editor, slides with it can no longer be put back. The question before you delete it says so.

## Bring back a deleted deck

A deck stays for 90 days after you delete it.

1. Press **New** in the top row, then **Deleted decks** at the bottom left. The button is only there if there are any.
2. Press **Bring back** next to the deck. It opens right away.

![The deleted decks](images/deleted-decks.png)

If another deck has the same name by now, the one that comes back is called "Lunch (2)". A deck that was deleted before version 1.1.3 isn't in the list. Look for it in a [backup](#make-a-backup).

## Items and prices

Keep your prices in the item list instead of typing them on slides. You then change a price once, and it changes everywhere.

![The item list](images/items.png)

**To add an item,** press **Items**, then **Add an item**. It needs a UPC or code and a name. The rest is up to you.

**To put an item on a slide,** choose **List**, **From item list**. For a line you already have, select it and press **Link to an item** at the right.

**To change a price:**

1. Press **Items**, then **Change** next to the item.
2. Enter the new price and press **Save item**.
3. Press **Update prices on screens**.

That button only sends prices and other item information. Slides you're still working on stay private.

**More that you can do:**

- **A whole category in a table:** add a table and choose the category under **Rows**. New items in that category appear by themselves.
- **Your own information:** **Add a field** adds something such as Calories to every item. Type `{calories}` in the text of a linked item to show it.
- **Many items at once:** **Import a file** reads a CSV, JSON or XML file. It shows what would change before it saves anything. **Download list** gives you a CSV file in the right layout to start from. Files can also be [imported by themselves](#import-prices-from-a-folder).

> **Excel tip:** Excel removes the zeros at the start of codes. Set the code column to Text before you type or paste codes.

### Prices for more than one

For a price such as 3 for $5.00, enter 5.00 under **Price** and 3 under **Price is for**. A sale price has its own **Sale price is for**.

![Prices for more than one on a TV](images/deals-screen.png)

You choose how it shows. Select the text or table on the slide, and look for **Price for several** under **Lettering** at the right:

| Choice | On the TV |
| --- | --- |
| **3 for $5**, what you start with | The deal, as on a shelf tag |
| **Price of one** | $1.67, rounded up to the cent |

- To change several at once, Ctrl+click them first.
- Where a text says "each" right after the price, it always shows the price of one.
- If you typed "3 for" in front of the price yourself, it doesn't show twice.
- Press **Deploy** after you change the choice. A new price or quantity only needs **Update prices on screens**.
- TVs need version 1.2.0 of the player for this. Older ones keep showing the price of one. See [Updating](Install-Guide.md#updating).

### Names for category numbers

Some systems only know a number for a department, such as 14. Give it a name once:

1. Press **Items**, then **Category names**. The button says **Name 2 categories** if some are only a number.
2. Type a name next to each number. The items beside it help you to tell which is which.
3. Press **Save names**.

![Naming the categories](images/category-names.png)

You then see **All in Bakery (14)** when you choose the rows of a table. Items keep the number, so later price files change nothing about the names, and you can change a name at any time. The names are for the editor. To show one on the TV, type it as a heading.

## Import prices from a folder

Another system, such as your register software, can put its price files in a folder. The board server picks them up, and the new prices go to the TVs by themselves. This is off until an owner sets it up.

**To set it up:**

1. Press **Items**, **Import a file**, then **From a folder…**.
2. Check **Import the files in this folder by itself** and enter the folder, such as `C:\PriceFiles`. That's a folder on the board server's computer. The board makes it if it isn't there.
3. Does the other system use its own names for the columns? Press **Set up the columns**, see below.
4. Press **Save**. If there are files in the folder already, the editor asks whether to import those too.
5. Have the other system save its files there, or put one there yourself. It's imported one to two minutes later.

![The settings for importing from a folder](images/folder-import.png)

### Set up the columns

You only do this once. Skip it if your files use the same names as **Import a file**: code, name, price and so on.

1. Press **Set up the columns** and choose one of the files that the other system makes. Nothing is imported yet.
2. Choose under **On the board** what each column is. The examples help you to tell. What the board recognizes is filled in already, so check that too.
3. Leave the rest on **Leave out**. **A new field…** keeps a column as your own information, such as Calories.
4. The board sees by itself whether the first line has names or is an item already. If it's wrong, change **The first line has the names of the columns**.
5. Press **Use these columns**, and then **Save**.

![Matching the columns of a file](images/folder-columns.png)

One column must be the **UPC or code**. Zeros in front don't matter here: `0000000000012` in the file is your item `00012`. A sale price that is 0, empty or `NULL` means that there is no sale.

**Prices for more than one:** some systems write 3 for 5.00 in two columns, the price and how many it's for. Choose **Quantity for that price** for the second one. The TVs then show [3 for $5 or the price of one](#prices-for-more-than-one). Without this, they would show 5.00 for one.

**Sale prices without dates:** with **Sale prices in these files count now** checked, a sale starts on the day that the file comes. It ends when a file comes in which that item has no sale price. If your file has columns with dates, choose **Sale starts** and **Sale ends** for them instead. The last day counts as a whole day. A time behind the date makes no difference.

**A department number:** choose **Category** for that column. You can then [give each number a name](#names-for-category-numbers).

**A file from LOC SMS** often has no names above the columns. The board then fills in what it recognizes from the values. Always compare it with the examples.

### When a price looks wrong

If a file changes a price by more than half, or makes it zero or empty, nothing in that file is imported yet. **Items** in the top row turns into a red **Prices to check**.

1. Press **Prices to check**, then **Look at it**.
2. Compare the prices. Below them is everything else that the file changes.
3. Press **Import it anyway** if it's right, or **Don't import it**.

![A file with a price that may be wrong](images/folder-check.png)

The TVs keep their prices until someone decides. Anyone who can sign in may do that. Under **Checks**, the owner can choose another percentage or turn this off.

### Good to know

- **What happens to the files:** finished ones move to the folder **Done**, and those with a mistake to **Problems**, with a note that says what's wrong. Files that wait for an OK are in **Waiting**. The board deletes files from **Done** and **Problems** after 30 days.
- **A file with a mistake changes nothing.** The button in the top row says **Import failed**. Press it, then **See why**. Correct the file and put it in the folder again.
- **Items that aren't in the file stay.** Items that aren't in your list are added. If the other system sends everything the store sells, uncheck **Add items that aren't in the list yet**.
- **Changes that someone saved in the item list go along** with the next file that changes something, also without **Update prices on screens**. Slides that you're still working on don't.
- **Prices you change by hand** are replaced when a file has another price for that item.
- **Emails:** the people under [Alerts](#get-an-email-when-a-tv-goes-offline) also hear about files that fail or wait, at most once an hour.
- These settings are only on the server itself, not in a backup.

> **Is the folder on another computer?** That only works if both computers are in the same Windows domain. If not, share a folder on the board server's computer, and let the other system save there. See [Troubleshooting](Troubleshooting.md#a-price-file-isnt-imported).

## Sold out

![A menu on a TV with two items sold out](images/sold-out-screen.jpg)

When you run out of something, one click tells every TV. You don't change any slides, and you don't press **Deploy**.

1. Press **Items**.
2. Turn on the switch under **Sold out** next to the item. The TVs that are on change within a few seconds.
3. Turn it off when you have it again. **Only sold out** lists everything that is off the menu now.

![The item list with the switches](images/sold-out-items.png)

**It stays sold out until you turn it off.** It doesn't come back by itself the next morning, so look at **Only sold out** when you open.

Choose what the TVs do under **On screens, when sold out**. It counts for the whole store:

| Choice | What customers see |
| --- | --- |
| **Say "Sold out"**, what you start with | The item goes pale and says "Sold out" instead of its price. A picture gets a red band. A name without a price is struck through. |
| **Hide the item** | The item is gone, also from tables. A slide with nothing else from your item list is skipped, unless the screen would then be empty. |

- It works everywhere an item is linked, also as today's special. Text that you typed yourself doesn't change. Use **Link to an item** for that.
- Changed prices still wait for **Update prices on screens**. The switch doesn't send them along.
- Importing a price file, changing the item or deploying leaves it sold out.
- In the editor and in **Preview** you always see it marked, also when the TVs hide it. **Week** looks ahead, so it shows everything as in stock.

> **The board only changes the TVs.** The register still sells the item.

## Sales

1. Press **Items**, then **Change** next to the item.
2. Enter a **Sale price**, and the first and last day under **Sale starts** and **Sale ends**.
3. Save, then press **Update prices on screens**.

![An item with a sale price](images/item.png)

On those days the regular price is crossed out with the sale price next to it. It starts and stops by itself.

A sale price **without dates** doesn't show as a sale. It's only used for daily specials.

## Daily specials

A special gives an item a lower price at certain times, such as every Tuesday from 11 to 2.

![The specials by day](images/specials.png)

**To make a special:**

1. Press **Specials**.
2. Press **Add** next to a day, or next to **On dates** for one date or period.
3. Choose the item. Leave the price empty to use its sale price, or enter another.
4. Give it a **Kind**, such as Lunch or Dessert, if you have different specials at the same time.
5. Press **Save special**, then **Update prices on screens**.

**To show it on a slide,** choose **List**, **Today's special**, and pick which kind it shows. The slide then always shows the special of that moment. You don't have to change it every day.

- Without a special it's hidden. **Skip the slide without a special**, at the right, leaves out the whole slide.
- The special price also shows everywhere else that item is linked.

> **The board only shows prices.** Set the same prices in the register.

## Pictures and videos

- **To add one,** choose it in the **Media** menu, or drag a file from your computer onto the slide.
- **Files that work:** PNG, JPEG, GIF and WebP pictures, and MP4 and WebM videos, up to 500 MB each. Videos play without sound. Save iPhone photos in the HEIC format as JPEG first.
- **A background:** click an empty part of the slide, and press **Picture or video** at the right.

**Give an item its own picture** in the item's window, under **Picture**. Then use it in three ways:

- **Media**, **Item picture** puts it on a slide.
- **Media**, **Special's picture** shows the picture of today's special.
- **Left of the text**, under **Picture** in the settings of a menu item, puts it next to the name.

Change the item's picture, and it changes in all those places after **Update prices on screens**.

## Show things at certain times

**One slide:** click an empty part of the slide and turn on **Only at certain times**. Choose the days, hours or dates. What you leave empty is no limit.

<img src="images/slide-schedule.png" alt="The settings of a slide, with its schedule" width="300">

**A whole deck, such as breakfast until 10:30:**

1. Press **Deploy**, then **Schedule** under the screen's deck.
2. Press **Add a time**, choose the deck and its times. The rest of the time the screen shows its usual deck.
3. Press **Save schedule**, and then deploy.

**To check it,** press **Week** next to **Schedule**. It shows what the screen will do each day, and warns about slides that never show. Click a block to see it play.

![A week for one screen](images/week.png)

- When two decks have the same time, one with dates goes first. That way a holiday menu replaces the ordinary one.
- For a time past midnight, make **To** earlier than **From**, such as 22:00 to 02:00.
- After you deploy, the screens follow the schedule by themselves.

## Make a backup

A backup is one file with everything: decks, schedules, items, specials, pictures and videos.

1. Press **Backup**, then **Download a backup**.
2. Keep the file on another computer or a USB stick. If the server's computer breaks, a file on that same computer is gone too.

Make one before big changes.

**Every night** the board server also makes a backup by itself, at 2 AM, and keeps the last 7. You can change that under **Every night** in the same window:

1. Choose the time and how many to keep.
2. Under **Folder**, enter where the files go. At first that's on the server's own disk. A USB drive that stays in the server, such as `E:\Backups`, is safer: if the disk breaks, you still have your slides.
3. Press **Save and make one now**. It says right away whether that folder works.

If the computer is off at that time, the backup is made once it's on again. If it doesn't work, the button in the top row turns into a red **Backup failed**. Press it to see why, or see [Troubleshooting](Troubleshooting.md#backup-failed).

![The Backup window](images/backup.png)

**To restore,** choose the file in the same window, or pick a nightly backup from the list and press **Look at this one**. You see what would change before anything happens. **Undo it** goes back to how things were before the last restore.

The slides for [Undo a deploy](#undo-a-deploy), the deleted decks, the people who can sign in and the license key are only on the server itself, not in a backup.

If a backup has more screens than your license, the extra ones come back turned off. You can then choose others under **Deploy**.

## Get an email when a TV goes offline

The board server can send an email when it doesn't hear from a TV's player for a while. This is off until you set it up.

**You need a mail account that may send email from a program.** Ask your mail service for the name of its mail server, the port, and whether you need an **app password**. An account just for the board is best.

1. Press **Alerts** in the top row.
2. Check **Send an email when a screen goes offline**.
3. Enter who gets it under **Send to**. Put a comma between two addresses.
4. Under **When the screens should be on**, choose the days and hours that every TV is normally on.
5. Fill in the mail account, and press **Save and send a test**. Look in the spam folder too.

![The settings for the emails](images/alerts.png)

| Setting | What it does |
| --- | --- |
| **After, min** | How long a TV must be offline before there is an email. It starts at 10 minutes, so a restart doesn't cause one. |
| **Store name** | What the emails call your store. Without it they use the name of the computer. |
| **When the screens should be on** | There are no emails outside these times. It starts at every day from 9 to 5. No days picked means every day, and empty times mean the whole day. |
| **Security** and **Port** | Usually **STARTTLS** with 587, or **SSL/TLS** with 465 |
| **From address** | Only needed if it's different from the user name |

**When you get one:**

- **You turn the TVs off at night?** That gives no email, as long as it's outside those times. A TV that is still off after opening does give one.
- TVs that go off together are in one email. If it's all of them, the email says to check the power and the network first.
- There is one email for each time that a TV goes offline. The next one only comes after it has been back on for a while.
- A TV that never had a working player gives no email.

**When you don't:**

- The board server notices that a **player** is off or has no network. It can't see that only the TV itself is off, or on another HDMI input.
- If the board server's own computer is off, or the store has no internet, it can't send anything. It tries again when the internet is back.
- If an email can't be sent, the button in the top row turns into a red **Email failed**. Press it to see why, or see [Troubleshooting](Troubleshooting.md#email-failed).

The same people also get an email about price files that need attention, if you [import them from a folder](#import-prices-from-a-folder). Those emails can come at any time of the day.

These settings are only on the server itself, not in a backup.

## The license

Your license says how many screens can be on. **Deploy** shows how many of them you use. Press **License** there to see the license, to enter another key, or to check it now. Only an owner, or support, can change it.

![The License window](images/license.png)

The board server asks GLDS once a day whether the license is still valid. You only notice it when something is wrong: then a red button appears in the top row.

| Button | What to do |
| --- | --- |
| **No license** | Enter the key you got from GLDS. The window says until when everything works without one. |
| **Check the license** | Press it to see what is wrong and until when everything keeps working. |
| **Choose screens** | There are more screens on than the license has. See below. |

**You need more screens?** Contact GLDS. Your key stays the same. After that, just add the screen.

### Choose which screens stay on

If your license gets fewer screens than you have on, **none of the TVs shows slides** until you choose. They say **Too many screens for the license**.

1. Open the editor as an owner. The window opens by itself.
2. For each screen, choose **Stays on**, **Turn off** or **Remove**. A screen that is turned off keeps its deck and schedule.
3. Press **Save**. The screens that stay on show their slides again within a few seconds.

![Choosing which screens stay on](images/license-choose.png)

### When the license isn't valid

There is always some time to solve it first, and the window says until which day.

| What happened | How long everything works | After that |
| --- | --- | --- |
| The license server can't be reached, for example because the store has no internet | 14 days after the last time it was confirmed | The editor is blocked. The TVs keep playing, with a small line in the corner. |
| The license was turned off or has ended | 7 days after the board server heard about it | The editor is blocked, and the TVs show no slides |
| No key was ever entered | 14 days | The editor is blocked, and the TVs show no slides |

If a turned-off license was last confirmed more than a week before, those 14 days can end sooner.

Nothing is lost. Once the license is valid again, everything goes on where it was. See also [Troubleshooting](Troubleshooting.md#the-license-isnt-valid).

## Keyboard shortcuts

| Keys | What they do |
| --- | --- |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+D | Duplicate |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut, paste, also between slides |
| Ctrl+A | Select everything on the slide |
| Ctrl+click | Select several things |
| Ctrl+G, Ctrl+Shift+G | Lock together, unlock |
| Arrow keys | Move a little. With Shift, move more. |
| Delete | Remove |
| Esc | Select nothing, or leave the preview |

Something not working? See [Troubleshooting](Troubleshooting.md).
