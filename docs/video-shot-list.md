**Replaced by `docs/video-script.md` (full narration) and `docs/recording-checklist.md` (2026-12-02).** Kept for reference. Note: the practice node finishes each step in seconds, so the cuts below for waits are not needed.

# Demo video shot list

Target: about 8–10 minutes. Part 1 is the guided flow for field techs (about 6 min). Part 2 is the Advanced tab for lab staff (about 3 min). Part 3 is an optional real-node clip (about 1 min).

## Before recording
- Use a fresh build (`node build.js`), served with `node code/serve.js`, or the GitHub Pages address once Pages is on. Show the address people will really use.
- Chrome window at 1920×1080 if you can, or at least 1440 wide. The Advanced tab looks best there.
- Use light mode, close other tabs, and hide bookmarks (Ctrl+Shift+B).
- Practice mode shows no real node ID and its PIN is `123456`, so nothing needs blurring in parts 1–2.
- Use a made-up node name such as `Demo-01` and node ID `A840410000000000`. Never type a real DevEUI or PIN on screen.
- Do one full practice run off camera first. The practice node waits like a real one, so you'll know where to cut.

Cuts: the "Checking the node" step takes about 1–2 minutes and Find sensor about 25 s. Record straight through, then cut or speed up those waits in editing.

---

## Part 1: Guided setup (field tech view)

| # | Screen | Do | Say (suggested) |
|---|---|---|---|
| 1 | Start page | Hover over the four choices. | "This tool sets up a Dragino SDI-12 node and its sensors over Bluetooth, with no AT commands. You can set up a new node, check one that's already out there, or practise without any hardware, which is what we'll do here." |
| 2 | Start page | Point at the **Saved setup file** box. | "If you've set up a node like this before, you can load its setup file here and the app compares it with what's on the wire." |
| 3 | Start → **Practise without hardware** | Click it. | — |
| 4 | Connect | Type PIN `123456`, then **Connect**. | "With a real node, press its button for one to three seconds, pick it from the Bluetooth list by its ID, and type the PIN from its label. The app checks the firmware for you." |
| 5 | Checking the node | Let it run (**cut**). | "It reads the node's settings and asks each sensor number who's there. This takes a minute or two." |
| 6 | Check result | Show the list of found sensors and the slots line. Press **Keep these sensors**. | "It found three soil sensors and one type it doesn't know yet, and tells you whether the node already has a setup stored. Sending ours replaces it." |
| 7 | Add sensors | Show the wiring card. Press **Find sensor** (**cut** the wait). | "New sensors always come at number 0, so you wire them one at a time. Find sensor gives it the next free number." |
| 8 | Add sensors | Click **Name its values** for the unknown sensor. Type `VWC_raw`, `temperature_C`, `EC`, then **Save this sensor type**. | "For a sensor type the app doesn't know, it takes one reading and you just name each number. Those names become the keys in ThingsBoard." |
| 9 | Add sensors | **That's all my sensors**. | — |
| 10 | Review | Show the plain summary and the data-size bar. Type the node name `Demo-01`. Open **Show technical details** briefly. | "Review shows how often it reads, how long the sensors warm up, and how big each reading is. The technical details are here if you want them, but you don't need them." |
| 11 | Send | **Send this setup to the node**. | "It clears the old setup, writes the new one, and reads every setting back to check it." |
| 12 | Test reading | **Press the practice node's button**. | "Now we make the node take a real reading. On a real node you press its button. The Bluetooth link drops for a moment, and the app reconnects by itself." |
| 13 | Test result | Show "The test reading looks right" and the decoded values table. | "It checks the reading is the right size and decodes it, so you can see the values make sense before you leave the site." |
| 14 | Paperwork | Click **Printable sheet**, open the downloaded file, and show it briefly (the "Installed" tick column and the decoder appendix). | "Finally, the paperwork: a printable sheet for the field folder, a spreadsheet, the setup file for next time, and the decoder to paste into The Things Stack." |
| 15 | Paperwork | Open the **Console** side panel for a few seconds. | "Everything the app sends and receives is in the console, if you or the lab need to look into a problem." |

## Part 2: Advanced tab (lab staff view)

| # | Screen | Do | Say (suggested) |
|---|---|---|---|
| 16 | Advanced tab | Click **Advanced**. Pause on the three panels. | "Everything the guided steps do, and more, is on one page here: sensors, config and console. It shares the same connection and sensor list as the guided steps." |
| 17 | Sensors panel | Point at a sensor row: read mode (C!/M!), **Move to** + **Set**. Run **Scan bus** with addresses `1-3` (**cut**), then **Add to table**. | "You can scan the bus, re-address any sensor, and choose whether each sensor is read together with the others or one at a time." |
| 18 | Sensors panel | Open **Sensor models**, click a model to show the editor. | "Learned and hand-made sensor models can be edited here and travel with every setup file." |
| 19 | Config panel | Scroll the AT command list. Point at "payload … B, slots …/15". Point at the pinned **Read + diff / Push + verify / Verify** at the bottom. | "These are the exact AT commands it will send, with the payload size and the 15 command slots. Read + diff compares with what's on the node, and Push + verify sends and reads everything back." |
| 20 | Config panel | Press **Read + diff** and show the table (**cut**). | — |
| 21 | Console panel | Choose **Command ▾ → Version**, then **Send**. Type `AT+TDC=?` in the box, then **Send**. | "And for anything else there's a full console with common commands and your own saved ones." |

## Part 3 (optional): Real node, about 1 minute

Before recording, blur or crop: the connection pill in the header, the Node ID field, the Bluetooth chooser (it lists DevEUIs), and the console.

| # | Do | Say |
|---|---|---|
| 22 | On camera, press the node's button for 1–3 s, then Connect and choose the node. | "Here's the same thing with a real node." |
| 23 | On the Test reading step, press the node's button. Show the countdown and the result. | "Press the button once and the app does the rest." |

## Closing line
"The tool works offline once it's loaded, runs in Chrome or Edge on a laptop or Android phone, and everything you saw is covered by automated tests."
