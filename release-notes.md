# 0.29.0

## Launch and installation
- Refresh stays still when you hover over it.
- When Launch Game downloads Fallout 4 Script Extender, Overseer installs it and enables it in the profile. Click Launch Game again when you're ready to play. Automatic downloads still require Nexus access.
- Plugin archives start with Docs and .modgroups unchecked. You can select them, and reinstalling respects your saved choices. For the Unofficial Fallout 4 Patch, the ESP and both BA2 files stay selected.

## Virtual file system and performance
- The VFS keeps .root out of Data and cancels launch if a mapping fails. The latest VFS log identifies the failed mapping.
- Existing game files stay in place, even when they match a mod file. Temporary loader and root files are cleaned up if launch preparation fails.
- New F4SE installations keep scripts in Data and loader binaries separate. Launch follows the enabled profile and uses the highest-priority enabled extender.
- Plugin details and dependency sorting use the winning enabled mod. Refresh skips reading disabled plugin headers, and older games resolve file timestamps without repeatedly searching every mod.

# 0.28.0

## Assistant and sorting
- Freebuff and Codex can check the active game and tool folders with tool_status. Use prepare_tool to create a game-specific utility folder. Install and launch utilities separately.
- Use sort for the desktop masterlist rules with verification and undo. Keep using fix for a dependency-only sort.
- Repeated sorts reuse the masterlist for 15 minutes. Sorting does less repeated work and conflict scans allocate fewer arrays.

## Windows setup
- Choosing another folder keeps the previous copy. Shortcuts and Windows registration follow the latest installation. Install in the same folder to upgrade in place.
- Setup respects the saved location and no longer forces the D drive.

# 0.27.5

## Title Bar
- Refresh moved beside the theme button and is now an icon button that matches the title bar.
- Right click on Refresh does nothing, like the theme button.

## Skyrim
- Skyrim with Community Shaders now starts in borderless windowed mode, so the game no longer shows a black screen.
- The app backs up SkyrimPrefs.ini before it changes the display mode.

# 0.27.4

## Downloads
- Archives for installed mods show Installed when the archive name has extra words, like SE, 2k, AIO, PDB support or JSON fix.
- A main archive and its fix can both link to the same mod.
- Right-click an archive and press Mark Installed to link it to an installed mod or a tool folder.
- Tool archives linked to a folder under tools show Installed and stay linked.
- Hide in the right-click menu still hides one archive or a whole group.

## Mods
- Separators no longer count in the Installed Mods total.

# 0.27.3

## Downloads
- A mod installed by the AI now marks its archive as Installed in Downloads.
- The Downloads and Mods tabs refresh at once after the AI changes a profile or installs a mod.
- Archives for mods that are already on disk show Installed after the update.

# 0.27.2

## Assistant
- Settings > AI & MCP is named Assistant now. The tab has a new chat icon.
- Enable MCP Server starts in Read Only and runs a local server at http://127.0.0.1:27451/mcp. The status shows Running or 1 Client Connected in green.
- The status shows a green check on Freebuff or Codex when that client is connected.
- Connect Freebuff adds Overseer to ~/.agents/mcp.json. Connect Codex adds it to ~/.codex/config.toml. A backup is saved next to the file. Restart the client after connecting.
- Disconnect removes the Overseer entry. Old entries are replaced when you press Connect.
- Read Only, Automatic Changes and Automatic Changes + File Priority stay in the Assistant tab. The Active Profile check is still there.
- The server listens on 127.0.0.1 only and refuses browser requests.

# 0.27.1

## Settings
- Open Settings > AI & MCP to check your profile, set access and copy Codex or JSON configuration.
- MCP is off by default. Existing users must apply access and restart their client. Close Overseer and the game before automatic changes.

# 0.27.0

## Local AI mod management
- Connect an MCP client to resources/mcp/server.mjs with Node 24.22 or newer. See resources/mcp/README.md for setup.
- Inspect the active profile, plugin requirements and file conflicts. Trusted mode can install prepared local folders, enable mods, repair load order and undo profile changes.
- Close Overseer and the game before automated writes. No AI connection is enabled by default.

# 0.26.3

## Themes
- Reset Custom puts the Custom Light and Custom Dark colours back to the picked game theme.
- The button is named Reset Custom now. Before, it was Reset Custom Theme.

