'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Pinned public key for Invoix update verification (Ed25519 SPKI PEM)
const PINNED_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA8yNAShu4It2X02O6Olf1arhuD8QCOK+wPZ3LTnzajSc=
-----END PUBLIC KEY-----`;

// Signing keys are never stored in source. Tests generate ephemeral Ed25519
// key pairs; production manifests are signed with INVOIX_UPDATE_PRIVATE_KEY.

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

const CHANNEL_ORDER = {
  alpha: 1,
  beta: 2,
  preview: 2,
  rc: 3,
  stable: 4,
};

function stripSingleLeadingV(raw, allowLeadingV = true) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (allowLeadingV && (trimmed[0] === 'v' || trimmed[0] === 'V')) {
    return trimmed.slice(1);
  }
  return trimmed;
}

function inferPrereleaseChannel(prerelease) {
  if (!prerelease) return 'stable';
  const head = String(prerelease).split('.')[0].toLowerCase();
  if (head === 'alpha') return 'alpha';
  if (head === 'beta') return 'beta';
  if (head === 'rc') return 'rc';
  return 'preview';
}

function tryParseSemver(input, { allowLeadingV = true } = {}) {
  if (typeof input !== 'string' && typeof input !== 'number') {
    return { ok: false, error: 'Version must be a string' };
  }
  const str = typeof input === 'number' ? '' : stripSingleLeadingV(input, allowLeadingV);
  if (!str || str.length > 128) {
    return { ok: false, error: `Invalid SemVer string: ${JSON.stringify(input)}` };
  }
  const m = SEMVER_RE.exec(str);
  if (!m) {
    return { ok: false, error: `Malformed SemVer 2.0.0 version: "${input}"` };
  }
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return { ok: false, error: `SemVer numeric overflow: "${input}"` };
  }
  const prerelease = m[4] || null;
  const build = m[5] || null;
  const prereleaseParts = prerelease ? prerelease.split('.') : [];
  const normalized = `${major}.${minor}.${patch}${prerelease ? `-${prerelease}` : ''}`;
  return {
    ok: true,
    raw: String(input).trim(),
    normalized,
    full: `${normalized}${build ? `+${build}` : ''}`,
    major,
    minor,
    patch,
    prerelease,
    prereleaseParts,
    build,
    isPrerelease: Boolean(prerelease),
    channel: inferPrereleaseChannel(prerelease),
  };
}

function parseSemver(input, opts) {
  const parsed = tryParseSemver(input, opts);
  if (!parsed.ok) {
    const err = new Error(`E_INVALID_SEMVER: ${parsed.error}`);
    err.code = 'E_INVALID_SEMVER';
    throw err;
  }
  return parsed;
}

function normalizeVersion(input, opts) {
  const parsed = tryParseSemver(input, opts);
  return parsed.ok ? parsed.normalized : null;
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (!pa.prerelease && !pb.prerelease) return 0;

  const len = Math.max(pa.prereleaseParts.length, pb.prereleaseParts.length);
  for (let i = 0; i < len; i++) {
    const aId = pa.prereleaseParts[i];
    const bId = pb.prereleaseParts[i];
    if (aId === undefined) return -1;
    if (bId === undefined) return 1;

    const aNum = /^\d+$/.test(aId);
    const bNum = /^\d+$/.test(bId);
    if (aNum && bNum) {
      const nA = Number(aId);
      const nB = Number(bId);
      if (nA !== nB) return nA > nB ? 1 : -1;
    } else if (aNum && !bNum) {
      return -1;
    } else if (!aNum && bNum) {
      return 1;
    } else if (aId !== bId) {
      return aId > bId ? 1 : -1;
    }
  }
  return 0;
}

function isNewer(candidate, current) {
  const pc = tryParseSemver(candidate);
  const pk = tryParseSemver(current);
  if (!pc.ok || !pk.ok) return false;
  return compareSemver(pc.normalized, pk.normalized) > 0;
}

function isChannelEligible(installedChannel, candidateParsed, manifestChannel) {
  const ch = String(installedChannel || 'stable').toLowerCase().trim() || 'stable';
  const reqRank = CHANNEL_ORDER[ch] || 0;
  if (!reqRank) {
    // Unknown custom channel only accepts exact channel tag match or final stable with matching tag
    return String(manifestChannel || '').toLowerCase() === ch && !candidateParsed.isPrerelease;
  }
  const candChannel = candidateParsed.isPrerelease
    ? inferPrereleaseChannel(candidateParsed.prerelease)
    : (manifestChannel ? String(manifestChannel).toLowerCase().trim() : 'stable');
  const candRank = CHANNEL_ORDER[candChannel] || (candidateParsed.isPrerelease ? 1 : 4);
  if (ch === 'stable') {
    return !candidateParsed.isPrerelease && candChannel === 'stable';
  }
  // Preview/beta/alpha/rc channels accept promotions at or above their channel rank (e.g., beta -> rc -> final stable)
  if (!candidateParsed.isPrerelease) return true;
  if (ch === 'preview' && manifestChannel && String(manifestChannel).toLowerCase().trim() === 'preview') return true;
  return candRank >= reqRank;
}

function normalizeManifestAsset(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {
    name: String(raw.name || ''),
    size: Number(raw.size || 0),
    sha256: String(raw.sha256 || '').toLowerCase().trim(),
  };
  if (raw.url !== undefined && raw.url !== null) out.url = String(raw.url);
  if (raw.version !== undefined && raw.version !== null) out.version = String(raw.version);
  if (raw.platform !== undefined && raw.platform !== null) out.platform = String(raw.platform);
  if (raw.arch !== undefined && raw.arch !== null) out.arch = String(raw.arch);
  if (raw.format !== undefined && raw.format !== null) out.format = String(raw.format);
  return out;
}

function normalizeManifest(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const versionRaw = raw.version !== undefined ? raw.version : raw.latest;
  const zip = raw.zip || raw.files?.zip || null;
  const exe = raw.exe || raw.files?.exe || null;
  const msi = raw.msi || raw.files?.msi || null;
  return {
    ...raw,
    version: versionRaw,
    zip: normalizeManifestAsset(zip),
    exe: normalizeManifestAsset(exe),
    msi: normalizeManifestAsset(msi),
  };
}

function canonicalizeAssetForSig(asset, includeV2Meta) {
  const base = {
    name: String(asset?.name || ''),
    size: Number(asset?.size || 0),
    sha256: String(asset?.sha256 || '').toLowerCase(),
  };
  if (includeV2Meta) {
    if (asset?.version) base.version = stripSingleLeadingV(String(asset.version), true);
    if (asset?.platform) base.platform = String(asset.platform);
    if (asset?.arch) base.arch = String(asset.arch);
    if (asset?.format) base.format = String(asset.format);
  }
  return base;
}

function canonicalizeManifestData(manifest) {
  if (!manifest || typeof manifest !== 'object') return '';
  const norm = normalizeManifest(manifest);
  const parsedVer = tryParseSemver(String(norm.version || ''));
  const verStr = parsedVer.ok ? parsedVer.full : stripSingleLeadingV(String(norm.version || ''), true);
  const hasV2 = Boolean(
    manifest.manifestFormat >= 2 ||
    manifest.channel ||
    manifest.platform ||
    manifest.arch ||
    manifest.msi ||
    manifest.files?.msi ||
    norm.zip?.platform ||
    norm.zip?.arch ||
    norm.zip?.version ||
    norm.exe?.platform ||
    norm.exe?.arch ||
    norm.exe?.version
  );

  const obj = {
    version: verStr,
    notes: String(manifest.notes || ''),
    mandatory: Boolean(manifest.mandatory),
    ...(hasV2 && manifest.channel ? { channel: String(manifest.channel) } : {}),
    ...(hasV2 && manifest.platform ? { platform: String(manifest.platform) } : {}),
    ...(hasV2 && manifest.arch ? { arch: String(manifest.arch) } : {}),
    zip: canonicalizeAssetForSig(norm.zip, hasV2),
    exe: canonicalizeAssetForSig(norm.exe, hasV2),
    ...(hasV2 && norm.msi ? { msi: canonicalizeAssetForSig(norm.msi, true) } : {}),
  };
  return JSON.stringify(obj);
}

function signManifest(manifest, privateKeyPem) {
  const data = Buffer.from(canonicalizeManifestData(manifest), 'utf8');
  const privateKey = (privateKeyPem && typeof privateKeyPem.export === 'function')
    ? privateKeyPem
    : crypto.createPrivateKey(privateKeyPem);
  const signature = crypto.sign(null, data, privateKey);
  return signature.toString('hex');
}

function verifyManifestSignature(manifest, publicKeyPem = PINNED_PUBLIC_KEY) {
  if (!manifest || !manifest.signature || typeof manifest.signature !== 'string') return false;
  if (!/^[0-9a-f]+$/i.test(manifest.signature.trim())) return false;
  try {
    const data = Buffer.from(canonicalizeManifestData(manifest), 'utf8');
    const signature = Buffer.from(manifest.signature.trim(), 'hex');
    const publicKey = (publicKeyPem && typeof publicKeyPem.export === 'function')
      ? publicKeyPem
      : crypto.createPublicKey(publicKeyPem);
    return crypto.verify(null, data, publicKey, signature);
  } catch (err) {
    return false;
  }
}

function verifyZipSha256(zipBuffer, expectedSha256) {
  if (!zipBuffer || !expectedSha256) return false;
  const normExpected = String(expectedSha256).toLowerCase().trim();
  if (!/^[0-9a-f]{64}$/.test(normExpected)) return false;
  const actual = crypto.createHash('sha256').update(zipBuffer).digest('hex').toLowerCase();
  return actual === normExpected;
}

function selectCompatibleArtifact(manifest, { platform = 'win32', arch = 'x64', packageType = 'portable', requireUrl = false } = {}) {
  const norm = normalizeManifest(manifest);
  if (!norm) return { ok: false, reason: 'missing-manifest', message: 'Release manifest missing.' };

  const manifestPlat = norm.platform ? String(norm.platform).toLowerCase() : null;
  const manifestArch = norm.arch ? String(norm.arch).toLowerCase() : null;
  if (manifestPlat && manifestPlat !== platform) {
    return { ok: false, reason: 'wrong-platform', message: `Release targets ${manifestPlat}, running on ${platform}.` };
  }
  if (manifestArch && manifestArch !== arch) {
    return { ok: false, reason: 'wrong-platform', message: `Release targets ${manifestArch}, running on ${arch}.` };
  }

  const preferredOrder = packageType === 'msi'
    ? ['msi', 'zip', 'exe']
    : packageType === 'nsis'
      ? ['zip', 'exe', 'msi']
      : ['zip', 'exe', 'msi'];

  for (const kind of preferredOrder) {
    const a = norm[kind];
    if (!a || !a.name) continue;
    const aPlat = (a.platform || manifestPlat || 'win32').toLowerCase();
    const aArch = (a.arch || manifestArch || 'x64').toLowerCase();
    if (aPlat !== platform || aArch !== arch) continue;
    if (a.version) {
      const aVer = tryParseSemver(a.version);
      const mVer = tryParseSemver(String(norm.version || ''));
      if (!aVer.ok || !mVer.ok || compareSemver(aVer.normalized, mVer.normalized) !== 0) {
        return { ok: false, reason: 'no-compatible-artifact', message: `Artifact version (${a.version}) does not match release (${norm.version}).` };
      }
    }
    if (packageType === 'portable' && kind !== 'zip' && !norm.zip) {
      continue;
    }
    if (requireUrl && !a.url) continue;
    if (!a.sha256 || !/^[0-9a-f]{64}$/i.test(a.sha256)) {
      return { ok: false, reason: 'no-compatible-artifact', message: `Artifact ${a.name} is missing a valid SHA-256 digest.` };
    }
    return { ok: true, artifact: { ...a, format: a.format || kind, platform: aPlat, arch: aArch } };
  }

  return { ok: false, reason: 'no-compatible-artifact', message: `No compatible ${packageType} package for ${platform}-${arch}.` };
}

function evaluateUpdateEligibility({
  currentVersion,
  manifest,
  channel = 'stable',
  platform = 'win32',
  arch = 'x64',
  packageType = 'portable',
  requireSignature = true,
  requireUrl = true,
  publicKey = PINNED_PUBLIC_KEY,
} = {}) {
  const curParsed = tryParseSemver(currentVersion);
  const baseOut = {
    eligible: false,
    available: false,
    downloadEligible: false,
    reason: 'invalid-current',
    message: '',
    current: curParsed.ok ? curParsed.normalized : String(currentVersion || ''),
    candidate: null,
    channel: String(channel || 'stable').toLowerCase() || 'stable',
    candidateChannel: null,
    mandatory: false,
    notes: '',
    artifact: null,
  };

  if (!curParsed.ok) {
    baseOut.message = curParsed.error;
    return baseOut;
  }

  if (!manifest || typeof manifest !== 'object') {
    return { ...baseOut, reason: 'missing-manifest', message: 'No release manifest received.' };
  }

  const norm = normalizeManifest(manifest);
  const candRaw = norm.version;
  const candParsed = tryParseSemver(candRaw);
  if (!candParsed.ok) {
    return { ...baseOut, reason: 'invalid-manifest', message: candParsed.error };
  }

  const candidate = candParsed.normalized;
  const candidateChannel = candParsed.isPrerelease
    ? candParsed.channel
    : String(norm.channel || 'stable').toLowerCase();

  const cmp = compareSemver(candidate, curParsed.normalized);
  if (cmp === 0) {
    return {
      ...baseOut,
      reason: 'up-to-date',
      message: `Up to date on v${curParsed.normalized}.`,
      candidate,
      candidateChannel,
      notes: String(norm.notes || ''),
    };
  }
  if (cmp < 0) {
    return {
      ...baseOut,
      reason: 'ahead-of-release',
      message: `Installed v${curParsed.normalized} is ahead of published v${candidate}.`,
      candidate,
      candidateChannel,
      notes: String(norm.notes || ''),
    };
  }

  if (!isChannelEligible(baseOut.channel, candParsed, norm.channel)) {
    return {
      ...baseOut,
      reason: 'prerelease-excluded',
      message: `Release v${candidate} (${candidateChannel}) is excluded on the ${baseOut.channel} channel.`,
      candidate,
      candidateChannel,
      notes: String(norm.notes || ''),
    };
  }

  if (requireSignature && !verifyManifestSignature(norm, publicKey)) {
    return {
      ...baseOut,
      reason: 'invalid-signature',
      message: `Release v${candidate} failed signature verification.`,
      candidate,
      candidateChannel,
      notes: String(norm.notes || ''),
    };
  }

  const assetCheck = selectCompatibleArtifact(norm, { platform, arch, packageType, requireUrl });
  if (!assetCheck.ok) {
    return {
      ...baseOut,
      reason: assetCheck.reason,
      message: assetCheck.message,
      candidate,
      candidateChannel,
      notes: String(norm.notes || ''),
    };
  }

  return {
    ...baseOut,
    eligible: true,
    available: true,
    downloadEligible: true,
    reason: 'update-available',
    message: `Update v${candidate} is available.`,
    candidate,
    candidateChannel,
    mandatory: Boolean(norm.mandatory),
    notes: String(norm.notes || ''),
    artifact: assetCheck.artifact,
  };
}

function readAsarPackageJson(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  try {
    const headerBuf = Buffer.alloc(16);
    if (fs.readSync(fd, headerBuf, 0, 16, 0) < 16) {
      throw new Error('ASAR header too short');
    }
    const headerPicklePayloadSize = headerBuf.readUInt32LE(4);
    const jsonSize = headerBuf.readUInt32LE(12);
    if (jsonSize <= 0 || jsonSize > 32 * 1024 * 1024) {
      throw new Error('Invalid ASAR header JSON size');
    }
    const jsonBuf = Buffer.alloc(jsonSize);
    if (fs.readSync(fd, jsonBuf, 0, jsonSize, 16) < jsonSize) {
      throw new Error('Truncated ASAR directory header');
    }
    const tree = JSON.parse(jsonBuf.toString('utf8'));
    const entry = tree?.files?.['package.json'];
    if (!entry || !entry.size || entry.offset === undefined) {
      throw new Error('package.json not found inside app.asar');
    }
    const dataOffset = 8 + headerPicklePayloadSize + Number(entry.offset);
    const pkgBuf = Buffer.alloc(Number(entry.size));
    if (fs.readSync(fd, pkgBuf, 0, pkgBuf.length, dataOffset) < pkgBuf.length) {
      throw new Error('Truncated package.json inside app.asar');
    }
    return JSON.parse(pkgBuf.toString('utf8'));
  } finally {
    fs.closeSync(fd);
  }
}

function inspectStagedPackageVersion(stagedRoot) {
  const appPkgPath = path.join(stagedRoot, 'resources', 'app', 'package.json');
  if (fs.existsSync(appPkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(appPkgPath, 'utf8'));
    const parsed = tryParseSemver(pkg?.version);
    if (!parsed.ok) {
      return { ok: false, error: `Invalid embedded package.json version: ${pkg?.version}` };
    }
    return { ok: true, version: parsed.normalized, packageType: 'portable', pkg };
  }

  const asarPath = path.join(stagedRoot, 'resources', 'app.asar');
  if (fs.existsSync(asarPath)) {
    try {
      const pkg = readAsarPackageJson(asarPath);
      const parsed = tryParseSemver(pkg?.version);
      if (!parsed.ok) {
        return { ok: false, error: `Invalid embedded app.asar package.json version: ${pkg?.version}` };
      }
      return { ok: true, version: parsed.normalized, packageType: 'asar', pkg };
    } catch (e) {
      return { ok: false, error: `Unreadable resources/app.asar package.json: ${e.message}` };
    }
  }

  return { ok: false, error: 'Update package invalid: no resources/app/package.json or resources/app.asar found.' };
}

function verifyUpdatePackage({
  manifest,
  zipBuffer,
  currentVersion,
  publicKey = PINNED_PUBLIC_KEY,
  channel,
  platform,
  arch,
  embeddedVersion,
} = {}) {
  const norm = normalizeManifest(manifest);
  if (!norm) {
    const err = new Error('E_UPDATE_DOWNLOAD: Manifest is missing');
    err.code = 'E_UPDATE_DOWNLOAD';
    throw err;
  }

  const candParsed = parseSemver(norm.version);
  if (currentVersion) {
    const curParsed = parseSemver(currentVersion);
    if (compareSemver(candParsed.normalized, curParsed.normalized) <= 0) {
      const err = new Error(`E_UPDATE_DOWNGRADE: Refusing to downgrade or reinstall v${candParsed.normalized} over current v${curParsed.normalized}`);
      err.code = 'E_UPDATE_DOWNGRADE';
      throw err;
    }
  }

  if (channel && !isChannelEligible(channel, candParsed, norm.channel)) {
    const err = new Error(`E_UPDATE_CHANNEL: Release v${candParsed.normalized} is not eligible for channel "${channel}"`);
    err.code = 'E_UPDATE_CHANNEL';
    throw err;
  }

  if (platform && norm.platform && String(norm.platform).toLowerCase() !== String(platform).toLowerCase()) {
    const err = new Error(`E_UPDATE_PLATFORM: Release targets ${norm.platform}, running on ${platform}`);
    err.code = 'E_UPDATE_PLATFORM';
    throw err;
  }
  if (arch && norm.arch && String(norm.arch).toLowerCase() !== String(arch).toLowerCase()) {
    const err = new Error(`E_UPDATE_PLATFORM: Release targets ${norm.arch}, running on ${arch}`);
    err.code = 'E_UPDATE_PLATFORM';
    throw err;
  }

  if (!verifyManifestSignature(norm, publicKey)) {
    const err = new Error('E_UPDATE_SIGNATURE: Manifest signature verification failed');
    err.code = 'E_UPDATE_SIGNATURE';
    throw err;
  }

  if (zipBuffer) {
    const expected = norm.zip?.sha256;
    if (!verifyZipSha256(zipBuffer, expected)) {
      const err = new Error('E_UPDATE_SIGNATURE: ZIP SHA-256 hash does not match manifest');
      err.code = 'E_UPDATE_SIGNATURE';
      throw err;
    }
    if (norm.zip?.size && Number(norm.zip.size) > 0 && zipBuffer.length !== Number(norm.zip.size)) {
      const err = new Error(`E_UPDATE_SIGNATURE: ZIP byte length (${zipBuffer.length}) does not match manifest size (${norm.zip.size})`);
      err.code = 'E_UPDATE_SIGNATURE';
      throw err;
    }
  }

  if (embeddedVersion !== undefined && embeddedVersion !== null) {
    const embParsed = parseSemver(embeddedVersion);
    if (compareSemver(embParsed.normalized, candParsed.normalized) !== 0) {
      const err = new Error(`E_UPDATE_VERSION_MISMATCH: Embedded package version v${embParsed.normalized} does not match manifest v${candParsed.normalized}`);
      err.code = 'E_UPDATE_VERSION_MISMATCH';
      throw err;
    }
  }

  return true;
}

module.exports = {
  PINNED_PUBLIC_KEY,
  tryParseSemver,
  parseSemver,
  normalizeVersion,
  compareSemver,
  isNewer,
  isChannelEligible,
  normalizeManifest,
  canonicalizeManifestData,
  signManifest,
  verifyManifestSignature,
  verifyZipSha256,
  selectCompatibleArtifact,
  evaluateUpdateEligibility,
  readAsarPackageJson,
  inspectStagedPackageVersion,
  verifyUpdatePackage,
};
