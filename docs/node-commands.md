# Node commands we rely on

Summary of the Dragino SDI-12-LB/LS manual (Dragino Documentation Center), plus bench findings from `fixtures/observed-node-behavior.md`. Section numbers refer to the manual. "Bench" means seen on our node (firmware 1.3.x).

## Sensor commands
- `AT+CFGDEV=<sdi12 cmd>,<delay s>[,<1 = then send aD0!>]` (2.3.2). Delay 0 means 810 ms. Powers the sensor for this one command (12VT applies), so a reply takes about 12VT + delay + 1 s. Bench: the node echoes the command, prints `RETURN DATA:`, the reply line(s), then `OK`.
  - Find address: `AT+CFGDEV=?!,0`. Change address 0 to 1: `AT+CFGDEV=0A1!,0`. Identify: `AT+CFGDEV=1I!,0` (2.6.2).
  - Start replies: C! gives `atttnn` (two-digit value count), M! gives `atttn`.
  - A separate `aC!` then `aD0!` returns no data (sensor loses power in between). Use `AT+CFGDEV=1C!,3,1`.
- Debug commands `AT+ADDRI`, `AT+ADDRM`, `AT+ADDRC`, `AT+ADDRR` (2.3.1) uplink the sensor's reply on FPort 100.

## Periodic command slots (2.3.4)
- `AT+COMMANDx=var1,var2,var3,var4`, x = 1..F (15 slots).
  - var1: SDI-12 command. var2: wait for the reply, seconds.
  - var3: 0 = don't send aD0!, 1 = send aD0! after var2, 2 = with ALLDATAMOD=1, don't capture this slot's reply (since 1.3.0).
  - var4: validation, retried up to 3 times: 0 none, 1 printable chars, 2 any reply, 3 CRC (command must request CRC).
  - Bench: empty slot reads `NULL,0,0,0`; replies have trailing spaces.
- `AT+DATACUTx=a,b,c`: cut part of the reply. Takes priority over ALLDATAMOD/DATACONV for that slot, so it must be empty on DATACONV slots.
- `AT+DATACONVx=i1,w1+i2,w2+...`: up to 5 groups. i = which number in the reply (counting numbers after a sign), w = bytes to upload, 1..4. Needs `AT+ALLDATAMOD=1`. Since 1.3.0.
- `AT+CMDEAR=m,n`: clear COMMAND/DATACUT for slots m..n. Bench: also clears DATACONV.
- `AT+ALLDATAMOD=1`: upload all of a reply (adds an `Fx,len` header unless DATACONV is set).

## Uplink composition
- `AT+DATAUP=0`: one uplink. Payload = battery (2 bytes, top bit = interrupt flag) + PAYVER (1 byte) + slot data in slot order (2.4.2, 2.3.4).
- `AT+DATAUP=1`: split into several uplinks (2.3.4, 3.5). `AT+NEWLINE` controls the split (since 1.3.2, 3.12).
- `AT+PAYVER=n`: the VER byte, default 1 (3.6).
- `AT+EXT=a,b,c`: adds counter (4 bytes), voltage (2), current (2) after PAYVER (3.11). Must be `0,0,0` for our layouts.
- `AT+INTMOD`: interrupt uplinks (3.2).
- `AT+ADR=0` then `AT+DR=3`: fixed data rate. Bench: `AT+DR` before `AT+ADR=0` prints `Attention:Take effect after AT+ADR=0`. US915 DR3 allows 242 bytes; DR0 only 11 (7.4).

## Power and timing
- `AT+12VT=ms`: 12 V on time before measuring (3.3). `AT+TDC=ms`: uplink interval (3.1).
- `AT+SDITIMING=13,9`: SDI-12 timing, default 13,9 (3.10).
- BLE turns on after a button press, activation or reset, and turns off after 60 s without activity (1.8).
- Button 1-3 s: send an uplink (1.6).

## Stored records (datalog, since 1.3.0)
- `AT+PLDTA=n,0`: print the last n storage groups in hex (3.8). Line: `first-last yyyy/mm/dd hh:mm:ss <len decimal> <hex bytes>`. Prints `Stop Tx events...` first and `Start Tx events` before `OK`.
- A record uses 1 group up to 10 bytes, 2 up to 25, 3 up to 40, 4 up to 55. Records are cut at 55 bytes (2.9.5, 2.9.6).
- `AT+PDTA=start,stop`: print by flash page (3.7). `AT+CLRDTA`: clear all records (3.9).