# 0.26.2

## Themes
- A colour pick in Custom Light or Custom Dark changes only that colour.
- Reset To Default puts the game theme back and keeps your Custom colours.
- Reset Custom Theme is right of Reset To Default and shows only with Custom. It puts the Custom colours back to Vault-Tec.

## Game Switcher
- New Game sits at the top of the game menu and in the Game list, above your games.

# 0.26.1

## Downloads
- The Hidden Files toggle sits left of the sort box and its label says Hidden Files.

## Settings
- The Game Folder bar sits in the Game card. The separate Game Folder card is gone.
- Get Key opens the Nexus Mods API page at the bottom, on the Personal API Key section.

## Game Folders
- A game copy outside Steam in the install folder is found in a Stock Game or Game Root folder.
- A game folder inside the install folder must be named Stock Game or Game Root. Any other name is refused, so the game switch keeps its own folders apart.
- The setup window shows a short note about the Stock Game or Game Root name when it cannot find the game folder.
- The Settings Game card shows the same Stock Game or Game Root note when the game has no folder.

## First Time Setup
- The Game Folder section shows at once. The first game found is picked for you.

# 0.26.0

## Icons And Installer
- The app icon is a black Overseer mark on a white tile.
- The installer is white with black text and black art.
- The Nexus Mods button in the sidebar uses the Nexus Mods logo with its black border.

## Settings
- The Custom colour list scrolls inside the window at any height, so the colour pickers no longer leave the manager.

## Game Switcher
- A left click on the Overseer mark lists the games you have and marks the active game with a tick.
- The list has New Game at the end. It opens setup and adds another game.
- A right click on the mark or on the Light and Dark switch does nothing and never changes the theme.
- Changing games keeps the theme. The theme is picked only in First Time Setup.
- The Game list on the Settings page lists your games and New Game.

## Game Folders
- Each game has its own folder in the install folder, named after the game. Mods, downloads, profiles, overwrite, logs and backups live inside it.
- Fallout 4 keeps its data in Fallout 4. Skyrim Special Edition keeps its data in Skyrim Special Edition.
- Existing mods, downloads, profiles and data move into the active game folder on the first start after the update.

## Downloads
- The Downloads bottom bar is gone. The Hidden toggle sits beside the sort box and its tooltip shows the hidden file count.
- Dropping archives on the Downloads page adds them to Downloads only. Nothing installs.
- Dropping archives on the Mods page installs them as before. Other pages do not take archive drops.
- Archives with a Nexus Mods file name show a Nexus badge on the row and Open On Nexus in the right click menu.

# 0.25.0

## Overseer
- The mod manager is called Overseer. The window title, the start window, the installer, the shortcut and the update files use the new name.
- The title bar keeps only the logo at the left.
- The start window shows the Overseer name and the tagline Complete Control Over Your Game.
- The start window follows the picked theme in Light or Dark mode, including Custom colours.

## First Time Setup
- The first start opens a clean setup window in the style of the start window.
- Pick one of seven games: Fallout 4, Fallout 3, Fallout: New Vegas, Skyrim Special Edition, Oblivion, Oblivion Remastered or Starfield.
- Overseer finds the game folder, the game files and the Data folder for the picked game. Change Folder sets another folder.
- The window repaints in the theme of the picked game as soon as the game is picked.
- Open Overseer starts the app. The installer starts Overseer when it finishes. The update archive opens Overseer from its own exe.

## Games
- The Settings page has a Game list. A new game finds its folder and picks its theme.
- Script Extender loaders start the game when the loader is in the game folder or in a mod. Fallout 4 still downloads F4SE when it is missing.
- The Nexus Mods tab, the mod links, the update check, the Sort button and the conflict check use the picked game.

