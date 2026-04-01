"use client";

import { useApiFetch } from "./use-api-fetch";
import type { PersistedState, DomainInfo } from "../types";

export function useAccountDomains(
  address: string | undefined,
  network: PersistedState["network"],
  refreshKey: number,
) {
  const { data, loading, error, refresh, refetch } = useApiFetch<DomainInfo>(
    () => {
      if (!address) return null;
      const params = new URLSearchParams({ network });
      return `/api/accounts/${encodeURIComponent(address)}/domains?${params}`;
    },
    (json) => (json.domains as DomainInfo[]) ?? [],
    refreshKey,
  );

  return { domains: data, loading, error, refresh, refetch };
}
