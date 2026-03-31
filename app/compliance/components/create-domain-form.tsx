"use client";

import { useState, useEffect } from "react";
import type { PersistedState, DomainInfo } from "@/lib/types";
import { useWalletAdapter } from "@/lib/hooks/use-wallet-adapter";
import { getSigningLoadingText, extractErrorMessage } from "@/lib/wallet-ui";
import { MAX_DOMAIN_CREDENTIALS } from "@/lib/xrpl/constants";
import {
  cardClass,
  inputClass,
  labelClass,
  primaryButtonClass,
  secondaryButtonClass,
  errorTextClass,
  successBannerClass,
  SUCCESS_MESSAGE_DURATION_MS,
} from "@/lib/ui/ui";

interface CredentialRow {
  issuer: string;
  credentialType: string;
}

interface CreateDomainFormProps {
  network: PersistedState["network"];
  editingDomain: DomainInfo | null;
  onSaved: () => void;
  onCancelEdit: () => void;
}

export function CreateDomainForm({
  network,
  editingDomain,
  onSaved,
  onCancelEdit,
}: CreateDomainFormProps) {
  const { adapter, setPermissionedDomain } = useWalletAdapter();

  const [credentials, setCredentials] = useState<CredentialRow[]>([
    { issuer: "", credentialType: "" },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Sync form when editingDomain changes
  const [prevEditingDomainID, setPrevEditingDomainID] = useState<string | undefined>(
    editingDomain?.domainID,
  );
  if (editingDomain?.domainID !== prevEditingDomainID) {
    setPrevEditingDomainID(editingDomain?.domainID);
    if (editingDomain) {
      setCredentials(
        editingDomain.acceptedCredentials.map((ac) => ({
          issuer: ac.issuer,
          credentialType: ac.credentialType,
        })),
      );
    } else {
      setCredentials([{ issuer: "", credentialType: "" }]);
    }
    setError(null);
    setSuccess(null);
  }

  // Auto-clear success message
  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(null), SUCCESS_MESSAGE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [success]);

  function updateCredential(index: number, field: keyof CredentialRow, value: string) {
    setCredentials((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  }

  function addRow() {
    if (credentials.length < MAX_DOMAIN_CREDENTIALS) {
      setCredentials((prev) => [...prev, { issuer: "", credentialType: "" }]);
    }
  }

  function removeRow(index: number) {
    if (credentials.length > 1) {
      setCredentials((prev) => prev.filter((_, i) => i !== index));
    }
  }

  const validCredentials = credentials.filter((c) => c.issuer.trim() && c.credentialType.trim());

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (validCredentials.length === 0) return;

    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const result = await setPermissionedDomain({
        acceptedCredentials: validCredentials,
        domainID: editingDomain?.domainID,
        network,
      });

      if (!result.success) {
        setError(result.resultCode ?? "Transaction failed");
      } else {
        setSuccess(editingDomain ? "Domain updated!" : "Domain created!");
        if (!editingDomain) {
          setCredentials([{ issuer: "", credentialType: "" }]);
        }
        onSaved();
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const isEditing = !!editingDomain;

  return (
    <div className={cardClass}>
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            {isEditing ? "Edit Domain" : "Create Domain"}
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400 dark:text-zinc-500">
            {isEditing
              ? "Update the accepted credentials for this domain"
              : "Create a new permissioned domain with accepted credentials"}
          </p>
        </div>
        {isEditing && (
          <button
            onClick={onCancelEdit}
            className={`text-xs font-semibold ${secondaryButtonClass}`}
          >
            Cancel
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <div className="space-y-3">
          {credentials.map((cred, i) => (
            <div key={i} className="flex items-end gap-2">
              <div className="flex-1">
                {i === 0 && <label className={labelClass}>Credential Issuer</label>}
                <input
                  type="text"
                  placeholder="rAddress..."
                  value={cred.issuer}
                  onChange={(e) => updateCredential(i, "issuer", e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="flex-1">
                {i === 0 && <label className={labelClass}>Credential Type</label>}
                <input
                  type="text"
                  placeholder="e.g. KYC"
                  value={cred.credentialType}
                  onChange={(e) => updateCredential(i, "credentialType", e.target.value)}
                  className={inputClass}
                />
              </div>
              {credentials.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeRow(i)}
                  className="mb-0.5 px-2 py-2 text-xs text-red-500 hover:text-red-400"
                  title="Remove credential"
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>

        {credentials.length < MAX_DOMAIN_CREDENTIALS && (
          <button
            type="button"
            onClick={addRow}
            className="text-xs font-semibold text-blue-600 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300"
          >
            + Add credential
          </button>
        )}

        {error && <p className={errorTextClass}>{error}</p>}
        {success && <p className={successBannerClass}>{success}</p>}

        <div className="pt-2">
          <button
            type="submit"
            disabled={submitting || validCredentials.length === 0}
            className={primaryButtonClass}
          >
            {submitting
              ? getSigningLoadingText(adapter, isEditing ? "Updating..." : "Creating...")
              : isEditing
                ? "Update Domain"
                : "Create Domain"}
          </button>
        </div>
      </form>
    </div>
  );
}
