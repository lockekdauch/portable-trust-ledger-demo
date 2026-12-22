export async function publishDigest(digestHex) {
  let response;
  try {
    response = await fetch('/api/ots/stamp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ digest: digestHex })
    });
  } catch (err) {
    throw new Error(`Could not reach the local stamping service: ${err.message}`);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Stamping service returned HTTP ${response.status}`);
  }

  if (!response.ok) throw new Error(data.error || `Stamping service returned HTTP ${response.status}`);
  return data;
}

export async function verifyOtsProof(digestHex, otsBase64) {
  let response;
  try {
    response = await fetch('/api/ots/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ digest: digestHex, ots: otsBase64 })
    });
  } catch (err) {
    throw new Error(`Could not reach the local verification service: ${err.message}`);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Verification service returned HTTP ${response.status}`);
  }

  if (!response.ok) throw new Error(data.error || `Verification service returned HTTP ${response.status}`);
  return data;
}

export function makeMockReceipt(digestHex, attempts, reason) {
  return {
    format: 'ptl-mock-ots-v1',
    mock: true,
    digest_sha256: digestHex,
    created_at: new Date().toISOString(),
    reason: reason || 'No OpenTimestamps calendar accepted the digest',
    calendar_attempts: Array.isArray(attempts) ? attempts : [],
    note: 'This is NOT an OpenTimestamps proof. The signed bundle is still cryptographically valid; only the external timestamp is missing. Retry later to obtain a real .ots proof.'
  };
}

export function downloadFile(filename, data, type) {
  const blob = data instanceof Uint8Array
    ? new Blob([data], { type })
    : new Blob([String(data)], { type });

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
