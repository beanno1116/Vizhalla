# GLDS Video Board

Menu, sale and announcement slides for store screens. One board server runs in the store. Each screen has a small player that keeps its own copy of the slides, so it keeps playing when the network or the server is down.

| Folder | What it is |
| --- | --- |
| `src/VideoBoard.Server` | Board server and the editor. Stores decks, media and screens, and publishes numbered releases. |
| `src/VideoBoard.Player` | Runs beside each screen. Downloads releases and serves them to a full-screen browser on `localhost`. |
| `src/VideoBoard.Core` | The slide format and its checks. |
| `src/web` | Draws slides. The editor and the players share it, so what you see while editing is what the screen shows. |
| `samples` | Example decks. |
| `tests` | Automated tests, and browser tests of the editor and of two screens. |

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
- Click an item to select it, Shift+click for several, or drag across empty space. Drag to move, and drag a handle to resize.
- Items snap to each other and to the slide's edges and center. Hold Alt to turn that off. Hold Shift while dragging a corner to keep the shape.
- Double-click text to edit it. **Add a price or second color** splits a line into pieces with their own color and size.
- Drop pictures and videos from your computer onto the slide.
- Under **Animation**, choose how an item appears and what it keeps doing. With several items selected, **One after another** brings them in from top to bottom. Each piece of a line has its own choice too, so just the price can pulse.
- **Add your own font** uploads a WOFF, WOFF2, TTF or OTF file. Screens download the fonts their slides use. Check that the font's license allows this.
- To delete an upload, open the image, video or font window. A file that a deck or screen still uses can't be deleted.
- **Deploy** is also where you add screens and choose which deck each one plays.

| Keys | What they do |
| --- | --- |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+D | Duplicate. The copy goes right below, which suits menu lists. |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut, paste, also between slides |
| Arrow keys | Nudge. Add Shift for bigger steps. |
| Delete | Remove |

### Items and prices

Press **Items** to keep a list of what the store sells: code, name, category, price, sale price, size and description.

- **From item list** puts an item on the slide. **Link to an item** does the same for a line you already have.
- **Add a field** in the item window adds a field of your own, such as Calories. Every item then has it, and `{calories}` shows it on a slide.
- In linked text, `{name}`, `{price}`, `{salePrice}`, `{size}` and `{description}` stand for the item's values. Type around them as you like, such as `2 for ${price}`.
- A table can show a whole category. Choose it under **Rows**. Items you add to that category later appear by themselves.
- Screens keep their prices until you press **Update prices on screens** in the item list. That only changes item values. Slides you're still editing aren't published. **Deploy** sends the current prices too.
- An item that a slide or screen is linked to can't be deleted.

### Item files

**Import a file** reads CSV, JSON or XML and shows what will change before saving anything. `samples/items.csv`, `items.json` and `items.xml` hold the same items in each format.

| Field | Notes |
| --- | --- |
| `code` | Needed. A UPC or your own code. `upc` and `id` work too. |
| `name` | Needed for a new item. |
| `price`, `sale price` | Such as `8.99`. |
| `category`, `size`, `description` | Text. |
| Anything else | Becomes a field of your own. |

- Upper and lower case, spaces, hyphens and underscores make no difference in field names. XML names can't have spaces, so write `Spice_level`.
- Items are matched by code. A field that the file leaves out stays as it is, so a file with only `code` and `price` updates prices. A field that is there but empty is cleared.
- Items that aren't in the file are kept.
- If anything in the file is wrong, nothing is imported.
- Excel removes the zeros in front of codes when it opens a CSV file. Format that column as text before you type or paste codes.
- **Download list** saves your items as CSV in this same layout.

A script can send a file to `POST /api/item-import?save=true`. Without `save` it only reports what would change.

### Animated sample

This adds a deck named "Grill menu, animated" to the editor. It doesn't change what's on your screens.

```powershell
powershell -ExecutionPolicy Bypass -File samples\add-animated.ps1
```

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
- `glow` and `outline` make neon-style headings. `backgroundGradient` blends two colors behind a slide.
- `animation.enter` plays once and `animation.loop` repeats. A piece in `runs` can have its own `loop`.
- Oswald is built in, and uploaded fonts are sent to the screens. Any other font must be installed on the screen's computer.
- `itemId` links a `text` element to an item. `itemsFrom` fills a `table` with a category, instead of `rows`. The server replaces both with plain text when it deploys, so players never see them.
- Element types: `text`, `image`, `video`, `table`, `qr`, `section`.
- Transitions: `none`, `fade`, `slide-left`, `slide-up`, `zoom`.

## Settings

Set these in `appsettings.json` or on the command line.

- **`Board:EditKey`**: needed to change anything. If it's empty, the server makes one and saves it as `edit-key.txt` in its data folder.
- **`DataDirectory`** (both programs): defaults to `C:\ProgramData\GLDS\VideoBoard` on Windows.
- **`Player:ServerUrl`** and **`Player:ScreenId`**: which server to follow, and which screen this is.

The server uses plain HTTP and listens on the whole store network. The edit key isn't encrypted on the way, so keep the board off guest Wi-Fi.

## Tests

```
dotnet test
node tests/e2e/two-screens.mjs
node tests/e2e/editor.mjs
node tests/e2e/items.mjs
```

The last three need a Debug build, Node, Playwright, ffmpeg and Chrome. Set `CHROME` if Chrome isn't at `/usr/bin/google-chrome`.
