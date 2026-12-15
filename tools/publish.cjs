// Public binary mirror: fetch only an installer-specific signed GitHub asset.
// No private repository token, application source or accounting data is used.
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
(async () => {
  const event = JSON.parse(await fs.readFile(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const input = event.inputs || {}, url = new URL(input.download_url);
  const filename = input.asset_name || 'Kenz-Setup.exe';
  const checksums = new Map([['Kenz-Setup.exe', 'SHA256SUMS.txt'], ['Qaydix-LAN-Setup.exe', 'SHA256SUMS-LAN.txt']]);
  const checksumFile = checksums.get(filename);
  if (!checksumFile) throw new Error('Unknown Windows installer');
  if (url.protocol !== 'https:' || url.hostname !== 'release-assets.githubusercontent.com' || url.username || url.password) throw new Error('Only signed GitHub release assets are allowed');
  if (!/^desktop-v\d+\.\d+\.\d+$/.test(input.version) || !/^[a-f0-9]{64}$/.test(input.sha256)) throw new Error('Invalid version or checksum');
  console.log('::add-mask::' + input.download_url);
  const response = await fetch(url, { redirect: 'error' });
  if (!response.ok || !response.body) throw new Error('Installer ticket expired or download failed (' + response.status + ')');
  const output = await fs.open(filename, 'w'), hash = crypto.createHash('sha256');
  let size = 0, signature = Buffer.alloc(0);
  try {
    for await (const part of response.body) {
      size += part.length;
      if (size > 250 * 1024 * 1024) throw new Error('Installer exceeds maximum size');
      if (signature.length < 2) signature = Buffer.concat([signature, Buffer.from(part).subarray(0, 2 - signature.length)]);
      hash.update(part); await output.writeFile(part);
    }
  } finally { await output.close(); }
  if (size < 10000000 || signature.toString('ascii') !== 'MZ' || hash.digest('hex') !== input.sha256) throw new Error('Installer checksum or format mismatch; nothing published');
  await fs.writeFile(checksumFile, input.sha256 + '  ' + filename + '\n');
  const repo = process.env.GITHUB_REPOSITORY;
  let existing = null;
  try { existing = JSON.parse(execFileSync('gh', ['api', 'repos/' + repo + '/releases/tags/' + input.version], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch {}
  if (existing) {
    const asset = existing.assets.find(a => a.name === filename);
    if (asset && asset.digest !== 'sha256:' + input.sha256) throw new Error('Version already exists with a different installer; nothing overwritten');
    const files = [];
    if (!asset) files.push(filename);
    if (!existing.assets.some(a => a.name === checksumFile)) files.push(checksumFile);
    if (files.length) execFileSync('gh', ['release', 'upload', input.version, ...files, '--repo', repo], { stdio: 'inherit' });
  } else {
    execFileSync('gh', ['release', 'create', input.version, filename, checksumFile, '--repo', repo, '--title', 'قيدكس Qaydix لويندوز ' + input.version.replace('desktop-v', ''), '--notes', 'ملفات تثبيت قيدكس لويندوز، مع بصمة SHA-256 لكل مثبّت.'], { stdio: 'inherit' });
  }
  const published = JSON.parse(execFileSync('gh', ['api', 'repos/' + repo + '/releases/tags/' + input.version], { encoding: 'utf8' }));
  const asset = published.assets.find(a => a.name === filename);
  if (asset?.digest !== 'sha256:' + input.sha256 || asset.size !== size) throw new Error('Public installer metadata does not match the verified source');
  console.log('Published verified Windows installer: ' + input.version + ' ' + filename + ', bytes=' + size);
})().catch(error => { console.error(error.message); process.exitCode = 1; });