## Themes
- Vault-Tec has Vault-Tec blue and yellow Light mode and Pip-Boy green Dark mode. The logo follows both.
- Nordic has frosted silver Light mode and charcoal steel Dark mode with icy blue accents, thin metallic borders and geometric dividers.
- Imperial has royal parchment Light mode and charcoal-brown Dark mode, with crimson navigation and table headers, antique gold actions and ornamental dividers.
- Constellation has warm paper Light mode and deep slate Dark mode. Red marks errors and conflicts, orange marks updates and download progress, gold marks primary actions and blue marks selections and table headers. The title bar has a four-colour stripe.
- Constellation logo layers are gold on top, orange in the middle and blue at the bottom.
- Custom starts from the Vault-Tec palette.
- The Overseer theme is gone. An old Overseer pick moves to the theme of the chosen game.
- Vault-Tec follows Fallout 4, Fallout 3 and Fallout: New Vegas. Nordic follows Skyrim Special Edition and Anniversary Edition. Imperial follows Oblivion and Oblivion Remastered. Constellation follows Starfield.

## Lists
- The Theme list has a new arrow with room at the right edge, so it no longer touches the border.
- The Game list uses the same arrow. The Downloads sort list keeps its plain look.

## Update
- The update check reads the Overseer release page. The release files are Overseer Setup and Overseer zip files.
# 0.24.0

## Mods
- A mod lower in the list wins a shared file now, because it loads last. Before, the top mod won.
- The + and - marks, the row colours, the Conflicts window and the Mod Conflicts window follow the same order as plugins.
- Launch Game mounts the mods in that order too, so the bottom mod wins in the game. Files in a mod .root folder follow the same order.

## Appearance
- The Appearance tab has a Theme list with five presets: Overseer, Vault-Tec, Nordic, Imperial and Constellation. Each preset has a Light and a Dark palette.
- Pick Custom in the Theme list to set the seven colours of the Light palette and the Dark palette yourself.
- The first pick of Custom starts from the preset on the screen.
- The title bar, the rail, the panes, the dialogs and the buttons take the colours of the picked theme.
- The old Accents, Surface and Bars picks are gone. The Theme list replaces them.
- Reset To Default sets the Overseer preset, the Normal scale and the Normal rows.

## Logo
- The title bar shows the new logo at the left in the accent colour. The old wordmark and tagline are gone from the bar.
- The start window shows the logo, the Vault-Tec Manager name, the Prepared For The Future tagline and a loading bar that fills as the app loads.

## Keep
- A good version, a warning and an old version keep their own colour in every theme.

# 0.23.0

## Mods
- Double click a mod row to open the Mod Conflicts window.
- Winning Files shows each file this mod supplies over another mod, and names the mods it beats.
- Losing Files shows each file another mod replaces, and names the winner.
- No Conflicts shows the files only this mod supplies.
- Overwrite shows in the window when it holds files. A file in a fomod folder is installer data, so it does not count as a conflict.
- A mod that is off shows This Mod Is Off. and lists all its files under No Conflicts.

# 0.22.1

## Mods
- A mod that wins a file against the picked mod is green again in the dark theme, as it is in the light theme. Before, it took the accent colour.
- Hover on mods, plugins and downloads uses the light surface tone now, as the game files do. Before, it used one fixed paper colour that looked wrong on other themes.

## Settings
- The General tab has a gear icon now, so it no longer shares the sun with the theme switch.
- The FOMOD card is called FOMOD.
- The switch is called Remember Installation Choices.
- A remembered FOMOD option shows its accent edge and fill with no Kept label.

## Pages
- Downloads and Settings slide up into place from below. Before, they slid down from above and covered the strip under the title bar for a moment.

# 0.22.0

## Launch
- The game counts as running until Fallout 4 itself closes, not when the Script Extender loader exits. Before, the app said the game had stopped while Fallout 4 kept going.
- The Script Extender files leave the game folder when Fallout 4 closes. Before, the runtime DLL could stay behind.

## Downloads
- Nexus Mods downloads run at the same time, so a second file starts while the first one is still going.
- The Downloads page shows each active file with its own progress bar, size, speed and time left.
- A failed download stays on the page with its message. Press Dismiss to remove it.
- A file lands in the Downloads list only when it is complete.

## Settings
- FOMOD Options is a new card in General. It has the Tick Kept Options switch, which is off by default.
- An option you picked last time shows a Kept chip and an accent edge in both themes.
- With Tick Kept Options on, those options come back ticked. With it off, they are only marked, so you tick them yourself.

# 0.21.10

## Settings
- The Light picks line up in columns now. Each column is one colour: Amber, Vault Blue, Rad Green, Crimson, Violet, Steel and Bone.
- Each Light surface takes a clearer tint of its colour, so the seven surfaces look different from one another.
- The Steel bar is a deep teal now, so it matches the Steel accent and the Steel surface.

