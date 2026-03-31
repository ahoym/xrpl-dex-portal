"use client";

import { useState } from "react";
import { useAppState } from "@/lib/hooks/use-app-state";
import { useAccountDomains } from "@/lib/hooks/use-account-domains";
import { LoadingScreen } from "../components/loading-screen";
import { DomainsList } from "./components/domains-list";
import { CreateDomainForm } from "./components/create-domain-form";
import type { DomainInfo } from "@/lib/types";
import { cardClass } from "@/lib/ui/ui";

export default function CompliancePage() {
  const { state, hydrated } = useAppState();

  const [refreshKey, setRefreshKey] = useState(0);
  const [editingDomain, setEditingDomain] = useState<DomainInfo | null>(null);

  const { domains, loading, error } = useAccountDomains(
    state.wallet?.address,
    state.network,
    refreshKey,
  );

  if (!hydrated) {
    return <LoadingScreen />;
  }

  const refresh = () => setRefreshKey((k) => k + 1);

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
        Compliance
      </h1>

      <div className="mt-6 space-y-5">
        {!state.wallet ? (
          <div className={cardClass}>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Connect a wallet on the{" "}
              <a href="/setup" className="text-blue-600 hover:text-blue-500 dark:text-blue-400">
                Setup
              </a>{" "}
              page to manage permissioned domains.
            </p>
          </div>
        ) : (
          <>
            <DomainsList
              domains={domains}
              loading={loading}
              network={state.network}
              onDeleted={refresh}
              onEdit={setEditingDomain}
              onRefresh={refresh}
            />

            {error && <p className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}

            <CreateDomainForm
              network={state.network}
              editingDomain={editingDomain}
              onSaved={refresh}
              onCancelEdit={() => setEditingDomain(null)}
            />
          </>
        )}
      </div>
    </div>
  );
}
