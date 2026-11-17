// Baseline: the user's reference formatter against the real payload vectors.
// The generated formatter (step 4) must match these decoded values.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/payload-vectors.json', import.meta.url), 'utf8'),
);
const src = readFileSync(new URL('../reference/ttn-formatter-solyx3.js', import.meta.url), 'utf8');
const decodeUplink = new Function(`${src}; return decodeUplink;`)();

/** @param {string} s */
const bytes = (s) => (s.replace(/\s+/g, '').match(/../g) ?? []).map((h) => Number.parseInt(h, 16));

describe('reference formatter vs fixtures/payload-vectors.json', () => {
  for (const rec of vectors.records) {
    const e = rec.expected;
    if (!e.sensors) continue;
    it(rec.label, () => {
      const { data, warnings } = decodeUplink({ bytes: bytes(rec.hex), fPort: 2 });
      expect(warnings).toEqual([]);
      expect(Math.round(data.BatV * 1000)).toBe(e.battery_mv);
      expect(data.status).toBe(e.payload_ver);
      for (const s of e.sensors) {
        const p = `SOLYX14_${s.address}_`;
        expect(data[`${p}dielectric_permittivity`]).toBe(s.permittivity);
        expect(data[`${p}temperature_C`]).toBe(s.temp_c);
        expect(data[`${p}bulk_EC_uS_cm`]).toBe(s.bulk_ec_uscm);
      }
    });
  }

  it('all-zero record: reference only warns (generated formatter will report "no reading")', () => {
    const rec = vectors.records.find((/** @type {any} */ r) => r.expected.sensors_with_reading === 0);
    const { warnings } = decodeUplink({ bytes: bytes(rec.hex), fPort: 2 });
    expect(warnings.some((/** @type {string} */ w) => /ALL sensors returned zero/.test(w))).toBe(true);
  });

  it('51-byte record: reference only warns (decided: generated formatter returns an error)', () => {
    const rec = vectors.records.find((/** @type {any} */ r) => r.expected.layout_error);
    const out = decodeUplink({ bytes: bytes(rec.hex), fPort: 2 });
    expect(bytes(rec.hex)).toHaveLength(51);
    expect(out.errors).toBeUndefined();
    expect(out.warnings.some((/** @type {string} */ w) => /longer than expected/.test(w))).toBe(true);
  });
});
