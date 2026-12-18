function semverParts(value) {
  const m = String(value || '').replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** True when a < b, comparing only major.minor.patch (prerelease ignored). */
export function versionLess(a, b) {
  const pa = semverParts(a);
  const pb = semverParts(b);
  if (!pa || !pb) return false;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i];
  }
  return false;
}

export function deriveUpdateUiState(updateInfo) {
  const elig = updateInfo?.eligibility || null;
  const reason = elig?.reason || (updateInfo?.lastError ? 'could-not-check' : 'up-to-date');
  const candidate = elig?.candidate || updateInfo?.latest || null;
  const current = elig?.current || updateInfo?.current || null;
  const canOfferUpdate = Boolean(elig?.eligible && elig?.available);
  // Install is derived from the downloaded artifact on disk, never from the
  // live eligibility: a re-check can stop offering a version that is already
  // staged, and the Install button must not disappear because of that.
  const downloadedVersion = updateInfo?.downloadedVersion || null;
  const readyToApply = Boolean(downloadedVersion);
  const showDownload = Boolean(elig?.eligible && elig?.downloadEligible && !readyToApply);
  const showInstall = readyToApply;
  const showMandatoryBadge = Boolean(canOfferUpdate && elig?.mandatory);
  // A feed that is older than the installed app is a deployment problem, not
  // a legitimate "you are ahead" state.
  const feedIsStale = Boolean(candidate && current && versionLess(candidate, current));

  let badge = null;
  if (showInstall) {
    badge = { cls: 'badge-unpaid', label: `v${downloadedVersion} ready to install` };
  } else if (canOfferUpdate) {
    badge = { cls: 'badge-unpaid', label: `v${candidate} available${showMandatoryBadge ? ' · mandatory' : ''}` };
  } else if (reason === 'ahead-of-release') {
    badge = feedIsStale
      ? { cls: 'badge-overdue', label: `update feed is stale (v${candidate})` }
      : { cls: 'badge-paid', label: 'ahead of published release' };
  } else if (reason === 'prerelease-excluded') {
    badge = { cls: 'badge-draft', label: 'preview excluded on stable' };
  } else if (reason === 'wrong-platform' || reason === 'no-compatible-artifact') {
    badge = { cls: 'badge-unpaid', label: 'no compatible package' };
  } else if (reason === 'invalid-signature' || reason === 'invalid-manifest') {
    badge = { cls: 'badge-overdue', label: 'update verification failed' };
  } else if (reason === 'could-not-check') {
    badge = { cls: 'badge-unpaid', label: 'could not check' };
  } else if (reason === 'up-to-date' && updateInfo?.lastCheck) {
    badge = { cls: 'badge-paid', label: 'up to date' };
  }

  let statusMessage = elig?.message || '';
  if (reason === 'invalid-signature') {
    statusMessage =
      'The update feed is not signed with the Invoix release key, so no update can be installed.';
  } else if (feedIsStale) {
    statusMessage = `The published update (v${candidate}) is older than this app (v${current}). The update feed is stale or misconfigured.`;
  }

  return {
    reason,
    current,
    candidate,
    canOfferUpdate,
    showDownload,
    showInstall,
    showMandatoryBadge,
    downloadedVersion,
    badge,
    statusMessage,
  };
}
