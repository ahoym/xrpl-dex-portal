"use client";

import { useState } from "react";
import type { PersistedState, DomainInfo } from "@/lib/types";
import { useWalletAdapter } from "@/lib/hooks/use-wallet-adapter";
import { getSigningLoadingText, extractErrorMessage } from "@/lib/wallet-ui";
import { cardClass, primaryButtonClass, dangerButtonClass, errorTextClass } from "@/lib/ui/ui";

interface DomainsListProps {
  domains: DomainInfo[];
  loading: boolean;
  network: PersistedState["network"];
  onDeleted: () => void;
  onEdit: (domain: DomainInfo) => void;
  onRefresh: () => void;
}

export function DomainsList({
  domains,
  loading,
  network,
  onDeleted,
  onEdit,
  onRefresh,
}: DomainsListProps) {
  const { adapter, deletePermissionedDomain } = useWalletAdapter();
  const [deletingID, setDeletingID] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete(domainID: string) {
    setDeletingID(domainID);
    setDeleteError(null);
    try {
      const result = await deletePermissionedDomain({ domainID, network });
      if (!result.success) {
        setDeleteError(result.resultCode ?? "Failed to delete domain");
      } else {
        onDeleted();
      }
    } catch (err) {
      setDeleteError(extractErrorMessage(err));
    } finally {
      setDeletingID(null);
    }
  }

  return (
    <div className={cardClass}>
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">My Domains</h2>
          <p className="mt-0.5 text-xs text-zinc-400 dark:text-zinc-500">
            Permissioned domains owned by your wallet
          </p>
        </div>
        <button
          onClick={onRefresh}
          disabled={loading}
          className="text-xs font-semibold text-blue-600 hover:text-blue-500 disabled:opacity-50 dark:text-blue-400 dark:hover:text-blue-300"
        >
          Refresh
        </button>
      </div>

      {deleteError && <p className={`mt-2 ${errorTextClass}`}>{deleteError}</p>}

      {!loading && domains.length === 0 && (
        <p className="mt-4 text-sm text-zinc-500 dark:text-zinc-400">
          No domains found. Create a permissioned domain to restrict which credentials are required
          to trade within it.
        </p>
      )}

      {domains.length > 0 && (
        <div className="mt-4 space-y-4">
          {domains.map((domain) => {
            const isDeleting = deletingID === domain.domainID;

            return (
              <div
                key={domain.domainID}
                className="border border-zinc-200 p-4 dark:border-zinc-700"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Domain ID</p>
                    <p className="mt-0.5 break-all font-mono text-xs text-zinc-900 dark:text-zinc-100">
                      {domain.domainID}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button
                      onClick={() => onEdit(domain)}
                      disabled={isDeleting || deletingID !== null}
                      className={`text-xs ${primaryButtonClass}`}
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => handleDelete(domain.domainID)}
                      disabled={isDeleting || deletingID !== null}
                      className={`text-xs ${dangerButtonClass}`}
                    >
                      {isDeleting ? getSigningLoadingText(adapter, "Deleting...") : "Delete"}
                    </button>
                  </div>
                </div>

                {domain.acceptedCredentials.length > 0 && (
                  <div className="mt-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                      Accepted Credentials
                    </p>
                    <table className="mt-1 w-full text-xs">
                      <thead>
                        <tr className="border-b border-zinc-200 dark:border-zinc-700">
                          <th className="py-1 text-left font-medium text-zinc-500 dark:text-zinc-400">
                            Type
                          </th>
                          <th className="py-1 text-left font-medium text-zinc-500 dark:text-zinc-400">
                            Issuer
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {domain.acceptedCredentials.map((ac, i) => (
                          <tr
                            key={i}
                            className="border-b border-zinc-100 last:border-b-0 dark:border-zinc-800"
                          >
                            <td className="py-1.5 font-medium text-zinc-900 dark:text-zinc-100">
                              {ac.credentialType}
                            </td>
                            <td className="py-1.5 font-mono text-zinc-600 dark:text-zinc-400">
                              {ac.issuer}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
