/** Browser helpers for the local IPFS pin/fetch endpoints. */

const MOCK_CID_RE = /^ptlmock[a-z2-7]{52}$/;

export function isMockCid(cid) {
  return MOCK_CID_RE.test(String(cid ?? ''));
}

/** Return a copy of the bundle without IPFS metadata, for pinning. */
export function stripIpfsMetadata(bundle) {
  const copy = { ...bundle };
  delete copy.ipfs_cid;
  delete copy.ipfs_mock;
  return copy;
}

export async function pinBundleToIpfs(bundle) {
  let response;
  try {
    response = await fetch('/api/ipfs/pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bundle)
    });
  } catch (err) {
    throw new Error(`Could not reach the local pinning service: ${err.message}`);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Pinning service returned HTTP ${response.status}`);
  }

  if (!response.ok) throw new Error(data.error || `Pinning service returned HTTP ${response.status}`);
  if (typeof data.cid !== 'string' || !data.cid) throw new Error('Pinning service returned no CID');

  return {
    cid: data.cid,
    gateway_url: typeof data.gateway_url === 'string' ? data.gateway_url : null,
    mock: data.mock === true,
    reason: typeof data.reason === 'string' ? data.reason : ''
  };
}

export async function fetchBundleByCid(cid) {
  let response;
  try {
    response = await fetch(`/api/ipfs/fetch?cid=${encodeURIComponent(cid)}`);
  } catch (err) {
    throw new Error(`Could not reach the local IPFS fetch service: ${err.message}`);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`IPFS fetch service returned HTTP ${response.status}`);
  }

  if (!response.ok) throw new Error(data.error || `IPFS fetch service returned HTTP ${response.status}`);
  if (!data.bundle || typeof data.bundle !== 'object' || Array.isArray(data.bundle)) {
    throw new Error('IPFS fetch service returned no bundle');
  }

  return {
    cid: data.cid,
    mock: data.mock === true,
    gateway_url: typeof data.gateway_url === 'string' ? data.gateway_url : null,
    source: data.source || (data.mock === true ? 'local mock store' : 'public gateway'),
    bundle: data.bundle
  };
}
