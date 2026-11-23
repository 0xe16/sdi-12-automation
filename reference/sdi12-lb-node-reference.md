# SDI-12-LB/LS node reference (from Dragino docs, read 2026-11-13)

Source: Dragino "SDI-12-LB/LS" documentation PDF (49 pp, firmware features up to v1.3.2). Items marked (infer) are inferences, (test) need a bench check. Later bench findings are in `../CLAUDE.md` and `../fixtures/observed-node-behavior.md`.

## Hardware
- Terminals, in order: +3v3_OUT, +5v_OUT, GND, INT, IN1, IN2, IDC_IN, VDC_IN, SDI-12_DATA, +12v_OUT, GND.
- Sensor wiring: power -> +12v_OUT, ground -> GND, data -> SDI-12_DATA.
- Output limits: 12 V 100 mA, 5 V 300 mA. Battery: 8500 mAh Li-SOCl2 (LB), max continuous 130 mA; TX 125 mA @ 20 dBm; sleep 5 uA. LS = solar + 3000 mAh Li-ion.
- Button: 1-3 s = send uplink + BLE on; >3 s = activate/join (BLE on); 5 fast presses = deactivate (deep sleep). BLE shuts off after 60 s idle. BLE only on after button, activate, or power-on/reset. The BLE name is the node's DevEUI. Each node has a 6-character AT PIN on its label.
- Extra inputs (leave off to save payload bytes): INT pin, IN1/IN2, pulse count, VDC_IN (0-30 V), IDC_IN (0-20 mA); AT+EXT=a,b,c adds 4+2+2 bytes after PAYVER.

## Data pipeline (per sampling, every TDC; default 20 min)
12 V on for AT+12VT ms -> for each AT+COMMANDx: send SDI-12 command, wait var2 s, optionally send aD0!, validate -> reply cut by AT+DATACUTx (or kept whole by AT+ALLDATAMOD=1, or numeric-packed by AT+DATACONVx) -> concatenated -> uplink on FPORT 2.

## Commands (AT / downlink)
- AT+COMMANDx=cmd,timeout_s,sendD0(0/1/2),validate(0 none/1 printable/2 any reply/3 CRC); x=1..F (15 max); up to 3 retries. sendD0=2 (v1.3.0+): ALLDATAMOD does not intercept this command; used for concurrent (aC!) measurements. Downlink 0xAF MM NN LL <ascii> YY (NN 1=COMMAND, 2=DATACUT).
- AT+DATACUTx=len,mode,positions: len=expected reply length incl. CR LF (max 100); mode 1 = up to 6 single byte positions (1+2+3), mode 2 = up to 3 ranges (1~8+12~16). Output is raw ASCII bytes.
- AT+DATACONVx=n1,b1+n2,b2+... (v1.3.0+, up to 5 pairs; b = 1..4 bytes): take the n-th number in the reply (sign kept, decimal point dropped, so +25.8 -> 258), send as b big-endian bytes. Use with AT+ALLDATAMOD=1 (bench-confirmed). Downlink 0xAC x n1 b1 n2 b2 ...
- AT+ALLDATAMOD=0/1: 1 = keep whole reply, no CRC check; DATACUTx has priority. Downlink AB 00/01.
- AT+CMDEAR=m,n erases COMMAND/DATACUT (and DATACONV, bench-confirmed) m..n. Downlink 09 mm nn.
- AT+DATAUP=0: one uplink: BAT(2)+PAYVER(1)+data. AT+DATAUP=1[,gap_ms]: split uplinks: BAT(2)+PAYVER(1)+COUNT(1)+INDEX(1)+data; max 15 segments / 1500 B. AT+NEWLINE=ALL|a+b+c|NULL (v1.3.2+, with DATAUP=1).
- AT+PAYVER=n (default 1). AT+TDC=ms (AT is ms; downlink 01 is seconds). AT+12VT=ms.
- Debug: AT+CFGDEV=<sdi12 cmd>,<delay_s>[,useD0] (raw command; delay 0 = 810 ms). Examples: AT+CFGDEV=?!,0 / 0A3!,0 / 3I!,0 / 3M!,1,1. Results uplink on FPORT 100.
- AT+SDITIMING=13,9 (default; v1.3.0+).
- AT+PLDTA=n,0|1 prints the last n stored payload slots in hex/string; AT+CLRDTA clears.

## Uplinks
- FPORT 5 (after join): model 0x17, FW, band (0x02=US915), sub-band, BAT.
- FPORT 2 periodic: BAT(2; top bit = interrupt flag, mask 0x7FFF), PAYVER, data.
- FPORT 3 datalog replies; FPORT 100 debug replies.
- Size limit: 11 B total at US915 DR0. To lift: AT+ADR=0 then AT+DR=3 (242 B). Oversize payloads arrive empty.

## Datalog (v1.3.0+)
Stores up to 3072 records; resends after an outage. Needs LoRaWAN 1.0.3+ MAC (The Things Stack is fine).

## Doc quirks
- 12VT/5VT/3V3T wording about "normally open/closed" is inconsistent; measure the rail.
- The DATACONV worked example has an arithmetic slip (192 / 100 = 19.2).
- No ready decoder from Dragino for this node.
