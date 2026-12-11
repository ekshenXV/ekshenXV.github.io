// Checks GitHub for each app's latest release and writes the new tag and download file into
// content/site.json. The download file is the release asset whose name matches release.pattern.
// Prints "changed" or "unchanged" as the last line (and sets the step output "changed" in Actions).
// Uses GITHUB_TOKEN when present (1000 requests/hour), else anonymous (60/hour).
// Usage: node scripts/update-releases.js
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'content', 'site.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'ekshenxv-site', 'X-GitHub-Api-Version': '2022-11-28' };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

(async () => {
  let changed = false;
  for (const a of data.apps) {
    const r = a.release;
    if (!r?.pattern) { console.log(`${a.slug}: no pattern, skipped`); continue; }
    const res = await fetch(`https://api.github.com/repos/${a.repo}/releases/latest`, { headers });
    if (!res.ok) { console.log(`${a.slug}: GitHub answered ${res.status}, kept ${r.tag}`); continue; }
    const rel = await res.json();
    if (rel.draft || rel.prerelease) { console.log(`${a.slug}: latest is draft/prerelease, kept ${r.tag}`); continue; }
    const re = new RegExp(r.pattern);
    const asset = (rel.assets || []).find((x) => re.test(x.name));
    if (!asset) { console.log(`${a.slug}: ${rel.tag_name} has no file matching ${r.pattern}, kept ${r.tag}`); continue; }
    if (rel.tag_name !== r.tag || asset.name !== r.asset) {
      console.log(`${a.slug}: ${r.tag} ${r.asset} -> ${rel.tag_name} ${asset.name}`);
      r.tag = rel.tag_name;
      r.asset = asset.name;
      changed = true;
    } else console.log(`${a.slug}: up to date (${r.tag})`);
  }
  if (changed) fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
  console.log(changed ? 'changed' : 'unchanged');
})().catch((e) => { console.error(e); process.exit(1); });
