# SDI-12-LB/LS node reference (from Dragino docs, read 2026-11-13; re-read 2026-12-02)

Source: Dragino "SDI-12-LB/LS" documentation PDF (49 pp, firmware features up to v1.3.2). Items marked (infer) are inferences, (test) need a bench check. Later bench findings are in `../CLAUDE.md` and `../fixtures/observed-node-behavior.md`.

## Hardware
- Terminals, in order: +3v3_OUT, +5v_OUT, GND, INT, IN1, IN2, IDC_IN, VDC_IN, SDI-12_DATA, +12v_OUT, GND.
- Sensor wiring: power -> +12v_OUT, ground -> GND, data -> SDI-12_DATA.
- Output limits: 12 V 100 mA, 5 V 300 mA. Battery: 8500 mAh Li-SOCl2 (LB), max continuous 130 mA; TX 125 mA @ 20 dBm; sleep 5 uA. LS = solar + 3000 mAh Li-ion. Supply 2.5–3.6 V (battery voltage is the first 2 payload bytes, mV). A restart prints `Dragino OTA bootloader US915 v1.3` on the console (seen on the bench 2026-12-02 after the node stopped answering for ~30 s; cause not known).
- Button: 1-3 s = send uplink + BLE on; >3 s = activate/join (BLE on); 5 fast presses = deactivate (deep sleep). Manual 1.8: "If there is no activity connection on BLE in 60 seconds, sensor will shut down BLE" (re-read 2026-12-02: most likely means nobody connected within 60 s; a connected link stayed up 9.5 min with no traffic on the bench, 2026-12-02). BLE only on after button, activate, or power-on/reset, so it is on again after a restart. A >3 s press (activate) puts the node in OTA mode for 3 s, then it joins. The BLE name is the node's DevEUI. Each node has a 6-character AT PIN on its label.
- Extra inputs (leave off to save payload bytes): INT pin, IN1/IN2, pulse count, VDC_IN (0-30 V), IDC_IN (0-20 mA); AT+EXT=a,b,c adds 4+2+2 bytes after PAYVER.

## Data pipeline (per sampling, every TDC; default 20 min)
12 V on for AT+12VT ms -> for each AT+COMMANDx: send SDI-12 command, wait var2 s, optionally send aD0!, validate -> reply cut by AT+DATACUTx (or kept whole by AT+ALLDATAMOD=1, or numeric-packed by AT+DATACONVx) -> concatenated -> uplink on FPORT 2.

## Commands (AT / downlink)
- AT+COMMANDx=cmd,timeout_s,sendD0(0/1/2),validate(0 none/1 printable/2 any reply/3 CRC); x=1..F (15 max); up to 3 retries. sendD0=2 (v1.3.0+): ALLDATAMOD does not intercept this command; used for concurrent (aC!) measurements. Downlink 0xAF MM NN LL <ascii> YY (NN 1=COMMAND, 2=DATACUT).
- AT+DATACUTx=len,mode,positions: len=expected reply length incl. CR LF (max 100); mode 1 = up to 6 single byte positions (1+2+3), mode 2 = up to 3 ranges (1~8+12~16). Output is raw ASCII bytes.
- AT+DATACONVx=n1,b1+n2,b2+... (v1.3.0+, up to 5 pairs; b = 1..4 bytes): take the n-th number in the reply (sign kept, decimal point dropped, so +25.8 -> 258), send as b big-endian bytes. Use with AT+ALLDATAMOD=1 (bench-confirmed). Downlink 0xAC x n1 b1 n2 b2 ...
- AT+ALLDATAMOD=0/1: 1 = keep whole reply, no CRC check; DATACUTx has priority. Downlink AB 00/01.
- AT+FDR resets settings to factory defaults and keeps the LoRaWAN keys (bench, 2026-12-08). It restarts the node (bootloader line, Bluetooth link closes). Afterwards ALLDATAMOD=0, 12VT=1000, ADR=1, DR=0, TDC=1200000; the COMMAND/DATACONV slots were kept. It also resets the sub-band to AT+CHE=0, so the node doesn't re-join (AT+NJS=? = 0) and AT+DR=3 reads back 0 until it joins. Fix: AT+CHE=2 (takes effect after ATZ), ATZ; joined within ~30 s and DR read 3 (bench 2026-12-08). ATZ only restarts the node (bootloader line, link closes, Reconnect works). AT+NJS=? is 1 when joined.
- AT+CMDEAR=m,n erases COMMAND/DATACUT (and DATACONV, bench-confirmed) m..n. Downlink 09 mm nn.
- AT+DATAUP=0: one uplink: BAT(2)+PAYVER(1)+data. AT+DATAUP=1[,gap_ms]: split uplinks: BAT(2)+PAYVER(1)+COUNT(1)+INDEX(1)+data; max 15 segments / 1500 B. AT+NEWLINE=ALL|a+b+c|NULL (v1.3.2+, with DATAUP=1).
- AT+PAYVER=n (default 1). AT+TDC=ms (AT is ms; downlink 01 is seconds). AT+12VT=ms.
- Debug: AT+CFGDEV=<sdi12 cmd>,<delay_s>[,useD0] (raw command; delay 0 = 810 ms). Examples: AT+CFGDEV=?!,0 / 0A3!,0 / 3I!,0 / 3M!,1,1. The manual says debug commands uplink their reply on FPORT 100 (NULL = 0x4E554C4C when no reply); the downlink form (0xA8) has an uplink on/off flag the AT form lacks. Bench 2026-12-02: the uplink counter rose by 1 over ~40 CFGDEV commands in 15 min, so commands sent over BLE almost certainly do not each uplink (infer; confirm in Live data).
- AT+SDITIMING=13,9 (default; v1.3.0+).
- AT+PLDTA=n,0|1 prints the last n stored payload slots in hex/string; AT+CLRDTA clears.

## Uplinks
- FPORT 5 (after join): model 0x17, FW, band (0x02=US915), sub-band, BAT.
- FPORT 2 periodic: BAT(2; top bit = interrupt flag, mask 0x7FFF), PAYVER, data.
- FPORT 3 datalog replies; FPORT 100 debug replies.
- Size limit: 11 B total at US915 DR0. To lift: AT+ADR=0 then AT+DR=3 (242 B). Oversize payloads arrive empty.

## Datalog (v1.3.0+)
Stores up to 3072 storage groups; resends after an outage. Needs LoRaWAN 1.0.3+ MAC (The Things Stack is fine). Section 2.9.2: datalog needs AT+SYNCMOD=1 (default) and AT+PNACKMD=1 (test: whether the Test step's stored records depend on PNACKMD). Section 2.9.6: each entry stores at most 55 bytes of sensor data (more is cut); groups used per record: <=10 B 1, 11-25 B 2, 26-40 B 3, 41-55 B 4. AT+PLDTA=n counts groups, so n=10 covers any record.

## Doc quirks
- 12VT/5VT/3V3T wording about "normally open/closed" is inconsistent; measure the rail.
- The DATACONV worked example has an arithmetic slip (192 / 100 = 19.2).
- No ready decoder from Dragino for this node.
