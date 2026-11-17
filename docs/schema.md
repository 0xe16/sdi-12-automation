# Data schemas (agreed 2026-11-17)

Every file has `"schema": 1`. Later versions get an upgrade function in `src/core/profile/`.

## Sensor catalog entry
```json
{
  "id": "meter-solyx14",
  "label": "METER Solyx 14",
  "status": "verified",
  "identify": { "vendor": "METER", "model": "SLYX14" },
  "measure": { "concurrent": true, "ttt_s": 1, "valuesAnnounced": 4, "valuesReturned": 3 },
  "formatterKey": "SOLYX14",
  "values": [
    { "n": 1, "key": "dielectric_permittivity", "bytes": 2, "signed": false, "decimals": 2, "range": [1, 80] },
    { "n": 2, "key": "temperature_C", "bytes": 2, "signed": true, "decimals": 1, "range": [-40, 60] },
    { "n": 3, "key": "bulk_EC_uS_cm", "bytes": 2, "signed": false, "decimals": 0, "range": [0, 20000] },
    { "n": 4, "key": null, "bytes": 2, "padding": true }
  ]
}
```
- `status`: `verified` or `unverified`.
- `identify` is matched against the `aI!` reply: address (1), SDI-12 version (2), vendor (8, space-padded), model (6), sensor firmware (3), serial/optional (rest).
- `values[].n` and `bytes` give `AT+DATACONV`; `decimals` gives the decoder scale (10^decimals); `range` is the Verify plausibility check; `key` + `formatterKey` give the formatter field names (`SOLYX14_1_temperature_C`; no prefix when only one sensor is active).

## Profile
```json
{
  "schema": 1,
  "name": "WRC 3x Solyx",
  "date": "2026-11-17",
  "notes": "",
  "node": { "tdc_ms": 1200000, "power12v_ms": 5000, "dr": 3, "payver": 1 },
  "timing": { "tttMargin_s": 1 },
  "sensors": [
    { "address": "1", "catalogId": "meter-solyx14", "read": "auto" },
    { "address": "2", "catalogId": "meter-solyx14", "read": "auto" },
    { "address": "3", "catalogId": "meter-solyx14", "read": "auto" }
  ]
}
```
- List order is payload order. Addresses unique, one SDI-12 address character.
- `read`: `auto` | `concurrent` | `sequential`.
- `node.payver`: layout number 1-255, checked by the generated formatter.
- Always set by the generator, not editable: `ALLDATAMOD=1`, `DATAUP=0`, `EXT=0,0,0`, `ADR=0` before `DR`, firmware >= 1.3.0, `CMDEAR=1,15` before writing slots.
- Slots: C! starts for concurrent sensors first (wait 0 except the last = max ttt + margin, sendD0 = 2), then one data slot per sensor in profile order (`aD0!` for concurrent, `aM!,ttt+margin,1,0` for sequential) with its DATACONV.

## Node snapshot
```json
{ "schema": 1, "devEui": "...", "firmware": "1.3.x", "readAt": "2026-11-17T21:30:00Z",
  "settings": { "TDC": "1200000", "COMMAND1": "1C!,0,2,0", "DATACONV4": "1,2+2,2+3,2+4,2" } }
```

## Deployment record
```json
{
  "schema": 1,
  "devEui": "...",
  "deployedAt": "2026-11-17T22:05:00Z",
  "nodeFirmware": "1.3.x",
  "site": "",
  "location": { "lat": null, "lon": null },
  "notes": "",
  "config": { "name": "WRC 3x Solyx", "date": "2026-11-17", "payver": 1, "hash": "sha256:..." },
  "sensors": [
    { "address": "1", "catalogId": "meter-solyx14", "serial": "SX14000000530", "sensorFirmware": "100",
      "position": "", "interrogation": { "ttt_s": 1, "valuesAnnounced": 4, "valuesReturned": 3, "concurrent": true } }
  ],
  "verify": { "settingsReadBack": "pass", "recordLength": 27, "expectedLength": 27, "valuesInRange": true }
}
```
CSV: one row per sensor, node fields repeated. No key or PIN fields exist.

## App settings (per laptop, not exported with profiles)
Command timeouts: setting query (default 2 s), sensor command (default 12V on-time + wait + 4 s), PIN reply.
