// Fails if a tracked file looks like it contains a LoRaWAN key or an AT PIN.
// Run: npm run check-secrets
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const SKIP = [/^package-lock\.json$/, /\.(png|jpg|jpeg|gif|ico|pdf|woff2?)$/i];

/** @type {{ name: string, re: RegExp }[]} */
const RULES = [
  // AppKey / NwkSKey / AppSKey are 16 bytes: exactly 32 hex digits, optionally byte-spaced.
  // Exactly 16 bytes, contiguous or with a separator after every byte, and not part of a longer hex run
  // (so long payload dumps and uint16-grouped payloads do not match).
  {
    name: '128-bit hex key',
    re: /(?<![0-9a-f][ :-]?)(?:[0-9a-f]{32}|(?:[0-9a-f]{2}[ :-]){15}[0-9a-f]{2})(?![ :-]?[0-9a-f])/gi,
  },
  {
    name: 'key assignment',
    re: /\b(app_?key|nwk_?s?key|app_?s?key|api_?key)\b\s*["']?\s*[:=]\s*["']?[0-9a-z]{8,}/gi,
  },
  { name: 'AT key/password write', re: /AT\+(APPKEY|NWKSKEY|APPSKEY|PWORD)=(?!\?)\S+/gi },
];

/** A run of one repeated byte (e.g. all-zero payload padding) is not a key. */
const isFiller = (/** @type {string} */ s) => {
  const hex = s.replace(/[ :-]/g, '').toLowerCase();
  return /^(..)\1*$/.test(hex);
};

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((f) => f && !SKIP.some((re) => re.test(f)));

let hits = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, i) => {
    for (const { name, re } of RULES) {
      for (const m of line.matchAll(re)) {
        if (name === '128-bit hex key' && isFiller(m[0])) continue;
        // A real 16-byte payload can still match; check it by hand, then mark the line "secret-scan: ok".
        if (line.includes('secret-scan: ok')) continue;
        hits++;
        console.log(`${file}:${i + 1}: possible ${name}: ${m[0].slice(0, 12)}…`);
      }
    }
  });
}
if (hits) {
  console.log(`\n${hits} possible secret(s). Remove them, or mark a checked line with "secret-scan: ok".`);
  process.exit(1);
}
console.log(`check-secrets: ${files.length} files clean`);
