# v3 additions (2026-11-23)

What v3 added on top of the lite version, as requested by the user:
1. Re-address any discovered sensor (known model or not) straight from the scan list; Address new sensor also moves unknown models and lists them instead of forcing Learn.
2. Common-command buttons in the console (click sends, shift+click edits), plus user-saved custom buttons.
3. Edit saved sensor models; copy a built-in model to edit; delete learned ones.
4. Configs are saved and loaded as files only (decided: keep it simple). The config ID stays a one-way fingerprint for matching a node to its paperwork. A load-by-ID browser library was built and removed.
5. Create models and config rows by hand, without discovering a sensor.
6. Force save (models and config files) after a warning that lists the problems.
7. Quick mode: identify-only scans, trust the sensor's reply on address changes, no read-back after push. Free-address check kept unless a scan already found the address empty.