# 0.21.9

## Settings
- The Light accent row now ends with one pale pick, Bone. The Ink pick is gone.
- The Dark accent row now ends with one near black pick, Coal. The Chalk pick is gone.
- The Light bar row now ends with one pale pick, Bone. The Ink bar is gone.
- The Dark bar row now ends with one near black pick, Void. The Chalk bar is gone.

# 0.21.8

## Settings
- The accent row ends with a pale pick and a dark one in each theme. Light has Bone and Ink. Dark has Chalk and Coal.
- The bar row ends the same way. Light has Bone and Ink. Dark has Chalk and Void.
- A pale bar takes dark words, so the pane names and the rail icons stay readable.

# 0.21.7

## Settings
- The surface picks follow the bar colours now, so every theme reads as one set.
- Light has seven surfaces: Sand, Vault Blue, Amber, Rad Green, Crimson, Violet and Steel.
- Dark has seven surfaces: Pip Green, Amber, Cyan, Magenta, Orange, Red and Black.
- An older surface pick moves to the nearest new one.

## Colour
- A primary button keeps a bright top and a glow on every accent, so Install, Launch Game and Save stand out on the green theme too.
- A greyed primary button loses the glow.

# 0.21.6

## Title Bar
- The top bar no longer shows Mods, Downloads or Settings. The pinned programs sit next to the Vault-Tec name.

## Settings
- Light has six surfaces now: Sand, Cream, White, Ash, Slate and Moss.
- Dark has six surfaces now: Green, Black, Charcoal, Navy, Wine and Umber.
- The first surface of each theme is the default one, so a new install looks the same as before.
- A surface shows the tone that it paints, so the row of picks matches the window after a pick.

# 0.21.5

## Colour
- The bar colour now tints the panels, the cards, the dialogs, the fields and the lines. One bar pick repaints the whole window.
- The Mods and Plugins numbers take the accent, so they change with the theme in both Light and Dark.
- The line between the two Mods panes takes the surface tone. Before, the dark theme had no line colour, so the line kept an old colour.
- The Refresh button takes the surface tone and the theme text, like Sort and Install Archive.
- A tick box in the Light theme takes the accent when it is ticked. Before, it stayed one fixed yellow.
- A list button keeps its own colour on hover. Uninstall stays red, so no theme border shows on it.

## Windows
- The Update window follows the theme: the note headings, the note bullets and the progress bar take the accent.
- The Install window follows the theme: the rows, the folder buttons, the Where It Goes pick and the file count.
- A file row shows no + box when it holds no folders.

## Settings
- The Install window has no Mod Name label. The name box says what it holds.
- The Install window has no "This Archive Has Install Options" line. The window shows the options in place of it.

# 0.21.4

## Settings
- The Game Folder card has no "Fallout 4 Folder" label. The box says what it holds.
- A field name is a muted grey now, not green.

## Colour
- A search box, a sort box and a name box take the surface tone. The Search Mods, Search Plugins and Search Downloads text is grey now.
- Sort, Install Archive, Conflicts, Refresh, Browse, Get Key and Reset To Default take the surface tone and the theme text.
- An empty tick box takes the surface tone. A ticked box takes the accent.
- The version box is one flat colour: green for the newest, red when Nexus has a newer one, grey when the check is off. Before, the fill and the border were a pale copy of the text, so a red box was hard to read.
- The small pills on a row take the surface tone.

# 0.21.3

## Colour
- The dark theme uses neutral text now. Before, the text kept a green tint from the Pip-Boy theme, so a red or a blue theme still looked green.
- The info colour follows the accent in both themes.
- The borders follow the surface tone. The line between the two Mods panes and the lines between the archive rows no longer stay green.
- Every hover, picked row and soft fill takes the accent. Before, these stayed Pip Green in the dark theme.
- The Hidden Files switch takes the accent when it is on.
- The version number in the rail is neutral. An old one is still red.

## Keep
- A good version, a warning and an old version keep their own colour, because that colour carries a meaning.

# 0.21.2

