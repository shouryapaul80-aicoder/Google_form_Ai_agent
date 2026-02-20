async function submitGoogleForm({ endpoint, formData }) {
  if (!endpoint || typeof endpoint !== 'string') {
    throw new Error('Missing or invalid endpoint');
  }

  const body = new URLSearchParams();
  Object.entries(formData || {}).forEach(([key, value]) => {
    if (key.startsWith('entry.')) body.append(key, String(value ?? ''));
  });

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body,
    redirect: 'manual'
  });

  const success = response.status >= 200 && response.status < 400;
  return {
    success,
    status: response.status,
    message: success
      ? 'Form submission request accepted by remote endpoint.'
      : `Remote endpoint returned status ${response.status}`
  };
}

module.exports = { submitGoogleForm };
