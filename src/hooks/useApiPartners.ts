import { useEffect, useState } from 'react';
import type { Partner } from '../data/partners';
import { api, apiEnabled, type ApiSponsors } from '../lib/api';

/**
 * Published sponsors from the API, in the shape of src/data/partners.ts. Returns null while
 * loading, when the API is not configured, or if it fails, so the page falls back to the bundled list.
 */
export function useApiPartners(): Partner[] | null {
  const [partners, setPartners] = useState<Partner[] | null>(null);
  useEffect(() => {
    if (!apiEnabled) return undefined;
    const controller = new AbortController();
    api
      .get<ApiSponsors>('/sponsors', controller.signal)
      .then(({ data }) => {
        const list: Partner[] = [
          ...data.tiers.flatMap((t) => t.sponsors.map((s) => ({ name: s.name, logo: s.logo, url: s.website ?? undefined, tier: t.name }))),
          ...data.unassigned.map((s) => ({ name: s.name, logo: s.logo, url: s.website ?? undefined })),
        ];
        setPartners(list);
      })
      .catch(() => setPartners(null));
    return () => controller.abort();
  }, []);
  return partners;
}