## Settings
- Each theme has one set of six colours. The bar colour uses the same six as the accents: Amber, Vault Blue, Rad Green, Crimson, Violet and Steel for Light, and Pip Green, Amber, Cyan, Magenta, Orange and Red for Dark.
- A bar dot shows the exact colour that the pick paints. Before, the dot and the bar did not match.
- The first Dark bar is Pip Green, so it reads as green. No two Dark bars look the same now.

## Colour
- The category badges take the accent colour. Before, they stayed blue in Light and green in Dark.
- A right click menu takes the accent on its top edge and on a hover. The profile menu does the same, and the picked profile takes the accent.
- A bar colour paints the title bar, the sidebar, the pane heads and the card heads as one piece.
- A mark that carries a meaning keeps its own colour: a warning, a good version, an old version, a green mod row and a red one.

## Mods
- Refresh now says Refreshed.

# 0.21.1

## Mods
- A clear line divides Installed Mods and Plugins. It runs behind the actions bar as well.

## Settings
- Row Scale is the new name for Rows. The archive rows follow it too.
- The bar colour sits inside Light and Dark now, with its own choices for each theme.

## Update
- The update text shows the version number without brackets.

## Download
- The release carries the setup file on its own: Vault-Tec-Manager-0.21.1-Setup.exe.

# 0.21.0

## Mods
- The Mods page fills the window like Downloads: no band on any side, and the rows run edge to edge.
- The Plugins pane has the name Plugins.

## Settings
- Rows sits under UI Scale, then Light, Dark and the new Bars colour.
- The Nexus card has API Key as its title, with no small label above the box.
- Bars sets the colour of the sidebar, the title bar and the pane heads: Vault Blue, Steel, Teal, Forest, Plum or Rust.
- A picked colour stays on the picked items on every surface. Before, a cream or white surface hid the text.
- Connect and the other main buttons keep the accent colour on the black and charcoal surfaces.

## Name
- The app is now Vault-Tec Manager: the setup, the app file, the shortcuts and the Start Menu name all use the new name.
- The install folder keeps its old path, so your mods and profiles stay where they are.
- Files and links from the old name go on the first update.

# 0.20.2

## Update
- The app asks GitHub for the update file on every check, so a new release shows up at once. Before, GitHub could hand back the older file for a few minutes.

# 0.20.1

## Settings
- The page fills the window, with no gap on any side.
- The theme cards say Light and Dark.
- Each theme has an Accents row and a Surface row: three surface tones for light and three for dark.
- Rows sets the height of the mod and plugin rows: Compact, Normal or Roomy.
- Reset To Default also puts the surfaces and the row size back.

## Downloads
- The list runs edge to edge, with no empty band on the left or the right.
- The head shows the count only, with no word.
- The Sort box has no arrow.

# 0.20.0

## Settings
- The page is one surface now: tabs down the left side, sections on the right. The empty background is gone.
- The Settings title is gone from the tab list.
- Light Theme Accents and Dark Theme Accents: six colours for each theme.
- A Reset To Default button puts the scale and both accents back.

## Downloads
- The head says Archives, so it no longer repeats the page name.
- The list fills the window.
- A Sort menu orders the list by Name, Version, Size or Date Downloaded.

## Install Window
- The app keeps the folder layout of an archive, so the next install of the same archive opens with the same folders and moves.
- A FOMOD option you picked last time comes back ticked, with a light fill.

## Elsewhere
- Open On Nexus is the new name of the mod and archive menu item.
- The version number turns red again for an update in the dark theme, and the update chip takes the theme accent.

# 0.19.1

## Settings
- The page has a tab list on the left: General and Appearance.
- Game Folder and Nexus Mods sit in their own cards, so the page no longer looks empty.
- Get Key opens your own browser, where your Nexus Mods login is. Before, it opened a window inside the app.

## Appearance
- UI Scale: Small, Normal, Large or Huge. The window keeps the pick.
- Each theme has its own accent colour. Light and Dark each have six colours.
- The accent changes the selected tab, the buttons, the counts and the highlights.

# 0.19.0

## Dark Mode
- New Pip-Boy theme: black and dark grey with neon green accents.
- A moon button sits left of Profile. Click it for the dark theme. The symbol turns into a sun, and a click brings the light theme back.
- The app keeps your pick after a restart.

