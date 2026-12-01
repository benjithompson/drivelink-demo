// CRM upstream client (ARCHITECTURE.md section 7.2).
export class CrmError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function splitName(name) {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

export function createCrmClient({ baseUrl, apiToken, timeoutMs = 5000, fetchImpl = fetch }) {
  const call = async (method, path, headers, body) => {
    let res;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiToken}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new CrmError(`CRM ${method} ${path} failed: ${err.message}`, 0);
    }
    return res;
  };

  return {
    // `contact` = {externalId,email,firstName,lastName,phone,tier,marketingOptIn}. Returns the CRM contact.
    async createContact(contact, headers = {}) {
      const res = await call('POST', '/crm/v2/contacts', headers, contact);
      if (res.status !== 201 && res.status !== 200) {
        throw new CrmError(`CRM POST /crm/v2/contacts returned ${res.status}`, res.status);
      }
      const body = await res.json().catch(() => null);
      if (!body || typeof body.id !== 'string') throw new CrmError('CRM POST /crm/v2/contacts returned no contact id', res.status);
      return body;
    },

    // Returns true when the contact was deleted, false when the CRM does not know it (404).
    async deleteContact(contactId, headers = {}) {
      const res = await call('DELETE', `/crm/v2/contacts/${encodeURIComponent(contactId)}`, headers);
      await res.arrayBuffer().catch(() => null);
      if (res.status === 204 || res.status === 200) return true;
      if (res.status === 404) return false;
      throw new CrmError(`CRM DELETE /crm/v2/contacts/${contactId} returned ${res.status}`, res.status);
    },
  };
}
