# Not verified yet

Things we rely on or assume but have not seen on the bench. Remove an item once a transcript or test settles it, and say how.

## Node replies (need console transcripts)
- Full-config dump: which command (`AT+CFG`?) and its output format.
- Firmware version query (`AT+VER`?) and its output.
- Reply to a settings write (e.g. `AT+TDC=1200000`) and to `AT+CMDEAR=m,n`.
- Error replies: unknown command, out-of-range slot (`AT+COMMAND16=?`).
- What an empty slot reads back as for `AT+DATACUTx=?` and `AT+DATACONVx=?` (only empty `COMMAND` is known: `NULL,0,0,0`).
- `AT+EXT=?`, `AT+PAYVER=?`, `AT+INTMOD=?`, `AT+DATAUP=?` replies.
- Replies to `AT+CFGDEV=?!,0` (find address) and `AT+CFGDEV=0A1!,0` (change address).
- Full, untruncated `AT+PLDTA=10,0` lines, including how a long record wraps.

## PIN and BLE
- PIN timeout: how long, whether it counts from login or from the last command, and whether the node prints anything when it expires.
- What the node prints after a correct PIN.
- Whether keep-alive traffic resets the 60 s BLE timer (user is fairly certain it does).

## Payload encoding
- How DATACONV encodes negative numbers (formatter assumes two's complement).
- Whether Solyx 14 prints a fixed number of decimals at high permittivity (wet soil / water). DATACONV removes the decimal point, so a changing number of decimals changes the scale.
- Whether the 55-byte limit on stored records (manual 2.9.5) holds on firmware 1.3.x. If it does, Verify can only confirm payloads up to 55 bytes (6 Solyx sensors).

## Other
- Whether `AT+CFGDEV` sends an FPort 100 uplink (manual says the debug commands do).
- Which JavaScript version the Things Stack formatter engine supports (`padStart` is used in the reference datalog path).
- Whether the aM! fallback slot works with DATACONV.
- Formatter sensor types 1-5 (Hydros 21, TEROS 12, TEROS 21, Solyx variants 4 and 5) have never been checked against real payloads.

## Tooling
- `npm audit` reports advisories in dev-only build/test dependencies (picomatch, minimatch, glob via Vite/Vitest). None ship in the app; recheck when upgrading.
