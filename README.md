# GLDS Video Board

[![CI](https://github.com/beanno1116/Vizhalla/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/beanno1116/Vizhalla/actions/workflows/ci.yml)

Menu, sale and announcement slides for store screens. One board server runs in the store. Each screen has a small player that keeps its own copy of the slides, so it keeps playing when the network or the server is down.

| Folder | What it is |
| --- | --- |
| `src/VideoBoard.Server` | Board server and the editor. Stores decks, media and screens, and publishes numbered releases. |
| `src/VideoBoard.Player` | Runs beside each screen. Downloads releases and serves them to a full-screen browser on `localhost`. |
| `src/VideoBoard.Core` | The slide format and its checks. |
| `src/web` | Draws slides. The editor and the players share it, so what you see while editing is what the screen shows. |
| `samples` | Example decks. |
| `install` | Installers for the board server, and for Windows and Raspberry Pi players. |
| `Documentation` | Guides for technicians and store staff. |
| `tests` | Automated tests, and browser tests of the editor and of two screens. |

- [Install guide](Documentation/Install-Guide.md): setting up the server and the players in a store
- [User guide](Documentation/User-Guide.md): making slides, prices, specials and schedules
- [Troubleshooting](Documentation/Troubleshooting.md): when something doesn't work
- [install/README.md](install/README.md): building the packages that go to a store
- [Project plan](Vizhalla_Video_board_project.md): what's done, what's next, and how licensing works

## Try it with two screens

You need the .NET 10 SDK. Open four PowerShell windows in this folder. Leave the first three running.

**Window 1, the board server:**

```powershell
dotnet run --project src/VideoBoard.Server -- --Board:EditKey=demo
```

**Window 2, the player for the front screen:**

```powershell
dotnet run --project src/VideoBoard.Player -- --Player:ScreenId=front --Urls=http://localhost:5210 --Player:DataDirectory=C:\Temp\board-front
```

**Window 3, the player for the deli screen.** Start it once the front player says "Application started":

```powershell
dotnet run --no-build --project src/VideoBoard.Player -- --Player:ScreenId=deli --Urls=http://localhost:5211 --Player:DataDirectory=C:\Temp\board-deli
```

**Window 4, give each screen its slides:**

```powershell
powershell -ExecutionPolicy Bypass -File samples\two-screens.ps1
```

Open <http://localhost:5200> for the editor. The edit key is `demo`. From another computer in the store, use the board server's name or address instead of `localhost`.

Open <http://localhost:5210> for the front menu and <http://localhost:5211> for the deli. Press F11 for full screen. To put your own picture on the front menu, add `-Photo C:\path\to\burger.png` to the last command.

## Editing

- Every change is saved right away, but screens only change when you press **Deploy**.
- **Slides** and **Settings**, at the ends of the row above the slide, close and open the side panels to make the slide bigger. Double-clicking text opens the settings again.
- Click an item to select it, Ctrl+click for several, or drag across empty space. Drag to move, and drag a handle to resize.
- Items snap to each other and to the slide's edges and center. Hold Alt to turn that off. Hold Shift while dragging a corner to keep the shape.
- **Lock together** makes the selected items move as one, such as the headings of three columns. Clicking one selects them all. Double-click one to change or resize just that one.
- Double-click text to edit it. **Add a price or second color** splits a line into pieces with their own color and size.
- The menus above the slide hold everything you can add: **Text**, **List**, **Media**, **Layout**, **Shapes** and **QR code**.
- In a list, every line you type is an entry. **List** under **Lettering** turns any plain text into one.
- Shapes are drawn as vectors, so they stay sharp at any size. Set the fill, border and turn, and for some the number of points, their depth or the length of an arrow's head. **Shape** swaps one for another.
- **Shadow**, under **Look** in the settings of a box, puts a shadow behind it. Set its color, distance, softness and angle.
- A shape can have text inside, which can also be linked to an item. A price tag starts with a price.
- **Menu item** adds a name, a price at the right edge and a description below. **Description size** changes only the description.
- **Price at right** does the same for any line with a price: the name stays left, the price stays right, and widening the item widens the gap.
- **Add a line below** gives any text a second line with its own size.
- Drop pictures and videos from your computer onto the slide.
- Under **Animation**, choose how an item appears and what it keeps doing. With several items selected, **One after another** brings them in from top to bottom. Each piece of a line has its own choice too, so just the price can pulse.
- Under **Lettering**, **Blend two colors** runs from one color to another across the letters, **Shadow** puts a shadow behind them, and **Inset** makes them look pressed in. They can be combined. **Outline only** has no letters to fill, so it hides the first and the last.
- **Letter by letter**, under **Animation**, brings text in one letter at a time, with whatever you chose under **Appears**. **Letter order** starts at the left or at the right. It suits headings. A long text takes a while.
- **Add your own font** uploads a WOFF, WOFF2, TTF or OTF file. Screens download the fonts their slides use. Check that the font's license allows this.
- To delete an upload, open the image, video or font window. A file that a deck or screen still uses can't be deleted.
- **Deploy** is also where you add screens and choose which deck each one plays. The button says **Done** once every screen that is on shows the new version.

| Keys | What they do |
| --- | --- |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+D | Duplicate. The copy goes right below, which suits menu lists. |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut, paste, also between slides |
| Ctrl+G, Ctrl+Shift+G | Lock together, unlock |
| Arrow keys | Nudge. Add Shift for bigger steps. |
| Delete | Remove |

### Starter templates

**New** offers a blank deck and four templates: **Menu**, **Deli**, **Sale** and **Announcements**, with three slides each. **Made for** chooses between wide (16:9) and upright (9:16) screens, and each template has its own layout for both. A store without decks gets that window when the editor opens.

- What they say is an example, typed in. A line keeps its look when it's linked to an item.
- They use only the built-in font and drawn shapes, so there are no licenses for pictures to arrange. Players don't need an update for them.
- A deck remembers its shape in `screenShape`: `9:16` or `4:3`, and wide without it. The menu at the top right of the editor changes it, for how you see the deck. Nothing on the slides moves, and a player ignores it: it always fills its screen.

A template is an ordinary deck in `src/VideoBoard.Server/wwwroot/template-{name}.json`, with `template-{name}-upright.json` for upright screens, listed in `templates.js`. To make or change one, design it in the editor without uploads and links to items, and save what `GET /api/decks/{deck}` returns as that file. Then build the server again.

### Undo a deploy, and deleted decks

**Undo a deploy**, in the **Deploy** window, puts earlier slides back on the screens you choose.

- The server keeps the last 10 different sets of slides for each screen, with their schedule. Deploying the same slides again, updating prices and the sold out switch don't add one.
- Going back publishes a new release from the earlier decks with the items, specials and sold out marks of now. It checks every screen first, like a deploy.
- The decks in the editor don't change. A screen gets its earlier deck and schedule back, unless someone chose others since the last deploy, or one of those decks was deleted. **Copy to the editor** makes new decks of the earlier slides.
- A deleted deck is kept for 90 days, under **Deleted decks** in the **New** window.
- Both are small files, in `earlier-deploys` and `deleted-decks` in the data folder. They refer to pictures and videos and don't copy them, so they take hardly any room. They don't stop anyone from deleting an upload either. The editor first says what can't be brought back without it.
- They aren't in a backup, and restoring one leaves them alone. Removing a screen also removes its earlier slides.
- A script can use `GET /api/earlier-deploys`, and `POST /api/earlier-deploys` with `{"screens": {"front": "ID"}}`. For decks, `GET /api/deleted-decks` and `POST /api/deleted-decks/{id}`.

### Items and prices

Press **Items** to keep a list of what the store sells: code, name, category, price, sale price, size and description.

- **From item list** puts an item on the slide. **Link to an item** does the same for a line you already have.
- **Add a field** in the item window adds a field of your own, such as Calories. Every item then has it, and `{calories}` shows it on a slide.
- In linked text, `{name}`, `{price}`, `{salePrice}`, `{size}` and `{description}` stand for the item's values. Type around them as you like, such as `2 for ${price}`.
- A table can show a whole category. Choose it under **Rows**. Items you add to that category later appear by themselves.
- A price can be for more than one, such as 3 for 5.00. Slides show `3 for $5`, or the price of one with **Price for several** in the settings of a text, shape or table. `${price} each` always shows the price of one. Players need version 1.2.0. Older ones get the price of one.
- **Category names** gives a name to categories that are only a number. Only the editor shows them. Items and slides keep the number, so a name can change at any time.
- Screens keep their prices until you press **Update prices on screens** in the item list. That only changes item values. Slides you're still editing aren't published. **Deploy** sends the current prices too.
- A line below that shows something an item doesn't have, such as a description, is left out for that item.
- An item that a slide or screen is linked to can't be deleted.

**Sold out**

The switch in the item list marks an item as sold out on every screen that shows it, within seconds and without a deploy.

- **On screens, when sold out** says what screens do with it: put "Sold out" in the place of the price, or hide the item. Hiding also skips a slide with nothing else from the item list, unless the screen would be empty.
- It stays that way until someone turns it off. Saving the item, importing a file, updating prices and deploying don't change it.
- It sends nothing else. New prices still wait for **Update prices on screens**.
- Players older than 1.1.0 can't mark items. The server leaves the item out of what it sends them.
- A script can do it with `PUT /api/items/{code}/sold-out` and `{"soldOut": true}`, for example from a register. `PUT /api/sold-out` with `{"show": "hide"}` or `"mark"` sets what screens do. A `soldOut` in `PUT /api/items/{code}` is ignored.

**Pictures**

- Give an item a picture in its window, under **Picture**.
- **Item picture** in the **Media** menu puts it on a slide. If you change the item's picture later, it changes on every slide.
- **Special's picture** shows the picture of whatever is on special. It's hidden when there is no special, or when its item has no picture. With several at once it shows the first that has one.
- **Left of the text**, under **Picture** in the settings of a text or menu item, puts the picture beside the name, centered on the whole item. A linked item brings its own picture. For other text you choose one. Select several to turn it on for all of them.
- An image you already have can be linked too, with **Link to an item** or **Link to today's special** in its settings.
- Screens get new pictures with **Update prices on screens** or **Deploy**, like prices.

### Sales and daily specials

- **A sale:** give an item a sale price and the first and last day. On those days its price is crossed out with the sale price next to it, everywhere it's linked. **During a sale** under **Lettering** can show only the sale price.
- **A special:** press **Specials**, pick a day or a date, and choose an item. It uses the item's sale price unless you enter another. It can have hours, such as 11 to 2, and there can be several at once.
- **Today's special** in the **List** menu shows whatever is on special at that moment. Without one it's hidden, and **Skip the slide without a special** leaves out the whole slide.
- Give specials a **Kind**, such as Lunch, Drink or Dessert, when there are several. When you add **Today's special** you choose which kind it shows, or all of them. **Which** in the settings changes it, and `{special}` shows the kind.
- A special's price applies everywhere the item is linked, on every screen, and goes before a sale. With two specials for one item at the same time, the lowest price shows everywhere. A price that's typed in by hand doesn't change; **Week** points those out.
- A sale price without dates is only used for specials, and for text that has `{salePrice}`.
- Screens get new sales and specials with **Update prices on screens** or **Deploy**. After that they change by themselves, also without the server.
- The board only shows prices. Set the same ones in the register.

### Item files

**Import a file** reads CSV, JSON or XML and shows what will change before saving anything. `samples/items.csv`, `items.json` and `items.xml` hold the same items in each format.

| Field | Notes |
| --- | --- |
| `code` | Needed. A UPC or your own code. `upc` and `id` work too. |
| `name` | Needed for a new item. |
| `price`, `sale price` | Such as `8.99`. |
| `price quantity`, `sale price quantity` | How many that price is for. With `5.00` and `3` it's 3 for 5.00. Leave it empty for one. |
| `sale start`, `sale end` | The first and last day of the sale, such as `2026-12-31` or `12/31/2026`. A time behind it is ignored, so the sale lasts through that whole last day. |
| `category`, `size`, `description` | Text. |
| Anything else | Becomes a field of your own. |

- Upper and lower case, spaces, hyphens and underscores make no difference in field names. XML names can't have spaces, so write `Spice_level`.
- Items are matched by code. A field that the file leaves out stays as it is, so a file with only `code` and `price` updates prices. A field that is there but empty is cleared.
- Items that aren't in the file are kept.
- If anything in the file is wrong, nothing is imported.
- Excel removes the zeros in front of codes when it opens a CSV file. Format that column as text before you type or paste codes.
- **Download list** saves your items as CSV in this same layout.

A script can send a file to `POST /api/item-import?save=true`. Without `save` it only reports what would change.

### Import from a folder

**From a folder**, in the **Import a file** window, imports the files that another system or a person puts in a folder, and sends the new prices to the screens. It's off until someone sets it up.

- The server looks every minute. It takes a file once that's the same as a minute ago and no program has it open, oldest first. `.csv`, `.txt`, `.json` and `.xml` files count, up to 30 MB.
- **Set up the columns** matches the names in a sample file with the fields of an item. Without it, the files must use the names above. With it, other columns are left out, column names can be anything, CSV files can come without headings, and the list of items can be anywhere inside a JSON or XML file. If a column is missing later, the file fails.
- Whether a CSV file has column names is worked out from its first line, and without them the columns are suggested by their values. `NULL` counts as empty. This is how LOC SMS exports look.
- A price for more than one is compared by the price of one. A column of numbers that repeat, such as a subdepartment, is suggested as the category.
- A sale price without dates starts a sale on the day it comes, in the store's time zone, until a file has it empty. An item that already has dates that count today keeps them. Turned off, or in a setup made with version 1.1.6, such a price is only used for specials.
- Values in a CSV file can be separated by commas, semicolons, tabs or `|`.
- The same rules apply as for **Import a file**, with two differences. Zeros in front of a code don't count if that leaves only one item it can be. And with columns set up, a sale price of 0 means no sale.
- A file waits for someone's OK if it changes a price by more than 50%, or makes one zero or empty. A first sale price is compared with the regular price. The percentage can be changed, and 0 turns it off. Someone approves exactly what they saw: if the items changed in between, they have to look again.
- A newer file with the same name replaces one that waits.
- Files move to `Done`, `Problems` or `Waiting` in that folder, with the time in their name. A file in `Problems` gets a note with the mistakes. Files that the server put in `Done` and `Problems` are deleted after 30 days.
- New prices go out like with **Update prices on screens**, so item changes that were saved and not sent yet go along. If that fails, the server tries again every minute.
- **Items** in the top row turns into a red **Prices to check** or **Import failed**. If the emails under **Alerts** are on, those people also get one about it, at most once an hour. A folder that can't be reached gives an email after a day.
- The service uses its own account, `NT SERVICE\GldsVideoBoardServer`, which must be allowed to change files there. For a folder on another computer the same goes as for [nightly backups](#backup-and-restore).
- Owners and support set it up. Everyone who can sign in may approve or refuse a file.
- The settings are in `folder-import.json` in the data folder, and not in a backup.
- A script can use `GET` and `PUT /api/folder-import`, `POST /api/folder-import/columns`, and `GET`, `POST` and `DELETE /api/folder-import/waiting/{id}`.

### Scheduling

- **A slide:** with nothing selected, turn on **Only at certain times** in the settings. Pick days, times and dates. What you leave empty is no limit.
- **A screen:** press **Deploy**, then **Schedule** under the screen's deck, and add the decks to show at certain times. The rest of the time it shows its usual deck.
- When two overlap, one with dates goes first, so a holiday wins from the ordinary week. After that the higher one in the list goes first.
- For a range past midnight, set **To** earlier than **From**. It belongs to the day it starts on.
- A schedule needs a **Deploy** like any other change. After that the screens follow it by themselves, also without the server.
- When no slide of a scheduled deck has its time, the usual deck shows.
- **Preview** plays every slide, whatever its schedule.
- **Week**, next to **Schedule**, shows what a screen will do day by day. Click a block, or pick a date and time, to see it play. **Next change** jumps ahead.
- It also warns about slides and decks that never show, and times when the screen would be empty. **Deploy** says so too.

Times are the store's own, in the time zone of the board server's computer. Set `Board:TimeZone`, such as `America/New_York`, to use another one. Players follow the server's clock.

### Signing in

A store starts with one edit key that opens everything. **People**, in the top row, gives everyone a name and password instead, with one of three roles:

| Role | What it may do |
| --- | --- |
| Prices only (`prices`) | Items, prices, specials, sold out and item files, also those that wait for an OK, and **Update prices on screens**. Not the picture of an item. |
| Editor (`editor`) | Also decks, uploads, schedules, which deck a screen plays, deploying and undoing a deploy |
| Owner (`owner`) | Everything |

- The first person is an owner. The editor offers to make that one after the edit key is entered, and nothing changes until then. After that it asks for a name and password, and browsers forget the edit key.
- The board server checks the role on every action. In `Program.cs`, `.For(Role.Editor)` says who may use one. An action without it is for owners only, and a test fails until it's in the list there.
- The edit key keeps working as an owner's way in, also when a password is lost, and for scripts.
- **Allow support** gives a code that works once. Whoever uses it can do everything except manage people, until an owner ends it or 24 hours after the code was made.
- A changed role, a new password and removing someone count right away. Someone who doesn't use the editor for 30 days signs in again.
- After 5 wrong tries for a name or from a computer, each next one takes longer, up to a minute.
- People are in `people.json` in the data folder, with their passwords, codes and sessions only as hashes (PBKDF2 for the passwords and codes). They aren't in a backup. If the file is damaged, it's kept as `people.json.damaged` and the edit key is the way in.
- A script can use `GET` and `POST /api/people`, `PUT` and `DELETE /api/people/{id}`, and `POST` and `DELETE /api/support`. `POST /api/sign-in` with `{"name": "", "password": ""}` returns a `session` for the `X-Session` header, which works in place of `X-Edit-Key`.

### Backup and restore

**Backup**, in the top row, saves the whole store as one zip file: decks, schedules, items, specials, screens, pictures, videos and fonts. Keep it on another computer or a USB stick. The edit key and the people who can sign in are not in it.

**Every night** the server also makes one by itself. This is on from the start, at 02:00, and it keeps the last 7. Change the time, the number and the folder in the same window.

- The files go to `backups` in the data folder until you choose another one. That helps against mistakes, but not when the disk breaks, so choose a USB drive or a shared folder on another computer.
- If the server is off at that time, it makes the backup once it's on again.
- If it fails, the **Backup** button turns into a red **Backup failed**. The window says why, and it tries again every hour.
- The server deletes only its own older files, which start with `video-board-nightly-` and the computer's name. Several stores can share a folder.
- The service runs with its own account, without a password. It can use drives in the computer. A shared folder must allow the server's computer (`DOMAIN\COMPUTER$`), so that works in a Windows domain. Drive letters of shared folders don't work, so enter `\\computer\folder`.

To restore, choose the file, or pick one of the nightly backups from the list. It shows what would change, and nothing happens until you pick one:

- **Replace everything** makes this server like the backup, for a new or broken computer.
- **Add what isn't here yet** brings decks, items and specials to another store. Nothing that is there changes: an item with the same code keeps its own price, and a deck that differs comes in as "Lunch (2)". Screens are left alone.

Screens that already show something keep it until the next **Deploy**. **Undo it** goes back to how things were before the last restore.

### Email when a screen goes offline

**Alerts**, in the top row, sets who gets an email when a screen goes offline. It's off until a mail account is filled in.

- A screen counts after 10 minutes without a sign of its player, from 9:00 to 17:00. Both can be changed. Outside those times nothing is sent, so screens can be turned off at night. At opening the count starts again, so a screen that stays off then gives an email.
- One email covers all screens that went off together. A screen isn't mentioned again until it has been back on for as long as the setting says. After a restart of the server, the players first get that long to come back.
- A screen that was never on isn't missed. A player that just got new slides has an extra hour, because it doesn't check in while it downloads videos.
- The server sends through the store's own mail service (SMTP), with STARTTLS or SSL/TLS. A password never goes over a connection that isn't secure, and it must be entered again when the mail server or the user name changes.
- The password is in `alerts.json` in the data folder, encrypted by Windows so that it only works on that computer. Someone who can run programs there and read that folder, such as an administrator, could still get it, so use an account just for the board. It's not in backups or the log, and the editor can't show it.
- If sending fails, the button turns into a red **Email failed**. The server tries again after 5 minutes, and then less and less often, up to every hour.
- A script can use `GET` and `PUT /api/alerts`, and `POST /api/alerts/test`.

### Animated sample

This adds a deck named "Grill menu, animated" to the editor. It doesn't change what's on your screens.

```powershell
powershell -ExecutionPolicy Bypass -File samples\add-animated.ps1
```

### License

The board server asks `https://license.gldstools.com/license` about the store's key when it starts, once a day, and every hour while something is wrong. `LicenseServer.cs` reads the answer, and `License.cs` decides what it means. Players never contact the license server.

- The answer is `{"success": true, "message": "", "data": {}}`, with the license in `data`. The message has the key in it, so it's never shown or logged.
- The limit is the value `boardly.screens.max`. If it's missing, the license counts as not valid, never as unlimited. If the `boardly` part changes, change it in `LicenseServer.cs` and in `install/server/common.ps1`, and update the stores first.
- A key counts as refused when the answer is 400, or `isActive` or the plan's `isActive` is false. Anything else that isn't a proper answer, also `success` false without a 400, counts as not reached.
- Every screen in the editor that isn't turned off counts, also without a player. Before the first confirmation only one can be added. If the limit is reached, the server asks again before it refuses another screen.
- With more screens on than the license has, no screen gets slides until someone chose which ones stay.

| What happened | How long everything works | After that |
| --- | --- | --- |
| Not reached | 14 days after the last confirmation | Editor blocked, slides with a banner |
| Refused | 7 days, but never longer than those 14 days | Editor blocked, no slides |
| No key | 14 days after this version first ran | Editor blocked, no slides |

These times are at the top of `License.cs`.

- The state is in `license.json` in the data folder. It isn't in a backup. The setup program leaves a new key in `license-key.txt`, which the server reads and deletes.
- What a screen shows instead of its slides, or on top of them, is made by the server as an ordinary release (`Notices.cs`). Players of every version follow it. A player that can't reach the board server keeps playing what it has.
- A removed screen stops showing slides. The server remembers those in `removed-screens.json`. A screen that it never knew keeps playing, so a new server doesn't make the TVs go blank.
- While the editor is blocked, the API answers 402, except for signing in and the license itself.
- A script can use `GET` and `PUT /api/license` with `{"key": ""}`, `POST /api/license/check`, and `PUT /api/screens/{id}/off` with `{"off": true}`. `PUT /api/screens` with `{"deli": "off", "patio": "remove", "front": "on"}` makes the choice for all screens at once.
- In a Debug build, `Board:LicenseUrl` and `Board:LicenseKey` choose another license server and a key. The tests use this with a stand-in. A Release build ignores both.

### "Waiting for content"

A player shows this until its own screen has been given a deck and deployed. In the editor, press **Deploy**, add the screen if it isn't listed, choose its deck and deploy. The ScreenId shown there must match the player's `ScreenId`.

A script can do the same through the API:

1. **A deck**, the slides: `PUT /api/decks/{deck}`
2. **A screen** that uses that deck. Its id must match the player's `ScreenId`: `PUT /api/screens/{screen}`
3. **A deploy:** `POST /api/deploy`

To give another screen a deck you already saved:

```powershell
$board = "http://localhost:5200/api"
$key = @{ "X-Edit-Key" = "demo" }
Invoke-RestMethod "$board/screens/patio" -Method Put -Headers $key -ContentType "application/json" -Body '{"name":"Patio","deckId":"deli"}'
Invoke-RestMethod "$board/deploy" -Method Post -Headers $key -ContentType "application/json" -Body '{"screens":["patio"]}'
```

`samples/front-menu.json` also uses an image and a video. Upload yours with `POST /api/media` and put the returned ids in place of `IMAGE_ID` and `VIDEO_ID`.

## Slide format

- `x`, `y`, `w` and `h` are percentages of the screen, so a slide adapts to any resolution.
- `fontSize`, `padding` and `radius` are percentages of the screen's shorter side.
- A `text` element holds either `text`, or `runs` when one line mixes colors or sizes, such as an item and its price.
- A piece in `runs` with `newLine` starts a new line. `spread` in the style puts the last piece of each line at the right edge.
- `glow` and `outline` make neon-style headings. `backgroundGradient` blends two colors behind a slide.
- `textShadow` in the style has a `color`, and a `distance` and `blur` in percent of the letter size. Its `angle` is clockwise from straight up. `gradient` (`from`, `to`, `angle`) blends two colors across the letters, and `inset` presses them in, that many percent of the letter size deep. Hollow letters (`outline`) ignore those last two.
- `boxShadow` in the style of a `section` has the same fields, but its `distance` and `blur` are percentages of the screen's shorter side, from 0 to 20.
- `letterDelayMs` in `animation.enter` of a `text` or `shape` brings the letters in one by one, that long after each other. `letterOrder`, `right-to-left`, starts with the last letter.
- `animation.enter` plays once and `animation.loop` repeats. A piece in `runs` can have its own `loop`.
- Oswald is built in, and uploaded fonts are sent to the screens. Any other font must be installed on the screen's computer.
- `itemId` links a `text` element to an item, or makes an `image` show the item's picture. `itemsFrom` fills a `table` with a category, instead of `rows`. A deploy sends the items along, and the players fill in the values. That way sales and specials change on time by themselves.
- `when` on a slide limits when it shows: `days` (`mon` to `sun`), `from`, `to` (`18:30`), `startDate` and `endDate` (`2026-12-31`). A screen's `schedule` is a list of `deckId` and `when`.
- Element types: `text`, `image`, `video`, `table`, `qr`, `section`, `shape`.
- `shape` is one of `square`, `circle`, `triangle`, `diamond`, `polygon`, `star`, `burst`, `heart`, `tag`, `arrow`, `bubble`, `ribbon`. `points` and `depth` adjust it. `borderColor`, `borderWidth` and `rotate` go in its style.
- `picture` in the style of a `text` element, `left`, puts a picture beside it: the linked item's, or the element's own `mediaId`. `pictureSize` is a percentage of the screen's shorter side.
- `special` on a `text`, `shape` or `image` element shows the special of the moment, and `specialKind` limits it to one kind. `needsSpecial` skips a slide without one. `sale` in the style, `only`, leaves out the regular price.
- `deal` in the style, `each`, shows the price of one for an item with a price like 3 for 5.00. An item has that as `deal` and `saleDeal`, each with a `quantity` and a `price`. Its `price` is then the price of one, rounded up to the cent, and the server works it out if you leave it out.
- `list` in the style of a `text` element, `bullet` or `number`, makes every line an entry.
- Transitions: `none`, `fade`, `slide-left`, `slide-up`, `zoom`.

## Versions

The server, the players and their setup programs share one version number. It's set in one place, `<Version>` in `Directory.Build.props`. Change it before you build the packages for a release:

| Change | When | What stores see |
| --- | --- | --- |
| `1.0.0` to `1.0.1` | A small fix | Players and servers with different last numbers work together, so nothing |
| `1.0.0` to `1.1.0` | Something new that the players need too | The **Deploy** window says which players to update |
| `1.0.0` to `2.0.0` | A big change | The same |

- **Deploy** in the editor shows the version of the server and of each player that is on.
- A script can ask the server at `/api/version`. A player tells its version in the `X-Player-Version` header each time it checks in.
- The setup programs, Windows' list of apps and the start of the log show it too.

## Settings

Set these in `appsettings.json` or on the command line.

- **`Board:EditKey`**: opens everything, and is the only way in until there are [people](#signing-in). If it's empty, the server makes one and saves it as `edit-key.txt` in its data folder.
- **`Board:TimeZone`**: the store's time zone, such as `America/New_York`. If it's empty, that of the server's computer.
- **`Board:MaxUploadMegabytes`**: the largest picture or video that can be uploaded. 500, if left out.
- **`Board:ImportSeconds`**: how often the server looks in the folder for item files. 60, if left out.
- **`DataDirectory`** (both programs): defaults to `C:\ProgramData\GLDS\VideoBoard` on Windows.
- **`Player:ServerUrl`** and **`Player:ScreenId`**: which server to follow, and which screen this is.

The server uses plain HTTP and listens on the whole store network. Passwords and the edit key aren't encrypted on the way, so keep the board off guest Wi-Fi.


V1.0.1 - Added heading features animate letter, shadow, inset, gradient
v1.0.2 - Add shadow option for the box element
v1.1.0 - Add a sold out switch for items. Players need this version to show "Sold out".
v1.1.1 - Add starter templates for new decks. Only the server changes.
v1.1.2 - Add templates for upright screens. A deck remembers the shape of its screens. Only the server changes.
v1.1.3 - Undo a deploy and bring back deleted decks. Only the server changes.
v1.1.4 - Send an email when a screen goes offline. Only the server changes.
v1.1.5 - Give everyone their own sign-in, with a role, and let support in with a code. Only the server changes.
v1.1.6 - Import price files from a folder, from any system, and check prices that look wrong first. Only the server changes.
v1.1.7 - Read exports from LOC SMS: without column names, with NULL, with prices for more than one, and with sale prices without dates. Only the server changes.
v1.2.0 - Show prices such as 3 for $5, or the price of one, and give names to categories that are only a number. Players need this version to show 3 for $5.
v1.2.1 - Read sale dates with a time, such as 2026-08-20 00:00:00.000 from LOC SMS. Only the server changes.
v1.2.2 - Add the license: a key during setup, a limit on the number of screens, and turning screens off. A removed screen stops showing slides. Only the server changes.

## Tests

```
dotnet test
node tests/e2e/two-screens.mjs
node tests/e2e/editor.mjs
node tests/e2e/items.mjs
node tests/e2e/shapes.mjs
node tests/e2e/schedule.mjs
node tests/e2e/specials.mjs
node tests/e2e/week.mjs
node tests/e2e/backup.mjs
node tests/e2e/pictures.mjs
node tests/e2e/lettering.mjs
node tests/e2e/sold-out.mjs
node tests/e2e/templates.mjs
node tests/e2e/earlier.mjs
node tests/e2e/people.mjs
node tests/e2e/folder-import.mjs
node tests/e2e/deals.mjs
node tests/e2e/license.mjs
node tests/e2e/alerts.mjs
```

The last seventeen need a Debug build, Node, Playwright, ffmpeg and Chrome, and the last one also openssl. Set `CHROME` if Chrome isn't at `/usr/bin/google-chrome`.

GitHub runs all of these on every pull request to `master`, on Linux and the first one also on Windows. After a merge it updates this table:

<!-- coverage -->

| C# code | Lines tested | Branches tested |
| --- | --- | --- |
| `VideoBoard.Core` | 91% | 80% |
| `VideoBoard.Player` | 44% | 43% |
| `VideoBoard.Server` | 96% | 85% |
| **All** | 92% | 83% |

<!-- /coverage -->

It counts what `dotnet test` runs of the C# code. The browser tests, which cover the editor and the slides, aren't counted.
