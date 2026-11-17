# Deferred

Agreed not to build yet (from CLAUDE.md). Raise with the user before starting any of these.

- Characterize each METER sensor type: C! support, ttt, value count, warm-up, current. Only Solyx 14 is verified. Hydros 21 byte count is open. Solyx 14's start reply says 4 values but D0 returns 3; the fourth may be in D1 (untested). The padding slot stays.
- Sensors per 12 V rail and battery-life model (12 V rail 100 mA; 15 command slots; concurrent pattern uses 2 slots per sensor, so max 7 sensors). Note the 55-byte stored-record limit may cap verifiable configs at 6 Solyx sensors.
- Range policy: SF7 (DR3) needs a good link; the fallback would be `AT+DATAUP=1` plus a decoder that reassembles the pieces.
- Firmware version gating beyond the minimum and OTA. (A hard minimum of 1.3.0 is needed anyway: sendD0=2, DATACONV and PLDTA all require it.)
- iOS/iPad support. Combining Things Stack/ThingsBoard onboarding with this app.
- Public hosting (currently local only).
