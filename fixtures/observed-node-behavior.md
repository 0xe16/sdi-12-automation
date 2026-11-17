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
