# Demo video script

About 9½ minutes, for every audience: field techs and students, lab staff, and other labs. Your voice, recorded after the screen (see `docs/recording-checklist.md`).

This script replaces `docs/video-shot-list.md`. The wording on screen was checked against an automated run of the practice flow (2026-12-02; redone 2026-12-04 after built-in sensor types were removed, and 2026-12-07 for the new buttons: Copy the decoder, the Export menu, the sensor model buttons and automatic setup from a file).

**Good to know before you read it:**
- **The practice node is fast.** Each step finishes in a second or two, so there's nothing to cut. Pause on each screen for as long as its narration takes. In practice mode the app's time hints say "on a real node" ("On a real node this takes about 1–2 minutes", "on a real node about 25 s"), matching the narration.
- **Timings** are a guide for the narration length (about 140 words a minute). The screen should stay on each shot at least that long.
- Words in **bold** are buttons or labels to click or point at.

---

## Opening (about 30 s)

**1. Start page.** Hold still, then slowly move the mouse over the four choices.
> This is the SDI-12 Node Setup tool from the ECU Water Resources Center. It sets up a Dragino SDI-12 node and the soil and water sensors wired to it, over Bluetooth, from a web browser.
> Doing this by hand means typing dozens of AT commands and checking every one. This tool does that for you, in plain steps, and checks the result.
> It runs in Chrome or Edge, on a laptop or an Android phone, and keeps working without internet once you've opened it.

## Part 1: Guided setup (about 5½ min)

**2. Start page.** Point at the **Saved setup file** box.
> You can start from a setup file you saved earlier. The app then compares that file with what's actually on the node.
> Today we'll use **Practise without hardware**: a pretend node with pretend sensors. It's safe to try anything here, so it's good for training.

**3.** Click **Practise without hardware**. The Connect step shows.
> With a real node, you press its button for one to three seconds, pick it from the Bluetooth list by its ID, and type the PIN from its label. The app checks the firmware for you.
> The practice node's PIN is already filled in.

**4.** Click **Connect**. "Checking the node" runs and finishes by itself.
> First the app reads what's on the node: its current settings, and which sensors are connected and at which numbers. On a real node this takes a minute or two. The practice node is quicker.

**5. Check result.** Point at the four sensors, then at the line "The node already has a setup (6 of 15 setting slots in use)".
> It found four sensors, with their make, model and serial number. This is a fresh start: the app comes with no sensor types built in, so it works with whatever sensors your lab uses. We'll tell it about these in a moment.
> It also tells us this node already has an old setup stored. When we send ours, the old one is cleared first, so nothing left over can spoil the readings.

**6.** Click **Keep these sensors**. The Add sensors step shows. Point at the note "Sensors 1, 2 and 3 (METER SLYX14) are a type this app doesn't know yet."
> Sensors one, two and three are the same type: METER Solyx 14 soil sensors. We only need to describe that type once.

**7.** Click **Name its values** on that note. Replace `value1`, `value2` and `value3` in the three boxes with `dielectric_permittivity`, `temperature_C` and `bulk_EC_uS_cm`, then click **Save this sensor type**. Point at "added sensors 1, 2 and 3".
> The app took a reading and shows each number the sensor sends. You just give each number a short name. These names become the data keys in ThingsBoard, so use the same names on every node.
> Under each name it asks whether that reading could ever go above a certain number. For these soil sensors the limits are far above anything they read, so we leave the boxes empty. If yours could, tick it, and the app makes room for it.
> All three sensors are added. The app remembers this type from now on, and saves it inside the setup file, so other people get it too.

**8.** Point at the wiring card, then click **Find sensor**. Point at "Found METER SLYX14 … It is now sensor 4."
> Now we can add new sensors. Every new SDI-12 sensor comes from the factory as number zero, so they have to be connected one at a time. The wiring card shows where each wire goes: power to plus twelve volts out, ground to the G-N-D next to it, and data to S-D-I twelve data.
> Find sensor looks for the new sensor at number zero and gives it the next free number. It's a Solyx, a type the app now knows, so it's added straight away as sensor four. With a real sensor this takes about twenty-five seconds.

**8b.** Click **Name its values** on the note for sensor 5 (METER TER12). Replace the three names with `VWC_raw`, `temperature_C` and `EC`, then click **Save this sensor type**.
> Sensor five is another type, so we name its values the same way.

**9.** Click **That's all my sensors**. The Review step shows.
> Review shows the whole setup in plain words.

**10. Review.** Point at the interval and warm-up, then the sensor list ("read together" / "read one at a time"), then the **Data size** bar.
> How often the node takes a reading, and how long the sensors get power to warm up first.
> Then each sensor, and whether it's read together with the others or one at a time. The app picks that for you.
> The bar shows how big each reading is, so you can see it fits in one radio message.

**11.** Type `Demo-01` in **Node name**. Briefly open **Show technical details**, then close it. Click **Continue**.
> The node name is used to name the paperwork. If you want the technical details, the exact AT commands are here, but you don't need them.

**12. Send step.** Point at "15 settings will change and 7 old settings will be cleared."
> Before sending, the app shows what will change.

**13.** Click **Send to node**. Wait for "All 51 settings saved and checked."
> It clears the old setup, writes the new one, then reads all fifty-one settings back to check every one.

