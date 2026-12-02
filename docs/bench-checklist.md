# Final bench session checklist

About 50–65 minutes. What you need:
- the node, on firmware v1.3.2;
- 2–3 Solyx 14 sensors;
- a laptop with Chrome or Edge;
- an Android phone, if you have one;
- the latest build: `node build.js`, then open `code/sdi12-node-setup.html`, or run `node code/serve.js`.

Before you start, open the **Console** (side panel on the guided page). It shows everything sent and received.

**When something doesn't match "Expect":**
1. Note the step number.
2. Press **Copy** in the Advanced console, or select the guided console text.
3. Paste the log to Claude.
4. Before pasting, replace your PIN and the node's DevEUI (for example with `A840410000000000`).

Tick each box as you go.

---

## A. Guided setup, start to finish (about 15 min)

Start with the sensors on the wire at numbers 1–2, or 1–3, as they are now.

1. [ ] Reload the page. Choose **Set up a node**. Press the node's button for 1–3 s, then **Connect** and pick the node.
   Expect: it connects and reads the firmware. If it fails once just after the button press, it should try again by itself (up to 3 times) before showing an error.
2. [ ] **Checking the node** runs by itself.
   Expect:
   - your sensors listed with their serials;
   - a line saying how many of the 15 setting slots the node already uses;
   - no error, even if the node sends its own reading during the check (the console then shows radio lines such as `txDone`).
3. [ ] **Keep these sensors**, then **That's all my sensors**.
4. [ ] Review: leave the interval and warm-up as they are, then **Continue**.
5. [ ] **Send this setup to the node**.
   Expect: "all settings match" (read back), with no `AT_BUSY_ERROR` failure. If the node was busy, the console shows the command being sent again.
6. [ ] Test reading: wait for the prompt, then press the node's button once (1–3 s).
   Expect:
   - the link drops (normal);
   - a countdown of about 15 s;
   - the app reconnects by itself, without the Bluetooth list;
   - "The test reading looks right: N bytes", with N = 3 + 8 per sensor (19 for 2 sensors, 27 for 3);
   - values that look sensible.
   
   Note how long it took from the press to the result: ______ s.
7. [ ] If the automatic reconnect failed: did the banner's **Reconnect** work? ______  Did the check carry on by itself? ______
8. [ ] Paperwork: save the **Printable sheet**, **Spreadsheet (CSV)**, **Setup file** and **Decoder for The Things Stack**.
   Expect: four files named after the node name, none containing the PIN.
9. [ ] In The Things Stack Live data (by hand): the test reading arrived on FPort 2, SF7, with N bytes. ______

## B. Banners and reconnecting (about 5 min)

10. [ ] On Paperwork, press **Set up another node**.
    Expect: no red "connection lost" banner, and back on the Connect step.
11. [ ] Cancel the Bluetooth list once.
    Expect: no banner left behind.
12. [ ] Connect again. Leave the app idle on the Add sensors step for 2 minutes.
    Expect: the link stays up (the keep-alive `AT+VER=?` shows in the console about every 20 s).
13. [ ] With the app connected, press the node's button (outside the Test step).
    Expect: the banner appears. Press **Reconnect**: the banner goes away and nothing is printed twice in the console.

## C. Check a node that's already set up (about 5 min)

14. [ ] Reload. In the **Saved setup file** box on the start page, choose the setup file from step 8. Then choose **Check a node that's already set up**.
    Expect:
    - the check finds the same sensors with no differences listed;
    - Review shows the node's own interval and warm-up;
    - **Send** only checks (verify), with everything matching.
15. [ ] Unplug one sensor, then press **Check again**, or Back and redo the check.
    Expect: the differences box says that sensor is in the saved setup but not on the wire. Plug it back in.

## D. Sensor number 7 and "one at a time" (M!) (about 15 min, Advanced tab)

16. [ ] Advanced tab: **Scan bus** (addresses 0-9), then **Add to table**.
17. [ ] On the sensor at 2, set **Move to 7**, then **Set**.
    Expect: the sensor answers at 7 and its row now says 7.
18. [ ] On the sensor now at 7, set its read mode to **M!**. Then **Push + verify**.
    Expect: "Read back: all 51 match". The AT command list has a slot `7M!` after the `D0!` slots of the others.
19. [ ] Press the node's button. Then in the console, choose **Command ▾ → Last records** and **Send**, or type `AT+PLDTA=10,0`.
    Expect: a new record of the same length as in A6, with sensor 7's values in the last group (not all zero). Paste it if unsure.
20. [ ] Move the sensor back from 7 to 2, set it back to **C!**, and **Push + verify** again.

## E. Layout and devices (about 10 min)

21. [ ] Advanced tab on your laptop at its normal window size. Check that:
    - the panels fit without the page scrolling;
    - **Push + verify** is always visible at the bottom of the Config panel;
    - a full serial is readable in each sensor row;
    - the connection status text is readable, or its tooltip is when you hover.
22. [ ] Switch the laptop to dark mode and look at both tabs. Anything hard to read? ______
23. [ ] Android phone, Chrome, if available: open the page, **Practise without hardware**, and go through to Paperwork.
    Then, if possible, connect to the real node from the phone (steps 1–2 only).

## F. Node facts from the manual (about 5 min; added 2026-12-02)

24. [ ] In the Advanced console, send each of these and note the replies:
    `AT+PNACKMD=?` → ______   `AT+SYNCMOD=?` → ______
    (The manual says stored records need both set to 1. The Test step reads stored records.)
25. [ ] Battery: send `AT+PLDTA=10,0`. In the newest record, read the first two hex bytes as one number in mV (for example `0e 2e` = 0x0E2E = 3630 mV): ______ mV.
    (Supply range is 2.5–3.6 V. A low value could explain the restart seen on 2026-12-02.)
26. [ ] With The Things Stack **Live data** open, run one **Scan bus** (addresses 1-3).
    Expect: no FPort 100 messages appear (the manual says debug commands uplink on FPort 100; the bench suggests they don't when sent over Bluetooth). ______

---

## Still not testable with our hardware
- Negative values (`DATACONV` two's complement). This needs a sensor reading below 0, for example a temperature probe in ice water.
- Readings over 55 bytes (7 or more Solyx sensors).
- A non-Solyx sensor through Learn.

## Results (run 2026-12-02, 16:02–16:58, from the console log)
- Time from button press to result (A6): 19–21 s (press to stored record 8–12 s).
- A1–A6: passed twice. Reconnect after the press worked without the list each time.
- A8: printable sheet, CSV and decoder exports logged; the setup file was saved (loaded again later).
- B: Set up another node and a cancelled list left no extra connection attempts; a 12-minute idle link stayed up with keep-alives every ~22 s; a button press outside the Test step was followed by Reconnect with no doubled lines.
- C: Check a node with the saved file found the same sensors; with sensor 3 unplugged it no longer answered, and came back when plugged in.
- D: 2→7, M!, Push + verify all 51 match, 19-byte record with sensor 7's values last; moved back, same config ID as the guided push.
- F24: `PNACKMD=0`, `SYNCMOD=1,0`, and records are still stored.
- F25: battery 3600–3624 mV.
- F26: no uplink counted during a full scan (Live data not checked in the log).
- One unexplained drop 2 s into a C! test at 16:20:41 (see fixtures).
- Not visible in the log (answer by hand): A9, banners in B10/B11/B13, the differences box text in C15, E21–E23.
