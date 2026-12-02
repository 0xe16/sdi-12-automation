# Observed node behavior (Dragino SDI-12-LB, US915, firmware 1.3.x, over BLE/UART console)

Raw console transcripts from the bench, for building the AT client parser and the node simulator.
`>` is what we sent, `<` is what the node printed. Times are local; the gaps show real latency. No PINs or keys appear here.

## Settings queries (fast, ~0.15-0.2 s, no echo of the command)
```
[12:57:29.612] > AT+COMMAND1=?
[12:57:29.780] < 1C!,0,2,0     
[12:57:29.780] < OK
[12:57:52.365] > AT+COMMAND7=?
[12:57:52.519] < NULL,0,0,0     
[12:57:52.520] < OK
[12:58:06.789] > AT+DATACONV4=?
[12:58:06.955] < 1,2+2,2+3,2+4,2     
[12:58:06.956] < OK
[13:10:24.704] > AT+DATACUT1=?
[13:10:24.851] < 32,2,1~32     
[13:10:24.852] < OK
[12:58:25.315] > AT+12VT=?
[12:58:25.445] < 5000
[12:58:25.445] < OK
[12:58:34.135] > AT+ALLDATAMOD=?
[12:58:34.191] < 0
[12:58:34.192] < OK
[13:00:29.710] > AT+TDC=?
[13:00:29.841] < 1200000
[13:00:29.841] < OK
```
Notes: values come with trailing spaces on COMMAND/DATACONV/DATACUT replies. An empty slot prints `NULL,0,0,0` for COMMAND.

## Setting DR before ADR=0 (warning line, then OK)
```
[13:29:06.569] > AT+DR=3
[13:29:06.569] < Attention:Take effect after AT+ADR=0
[13:29:06.569] < OK
```

## Sensor commands via AT+CFGDEV (slow: 6-9 s; command is echoed; reply follows `RETURN DATA:`)
Identify (sensor at address 1):
```
[13:16:48.351] > AT+CFGDEV=1I!,0
[13:16:48.508] < AT+CFGDEV=1I!,0
[13:16:48.509] < RETURN DATA:
[13:16:55.107] < 114METER   SLYX14100SX14000000530
[13:16:55.109] < OK
```
Concurrent start, then D0 as a separate command (D0 comes back empty because the sensor loses its result between CFGDEV commands):
```
[13:28:57.310] > AT+CFGDEV=1C!,3
[13:28:57.484] < AT+CFGDEV=1C!,3
[13:28:57.485] < RETURN DATA:
[13:29:06.003] < 100104            (address 1, ttt 001 s, 4 values)
[13:29:06.007] < OK
[13:29:14.500] > AT+CFGDEV=1D0!,0
[13:29:14.689] < AT+CFGDEV=1D0!,0
[13:29:14.690] < RETURN DATA:
[13:29:21.011] < 1                 (address only, no data)
[13:29:21.015] < OK
```
Single-command form (start, wait 3 s, then D0 in one command) works:
```
[13:30:07.699] < AT+CFGDEV=1C!,3,1
[13:30:07.700] < RETURN DATA:
[13:30:17.088] < 100104
[13:30:17.208] < 1+1.19+20.5+16
[13:30:17.253] < OK
```
Measure + fetch in one command (returns three values even though the start reply says four for C!):
```
> AT+CFGDEV=1M!,2,1      ->  1+1.19+20.5+16
```

## Stored-payload dump (AT+PLDTA=n,0 prints the last n storage SLOTS; a 27-byte record uses 3 slots)
```
[12:56:19.445] > AT+PLDTA=10,0
[12:56:19.839] < Stop Tx events when read sensor data
[12:56:19.840] < 0001 
[12:56:19.840] < 0002-0004 2026/11/16 17:50:35 27 0e 2e 01 00 00 00 ... (27 bytes, decimal length 27 before the hex)
[12:56:20.018] < 0005-0007 2026/11/16 17:51:21 27 0e 2e 01 ...
[12:56:20.019] < Start Tx events
[12:56:20.019] < OK
```
Notes: a window that starts mid-record prints a bare slot number (`0001 `) with no data. Long records may wrap over several lines (the 51-byte record printed its tail on a second line starting with the remaining hex bytes). The printed time is the node clock in UTC. The first number after the timestamp is the payload length in decimal.

## Behavior reported by the user, no transcript saved
- The node answers `Incorrect password` to an AT command when the PIN is needed; resend the PIN, then retry the command.
- Settings (ADR, DR, commands) survive a reset.
- AT+CMDEAR=m,n clears COMMAND, DATACUT and DATACONV for slots m..n.
- A command that dumps the full config exists (confirm which).