**14.** Click **Continue to the test reading**.
> The last check is a real test reading. On a real node you press its button now. The node takes a reading and stores it, and the app reads that stored reading back.
> Pressing the button also drops the Bluetooth link for a moment. The app waits, reconnects by itself, and carries on. With a real node the whole check takes about twenty seconds.

**15.** Click **Press the practice node's button**. Point at "The test reading looks right: 33 bytes", then scroll slowly through the values table.
> The app checks that the reading is the right size, thirty-three bytes here, and decodes it, so you can see the values make sense before you leave the site. If anything's wrong, for example a sensor that sent nothing, it tells you in plain words what happened and what to do.

**16.** Click **Continue**. The Paperwork step shows.
> Finally, the paperwork, all named after the node.

**17.** Click **Printable sheet**, open the downloaded file, and scroll slowly: the sensor list with its **Installed** tick column, then the decoder appendix at the end. Point at **Copy decoder** next to the appendix heading. Close it.
> A printable sheet for the field folder, with a tick column for each sensor as it's installed, and the full decoder at the back. On screen there's a Copy button for the decoder; it doesn't print.

**18. Paperwork.** Point at the other four buttons. Click **Setup file** (it's used again in shot 29), then click **Copy the decoder** and point at "Copied. Paste it into this device's Uplink formatter…".
> A spreadsheet with one row per sensor. The setup file, to set up or check the next node the same way. And the decoder for The Things Stack, so the readings arrive in ThingsBoard with the right names: download it to keep, or just copy it and paste it into the device's uplink formatter.
> No PINs or keys go into any of these files.

**19.** Open the **Console** panel on the right for a few seconds, then close it.
> And everything the app sends and receives is in the console, if you or the lab ever need to look into a problem.

## Part 2: Advanced tab (about 2¾ min)

**20.** Click **Advanced** in the header. Hold on the three panels.
> For lab staff, the Advanced tab has every tool on one page: sensors on the left, the setup in the middle, and the console on the right. It shares the same connection, sensors and settings as the guided steps.

**21. Sensors panel.** Point at one sensor row: the **C!/M!** box, then **Move to** and **Set**. Then point at **Add sensor without scanning** under the list.
> You can move any sensor to another number, or back to zero, and choose for each sensor whether it's read together with the others or one at a time. You can also add a sensor without scanning, for example to prepare a setup file at your desk.

**22.** Type `1-3` in **addresses** and click **Scan bus**. When the results show, point at the C! / M! only column, then click **Add to table**.
> Scan bus asks each number who's there and tests how each sensor can be read. Results are shown first and only added when you say so.

**23.** At the bottom of the Sensors panel, open **Sensor models**, click **Edit** on a model to show its editor, then close it. Point at **Add sensor model**, **Import sensor models** and **Save sensor models** under the list.
> The sensor types you've named are listed here. You can edit or delete them, or add one by hand. They travel with every setup file, and you can save them all to one file and import that file on another computer, so a whole lab shares the same sensor types.

**24. Config panel.** Point at the headings (**Settings**, **Node**, **Result**, **Files and paperwork**). Scroll the AT command list slowly. Point at "payload 33/242 B, slots 9/15". Click **Export ▾** to show its list, then press Escape. Point at **Read + diff / Push + verify / Verify** at the bottom.
> The config panel goes top to bottom: settings, the node's details, the result, and the files and paperwork. These are the exact AT commands the app sends, with the data size and the fifteen command slots the node has. Load setup file opens a saved setup, and Export has the same files as the paperwork step. Read plus diff compares the commands with what's on the node. Push plus verify sends them and reads everything back.

**25.** Click **Read + diff**. Point at "Node matches the config" and "51 match".
> Here the node matches what we sent from the guided steps. Any difference, including old leftover settings, would be listed row by row.

**26. Console panel.** Choose **Command ▾ → Version** and click **Send**. Then type `AT+TDC=?` in the box and click **Send**.
> And for anything else there's a full console, with the common commands in a list, your own saved ones, and a box for any AT command.

## Part 3 (optional): The real node (about 1 min)

Film the node with your phone, or record the screen with a real node. Keep the node's label, the Bluetooth list and the Node ID out of shot (see the checklist).

**27.** Press the node's button for 1–3 s, then **Connect** and pick the node.
> Here's the same thing with a real node and real sensors. Press the button, pick the node, type the PIN.

**28.** On the Test reading step, press the node's button once. Show the countdown, the reconnect and the result.
> On the test reading step, press the button once. The link drops, the app reconnects by itself, and about twenty seconds later the reading is checked.

## Closing (about 40 s)

**29.** Click **Guided setup**, then **Set up another node**. On the start page, click **Choose a file…** and pick `Demo-01-…json` saved in shot 18. Point at the new choice **Set up a node from this file, automatically**.
> Once one node is set up, the next ones are quicker. Choose the setup file you saved, and the app offers to do the rest by itself: you connect, it checks the sensors match, sends the setup and checks the test reading, and only stops if something needs you. It works with a real node, so we won't start it here.
> That's the whole job: connect, check, add sensors, send, test and print, with no AT commands. It works offline once loaded, runs in Chrome or Edge on a laptop or Android phone, and everything you saw is covered by automated tests.
> You can open it at the address on screen. Thanks for watching.

Show `https://0xe16.github.io/sdi-12-automation/` as a caption for the last 5 seconds.