## Install Window
- The drop box is gone. Drag a row onto the line above or below a row to lift it out of its folder.
- A double click opens or closes a folder.
- The Tick What The Mod Keeps line is gone.

## Title Bar
- A left click on the title bar closes the Create Shortcut menu.

# 0.18.1

## Install Window
- The Data and Root drop buttons are gone. Each top row keeps its Data or Root menu.
- Drop a row on Drop Here To Move Out to lift it out of its folder. Before, a row inside F4SE could not leave it.

# 0.18.0

## Install Window
- A `+` on a folder opens it, so you can see the files inside.
- Drag a row into a folder. Drop it on Data or Root to lift it to the top.
- New Folder makes a folder you can drop files into. Remove takes it out again.
- Each top row has a Data or Root menu, in place of the folder list.
- Install All opens this window for each archive, install options included.

## Detection
- An archive that holds only F4SE or Meshes keeps that name, so its row is green.
- An empty folder such as Textures shows up, and the install makes it.

## Game Root
- A file for the game folder goes beside Fallout4.exe for a run, and leaves when the game stops.
- A copy with other bytes is yours, so it stays.

# 0.17.0

## Install Window
- Install opens a window before the files go in. The name is filled in, and you can change it.
- Tick or untick each file and folder the archive holds.
- A green edge means the game reads that folder. A red edge means it does not, and Install still works.
- Move a row to the mod root or into a folder of the archive. New Folder makes one for you.
- An archive with install options shows them in the same window.
- Install All keeps every file, so it does not stop for a window.

# 0.16.11

## Script Extender
- A loader or dll that an older version left in the game folder now goes with the launch. The folder is clean when the game stops.
- A copy with other bytes is yours, so it stays.

# 0.16.10

## Script Extender
- Install or Reinstall of a Script Extender archive now keeps the loader, its dlls, the plugins and the scripts. Before, only the scripts folder arrived, and the launch had to fix it.

# 0.16.9

## Script Extender
- The game folder gets the loader and its dlls only while the game runs. They leave again when the game stops.
- The mod holds the only real copy, the way a mod manager should.

# 0.16.8

## Script Extender
- The Script Extender mod now holds every file: the loader, its dlls, the F4SE plugins and the scripts. Before, the app showed the scripts only.
- To repair an old install, remove the Script Extender mod and the copied f4se files from the game folder, then press Launch Game.

## Title Bar
- The shade at the top of the bar is gone.
- A right click on Minimize, Maximize or Close now does nothing.

# 0.16.7

## Title Bar
- The top edge of the bar has a shade of its own, so the window edge reads as one piece.
- A right click on Profile or Launch Game no longer opens the bar menu.
- The menu no longer flickers when it opens near the top edge.

# 0.16.6

## Title Bar
- A right click on the title bar opens the Vault Manager menu, not the Windows window menu.

## Mods
- Reinstall keeps the mod in its place in the list, and keeps it on or off as it was.
- An install leaves the fomod folder out. That folder is for the installer, and the game never reads it.

# 0.16.5

## Title Bar
- Right click the title bar and pick Create Shortcut. Then choose a program, such as BodySlide.
- The bar shows the icon only. Hover to see the name. Right click an icon to open or remove it.

## Conflicts
- Files inside a fomod folder are installer data. They no longer count as conflicts.

# 0.16.4

## Sort
- Sort now says only how many plugins it sorted.

## Mods
- Double click a separator to open or close it.

## Downloads
- Hide Installed, Hide Uninstalled and Hide Downloaded hide one group at a time.
- Hide All hides only the archives that are in the folder now. A later download always shows.
- No note appears when every archive is hidden.

## Fixes
- The separator colour box no longer darkens the screen.
- A dragged row stays whole, so you see the full card.

# 0.16.3

- Sort used the latest masterlist.
- The update window said you had the latest version.
- Hide All hid only the archives that were in the folder then.
- The separator colour box stopped darkening the screen.
- A dragged row stayed whole.

# 0.16.2

- Sort gets a fresh masterlist on every run, and uses the saved copy when offline.
- Sort puts mod master files (.esm, .esl) above mod plugin files (.esp). Game files stay on top.
- Right click a plugin to enable or disable it.
- Right click a separator to delete it.
- The update window shows the patch notes after the download.