## Later bench sessions (2026-11-17/18, US915 v1.3.2, over Web Bluetooth)

PIN flow (a command before the PIN is refused; the PIN line gets no OK):
```
> AT+VER=?
< Incorrect Password
> (PIN)
< Correct Password
> AT+VER=?
< US915 v1.3.2
< OK
```
Unsolicited lines the node prints at any time (show them, but don't treat them as replies). A blank line also comes before most OKs:
```
< ***** UpLinkCounter= 12 *****
< TX on freq 904.700 MHz at DR 3
< txDone
< RX on freq 923.300 MHz at DR 8
< rxTimeout
```
Empty slots: `AT+COMMANDx=?` -> `NULL,0,0,0`, `AT+DATACONVx=?` -> `0,0`, `AT+DATACUTx=?` -> `0,0,0`. Lowercase or numeric slot names (`AT+COMMANDf`, `AT+COMMAND15`) -> `AT_ERROR`. Typo command -> `AT_PARAM_ERROR`.

No sensor at an address (~6 s, then OK with no data):
```
> AT+CFGDEV=7I!,0
< AT+CFGDEV=7I!,0
< RETURN DATA:
< OK
```
Concurrent test in one command (start, wait 3 s, read D0):
```
> AT+CFGDEV=1C!,3,1
< AT+CFGDEV=1C!,3,1
< RETURN DATA:
< 100104
< 1+1.22+18.9+16
< OK
```
Sequential test (note the bare "1" service request line):
```
> AT+CFGDEV=1M!,3,1
< RETURN DATA:
< 10014
< 1
< 1+1.22+18.8+16
< OK
```
Address change (the sensor answers with its new address):
```
> AT+CFGDEV=1A4!,0
< AT+CFGDEV=1A4!,0
< RETURN DATA:
< 4
< OK
> AT+CFGDEV=4I!,0
< 414METER   SLYX14100SX14000000530
< OK
```
Address query with three sensors on the wire returned only `3` (unreliable).

Stored records:
```
> AT+PLDTA=10,0
< Stop Tx events when read sensor data
< 0001
< 0002-0004 2026/11/17 21:31:45 27 0e 2e 01 00 7b 00 bd 00 10 00 00 00 6c 00 be 00 00 00 00 00 6f 00 be 00 00 00 00
< Start Tx events
< OK
```
(Long records can wrap onto a second line in the BLE output. Timestamps are UTC.)

Push of a 3-sensor concurrent config: 16 commands, each answered with a blank line and OK; `AT+DR=3` also prints `Attention:Take effect after AT+ADR=0`. Read-back of all 51 settings took about 4 s.

## Bench sessions 2026-12-01 (US915 v1.3.2, Web Bluetooth, the guided page and Advanced)

DevEUI replaced with the fake `A840410000000000`. Times are local.

PIN sent to a node that is already unlocked: `AT_ERROR` (not "Correct Password"); the next command works without a PIN:
```
17:00:46 > (PIN)
17:00:46 < Correct Password
...
17:01:46 > (PIN)
17:01:46 < (blank line)
17:01:46 < AT_ERROR
17:01:50 > AT+VER=?
17:01:50 < US915 v1.3.2
17:01:50 < OK
```
The same happened right after reconnecting (16:40:04, with radio lines around it, and 16:48:52).

Idle limit about 45 s: with only the keep-alive running every 45 s the link lived from 17:00:46 to 17:06:16, three 45 s gaps
survived and the fourth (17:05:31 -> 17:06:16) got no answer; closed at 17:06:46. A 47 s idle gap on another session dropped.

Pressing the node's button while connected drops the link at once (busy or not):
```
17:29:12 > AT+VER=?
17:29:12 < US915 v1.3.2
17:29:12 < OK
-- button press --
17:29:17 i Bluetooth connection closed.
```

When the node's Bluetooth is off, Chrome reports `Connection Error: Connection attempt failed.` or, right as it switches off,
`GATT Server is disconnected. Cannot retrieve services.`

A write the node never acknowledged (link half-dead) made the app's retry fail with `GATT operation already in progress.`
(16:49:06); the link closed 20 s later.

Unexplained: a drop 2 s into `AT+CFGDEV=3C!,3,1` (16:40:41) and one 11 s after connecting (16:48:05); possibly button presses.

### Test reading on the bench (2026-12-01, evening; 2 Solyx at addresses 2 and 3, 19-byte payload)
```
> AT+PLDTA=10,0
< Stop Tx events when read sensor data
< 0001-0002 2026/12/1 22:27:51 19 0e 1c 01 00 64 00 c2 00 00 00 00 00 6d 00 c1 00 00 00 00 
< 0003-0004 2026/12/1 22:29:28 19 0e 1c 01 00 65 00 c2 00 00 00 00 00 6d 00 c1 00 00 00 00 
< 0005-0006 2026/12/1 22:35:42 19 0
< e 22 01 00 66 00 c2 00 00 00 00 00 6d 00 c1 00 00 00 00 
...
< Start Tx events
< OK
(button pressed, link drops; reconnected 3 s later)
> (PIN)                      no answer within 4 s
> AT+VER=?
< ***** UpLinkCounter= 23 *****
< TX on freq 904.300 MHz at DR 3
< AT_ERROR                   probably the late answer to the PIN (node was already unlocked)
< txDone
> AT+PLDTA=10,0
< AT_BUSY_ERROR
< RX on freq 924.500 MHz at DR 13 / rxTimeout / RX on freq 923.300 MHz at DR 8 / rxTimeout   (about 6 s later)
```
Findings:
- The date has no leading zeros (`2026/12/1`); the old parser required two digits, so from 1 December no record was recognised.
- The dump breaks about every 256 characters wherever that falls, even inside a hex byte (`19 0` / `e 22 ...`). Record lines end with a space.
- After the press the node reads its sensors and sends for about 15 s (uplink at +9 s, RX windows end at +15 s). Meanwhile the PIN gets no answer and commands get `AT_BUSY_ERROR` (which has no OK, so it used to look like a timeout).
- The new record (time stamp +11 s after the press) was in the next dump at +56 s.

### Bench session 2026-12-01 evening (second run; 2 Solyx at 2 and 3)
- **A reply ~10 s late during the node's own uplink:** `AT+DATAUP=?` sent at 18:53:14, then `***** UpLinkCounter= 29 *****`, `TX on freq ...`, and the reply `0` / `OK` only at 18:53:24, which the 10 s timeout had just given up on. Radio lines now restart the wait.
- **The PIN seems to last about 5 minutes from unlocking, whatever the traffic:** `Correct Password` at 19:13:45; the PIN answered `AT_ERROR` (still unlocked) at 19:15:21, 19:17:08 and 19:18:24; then `AT+VER=?` got `Incorrect Password` at 19:18:46 (5 min 1 s after the unlock), with keep-alives every ~22 s in between. Locked again at 19:13:45 after a ~9 min gap. The automatic resend handled it.
- **Button press to stored record: 13 s, three times** (press 19:04:10 → record 00:04:23 UTC; 19:16:49 → 00:17:02; 19:18:07 → 00:18:20). Reconnecting 15 s after the press found the record at once each time.
- **Connecting 2 s after a button press failed** ("Bluetooth device chosen", then "Bluetooth connection closed" and "GATT Server is disconnected"); reconnecting a few seconds later worked. Connect now retries up to 3 times, 3 s apart.
- **Every line twice** after Reconnect was pressed while already connected (on a banner left from an earlier drop): an older Bluetooth session was still listening. Fixed: one listener at a time, Reconnect does nothing when connected, and a new connection clears the banner.
- Another unexplained drop: a keep-alive `AT+VER=?` at 19:01:07 was never acknowledged (link dropped 6 s later).

### Bench session 2026-12-02 (US915 v1.3.2, Web Bluetooth, Advanced tab; Solyx 530 at 2, 367 at 3; DevEUI masked as A840410000000000)
- **A connected link stayed up 9.5 min with no traffic** (15:33:15 → 15:42:49), and 63 s at 15:31, with the keep-alive accidentally off (it stayed off after practice mode had been chosen; fixed). This contradicts the earlier "drops after ~45 s idle"; the manual's "no activity connection on BLE in 60 seconds" more likely means nobody connected within 60 s.
- **PIN expiry confirmed:** unlocked 15:27:27; a reconnect at 15:29:48 got `AT_ERROR` to the PIN (still unlocked); `Incorrect Password` at 15:32:33 (5 min 6 s after the unlock, across a reconnect). The automatic resend and retry worked mid re-address (`AT+CFGDEV=3A9!,0`).
- **Quick-mode re-address works on the real node:** 2→8, 3→9, 8→2, 9→3, each confirmed by the sensor's one-character reply (`8`, `9`, `2`, `3`) about 6 s later.
- **Garbled identify reply:** quick scan, `AT+CFGDEV=2I!,0` returned `24METER   SLYX14100SX14000000530` (the `1` of the SDI-12 version lost). The scan dropped it silently as "not there"; now flagged as garbled.
- **Node stopped answering, then restarted:**
  ```
  15:44:58 > AT+CFGDEV=1I!,0
  15:45:08 < ***** UpLinkCounter= 80 *****
  15:45:08 < TX on freq 904.300 MHz at DR 3
  15:45:08 < AT+CFGDEV=1I!,0
  15:45:08 < RETURN DATA:
  15:45:14 < (blank line)
  15:45:14 < OK
  15:45:14 > AT+CFGDEV=2I!,0          (no reply in 10 s)
  15:45:24 > AT+CFGDEV=3I!,0          (no reply in 10 s)
  15:45:34 i 0 answered (); 0 usable.
  15:45:40 < Dragino OTA bootloader US915 v1.3
  15:45:43 i Bluetooth connection closed.
  ```
  Sensors were on 2 and 3; the scan counted the two timeouts as empty addresses (fixed: reported as "no answer in time"). Cause of the restart not known (battery under load, or a long button press?).
- An earlier drop at 15:28:15, about 2 s into `AT+CFGDEV=3C!,3,1`: `GATT operation failed for unknown reason`, then the link closed (no console line). Possibly the same kind of restart.
- **CFGDEV over BLE does not seem to uplink each reply:** `UpLinkCounter` went 79 (15:29:50) → 80 (15:45:08) across ~40 `AT+CFGDEV` commands.

### Final bench run 2026-12-02, 16:02–16:58 (checklist in docs/bench-checklist.md; Solyx 530 at 2, 367 at 3; DevEUI masked as A840410000000000)
- **Guided flow, twice, start to finish:** push + read-back all match (configs `1c750c87` with 5 s warm-up, `b904f01a` with 4 s). Test reading: press → link drop → automatic reconnect 15 s later without the list → new 19-byte record found:
  ```
  16:05:24 > AT+PLDTA=10,0             (baseline, newest record 21:02:40 UTC)
  16:05:29 i Bluetooth connection closed.
  16:05:45 i Reconnecting to A840410000000000 (no Bluetooth list)...
  16:05:47 > (PIN)
  16:05:47 < AT_ERROR                  (still unlocked)
  16:05:48 < 0009-0010 2026/12/2 21:05:39 19 0e 1c 01 00 65 00 c3 00 00 00 00 00 6d 00 c1 00 00 00 00
  ```
  Decoded: battery 0x0E1C = 3612 mV, version 1, sensor 2: 1.01 / 19.5 °C / EC 0, sensor 3: 1.09 / 19.3 °C / EC 0.
- **Press to record 8–12 s** (16:05:29→:39, 16:10:14→:22, 16:14:39→:47, 16:41:48→:57, 16:54:37→:49); press to Test-step result 19–21 s.
- **PIN expiry, every ~5 min from the last `Correct Password`** (16:02:54, 16:08:05, 16:13:05, 16:18:13, 16:23:13, 16:28:25, …), `AT_ERROR` to the PIN in between (doesn't restart the 5 min). Automatic resend worked each time, including mid settings read (`AT+COMMANDC=?`).
- **Idle link stayed up 12 min** with keep-alives every ~22 s (16:29:59 → 16:41:31); the node's own uplink at 16:40:43 arrived in the middle of a keep-alive reply and was handled.
- **Reconnect without the list:** six times; one `Connection attempt failed`, the retry 3 s later worked. After a reconnect during a button-press reading the PIN went unanswered for 4 s, the next command got `Incorrect Password`, the PIN was resent and all carried on.
- **M! sensor in a pushed config works:** sensor moved 2→7, pushed with `AT+COMMAND3=7M!,2,1,1` + `DATACONV3`, read back all 51 match; button press gave `19 0e 10 01 00 6d 00 c0 00 00 00 00 00 65 00 c0 00 00 00 00` (sensor 7 in the last group, 1.01 / 19.2 °C). Moved back 7→2 and re-pushed: config ID `b904f01a` again, same as the guided push.
- **Check a node with a saved setup file:** an unplugged sensor (3) stopped answering its identify, and came back after it was plugged in.
- **`AT+PNACKMD=?` → `0`, `AT+SYNCMOD=?` → `1,0`**, yet a record is stored for every uplink.
- **Battery 3600–3624 mV** in all stored records (0x0E10–0x0E28). Button-press records don't set the top (interrupt) bit.
- **Uplink counter:** 7 (16:40:43) → 9 (16:54:48) with one button press in between at 16:41:48, across a full scan (0–9) and two re-addresses: debug commands over BLE didn't uplink.
- **A third drop about 2 s into a C! test** (`AT+CFGDEV=2C!,3,1` at 16:20:39, closed 16:20:41), followed by a stored reading at 16:21:03 and uplink 6. Sensor 2 read 1.23 / EC 17 then (sensor being handled). Possibly a button bump; not known. Check node ran again after Reconnect.
